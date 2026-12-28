/**
 * kernel.dispose() is a drain: running steps, handlers, projections, and broker handoffs
 * finish while the subscriptions still exist, up to `disposeTimeoutMs`.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  InMemoryWorkflowStore,
  WorkflowDisposedError,
  createLenientArkKernel,
  createSaga,
  createStrictArkKernel,
  createWorkflowEngine,
  type CreateArkKernelOptions,
  type DomainEvent,
  type WorkflowStep,
} from '../../../src/index';

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function boot(options: CreateArkKernelOptions = {}) {
  const ark = createLenientArkKernel(options);
  const seen: string[] = [];
  const intent = (name: 'Paid' | 'Ship' | 'Refund') => {
    const creator = ark.registry.define<`Domain.${typeof name}`, object>(`Domain.${name}`);
    ark.eventBus.subscribe(creator, () => void seen.push(name));
    return creator;
  };
  return { ark, seen, Paid: intent('Paid'), Ship: intent('Ship'), Refund: intent('Refund') };
}

/** A step that ends, or fails, when the test says so. */
function gate() {
  let open!: () => void;
  let fail!: (error: Error) => void;
  const opened = new Promise<void>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  return { open, fail, opened };
}

describe('kernel.dispose() drains the work that runs', () => {
  it('stays pending while a step runs, and the step reaches its handlers before it is saved', async () => {
    const workflowStore = new InMemoryWorkflowStore();
    const { ark, seen, Ship } = boot({ workflowStore });
    const held = gate();
    ark.workflowEngine.register({
      name: 'W',
      steps: [
        {
          name: 'a',
          execute: async (_payload, bus) => {
            await held.opened;
            await bus.publish(Ship, {});
          },
        },
        { name: 'b', execute: () => void seen.push('b') },
      ],
    });
    const outcome = expect(ark.workflowEngine.start('W', {}, { id: 'w' })).rejects.toBeInstanceOf(
      WorkflowDisposedError
    );
    await pause(5);
    let done = false;
    const disposal = ark.dispose().then(() => (done = true));
    await pause(20);
    expect(done).toBe(false);
    held.open();
    await disposal;
    await outcome;
    expect(seen).toEqual(['Ship']);
    expect(workflowStore.get('w')).toMatchObject({ status: 'running', completedSteps: ['a'] });
    expect(ark.eventBus.getSubscribers()).toEqual([]);
  });

  it('delivers the events of a handler that send() did not wait for', async () => {
    const { ark, seen, Paid, Ship } = boot();
    ark.eventBus.subscribe(Paid, async () => {
      await pause(20);
      await ark.eventBus.publish(Ship, {});
    });
    await ark.send(Paid, {}, { ephemeral: false });
    await ark.dispose();
    expect(seen).toEqual(['Paid', 'Ship']);
  });

  it('delivers events that a caller publishes one after the other', async () => {
    const { ark, seen, Paid, Ship, Refund } = boot();
    ark.eventBus.subscribe(Paid, () => pause(10));
    const job = (async () => {
      for (const next of [Paid, Ship, Refund]) await ark.eventBus.publish(next, {});
    })();
    await ark.dispose();
    await job;
    expect(seen).toEqual(['Paid', 'Ship', 'Refund']);
  });

  it('waits for a detached broker handoff and for a message that the broker already handed over', async () => {
    const sent: string[] = [];
    let deliver!: (event: DomainEvent) => Promise<void>;
    const { ark, seen, Paid, Ship } = boot({
      broker: {
        send: async (event) => {
          await pause(20);
          sent.push(event.intent);
        },
        onInbound: (next) => void (deliver = next),
      },
    });
    await ark.send(Paid, {}, { transport: 'broker', ephemeral: false });
    const disposal = ark.dispose();
    await pause(5);
    await deliver(Ship({}));
    await disposal;
    expect(sent).toEqual(['Domain.Paid']);
    expect(seen).toEqual(['Ship']);
    await deliver(Ship({}));
    expect(seen).toEqual(['Ship']);
  });

  it('compensates a real last failure while the refund handler still exists', async () => {
    const { ark, seen, Refund } = boot();
    const held = gate();
    ark.workflowEngine.register({
      name: 'W',
      steps: [
        {
          name: 'charge',
          execute: () => undefined,
          compensate: (_payload, bus) => bus.publish(Refund, {}),
        },
        { name: 'ship', execute: () => held.opened },
      ],
    });
    const outcome = expect(ark.workflowEngine.start('W', {}, { id: 'w' })).rejects.toThrow('declined');
    await pause(5);
    const disposal = ark.dispose();
    held.fail(new Error('declined'));
    await disposal;
    await outcome;
    expect(seen).toEqual(['Refund']);
    expect(await ark.workflowEngine.get('w')).toMatchObject({ status: 'failed' });
  });

  it('saves a workflow that an event starts during the drain, so resume() can run it', async () => {
    const workflowStore = new InMemoryWorkflowStore();
    let ran = 0;
    const start = () => {
      const kernel = boot({ workflowStore });
      kernel.ark.workflowEngine.register({
        name: 'W',
        startOn: { intent: 'Domain.Ship', mapEventToPayload: () => ({ order: 7 }) },
        steps: [{ name: 'a', execute: () => void (ran += 1) }],
      });
      return kernel;
    };
    const { ark, Paid, Ship } = start();
    ark.eventBus.subscribe(Paid, async () => {
      await pause(20);
      await ark.eventBus.publish(Ship, {});
    });
    await ark.send(Paid, {}, { ephemeral: false });
    await ark.dispose();
    const [saved] = workflowStore.list();
    expect(saved).toMatchObject({ status: 'running', completedSteps: [], context: { order: 7 } });
    expect(ran).toBe(0);
    expect(await start().ark.workflowEngine.resume(saved.id)).toMatchObject({ status: 'completed' });
    expect(ran).toBe(1);
  });

  it('waits for a saga and for an engine that the application made on the kernel bus', async () => {
    const { ark, seen, Ship } = boot();
    const step: WorkflowStep = {
      name: 'only',
      execute: async (_payload, bus) => {
        await pause(20);
        await bus.publish(Ship, {});
      },
    };
    const saga = createSaga({ name: 'S', steps: [step] }, ark.eventBus);
    const engine = createWorkflowEngine(ark.eventBus);
    engine.register({ name: 'W', steps: [step] });
    const runs = Promise.all([saga.run({}), engine.start('W', {})]);
    await ark.dispose();
    await runs;
    expect(seen).toEqual(['Ship', 'Ship']);
    expect(saga.status).toBe('completed');
    await expect(saga.run({})).rejects.toBeInstanceOf(WorkflowDisposedError);
  });

  it('does not need a timer when nothing runs', async () => {
    vi.useFakeTimers();
    try {
      await boot().ark.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('kernel.dispose() at its limit', () => {
  /** `charge` is done; `ship` ends after the limit and publishes, or fails. */
  function late(workflowStore: InMemoryWorkflowStore, hold: Promise<void>) {
    const kernel = boot({ workflowStore, disposeTimeoutMs: 20 });
    kernel.ark.workflowEngine.register({
      name: 'W',
      steps: [
        {
          name: 'charge',
          execute: () => undefined,
          compensate: (_payload, bus) => bus.publish(kernel.Refund, {}),
        },
        {
          name: 'ship',
          execute: async (_payload, bus) => {
            await hold;
            await bus.publish(kernel.Ship, {});
          },
        },
      ],
    });
    return kernel;
  }

  it('resolves, and a step that ends later is not saved: resume() delivers its event', async () => {
    const workflowStore = new InMemoryWorkflowStore();
    const held = gate();
    const { ark, seen } = late(workflowStore, held.opened);
    const outcome = expect(ark.workflowEngine.start('W', {}, { id: 'w' })).rejects.toBeInstanceOf(
      WorkflowDisposedError
    );
    await pause(5);
    await ark.dispose();
    held.open();
    await outcome;
    expect(seen).toEqual([]);
    expect(workflowStore.get('w')).toMatchObject({ status: 'running', completedSteps: ['charge'] });

    const next = late(workflowStore, Promise.resolve());
    expect(await next.ark.workflowEngine.resume('w')).toMatchObject({ status: 'completed' });
    expect(next.seen).toEqual(['Ship']);
  });

  it('a step that fails later is not compensated, and the error keeps the cause', async () => {
    const workflowStore = new InMemoryWorkflowStore();
    const held = gate();
    const { ark } = late(workflowStore, held.opened);
    const run = ark.workflowEngine.start('W', {}, { id: 'w' }).catch((error: unknown) => error);
    await pause(5);
    await ark.dispose();
    held.fail(new Error('declined'));
    const error = await run;
    expect(error).toBeInstanceOf(WorkflowDisposedError);
    expect((error as Error).cause).toMatchObject({ message: 'declined' });
    expect(workflowStore.get('w')).toMatchObject({ status: 'running', completedSteps: ['charge'] });
  });

  it.each(['ends', 'fails'])('a compensation that %s later stays resumable', async (how) => {
    const workflowStore = new InMemoryWorkflowStore();
    const start = (hold: Promise<void>, limit?: number) => {
      const kernel = boot({ workflowStore, disposeTimeoutMs: limit });
      kernel.ark.workflowEngine.register({
        name: 'W',
        steps: [
          {
            name: 'charge',
            execute: () => undefined,
            compensate: async (_payload, bus) => {
              await hold;
              await bus.publish(kernel.Refund, {});
            },
          },
          { name: 'ship', execute: () => Promise.reject(new Error('declined')) },
        ],
      });
      return kernel;
    };
    const held = gate();
    const { ark, seen } = start(held.opened, 20);
    const outcome = expect(ark.workflowEngine.start('W', {}, { id: 'w' })).rejects.toBeInstanceOf(
      WorkflowDisposedError
    );
    await pause(5);
    await ark.dispose();
    if (how === 'ends') held.open();
    else held.fail(new Error('refund down'));
    await outcome;
    expect(seen).toEqual([]);
    expect(workflowStore.get('w')).toMatchObject({ status: 'compensating', error: 'declined' });

    const next = start(Promise.resolve());
    expect(await next.ark.workflowEngine.resume('w')).toMatchObject({ status: 'failed' });
    expect(next.seen).toEqual(['Refund']);
  });

  it('an event that finds no subscriber after dispose() is not marked dispatched', async () => {
    const { ark, seen, Paid, Ship } = boot({ disposeTimeoutMs: 20 });
    const held = gate();
    ark.eventBus.subscribe(Paid, async () => {
      await held.opened;
      await ark.eventBus.publish(Ship, {});
    });
    const run = ark.eventBus.publish(Paid, {});
    await pause(5);
    await ark.dispose();
    held.open();
    await run;
    expect(seen).toEqual(['Paid']);
    const status = (await ark.eventBuffer.list()).map((row) => [row.event.intent, row.status]);
    expect(status).toEqual([
      ['Domain.Paid', 'dispatched'],
      ['Domain.Ship', 'pending'],
    ]);
  });

  it('a handler that awaits dispose() waits only until the limit', async () => {
    const { ark, Paid } = boot({ disposeTimeoutMs: 20 });
    ark.eventBus.subscribe(Paid, () => ark.dispose());
    await ark.eventBus.publish(Paid, {});
    expect(ark.eventBus.getSubscribers()).toEqual([]);
  });

  it('refuses a limit that is not a time', () => {
    for (const disposeTimeoutMs of [-1, Number.NaN, '5' as unknown as number]) {
      expect(() => createStrictArkKernel({ disposeTimeoutMs })).toThrow(RangeError);
    }
    expect(() => createStrictArkKernel({ disposeTimeoutMs: Infinity })).not.toThrow();
  });
});

it('a run that nobody handles still reports its failure to the process', async () => {
  const { ark } = boot();
  ark.workflowEngine.register({
    name: 'W',
    steps: [{ name: 'a', execute: () => Promise.reject(new Error('nobody saw this')) }],
  });
  const reported = new Promise<unknown>((resolve) => {
    const previous = process.listeners('unhandledRejection');
    process.removeAllListeners('unhandledRejection');
    process.once('unhandledRejection', (error) => {
      for (const listener of previous) process.on('unhandledRejection', listener);
      resolve(error);
    });
  });
  void ark.workflowEngine.start('W', {});
  expect(await reported).toMatchObject({ message: 'nobody saw this' });
});
