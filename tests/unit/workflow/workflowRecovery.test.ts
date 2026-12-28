import { describe, expect, it } from 'vitest';
import {
  InMemoryWorkflowStore,
  WorkflowDisposedError,
  createEventBus,
  createLenientArkKernel,
  createSaga,
  createWorkflowEngine,
  type AuditTrail,
  type WorkflowSnapshot,
} from '../../../src/index';

function seed(overrides: Partial<WorkflowSnapshot>): WorkflowSnapshot {
  return {
    id: 'w',
    version: 0,
    workflowName: 'W',
    status: 'running',
    context: {},
    completedSteps: [],
    attempts: {},
    startedAt: 'now',
    updatedAt: 'now',
    ...overrides,
  };
}

describe('workflow recovery', () => {
  it('resume() of a compensating workflow finishes the undo and never runs forward', async () => {
    const log: string[] = [];
    const store = new InMemoryWorkflowStore();
    const engine = createWorkflowEngine(createEventBus(), { store });
    engine.register({
      name: 'W',
      steps: [
        {
          name: 'charge',
          execute: () => void log.push('charge'),
          compensate: (_payload, _bus, error) => void log.push(`refund: ${String(error)}`),
        },
        { name: 'ship', execute: () => void log.push('ship') },
      ],
    });
    store.save(
      seed({ status: 'compensating', completedSteps: ['charge'], error: 'out of stock' })
    );

    const result = await engine.resume('w');
    expect(log).toEqual(['refund: Error: out of stock']);
    expect(result).toMatchObject({ status: 'failed', error: 'out of stock' });
    expect(await engine.get('w')).toMatchObject({ status: 'failed' });
  });

  it('resume() names the workflow when the store kept no failure cause', async () => {
    const store = new InMemoryWorkflowStore();
    const engine = createWorkflowEngine(createEventBus(), { store });
    engine.register({ name: 'W', steps: [] });
    store.save(seed({ status: 'compensating' }));
    expect(await engine.resume('w')).toMatchObject({
      status: 'failed',
      error: 'Workflow "W" failed.',
    });
  });

  it('stores the failure cause while compensation is still running', async () => {
    const engine = createWorkflowEngine(createEventBus());
    let during: WorkflowSnapshot | undefined;
    engine.register({
      name: 'W',
      steps: [
        {
          name: 'a',
          execute: () => undefined,
          compensate: async () => {
            during = await engine.get('w');
          },
        },
        {
          name: 'b',
          execute: () => {
            throw new Error('boom');
          },
        },
      ],
    });
    await expect(engine.start('W', {}, { id: 'w' })).rejects.toThrow('boom');
    expect(during).toMatchObject({ status: 'compensating', error: 'boom' });
  });

  it('a broken audit trail does not skip compensations or hide the step error', async () => {
    const undone: string[] = [];
    const auditTrail: AuditTrail = {
      async record(input) {
        if (input.type !== 'workflow.started' && input.type !== 'workflow.step.completed') {
          throw new Error('audit down');
        }
        return { id: 'x', timestamp: 'now', ...input };
      },
      query: async () => [],
      clear: async () => undefined,
    };
    const engine = createWorkflowEngine(createEventBus(), { auditTrail });
    const undoable = (name: string) => ({
      name,
      execute: () => undefined,
      compensate: () => void undone.push(name),
    });
    engine.register({
      name: 'W',
      steps: [
        undoable('a'),
        undoable('b'),
        {
          name: 'c',
          execute: () => {
            throw new Error('step boom');
          },
        },
      ],
    });
    await expect(engine.start('W', {}, { id: 'w' })).rejects.toThrow('step boom');
    expect(undone).toEqual(['b', 'a']);
    expect(await engine.get('w')).toMatchObject({ status: 'failed', error: 'step boom' });
  });

  it('stored checkpoints do not change while the workflow keeps running', async () => {
    const engine = createWorkflowEngine(createEventBus());
    let checkpoint: WorkflowSnapshot | undefined;
    engine.register({
      name: 'W',
      steps: [
        { name: 'a', execute: () => undefined },
        {
          name: 'b',
          execute: async () => {
            checkpoint = await engine.get('w');
          },
        },
        { name: 'c', execute: () => undefined },
      ],
    });
    await engine.start('W', {}, { id: 'w' });
    expect(checkpoint?.completedSteps).toEqual(['a']);
    expect(checkpoint?.attempts).toEqual({ a: 1, b: 1 });
  });

  it('a step timeout above the 32-bit timer limit does not expire at once', async () => {
    const engine = createWorkflowEngine(createEventBus());
    engine.register({
      name: 'W',
      steps: [
        {
          name: 'slow',
          timeoutMs: 30 * 24 * 60 * 60 * 1000,
          execute: () => new Promise<void>((resolve) => setTimeout(resolve, 30)),
        },
      ],
    });
    expect((await engine.start('W', {})).status).toBe('completed');
  });
});

describe('createSaga re-run', () => {
  it('runs again after its own finished run, success or failure', async () => {
    let runs = 0;
    let fail = true;
    const saga = createSaga(
      {
        name: 'S',
        steps: [
          {
            name: 'only',
            execute: () => {
              runs += 1;
              if (fail) throw new Error('first');
            },
          },
        ],
      },
      createEventBus()
    );
    await expect(saga.run({})).rejects.toThrow('first');
    fail = false;
    await saga.run({});
    await saga.run({});
    expect(runs).toBe(3);
    expect(saga.status).toBe('completed');
    expect(saga.completedSteps).toEqual(['only']);
  });

  it('still refuses to overwrite a run another instance already stored', async () => {
    const store = new InMemoryWorkflowStore();
    let runs = 0;
    const create = () =>
      createSaga(
        { name: 'S', steps: [{ name: 'only', execute: () => void (runs += 1) }] },
        createEventBus(),
        { store, id: 'order-1' }
      );
    await create().run({});
    await expect(create().run({})).rejects.toThrow('Optimistic concurrency conflict');
    expect(runs).toBe(1);
  });
});

describe('InMemoryWorkflowStore retention', () => {
  it('evicts the first finished workflows and never an unfinished one', () => {
    const store = new InMemoryWorkflowStore({ maxRecords: 2 });
    store.save(seed({ id: 'open' }));
    store.save(seed({ id: 'done-1', status: 'completed' }));
    store.save(seed({ id: 'done-2', status: 'failed' }));
    expect(store.list().map((snapshot) => snapshot.id)).toEqual(['open', 'done-2']);
    store.save(seed({ id: 'open-2' }));
    store.save(seed({ id: 'open-3' }));
    expect(store.list().map((snapshot) => snapshot.id)).toEqual(['open', 'open-2', 'open-3']);
  });

  it('kernel default store is capped at maxHistorySize', async () => {
    const ark = createLenientArkKernel({ maxHistorySize: 5 });
    ark.workflowEngine.register({ name: 'W', steps: [{ name: 'a', execute: () => undefined }] });
    for (let index = 0; index < 20; index += 1) await ark.workflowEngine.start('W', {});
    expect(await ark.workflowEngine.list()).toHaveLength(5);
  });
});

describe('checkpoint isolation and cost', () => {
  const steps = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      name: `step-${index}`,
      execute: () => undefined,
    }));

  it('checkpoint cost grows with the number of steps, not with its square', async () => {
    const cpuOf = async (count: number) => {
      const engine = createWorkflowEngine(createEventBus());
      engine.register({ name: 'W', steps: steps(count) });
      await engine.start('W', {});
      const before = process.cpuUsage();
      for (let run = 0; run < 5; run += 1) await engine.start('W', {});
      const used = process.cpuUsage(before);
      return used.user + used.system;
    };
    // 8x the steps: linear is about 8x, copying every attempt record is above 60x.
    expect(await cpuOf(2000)).toBeLessThan(30 * (await cpuOf(250)));
  });

  it('every checkpoint of a retry, failure and compensation run is complete and detached', async () => {
    const store = new InMemoryWorkflowStore();
    const engine = createWorkflowEngine(createEventBus(), { store });
    const seen: WorkflowSnapshot[] = [];
    const look = () => void seen.push(store.get('w')!, store.list()[0]);
    engine.register({
      name: 'W',
      steps: [
        { name: 'a', execute: look, compensate: look },
        {
          name: 'b',
          retry: { attempts: 2 },
          execute: () => {
            look();
            throw new Error('boom');
          },
        },
      ],
    });
    await expect(engine.start('W', {}, { id: 'w' })).rejects.toThrow('boom');
    expect(seen.map((snapshot) => snapshot.attempts)).toEqual([
      { a: 1 },
      { a: 1 },
      { a: 1, b: 1 },
      { a: 1, b: 1 },
      { a: 1, b: 2 },
      { a: 1, b: 2 },
      { a: 1, b: 2 },
      { a: 1, b: 2 },
    ]);
    seen[0].attempts.a = 99;
    expect(store.get('w')?.attempts).toEqual({ a: 1, b: 2 });
  });

  it('a resumed run keeps the attempts of the first run, and a re-run starts empty', async () => {
    const store = new InMemoryWorkflowStore();
    const engine = createWorkflowEngine(createEventBus(), { store });
    engine.register({ name: 'W', steps: steps(3) });
    store.save(seed({ completedSteps: ['step-0'], attempts: { 'step-0': 4 } }));
    const resumed = await engine.resume('w');
    expect(resumed?.attempts).toEqual({ 'step-0': 4, 'step-1': 1, 'step-2': 1 });
    expect(store.get('w')?.attempts).toEqual(resumed?.attempts);

    let during: WorkflowSnapshot | undefined;
    const saga = createSaga(
      { name: 'S', steps: [{ name: 'only', execute: () => void (during = store.get('s')) }] },
      createEventBus(),
      { store, id: 's' }
    );
    await saga.run({});
    await saga.run({});
    expect(during?.attempts).toEqual({ only: 1 });
    expect(during?.completedSteps).toEqual([]);
  });

  it('a snapshot that a caller saves is copied in full', () => {
    const store = new InMemoryWorkflowStore();
    const mine = seed({ attempts: { a: 1, b: 1 } });
    store.save(mine);
    mine.attempts = { a: 7 };
    store.save(mine);
    mine.attempts.a = 8;
    expect(store.get('w')?.attempts).toEqual({ a: 7 });
  });
});

describe('kernel.dispose() and running workflows', () => {
  it('ends a retry delay at once, runs no step again, and leaves the run resumable', async () => {
    const workflowStore = new InMemoryWorkflowStore();
    let runs = 0;
    let undone = 0;
    let healthy = false;
    const boot = () => {
      const ark = createLenientArkKernel({ workflowStore });
      ark.workflowEngine.register({
        name: 'W',
        steps: [
          { name: 'a', execute: () => undefined, compensate: () => void (undone += 1) },
          {
            name: 'b',
            retry: { attempts: 3, delayMs: 60_000 },
            execute: () => {
              runs += 1;
              if (!healthy) throw new Error('down');
            },
          },
        ],
      });
      return ark;
    };
    const ark = boot();
    const run = ark.workflowEngine.start('W', {}, { id: 'w' });
    const outcome = expect(run).rejects.toBeInstanceOf(WorkflowDisposedError);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await ark.dispose();
    await outcome;
    expect({ runs, undone }).toEqual({ runs: 1, undone: 0 });
    expect(workflowStore.get('w')).toMatchObject({ status: 'running', completedSteps: ['a'] });
    await expect(ark.workflowEngine.start('W', {})).rejects.toBeInstanceOf(WorkflowDisposedError);
    await expect(ark.workflowEngine.resume('w')).rejects.toBeInstanceOf(WorkflowDisposedError);
    expect(workflowStore.list()).toHaveLength(1);

    healthy = true;
    const next = boot();
    expect(await next.workflowEngine.resume('w')).toMatchObject({ status: 'completed' });
    expect(runs).toBe(2);
    await next.dispose();
  }, 5000);

  it('lets the step that is running finish, saves it, and starts no later step', async () => {
    const workflowStore = new InMemoryWorkflowStore();
    const ark = createLenientArkKernel({ workflowStore });
    const log: string[] = [];
    let release!: () => void;
    ark.workflowEngine.register({
      name: 'W',
      steps: [
        {
          name: 'a',
          execute: async () => {
            await new Promise<void>((resolve) => (release = resolve));
            log.push('a');
          },
        },
        { name: 'b', execute: () => void log.push('b') },
      ],
    });
    const run = ark.workflowEngine.start('W', {}, { id: 'w' });
    const outcome = expect(run).rejects.toBeInstanceOf(WorkflowDisposedError);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const disposal = ark.dispose();
    release();
    await disposal;
    await outcome;
    expect(log).toEqual(['a']);
    expect(workflowStore.get('w')).toMatchObject({ status: 'running', completedSteps: ['a'] });
  });

  it('a step that still fails its last attempt during dispose() is compensated', async () => {
    const ark = createLenientArkKernel();
    let undone = 0;
    let fail!: (error: Error) => void;
    ark.workflowEngine.register({
      name: 'W',
      steps: [
        { name: 'a', execute: () => undefined, compensate: () => void (undone += 1) },
        { name: 'b', execute: () => new Promise<void>((_, reject) => (fail = reject)) },
      ],
    });
    const run = ark.workflowEngine.start('W', {}, { id: 'w' });
    const outcome = expect(run).rejects.toThrow('real failure');
    await new Promise((resolve) => setTimeout(resolve, 5));
    const disposal = ark.dispose();
    fail(new Error('real failure'));
    await disposal;
    await outcome;
    expect(undone).toBe(1);
    expect(await ark.workflowEngine.get('w')).toMatchObject({ status: 'failed' });
  });
});
