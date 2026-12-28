import { AsyncLocalStorage } from 'node:async_hooks';
import type { DomainEvent, IntentName } from '../../domain/types';
import { throwFailures } from '../event-bus/errors';
import type {
  CreateProjectionRegistryOptions,
  ProjectionCheckpoint,
  ProjectionDefinition,
  ProjectionRegistry,
  ReadModelStore,
} from './types';

/**
 * Reference in-process read-model store. **Not production durability.**
 * See `docs/production-hardening.md`.
 */
export class InMemoryReadModelStore implements ReadModelStore {
  private readonly states = new Map<string, unknown>();

  load<State = unknown>(name: string): State | undefined {
    return this.states.get(name) as State | undefined;
  }

  save<State = unknown>(name: string, state: State): void {
    this.states.set(name, state);
  }

  clear(name?: string): void {
    if (name) {
      this.states.delete(name);
    } else {
      this.states.clear();
    }
  }
}

function initialState<State>(definition: ProjectionDefinition<State>): State {
  return typeof definition.initialState === 'function'
    ? (definition.initialState as () => State)()
    : definition.initialState;
}

/** One projection of one registry. Two kernels can use the same name or definition. */
interface ProjectionNode {
  readonly definition: ProjectionDefinition;
}

/** Applies that no caller could wait for yet. The outermost apply waits for them. */
interface DeferredApplies {
  readonly runs: Promise<void>[];
  /** False when the outermost apply is over and reads no more runs. */
  open: boolean;
}

/** One running projection, visible to the code that it calls. */
interface ProjectionFrame {
  readonly node: ProjectionNode;
  running: boolean;
  readonly deferred: DeferredApplies;
}

/** Shared by all registries: projections of two kernels can wait for each other. */
const frames = new AsyncLocalStorage<ProjectionFrame>();
/** Projection `from` is running and waits for the queue of projection `to`. */
const waits = new Set<{ from: ProjectionNode; to: ProjectionNode }>();

function isWaitingFor(node: ProjectionNode, target: ProjectionNode): boolean {
  if (node === target) return true;
  return [...waits].some((wait) => wait.from === node && isWaitingFor(wait.to, target));
}

class ProjectionRegistryImpl implements ProjectionRegistry {
  private readonly nodes = new Map<string, ProjectionNode>();
  private readonly checkpoints = new Map<string, ProjectionCheckpoint>();
  /** Last queued apply per projection. Rejections are absorbed; callers see them. */
  private readonly tails = new Map<string, Promise<void>>();
  private readonly store: ReadModelStore;
  private readonly auditTrail?: CreateProjectionRegistryOptions['auditTrail'];

  constructor(options: CreateProjectionRegistryOptions = {}) {
    this.store = options.store ?? new InMemoryReadModelStore();
    this.auditTrail = options.auditTrail;
  }

  register<State>(definition: ProjectionDefinition<State>): void {
    if (this.nodes.has(definition.name)) {
      throw new Error(`Projection "${definition.name}" is already registered.`);
    }
    this.nodes.set(definition.name, { definition: definition as ProjectionDefinition });
    this.checkpoints.set(definition.name, {
      projection: definition.name,
      appliedCount: 0,
    });
  }

  list(): ProjectionDefinition[] {
    return Array.from(this.nodes.values(), (node) => node.definition);
  }

  async apply(event: DomainEvent<IntentName, unknown>): Promise<string[]> {
    const applied: string[] = [];
    const failures: unknown[] = [];
    const active = frames.getStore();
    const caller = active?.running ? active : undefined;
    const deferred: DeferredApplies = caller?.deferred ?? { runs: [], open: true };

    for (const [name, node] of this.nodes) {
      if (!node.definition.sourceIntents.includes(event.intent)) continue;

      const run = this.enqueue(node, deferred, () => this.applyOne(node.definition, event));
      if (caller && isWaitingFor(node, caller.node)) {
        // The queue cannot move until the caller returns. Do not wait for it here.
        deferred.runs.push(run);
        continue;
      }
      const wait = caller && { from: caller.node, to: node };
      if (wait) waits.add(wait);
      try {
        await run;
        applied.push(name);
      } catch (error) {
        failures.push(error);
      } finally {
        if (wait) waits.delete(wait);
      }
    }

    // A publish that its projection did not await can end after the outermost apply. Then
    // nobody else reads the late runs, and no running projection waits for this apply.
    if (!caller || (!caller.running && !deferred.open)) {
      // A deferred apply can defer more, so read the list again each time.
      for (let run = deferred.runs.shift(); run; run = deferred.runs.shift()) {
        await run.catch((error: unknown) => failures.push(error));
      }
      deferred.open = false;
    }

    throwFailures(
      failures,
      `${failures.length} projections failed for intent "${event.intent}": ${failures
        .map((error) => (error instanceof Error ? error.message : String(error)))
        .join('; ')}`
    );
    return applied;
  }

  /**
   * Run `task` after every earlier apply of the same projection. Load, project, and
   * save are separate awaits, so concurrent publishes would otherwise all start from
   * the same state and keep only the last write.
   */
  private enqueue(
    node: ProjectionNode,
    deferred: DeferredApplies,
    task: () => Promise<void>
  ): Promise<void> {
    const { name } = node.definition;
    const run = (this.tails.get(name) ?? Promise.resolve()).then(async () => {
      const frame: ProjectionFrame = { node, running: true, deferred };
      try {
        await frames.run(frame, task);
      } finally {
        frame.running = false;
      }
    });
    this.tails.set(
      name,
      run.catch(() => undefined)
    );
    return run;
  }

  private async applyOne(
    definition: ProjectionDefinition,
    event: DomainEvent<IntentName, unknown>
  ): Promise<void> {
    const current = (await this.store.load(definition.name)) ?? initialState(definition);
    const next = await definition.project(event, current);
    await this.store.save(definition.name, next);

    const previous = this.checkpoints.get(definition.name);
    this.checkpoints.set(definition.name, {
      projection: definition.name,
      appliedCount: (previous?.appliedCount ?? 0) + 1,
      lastIntent: event.intent,
      lastCorrelationId: event.metadata.correlationId,
      updatedAt: new Date().toISOString(),
    });
    await this.auditTrail?.record({
      type: 'projection.applied',
      source: 'Kernel.ProjectionRegistry',
      intent: event.intent,
      correlationId: event.metadata.correlationId,
      causationId: event.metadata.causationId,
      subject: definition.name,
      details: { projection: definition.name },
    });
  }

  async getState<State = unknown>(name: string): Promise<State | undefined> {
    return this.store.load<State>(name);
  }

  getCheckpoint(name: string): ProjectionCheckpoint | undefined {
    return this.checkpoints.get(name);
  }

  getCheckpoints(): ProjectionCheckpoint[] {
    return Array.from(this.checkpoints.values());
  }

  async clear(): Promise<void> {
    await this.store.clear();
    for (const { definition } of this.nodes.values()) {
      this.checkpoints.set(definition.name, {
        projection: definition.name,
        appliedCount: 0,
      });
    }
  }
}

export function createProjectionRegistry(
  options?: CreateProjectionRegistryOptions
): ProjectionRegistry {
  return new ProjectionRegistryImpl(options);
}
