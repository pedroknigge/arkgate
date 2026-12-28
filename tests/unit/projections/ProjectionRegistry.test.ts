import { describe, expect, it } from 'vitest';
import {
  createAuditTrail,
  createLenientArkKernel,
  createProjectionRegistry,
  defineIntent,
  defaultIntentRegistry,
} from '../../../src/index';

describe('ProjectionRegistry', () => {
  it('applies events to read models and tracks checkpoints', async () => {
    defaultIntentRegistry.clear();
    const audit = createAuditTrail();
    const registry = createProjectionRegistry({ auditTrail: audit });
    const OrderPlaced = defineIntent<'Domain.Order.Placed', { id: string }>(
      'Domain.Order.Placed'
    );

    registry.register<string[]>({
      name: 'OrderIds',
      sourceIntents: ['Domain.Order.Placed'],
      initialState: [],
      project: (event, state) => [...state, (event.payload as { id: string }).id],
    });

    await registry.apply(OrderPlaced({ id: 'o1' }));

    expect(await registry.getState<string[]>('OrderIds')).toEqual(['o1']);
    expect(registry.getCheckpoint('OrderIds')?.appliedCount).toBe(1);
    expect(await audit.query({ type: 'projection.applied' })).toHaveLength(1);
  });
});

describe('ProjectionRegistry under concurrent events', () => {
  const event = (n: number) => ({
    intent: 'Domain.Order.Placed' as const,
    payload: { n },
    metadata: { occurredAt: 'now', source: 'test' },
  });

  it('keeps every event when publishes overlap, in order', async () => {
    const registry = createProjectionRegistry();
    registry.register<number[]>({
      name: 'Orders',
      sourceIntents: ['Domain.Order.Placed'],
      initialState: [],
      project: async (applied, state) => {
        const { n } = applied.payload as { n: number };
        await new Promise((resolve) => setTimeout(resolve, n === 0 ? 10 : 0));
        return [...state, n];
      },
    });
    await Promise.all([0, 1, 2, 3].map((n) => registry.apply(event(n))));
    expect(await registry.getState('Orders')).toEqual([0, 1, 2, 3]);
    expect(registry.getCheckpoint('Orders')?.appliedCount).toBe(4);
  });

  it('a failed apply rejects its caller and does not block the next event', async () => {
    const registry = createProjectionRegistry();
    registry.register<number>({
      name: 'Sum',
      sourceIntents: ['Domain.Order.Placed'],
      initialState: 0,
      project: (applied, state) => {
        const { n } = applied.payload as { n: number };
        if (n === 1) throw new Error('bad event');
        return state + n;
      },
    });
    const results = await Promise.allSettled([1, 2].map((n) => registry.apply(event(n))));
    expect(results.map((result) => result.status)).toEqual(['rejected', 'fulfilled']);
    expect(await registry.getState('Sum')).toBe(2);
  });
});

describe('ProjectionRegistry with projections that publish', () => {
  const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  /** `Orders` reads A and publishes B; `Stock` reads B and publishes A, up to `hops`. */
  function pingPong(hops: number, failAt?: number) {
    const ark = createLenientArkKernel();
    const A = ark.registry.define<'Domain.A', { hop: number }>('Domain.A');
    const B = ark.registry.define<'Domain.B', { hop: number }>('Domain.B');
    const link = (name: string, source: string, next: typeof A | typeof B) =>
      ark.projections.register<number[]>({
        name,
        sourceIntents: [source as 'Domain.A'],
        initialState: [],
        project: async (event, state) => {
          const { hop } = event.payload as { hop: number };
          if (hop === failAt) throw new Error(`hop ${hop} failed`);
          await pause(1);
          if (hop < hops) await ark.eventBus.publish(next as typeof A, { hop: hop + 1 });
          return [...state, hop];
        },
      });
    link('Orders', 'Domain.A', B);
    link('Stock', 'Domain.B', A);
    return { ark, A, B };
  }

  it('a publish that comes back through another projection does not deadlock or lose events', async () => {
    const { ark, A } = pingPong(3);
    await ark.eventBus.publish(A, { hop: 0 });
    // The first publish resolves only when the whole chain is in the read models.
    expect(await ark.projections.getState('Orders')).toEqual([0, 2]);
    expect(await ark.projections.getState('Stock')).toEqual([1, 3]);
    await ark.eventBus.publish(A, { hop: 3 });
    expect(await ark.projections.getState('Orders')).toEqual([0, 2, 3]);
  }, 5000);

  it('two overlapping chains that wait for each other do not deadlock', async () => {
    const { ark, A, B } = pingPong(1);
    await Promise.all([
      ark.eventBus.publish(A, { hop: 0 }),
      ark.eventBus.publish(B, { hop: 0 }),
    ]);
    expect(await ark.projections.getState('Orders')).toEqual([0, 1]);
    expect(await ark.projections.getState('Stock')).toEqual([0, 1]);
  }, 5000);

  it('a nested publish still waits for a projection that is not in the cycle', async () => {
    const ark = createLenientArkKernel();
    const A = ark.registry.define<'Domain.A', object>('Domain.A');
    const B = ark.registry.define<'Domain.B', object>('Domain.B');
    let seen: unknown;
    ark.projections.register<number>({
      name: 'Stock',
      sourceIntents: ['Domain.B'],
      initialState: 0,
      project: async (_event, state) => {
        await pause(5);
        return state + 1;
      },
    });
    ark.projections.register<number>({
      name: 'Orders',
      sourceIntents: ['Domain.A'],
      initialState: 0,
      project: async (_event, state) => {
        await ark.eventBus.publish(B, {});
        seen = await ark.projections.getState('Stock');
        return state + 1;
      },
    });
    await ark.eventBus.publish(A, {});
    expect(seen).toBe(1);
  });

  it('reports the failure of an event that was applied after its nested publish returned', async () => {
    const { ark, A } = pingPong(3, 2);
    await ark.eventBus.publish(A, { hop: 0 });
    expect(await ark.projections.getState('Orders')).toEqual([0]);
    expect(ark.eventBus.getTrace().filter((record) => record.type === 'hook.error')).toMatchObject([
      { details: { hook: 'onPublish', error: 'hop 2 failed' } },
    ]);
  }, 5000);

  it('projections of two kernels that publish into each other do not deadlock', async () => {
    const kernels = [createLenientArkKernel(), createLenientArkKernel()];
    const intents = kernels.map((ark) => ark.registry.define<'Domain.A', { hop: number }>('Domain.A'));
    const publish = (at: number, hop: number) => kernels[at].eventBus.publish(intents[at], { hop });
    kernels.forEach((ark, at) =>
      // The same name in both kernels: the name is not the identity of a projection.
      ark.projections.register<number[]>({
        name: 'Orders',
        sourceIntents: ['Domain.A'],
        initialState: [],
        project: async (event, state) => {
          const { hop } = event.payload as { hop: number };
          await pause(5);
          if (hop > 0) await publish(1 - at, hop - 1);
          return [...state, hop];
        },
      })
    );
    await Promise.all([publish(0, 1), publish(1, 1)]);
    await publish(0, 0);
    expect(await kernels[0].projections.getState('Orders')).toEqual([1, 0, 0]);
    expect(await kernels[1].projections.getState('Orders')).toEqual([1, 0]);
  }, 5000);

  it.each([
    ['ends first', 5],
    ['still runs', 40],
  ])(
    'reports the late failure of a chain that its projection did not await, one time (%s)',
    async (_label, outerMs) => {
      const ark = createLenientArkKernel();
      const [E1, E2, E3] = (['Domain.E1', 'Domain.E2', 'Domain.E3'] as const).map((name) =>
        ark.registry.define<typeof name, object>(name)
      );
      ark.projections.register<number>({
        name: 'X',
        sourceIntents: ['Domain.E1'],
        initialState: 0,
        project: async (_event, state) => {
          void ark.eventBus.publish(E2, {});
          await pause(outerMs);
          return state + 1;
        },
      });
      ark.projections.register<number>({
        name: 'A',
        sourceIntents: ['Domain.E2', 'Domain.E3'],
        initialState: 0,
        project: async (event, state) => {
          if (event.intent === 'Domain.E3') throw new Error('E3 broken');
          await pause(15);
          await ark.eventBus.publish(E3, {});
          return state + 1;
        },
      });
      await ark.eventBus.publish(E1, {});
      await pause(40);
      const errors = ark.eventBus.getTrace().filter((record) => record.type === 'hook.error');
      expect(errors).toMatchObject([{ details: { hook: 'onPublish', error: 'E3 broken' } }]);
      expect(await ark.auditTrail.query({ type: 'hook.error' })).toHaveLength(1);
      expect(await ark.projections.getState('A')).toBe(1);
    },
    5000
  );

  it('work that outlives its projection waits like any other caller', async () => {
    const registry = createProjectionRegistry();
    const event = (n: number) => ({
      intent: 'Domain.A' as const,
      payload: { n },
      metadata: { occurredAt: 'now', source: 'test' },
    });
    let later: Promise<string[]> | undefined;
    registry.register<number[]>({
      name: 'Orders',
      sourceIntents: ['Domain.A'],
      initialState: [],
      project: (applied, state) => {
        const { n } = applied.payload as { n: number };
        if (n === 0) later = pause(5).then(() => registry.apply(event(1)));
        return [...state, n];
      },
    });
    await registry.apply(event(0));
    expect(await later).toEqual(['Orders']);
    expect(await registry.getState('Orders')).toEqual([0, 1]);
  });
});

describe('ProjectionRegistry failure isolation', () => {
  const event = {
    intent: 'Domain.A' as const,
    payload: {},
    metadata: { occurredAt: 'now', source: 'test' },
  };
  const count = (name: string) => ({
    name,
    sourceIntents: ['Domain.A' as const],
    initialState: 0,
    project: (_event: unknown, state: number) => state + 1,
  });
  const fail = (name: string) => ({
    ...count(name),
    project: (): number => {
      throw new Error(`${name} is broken`);
    },
  });

  it('a failing projection does not stop the projections after it, and the caller sees it', async () => {
    const registry = createProjectionRegistry();
    registry.register(fail('Bad'));
    registry.register(count('Good'));
    await expect(registry.apply(event)).rejects.toThrow('Bad is broken');
    expect(await registry.getState('Good')).toBe(1);
  });

  it('several failures arrive together', async () => {
    const registry = createProjectionRegistry();
    registry.register(fail('Bad'));
    registry.register(count('Good'));
    registry.register(fail('Worse'));
    const error = await registry.apply(event).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AggregateError);
    expect((error as Error).message).toContain('Bad is broken');
    expect((error as Error).message).toContain('Worse is broken');
    expect(await registry.getState('Good')).toBe(1);
  });

  it('an audit store that rejects does not hide the event from later projections', async () => {
    const auditTrail = createAuditTrail({
      store: {
        append: () => Promise.reject(new Error('audit down')),
        query: () => [],
        clear: () => {},
      },
    });
    const registry = createProjectionRegistry({ auditTrail });
    registry.register(count('First'));
    registry.register(count('Second'));
    await expect(registry.apply(event)).rejects.toThrow('audit down');
    expect(await registry.getState('First')).toBe(1);
    expect(await registry.getState('Second')).toBe(1);
  });
});
