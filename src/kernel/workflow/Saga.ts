/**
 * In-process workflow engine with durable-store seams.
 */

import type { AuditRecordType } from '../audit';
import type { EventBus } from '../event-bus';
import { EventBusImpl } from '../event-bus/EventBus';
import type {
  CreateWorkflowEngineOptions,
  InMemoryWorkflowStoreOptions,
  SagaContext,
  SagaDefinition,
  SagaInstance,
  WorkflowDefinition,
  WorkflowEngine,
  WorkflowSnapshot,
  WorkflowStep,
  WorkflowStore,
} from './types';
import { ActiveWork, MAX_TIMER_MS } from '../activeWork';
import { nextRuntimeId } from '../runtimeIds';

function createWorkflowId(prefix: string): string {
  return nextRuntimeId(prefix);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The engine or its kernel was disposed. The stored snapshot stays resumable. `cause` is
 * the error of a step that failed after the kernel cleared its subscriptions.
 */
export class WorkflowDisposedError extends Error {
  constructor(cause?: unknown) {
    super(
      'The workflow engine is disposed. Resume the workflow on a new kernel.',
      cause === undefined ? undefined : { cause }
    );
    this.name = 'WorkflowDisposedError';
  }
}

async function withTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number | undefined,
  stepName: string
): Promise<T> {
  const controller = new AbortController();
  if (timeoutMs === undefined) return operation(controller.signal);

  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<T>((_, reject) => {
    timeout = setTimeout(() => {
      const error = new Error(`Workflow step "${stepName}" timed out after ${timeoutMs}ms.`);
      controller.abort(error);
      reject(error);
    }, Math.min(timeoutMs, MAX_TIMER_MS));
  });

  try {
    return await Promise.race([operation(controller.signal), timeoutPromise]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

/** Detached copy: a stored checkpoint must not share mutable state with the live run. */
function copySnapshot<P extends SagaContext>(
  snapshot: WorkflowSnapshot<P>
): WorkflowSnapshot<P> {
  return {
    ...snapshot,
    context: { ...snapshot.context },
    completedSteps: [...snapshot.completedSteps],
    attempts: { ...snapshot.attempts },
  };
}

/**
 * Snapshots that a workflow engine is running and has saved at least once. Between two
 * saves the engine changes no attempt record but the one of `currentStep`.
 */
const engineRuns = new WeakSet<object>();

/**
 * Attempts for the next checkpoint. The store owns the record of the last checkpoint and
 * drops that checkpoint now, so an engine run reuses it: a full copy at each save makes a
 * long workflow quadratic.
 */
function nextAttempts(
  snapshot: WorkflowSnapshot,
  stored: WorkflowSnapshot | undefined
): Record<string, number> {
  if (!stored || !engineRuns.has(snapshot)) return { ...snapshot.attempts };
  const step = snapshot.currentStep;
  if (step !== undefined && Object.hasOwn(snapshot.attempts, step)) {
    stored.attempts[step] = snapshot.attempts[step];
  }
  return stored.attempts;
}

/**
 * Reference in-process workflow store. **Not production durability.**
 * See `docs/production-hardening.md`.
 */
export class InMemoryWorkflowStore implements WorkflowStore {
  private readonly snapshots = new Map<string, WorkflowSnapshot>();
  /** Ids of completed / failed workflows, first finished first. */
  private readonly finished = new Set<string>();
  private readonly maxRecords: number;

  constructor(options: InMemoryWorkflowStoreOptions = {}) {
    this.maxRecords = options.maxRecords ?? Infinity;
  }

  save<P extends SagaContext>(snapshot: WorkflowSnapshot<P>, _tx?: unknown): void {
    const existing = this.snapshots.get(snapshot.id);
    if (existing && existing.version !== snapshot.version) {
      throw new Error(`Optimistic concurrency conflict for workflow ${snapshot.id}`);
    }
    const version = (snapshot.version ?? 0) + 1;
    this.snapshots.set(snapshot.id, {
      ...snapshot,
      version,
      context: { ...snapshot.context },
      completedSteps: [...snapshot.completedSteps],
      attempts: nextAttempts(snapshot, existing),
    });
    snapshot.version = version; // Mutate input to match saved state
    if (snapshot.status === 'completed' || snapshot.status === 'failed') {
      this.finished.add(snapshot.id);
    } else {
      this.finished.delete(snapshot.id);
    }
    this.evictFinished();
  }

  private evictFinished(): void {
    if (this.snapshots.size <= this.maxRecords) return;
    for (const id of this.finished) {
      this.finished.delete(id);
      this.snapshots.delete(id);
      if (this.snapshots.size <= this.maxRecords) return;
    }
  }

  get<P extends SagaContext = SagaContext>(id: string, _tx?: unknown): WorkflowSnapshot<P> | undefined {
    const snapshot = this.snapshots.get(id) as WorkflowSnapshot<P> | undefined;
    return snapshot ? copySnapshot(snapshot) : undefined;
  }

  list(workflowName?: string): WorkflowSnapshot[] {
    return Array.from(this.snapshots.values())
      .filter((snapshot) => !workflowName || snapshot.workflowName === workflowName)
      .map(copySnapshot);
  }

  claim(workerId: string, timeoutMs: number, workflowName?: string): WorkflowSnapshot | undefined {
    const now = Date.now();
    for (const snapshot of this.snapshots.values()) {
      if (workflowName && snapshot.workflowName !== workflowName) continue;
      if (snapshot.status !== 'running' && snapshot.status !== 'compensating') continue;
      const isExpired = snapshot.expiresAt ? new Date(snapshot.expiresAt).getTime() < now : true;
      if (!snapshot.ownerId || isExpired) {
        snapshot.ownerId = workerId;
        snapshot.expiresAt = new Date(now + timeoutMs).toISOString();
        snapshot.version = (snapshot.version ?? 0) + 1;
        return copySnapshot(snapshot);
      }
    }
    return undefined;
  }

  clear(): void {
    this.snapshots.clear();
    this.finished.clear();
  }
}

type WorkflowAuditType = Extract<AuditRecordType, `workflow.${string}`>;

class WorkflowEngineImpl implements WorkflowEngine {
  private readonly definitions = new Map<string, WorkflowDefinition>();
  private readonly store: WorkflowStore;
  private disposed = false;
  /** Ends each running retry delay now. */
  private readonly wakeups = new Set<() => void>();
  /** Runs count as work of the bus, so the kernel that owns the bus can wait for them. */
  private readonly work: ActiveWork;

  constructor(
    private readonly bus: EventBus,
    private readonly options: CreateWorkflowEngineOptions = {}
  ) {
    this.store = options.store ?? new InMemoryWorkflowStore();
    this.work = bus instanceof EventBusImpl ? bus.work : new ActiveWork();
  }

  register<P extends SagaContext>(definition: WorkflowDefinition<P>): void {
    if (this.definitions.has(definition.name)) {
      throw new Error(`Workflow "${definition.name}" is already registered.`);
    }

    const names = new Set<string>();
    for (const step of definition.steps) {
      if (names.has(step.name)) {
        throw new Error(
          `Workflow "${definition.name}" has duplicate step name "${step.name}".`
        );
      }
      names.add(step.name);
    }

    this.definitions.set(definition.name, definition as WorkflowDefinition);

    if (definition.startOn) {
      const trigger = definition.startOn;
      this.bus.subscribe(trigger.intent, async (event) => {
        await this.start(definition.name, trigger.mapEventToPayload(event));
      });
    }
  }

  start<P extends SagaContext>(
    workflowName: string,
    initialPayload: P,
    options: { id?: string; tx?: unknown; version?: number } = {}
  ): Promise<WorkflowSnapshot<P>> {
    return this.work.track(this.runStart(workflowName, initialPayload, options));
  }

  private async runStart<P extends SagaContext>(
    workflowName: string,
    initialPayload: P,
    options: { id?: string; tx?: unknown; version?: number }
  ): Promise<WorkflowSnapshot<P>> {
    // While the kernel drains, the start is saved and the first step rejects: an event
    // that starts a workflow must not be lost.
    this.assertBusOpen();
    const definition = this.definitions.get(workflowName) as
      | WorkflowDefinition<P>
      | undefined;

    if (!definition) {
      throw new Error(`Workflow "${workflowName}" is not registered.`);
    }

    const now = new Date().toISOString();
    const snapshot: WorkflowSnapshot<P> = {
      id: options.id ?? createWorkflowId(workflowName),
      version: options.version ?? 0,
      workflowName,
      status: 'running',
      context: { ...initialPayload },
      completedSteps: [],
      attempts: {},
      startedAt: now,
      updatedAt: now,
    };

    await this.checkpoint(snapshot, options.tx);
    await this.audit('workflow.started', snapshot, { workflowName });

    return this.executeSnapshot(snapshot, definition, options.tx);
  }

  resume<P extends SagaContext>(
    id: string,
    options: { tx?: unknown } = {}
  ): Promise<WorkflowSnapshot<P> | undefined> {
    return this.work.track(this.runResume<P>(id, options));
  }

  private async runResume<P extends SagaContext>(
    id: string,
    options: { tx?: unknown }
  ): Promise<WorkflowSnapshot<P> | undefined> {
    this.assertActive();
    const snapshot = await this.get<P>(id, options.tx);
    if (!snapshot) return undefined;

    if (snapshot.status !== 'running' && snapshot.status !== 'compensating') {
      return snapshot; // already finished
    }

    const definition = this.definitions.get(snapshot.workflowName) as
      | WorkflowDefinition<P>
      | undefined;
      
    if (!definition) {
      throw new Error(`Workflow "${snapshot.workflowName}" is not registered.`);
    }

    if (snapshot.status === 'compensating') {
      // The forward run already failed. Finish the undo; never run remaining steps.
      const cause = snapshot.error ?? `Workflow "${snapshot.workflowName}" failed.`;
      await this.compensateAndFail(snapshot, definition, new Error(cause), options.tx);
      return copySnapshot(snapshot);
    }

    return this.executeSnapshot(snapshot, definition, options.tx);
  }

  private async executeSnapshot<P extends SagaContext>(
    snapshot: WorkflowSnapshot<P>,
    definition: WorkflowDefinition<P>,
    tx?: unknown
  ): Promise<WorkflowSnapshot<P>> {
    try {
      // Resume from where it left off
      const completed = new Set(snapshot.completedSteps);
      const remainingSteps = definition.steps.filter((step) => !completed.has(step.name));

      for (const step of remainingSteps) {
        await this.runStep(snapshot, step, tx);
      }

      snapshot.status = 'completed';
      snapshot.currentStep = undefined;
      snapshot.completedAt = new Date().toISOString();
      snapshot.updatedAt = snapshot.completedAt;
      await this.checkpoint(snapshot, tx);
      await this.audit('workflow.completed', snapshot, { workflowName: snapshot.workflowName });
      return copySnapshot(snapshot);
    } catch (err) {
      const stopped = this.asDisposal(err);
      if (stopped) throw stopped;
      await this.compensateAndFail(snapshot, definition, err, tx);
      throw err;
    }
  }

  private async compensateAndFail<P extends SagaContext>(
    snapshot: WorkflowSnapshot<P>,
    definition: WorkflowDefinition<P>,
    err: unknown,
    tx?: unknown
  ): Promise<void> {
    await this.compensate(snapshot, definition.steps, err, tx);
    snapshot.status = 'failed';
    snapshot.currentStep = undefined;
    snapshot.updatedAt = new Date().toISOString();
    await this.checkpoint(snapshot, tx);
    await this.auditFailurePath('workflow.failed', snapshot, {
      workflowName: snapshot.workflowName,
      error: snapshot.error,
      failedStep: snapshot.failedStep,
    });
  }

  dispose(): void {
    this.disposed = true;
    for (const wake of this.wakeups) wake();
  }

  private assertActive(): void {
    if (this.disposed) throw new WorkflowDisposedError();
    this.assertBusOpen();
  }

  /** The kernel cleared the subscriptions: an event that a step publishes reaches nobody. */
  private get busClosed(): boolean {
    return this.bus instanceof EventBusImpl && this.bus.closed;
  }

  private assertBusOpen(): void {
    if (this.busClosed) throw new WorkflowDisposedError();
  }

  /**
   * The error of a run that stopped because of this disposal, or undefined for a real
   * failure. A disposed engine that a step uses is a real failure of that step.
   */
  private asDisposal(error: unknown): WorkflowDisposedError | undefined {
    const own = error instanceof WorkflowDisposedError ? error : undefined;
    if (this.busClosed) return own ?? new WorkflowDisposedError(error);
    return this.disposed ? own : undefined;
  }

  private async checkpoint<P extends SagaContext>(
    snapshot: WorkflowSnapshot<P>,
    tx?: unknown
  ): Promise<void> {
    await this.store.save(snapshot, tx);
    engineRuns.add(snapshot);
  }

  /** Wait before a retry; `dispose()` ends the wait and frees the timer. */
  private async pause(ms: number): Promise<void> {
    if (this.disposed) return;
    await new Promise<void>((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        this.wakeups.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, Math.min(ms, MAX_TIMER_MS));
      this.wakeups.add(wake);
    });
  }

  async get<P extends SagaContext = SagaContext>(
    id: string,
    tx?: unknown
  ): Promise<WorkflowSnapshot<P> | undefined> {
    return this.store.get<P>(id, tx);
  }

  async list(workflowName?: string): Promise<WorkflowSnapshot[]> {
    return this.store.list(workflowName);
  }

  private async runStep<P extends SagaContext>(
    snapshot: WorkflowSnapshot<P>,
    step: WorkflowStep<P>,
    tx?: unknown
  ): Promise<void> {
    const retry = step.retry ?? this.options.defaultRetry ?? { attempts: 1 };
    const maxAttempts = Math.max(1, retry.attempts);

    this.assertActive();
    snapshot.currentStep = step.name;
    snapshot.updatedAt = new Date().toISOString();
    await this.checkpoint(snapshot, tx);

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      this.assertActive();
      snapshot.attempts[step.name] = attempt;
      await this.checkpoint(snapshot, tx);

      let result: Partial<P> | void;
      try {
        result = await withTimeout(
          (signal) => Promise.resolve(step.execute(snapshot.context, this.bus, signal)),
          step.timeoutMs,
          step.name
        );
      } catch (err) {
        const stopped = this.asDisposal(err);
        if (stopped) throw stopped;
        if (attempt < maxAttempts) {
          if (retry.delayMs) await this.pause(retry.delayMs);
          continue;
        }

        snapshot.failedStep = step.name;
        snapshot.updatedAt = new Date().toISOString();
        await this.checkpoint(snapshot, tx);
        await this.auditFailurePath('workflow.step.failed', snapshot, {
          step: step.name,
          attempt,
          error: errorMessage(err),
        });
        throw err;
      }

      // The events of this step may have reached nobody. Run it again on resume.
      this.assertBusOpen();
      // Retry only the step effect. Once execute resolves, persistence or audit
      // failures are terminal and must never repeat an already-successful effect.
      if (result) Object.assign(snapshot.context, result);
      snapshot.completedSteps.push(step.name);
      snapshot.currentStep = undefined;
      snapshot.updatedAt = new Date().toISOString();
      await this.checkpoint(snapshot, tx);
      await this.audit('workflow.step.completed', snapshot, {
        step: step.name,
        attempt,
      });
      return;
    }

    throw new Error(`Workflow step "${step.name}" did not complete.`);
  }

  private async compensate<P extends SagaContext>(
    snapshot: WorkflowSnapshot<P>,
    steps: WorkflowStep<P>[],
    error: unknown,
    tx?: unknown
  ): Promise<void> {
    snapshot.status = 'compensating';
    snapshot.error = errorMessage(error);
    snapshot.updatedAt = new Date().toISOString();
    await this.checkpoint(snapshot, tx);

    const completedNames = new Set(snapshot.completedSteps);
    const completed = steps.filter((step) => completedNames.has(step.name));

    for (let index = completed.length - 1; index >= 0; index -= 1) {
      const step = completed[index];
      if (!step.compensate) continue;

      this.assertBusOpen();
      let failure: { error: unknown } | undefined;
      try {
        await Promise.resolve(step.compensate(snapshot.context, this.bus, error));
      } catch (compensationError) {
        failure = { error: compensationError };
      }
      // The snapshot stays `compensating`, so resume() does this undo again.
      this.assertBusOpen();
      if (failure) {
        await this.auditFailurePath('workflow.step.failed', snapshot, {
          step: step.name,
          compensation: true,
          error: errorMessage(failure.error),
        });
        continue;
      }
      await this.auditFailurePath('workflow.compensation.completed', snapshot, {
        step: step.name,
      });
    }
  }

  /**
   * Audit while the run is already failing. A broken audit trail must not skip the
   * remaining compensations or replace the original error the caller receives.
   */
  private async auditFailurePath<P extends SagaContext>(
    type: WorkflowAuditType,
    snapshot: WorkflowSnapshot<P>,
    details: unknown
  ): Promise<void> {
    try {
      await this.audit(type, snapshot, details);
    } catch {
      /* The workflow already rejects with its original error. */
    }
  }

  private async audit<P extends SagaContext>(
    type: WorkflowAuditType,
    snapshot: WorkflowSnapshot<P>,
    details?: unknown
  ): Promise<void> {
    await this.options.auditTrail?.record({
      type,
      source: 'Kernel.WorkflowEngine',
      subject: snapshot.id,
      details,
    });
  }
}

export function createWorkflowEngine(
  bus: EventBus,
  options?: CreateWorkflowEngineOptions
): WorkflowEngine {
  return new WorkflowEngineImpl(bus, options);
}

export function createSaga<P extends SagaContext = SagaContext>(
  def: SagaDefinition<P>,
  bus: EventBus,
  options: CreateWorkflowEngineOptions & { id?: string } = {}
): SagaInstance<P> {
  const engine = new WorkflowEngineImpl(bus, options);
  const definition: WorkflowDefinition<P> = { name: def.name, steps: def.steps };
  engine.register(definition);

  const sagaId = options.id ?? createWorkflowId(def.name);
  let status: SagaInstance<P>['status'] = 'idle';
  let completedStepNames: string[] = [];
  /** Stored version of this instance's own finished run, so `run()` can run again. */
  let finishedVersion: number | undefined;

  return {
    id: sagaId,
    definition: def,
    get status() {
      return status;
    },
    get completedSteps() {
      return [...completedStepNames];
    },
    async run(initialPayload: P) {
      status = 'running';
      completedStepNames = [];
      try {
        const snapshot = await engine.start(def.name, initialPayload, {
          id: sagaId,
          version: finishedVersion,
        });
        finishedVersion = snapshot.version;
        status = snapshot.status === 'waiting' ? 'idle' : snapshot.status;
        completedStepNames = [...snapshot.completedSteps];
      } catch (err) {
        const snapshot = await engine.get<P>(sagaId);
        status =
          snapshot?.status === 'waiting' ? 'idle' : (snapshot?.status ?? 'failed');
        completedStepNames = snapshot?.completedSteps ?? [];
        if (snapshot?.status === 'failed') finishedVersion = snapshot.version;
        throw err;
      }
    },
  };
}
