# Production Hardening

The optional **ArkRun** kernel (`arkgate/runtime`) is currently **experimental**. This page is a
requirements checklist for teams evaluating it, not a claim that the runtime is production-ready.
Branding ArkRun does not close `K01` or ship durable stores. Static ArkGate adoption does not
require it. Construct a kernel with `createStrictArkKernel` (per instance; no process-wide
singleton). See [package-surface.md](package-surface.md).

## Transport ports (RN11 / ADR 0024)

`send()` is local fire-and-forget, local blocking, or broker handoff. Broker adapters are
consumer-injected ports. **ArkRun does not ship cloud broker SDKs.** When no adapter is
bound, broker sends fall back to **in-process local** delivery — that fallback is not
cloud portability. `ephemeral` defaults true (await local recording / adapter accept) and
is **not** a durability claim. `K01` stays parked.

## Durability stance (R9)

**ArkGate does not ship production-durable adapters.** Built-in stores are **reference
InMemory-only** — appropriate for tests, local development, examples, and single-process
demos. They lose all state on process restart. Production systems **must** inject their
own implementations of the store interfaces (or accept that data is ephemeral).

Ark's built-in stores are intentionally in-memory defaults. Production systems should provide
stores that match their durability, ordering, retention, and operational requirements.

## In-Memory Defaults (reference only — not production durability)

These defaults do not survive process restarts:

- `InMemoryAuditStore`
- `InMemoryEventBuffer` (`InMemoryOutboxStore` is a deprecated compatibility alias)
- `InMemoryReadModelStore`
- `InMemoryWorkflowStore`

Use them only when losing state is acceptable. JSDoc on `EventBufferStore`, `AuditStore`,
`ReadModelStore`, and `WorkflowStore` restates this stance at the type level.

## Production Store Checklist

When implementing Ark store interfaces in production, cover these guarantees explicitly:

- Durability: records survive process restarts and deploys.
- Idempotency: repeated writes or dispatch attempts do not corrupt state.
- Ordering: event/outbox ordering is defined where consumers depend on it.
- Concurrency: simultaneous publishers/workers cannot race checkpoints or workflow state.
- Retention: audit and trace records have an explicit retention policy.
- Observability: failed writes and dispatches are visible to operators.
- Migration: schema changes for stored records are versioned.

Workflow `timeoutMs` uses cooperative cancellation: ArkGate aborts the `AbortSignal`
passed as the third `execute` argument, but JavaScript cannot stop an operation that
ignores that signal. Production steps must pass it to network/database clients and keep
external effects idempotent; otherwise work may finish after the workflow was marked failed.

### Workflow retry boundary

`RetryPolicy` applies only while `step.execute` is running, including a timeout from that
execution. Once `execute` resolves, ArkGate marks the step completed before saving the
snapshot and recording `workflow.step.completed`. If either post-effect operation fails, the
workflow enters its failure/compensation path; it does not execute the completed step again.

The same fail-closed rule applies when the final `workflow.completed` audit record fails:
completed steps are compensated when handlers exist, and the workflow ends failed. Production
effects and compensations must therefore be idempotent, and audit/snapshot stores must be
operational dependencies rather than best-effort telemetry. An audit failure on the failure
path never skips the remaining compensations and never replaces the original error.

`resume()` of a workflow stored as `compensating` finishes the compensation and returns the
`failed` snapshot. It does not run the remaining steps.

The default kernel keeps at most `maxHistorySize` workflow snapshots: the workflows that
finished first leave first, unfinished workflows always stay. An injected `workflowStore`
owns its own retention.

Each step writes three checkpoints, and each checkpoint has a copy of the workflow context.
Keep the context small in a workflow with many steps.

### Projections

One projection handles one event at a time. The kernel gives an event to the projections after
the handlers of that event are done. When two publishes overlap, for example with `send()`, the
event whose handlers finish first is applied first. If a read model needs the publish order,
await each publish, or compare a version or a time in the payload.

- A projection that throws does not stop the other projections. The kernel records one
  `hook.error`; a direct `projections.apply()` call rejects.
- A projection can await a publish. If that event comes back to a projection that is still
  running, it is applied after the running one is saved, and the inner publish does not wait
  for it. The outermost publish resolves when all of them are applied. This is also true for
  the projections of two kernels that publish into each other.

### Shutdown

`kernel.dispose()` is a drain. It ends workflow retry delays, starts no more steps, and
unsubscribes from the broker. Then it waits for the running steps, handlers, projections, and
broker handoffs. The bus subscriptions stay until this work ends, so each event still reaches
its handlers.

- A step that is running finishes and is saved. The run then rejects with
  `WorkflowDisposedError`, and the stored snapshot stays `running`. With a durable
  `workflowStore`, call `resume(id)` on a new kernel.
- A step that fails its last attempt while the kernel drains is a real failure: the workflow is
  compensated and ends `failed`.
- A workflow that starts while the kernel drains, for example from a `startOn` event, is saved.
  `start()` then rejects with `WorkflowDisposedError`; `resume(id)` on a new kernel runs it.
  After the drain, `start()` rejects and saves nothing. `resume()` always rejects.

The wait has a limit: `disposeTimeoutMs`, 5000 by default. Set it below the grace time of your
host (often 10 to 30 seconds). At the limit the kernel clears the subscriptions and `dispose()`
resolves. For work that is still running after that:

- A step or a compensation that ends is not saved, and a step that fails is not compensated. The
  run rejects with `WorkflowDisposedError`, and `resume(id)` runs that step or compensation
  again. Make their effects idempotent.
- An event reaches no handler. The default event buffer keeps it as `pending`, not `dispatched`.
- A broker message is dropped. An adapter must not deliver or acknowledge messages after the
  kernel calls its unsubscribe function.

The kernel knows only the work that goes through it. Stop your own timers and jobs before you
call `dispose()`. Do not await `dispose()` in a handler or a step: it waits for itself until the
limit.

`ArkModule.forRoot(options)` creates one kernel for each NestJS application and drains it at
application shutdown: at `app.close()`, or at a signal after `app.enableShutdownHooks()`. This
kernel keeps its bus subscriptions, because NestJS 9 and 10 run the `onApplicationShutdown` hooks
of the application after the drain. An event that such a hook publishes still reaches its
handlers, but a workflow does not run any more. Await that publish in the hook.

A kernel that you pass to `forRoot(kernel)`, return from `forRootAsync`, or use to replace
`ARK_KERNEL` in a test is yours to dispose.

### Known intra-process commit gaps (`K01`, parked)

4.7.6 added workflow `tx` / OCC `version` / `claim()` leases / `resume()` primitives.
Those do **not** close the three bus gaps below or turn InMemory stores into a durable
outbox. `K01` remains parked.

The experimental event bus does not yet define one atomic commit boundary for every in-process
mutation and callback. A first-principles audit confirmed three gaps:

- dependency-graph flow registration occurs before hard publish-policy evaluation, and a rejection
  does not roll the graph mutation back;
- successful-publish history is appended before a fallible event-buffer enqueue, so an enqueue
  failure can leave history for a publish that did not reach handlers;
- subscriber-handler failures reject publish only when `rethrowHandlerErrors` is enabled;
  projections are installed as the `onPublish` hook, whose failures are always reduced to
  `hook.error` trace/audit evidence.

Roadmap candidate `K01` retains this work outside the gate-product Phase Z. These limitations do not
authorize production use or a runtime feature cycle; promotion requires explicit ADR 0004/runtime-
hardening authorization plus failing rollback, enqueue, and hook-policy fault tests.

### Required recovery semantics (not implemented by built-ins)

| Contract | Required definition before a production claim |
|----------|-----------------------------------------------|
| Workflow recovery | Persist the last committed step and effect id; restart resumes only from that checkpoint and never assumes an in-flight effect failed or succeeded without reconciliation. |
| Optimistic versioning | Every snapshot write carries the previously read version; conflicting writes fail without overwriting and the caller reloads before retrying. |
| Dispatcher leases | A claim records owner and expiry atomically; only the owner may acknowledge it, and takeover is allowed only after expiry. |
| Idempotent delivery | Every message/effect has a stable idempotency key retained for the full retry window; duplicate attempts return the prior outcome without repeating the effect. |
| Atomic handoff | Application state and dispatch record commit in one transaction. Without this guarantee the API must be called an event buffer, not an outbox. |

The experimental package supplies none of these persistence guarantees. Fault/restart matrices
must cover crashes before and after every transaction, effect, checkpoint, lease, and acknowledgement.

## Interface Targets

| Concern | Interface |
|---------|-----------|
| Audit records | `AuditStore` |
| Non-atomic dispatch buffer | `EventBufferStore` |
| Projection state | `ReadModelStore` |
| Workflow snapshots | `WorkflowStore` |

## Example Shape

```ts
class DurableAuditStore implements AuditStore {
  async append(record: AuditRecord): Promise<void> {
    // Insert into your database with an idempotent key.
  }

  async query(query: AuditQuery = {}): Promise<AuditRecord[]> {
    // Apply query filters and retention-aware ordering.
    return [];
  }

  async clear(): Promise<void> {
    // Usually only enabled in tests or isolated maintenance jobs.
  }
}
```

Ark does not ship a database adapter in core because storage choice is operationally
specific. Keep those adapters in the application or a separate integration package.
