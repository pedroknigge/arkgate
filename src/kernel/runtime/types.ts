import type { AuditTrail } from '../audit';
import type { DependencyGraph } from '../graph';
import type { EventContractRegistry } from '../event-contracts';
import type { IntentRegistry } from '../intent';
import type { ArchitectureProfile, ArkCheckConfig } from '../layers';
import type { ArkManifest } from '../manifest';
import type { MetadataRegistry } from '../metadata';
import type { ObservabilityReporter } from '../observability';
import type { Policy, PolicyEngine } from '../policy';
import type { ProjectionRegistry } from '../projections';
import type {
  EventBus,
  EventPublisher,
  ObservedLayerFlowMode,
  TraceSink,
  Unsubscribe,
} from '../event-bus';
import type { IntentCreator } from '../intent';
import type { IntentName } from '../../domain/types';
import type { EventBufferStore } from '../outbox';
import type { WorkflowEngine, WorkflowStore } from '../workflow';
import type {
  ArkRunDecisionTapeRecord,
  DependencyInformationPackage,
} from '../../domain/arkRunInformationPackage';
import type { ArkRunGraph, ArkRunGraphQuery } from '../../domain/arkRunGraph';
import type {
  ArkRunInspectorBind,
  ArkRunInspectorSnapshot,
} from '../../domain/arkRunInspector';
import type { ArkRunComponentContainer } from './componentRegistry';
import type { ArkRunInspectorHandle, StartArkRunInspectorOptions } from './inspector';
import type {
  ArkRunBrokerAdapter,
  ArkRunSendOptions,
  ArkRunSendResult,
} from './transport';

export interface ArkKernel extends ArkRunComponentContainer {
  instanceId: string;
  profile: ArchitectureProfile;
  registry: IntentRegistry;
  graph: DependencyGraph;
  metadata: MetadataRegistry;
  auditTrail: AuditTrail;
  eventContracts: EventContractRegistry;
  eventBuffer: EventBufferStore;
  /** @deprecated Use eventBuffer. */
  outbox: EventBufferStore;
  projections: ProjectionRegistry;
  policyEngine: PolicyEngine;
  eventBus: EventBus;
  workflowEngine: WorkflowEngine;
  observability: ObservabilityReporter;
  publisher<N extends IntentName, P>(
    source: N | IntentCreator<N, P>
  ): ArkRunPublisher;
  /**
   * One send site for local / localBlocking / broker (ADR 0024).
   * Missing broker falls back to in-process local delivery — not cloud portability.
   */
  send<N extends IntentName, P>(
    intent: IntentCreator<N, P>,
    payload: P,
    options?: ArkRunSendOptions
  ): Promise<ArkRunSendResult>;
  /** Subscribe a real-time trace sink on the kernel event bus. */
  subscribeTrace(sink: TraceSink): Unsubscribe;
  /** Append a sanitized Order decision tape entry (bounded). */
  recordDecisionTape(record: ArkRunDecisionTapeRecord, maxSize?: number): void;
  /** Current bounded Order decision tape entries (defensive copy). */
  getDecisionTape(): ArkRunDecisionTapeRecord[];
  /** Tooling snapshot of ids, lifetime, and declarations — never construction. */
  getDependencyInformationPackage(): DependencyInformationPackage;
  /**
   * Process or technical graph slice of the information package.
   * Optional nodeIds, degreesOfSeparation, and include/exclude query.
   * Mermaid is a helper string on the result — never a score.
   */
  requestGraph(query?: ArkRunGraphQuery): ArkRunGraph;
  /**
   * Inspector snapshot (package + transport facts + observability). Never
   * includes factories, live instances, broker adapters, or input DTOs.
   */
  getInspectorSnapshot(bind?: ArkRunInspectorBind): ArkRunInspectorSnapshot;
  /**
   * Opt-in loopback inspector. Refuses NODE_ENV=production and public binds.
   * Loads HTTP only when called.
   */
  startInspector(options?: StartArkRunInspectorOptions): Promise<ArkRunInspectorHandle>;
  /**
   * Shut the kernel down in this order: unsubscribe broker.onInbound, start no more
   * workflow steps, end workflow retry delays, and stop the inspectors; wait for the
   * running steps, handlers, projections, and broker handoffs, at most
   * `disposeTimeoutMs`; clear the bus subscriptions and trace sinks.
   *
   * A running workflow stops after its current step and stays resumable. A step that
   * ends after the limit is not saved, so `resume()` runs it again. A handler or a step
   * that awaits `dispose()` waits for itself until the limit.
   */
  dispose(): Promise<void>;
  /** Alias for `dispose()`. */
  close(): Promise<void>;
  syncGraph(): void;
  manifest(): ArkManifest;
}

export interface CreateArkKernelOptions {
  /**
   * When true (default), createArkKernel uses the hardened runtime defaults:
   * strict event contracts and hard observed-layer enforcement.
   * Set to false only for explicit migration/legacy paths.
   */
  strict?: boolean;
  profile?: ArchitectureProfile;
  policies?: Policy[];
  auditTrail?: AuditTrail;
  eventContracts?: EventContractRegistry;
  eventBuffer?: EventBufferStore;
  /** @deprecated Use eventBuffer. */
  outbox?: EventBufferStore;
  /** Optional workflow snapshot store (default: in-memory, not durable). */
  workflowStore?: WorkflowStore;
  metadata?: MetadataRegistry;
  projections?: ProjectionRegistry;
  /**
   * Cap for in-memory event history, trace, audit, and event-buffer records, and
   * for finished workflows in the default workflow store.
   * Defaults to DEFAULT_MAX_HISTORY_SIZE (1000); oldest records are evicted
   * first. Pass Infinity for unbounded retention (pre-1.6 behavior).
   */
  maxHistorySize?: number;
  /**
   * Maximum entries kept in the Order decision tape. Default: 500.
   */
  maxDecisionTapeSize?: number;
  /**
   * Longest time in milliseconds that `dispose()` waits for running steps, handlers,
   * projections, and broker handoffs. Default: 5000. Keep it below the grace time of the
   * host (often 10 to 30 seconds). 0 does not wait for work that needs a timer or I/O.
   */
  disposeTimeoutMs?: number;
  autoApplyProjections?: boolean;
  strictRegistry?: boolean;
  validateIntentNaming?: boolean;
  strictEventContracts?: boolean;
  requireKnownSource?: boolean;
  /** When true, rethrow subscriber handler errors (aggregated if multiple fail). */
  rethrowHandlerErrors?: boolean;
  /** Lightweight real-time trace sinks attached to the kernel event bus. */
  traceSinks?: TraceSink[];
  /**
   * Allow `replaceForTest()` / `harness.override()` on this kernel instance.
   * Default: false (disabled outside tests).
   */
  allowOverrides?: boolean;
  /**
   * Enforce observed producer→event layer flows against the profile at runtime.
   * Defaults to 'hard' when strict is true and 'off' when strict is false.
   */
  enforceObservedLayerFlow?: ObservedLayerFlowMode;
  instanceId?: string;
  /**
   * Consumer-injected broker adapter. Absence is normal: broker sends fall back
   * to in-process local delivery. Not cloud portability. This package does not
   * ship cloud SDKs.
   */
  broker?: ArkRunBrokerAdapter;
  /**
   * Await local bus recording / broker adapter handoff before `send()` resolves.
   * Default true (CLI, tests, short-lived workers). Not a durability claim.
   */
  ephemeral?: boolean;
}

export interface ArkRunPublisher extends EventPublisher {
  send<N extends IntentName, P>(
    intent: IntentCreator<N, P>,
    payload: P,
    options?: Omit<ArkRunSendOptions, 'source'>
  ): Promise<ArkRunSendResult>;
}

export interface CreateArkKernelFromConfigOptions
  extends Omit<CreateArkKernelOptions, 'profile'> {
  /** Runtime profile name. Default: config.name or "ark.config.json". */
  profileName?: string;
}

export type ArkKernelConfig = ArkCheckConfig;
