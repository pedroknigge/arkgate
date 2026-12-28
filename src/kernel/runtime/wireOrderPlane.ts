/**
 * Composable ArkOrder <-> ArkRun bridge (ADR 0034 D6/D7).
 *
 * - `absorb` travels through `kernel.publisher(source).send(...)`
 * - `escalate_up` (`target: 'human'`) travels through `raises` (`publisher.publish(...)`)
 * - Every decision is appended to a bounded `decisionTape` visible in
 *   `kernel.getInspectorSnapshot()` and `kernel.getDependencyInformationPackage()`
 * - `restore(previousXi)` runs through the valve (`proposeRelease` -> `apply`)
 *   and records an explicit audit entry + decisionTape record.
 */
import { ingestTravelAction } from '../../domain/arkOrderInvariants';
import type {
  FieldEvent,
  IngestAbsorb,
  IngestEscalateUp,
  IngestResult,
  ProposeResult,
  Release,
  XiRecord,
} from '../../domain/arkOrderTypes';
import type { ArkRunDecisionTapeRecord } from '../../domain/arkRunInformationPackage';
import type { EventMetadata, IntentName } from '../../domain/types';
import type { EventDispatchControl } from '../event-bus';
import { throwFailures } from '../event-bus/errors';
import type { IntentCreator } from '../intent';
import type { OrderPlane } from '../order/createOrderPlane';
import type { ArkRunSendOptions, ArkRunSendResult } from './transport';
import type { ArkKernel, ArkRunPublisher } from './types';

export const DEFAULT_MAX_DECISION_TAPE_SIZE = 500;

export type OrderPlaneTravelAction = 'send' | 'raises' | 'none';

export interface OrderAbsorbDispatch {
  /** `any`: a typed creator does not fit a fixed payload type. The contract checks it. */
  intent: IntentCreator<IntentName, any>;
  payload: unknown;
  options?: Omit<ArkRunSendOptions, 'source'>;
}

export interface OrderEscalateDispatch {
  /** `any` for the same reason as `OrderAbsorbDispatch.intent`. */
  intent: IntentCreator<IntentName, any>;
  payload: unknown;
  metadata?: Partial<EventMetadata>;
  control?: EventDispatchControl;
}

export type OrderPlaneRaiseFn = <N extends IntentName, P>(
  intent: IntentCreator<N, P>,
  payload: P,
  metadata?: Partial<EventMetadata>,
  control?: EventDispatchControl
) => Promise<void>;

export interface WireOrderPlaneOptions {
  /** Registered ArkRun producer intent name for outbound sends and raises. */
  source: IntentName;
  /**
   * Handle an `absorb` residual. Either call the provided `send(...)` helper or
   * return `{ intent, payload, options? }` to send via `kernel.publisher(source).send(...)`.
   * `ingest()` waits for each send that the callback started, awaited or not, and
   * rejects when a send fails and the callback does not handle its promise.
   */
  onAbsorb?: (
    result: IngestAbsorb,
    send: ArkRunPublisher['send']
  ) =>
    | OrderAbsorbDispatch
    | ArkRunSendResult
    | void
    | Promise<OrderAbsorbDispatch | ArkRunSendResult | void>;
  /**
   * Handle an `escalate_up` (`target: 'human'`) residual. Either call the provided
   * `raise(...)` helper or return `{ intent, payload, metadata? }` to raise via
   * `kernel.publisher(source).publish(...)`. `ingest()` waits as for `onAbsorb`.
   */
  onEscalate?: (
    result: IngestEscalateUp,
    raise: OrderPlaneRaiseFn
  ) =>
    | OrderEscalateDispatch
    | void
    | Promise<OrderEscalateDispatch | void>;
  /**
   * Maximum entries kept in the kernel decision tape (oldest evicted first).
   * Default: 500.
   */
  maxDecisionTapeSize?: number;
}

export interface OrderPlaneRestoreOptions {
  reason?: string;
  actor?: string;
}

export interface OrderPlaneRestoreResult {
  release: Release;
  proposal: ProposeResult;
  previousXiHash: string;
  previousVersion: number;
}

export interface OrderPlaneIngestOutcome {
  result: IngestResult;
  travelAction: OrderPlaneTravelAction;
  sendResult?: ArkRunSendResult;
  raised?: boolean;
}

export interface WiredOrderPlane {
  readonly source: IntentName;
  readonly plane: OrderPlane;
  readonly maxDecisionTapeSize: number;
  ingest(event: FieldEvent): Promise<OrderPlaneIngestOutcome>;
  restore(
    previousXi: XiRecord,
    options?: OrderPlaneRestoreOptions
  ): Promise<OrderPlaneRestoreResult>;
  getDecisionTape(): ArkRunDecisionTapeRecord[];
}

function normalizeTapeSize(value: number | undefined): number {
  if (value === undefined) return DEFAULT_MAX_DECISION_TAPE_SIZE;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new RangeError('maxDecisionTapeSize must be a positive integer.');
  }
  return value;
}

function isAbsorbDispatch(value: unknown): value is OrderAbsorbDispatch {
  return (
    value !== null &&
    typeof value === 'object' &&
    'intent' in value &&
    typeof (value as { intent?: unknown }).intent === 'function'
  );
}

function isSendResult(value: unknown): value is ArkRunSendResult {
  return (
    value !== null &&
    typeof value === 'object' &&
    'deliveredVia' in value &&
    'transport' in value
  );
}

function isEscalateDispatch(value: unknown): value is OrderEscalateDispatch {
  return (
    value !== null &&
    typeof value === 'object' &&
    'intent' in value &&
    typeof (value as { intent?: unknown }).intent === 'function'
  );
}

interface StartedDispatch {
  /** Never rejects, so a dispatch that nobody awaits is not an unhandled rejection. */
  readonly outcome: Promise<{ error: unknown } | undefined>;
  /** The callback read the promise, so its failure is the callback's to handle. */
  observed: boolean;
}

function trackDispatch<T>(started: StartedDispatch[], dispatch: Promise<T>): Promise<T> {
  const entry: StartedDispatch = {
    outcome: dispatch.then(
      () => undefined,
      (error: unknown) => ({ error })
    ),
    observed: false,
  };
  started.push(entry);
  // `await` calls an own `then` only when `constructor` is not the native Promise.
  return Object.defineProperties(dispatch, {
    constructor: { value: undefined },
    then: {
      value: (...handlers: Parameters<Promise<T>['then']>) => {
        entry.observed = true;
        return Promise.prototype.then.apply(dispatch, handlers);
      },
    },
  });
}

async function settleDispatches(started: readonly StartedDispatch[]): Promise<void> {
  const failures: unknown[] = [];
  for (const entry of started) {
    const failed = await entry.outcome;
    if (failed && !entry.observed) failures.push(failed.error);
  }
  throwFailures(failures, `${failures.length} ArkOrder dispatches failed.`);
}

function toTapeRecord(result: IngestResult): ArkRunDecisionTapeRecord {
  const payload =
    result.event.payload &&
    typeof result.event.payload === 'object' &&
    !Array.isArray(result.event.payload)
      ? (result.event.payload as Record<string, string | number | boolean | null>)
      : undefined;
  return {
    xiHash: result.xiHash,
    event: {
      kind: result.event.kind,
      ...(payload ? { payload } : {}),
    },
    residual: {
      kind: result.kind,
      eventId: result.eventId,
      ...(result.kind !== 'absorb' ? { reasonCode: result.reasonCode } : {}),
      ...(result.kind === 'escalate_up' ? { target: result.target } : {}),
    },
  };
}

function buildRestoreDelta(currentXi: XiRecord, targetXi: XiRecord): Record<string, unknown> {
  const removed = Object.keys(currentXi).map((key) => [key, undefined]);
  return { ...Object.fromEntries(removed), ...targetXi };
}

/**
 * Bridge an ArkOrder `OrderPlane` into an ArkRun `ArkKernel`.
 */
export function wireOrderPlane(
  kernel: ArkKernel,
  plane: OrderPlane,
  options: WireOrderPlaneOptions
): WiredOrderPlane {
  const maxDecisionTapeSize = normalizeTapeSize(options.maxDecisionTapeSize);
  const publisher = kernel.publisher(options.source);

  return {
    source: options.source,
    plane,
    maxDecisionTapeSize,

    async ingest(event: FieldEvent): Promise<OrderPlaneIngestOutcome> {
      const result = plane.ingest(event);
      const travelAction = ingestTravelAction(result);

      kernel.recordDecisionTape(toTapeRecord(result), maxDecisionTapeSize);
      await kernel.auditTrail.record({
        type: 'order.decision',
        source: options.source,
        subject: result.eventId,
        details: {
          kind: result.kind,
          eventKind: result.event.kind,
          xiHash: result.xiHash,
          travelAction,
          ...(result.kind !== 'absorb'
            ? { reasonCode: result.reasonCode, reason: result.reason }
            : {}),
          ...(result.kind === 'escalate_up' ? { target: result.target } : {}),
        },
      });

      let sendResult: ArkRunSendResult | undefined;
      let raised = false;
      const started: StartedDispatch[] = [];

      if (travelAction === 'send' && result.kind === 'absorb' && options.onAbsorb) {
        const deliver: ArkRunPublisher['send'] = async (intent, payload, sendOptions) => {
          const outcome = await publisher.send(intent, payload, sendOptions);
          sendResult = outcome;
          return outcome;
        };
        const trackedSend: ArkRunPublisher['send'] = (...args) =>
          trackDispatch(started, deliver(...args));
        const returned = await options.onAbsorb(result, trackedSend);
        if (isAbsorbDispatch(returned)) {
          sendResult = await trackedSend(
            returned.intent,
            returned.payload,
            returned.options
          );
        } else if (isSendResult(returned)) {
          sendResult = returned;
        }
      } else if (
        travelAction === 'raises' &&
        result.kind === 'escalate_up' &&
        options.onEscalate
      ) {
        const deliver: OrderPlaneRaiseFn = async (intent, payload, metadata, control) => {
          await publisher.publish(intent, payload, metadata, control);
          raised = true;
        };
        const trackedRaise: OrderPlaneRaiseFn = (...args) =>
          trackDispatch(started, deliver(...args));
        const returned = await options.onEscalate(result, trackedRaise);
        if (isEscalateDispatch(returned)) {
          await trackedRaise(
            returned.intent,
            returned.payload,
            returned.metadata,
            returned.control
          );
        }
      }
      await settleDispatches(started);

      return {
        result,
        travelAction,
        ...(sendResult ? { sendResult } : {}),
        ...(raised ? { raised } : {}),
      };
    },

    async restore(
      previousXi: XiRecord,
      restoreOptions?: OrderPlaneRestoreOptions
    ): Promise<OrderPlaneRestoreResult> {
      const before = plane.current();
      const delta = before ? buildRestoreDelta(before.xi, previousXi) : { ...previousXi };
      const proposal = plane.proposeRelease(delta);
      const release = plane.apply(proposal);
      const previousXiHash = before!.xiHash;
      const previousVersion = before!.version;

      // Same turn as apply(): a decision taken while the audit store is awaited, or an
      // audit store that rejects, must not displace the restore on the tape.
      kernel.recordDecisionTape(
        {
          xiHash: release.xiHash,
          event: {
            kind: 'order.restore',
            payload: {
              previousXiHash,
              previousVersion,
              nextVersion: release.version,
              ...(restoreOptions?.reason ? { reason: restoreOptions.reason } : {}),
              ...(restoreOptions?.actor ? { actor: restoreOptions.actor } : {}),
            },
          },
          residual: {
            kind: 'absorb',
            reasonCode: 'restore',
            eventId: `restore:v${previousVersion}->v${release.version}`,
          },
        },
        maxDecisionTapeSize
      );

      await kernel.auditTrail.record({
        type: 'order.restored',
        source: options.source,
        actor: restoreOptions?.actor,
        subject: release.xiHash,
        details: {
          previousXiHash,
          previousVersion,
          nextXiHash: release.xiHash,
          nextVersion: release.version,
          blastRadius: [...proposal.blastRadius],
          invalidations: [...proposal.invalidations],
          ...(restoreOptions?.reason ? { reason: restoreOptions.reason } : {}),
        },
      });

      return {
        release,
        proposal,
        previousXiHash,
        previousVersion,
      };
    },

    getDecisionTape() {
      return kernel.getDecisionTape();
    },
  };
}
