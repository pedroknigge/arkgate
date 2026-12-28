import type { DomainEvent, IntentName } from '../../domain/types';
import type { AuditTrail, MaybePromise } from '../audit';

export interface ProjectionDefinition<State = unknown> {
  name: string;
  sourceIntents: IntentName[];
  initialState: State | (() => State);
  /**
   * Next state for one event. One projection handles one event at a time, in the order
   * of the `apply()` calls. A kernel calls `apply()` when the handlers of the event are
   * done, so a slow handler can put an earlier event after a later one.
   *
   * A publish from here that comes back to this projection, also through other
   * projections, does not wait: that event is applied after this one is saved.
   */
  project(event: DomainEvent<IntentName, unknown>, state: State): MaybePromise<State>;
}

export interface ProjectionCheckpoint {
  projection: string;
  appliedCount: number;
  lastIntent?: string;
  lastCorrelationId?: string;
  updatedAt?: string;
}

/**
 * Pluggable projection/read-model state.
 *
 * **Durability stance (R9):** Default `InMemoryReadModelStore` is reference-only (not
 * production durability). Inject a durable store for production. See
 * `docs/production-hardening.md`.
 */
export interface ReadModelStore {
  load<State = unknown>(name: string): MaybePromise<State | undefined>;
  save<State = unknown>(name: string, state: State): MaybePromise<void>;
  clear(name?: string): MaybePromise<void>;
}

export interface ProjectionRegistry {
  register<State>(definition: ProjectionDefinition<State>): void;
  list(): ProjectionDefinition[];
  apply(event: DomainEvent<IntentName, unknown>): Promise<string[]>;
  getState<State = unknown>(name: string): Promise<State | undefined>;
  getCheckpoint(name: string): ProjectionCheckpoint | undefined;
  getCheckpoints(): ProjectionCheckpoint[];
  clear(): Promise<void>;
}

export interface CreateProjectionRegistryOptions {
  store?: ReadModelStore;
  auditTrail?: AuditTrail;
}
