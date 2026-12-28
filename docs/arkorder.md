# ArkOrder

**Layers stop a bad import. ArkOrder stops rewriting a big product choice —
like the billing plan — as if it were a seat count. Change those choices
through a valve, not a generic update.**

Import: `arkgate/order` (same npm package `arkgate`). Off until you add
`arkOrder`. Absence is silent. In-memory. Not durable. A library plus
sensors, not a service. Does **not** replace ArkRun.

Turn the extra on with `/ark-adopt`. Wire one candidate with **`/ark-order`**
(mirrors `/ark-runtime`). First contact is doctor + `[ArkOrder]`
on the check. Names like ξ live below, in the valve and sensor tables.

Proof (GitHub, not in the npm tarball):
[examples/arkorder-billing](https://github.com/pedroknigge/arkgate/tree/main/examples/arkorder-billing).
First freeze is `release()`. Later plan change is `proposeRelease` then `apply`.

Canonical plan seed: [plans/README.md](plans/README.md).
ADRs: [0027](adr/0027-arkorder-gated-extra-plane.md)–[0030](adr/0030-opt-in-extras-same-npm-package.md),
[0033](adr/0033-arkorder-runtime-half-is-arkrun.md) (runtime half is ArkRun),
[0034](adr/0034-arkorder-valved-loop.md) (valved loop; public verbs in 4.8.6).
Config: [configuration.md](configuration.md). Surface:
[package-surface.md](package-surface.md#experimental-opt-in-surfaces).

---

## What it is (and is not)

| Is | Is not |
|----|--------|
| A **library** (`createOrderPlane`) plus **static sensors** | A running service, daemon, or hosted plane |
| Valved verbs: `release` / `project` / `ingest` / `proposeRelease` / `apply` / `refreshSigma` / `restore` | A generic `update` / `patch` / `set` |
| Opt-in extra on `ark.config.json` | Always-on; compact starters leave it off |
| Consumer-named slow keys (`xiKeys`) | A construction OS, BIM, or FirmPack |
| Same npm tarball | not `@arkgate/order` |

If the extra is off, every ArkOrder sensor is silent. If it is on, the same
write gate / CI / ESLint envelope as Layers applies. Domain stays plane-free:
`createOrderPlane` lives in `arkOrder.planeRoots`.

ArkRun is **how the app talks** (intents, transport, information package).
ArkOrder is **what the app may treat as pattern**. Two extras. One activation
shape (`mode` + `managedLayers`). Roots keep different names because they
point at different factories: `arkRun.kernelRoots` vs `arkOrder.planeRoots`.
`compositionRoots` remains an alias of `kernelRoots`. See
[activation](#activation-same-shape-as-arkrun).

---

## Already shipped (named APIs)

Adopters kept redesigning this extra because the names were not on one page.
They already exist:

| Ask | API | Since |
|-----|-----|-------|
| Escalation as a first-class concept | `IngestResult` residual `absorb \| escalate_up \| hold` (`reasonCode`, `IngestEscalate.target`) | 4.8.0 / 4.8.6 |
| Projection at the boundary | `Projector = (release, sigma) => Projection` | 4.8.0 |
| Cap on badly designed slow parameters | `DEFAULT_MAX_XI_KEYS = 7`, `maxXiKeys`, `ARKORDER_TOO_MANY_PARAMS`, `ARKORDER_EMPTY_XI`, `ARKORDER_NESTED_XI` | 4.8.0 |
| Valved proposals, never direct mutation | `ProposeResult` then `apply` (`ARKORDER_UNVALVED_RELEASE`); a proposal carries `baseXiHash` / `baseVersion`; a stale one, one without that binding, or one whose blast radius is not the transition that would commit fails `ARKORDER_STALE_PROPOSAL`. The binding is data, not a capability: an object that states the current base and the exact transition applies whoever built it | 4.8.0 / 4.8.6 |
| Typed cell schema | `XiSchema` / `XiPropertySchema` / `XiPrimitive` (finite numbers only; NaN / ±Infinity fail `ARKORDER_NESTED_XI`) | 4.8.0 |
| Named slow keys on the write path | `arkOrder.xiKeys`; `ARKORDER_XI_FIELD_WRITE` | 4.8.3 |
| Factory isolation | `createOrderPlane` from `arkgate/order` only | 4.8.0 |
| Information budget | `informationBudget.cannotObserve`; `ARKORDER_INFORMATION_BUDGET` | 4.8.5 |
| σ freshness, never ξ | `sigmaMaxAgeMs` / `σ.freshUntil`; `ARKORDER_XI_TTL`, `ARKORDER_STALE_SIGMA` | 4.8.5 |
| Escalate to a person | `IngestEscalate.target` including `human` | 4.8.5 |
| Shadow / replay / compare | ArkRun `shadowInformationPackage` / `compareInformationPackages` / `replayInformationPackages` | 4.8.5 |
| Decision tape | ArkRun information package `decisionTape` `{ xiHash, event, residual }` | 4.8.6 |
| σ vs ξ identity | `xiHash` / `sigmaHash` / `refreshSigma` | 4.8.6 |
| Capacity as data | `ConstraintPack.capacity` (`kind` / `sigmaKey` / `payloadKey` / `op`) | 4.8.6 |
| Store port | `ReleaseStore` / `createMemoryReleaseStore` in-memory default — not durable, not K01. `load()` output is validated like `restore()`: JSON copies are accepted; hashes are recomputed from ξ / σ and an inconsistent one fails closed; a `releasedAt` (or σ.`releasedAt`) after the plane clock fails closed, so a rewritten timestamp cannot switch off σ staleness. Hashes are a consistency check, not a signature — authenticity stays the store's job. The plane advances only after `save()` returns | 4.8.6 |
| Thin travel helper | `ingestTravelAction` absorb→`send` / escalate_up human→`raises` | 4.8.6 |
| Verify a stored `Release.hash` | `hashOf(ξ, σ)` alias of `hashReleasePayload` — no `release()` side effect | 4.8.9 |
| Reinstall a Release | `restore(release)` — frozen or JSON-deserialized; hash is identity; onto an empty plane, or the same ξ at the current version or the next one. Never changes ξ, never rolls the version back, never jumps it (`ARKORDER_UNVALVED_RELEASE`); a freeze time after the plane clock fails closed. Process-local; not durable; does not close K01 | 4.8.9 |
| Default clock | omitted `clocks` is Kernel `Date.now()`; Domain must not call `Date.now` | 4.8.9 |

Nothing here is a hosted runtime. Nothing here can be “down”. A degraded-mode
contract would defend against an outage that cannot happen.

---

## Valved loop

**ArkOrder freezes the pattern through a valve. ArkRun is how the residual travels.**

```ts
import { createOrderPlane, hashOf, hashReleasePayload } from 'arkgate/order';

const plane = createOrderPlane({
  projector,          // consumer: (release, sigma) => { allowedKinds, invalidated }
  xiSchema,           // JSON Schema object; additionalProperties false
  maxXiKeys,          // default 7
  clocks,             // optional; default Kernel Date.now(); Domain must not call Date.now
  packs,              // data, not user predicates (capacity is kind/sigmaKey/payloadKey/op)
  informationBudget,  // optional { cannotObserve: ['ledger'] } — not a config key
  sigmaMaxAgeMs,      // optional σ freshness; never on ξ — not a config key
  store,              // optional ReleaseStore; default in-memory is not durable
  catalogDigest,      // optional; keyed by ξ.catalogReleaseId — SKU set does not enter the hash
});

plane.release(xi, sigma);      // first freeze only
plane.project();               // derive allowed s + invalidations
plane.ingest(event);           // residual absorb | escalate_up | hold. Never a Release
plane.proposeRelease(delta);   // blast radius, bound to the current Release. Empty blast = domain error
plane.apply(proposal);         // valve: later ξ change; stale proposal = ARKORDER_STALE_PROPOSAL
plane.refreshSigma(sigma);     // saldo / clocks; xiHash unchanged
plane.restore(release);        // reinstall (same ξ, current or next version); not durable; not K01
hashOf(xi, sigma);             // same bytes as hashReleasePayload; no freeze side effect
```

There is no `update()`. Calling `update` / `patch` / `set` on the plane throws
`ARKORDER_FORBIDDEN_METHOD` and, on the write path, emits
`ARKORDER_GENERIC_UPDATE`. A second `release()` fails
`ARKORDER_UNVALVED_RELEASE`, also with the same ξ (use `refreshSigma`).

`release`, `proposeRelease`, `apply`, `refreshSigma`, and `restore` check the
candidate projection against `informationBudget` before the Release is offered
or persisted (`ARKORDER_INFORMATION_BUDGET`), so a denied pattern never lands.
σ goes stale after a numeric `σ.freshUntil` on its own, or after
`sigmaMaxAgeMs` when σ has no `freshUntil`. The age starts at `σ.releasedAt` when σ has
one. `release` and `refreshSigma` refuse a `σ.releasedAt` after the plane clock
(`ARKORDER_SCHEMA`), because it would switch staleness off and `load()` would refuse it.

| Field write | Verb |
|-------------|------|
| Invoice, seat within cap, timesheet, daily log | `ingest` → absorb (`ingestTravelAction` may `send`) |
| Over cap (capacity pack) / stale σ | `ingest` → hold |
| Kind not in h(ξ) | `ingest` → escalate_up (`target: human`; `ingestTravelAction` may `raises`) |
| Change plan / protocol / cost-code bound | `proposeRelease` then `apply` |
| PATCH the slow key through Prisma/Drizzle | `ARKORDER_XI_FIELD_WRITE` |

Gallery (not in the npm tarball):
[examples/arkorder-billing](https://github.com/pedroknigge/arkgate/tree/main/examples/arkorder-billing).
Rename the three keys. Membership ids (`projectId`) are not keys: a
`proposeRelease` that does not change `h(ξ)` fails closed (`ARKORDER_EMPTY_BLAST`).

---

## Ingest kinds vs payload (deliberate)

`classifyIngest` uses `event.kind` for `escalateKinds` and `allowedKinds`.
`ConstraintPack` is data-only: a function in the pack is `hold` with
`reasonCode: pack` ([ADR 0016](adr/0016-arkrules-no-executable-core.md) /
[ADR 0034](adr/0034-arkorder-valved-loop.md) D5). Capacity already compares
numeric `payload[payloadKey]` against `sigma[sigmaKey]`.

A payload-dependent story such as "second week failing a goal" is domain /
projector work (a new kind, or that kind in `allowedKinds` when ξ says so).
It is not a pack predicate. Do not add user functions to `ConstraintPack`.

---

## Config

```json
{
  "schemaVersion": "1.3",
  "arkOrder": {
    "mode": "advisory",
    "planeRoots": ["src/composition/order-plane.ts"],
    "managedLayers": ["Application"],
    "maxXiKeys": 7,
    "xiKeys": ["plan", "cycle", "tenancy"]
  }
}
```

| Field | Meaning |
|-------|---------|
| `mode` | `advisory` (default) or `enforced`. Same word as ArkRun / ArkRules |
| `managedLayers` | Layers whose persistence writes of `xiKeys` are the skip |
| `planeRoots` | Files allowed to call `createOrderPlane` |
| `maxXiKeys` | Cap on ξ (default 7). Haken: few slow modes |
| `xiKeys` | Optional 3–5 slow names chosen by the modeller. Empty → `ARKORDER_XI_FIELD_WRITE` silent |

Unknown keys fail closed. Empty `planeRoots` in `enforced` fails
`ARKORDER_MISSING_PLANE`. Demotion or deletion is a policy-delta **weakening**.
This library’s 4-layer authoring contract does **not** turn the extra on.

The modeller names the keys. Empty blast is a mechanical rejection, but a large
blast does not make `paid` independent of current state. Whether a candidate is
entailed by current state remains a modeller and skill obligation. Invoices stay
on ingest. A `paid` flag is not a fourth slow key: derive it from cash received
against the invoice amount.

---

## Activation (same shape as ArkRun)

Both extras already share **`mode`** and **`managedLayers`**. They diverge on
one axis: the factory root.

| | ArkOrder | ArkRun |
|--|----------|--------|
| Extra key | `arkOrder` | `arkRun` |
| Schema | `1.3+` | `1.2+` |
| Factory | `createOrderPlane` from `arkgate/order` | `createStrictArkKernel` from `arkgate/runtime` |
| Roots | `planeRoots` | `kernelRoots` (`compositionRoots` alias) |
| Silence | absence of the extra | absence of the extra |

Do not rename `planeRoots` to `kernelRoots`. They name different factories.
List both on `ark-check --sensors` (same table, same tier vocabulary).

Turn extras on with `/ark-adopt`. Place new files with `/ark-place`. First
contact is doctor + the `[ArkOrder]` check label — same envelope as a bad
import. A dedicated `/ark-order` skill is not required for that.

---

## Sensors (closed)

Direct evidence blocks. Inference never does. Default advisory; promotable
except withdrawn heuristics.

| Diagnostic | Skip |
|------------|------|
| `ARKORDER_MISSING_PLANE` | Extra on, no `createOrderPlane` in `planeRoots` |
| `ARKORDER_KERNEL_IN_DOMAIN` | Domain-role layer imports `arkgate/order` |
| `ARKORDER_GENERIC_UPDATE` | `update` / `patch` / `set` on a plane receiver: bound to `createOrderPlane(...)` in the file, annotated `: OrderPlane`, a `plane` / `*Plane` import from a `planeRoots` module, or a `plane` / `*Plane` name in a file that imports `arkgate/order`. A name alone (`clipPlane`, `controlPlane`) is not evidence |
| `ARKORDER_TOO_MANY_PARAMS` | ξ keys > `maxXiKeys` |
| `ARKORDER_INGEST_WRITES_XI` | `ingest` result assigned into a Release / ξ holder (`release`, `xi`, `xiNext`, `nextXi`, `currentRelease`, `store.xi`, …); a prefix alone (`releaseState`, `currentResidual`) is not evidence |
| `ARKORDER_XI_FIELD_WRITE` | Managed-layer driver import **and** a write on a persistence client (`db` / `prisma` / …, `new PrismaClient()`, a name bound to a driver constructor or annotated with a client type, or imported from a local `db` / `orm` / … module) **and** a declared `xiKeys` name |
| `ARKORDER_INFORMATION_BUDGET` | A literal `allowedKinds` entry that a literal `informationBudget.cannotObserve` denies |
| `ARKORDER_XI_TTL` | ttl/freshUntil/maxAge (shorthand included) in the ξ literal of `plane.release` / `plane.proposeRelease` on a plane receiver — freshness is σ |

Runtime `ArkOrderError` codes (thrown by the plane; not static sensors, not
promoted by `arkOrder.mode`):

| Code | Thrown when |
|------|-------------|
| `ARKORDER_STALE_SIGMA` | ingest after σ.freshUntil, or after `release.releasedAt` + `sigmaMaxAgeMs` (ingest returns `hold`, reason `stale-sigma`) |
| `ARKORDER_STALE_PROPOSAL` | `apply` gets a proposal not computed against the current Release |
| `ARKORDER_UNVALVED_RELEASE` | any second `release`, or a `restore` that changes ξ / rolls the version back |
| `ARKORDER_INFORMATION_BUDGET` / `ARKORDER_XI_TTL` | also thrown at runtime, whatever the static sensor saw |

Why / fix: [diagnostics.md](diagnostics.md#ARKORDER_MISSING_PLANE).
`ark-check --sensors` lists every extra sensor with plane, tier, and whether
it can ever be enforced.

---

## Runtime half

Shadow, replay, provenance, and compare belong to **ArkRun** (information
package, inspector, in-memory compare). ArkOrder does not grow a bus, outbox,
or hosted replay. [ADR 0033](adr/0033-arkorder-runtime-half-is-arkrun.md).

`wireOrderPlane(kernel, plane, { source, onAbsorb, onEscalate })` connects the two.
`ingest()` first writes the decision tape, then the `order.decision` audit record, then
calls the callback. If the audit store rejects, `ingest()` rejects and nothing is sent, so
a retry is safe. `ingest()` waits for each `send` or `raise` that the callback started,
also without `await`, and rejects when one fails and the callback does not handle it.
A callback can also return `{ intent, payload }`, and the bridge sends or raises it.

Durability (`K01`) stays parked. In-memory is the honesty line.
`restore(release)` reinstalls a validated Release in this process: onto an
empty plane, or the same ξ at the current version or the next one. It is
not a store and not a rollback (that is `proposeRelease` then `apply`). It does
not close `K01`.

---

## What we will not build here

- another event bus
- a general workflow engine
- a permissions engine
- a central store holding operational state
- a DSL that duplicates domain / DB / ArkRules
- a coordinator required on every request
- a degraded-mode contract (nothing can be down)

If a “slow parameter” changes with every click, it is not an order parameter.
A status you can recompute from data you already have is not a slow decision. Derive it. Do not freeze it. The check remains silent on semantic entailment.
For example, cash arrives through ingest; `paid` is a conclusion derived from
cash received against amount due, not a key to freeze or change with
`proposeRelease`.

The valved loop ships in **4.8.6** ([ADR 0034](adr/0034-arkorder-valved-loop.md)).
In-memory `ReleaseStore` is **not** durable. Doctor / status `arkOrder` stays
`notAScore`. This does **not** close `K01` / `Z09`. The extras door stays
`/ark-adopt`.

---

## Doctor / start / status

`--doctor --json` always has a `doctor.arkOrder` section (`notAScore`). Verdicts stay
silent when the extra is off (Layers unchanged, not a score). Human status prints
ArkOrder only when the extra is on, or when the source names a billing, pricing, or
subscription candidate. The first line is then the one-breath:

**Layers stop a bad import. ArkOrder stops rewriting a big product choice —
like the billing plan — as if it were a seat count. Change those choices
through a valve, not a generic update.**

`ark start` leaves extras off (`Optional extras stay off. This start is
layers only — they stop bad imports.`). For such a candidate the preview also prints that
one-breath and a `Next:` line with the billing gallery, `/ark-adopt`, and `/ark-order`.
`ark status` projects a thin `arkOrder` slice (present / mode / leftover
count). A deny prints `[ArkOrder]` next to `ARKORDER_*`, the same envelope
as a bad import.

## Next step

```bash
npx arkgate-check --doctor
# gallery (not in the npm tarball):
# https://github.com/pedroknigge/arkgate/tree/main/examples/arkorder-billing
# /ark-adopt to turn arkOrder on advisory
# Proof deny: skip corpus trees/xi-field-write (Prisma PATCH of plan)
```
