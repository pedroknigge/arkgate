---
name: ark-adopt
description: Session 0 — write the rules file (ark.config.json) to match the real folders. Optional extra rules inside a layer. CLI validates.
---

# /ark-adopt — Mark the path (session 0)

**Contener · Guiar · Ordenar.** In plain words: contain the write, guide the next
step, order leftover mess. This door is **Contener**: write the path so the tree
has honest houses. Skills never enforce — CLI / hooks / CI do.

**When:** empty tree, or the rules file does not match the real folders (session 0).
**Not when:** a single new file (`/ark-place`) or leftover design after the path is honest (`/ark-explore` then `/ark-autopilot`).

## Steps

1. Read `arkgate-check --doctor` (one light, one next action).
2. Write `ark.config.json` (and a baseline only for genuine debt) in this turn.
3. Re-run doctor. Day-to-day new files: `/ark-place`.

## Checklist

- Existing tree: propose **SharedKernel** (types/constants) + **CompositionRoot** (wiring) + `src/**/domain/**`. Never dump bare `src/lib/**` into Application.
- Every `include` path must land in a layer. Include that classifies no file is the
  same as an empty check — not a pass. Fix globs here; do not leave a loose gap.
- Generate `.ark/golden-pattern.json` (load-bearing for `/ark-place`).
- Future houses: mark unused layer globs `reserved` / `allowEmpty` so `--strict-config` does not fail.
- When the product map or glossary names a house, write `layers[].description` as
  app-context copy (what this folder is *in the product*). Compact starter may omit.
  Do not invent captions. Do not invent `/ark-describe`.
- When the product map names who a folder is for, write `layers[].trustBoundary`
  (`public` | `auth` | `admin` | `internal`). Compact starter may omit. Do not
  invent tags. Absence is silent. No `/ark-trust`.
- When the product map names who owns a folder, write `layers[].owners`
  (GitHub handle or email). Compact starter may omit. Do not invent people.
  Absence is silent unless the user asked for required owners — then write
  `requireLayerOwners: true` after the live houses have names. No `/ark-owners`.
- When a layer exposes a deliberate public barrel or facade (e.g. `src/domain/index.ts`),
  optional `layers[].entrypoints` restricts cross-layer imports into that layer to matching
  globs. Intra-layer imports stay unrestricted. Absence is silent. No `/ark-entrypoints`.
- On brownfield trees with genuine pre-existing debt, `ark init --baseline` (or
  `arkgate-check --update-baseline --contract-session`) freezes `.ark-baseline.json` so `--strict-merge`
  blocks only new regressions.
- When the user wants required gates (`--require-gates` / `--strict-merge` /
  required GitHub check) and there is no `docs/adr/` (or `docs/decisions/`),
  leave a short decision note there — only if they loosen a rule or add a real
  gate. Not every change. Doctor residual is soft. No `/ark-adr`.
- When a product-domain doc is already in play (`docs/domain.md` or a sibling)
  and doctor JSON has `statesTransitions` or `statusTransitionCatalog`, add a
  short states → transitions table (or one link) there. Use catalog names when
  present. No flag soup. Soft residual. Silent when that doc is absent or
  Domain has no status vocabulary. No `/ark-states`.
- When doctor JSON has `noDomainFrontend`, keep the empty Domain house — do not
  delete it to “clean” empty layers. Next is one Domain file (`/ark-place`), not
  a weaker contract. Soft. Silent when there is no frontend or Domain already
  has files. No `/ark-domain`.
- When doctor JSON has `prototypeShortcuts`, keep the Persistence / Domain
  house — do not delete it to “clean” empty layers. Next is one Persistence
  adapter or Domain policy file (`/ark-place`), not a weaker contract. Soft.
  Silent when those houses are absent or the shortcut is already in the right
  house. No `/ark-prototype`.
- When the tree is adopted and doctor JSON has `invariantTestsPath` (or the
  check names `INVARIANT_TESTS_PATH_MISSING`), write `coverage.testGlobs` or
  `coverage.coverageRoots` to a real tests folder. Fail-closed until that path
  exists. Silent when not adopted, the catalog is empty, or every invariant
  sets coverage.test false. No new skill.
- When any invariant is enforced and doctor JSON has `invariantCoverageRoots`
  (or the check names `INVARIANT_COVERAGE_ROOTS_MISSING`), write
  `coverage.coverageRoots` to the folder the test runner uses. Fail-closed
  until that path exists. `coverage.testGlobs` alone is not enough. Silent
  when no invariant is enforced. No new skill.
- `coverage.symbol` means a declaration of that identifier in a non-test file.
  Doctor and `--rules-inventory` print `symbolEvidenceFile` and the discard
  counts even when uncovered is 0. Read that path. Imports and calls in tests
  do not count. That declaration text is not “the tests pass” — ArkGate never
  runs tests. No new config key.
- CLI-first: if `arkgate-check` already resolved the root, do not wait on MCP.
- Do not add `arkRun` or `arkOrder` unless the user wants that extra. When they do, write
  **advisory** extra in this turn (`arkRun` schema `1.2+`; `arkOrder` schema `1.3+`).
  Absence is silent and valid. Compact starter stays extras-off. Skills never enforce.

Invoking this skill **is** the approval. Write the architecture config in this turn.
Greenfield: scaffold like `--recommend`. Brownfield: match **product
reality**, freeze only genuine debt. A green check over a wrong config is a **false green**.

## Autonomy contract

The CLI is a **sensor and gate**, never the deliverable. **CLI budget:** one
`ark-check --recommend` or `--coverage` / `--doctor`; then write; then `ark-check`.
Forbidden as the result: preview-only adopt, “approve?”, or a `STOP` that defers
the same session-0 job. Do that work **here**.

**Still never:** weaken `ark.config.json`; invent `mechanical-safe` kinds; claim finished
while leftover design work remains.

**Team lock:** this door **is** a contract session (law-only). Do not mix product source
into the same diff. After writes, validate with
`ark-check --contract-diff --contract-session --base <merge-ref> --author <steward>`.
If `stewards` is set, loosen and baseline-grow require a listed author. Feature work
uses `/ark-place` / `/ark-autopilot` and must not touch the constitution.

**Several hands → ask for stewards.** Read `doctor.stewardNudge` (or the human
**Stewards (advisory)** line). Act when `needsStewards` **or** `drift` is true.
**Ask once** before writing `stewards[]`. Identity is a **GitHub handle or email**
(`pedroknigge` or the GitHub noreply mail), not git `user.name`. Empty list: use
`proposed` (CODEOWNERS first, else git handles/emails; bots and display names stripped).
Drift: CODEOWNERS handles in `missingFromList`, or “team grew” (author count > steward
count) — ask who else owns the law. If the user says yes or names handles or emails,
write them in this turn. If they say the list is still right, leave it. Never invent
or auto-remove stewards.

**Adopt is Align + Stabilize, then seed Shape.** Freezing debt without a pattern plan leaves
spaghetti leftover design work. Always end with dual-plan **B** seeds (or handoff explore)
when design smells remain after the contract is honest.

## Improvement compass (process preflight)

When doctor is available, read `doctor.improvementCompass` (or the human **Improvement compass** section).
Name 1–3 **residual** lenses in plain language before skill-shopping. Always `notAScore` — never invent
0–10 scores or Excellent/Good ranks.

**What the user should feel next:** fewer blocked AI writes, clearer folders, safer domain — then jargon.

**Anti false-done:** empty plan A + residual lenses / design-weak → **Incomplete? yes**. Green edges alone
are not “architecture finished.”

**AI-easy architecture:** ports over concrete I/O in domain; one concern per module; golden pattern for
new files; place before write (`/ark-place` / prepare-write).

**Out of scope (honest):** scalability/performance, full app-security tooling (SAST), and full resilience
patterns are **out-of-scope** lenses — say so; do not invent Ark enforcement for them.

**Spaghetti → honest contract.** SoC/DIP false-green STOP paths in plain language; residual lenses stay Incomplete until mapped.

## Domain glossary (process)

When present, prefer the consumer **domain glossary** for layer names, slice folders, intent names, and pilot wording:

| Detect (no requirement) |
|-------------------------|
| `CONTEXT.md`, `docs/glossary.md`, `docs/domain.md`, `docs/ubiquitous-language.md`, `docs/CONTEXT.md` |

- Prefer glossary terms over inventing parallel vocabulary.
- Call out conflicts between glossary language and code reality (process judgment).
- **Missing glossary is normal** — continue without warning spam. Never treat glossary prose as enforcement.
- When the glossary (or product map) names a house, that name is the `layers[].description` source — write it; do not invent a parallel caption.

## Layer captions (process)

When the **product map** (anti-wrapper) or **glossary** names a house, write
`layers[].description` on that layer in this turn. One sentence of **app context**
(what this folder is *in the product* — e.g. "Purchase requests — from asked to
received."), not architecture jargon. Compact starter / `ark start` may omit the
field. Absence is silent — never fail `--strict-config` for a missing caption.
Do **not** invent captions. Do not invent `/ark-describe`.

## Layer trust (process)

Optional `layers[].trustBoundary`: `public` | `auth` | `admin` | `internal`.
Marks who this folder is for (anyone, signed-in users, operators, or only
other code). Write it when the product map already names that door. Compact
starter / `ark start` may omit it. Absence is silent — never fail
`--strict-config`, never invent a doctor residual. Do **not** invent tags.
This is not host/CI TLS and does not add import-rule teeth. No `/ark-trust`.

## Layer owners (process)

Optional `layers[].owners`: GitHub handles or emails (same identity as
`stewards` — not a display name). Write them when the product map already
names who owns the house. Compact starter / `ark start` may omit. Absence is
silent unless the user asked for required owners. Then write
`requireLayerOwners: true` only after every live (non-reserved) layer has
at least one owner. Do **not** invent people. No `/ark-owners`. The require
flag is the fail-closed switch; owners themselves are metadata.

## Decision notes (process)

When gates are required (`--require-gates` / `--strict-merge` / required merge
status) and there is no short decision-note home yet, doctor may ask for one
under `docs/adr/` or `docs/decisions/`. Write a note when you loosen a rule or
add a real gate — not on every file. Absence is silent unless that demand is
on. The home hint does not fail the check. Do **not** invent `/ark-adr`.
When `--policy-ack` is required (weaken, new layer, or new allow edge), put
that note's path on the acknowledgement as `adrPath`. A free-floating reason
is not enough on the policy-ack plane.

## States and transitions (process)

When a product-domain / domain-model doc is already on disk (`docs/domain.md`,
`docs/data-model.md`, or a dedicated `docs/states.md`) and there is no short
states → transitions table (or one link), doctor may ask for one. Write the
table on that home — entity · states · allowed from → to. Names from the
code or the captain. When doctor JSON has `statusTransitionCatalog`, use those
entity · states names — Domain already opted in by having that vocabulary.
Do **not** invent states or flag soup. Absence of the domain doc, or Domain
with no status union/enum, stays silent. The hint does not fail the check.
Do **not** invent `/ark-states`. Do not walk the tree to invent a roster.

## When / not when

| Use `/ark-adopt` when… | Do **not** use it when… |
|------------------------|-------------------------|
| Session 0: empty tree or existing repo needs an honest path | Map-only without writing config → `/ark-explore` |
| False-green / concentrated edge needs config truth | Feature file only → `/ark-place` |
| Mine loose business rules into Domain / advisory ArkRules | Apply leftover design after the path is honest → `/ark-autopilot` |
| Freeze **real** debt after the config is honest | User said map only |
| Turn **advisory** ArkRun on (`arkRun` extra, schema `1.2+`; **`kernelRoots` preferred**) | Evaluate / wire a hand-rolled bus → `/ark-runtime`; new kernel-managed file → `/ark-place` |
| Turn **advisory** ArkOrder on (`arkOrder` extra, schema `1.3+`, `planeRoots`) | Wire one plane candidate after extra is on → `/ark-order`; new plane-root file → `/ark-place`; grind skip clusters → `/ark-autopilot` |

## Dual engine (mandatory)

| Engine | Role |
|--------|------|
| **Deterministic** | coverage, doctor, baseline, strict-config after edits |
| **Exploratory** | walk the real monorepo/app layout; reclassify; mine rules; suggest shape |



## MCP workspace binding (only when the optional Ark MCP is registered)

Before any `ark_*` MCP tool, call `ark_identity` with `project.expectedRoot` set to the exact
workspace root. Continue only when `binding.status === "matched"` and `authoritative === true`;
retain `projectIdentity.projectId`, then pass both `expectedRoot` and `expectedProjectId` under
`project` on every later MCP call. If identity is missing, mismatched, unverified, or the root is
uncertain, do not consume MCP analysis: use the workspace-local CLI and report that MCP
restart/retargeting is required. `ark://manifest` never satisfies this preflight.

## Dual plane — layers + extras (mandatory, except /ark-runtime)

ArkGate has **always-on Layers** plus opt-in extras. The user chooses extras; you **always label** findings so they never blur. Absence of an extra is silent and valid. Skills never enforce. ArkOrder is an extra **inside** the `arkgate` package (`arkgate/order`), not a second install.

| Plane | What it protects | Where it lives | Sensors / tools |
|-------|------------------|----------------|-----------------|
| **Layers** (inter-layer) | Who may import whom, capabilities, pure/forbiddenGlobals, peerIsolation | `ark.config.json` → `layers[]`, `rules[]` | graph check, baseline edges, doctor coverage % |
| **ArkRules** (intra-layer) | Structure inside a layer + domain invariants as data | `arkRules` map + `arkrules/<ExactLayerName>.json` | structure sensors, invariant coverage, `--rules-inventory`, doctor `rulesUnderContract` |
| **ArkRun** (extra) | Kernel usage + complete declarations; information package `decisionTape` `{ xiHash, event, residual }` | `arkRun` on `ark.config.json` (schema `1.2+`); factory `arkgate/runtime`; **`kernelRoots` preferred**, `compositionRoots` alias | `ARKRUN_*`, doctor `arkRun` (`notAScore`) |
| **ArkOrder** (extra) | Operational pattern (ξ vs s). Valve: first `release()`, later ξ is `proposeRelease` then `apply`; `refreshSigma`; ingest residual `absorb \| escalate_up \| hold` + `reasonCode`; capacity pack as data; in-memory `ReleaseStore` | `arkOrder` on `ark.config.json` (schema `1.3+`); factory `arkgate/order` | `ARKORDER_*` |

**Rules for every report / answer:**
1. Prefix each finding or next step with **`[Layer]`** or **`[ArkRules]`** or **`[ArkRun]`** or **`[ArkOrder]`** (or a table with those headers).
2. Never call an import-edge violation an “invariant” or an aggregate sensor a “layer deny.”
3. Absence of `arkRules` is **valid** — do not force ArkRules unless the user wants them or residual inventory clearly wants a pilot.
4. Editing `arkrules/*` or promoting modes is **this skill** (session 0) or **`/ark-autopilot`** later; never invent `mechanical-safe`.
5. CLI helpers: `ark-check --rules-inventory --json`, doctor JSON `rulesUnderContract`, sensors emit `ARKRULE_*` / `INVARIANT_UNCOVERED` / `INVARIANT_CATALOG_EMPTY` with `evidence.arkruleId`.
6. Absence of `arkRun` is **valid**. Write it only when the user wants the extra. Skills never enforce.
7. Absence of `arkOrder` is **valid**. Write it only when the user wants the extra. After the extra is honest: handoff **`/ark-order`** to wire one candidate. Skills never enforce.


### Adopt + ArkRules
- `arkRules[<Layer>]` may be one path or a list. On a child wall, `childSlices.arkRulesFile` (`arkrules.<Layer>.json`) is the slice's own file. Do not put feature rules only in the central file when that filename is set. `"pinned": true` on a slice alias keeps a framework path; `reason` does not pin.
- After classify: emit or refresh `arkRules` for matched layers (exact names; generic mold for unknowns).
- Mine rules → inventory + write advisory invariants/structure into `arkrules/<Layer>.json` **in this turn**.
- Empty `invariants[]` on a populated Domain while `arkRules` is on is residual (`INVARIANT_CATALOG_EMPTY`), not done. Fill 1–2 short phrases. Advisory until a domain structure rule is `enforced`.
- Application / Features templates include advisory `writes-via-aggregate`: driver import + write token in a use case is the skip. Do not copy `Externals/` / `admission.ts` folder religion.
- Freeze baseline is **[Layer]** debt; inventory residual is **[ArkRules]** — report both.

### Adopt + ArkRun
- User asked to turn the extra on: write **advisory** `arkRun` on `ark.config.json` (`schemaVersion` `1.2+`) **in this turn**. Default `"mode": "advisory"`.
- Required shape: **`kernelRoots` preferred** (real files; empty + enforced fails closed). `compositionRoots` is a legacy alias — still valid. `managedLayers` (existing `layers[].name` only), `requireDeclarations` (default true).
- Do **not** put `arkRun` on the compact starter / `ark start` scaffold. Brownfield stays advisory until the team promotes.
- Absence is valid and **silent** — never force the extra. Never force the kernel over existing Nest/DI. Do not invent `/ark-run`.
- Import from `arkgate/runtime` (factory `createStrictArkKernel`, per instance, no process-wide singleton). `@arkgate/runtime` is deprecated. No shipped cloud broker SDKs.
- In-memory stores are **not** production durability. Branding ArkRun is not a durability claim. Doctor / status `arkRun` is `notAScore`. Information package `decisionTape` / `appendDecisionTape` is in-memory, not a bus.
- Demoting enforced → advisory or deleting the extra is policy-delta **weakening**.
- After the extra is honest: handoff `/ark-runtime` to wire one candidate, `/ark-place` for new kernel-managed files. Skills never enforce.

### Adopt + ArkOrder
- User asked to turn the extra on: write **advisory** `arkOrder` on `ark.config.json` (`schemaVersion` `1.3+`) **in this turn**. Default `"mode": "advisory"` — never session-0 default `enforced`.
- Required shape: `planeRoots` (real files; empty + enforced = `ARKORDER_MISSING_PLANE`), `managedLayers` (existing `layers[].name` only), `maxXiKeys` (default 7), **`xiKeys`** (the 3–5 slow names; empty = field-write sensor silent).
- Example (consumer trees — not this library's 4-layer compact). Copy billing, **rename the three keys**:

```json
{
  "schemaVersion": "1.3",
  "arkOrder": {
    "mode": "advisory",
    "planeRoots": ["src/main.ts"],
    "managedLayers": ["Application"],
    "maxXiKeys": 7,
    "xiKeys": ["plan", "cycle", "tenancy"]
  }
}
```

- `xiKeys` are meaning, not membership. `projectId` / `orgId` do not belong. If `proposeRelease` throws empty blast, that key does not order anything. After the first `release()`, change ξ with `proposeRelease` then `apply` — not a second `release()` (`ARKORDER_UNVALVED_RELEASE`). `refreshSigma`; ingest residual `absorb | escalate_up | hold` + `reasonCode`; capacity pack as data; `createMemoryReleaseStore`; `ingestTravelAction`; ArkRun `decisionTape`.
- Before writing a name, drop the candidate and ask: can current σ and s reconstruct it uniquely? Then ask direction: does the key slave ingest, or does ingest determine the status? If it is recomputable or ingest determines it (`paid`, `overdue`, `atCapacity`, or `approved` folded from signatures), derive it as a projection or ingest fold; invoices and seats stay on ingest. The check remains silent on semantic entailment.
- A use-case that `prisma.*.update({ plan })` while `plan` is in `xiKeys` is **[ArkOrder]** `ARKORDER_XI_FIELD_WRITE`. Invoices and seats still flow through `ingest`.

- Do **not** put `arkOrder` on the compact starter / `ark start` scaffold. Domain stays plane-free. Import `createOrderPlane` from `arkgate/order` (same npm package).
- Absence is valid and **silent** — never force the extra.
- Demoting enforced → advisory or deleting the extra is policy-delta **weakening**.
- After the extra is honest: handoff **`/ark-order`** to wire one candidate, `/ark-place` for new plane-root files; grind skip via `/ark-autopilot`. Skills never enforce.

## Subagent fan-out (optional, host-dependent)

When the user asks to go faster **or** the work naturally splits (multiple packages,
feature dirs, plan clusters), you **may** dispatch **subagents**:

| Host capability | Behavior |
|-----------------|----------|
| **Parallel subagents supported** (e.g. multi-agent / `spawn_subagent` / concurrent Agent tools) | Launch **2–N** agents in **one wave** with **disjoint path scopes**. Prefer **read-only** explore agents for mapping; at most **one writer** unless the host gives isolated worktrees. Parent merges findings, then runs `ark-check` once. |
| **Not supported** (single agent only) | **Fall back to sequential** — same checklist, one cluster/step at a time. Never claim parallel work you did not run. |

**Rules:**
1. Give each subagent a **tight brief**: paths in scope, sensor commands allowed, deliverable shape (paths opened + findings JSON or bullets).
2. **No shared mutable files** across parallel writers.
3. STOP handoffs and dual-engine rules still apply in every agent.
4. Parent owns the **### Completion** block (union of **Opened**, single **Handoff**).
5. Do **not** use subagents to weaken the gate or invent `mechanical-safe` kinds.

## Related onboarding

- **Greenfield:** this skill + `ark-check --recommend` / `ark start` — write the scaffold here.
- **Brownfield:** this skill — match config to reality; do not force a starter preset.
- **Deep map only:** `/ark-explore`.
- **Default path:** `ark start` → **`/ark-adopt`** → `/ark-place` / `/ark-autopilot`.
  `start --apply` may refuse (coverage below 50%, weak shape, or too big for
  compact start) — that lock is deliberate. Coverage/shape: `--archetype`,
  `--preset`, or `--force`. Size: `--force` does not unlock; next
  `arkgate-check --init`. Or inspect ranked shapes with `ark-check --recommend`.

## Anti-wrapper rule (mandatory)

**Forbidden:** only running `--init` / `--update-baseline` / coverage JSON without reading the tree.

**Required:**
1. CLI sensor: `--coverage --json`, check `--json` (`summary`), doctor.
2. **Product map** — what ships, which apps/packages, entry routes/CLIs.
3. **Read real source** in largest ungoverned dirs and top import edges (min **12 files**
   across **≥4 dirs**).
4. **“How to fix”** — concrete layer globs, file moves, manifest/intent proposals.
5. **Suggestive burn-down** — ranked next steps after adopt (not only “baseline done”).
6. Never freeze a concentrated edge without investigating contract smell / false-green.

## Guiding principle

Ark protects the **boundary around** a framework, not its internals. Nest/DI public surface = one layer; internals black box.

## Steps

1. **Config** — missing → `ark-check --init` (detection). Keep existing unless asked to regenerate.
   If the tree is `src/features` + `shared`/`lib` **without** FSD `entities`/`widgets`, prefer
   `vertical-slice` (or pack `enthusiast-vertical-slice`) — do **not** force hexagonal.
   If `src/contexts` or `src/bounded-contexts` exists, prefer `ddd-bounded-contexts`.
   **Next.js:** `app/api/**` / `pages/api/**` (and route-group `app/(…)/api/**`) default to
   **ApplicationOrchestration**, not Presentation — do not reclassify API shells as UI.
   Write Next-flavored `layers[].description` only when Next is actually present
   (`next` dependency, `next.config.*`, or `app/page` / `pages/*` routes). Library and
   package monorepos keep framework-free captions — `ark start` already does this.
   User wants the ArkRun extra → write **advisory** `arkRun` (schema `1.2+`, real
   `kernelRoots` preferred — `compositionRoots` alias, existing `managedLayers`) **in this turn**.
   User wants the ArkOrder extra → write **advisory** `arkOrder` (schema `1.3+`, real
   `planeRoots`, existing `managedLayers`, `maxXiKeys` 7) **in this turn**. Do not add extras
   to a compact starter. Do not promote to enforced as the session-0 default.
   When the product map or glossary names a house, write `layers[].description` on that
   layer (app-context sentence). Compact starter may omit. Do not invent captions.
   When the product map names who a folder is for, write `layers[].trustBoundary`
   (`public` | `auth` | `admin` | `internal`). Do not invent tags.
   When the product map names who owns a folder, write `layers[].owners`
   (GitHub handle or email). Do not invent people. Write `requireLayerOwners`
   only when the user asked for required owners and the live houses already
   have names.
2. **Check + diagnose** — `summary.concentrated` / dominant edge → fix contract first, don’t freeze.
   Cross-slice / cross-context `peerIsolation` hits are judgment: extract shared or events.
   The denial names its reason. `unclassifiable path` in bulk means shared code lives outside
   the slice folders — declare those roots (`sharedRoots`) on the rule instead of treating
   thousands of shared files as violations; `cross-slice edge a → b` is the real one, and a
   deliberate directed edge goes in `allowedCrossSlice`. Shared roots are a sink: a slice may
   import them, and they may import a slice. Doctor lists that shared-root → slice hop even
   when the check stays green, so the wall is direct-only. `sharedImportsSlice: "deny"` closes
   that one hop; it does not finish the wall. Promoting the shared slice to its own
   layer is still the preferred fix. With `"deny-cross-parent"` in a DI app, list the
   composition root (bootstrap, registrations) in the object form's `stopAt` instead of
   freezing dozens of `CROSS_PARENT_VIA_SHARED` findings through it; doctor
   `sharedWalkHubs` names that file.
   `sliceFolders`: a bare name stays an unanchored one-segment match (`features` on
   `src/lib/features/projects/rfi/x.ts` is `features/projects`); a filename is never the
   child segment. A starred prefix (`lib/features/*/*`) is anchored like `sharedRoots`
   (offset 0 or 1). The slice id includes the literal prefix plus the directories
   the stars bind (`lib/features/projects/rfi`), so parallel trees get different ids
   (tracked in #308). Before trusting green, add one deliberate
   feature-to-feature import and expect `cross-slice`.
   If one edge dominates residual debt: **STOP — do not continue this skill as complete.** **STOP — concentrated edge:** rewrite `ark.config.json` **in this turn** with source evidence (do not freeze a wrong config or grind N freezes).
   Empty Domain/Persistence + I/O under Application → false-green.
   **STOP — do not continue this skill as complete.** **STOP — false-green:** fix the config **in this turn** before claiming ENFORCE. Do not claim goal.met / ENFORCE from type-only cleanup while doctor reports `contract-false-green-io-under-application`.
3. **Classify ungoverned** — use coverage `suggestions` **plus** dirs you discovered by reading;
   add layers/patterns **here** (write `ark.config.json`). When adding a layer the product map
   or glossary already names, write `layers[].description` on it (do not invent filler).
   Write `layers[].trustBoundary` only when the product map already names that door.
   Write `layers[].owners` only when the product map already names who owns the house.
4. **Mine business rules → manifiesto** (model job — this is why the skill exists):
   - Scan for loose domain: validators, pricing/policy functions, `can*`/`calculate*`, magic business constants, publish/intent strings, logic in UI/hooks that belongs in Domain.
   - **ArkRules inventory (AR13):** run `ark-check --rules-inventory --json` for deterministic candidates
     (validation-in-controller, magic constants, anemic entities). Counts are **not a score**.
   - Propose: Domain files, `intentPrefixes`, intent names (`Domain.*` / `Application.*`), kernel `defineIntent` stubs if runtime is used;
     land structure/invariant entries under `arkrules/<Layer>.json` **in this turn** (ADR 0015 routing).
   - Write the config; move pure rules into Domain when safe; validate with ark-check.
   - Deliver section **How to fix the architecture config** with before/after contract snippets.
5. **Freeze only real debt** — `--update-baseline --contract-session` (zero debt → **no empty baseline file** left behind).
6. **Gates + skills** — `--install-agent-gates` (CI monorepo-aware when `frontend/package.json` exists).
7. **Ratchet + Shape seed (mandatory exploratory close)** — after freeze/gates:
   - Name phase: **Align** (contract honesty) → **Stabilize** (baseline real) → **Shape** (golden pattern).
   - If plan A is empty but the tree still shows concurrent patterns, god modules, facade SQL,
     domain logic in UI, or semantic false-green: emit **dual-plan B** (3–5 bets) with pilot,
     success signal, kill-switch, and extraction cards for I/O moves — same bar as `/ark-explore` §G.
   - Do **not** claim “adopt complete / healthy” solely because the check is green.
   - Prefer handoff `/ark-autopilot` to apply one Shape refactor, or `/ark-explore` shape-focus
     if the user only wanted a plan.

## Operating modes

Explain modes as **detected stages** (Setup / Align / Guard), not user settings.
**Guard on the contract ≠ Shape done.** Say leftover design work remains when B residual remains.

## Verify

`ark-check --root . --config ark.config.json --strict-config` (+ baseline only if non-empty file retained).
Report: governed% before/after, files written, frozen count, false positives avoided, manifest/intent
proposals applied or deferred, **phase**, **top Shape / design-weak opportunities still open**
(with success signals).

## Never

- Freeze false positives to get green.
- Force runtime kernel over existing Nest/DI.
- Put `arkRun` or `arkOrder` on the compact starter / `ark start` scaffold.
- Claim in-memory kernel stores are production durability.
- Invent `/ark-run`. Use `/ark-order` after this door turns the extra on.
- Invent `layers[].description` filler or a `/ark-describe` skill.
- Invent `layers[].trustBoundary` tags or a `/ark-trust` skill.
- Invent `layers[].owners` names or a `/ark-owners` skill.
- Invent `/ark-adr` or require a decision note on every change.
- Invent `/ark-states` or invent entity states / flag soup.
- Claim Enforce while governed% is low, cores empty with I/O in Application, or core bags ungoverned.
- End adopt with only “baseline written” when design-weak residual is visible in files you opened.

## Completion contract (skill incomplete if missing)

End with **exactly** these headings (markdown `###`):

### Completion
- **Sensor:** commands/tools run
- **Opened:** real paths read (or `n/a` only if pure install/upgrade with no source analysis)
- **Result:** one-line outcome
- **Planes:** one-line split of residual **[Layer]** vs **[ArkRules]** vs **[ArkRun]** vs **[ArkOrder]** (or `n/a` if unused)
- **Compass:** top residual lenses | `n/a`
- **Done axes:** architecture residual (status/doctor/compass) | feature/ticket residual (outside package). Enforce green ≠ feature done
- **Handoff:** `/ark-…` / CLI / `none`
- **Incomplete?** `no` | `yes — <what is missing>`

When `doctor.productHonesty.finished` is `false`, **Incomplete? no** is disallowed. Write `yes — <pilotLoop.extractionCard.move or residual>`.

If a **STOP** handoff applies and you continued as if done, set **Incomplete?** to `yes`.
**Skill incomplete if missing** any of the bullets above.
