/**
 * EventBus implementation — public surface + publish orchestration.
 *
 * Publish pipeline stages live in cohesive modules (R8):
 *   guards → interceptors → contract re-check → observed layer flow →
 *   policy → history/outbox/trace → handlers → onPublish hook
 */
import type {
  DomainEvent,
  EventMetadata,
  IntentName,
} from '../../domain/types';
import type {
  EventBus,
  EventBusOptions,
  EventDispatchControl,
  EventHandler,
  EventInterceptor,
  EventInterceptionInfo,
  EventPublisher,
  IntentCreator,
  ObservedLayerFlowMode,
  PublishedEventRecord,
  TraceRecord,
  TraceSink,
  Unsubscribe,
} from './types';
import type { IntentRegistry } from '../intent/IntentRegistry';
import type { DependencyGraph } from '../graph';
import type { ArchitectureProfile } from '../layers';
import type { EventContractRegistry } from '../event-contracts';
import {
  PolicyEngine,
  isLayerPolicy,
} from '../policy';
import { buildPublishPolicyContext } from './policyContext';
import {
  LayerPolicyContextError,
  SourceMetadataOverrideError,
  throwFailures,
} from './errors';
import {
  assertIntentAllowed,
  assertSourceAllowed,
  assertContractAllowed,
} from './publishGuards';
import { applyInterceptors, type RegisteredInterceptor } from './publishInterceptors';
import { assertObservedLayerFlowAllowed } from './observedLayerFlow';
import { enforcePublishPolicy } from './publishPolicy';
import {
  appendTrace as appendTraceToBuffers,
  recordAudit as recordAuditToBuffers,
  recordContractDeprecated,
  recordHandoffFailure,
  recordRawPublishDiagnostic,
  recordSuccessfulPublish,
  settleBufferRecord,
  enrichMetadata,
  type RecordingBuffers,
} from './publishRecording';
import { ActiveWork } from '../activeWork';
import { BoundedLog } from '../boundedLog';
import { nextRuntimeId } from '../runtimeIds';

interface InternalSubscription {
  intentName: string;
  handler: EventHandler<IntentName, unknown>;
  ordinal: number;
  subscriberId?: string;
}

function nextInterceptorRegistrationId(): string {
  return nextRuntimeId('interceptor');
}

export class EventBusImpl<Context = unknown> implements EventBus {
  private readonly subscriptions: InternalSubscription[] = [];
  private readonly subscriptionsByIntent = new Map<string, InternalSubscription[]>();
  private nextSubscriptionOrdinal = 0;
  private readonly interceptors: RegisteredInterceptor[] = [];
  private readonly interceptorsByIntent = new Map<string, RegisteredInterceptor[]>();
  private readonly recording: RecordingBuffers;
  private readonly onPublish?: (event: DomainEvent) => void | Promise<void>;
  private readonly onSoftViolation?: EventBusOptions<Context>['onSoftViolation'];
  private readonly onHandlerError?: EventBusOptions<Context>['onHandlerError'];
  private readonly eventContracts?: EventContractRegistry;
  private readonly strictEventContracts: boolean;
  private readonly requireKnownSource: boolean;
  private readonly architectureProfile?: ArchitectureProfile;
  private readonly enforceObservedLayerFlowMode: ObservedLayerFlowMode;
  private readonly rethrowHandlerErrors: boolean;
  private readonly settleBufferOnLocalDelivery: boolean;
  private readonly policyEngine?: PolicyEngine<Context>;
  private readonly getPolicyContext: (event: DomainEvent) => Context;
  private readonly intentRegistry?: IntentRegistry;
  private readonly dependencyGraph?: DependencyGraph;
  private readonly strictRegistry: boolean;
  private readonly validateIntentNaming: boolean;
  /** Kernel-internal: dispatches, handlers, broker handoffs, and workflow runs in progress. */
  readonly work = new ActiveWork();
  /** Kernel-internal: `dispose()` cleared the subscriptions. */
  closed = false;

  constructor(options: EventBusOptions<Context> = {}) {
    this.onPublish = options.onPublish;
    this.onSoftViolation = options.onSoftViolation;
    this.onHandlerError = options.onHandlerError;
    this.eventContracts = options.eventContracts;
    this.strictEventContracts = options.strictEventContracts ?? false;
    this.requireKnownSource = options.requireKnownSource ?? false;
    this.architectureProfile = options.architectureProfile;
    this.enforceObservedLayerFlowMode = options.enforceObservedLayerFlow ?? 'off';
    this.rethrowHandlerErrors = options.rethrowHandlerErrors ?? false;
    this.settleBufferOnLocalDelivery = options.settleBufferOnLocalDelivery ?? false;
    this.intentRegistry = options.intentRegistry;
    this.dependencyGraph = options.dependencyGraph;
    this.strictRegistry =
      options.strictRegistry ?? options.intentRegistry !== undefined;
    this.validateIntentNaming =
      options.validateIntentNaming ?? this.strictRegistry;

    this.recording = {
      history: new BoundedLog(options.maxHistorySize),
      trace: new BoundedLog(options.maxHistorySize),
      traceSinks: [...(options.traceSinks ?? [])],
      auditTrail: options.auditTrail,
      eventBuffer: options.eventBuffer ?? options.outbox,
      instanceId: options.instanceId,
    };

    if (options.policyEngine) {
      this.policyEngine = options.policyEngine;
    } else if (options.policies && options.policies.length > 0) {
      this.policyEngine = new PolicyEngine(options.policies);
    }

    const allPolicies =
      this.policyEngine?.getPolicies() ?? options.policies ?? [];
    if (
      allPolicies.some(isLayerPolicy) &&
      !options.intentRegistry &&
      !options.dependencyGraph &&
      !options.getPolicyContext
    ) {
      throw new LayerPolicyContextError();
    }

    if (options.getPolicyContext) {
      this.getPolicyContext = options.getPolicyContext;
    } else if (options.intentRegistry || options.dependencyGraph) {
      this.getPolicyContext = buildPublishPolicyContext({
        intentRegistry: options.intentRegistry,
        dependencyGraph: options.dependencyGraph,
      }) as (event: DomainEvent) => Context;
    } else {
      this.getPolicyContext = (event) => ({ event } as Context);
    }
  }

  async publish<N extends IntentName, P>(
    eventOrCreator: DomainEvent<N, P> | IntentCreator<N, P>,
    payloadOrMeta?: P | Partial<EventMetadata>,
    metadata?: Partial<EventMetadata>,
    control?: EventDispatchControl
  ): Promise<void> {
    await this.dispatch(eventOrCreator, payloadOrMeta, metadata, control);
  }

  dispatch<N extends IntentName, P>(
    eventOrCreator: DomainEvent<N, P> | IntentCreator<N, P>,
    payloadOrMeta?: P | Partial<EventMetadata>,
    metadata?: Partial<EventMetadata>,
    control: EventDispatchControl = {}
  ): Promise<DomainEvent<N, P>> {
    return this.work.track(this.runDispatch(eventOrCreator, payloadOrMeta, metadata, control));
  }

  private async runDispatch<N extends IntentName, P>(
    eventOrCreator: DomainEvent<N, P> | IntentCreator<N, P>,
    payloadOrMeta: P | Partial<EventMetadata> | undefined,
    metadata: Partial<EventMetadata> | undefined,
    control: EventDispatchControl
  ): Promise<DomainEvent<N, P>> {
    const notifySubscribers = control.notifySubscribers !== false;
    const awaitHandlers = control.awaitHandlers !== false;
    const runOnPublish = control.runOnPublish !== false;
    let event: DomainEvent<N, P>;
    const rawPublish = typeof eventOrCreator !== 'function';

    if (!rawPublish) {
      const creator = eventOrCreator as IntentCreator<N, P>;
      const payload = payloadOrMeta as P;
      const extraMeta = metadata ?? {};
      const created = creator(payload);
      event = {
        ...created,
        metadata: enrichMetadata(
          created.metadata,
          extraMeta,
          this.recording.instanceId
        ),
      } as DomainEvent<N, P>;
    } else {
      const rawEvent = eventOrCreator as DomainEvent<N, P>;
      const extraMeta =
        (metadata as Partial<EventMetadata>) ??
        (payloadOrMeta as Partial<EventMetadata>) ??
        {};
      event = {
        ...rawEvent,
        metadata: enrichMetadata(
          rawEvent.metadata,
          extraMeta,
          this.recording.instanceId
        ),
      };
    }

    // --- Publish pipeline (order is the product contract) ---

    if (rawPublish && this.strictRegistry) {
      await recordRawPublishDiagnostic(this.recording, event as DomainEvent);
    }

    // 1. Guards: intent + source + contract
    assertIntentAllowed(event.intent, {
      strictRegistry: this.strictRegistry,
      validateIntentNaming: this.validateIntentNaming,
      intentRegistry: this.intentRegistry,
    });
    assertSourceAllowed(event as DomainEvent, {
      requireKnownSource: this.requireKnownSource,
      intentRegistry: this.intentRegistry,
    });
    assertContractAllowed(event as DomainEvent, {
      eventContracts: this.eventContracts,
      strictEventContracts: this.strictEventContracts,
    });

    // 2. Interceptors (may patch payload; contract re-checked per interceptor)
    event = await applyInterceptors(event as DomainEvent<N, P>, {
      interceptorsForIntent: (intent) => this.interceptorsByIntent.get(intent) ?? [],
      eventContracts: this.eventContracts,
      strictEventContracts: this.strictEventContracts,
      appendTrace: (r) => this.appendTrace(r),
      recordAudit: (type, e, details) => this.recordAudit(type, e, details),
    });

    // 3. Contract again after interceptors
    const contractValidation = assertContractAllowed(event as DomainEvent, {
      eventContracts: this.eventContracts,
      strictEventContracts: this.strictEventContracts,
    });
    if (contractValidation?.warnings && contractValidation.warnings.length > 0) {
      await recordContractDeprecated(
        this.recording,
        event as DomainEvent,
        contractValidation.warnings
      );
    }

    // 4. Observed layer flow BEFORE graph edge registration
    await assertObservedLayerFlowAllowed(event as DomainEvent, {
      mode: this.enforceObservedLayerFlowMode,
      architectureProfile: this.architectureProfile,
      appendTrace: (r) => this.appendTrace(r),
      recordAudit: (type, e, details) => this.recordAudit(type, e, details),
    });
    this.dependencyGraph?.registerEventFlow(event.metadata.source, event.intent);

    // Snapshot subscribers before policy hooks so onSoftViolation cannot change
    // who is notified for this publish (preserves pre-R8 semantics).
    const matching = [...(this.subscriptionsByIntent.get(event.intent) ?? [])];
    const lostToDispose = this.closed && matching.length === 0;

    // 5. Policy
    if (this.policyEngine) {
      await enforcePublishPolicy(event as DomainEvent, {
        policyEngine: this.policyEngine,
        getPolicyContext: this.getPolicyContext,
        appendTrace: (r) => this.appendTrace(r),
        recordAudit: (type, e, details) => this.recordAudit(type, e, details),
        onSoftViolation: this.onSoftViolation,
        safeHook: (fn, name, e) => this.safeHook(fn, name, e),
      });
    }

    // 6. History / outbox / published trace
    const { bufferRecord } = await recordSuccessfulPublish(
      this.recording,
      event as DomainEvent,
      notifySubscribers ? matching.length : 0,
      control.tx
    );
    if (bufferRecord) control.onBufferRecord?.(bufferRecord);
    const settleLocally =
      bufferRecord !== undefined &&
      !lostToDispose &&
      (control.settleBufferOnLocalDelivery ?? this.settleBufferOnLocalDelivery);

    // 7. Handlers + onPublish hook
    const handlerWork = (async () => {
      if (notifySubscribers) {
        if (this.rethrowHandlerErrors) {
          const settledHandlers = await Promise.allSettled(
            matching.map((sub) => this.invokeHandler(sub, event as DomainEvent))
          );
          const failures = settledHandlers
            .filter(
              (result): result is PromiseRejectedResult => result.status === 'rejected'
            )
            .map((result) => result.reason);
          throwFailures(
            failures,
            `${failures.length} handlers failed for intent "${event.intent}".`
          );
        } else {
          await Promise.all(
            matching.map((sub) => this.invokeHandler(sub, event as DomainEvent))
          );
        }
      }
      if (runOnPublish && this.onPublish) {
        await this.safeHook(
          () => this.onPublish!(event as DomainEvent),
          'onPublish',
          event as DomainEvent
        );
      }
    })();

    const settled = settleLocally
      ? handlerWork.then(
          () =>
            this.settleBufferRecord(event as DomainEvent, bufferRecord.id, { ok: true }),
          async (error: unknown) => {
            await this.settleBufferRecord(event as DomainEvent, bufferRecord.id, {
              ok: false,
              error,
            });
            throw error;
          }
        )
      : handlerWork;

    if (awaitHandlers) {
      await settled;
    } else {
      void this.work.track(settled).then(undefined, () => {
        /* Avoid unhandled rejection when handlers are not awaited. */
      });
    }

    return event;
  }

  /**
   * Kernel-internal: settle an event-buffer record after the kernel itself
   * finished delivery (e.g. a broker handoff). Not part of the EventBus interface.
   */
  async settleBufferRecord(
    event: DomainEvent,
    bufferRecordId: string,
    outcome: { ok: true } | { ok: false; error: unknown }
  ): Promise<void> {
    await settleBufferRecord(this.recording, event, bufferRecordId, outcome);
  }

  /** Kernel-internal: trace + audit a failed broker handoff (`event.handoffFailed`). */
  async recordHandoffFailure(
    event: DomainEvent,
    error: unknown,
    transport: string
  ): Promise<void> {
    await recordHandoffFailure(this.recording, event, error, transport);
  }

  createPublisher<N extends IntentName, P>(
    source: N | IntentCreator<N, P>
  ): EventPublisher {
    const sourceName =
      typeof source === 'string' ? source : (source as IntentCreator<N, P>).name;

    assertIntentAllowed(sourceName, {
      strictRegistry: this.strictRegistry,
      validateIntentNaming: this.validateIntentNaming,
      intentRegistry: this.intentRegistry,
    });

    return {
      source: sourceName,
      publish: async <EventName extends IntentName, Payload>(
        intent: IntentCreator<EventName, Payload>,
        payload: Payload,
        metadata: Partial<EventMetadata> = {},
        control?: EventDispatchControl
      ) => {
        if (metadata.source && metadata.source !== sourceName) {
          throw new SourceMetadataOverrideError(sourceName, metadata.source);
        }
        await this.publish(
          intent,
          payload,
          {
            ...metadata,
            source: sourceName,
          },
          control
        );
      },
    };
  }

  subscribe<N extends IntentName, P>(
    intent: N | IntentCreator<N, P>,
    handler: EventHandler<N, P>,
    subscriberId?: string
  ): Unsubscribe {
    const intentName =
      typeof intent === 'string' ? intent : (intent as IntentCreator<N, P>).name;

    assertIntentAllowed(intentName, {
      strictRegistry: this.strictRegistry,
      validateIntentNaming: this.validateIntentNaming,
      intentRegistry: this.intentRegistry,
    });

    const id = typeof subscriberId === 'string' ? subscriberId.trim() : '';
    const sub: InternalSubscription = {
      intentName,
      handler: handler as EventHandler<IntentName, unknown>,
      ordinal: this.nextSubscriptionOrdinal,
      ...(id ? { subscriberId: id } : {}),
    };
    this.nextSubscriptionOrdinal += 1;

    this.subscriptions.push(sub);
    const subscriptionsForIntent = this.subscriptionsByIntent.get(intentName) ?? [];
    subscriptionsForIntent.push(sub);
    this.subscriptionsByIntent.set(intentName, subscriptionsForIntent);

    return () => {
      const idx = this.subscriptions.indexOf(sub);
      if (idx >= 0) this.subscriptions.splice(idx, 1);

      const byIntent = this.subscriptionsByIntent.get(intentName);
      if (!byIntent) return;

      const intentIdx = byIntent.indexOf(sub);
      if (intentIdx >= 0) byIntent.splice(intentIdx, 1);
      if (byIntent.length === 0) this.subscriptionsByIntent.delete(intentName);
    };
  }

  registerInterceptor<N extends IntentName, P>(
    intent: N | IntentCreator<N, P>,
    interceptor: EventInterceptor<N, P>,
    interceptorId?: string
  ): string {
    const intentName =
      typeof intent === 'string' ? intent : (intent as IntentCreator<N, P>).name;

    assertIntentAllowed(intentName, {
      strictRegistry: this.strictRegistry,
      validateIntentNaming: this.validateIntentNaming,
      intentRegistry: this.intentRegistry,
    });

    const registration: RegisteredInterceptor = {
      registrationId: nextInterceptorRegistrationId(),
      interceptorId: interceptorId ?? intentName,
      intentName,
      interceptor: interceptor as EventInterceptor<IntentName, unknown>,
      createdAt: new Date().toISOString(),
    };

    this.interceptors.push(registration);
    const interceptorsForIntent = this.interceptorsByIntent.get(intentName) ?? [];
    interceptorsForIntent.push(registration);
    this.interceptorsByIntent.set(intentName, interceptorsForIntent);

    return registration.registrationId;
  }

  unregisterInterceptor(registrationId: string): boolean {
    const interceptor = this.interceptors.find(
      (candidate) => candidate.registrationId === registrationId
    );
    if (!interceptor) return false;

    const idx = this.interceptors.indexOf(interceptor);
    if (idx >= 0) this.interceptors.splice(idx, 1);

    const byIntent = this.interceptorsByIntent.get(interceptor.intentName);
    if (byIntent) {
      const intentIdx = byIntent.indexOf(interceptor);
      if (intentIdx >= 0) byIntent.splice(intentIdx, 1);
      if (byIntent.length === 0) this.interceptorsByIntent.delete(interceptor.intentName);
    }

    return true;
  }

  listInterceptors(intent?: string): EventInterceptionInfo[] {
    return this.interceptors
      .filter((interceptor) => !intent || interceptor.intentName === intent)
      .map((interceptor) => ({
        registrationId: interceptor.registrationId,
        interceptorId: interceptor.interceptorId,
        intent: interceptor.intentName,
        createdAt: interceptor.createdAt,
        lastInterceptedAt: interceptor.lastInterceptedAt,
      }));
  }

  getHistory(): PublishedEventRecord[] {
    return this.recording.history.toArray();
  }

  clearHistory(): void {
    this.recording.history.clear();
  }

  getTrace(): TraceRecord[] {
    return this.recording.trace.toArray();
  }

  clearTrace(): void {
    this.recording.trace.clear();
  }

  subscribeTrace(sink: TraceSink): Unsubscribe {
    // Replace the array: a sink may unsubscribe while a trace is being delivered.
    this.recording.traceSinks = [...this.recording.traceSinks, sink];
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const idx = this.recording.traceSinks.indexOf(sink);
      this.recording.traceSinks = this.recording.traceSinks.filter((_, at) => at !== idx);
    };
  }

  listSubscribedIntents(): string[] {
    return [...this.subscriptionsByIntent.keys()].sort();
  }

  getSubscribers(): Array<{ intent: string; subscriber: string }> {
    return this.subscriptions.map((sub) => {
      const handlerName = typeof sub.handler.name === 'string' ? sub.handler.name : '';
      return {
        intent: sub.intentName,
        subscriber:
          sub.subscriberId ??
          (handlerName.length > 0
            ? handlerName
            : `anonymous:${sub.intentName}:${sub.ordinal}`),
      };
    });
  }

  /** Release all subscriptions, interceptors, and trace sinks for kernel teardown. */
  dispose(): void {
    this.closed = true;
    this.subscriptions.length = 0;
    this.subscriptionsByIntent.clear();
    this.interceptors.length = 0;
    this.interceptorsByIntent.clear();
    this.recording.traceSinks = [];
  }

  private appendTrace(record: TraceRecord): void {
    appendTraceToBuffers(this.recording, record);
  }

  private async recordAudit(
    type: Parameters<typeof recordAuditToBuffers>[1],
    event: DomainEvent,
    details?: unknown
  ): Promise<void> {
    await recordAuditToBuffers(this.recording, type, event, details);
  }

  private async invokeHandler(
    sub: InternalSubscription,
    event: DomainEvent
  ): Promise<void> {
    try {
      await Promise.resolve(sub.handler(event));
    } catch (err) {
      this.appendTrace({
        type: 'handler.error',
        timestamp: new Date().toISOString(),
        intent: event.intent,
        correlationId: event.metadata.correlationId,
        traceId: event.metadata.traceId,
        spanId: event.metadata.spanId,
        details: { error: err instanceof Error ? err.message : String(err) },
      });
      await this.recordAudit('handler.error', event, {
        handlerIntent: sub.intentName,
        error: err instanceof Error ? err.message : String(err),
      });

      if (this.onHandlerError) {
        await this.safeHook(
          () => this.onHandlerError!(err, event, sub.intentName),
          'onHandlerError',
          event
        );
      }

      if (this.rethrowHandlerErrors) {
        throw err;
      }
    }
  }

  private async safeHook(
    fn: () => void | Promise<void>,
    hookName: string,
    event: DomainEvent
  ): Promise<void> {
    try {
      await Promise.resolve(fn());
    } catch (err) {
      this.appendTrace({
        type: 'hook.error',
        timestamp: new Date().toISOString(),
        intent: event.intent,
        correlationId: event.metadata.correlationId,
        traceId: event.metadata.traceId,
        spanId: event.metadata.spanId,
        details: {
          hook: hookName,
          error: err instanceof Error ? err.message : String(err),
        },
      });
      await this.recordAudit('hook.error', event, {
        hook: hookName,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

export function createEventBus<Context = unknown>(
  options?: EventBusOptions<Context>
): EventBus {
  return new EventBusImpl(options);
}
