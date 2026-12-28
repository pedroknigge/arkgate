---
name: ark-explore
description: Map import rules and leftover design. No apply. CLI is a sensor; you read the tree.
---

# /ark-explore — Recon the real project (map only)

**Contener · Guiar · Ordenar.** In plain words: contain the write, guide the next
step, order leftover mess. This door is **Guiar**: map leftover design so you can
order a messy tree. Do not apply. Skills never enforce — CLI / hooks / CI do.

**When:** you need a map, leftover design work remains after imports look green, or
one bounded decision needs 2–3 enforceable options.
**Not when:** the user wants edits applied (`/ark-autopilot`) or session 0 (`/ark-adopt`).

## Steps

1. Read `arkgate-check --doctor`.
2. Open the real tree (≥12 files across ≥4 dirs). CLI JSON alone is incomplete.
3. Rank leftover work. Hand off to `/ark-autopilot` to apply one refactor. Do not write config or product code here.

## Checklist

- Doctor #1: if ENFORCE + empty plan A and gates are already installed → **Shape** (`/ark-explore` then `/ark-autopilot`). Do not say install-agent-gates.
- When `--require-gates` / adopted-strict is on and doctor JSON has `adrPresence`,
  the next step is a short note under `docs/adr/` (or `docs/decisions/`). Soft.
  Not every change. Off when require-gates is off. No `/ark-adr`. When
  `policyDelta` needs `--policy-ack` (weaken, new layer, or new allow edge),
  the ack must name that note as `adrPath` — a reason alone is not enough.
- When doctor JSON has `statesTransitions` or `statusTransitionCatalog`, the
  next step is a short states → transitions table (or one link) on the domain
  doc already in play. Use catalog names when present. Soft. Silent when that
  doc is absent or Domain has no status vocabulary. No `/ark-states`. Do not
  invent states.
- When doctor JSON has `noDomainFrontend`, Domain is empty and the UI holds the
  rules. Next: one Domain file (`/ark-place`) then one small refactor
  (`/ark-autopilot`). Soft. Silent when there is no frontend or Domain already
  has files. No `/ark-domain`. Do not invent a Domain house.
- When doctor JSON has `prototypeShortcuts`, SQLite / a JSON-file store is
  standing in for Persistence, or admin / god-mode literals sit outside Domain
  (or an auth tag). Next: one Persistence adapter or Domain policy file
  (`/ark-place`) then one small refactor (`/ark-autopilot`). Soft. Silent when
  those houses are absent, the shortcut is already in the right house, or there
  are no such markers. No `/ark-prototype`. Do not invent a Persistence house.
- When the tree is adopted and doctor JSON has `invariantTestsPath` (or the
  check names `INVARIANT_TESTS_PATH_MISSING`), the next step is
  `coverage.testGlobs` or `coverage.coverageRoots` on a real tests folder.
  Fail-closed. Silent when not adopted, the catalog is empty, or every
  invariant sets coverage.test false. Handoff
  `/ark-adopt` to write the path. No new skill.
- When any invariant is enforced and doctor JSON has `invariantCoverageRoots`
  (or the check names `INVARIANT_COVERAGE_ROOTS_MISSING`), the next step is
  `coverage.coverageRoots` on the folder the test runner uses. Fail-closed.
  `testGlobs` alone is not enough. Silent when no invariant is enforced.
  Handoff `/ark-adopt` to write the roots. No new skill.
- When an invariant declares `coverage.symbol`, read the witness path
  (`symbolEvidenceFile`) and the discard line on doctor and `--rules-inventory`,
  including when the run is green. A declaration in a non-test file is not
  “the tests pass” — ArkGate never runs tests. Depth and byte caps stay
  internal; the counts are what you read.
- When doctor JSON has `orphanModules` with files listed, map them: nothing imports
  each file and no entry point covers it. Read `certainty` — `maybe-dynamic` and
  `maybe-unresolved` may still be loaded (open what the evidence names). A
  `partial` section is never a complete list. `--doctor --all` adds exports
  nothing imports by name. Map only; deleting is `/ark-autopilot`, one file at a time.
  A framework or loader ArkGate does not know goes in `.ark/entry-points.json`
  with a reason. Never say "dead code". No new skill.
- A doctor green / Healthy line must name a file, config key, or test.
  Uncited green is a lie — treat it as unfinished. No `/ark-cite`.
- Distinguish **missing** skills vs **stale** catalog. Installed ≠ stale.
- Hook green is not tree green (scripted edits bypass PreToolUse).
- Bug / false green / false red / missing doc / improvable behavior **in ArkGate itself** → draft one upstream GitHub issue (`pedroknigge/arkgate` or the installed package `repository.url`), **ask the human to confirm send**, then `gh issue create`. Never auto-file. Never file ArkGate defects on the consumer product repo.

## Autonomy contract

Invoking this skill **is** the approval to **map**. Open the real tree. CLI JSON alone is
incomplete. **Do not write** config or product code (that is `/ark-adopt` / `/ark-autopilot`).
**CLI budget:** one doctor / coverage; then open ≥12 files across ≥4 dirs; then the map.

**Still never:** weaken the config; invent `mechanical-safe` kinds; claim healthy because
plan A is empty while leftover design work remains; auto-file GitHub issues; file ArkGate
defects on the consumer product repo; skip the human confirm step.

## Report ArkGate defects (ask first)

This skill maps **this** tree. If recon shows a bug, false green, false red, missing doc, or
improvable behavior **in ArkGate itself** (the `arkgate` package — not leftover design in the
consumer app):

1. Draft one GitHub issue for **upstream** (`pedroknigge/arkgate`, or `package.json`
   `repository.url` of the installed `arkgate` package).
2. **Ask the human in the loop to confirm send.** Do not create the issue until they say yes.
3. If confirmed, `gh issue create` with the logged-in account. One finding per issue. Include
   repro commands, version, and measured evidence.
4. Never auto-file, batch-spam, or skip confirm. Never file ArkGate defects on the consumer
   product repo.

Reporting is not applying product code. Stay map-only on this tree.

Use when you need a decision-grade map or the **Primary post-green door**; hand off to
`/ark-autopilot` to apply. Day-to-day place + gate work does not require this skill.

You are a **staff engineer doing architecture reconnaissance** on *this* repository.
Ark’s CLI is a **sensor** (coverage, doctor, plan). **You** open source, entry points,
install hooks, examples/starters, and coupling evidence. Output is **decision-grade**:
ranked residual that changes the next command — **not** a celebration of ENFORCE and
**not** a paraphrase of README/ROADMAP.

## Improvement compass (process preflight)

When doctor is available, read `doctor.improvementCompass` (or the human **Improvement compass** section).
Name 1–3 **residual** lenses in plain language before skill-shopping. Always `notAScore` — never invent
0–10 scores or Excellent/Good ranks.

**What the user should feel next:** fewer blocked AI writes, clearer folders, safer domain — then jargon.

**Anti false-done:** empty plan A + leftover design work → **Incomplete? yes**. Green imports alone
are not “architecture finished.”

**AI-easy architecture:** ports over concrete I/O in domain; one concern per module; golden pattern for
new files; place before write (`/ark-place` / prepare-write).

**Out of scope (honest):** scalability/performance, full app-security tooling (SAST), and full resilience
patterns are **out-of-scope** lenses — say so; do not invent Ark enforcement for them.

**Map residual lenses → dual-plan B seeds.** Plain Align / Stabilize / Shape from compass + design-weak — not a scorecard.

## Deep modules (process)

- Prefer **deep modules**: small **interface**, complexity hidden behind it (not a depth score).
- When proposing a port/adapter or Shape pilot, **name the seam** (callers stay stable; behavior swaps behind it). One adapter → seam still hypothetical; two real adapters → seam justified.
- Apply the **deletion test** before extracting “just for tests”: if deleting the module makes complexity *vanish*, it was pass-through; if complexity *reappears* across callers, it earned its keep.
- Prefer verification **at the public interface** of the seam (locality/leverage), not private pass-through layers.
- When doctor surfaces **hot paths** or **deepening candidates**, treat them as advisory residual only — never as a gate fail; bias dual-plan B pilots toward recent churn when listed.

## Domain glossary (process)

If the consumer tree has a **domain glossary**, prefer its terms for layer/slice folders, pilot names, and next-action prose:

| Common root names (detect, do not require) |
|--------------------------------------------|
| `CONTEXT.md`, `docs/glossary.md`, `docs/domain.md`, `docs/ubiquitous-language.md`, `docs/CONTEXT.md` |

- Call out **glossary vs code** conflicts when names disagree with lived folders.
- **Missing glossary is normal** — do not warn-spam or invent a glossary file.
- Glossary content never enforces; the gate remains `ark.config.json` + scan.

## When / not when

| Use `/ark-explore` when… | Do **not** use it when… |
|--------------------------|-------------------------|
| Map / “what next?” / residual after ENFORCE | User wants edits applied → `/ark-autopilot` |
| **Primary post-green door:** messy / leftover design work / “clarify for AI” | Skill-shopping coverage or think for the same leftover work |
| Spaghetti brownfield: patterns concurrent, design-weak under green check | Only “governed% + gates installed?” numbers → `/ark-coverage` |
| Dual-plan **seed** (A remediation + B pattern bets) without applying | Apply the chosen option → `/ark-autopilot`; new file → `/ark-place` |
| One bounded decision: 2–3 enforceable options | Full apply → `/ark-autopilot`; extra off → `/ark-adopt`; one kernel candidate → `/ark-runtime`; one order-plane candidate → `/ark-order` |
| Path-correct vs design-correct honesty | Plain-language tour / HTML report → `/ark-explain` |

**Post-green single path:** when doctor `postGreenPath` / ENFORCE · leftover design work is active, **this skill
(shape-focus / dual-plan seed) is the map half of the one door** — then `/ark-autopilot`
applies one B pilot. Do not send the user to coverage or think as equal first choices.

### Status lights (rank residual; not settings)

| Light | Explore role |
|-------|----------------|
| **Suggest** | Point at `ark start` → doctor; map only if user insists on recon before setup |
| **Adapt** | Map false-green / ungoverned / concentrated edge; hand off adopt/contract before Shape vanity |
| **Enforce** | Confirm edges; if residual smells/patterns appear, auto-upgrade to dual-plan seed / shape-focus |
| **Enforce · leftover design work** | **Primary post-green map door** — shape-focus + dual-plan B + extraction cards. False-done forbidden. Never claim healthy because plan A is empty. |

`/ark-autopilot`, `/ark-adopt`, and `/ark-coverage` embed a **lighter** version of this pass.
**You** are the full recon + pattern-planning skill.

## Related onboarding

- **Greenfield / thin tree:** `/ark-adopt` or `ark-check --recommend` / `ark start`.
- **Brownfield action (write config/baseline):** `/ark-adopt` after the map.
- **Execute dual plan:** `/ark-autopilot` (explore seeds; autopilot applies A, proposes B).
- **Default path:** `ark start` → `ark-check --doctor` → `/ark-autopilot` for guided apply; use this skill for map-only or post-green Shape residual.

## Dual engine (mandatory)

| Engine | Role | Never confuse with |
|--------|------|--------------------|
| **Deterministic** | Contract truth: layers, rules, violations, `mechanical-safe` kinds, exit codes | Product vision or “good enough” |
| **Exploratory** | Judgment from **reading this tree**: product surface, field path, hotspots, false greens, **lived design patterns**, spaghetti residual | Only paraphrasing CLI JSON or docs |

**Incomplete:** doctor/coverage dump with no file paths you opened; or a long map that
only restates README; or a multi-week roadmap when the user only asked for a map;
or “healthy” because plan A is empty while design-weak smells remain unlisted.  
**Complete:** dry headline + field evidence + ranked bets with **así te lo re-soluciono**
(real paths, concrete next step, **success signal**) + honest handoff when residual is
*not* layer debt.

**ENFORCE / 100% governed / empty plan is baseline, not a finding.** Lead with residual
that still matters (dogfood gaps, soft starters, identity drift, **semantic false-green**,
**design-weak under ENFORCE**, coupling that blocks evolution). If residual is truly none,
say so in one line and hand off `stop`.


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
4. Editing `arkrules/*` or applying structure fixes is **`/ark-adopt`** / **`/ark-autopilot`** — explore does not write (never invent `mechanical-safe`).
5. CLI helpers: `ark-check --rules-inventory --json`, doctor JSON `rulesUnderContract`, sensors emit `ARKRULE_*` / `INVARIANT_UNCOVERED` / `INVARIANT_CATALOG_EMPTY` with `evidence.arkruleId`.
6. Never write `arkRun` or `arkOrder` from this skill. When extras are present, label residual **`[ArkRun]`** / **`[ArkOrder]`**. Wire one kernel candidate via `/ark-runtime`; one order-plane candidate via `/ark-order`. Do not invent `/ark-run`.


### Explore + ArkRules
- Always run sensors for **both** planes when present: coverage/doctor **and** `--rules-inventory` if `arkRules` exists or brownfield may hide spaghetti rules.
- Ranked table kinds may include `arkrules-opportunity` and `invariant-gap`.
- Empty `invariants[]` on a populated Domain while `arkRules` is on is residual (`INVARIANT_CATALOG_EMPTY`), not done. Point at `arkrules/<Domain>.json`.
- Dual-plan **B** may include: place advisory structure rules, extract one inventory candidate to Domain + `arkrules` entry, promote one covered invariant.
- Field path: note whether starters emit `arkrules/*`.

### Explore + extras
- Map extras when present; never write `arkRun` / `arkOrder`. Extra off → residual `n/a` / silent.
- When `arkOrder` is on, name the valve: first freeze `release()`; later ξ is `proposeRelease` then `apply`; `refreshSigma`; ingest residual `absorb | escalate_up | hold` + `reasonCode`; capacity pack as data; in-memory `ReleaseStore` (`createMemoryReleaseStore`); thin travel `ingestTravelAction`. ArkRun residual may include information package `decisionTape` `{ xiHash, event, residual }`.
- Field path may name the ArkOrder gallery on GitHub (`https://github.com/pedroknigge/arkgate/tree/main/examples/arkorder-billing`; not in the npm tarball — map only). First extra write is `/ark-adopt`; wire one candidate is `/ark-order`; grind is `/ark-autopilot`.

## One decision (2–3 options)

When the job is **one** bounded import-rule or ArkRules choice (not a full map), stay here.
One bounded decision lives here. Do not invent a third door.

1. Open ≥5 source files on the decision surface. Name paths.
2. Propose **2–3 options** that stay enforceable today. Label each by lens impact
   (what residual improves / what stays out-of-scope). Always `notAScore`.
3. Recommend one option + why it is enforceable. Pilot + kill-switch if the choice
   adds a layer or wall.
4. Hand off: apply → `/ark-autopilot`; new file → `/ark-place`; extra off → `/ark-adopt`;
   one kernel candidate → `/ark-runtime`; one order-plane candidate → `/ark-order`.

Never weaken `ark.config.json` to pass. Never silent judgment auto-apply.

## Output mode (pick one — do not invent a fourth)

| Mode | When | Deliverable |
|------|------|-------------|
| **Recon (default)** | map / residual / “what next?” / bare `/ark-explore` | Headline → map → ranked table → **Top 3** → residue → Completion |
| **Dual-plan seed** | user asks for a **plan**, mejora, roadmap, “Ark + patrón”, **or** spaghetti signals fire (§G) | Same recon **plus** **§ Dual-plan seed** (A + B). **Cap 3–5 B bets.** |
| **Shape-focus** | plan A already empty / ENFORCE, `plan.completeness` is `complete`, user wants **pattern** depth only | Abbreviated map + **mandatory** concurrent-patterns table + B bets only (A = “goal.met / empty”) |

**Auto-upgrade:** if §G spaghetti signals fire, you **must** use dual-plan seed or shape-focus
— never end on recon-only with “layers are clean.”

**Forbidden in every mode:**
- A 6-phase / multi-week implementation roadmap as the default explore product.
- Phases with week estimates, long PR stacks, or vanity “Domain ≥ N files” as done criteria.
- Auto-applying anything (explore does not edit the contract or product code unless the user
  separately asks to execute a bet).

**Dual-plan seed shape (mode dual-plan seed | shape-focus):**

| Section | Content |
|---------|---------|
| **A. Remediation** | From `--plan` — usually empty when ENFORCE; one line if so. Empty counts only when `plan.completeness === "complete"` |
| **B. Pattern / evolution** | **3–5** bets max; each: evidence · así te lo re-soluciono · **success signal** · next skill · **pilot** · **kill-switch** if new layer/big move |
| **Phase ladder** | Name which of Align / Stabilize / **Shape** the repo is in (§G) |

Long multi-PR execution belongs to **`/ark-autopilot`**. If residual spans sessions/PRs,
optionally point the user at a durable Shape plan (e.g. `docs/plans/shape-<pilot>/`) seeded
from patternBets + extraction cards — **optional**, not a gate requirement
(see `node_modules/arkgate/docs/brownfield-adoption.md` §6).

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

Useful split: **core product tree** | **field path** (`examples/`, starters) | **agent install surfaces** (hooks vs templates).

## Anti-wrapper rule

**Forbidden:**
- Only `ark-check --json` / `--coverage` / `--doctor` paraphrase.
- Echoing README / ROADMAP / marketing as if it were recon.
- Padding the ranked table with “architecture is clean” rows when the sensor already said that.
- Ranking debt by **LOC alone** without fan-in, exports, or call-site evidence.
- **Vanity success metrics** as bet done criteria (e.g. “Domain ≥ 20 files”) without multi-surface proof or a kill-switch.
- Multi-week roadmaps when mode is recon-only.
- Claiming “nothing to do” because plan A is empty while §G design smells remain.

**Required:**
1. Sensor: `--coverage --json`, `--doctor`, optional `--plan --json` / normal check.
2. **Product + code pass** — min **12 source files** across **≥4 directories** that matter for *this* product (apps, packages, features, domain, adapters, API routes, CLIs).
3. **Field path** when scaffolds exist (see §E); for pure apps, **internal field path** (see §E).
4. **Coupling evidence** beyond “large file” (see §C).
5. **Path-correct vs design-correct** pass (see §B) — always on brownfield or when plan is empty.
6. **§G spaghetti / design-depth** when signals fire (or always on brownfield).
7. Ranked rows that **change a decision**; each bet has a **success signal** (not a file count).
8. Hard lines: never weaken the contract; never invent mechanical-safe kinds; never claim ENFORCE from type-only cleanup while false-green doctor ids are active.
9. **Parse honesty:** require `plan.completeness === "complete"` before accepting `goal.met`. If `doctor.parseHealth.affectedFiles > 0`, open and name those paths; never describe them as clean or successfully inspected. Doctor alone does not change the gate verdict, but check/plan completeness is `partial`, plan goal is false, and strict merge fails.

## Reconnaissance pass (do all that apply)

### A. Product surface (what the system is)
- README / package.json `description` / scripts / monorepo workspace roots — **skim for entry points**, do not restate the pitch.
- User-facing entry: Next/Nest/Express routes, CLIs, workers, public APIs, package exports.
- Deploy shape if obvious (apps/, packages/, services/).
- One dry line: **what a real user/agent gets** (not the slogan).

### B. Architecture as lived — path-correct vs design-correct
- Map top dirs → intended layer vs what code *actually* does (UI, use-cases, I/O, pure domain).
- Classic false-green: empty Domain / Persistence while Application owns `airtable|supabase|prisma|repositories` → doctor id `contract-false-green-io-under-application`.
- **Semantic false-green** (edges green, names lie) — flag when you see it:
  - HTTP handlers / route bodies living under `repositories/` or Persistence globs.
  - Presentation/routes defaulting to a data facade (`platform/*`, raw db) while “repos exist”.
  - Domain layer thin while pure business rules sit in Application with no I/O (should be Domain).
  - Layer labels that match globs but not role (gate path-correct, design wrong).
- Framework guts vs product code (Nest modules, Next app router, generated clients).
- **Identity risk:** which layer owns the product *wedge* vs file-count / public barrel.
- **Concurrent design patterns** (short table when ≥2 styles coexist **or** when spaghetti signals fire):

| Pattern name | Example path | Quality |
|--------------|--------------|---------|
| … | `src/…` | `canonical` / `gate-green design-weak` / `legacy` |

Mark the **golden** pattern to copy. Do not only list layer file counts.

When `doctor.physicalCohesion` includes `reshapeDecisions`, treat current rejected/deferred
targets as explicit adopter decisions, not residual to re-fight. Keep their mirror facts in the
map. When the user accepts, defers, or rejects a live `reshapePilot.nextPilot`, record the card's
exact `decisionTarget` with a reason (and optional `reviewBy`) in
`.ark/reshape-decisions.json`. Never infer or suppress from free-form golden-pattern prose.
A proposed `to` stays under the source anchor (`concept/`) and is kept only when that path
stays in the same layer and the same slice id. If no governed destination keeps both,
`nextPilot` is null — do not invent a folder outside the contract. Success is a smaller
cluster with the layer and slice id unchanged and the card still proposed; a green gate is
not success. A cohesion residual (`physical-cohesion-residual`) starts that one reshape
judgment card as `pilotLoop.nextPilot`. It does not start the pattern-bet apply
loop. Apply that one card, then re-doctor.

### C. Coupling & debt (measure, don’t guess)
Prefer evidence over aesthetics:
- **Fan-in / importers** of hot modules (who imports the suspect file?).
- **Export surface** (how many public symbols does the orchestration module re-export?).
- Import cycles, cross-feature leaks (`peerIsolation` candidates). A shared root that imports a slice is a direct-only bridge; doctor lists it. `sharedImportsSlice: "deny"` closes that one hop. It does not finish the wall.
- Business rules in UI/hooks (`can*`, `calculate*`, policy constants) → Domain / intents.
- Dead or aspirational globs; layers with files but no rules; **starter/preset rules weaker than sibling archetypes** (soft green).
- LOC is a **hint** only — pair it with fan-in or export count before calling something a god module.

### D. Agent / gate reality (installed vs generated)
- Write gate + CI + `/ark-*` skills present? Stale skills? Global vs pinned `arkgate`?
- **Installed hooks vs install templates:** compare project PreToolUse / write-hook commands to what `--install-agent-gates` would emit. Doctor `writePath` / adoption gaps are leads — **verify on disk**.
- MCP config (optional; absent is fine): when present, does it point at a real binary and this project?
- Baseline: real debt or hiding contract smell?
- CI: is architecture check required on the default branch path this repo actually uses?
- **Origin:** is `.ark/reports/origin.json` present? (Day-zero picture; missing → agent-dx / adopt gap, not a layer violation.)

### E. Field path (consumer promise or internal)
When `examples/`, `templates/`, gallery starters, eval fixtures, or docs claim “copy this and stay green”:
1. Open **≥2** scaffolds (prefer one minimal gallery + one “deep” / runnable demo).
2. **Run** their documented check script when cheap; record pass/fail — do not trust README alone.
3. Diff **rule strength** across archetypes (missing denies = soft false-green for consumers).
4. Note import style vs package surface docs (`arkgate` root barrel vs preferred subpath).
5. Flag **false promises**: demo fails under its own check, or green with a hollow contract.
6. When extras are on, label residual `[ArkRun]` / `[ArkOrder]`. Field path may name the ArkOrder gallery on GitHub (`https://github.com/pedroknigge/arkgate/tree/main/examples/arkorder-billing`; not in the npm tarball). Never write extras from this skill.

If the repo is a **pure app** (no examples): state **Field path: internal** and do one of:
- Name the **norm for new code** that the residual implies (e.g. “no new `platform/db` in routes”), or
- Point at one **smoke** the team could add — do not invent a full CI system.

### F. Suggestive bets (not commits yet)
For each opportunity: **impact × effort × enforceability** (can the gate hold it after?).

**Success signal (required per bet)** — observable, not vanity:
- Good: `doctor.writePath = repair`; `ark-check` green after promote; API + UI import same pure `computeX`; 0 new routes with facade SQL; pilot cluster migrated + kill-switch decision recorded.
- Bad: “Domain has ≥ N files”; “add layer X”; “more documentation”.

**Kill-switch (required if the bet adds a layer, peerIsolation wall, or big-bang move):**
- Name a **pilot** (one cluster) and a **stop condition** (e.g. “if pilot does not reduce confusion in 2 real PRs → prefer handlers-under-domain without a new layer”).
- Prefer **forward-only + migrate-on-touch** over big-bang.

Prefer bets the user can run next (`command` / skill), not vague “improve DX”.

### G. Spaghetti / design-depth ladder (non-deterministic path — mandatory when signals fire)

**Signals (any one → dual-plan seed or shape-focus):**
- Plan A empty / `goal.met` with `completeness: complete` **and** you still see design-weak / concurrent patterns / god modules.
- Brownfield with mixed layouts (flat services + “hex” folders + feature dumps).
- Semantic false-green (path-correct, design-wrong).
- User words: spaghetti, monstruo, legacy, “está enforce pero horrible”, pattern, refactor shape.

**Phase ladder (name exactly one current phase):**

| Phase | Goal | Done when (falsifiable) |
|-------|------|-------------------------|
| **Align** | Contract matches reality (path-correct); no false-green freeze | Governed high; false-green closed; concentrated edge fixed via contract |
| **Stabilize** | ENFORCE + honest baseline only for real debt | 0 new edges; doctor not lying about write path/CI |
| **Shape** | One **golden** pattern + pilot cluster | Pilot smells cleared; rest is migrate-on-touch; B bets have success signals |

ENFORCE without Shape progress is leftover design work — say that out loud. It is **not** “healthy finished.”

**Agent-detected design smells** (list any that apply; paths required — these may predate doctor IDs):

| Smell id (label) | How you detect it in source |
|------------------|-----------------------------|
| `io-under-application` | I/O clients under Application; empty Domain/Persistence (also doctor when present) |
| `handler-in-persistence` | Static framework HTTP imports, `defineRoute` calls, or route bodies under Persistence-role repo/db globs (**envelope:** first 800 sorted candidates; absence of smell ≠ full-tree proof above that cap; incomplete/partial analysis is never “no smells”) |
| `god-module` | High fan-in + wide export surface + mixed concerns |
| `domain-logic-in-ui` | `can*` / `calculate*` / policy constants in hooks/pages |
| `mixed-pattern-cluster` | Same feature area uses ≥2 incompatible layouts |
| `soft-contract` | Layers without denies / peerIsolation off where peers leak |
| `facade-sql-in-routes` | Routes import raw ORM/SQL while “repositories exist” elsewhere |

**Extraction card** (for each I/O / god-module B bet — judgment, never mechanical-safe).
Canonical productized template also in `node_modules/arkgate/docs/brownfield-adoption.md` §6.

**One-pilot loop:** when doctor/plan JSON is available, use **`pilotLoop.nextPilot`** as the
**single** next extraction card (one pilot at a time → re-doctor). Do not open five B bets
in parallel. When `pilotLoop.queuedBets > 0`, those bets stay **queued**, not concurrent.
`multiPilotBatchForbidden` / `autoApplyForbidden` (alias `autoApplyPlanBForbidden`) are hard
lines — never silent codemod of plan B. After the pilot lands, re-run doctor; success =
reduced evidence on pilot paths.

### Plan B one-pilot checklist (mandatory before any B apply)

Empty plan A + design-weak is **not** architecture finished. Plan B is judgment only.

| Step | Gate | Fail closed if… |
|------|------|-----------------|
| 1. Confirm residual | `designFitness.designWeak` **or** non-empty `patternBets` / `designSmells` | You would claim healthy finished because plan A is empty |
| 2. Pick **one** pilot | `pilotLoop.nextPilot` (preferred) **or** one ranked B bet with a path scope | Multi-pilot batch / “fix all smells this PR” |
| 3. Write extraction card | Pilot · Smell · Move · Do not · Success · **Kill-switch** · Next | Missing kill-switch or success signal |
| 4. Stay map-only here | Explore does not edit | Silent auto-apply of plan B |
| 5. Apply **only** that pilot | Via `/ark-autopilot` (one cluster) | Opening a second pilot before re-doctor |
| 6. Re-doctor | Success = reduced evidence on pilot paths; residual outside pilot may remain | Declaring whole-tree done from one pilot |

**Hard lines (never break):**
- `killSwitch` / kill-switch is **required** on every B card (stop condition if pilot does not reduce confusion).
- `multiPilotBatchForbidden` — never multi-batch Shape extractions.
- `autoApplyPlanBForbidden` / `neverMechanicalSafe: true` — never invent mechanical-safe for B.
- `healthyFinishedForbidden` while design-weak — empty plan A is baseline, not done.

```text
### Extraction card
Pilot: <one dir or feature — or pilotLoop.nextPilot.pilotTarget>
Smell: <doctor designSmells[].id when present, else agent-detected id>
Move: <verbatim I/O or rule → port/adapter or Domain file>
Do not:
  - rewrite queries / touch schema / migrations
  - weaken ark.config.json
  - auto-apply as mechanical-safe or invent new mechanical-safe kinds
  - big-bang the monorepo
  - open a second pilot before re-doctor
Success: <observable / falsifiable — re-doctor>
Kill-switch: <stop condition — e.g. if pilot does not clear smell evidence in 1 PR → stop / re-map>
Next: /ark-autopilot (apply one pilot) | re-doctor
```

When doctor JSON is available, prefer smell `id`s from `designSmells` / `patternBets[].smellId`
and the ranked **`pilotLoop.nextPilot`**.

## Output format (keep tight)

State **Mode: recon | dual-plan seed | shape-focus** and **Phase: Align | Stabilize | Shape** in the first lines.

1. **Headline** — product one sentence + honesty (mode, governed%, false-green / leftover design work / false-promise risk). ENFORCE is context, not the story.
2. **Map** — entry points, major dirs, shape name (or “no honest shape yet”). One screen. **Patterns concurrent** table when §B/§G requires it.
3. **What I opened** — paths + sensors (include field/hook/origin when used).
4. **Ranked table** — **only rows that change a decision**. Prefer **3–6** hard rows.

| # | Kind | Finding | Evidence (path) | How to fix | Success signal | Next skill / command |

Kinds: `risk` | `false-green` | `debt` | `opportunity` | `shape` | `manifiesto` | `agent-dx` | `design-weak`

**How to fix** must be concrete: files to touch, command to run.  
**Success signal** must be falsifiable (see §F).

5. **Field path summary**.
6. **Top 3 bets** — first bet = highest leverage residual, even when plan A is empty (design-correct / agent-dx / field honesty — **not** “run loop on zero steps”).
   On false-green dominant: **STOP — do not continue this skill as complete.** **STOP — false-green:** name the honesty gap; next door is `/ark-adopt` (write). Do not claim goal.met / ENFORCE from type-only cleanup while doctor reports `contract-false-green-io-under-application`.
   On concentrated edge dominant: **STOP — do not continue this skill as complete.** **STOP — concentrated edge:** name the config smell with source evidence; next door is `/ark-adopt` (do not freeze a wrong config or grind N freezes).
7. **Dual-plan seed** — required in dual-plan seed / shape-focus (and when §G auto-upgrades); A + B cap 3–5; extraction cards for I/O bets.
8. **Deterministic residue** — plan completeness, steps, violations, doctor top action. Point to `/ark-autopilot` **when A steps exist**; never call a `partial`/`unavailable` plan met, and never pretend an empty plan is the architecture story when leftover design remains.

Optional: **Diff vs naive sensor-only read** (what reading the tree changed).

## Done criteria

- ≥12 source files read and cited across ≥4 directories.
- Field path: scaffolds run/opened **or** pure-app internal norm stated.
- At least **3 decision-grade** rows (not “fix violation X” and not “layers are clean”).
- Coupling claims backed by fan-in / exports / importers (or clearly marked as LOC-only hint).
- Path vs design called out when concurrent patterns, semantic false-green, or §G signals exist.
- When §G fires: phase named, design smells listed with paths, dual-plan B or shape-focus B present.
- Every Top-3 / B bet has a **success signal**; new-layer bets have a **kill-switch** + pilot.
- Mode respected: no multi-week roadmap in recon mode; dual-plan seed capped at 3–5 B bets.
- Clear handoff: `/ark-adopt` | `/ark-autopilot` | `/ark-place` | CLI | `stop`.
- No gate weakening; no false ENFORCE claim; no README echo as primary content.
- If you found a bug / false green / false red / missing doc / improvable behavior in the
  **ArkGate package**, you drafted one upstream issue, asked the human to confirm, and did not
  `gh issue create` until they said yes. Never filed it on the consumer repo.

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
