# ArkGate internal roadmap — truth, focus, proof

- **Status date:** 2026-11-29 (Engineering: Patch **4.9.6** published (people-ease minimization: one release truth, one-minute quickstart, documentation mass cut); `RL905` **done** — Patch **4.9.5** published (3.5×–25× check speedup, opt-in disk cache, Vercel CI); `RL904` **done** — Patch **4.9.4** published (issue-audit fix batch + field feedback `FB01`–`FB05`); `RL903` **done** — Patch **4.9.3** (AR06 AST guard receiver + plain events arrays); `RL902` **done** — Patch **4.9.2** published (AR06 entrypoint regression + audit findings; green `main` + publish guard); `RL901` **done** — Patch **4.9.1** published (CLI runtime minimization); `RL900` **done** — Minor **4.9.0** on npm `latest`; `RL833` **done** — Patch **4.8.33** on npm `latest`; `RL832` **done** — Patch **4.8.32** on npm `latest`; `RL831` **done** — Patch **4.8.31** on npm `latest`; `RL830` **done** — Patch **4.8.30** on npm `latest`; `RL829` **done** — Patch **4.8.29** on npm `latest`; `RL828` **done** — Patch **4.8.28** on npm `latest`; `RL827` **done** — Patch **4.8.27** on npm `latest`; `RL826` **done** — Patch **4.8.26** on npm `latest`; `RL825` **done** — Patch **4.8.25** on npm `latest`; Phase **IP** `IP01`–`IP06` **done** — opt-in `--probe-invariants`, a fresh survived / not-reached probe refuses promotion (ADR 0039; 4.8.25); `CR02` **done** — policy-delta promotion sees coverageRoots; Phase **OM** `OM01`–`OM07` **done** — files nothing imports (ADR 0037; 4.8.25); `RL824` **done** — Patch **4.8.24** on npm `latest`; `RL823` **done** — Patch **4.8.23** on npm `latest`; `RL822` **done** — Patch **4.8.22** on npm `latest`; `RL821` **done** — Patch **4.8.21** on npm `latest`; `RL820` **done** — Patch **4.8.20** on npm `latest`; `RL819` **done** — Patch **4.8.19** on npm `latest`; `RL818` **done** — Patch **4.8.18** on npm `latest`; `RL817` **done** — Patch **4.8.17** on npm `latest`; `AP02` **done** — P2 §3 ADR path on policy weaken / new layer edge (#264); `RL816` **done** — Patch **4.8.16** on npm `latest`; `CR01` **done** — P2 §10 coverageRoots required when any invariant is enforced; `RL815` **done** — Patch **4.8.15** on npm `latest`; `DF243`/`DF246`/`DF247` **done** — dogfood honesty 4.8.15 slice 2; `LC01` **done** — opt-in `--local` / multi-worktree cheap check (#251); `SC01` **done** — narrow status/transition catalog (opt-in sensor); `GS01` **done** — guide states/transitions artifact (doctor next step) (#248); `AP01` **done** — soft ADR presence when `--require-gates` (#242); `LO01` **done** — optional layer owners + `requireLayerOwners` (#241); `HR01` **done** — write hook layer specificity matches ark-check (#237); `UC01` **done** — unclassified include is not a green check (#233); `WG01` **done** — write-gate fail-closed host parity (#231); `RL814` **done** — Patch **4.8.14** on npm `latest`; `SK216` **done** — skill catalog 100% product capacity, issue #216 + PR-gate fail-closed; `RL813` **done** — Patch **4.8.13** on npm `latest`; `RL812` **done** — tag `v4.8.12` cut, publish-npm failed branch coverage; Patch **4.8.12** ArkOrder first-contact **prepared** (tag stands); `AO17` **done**; `RL811` **done**; Patch **4.8.11** nested `--config` + Shape dogfood **done** — 4.8.11 published on npm `latest`, MCP Registry, and website; does not close `Z09` / `K01`; no schemaVersion bump; Release `RL810` **done** — 4.8.10 published; Patch **4.8.10** field first-aggregate sensors `HINT01`–`IN01` **done**; Release `RL89` **done** — 4.8.9 published; Patch `AH01`/`CS01`/`CI01`/`UP01`/`PX01`/`INT01` **done** and field-adopter ArkOrder `AO10`–`AO16` **done**; Release `RL88` **done** — 4.8.8 published; Phase **LD** `LD01`–`LD06` **done** (4.8.7 published); Patch `ST02` **done** — unlabeled public story; Patch `ST01` **done** — beginner-clear STAR openings; Patch `AO09` **done** — ArkOrder recomputable-status honesty; Phase **LV** ArkOrder valved loop `LV01`–`LV09` **done** (4.8.6 published); Phase **XP** ArkOrder x ArkRun convergence **done** (`XP01`-`XP08`); Patch **4.8.5** `AGY01`+XP **done** — published; Patch **4.8.5** `AGY01` **done** — Antigravity skill refresh (`--antigravity-home` + default tools + dogfood `.agents/skills`); published; Patch **4.8.4** **done** — three false greens closed (coverage certifying tests no runner runs, an empty analysis passing), `--path-drift`, `--sensors`/`--promote`, peer isolation, git install without a build allowlist entry, and honest `--plan`; Phase OR `OR01`–`OR08` **done**; `K01` remains parked; Z09 still parked; npm `latest`: generated release-truth block below)
- **Scope:** canonical implementation queue for the ArkGate library repository
- **Rule:** one active item at a time; do not start an item until all dependencies are `done`

<!-- BEGIN GENERATED: release-truth (npm run generate:release-truth) -->
```text
npm `latest`: 4.10.3 — newest CHANGELOG block with `Status: released`/`published`; truth: CHANGELOG.md + package.json
```
<!-- END GENERATED: release-truth -->

This roadmap supersedes the former “Trust 95+” estimate and its active Q-track. Shipped work is
kept in [CHANGELOG.md](CHANGELOG.md) and git history, but it is not evidence that the current
product is release-ready.

---

## Product mandate

**Write. Check. Ship.** When the agent writes a bad import, the write doesn’t land.

**ArkGate is the product. Untouchable.** Import rules. Deterministic. No LLM pass/fail.
Skills and `AGENTS.md` never replace the check.

```text
ArkGate   always     import rules (write + required CI)
ArkRules  optional   policies inside a layer
ArkRun    optional   experimental runtime — in-memory, not Postgres
ArkOrder  optional   pattern plane (ξ vs s) — same npm package, not durable
```

ArkRules, ArkRun, and ArkOrder must not determine the `arkgate` package shape. Absence is silent.
Same write/CI plane when they are on. Voice: [docs/product-voice.md](docs/product-voice.md).

### North-star product invariant

- Earliest useful deny: hard PreToolUse when covered, MCP prepare when the agent calls it,
  required CI as the non-bypassable merge line.
- Same tree + same candidate + same policy → same verdict on every parity-capable adapter.
  Incomplete analysis never looks green.
- Every rejection teaches: one human next step, plus JSON/evidence for people who want it.
- After import rules pass, help tidy: where code belongs, leftover design work, one small
  refactor at a time. Judgment aids never masquerade as the check.

### Product boundary

**Shipped in 3.1.0**

- Protect **contract transitions**, not only the final `ark.config.json`: classify policy deltas
  and require explicit, hash-bound acknowledgment for weakening changes.
- Preflight create/update/delete batches as one atomic candidate so cross-file edges and cycles
  are rejected before the host commits any source write.
- Add an optional, tool-agnostic architecture change map and a read-only convergence report for
  multi-step work. Keep product intent in the user's own spec or brief.
- Reuse the existing analysis engine, CLI/MCP adapters, and current skills; do not add a second
  planner, task tracker, or skill namespace.

**Still frozen through 4.5.0 / Phase DF (do not start without a new ROADMAP item)**

Phase DF restates these freezes for the **arkgate@4.5.0** train (plan lock `DF01`). Phase ACS +
IC freezes remain; DF adds domain-fitness and session-truth non-goals (no score surface, no
Level-5 monorepo aspiration). **Exception:** Phase **PL** (`understandable-ark-4.6`) is the
authorized **4.6.0** train for plain-language human surfaces + shared home skills — it does not
lift DF freezes on scores, new skill names, sensors, or LLM verdicts.

- New architecture presets or policy packs.
- New skill *names* beyond the closed Domain catalog (`ARK_SKILL_NAMES`). Prefer deepen +
  route. **Exception:** Issue [#216](https://github.com/pedroknigge/arkgate/issues/216) /
  `SK216` / [ADR 0036](docs/adr/0036-skill-catalog-product-capacity.md) opens ACS05 so the
  set covers 100% of product capacity (first-class `/ark-order`; one-release stubs).
  Further names still need a live ROADMAP item. **IC05** deepened bodies — same era names.
- New ArkRules sensor vocabulary (e.g. family/export symmetry) without ADR + field demand.
  **Exception:** `AW01` / ADR 0032 adds closed `writes-via-aggregate` (advisory default).
- LLM-derived pass/fail or package “process verdict” (maintainer offline eval only).
- Enforcement claims from AGENTS.md, skills, or version-matched agent projection alone.
- New runtime **kernel** features outside Phase RN, Phase OR, or Phase LV. **Exception:** Phase **RN**
  (ArkRun gated complement, target `arkgate@4.7.0`) is the authorized extra plane: `arkRun`
  on the contract, anti-skip sensors, companion `@arkgate/runtime` DX. Store durability and
  `K01` stay parked; in-memory stores remain reference-only. **Exception:** Phase **OR**
  (ArkOrder gated extra; [release record](CHANGELOG.md)) is the authorized order
  plane: `arkOrder` on schema `1.3`, anti-skip sensors, subpath `arkgate/order` (4 verbs;
  no bus; same npm package — ADR 0030). **Exception:** Phase **LV**
  ([valved loop](CHANGELOG.md)) is the authorized Haken
  control-loop train on those extras: valve (`apply`), σ identity, ingest residual,
  capacity-as-data, ArkRun decision tape, `ReleaseStore` port. Does not close `Z09` /
  `K01`. No new skill names. No Orderfield CLI.
- False hard-write claims for soft hosts (Codex/OpenCode). Cursor hard write is limited to
  listed `preToolUse` ops when hooks are installed + trusted.
- Numeric trust / architecture / principle health **score**, average, or Excellent/Good rank band.
- Improvement compass as a gate input (projection is advisory `notAScore` only).
- New report polish that does not expose required evidence (presentation-only HTML growth).
- Org control-plane, polyglot support, or broad codemods.
- “Level 5 the monorepo” (formal verification, 100% mutation) as a product goal — selective L5
  islands on truth paths only.
- Raising pure-domain LOC budgets **without** a behavior-preserving split when already over
  ceiling (disguised maintenance debt; DF03 forbids as sole fix).
- Z09 retained-adoption / independent-close as DF scope (parked residual `RB-11`).
- New doctor/advisory planes that invent residual or a second verdict. Advisory must
  project existing facts ([ADR 0026](docs/adr/0026-gate-waist-facts-in-verdict-out.md)).
  Skills/doors stay the intelligent edge. Do not add a second analysis engine.
  **Exception:** Phase **LD**
  ([layer description](CHANGELOG.md)) projects the
  existing optional `layers[].description` to place / doctor / coverage / report and
  strips it from `policyHash`. Absence stays silent and must not invent residual.
  **Exception:** Phase **OM**
  ([orphan module advisory](docs/plans/orphan-module-advisory/README.md),
  [ADR 0037](docs/adr/0037-orphan-module-advisory.md)) projects the existing resolved
  import edges to doctor Details / JSON / report as files nothing imports. Closed entry
  sources, sidecar `.ark/entry-points.json` (no config key), honest `partial`. Never in
  the write hook, MCP write tools, ESLint, or `--strict-merge`; never flips `valid`.
  **Exception:** Phase **DU**
  ([cross-wall duplication](docs/plans/cross-wall-duplication/README.md),
  [ADR 0038](docs/adr/0038-cross-wall-duplication-advisory.md)) adds one new evidence
  source — AST-token fingerprints — computed in Tooling at `--doctor --all` / `--report`
  time only, and lists copies whose members sit on two sides of a wall or in two layers.
  Never in facts, `factsHash`, the verdict, the write hook, MCP, ESLint, compact status,
  `--changed`, or `--strict-merge`. Fixed calibrated constants. No config key. No new skill.
- Running user code from ArkGate ([ADR 0016](docs/adr/0016-arkrules-no-executable-core.md):
  no arbitrary user code execution in the gate path). **Exception:** Phase **IP**
  ([invariant mutation probe](docs/plans/invariant-mutation-probe/README.md),
  [ADR 0039](docs/adr/0039-invariant-mutation-probe.md)) runs the project's own covering
  tests in a temporary copy, only when the owner invokes `--probe-invariants`. Selective
  per-invariant evidence — not a mutation score (the "100% mutation" freeze holds). The
  artifact can only subtract promotability. Never in the write hook, MCP, ESLint,
  `action.yml`, or `--strict-merge`. No config key. No new skill.

### Hard lines

- No silent auto-apply of judgment-heavy changes.
- No automatic approval of a weaker contract; any exception is explicit and bound to both policy
  hashes.
- No enforcement claim based only on prompt context, `AGENTS.md`, a rules file, or MCP registration;
  advisory remains labeled advisory unless the host makes that path non-bypassable.
- No LLM-derived pass/fail verdict and no blocking diagnostic without stable evidence plus an
  actionable next step.
- No general codemod engine.
- No product-spec or task-management engine, and no behavioral “done” claim from path traceability.
- No “Enforce” status when active-host enforcement or governed coverage is incomplete.
- No release claim that cannot be reproduced from a clean checkout.
- No numeric trust score. The final gate is binary.

---

## Audit baseline

These are historical starting facts captured before their associated phases. They intentionally
retain the measurements and gaps that motivated the work; they are **not** the current product
status. Use the ordered queue, closure evidence, and [Current queue](#current-queue)
for current truth.

| Area | Baseline | Consequence |
|---|---|---|
| Architecture | Self-hosted strict check passes; 125/125 files governed | Keep the contract and dogfood path |
| Tests | 680 tests passed, but `npm run test:coverage` exited 1 at 84.73% branch coverage vs 85% required | `S02` owns restoring the release gate |
| Mutation testing | Roadmap claimed a mutation ratchet; no mutation runner or configuration exists | Prior Q1 completion claim is withdrawn |
| Write enforcement | Claude/Grok have hard hooks; Cursor/Codex are advisory at write time | Capabilities must be reported per active host |
| Strict onboarding | Codex-only and Cursor-only installs generate CI that fails for a missing PreToolUse hook | `start` can create a broken setup |
| Scanner soundness | Known shadowing false positives and alias/import/require bypasses | Bypass resistance is not yet proven |
| Runtime | Audit failure can retry an already-successful workflow effect | Duplicate external side effects are possible |
| Onboarding | Default setup can generate 71 files/~487 KB; tested brownfield coverage was 0%, 23%, and 33% | Adoption cost is too high and contract fit too low |
| Performance | Cold scan is roughly linear and ~5 s at 50k trivial files; “warm” benchmark also uses `--no-cache` | Incremental latency is unknown |
| Package | ~3.1 MB unpacked; root and runtime bundles overlap; core scanner is not a stable import API | Public surface is inverted |
| External proof | V03 reproduced 12 MIT-licensed public targets with 93% median governed coverage and no open P0/P1 | Retain the scheduled matrix as field evidence |
| Supply chain | Protected main, annotated tags, npm provenance, CodeQL/Semgrep, and no open alerts | Preserve this foundation |
| Change integrity | Final-state checks and single-file prepare-write exist; policy deltas and atomic multi-file preflight are not public adapter surfaces, and no plan-vs-actual convergence exists | `T01`–`T05` move deterministic feedback before the first write without becoming a spec manager |

### Release blocker register

| ID | Severity | Status | Resolution / owner |
|---|---:|---|---|
| `RB-01` | P0 if runtime remains stable | `closed` | S01 separated effect retry from completion persistence/audit |
| `RB-02` | P1 | `closed` | S03 computes enforcement from the active host only |
| `RB-03` | P1 | `closed` | S04 gives every supported host-only install a valid merge/write contract |
| `RB-04` | P1 | `closed` | S05 closed the confirmed semantic false positives and dependency bypasses |
| `RB-05` | P1 | `closed` | S02 restored executable coverage and mutation gates |
| `RB-06` | P1 | `closed` | O03 compact active-host setup passed PR #41 CI and merged as `105cd39` |
| `RB-07` | P0 operational | `closed` | Z01 restricts cleanup to validated ArkGate-owned outputs and invocation-owned tarballs; PR #80 CI + release smoke are green |
| `RB-08` | P1 | `closed` | Z02's distinct exact host and schema 1.2 fail-closed verdict passed all 36 packed cells in PR #81 CI; published 3.7.0 predates the correction |
| `RB-09` | P1 | `closed` | Z03 selected versioned resolved-candidate facts; Z04 restored one graph/verdict across the parity-capable API, preflight, CLI, MCP, complete-patch write gate, eligible ESLint, and final CI |
| `RB-10` | P1 journey | `closed` | Z05–Z06 proved the installed starter, managed upgrade, observed enforcement, and packed journey across the clean-room matrices |
| `RB-11` | P1 claim | `open` | Residual only: retained-adoption and independent-close under `Z09`. Z07 (10× feedback), Z08 (causal evidence), and Z10 (design-delta + runtime hardness) already closed with recorded evidence in 3.8.0; do not re-open those claim gates as if unearned |
| `RB-12` | P1 enforcement | `closed` | Z10's semantic base-relative ratchet and runtime-observed hardness passed exact-head PR #89 CI run `29796255993` and Security run `29796256067` on `357e282` |

`RB-01`–`RB-06` are closed by the corresponding completed items and their recorded evidence.
V05 passed its then-current binary exit gate in PR #49. The separately authorized stable `3.0.0`
release completed on 2026-07-13; closing `RB-06` had removed the onboarding release blocker.
The post-3.7.0 audit below supersedes that evidence as proof of *current* release readiness for
the pre-3.8.0 distribution. Published **3.8.0** carries Z01–Z08 and Z10; `RB-11` remains open
only for longitudinal retention and independently signed close (`Z09`). Broad product claims that
require those two outcomes stay blocked; ordinary corrective patches do not.

### Post-3.7.0 audit reset (2026-07-17)

A first-principles audit of the installed artifact and full field path confirmed four classes of
false assurance. The shipped history remains `done`; its closure evidence is historical and cannot
stand in for the new corrective proof.

- A real `arkgate@3.7.0` tarball installed beside TypeScript 7 can deduplicate away the promised
  JS-API fallback. Full check fails unavailable, while `--plan --json` can report `goal.met: true`
  over an unanalyzed violating fixture.
- The compiler-free atomic preflight does not resolve `tsconfig` aliases/workspace packages that
  final TypeScript-backed CI resolves. The public API also delegates governed-scope invariants to
  its Tooling adapter, and AICodeGate may apply a hidden same-layer path heuristic after the
  contract allows an edge.
- Release cleanup accepts broad caller-selected output and package isolation removes unrelated
  tarballs; copied gallery starters and managed upgrades do not all satisfy their documented
  clean-room journey.
- The live-agent workflow currently selects a skipped case; adoption `firstGreen` stops before the
  strict check, excludes non-green cells from its median, and records false blocks/bypasses as
  constants. The prior independent-review gate verifies a declaration, not reviewer independence.

These are exactly the roadmap's stop conditions: a confirmed destructive path, adapter verdict
divergence, and package/release proof that a clean consumer cannot reproduce. Phase Z runs before
new feature work. Narrative scope and kill switches:
[enforcement-truth-at-speed](docs/plans/enforcement-truth-at-speed/README.md).

---

## Operating rules

### Status values

`todo` · `doing` · `blocked` · `done` · `parked`

Only one item may be `doing`. A task may be marked `done` only when its item-specific acceptance
criteria and the common merge gate are green on the same commit.

### Per-item workflow

1. Change the item from `todo` to `doing` in this file.
2. Create or expose a failing test/evidence case before changing behavior.
3. Implement the smallest change that closes the item.
4. Run the item-specific verification, then the common merge gate.
5. Update user-facing docs and `CHANGELOG.md` when behavior or a stable surface changes.
6. Record measured before/after evidence in the PR and, where named, under `eval/`.
7. Change the item to `done` only after CI passes on the pushed commit.

### Common merge gate

Run for every implementation item unless the item is documentation/decision-only:

```bash
npm run typecheck
npm run test:confidence
npm run check:js
npm run check:layer-match
npm run check:cli-pure
npm run check:module-budgets
npm run check:package-files
npm run check:architecture
npm run build
```

For package-surface changes, also run:

```bash
npm pack --dry-run
npm run test:ts-compat
```

### Stop conditions

Stop the queue and add a new stabilization item before continuing when any of these occurs:

- A new P0/P1 correctness or security issue is confirmed.
- A proposed fix lowers coverage, strictness, or governed scope to become green.
- Two adapters produce different verdicts for the same contract and source.
- Onboarding writes product source or rewrites an unrelated user file without explicit consent.
- A package/release check cannot be reproduced from a clean checkout.

While any `RB-*` blocker is open, do not publish a normal feature release or repeat a claim owned by
that blocker. A stable corrective release may close a strict subset of blockers when it reduces
risk, names every remaining limitation, and passes the item-specific packed-candidate gate. Use a
patch when no stable public API is added; an explicitly approved backward-compatible corrective
minor is allowed only when the blocker cannot close without a new stable export/API, and it may add
no unrelated surface. Additive evidence/schema fields that make a false-green state explicit must
follow `docs/package-surface.md` and their schema/type/adapter compatibility gate. Otherwise use a
non-`latest` canary. The active phase must name its corrective-release lanes explicitly so a
correctness fix is not serialized behind unrelated performance or longitudinal evidence.

---

## Current queue

### Patch 4.10.4 — compiled hook and Bun toolchain

After **4.10.3**. The published library stays on Node.js; Bun is optional and for development.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 346 | `BH01` | `todo` | M | RL9103 | Optional Bun-compiled write hook in a package per platform. Node.js is the fallback, and CI proves the same verdict from both |
| 347 | `BT01` | `todo` | M | RL9103 | Evaluate Bun 1.5 as the toolchain of this repository (check, test, lint, install, build). Keep a tool when Bun does not give the same result |
| 348 | `RS01` | `todo` | M | RL9103 | Resolution gaps that 4.10.2 also has: an ESM-only package under `nodenext`, a package that imports itself without a link in `node_modules`, `export { Class }` after its declaration, a tsconfig that a branch renames, a deny text that agrees with its repair data, `--changed` in an offline partial clone when a branch renames and edits a file, a JavaScript file that imports a type of a `.ts` source, `--changed` when a workspace package moves to another layer, and `--with-mcp` in a package below the install |
| 349 | `CS39` | `todo` | S | RL9103 | Close code scanning alert 39 (`js/shell-command-injection-from-environment`, medium) in `tests/unit/mcp/hookStart.test.ts`: the test starts the installed hook command without a shell string that contains a path of the machine. Test code only, not in the package |
| 350 | `LH01` | `todo` | M | RL9103 | Project hook launchers: `ark start` and `ark upgrade` recognize each order of the arguments, use the launcher for the new hooks and add no second session hook. `--doctor` counts such a hook as a write gate and says when a launcher that exits 1 does not stop the write |
| 351 | `HS10` | `todo` | M | RL9103 | The Codex `apply_patch` hook on a large repository: seconds become less than one second. The resident client waits for its warm answer while the server judges a patch |
| 352 | `TE01` | `todo` | M | RL9103 | Turn-end and shell checks: a violation that comes back after a fix, a second repository in one workspace, a submodule, a `cd` that returns, a quote inside a heredoc, and one doctor line for each host |
| 353 | `RV01` | `todo` | S | RL9103 | ArkRun event fields with the name of an `Object.prototype` member, and ArkOrder payloads with `BigInt`, `Map` or `Set` |
| 354 | `DX09` | `todo` | S | RL9103 | Docs and examples: dependency ranges of the starters, the MCP text of two guides, the workflow rewrite in the 4.10.3 notes, the upgrade notes of 4.10.3, and memory numbers for the hook, the MCP server and the extras |

### Patch 4.10.3 — optional MCP, turn-end check, speed (#398, #399, #450, #451)

No `schemaVersion` bump. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 344 | `LM01` | `done` | L | — | Opt-in MCP, native session context, turn-end and shell checks, `ark upgrade` in one command, less CPU and memory, review rounds with a test for each fix |
| 345 | `RL9103` | `done` | S | LM01 | Prepare and publish **4.10.3**. Does not close `Z09` / `K01` |

### Patch 4.10.2 — self-hosted CI field notes (#447)

Thin patch after **4.10.1**: default facts cache, generated-workflow draft skip + PR base
fail-closed, `--json-out`, `--tree-cache`, Action shell portability, and
`docs/self-hosted-runners.md`. No `schemaVersion` bump. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 342 | `SF01` | `done` | M | — | Apply #447 field notes: default `ARK_CACHE_DIR`, draft-skip-in-script, PR base fetch fail-closed, `--json-out`, `--tree-cache`, Action portability, self-hosted docs |
| 343 | `RL9102` | `done` | S | SF01 | Prepare **4.10.2** (Status prepared). Tag `v4.10.2` and GitHub Release after merge; publish-npm. Does not close `Z09` / `K01` |

### Patch 4.10.1 — design-delta batch base blobs (#443)

Thin patch after **4.10.0**: `evaluateGitDesignDelta` reads layer-governed base files with one
`git cat-file --batch` instead of one `git show` per file. No `schemaVersion` bump. Does not
close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 340 | `DD01` | `done` | S | — | One `git cat-file --batch` for design-delta base blobs; missing path fail-closed; multi-byte / no-trailing-NL parity with `git show`; regenerate `design-delta.mjs` (#443) |
| 341 | `RL9101` | `done` | S | DD01 | Prepare **4.10.1**. Tag `v4.10.1` and GitHub Release after merge; publish-npm. Does not close `Z09` / `K01` |

### Phase LD — Layer description projection (shipped in 4.8.7)

Plan body retired; release record: [CHANGELOG.md](CHANGELOG.md). Plan index: [docs/plans/](docs/plans/README.md).
Target additive **`arkgate@4.8.7`** over published **4.8.6**.
**No schema bump** — `layers[].description` already exists. Does **not** close `Z09` /
`K01`. No new skill names. Absence never invents residual. Engineering doing: none — Phase LD done; 4.8.7 published.

The caption is already on the contract. Place / prepare-write / MCP JSON, doctor, coverage, HTML Purpose column, `/ark-adopt` (write), and `/ark-place` (read) include it when present.
`policyHash` omits `layers[].description` (caption-only is neutral). Grain is the layer, not each file.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 232 | `LD01` | `done` | M | — | ADR 0035: reuse `layers[].description`; strip from policyHash; project; absence silent |
| 233 | `LD02` | `done` | M | LD01 | `policyHash` omits layer descriptions; caption-only delta is neutral |
| 234 | `LD03` | `done` | M | LD01 | `ark_place` / prepare-write / MCP placement JSON include `description` when present |
| 235 | `LD04` | `done` | M | LD01 | Doctor JSON + human, coverage JSON, HTML report parity; no residual from absence |
| 236 | `LD05` | `done` | M | LD03 | Deepen adopt (write) + place (read); `generate:agent-skills`. No `/ark-describe` |
| 237 | `LD06` | `done` | S | LD02+LD04+LD05 | configuration.md + package-surface; app-context caption example; **4.8.7** published |

### Phase LV — ArkOrder valved loop (shipped in 4.8.6)

Plan body retired; release record: [CHANGELOG.md](CHANGELOG.md). Plan index: [docs/plans/](docs/plans/README.md).
Target additive **`arkgate@4.8.6`** when public verbs ship (`apply` / `refreshSigma` /
ingest residual). Does **not** close `Z09` / `K01`. Does **not** copy Orderfield.
No new skill names. No `ark.config` schema bump unless a later item proves a config key.
Engineering doing: none — 4.8.8 publication complete. `RL88`, `ST02`, `ST01`, and `AO09` done; Phase LV done.

ArkOrder 4.8.5 classified; LV02 valves the second freeze; LV03 splits xiHash from σ;
LV04 binds ingest residual to xiHash. Payload capacity is still LV05; absorb does not travel.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 223 | `LV01` | `done` | M | XP08 | ADR 0034: valved circular causality (D1–D9). Plan lock only — no plane code |
| 224 | `LV02` | `done` | L | LV01 | `apply(ProposeResult)`; unvalved second freeze fails `ARKORDER_UNVALVED_RELEASE` |
| 225 | `LV03` | `done` | L | LV01 | `xiHash` vs σ; `refreshSigma`; stale σ → residual `hold` (not a new Release) |
| 226 | `LV04` | `done` | L | LV02+LV03 | Ingest residual bound to `xiHash`; closed `absorb \| escalate_up \| hold` + `reasonCode` |
| 227 | `LV05` | `done` | M | LV04 | Capacity pack as data (`kind` / `sigmaKey` / `payloadKey` / `op`); no user predicates |
| 228 | `LV06` | `done` | L | LV04 | Decision tape on ArkRun information package; shadow/replay/compare the tape |
| 229 | `LV07` | `done` | M | LV06 | Thin bridge: absorb → `send`; escalate_up human → `raises`. Gallery wiring. No new skill |
| 230 | `LV08` | `done` | M | LV02+LV03 | `ReleaseStore` port, in-memory default; optional catalog digest. Not K01 |
| 231 | `LV09` | `done` | M | LV05+LV07+LV08 | Docs + skills deepen + billing uses the loop; **4.8.6** published. No `/ark-order` |

### Patch 4.8.8 — ArkOrder recomputable-status honesty

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 238 | `AO09` | `done` | S | LV09 | Deepen existing skills and ArkOrder docs with the elimination test; billing names `paid` as derived, not a slow key. No sensor, schema, config key, runtime tooth, or new skill. Does not close `Z09` / `K01` |

### Patch 4.8.8 — beginner-clear STAR openings

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 239 | `ST01` | `done` | S | AO09 | Explain ArkGate, ArkRules, ArkRun, and ArkOrder in the same four plain-English STAR lines across all eight canonical public openings. Documentation and static parity only; no code, config, schema, runtime, or publish change |

### Patch 4.8.8 — unlabeled public story

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 240 | `ST02` | `done` | S | ST01 | Keep STAR as invisible writing structure: the same four natural English paragraphs across all eight public openings, with no formula heading or visible labels. Docs and static parity only |

### Release 4.8.8 — complete publish

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 241 | `RL88` | `done` | M | ST02 | Reconciled 4.8.7 with the dashboard train and honesty copy; verified, signed, published npm + MCP Registry, updated the website, and verified every public pointer. Does not close `Z09` / `K01` |

### Patch 4.8.9 — doctor default agent home

`--doctor` on a consumer tree throws `TypeError: The "paths[0]" argument must be of type string. Received undefined` when `CLAUDE_HOME` / `GROK_HOME` / `ANTIGRAVITY_HOME` are unset. `skillsDirFor` calls `resolveHomeDir` without `homeDir` since the 4.8.5 Antigravity refactor. The mother tree never hits the path (`templates/skills` short-circuit); existing tests always inject the env vars.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 242 | `AH01` | `done` | S | RL88 | `skillsDirFor` defaults `os.homedir()`; test without env homes; consumer `--doctor` no longer throws. Lands in **4.8.9**. Does not close `Z09` / `K01` |

### Patch 4.8.9 — Field diagnostic adjustments

Five field diagnostics. No `schemaVersion` bump, no new skill names, no package version bump.
Does not close `Z09` / `K01`. One `doing` at a time.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 243 | `CS01` | `done` | S | AH01 | `contract-dead-rule` must not fire on a live `peerIsolation` self-wall (`allowed: false`); self-allow stays dead; fix text never tells an agent to delete a live wall |
| 244 | `CI01` | `done` | S | AH01 | `--strict-merge` / `--require-gates` still fails skippable CI, but as `ci-not-fail-closed` (not `missing-gates`); doctor names the workflow file |
| 245 | `UP01` | `done` | S | AH01 | Blocked `--apply --json` includes `reasonCode` + digest-bound `nextCommand` with `--accept-conflicts`; public asset JSON exposes content identity vs raw `afterHash`; keep atomic apply |
| 246 | `PX01` | `done` | S | AH01 | Docs: a slice wall on a cross-layer edge is a `peerIsolation` rule on that `from`/`to` pair (`allowed: false`); unslice Domain fail-closed unless `sharedRoots`. No new engine mode, key, or skill. Does not close `Z09` / `K01` |
| 247 | `INT01` | `done` | S | PX01 | Intent-reference checks share the import `peerIsolation` classifier (`fromPath` + `sharedRoots`); shared-root files do not inherit the slice-wall message; cross-slice file imports still deny |

### Patch 4.8.9 — Field ArkOrder findings

Seven field findings plus ingest-payload honesty. No `schemaVersion` bump, no
new skill names. Does not close `Z09` / `K01`. Gallery stays out of the npm
tarball.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 249 | `AO10` | `done` | S | INT01 | Optional `arkOrder.appliesTo` globs (same engine as layers); `managedLayers` still required; empty/absent = current all-files-in-layer; Persistence write outside the globs stays silent |
| 250 | `AO11` | `done` | S | INT01 | `xiKeys` is a watchlist; `maxXiKeys` caps one `release()` only. Eight named keys with `maxXiKeys` 7 is valid config |
| 251 | `AO12` | `done` | S | INT01 | `OrderPlane.restore(release)` installs a previously frozen Release; hash remains identity; does not invent durability / does not close `K01` |
| 252 | `AO13` | `done` | S | INT01 | Default Kernel clock is `Date.now()`; Domain stays clock-free; callers may still inject |
| 253 | `AO14` | `done` | S | INT01 | Public `arkgate/order` exports `hashOf` (alias of `hashReleasePayload`) so a stored `Release.hash` can be verified without `release()` |
| 254 | `AO15` | `done` | S | INT01 | Public `dist/order` `.d.ts` must not say declarations-only / no runtime |
| 255 | `AO16` | `done` | S | INT01 | Packaged docs point the billing gallery at the GitHub tree URL; do not add `examples/` to `package.json` `files` |

### Release 4.8.9 — complete publish

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 248 | `RL89` | `done` | M | AO16 | Prepare, tag, and publish **4.8.9** (AH01+CS01+CI01+UP01+PX01+INT01+AO10–AO16). Does not close `Z09` / `K01` |

### Patch 4.8.10 — Field first-aggregate sensors

Field first-aggregate A1–A11 (MAP-001 APPLY/PARTIAL). **Write. Check. Ship.**
No `schemaVersion` bump, no new skill names.
Does not close `Z09` / `K01`. One `doing` at a time. Branch
`release/4.8.10`. `AO10`/`AO11` stay `done` — do not re-open.

Park (vision): `arkrules.hintBudget` key; `allowEmptyScope`; `kernel.dtypePrefixes`;
a second analysis engine.

Engineering: `RL810` **done**. `HINT01` `HINT02` `YAML01` `SH01` `DS01` `WA01` `SC01`
`BK01` `IR01` `MSG01` `IN01` published in **4.8.10**.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 256 | `HINT01` | `done` | M | RL89 | A1: when governed files exceed the structural-hint budget, warn with exact hinted/governed counts; under `--strict-config` fail. Per-sensor N/M in the check summary. Reuse 400 / `coverage.maxFiles` as the visible budget. No `arkrules.hintBudget` key |
| 257 | `HINT02` | `done` | S | HINT01 | A9: schema description + `--doctor` name that `coverage.maxFiles` (and the 400 default) also bound structural-hint preload. Pair with HINT01 fail-closed so docs are not the only tooth |
| 258 | `YAML01` | `done` | S | HINT02 | A2: `--update-baseline` GitHub rewrite touches only the `ark-check` / `arkgate-check` invocation line, never `concurrency.group` or job ids. Announce writes outside the three law files |
| 259 | `SH01` | `done` | M | YAML01 | A3 PARTIAL: class bodies are already brace-balanced (ALREADY). Remaining: method params brace/paren-balanced so a later broken method is visible; report residual truncation. Do not re-write class-body matching |
| 260 | `DS01` | `done` | M | SH01 | A4: one shared invariant-word list; distinguish `=` from `===`/`!==`/`<=`/`>=`; treat `pendingEvents = []` as idiomatic; `.push(` on an events array counts as publish; sensor message names the expected word; public-field regex not object literals |
| 261 | `WA01` | `done` | M | DS01 | A5: `writes-via-aggregate` resolves tsconfig path aliases and classifies destination layer; `db.update(`/`tx.insert(` are writes; `repo.update(` is not |
| 262 | `SC01` | `done` | S | WA01 | A6: `ARKRULE_SCOPE_EMPTY` is not freezable (even with `--force`). Document law-then-product PR sequence. No `allowEmptyScope` key |
| 263 | `BK01` | `done` | M | SC01 | A7: STRUCTURE baseline keys include sensor id (+ symbol). V1 empty-target keys: document compat; new freezes use the sensor field. A freeze for one sensor must not silence another |
| 264 | `IR01` | `done` | M | BK01 | A8: intent-prefix checks apply only at declared intent-reference sites (events, sagas / publish metadata), not every string literal. No `kernel.dtypePrefixes`. DType names like `Management.EvmInspection.Data` must not trip `LAYER_INTENT_REFERENCE_VIOLATION` |
| 265 | `MSG01` | `done` | S | IR01 | A10: baseline regenerate note lists the full command (`--update-baseline --force --contract-session --author`). Doctor concentration looks at `sensor` (orchestration-only is code debt). `--sensors` short-help says it does not run analysis. Do not treat AO11 9-vs-7 as a bug |
| 266 | `IN01` | `done` | M | HINT02+IR01 | A11: honor `--changed` for file-local structural sensors + hint load; graph / import-edge / cycle sensors still see the whole governed set. Optional hint cache by content hash. Document the bound; do not claim 170s becomes seconds. No second analysis engine |

### Release 4.8.10 — complete publish

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 267 | `RL810` | `done` | M | IN01 | Prepare, tag, and publish **4.8.10** (HINT01–IN01 + report CLI). Does not close `Z09` / `K01` |

### Patch 4.8.11 — nested `--config` + Shape dogfood

Consumer CLI: nested `--config` with `--root` stays inside that tree. Library
Shape: `adapterContract` + `agentProjection` god-module splits. CI:
`doctorResidentWarm` ceiling 680ms. Dev-tree pins: `browserslist` 4.28.8,
`fast-uri` 3.1.7. No `schemaVersion` bump. No new skill names. Does not close
`Z09` / `K01`. Branch `release/4.8.11` merged.

Engineering: `RL811` **done**.

### Release 4.8.11 — complete publish

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 268 | `RL811` | `done` | M | RL810 | Prepare, tag, and publish **4.8.11** (nested `--config`, Shape splits, doctorResidentWarm ceiling, lock pins). Does not close `Z09` / `K01` |

### Patch — ArkOrder killer-optional first contact

Doctor / start / check label already exist for ArkRun. ArkOrder sensors and
the billing skip corpus already deny a Prisma PATCH of `plan`. This cut
projects that extra through the same first-contact envelope. No new skill.
No `schemaVersion` bump. Does not close `Z09` / `K01`. Mother `ark.config.json`
stays extras-off. Merged as #206; publish cut is **4.8.12**.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 269 | `AO17` | `done` | S | RL811 | Doctor/status/HTML `arkOrder` (`notAScore`); `[ArkOrder]` on check denies; start extras-off line; merge-planes honesty names ArkOrder; billing gallery one-breath + skip-corpus proof |

### Release 4.8.12 — prepare publish

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 270 | `RL812` | `done` | S | AO17 | Prepare **4.8.12** (ArkOrder first-contact honesty from #206). Tag `v4.8.12` cut at `28ac035`. `publish-npm` failed branch coverage (80.97% < 81%). Do not rewrite the tag. Do not publish 4.8.12 to npm — ship is **4.8.13**. Does not close `Z09` / `K01` |

### Release 4.8.13 — publish-coverage patch

Tag `v4.8.12` stands. Thin patch so `test:confidence` / `release:npm` clears the
branch floor. No `docs/releases/4.8.13.md`. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 271 | `RL813` | `done` | S | RL812 | Prepare **4.8.13** (remaining ArkOrder doctor/deny branches so the 81% floor holds). Tag `v4.8.13` and GitHub Release exist. Published on npm `latest`. Skip 4.8.12 on npm. Does not close `Z09` / `K01` |

### Release 4.8.14 — catch npm to main

`v4.8.13` was on npm `latest` at that point. This thin patch ships first-class `/ark-order`
and the other `main` ships after that tag. No `docs/releases/4.8.14.md`.
Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 273 | `RL814` | `done` | S | RL813 | Prepare **4.8.14** (first-class `/ark-order` #217 and post-`v4.8.13` ships). Tag `v4.8.14` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.8.15 — pre-adoption ship bar

Thin patch: opt-in `--local` / `ARK_CHECK_LOCAL` (#251) and dogfood honesty
(#252 / #243 / #246 / #247). CI `--strict-merge` stays hard. No
`docs/releases/4.8.15.md`. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 286 | `RL815` | `done` | S | LC01 | Prepare **4.8.15** (`--local` #251 + dogfood honesty #252). Tag `v4.8.15` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.8.16 — daily accumulate

Thin patch: five ships after 4.8.15 published — IT01 tests path (#255),
doctor green cites (#256), coverageRoots when enforced (#257),
`start --apply` install honesty (#259), prototype shortcuts (#260).
No `docs/releases/4.8.16.md`. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 290 | `RL816` | `done` | S | CR01 | Prepare **4.8.16** (daily accumulate #255–#257, #259, #260). Tag `v4.8.16` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.8.17 — daily accumulate

Thin patch: two ships after 4.8.16 published — ADR path on policy
weaken / new layer edge (#264) and `policy-delta-ack-match` confidence
retarget (#265). No `docs/releases/4.8.17.md`. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 291 | `RL817` | `done` | S | AP02 | Prepare **4.8.17** (daily accumulate #264, #265). Tag `v4.8.17` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.8.18 — daily accumulate

Thin patch: six ships after 4.8.17 published — monorepo DomainModel
globs (#269), packed README latest-truth (#270 / #272), deep pstack
audit (#273), doctor #1 dual-match honesty (#275), compact-start size
refuse (#274), and stale-skill Guiar (#278). No `docs/releases/4.8.18.md`.
Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 292 | `RL818` | `done` | S | RL817 | Prepare **4.8.18** (daily accumulate #269, #270/#272, #273, #275, #274, #278). Tag `v4.8.18` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.8.19 — daily accumulate

Thin patch: five ships after 4.8.18 published — pre-hook write gate
first (#280), honest workspace evidence + playground exclude (#286),
skill stamp refresh (#285), honest start docs and install-fail next
step (#287), and honest recommend label when uiHeavy (#289). No
`docs/releases/4.8.19.md`. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 294 | `RL819` | `done` | S | RL818 | Prepare **4.8.19** (daily accumulate #280, #286, #285, #287, #289). Tag `v4.8.19` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.8.20 — daily accumulate

Thin patch: ships after 4.8.19 published — `coverage.symbol` is a non-test
declaration (#301 / #291), reshape pilot stays in the source layer and
slice (#299 / #295), physical-cohesion residual clears finished and
elegant (#302 / #296), anchored starred `sliceFolders` (#300 / #294),
shared root cannot import a slice when opted in (#303 / #297), pnpm Age
install-fail recovery (#293 / #292), vitest 4.1.11 (#298), Dependabot
vitest 5 ignore (#304), and docs (#244, #234). No
`docs/releases/4.8.20.md`. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 295 | `RL820` | `done` | S | RL819 | Prepare **4.8.20** (daily accumulate #301/#291, #299/#295, #302/#296, #300/#294, #303/#297, #293/#292, #298, #304, #244, #234). Tag `v4.8.20` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.8.21 — daily accumulate

Thin patch: ships after 4.8.20 published — a bare invariant-id mention is
not coverage and `coverage.symbol` accepts `type` / `interface` / `enum`
(#319 / #310, #307), explained `upgrade --apply` outcome with exit 3 for
applied but red (#320 / #311, #312), optional `sliceIdentity: "stars"`
(#318 / #308), grouped `SHARED_IMPORTS_SLICE` output (#316 / #313), pilot
loop sees reshape pilots (#317 / #309), README first contact (#306), and
docs fixes (#315). No `docs/releases/4.8.21.md`. Does not close `Z09` /
`K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 296 | `RL821` | `done` | S | RL820 | Prepare **4.8.21** (daily accumulate #319/#310/#307, #320/#311/#312, #318/#308, #316/#313, #317/#309, #306, #315). Tag `v4.8.21` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.8.22 — daily accumulate

Thin patch: ships after 4.8.21 published — `coverage.symbol` recognizes
`export const X: Type =` and reports `no declaration matched` for a
cross-file comment (#324 / #322), test titles with the other quote char
count as coverage (#324 / #323), and the packed journey matrix runs in CI
(#324). Known limitation: `export { X }` lists are still not recognized. No
`docs/releases/4.8.22.md`. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 297 | `RL822` | `done` | S | RL821 | Prepare **4.8.22** (daily accumulate #324/#322/#323). Tag `v4.8.22` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.8.23 — hierarchical slices (issue #326)

Patch: the issue #326 series (approach B, nested wall) after 4.8.22
published — `childSlices` inner wall with `CROSS_PARENT_SLICE` /
`CROSS_SIBLING_SLICE` (#328), `sharedImportsSlice: "deny-cross-parent"`
(#329), per-subtree `siblings.enforce` (#330), whole-segment `*` in
`childSlices.allowedCrossSlice` (#331), `sliceAliases` (#332), doctor
flat-parent move card and walls' slice identity in the reshape destination
check (#333), atlasgrid journey fixture (#327, tests only). New config
fields need arkgate 4.8.23 or newer. No `docs/releases/4.8.23.md`. Does not
close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 298 | `RL823` | `done` | S | RL822 | Prepare **4.8.23** (#326 series #327/#328/#329/#330/#331/#332/#333). Tag `v4.8.23` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.8.24 — slices follow-ups, product audit, memory

Patch after 4.8.23 published — the four field issues on the 4.8.23 slice
wall (#335 `stopAt` composition roots, #336 day-1 advisory siblings, #337
`childSlices.message`, #338 version warning only with pin evidence), every
defect a full audit of the gate and its add-ons confirmed (write hook fails
closed, `--changed` false greens, MCP output schemas, ESLint severity,
ArkRules/ArkOrder on the write path, ArkRun buffer, ArkOrder valve,
CommonJS types, MCP Registry descriptor), and lower memory per validation
(#339). 4.8.23 configs keep loading. No `docs/releases/4.8.24.md`. Does not
close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 299 | `RL824` | `done` | S | RL823 | Prepare **4.8.24** (#339: #335/#336/#337/#338 + audit + memory). Tag `v4.8.24` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.8.25 — weekly accumulate

Patch after 4.8.24 published — per-slice ArkRules files and pinned slice
aliases (#342 / #341), tagged-template SQL writes (#344 / #343), knip and
jscpd dogfood plus needs-gated CI (#345), files nothing imports (#347),
copies across a wall (#348), `--probe-invariants` (#349), brace-expansion
5.0.12 (#350), and Next.js 16.3.6 eval fixtures (#346). No
`docs/releases/4.8.25.md`. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 320 | `RL825` | `done` | S | RL824 | Prepare **4.8.25** (weekly accumulate #342, #344, #345, #346, #347, #348, #349, #350). Tag `v4.8.25` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.8.26 — root and strict config

Patch after 4.8.25 published — `--root` stays the analyzed tree and `--config`
is only a file (#353, #352). `--strict` refuses a config outside the Git
repository before base-ref discovery (#354). No `docs/releases/4.8.26.md`.
Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 321 | `RL826` | `done` | S | RL825 | Prepare **4.8.26** (#353, #354). Tag `v4.8.26` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.8.27 — first-principles enforcement, entrypoints, and remediation blueprints

Patch after 4.8.26 published — `layers[].entrypoints` public surface contract,
`entrypoints` / `targetEntrypoints` on `ark_place` / `ark_prepare_write`,
`ark init --baseline`, deterministic TypeScript `blueprint` (`judgmentBrief.blueprint`),
AST comment/string masking + structural `if (...) throw` guards in `arkRuleSensors`,
immediate 2-hop cycle detection in single-file write gates, warm resident
`ApplyPatch` / `apply_patch` evaluation + incremental `ResolverIngestCache`, and
`treeshake: true` bundle optimization. No `docs/releases/4.8.27.md`.
Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 322 | `RL827` | `done` | S | RL826 | Prepare **4.8.27** (P0–P5 first-principles improvements). Tag `v4.8.27` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.8.28 — weekly ship

Patch after 4.8.27 published — on a Next app with no `src/`, `start` includes root `components/` and `lib/` (#363, #361). With no config, every command names `arkgate start`, and `check` / `--strict-merge` exit 1 with `NO_ARK_CONFIG` (#364, #358). Docs-only field row (#362). No `docs/releases/4.8.28.md`. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 323 | `RL828` | `done` | S | RL827 | Prepare **4.8.28** (#363, #364, #362). Tag `v4.8.28` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.8.29 — weekly ship

Patch after 4.8.28 published — shared workspace packages are classified per layer (#369, #366). `start --apply` keeps a sorted `devDependencies` pin, and a partial analysis names its cause (#370, #367). `hookResidentWarm` CI ceiling is 99 ms. Analysis-completeness mutation coverage (#371). No `docs/releases/4.8.29.md`. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 324 | `RL829` | `done` | S | RL828 | Prepare **4.8.29** (#369, #370, #371). Tag `v4.8.29` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.8.30 — weekly ship

Patch after 4.8.29 published — monorepo `start` no longer writes overlapping layer globs; `apps/` shell dirs stay Presentation roots (#375). A settings-only `pnpm-workspace.yaml` is no longer classified multi-app; root `*.config.*` stays out of Domain; package size ceilings are the measured pack plus 1 KB (#378, #376). No `docs/releases/4.8.30.md`. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 325 | `RL830` | `done` | S | RL829 | Prepare **4.8.30** (#375, #378). Tag `v4.8.30` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.8.31 — weekly ship

Patch after 4.8.30 published — `utils/` and `lib/` under a Next app with `pages/api` stay Application, so doctor does not show red violations (#382, #380). A stock pnpm workspace is green after `start`: Application may import Persistence, app-local `auth/` is Application, a check before install calls its violation count partial, and `start` names `pnpm install` (#385, #383). Dogfood stats rows (#381, #384). No `docs/releases/4.8.31.md`. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 326 | `RL831` | `done` | S | RL830 | Prepare **4.8.31** (#382, #385). Tag `v4.8.31` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.8.32 — weekly ship

Patch after 4.8.31 published — library `start` no longer leaves a catch-all `src/**` on Application overlapping Domain, and the short doctor does not call a single populated layer full governance (#393, #391). Doctor and adoption share one skill-catalog status so a compact start is not both current and missing (#394, #390). Dogfood stats rows (#389, #392, #408). `source-map-js` 1.2.2 (#357). No `docs/releases/4.8.32.md`. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 327 | `RL832` | `done` | S | RL831 | Prepare **4.8.32** (#393, #394). Tag `v4.8.32` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.8.33 — weekly ship

Patch after 4.8.32 published — one classifier, `LayerClassification.resolve` (#414, closes #407 and #410). A declared workspace outside `include` with no `workspaceExclusions` reason fails `CONFIG_WORKSPACE_OUT_OF_INCLUDE`. Verification skill, feature map, and PR evidence (#413). Dogfood stats rows (#412, #416). No `docs/releases/4.8.33.md`. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 328 | `RL833` | `done` | S | RL832 | Prepare **4.8.33** (#414, #413). Tag `v4.8.33` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.9.0 — 4-phase hardening, AST precision, ArkRun evolution, and build deduplication

Minor release after 4.8.33 — closes all 13 verified P0 bugs across ArkRun/ArkOrder/ArkGate, migrates ArkOrder and ArkRules extractors to TypeScript AST, speeds up resident hook identity in `node_modules`, ships unified 0-1 BFS `requestGraph`, bidirectional `broker.onInbound`, `ComponentRegistry` DI/overrides/`dispose()`, real-time push SSE + read-only `/console`, `wireOrderPlane`, and deduplicates `dist/` + CLI mirrors + skill templates (-1.52 MB unpacked). No `docs/releases/4.9.0.md`. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 329 | `RL900` | `done` | M | RL833 | Prepare **4.9.0**. Tag `v4.9.0` and GitHub Release exist. Published on npm `latest`. Does not close `Z09` / `K01` |

### Release 4.9.1 — CLI runtime minimization and repo-shape walk speedup

Patch release after 4.9.0 — removes 10 unused imports and dead code across `bin/`, collapses duplicated runtime/preset helpers and data-drives `check-args` (-593 net LOC), and cuts `collectRepoShapeSignals` tree walks from 10 to 2. No `docs/releases/4.9.1.md`. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 330 | `RL901` | `done` | S | RL900 | Prepare **4.9.1**. Tag `v4.9.1` and GitHub Release exist. Published on npm `latest`. `main` CI Z07 was red at release; `RL902` owns the fix. Does not close `Z09` / `K01` |

### Patch 4.9.2 — AR06 entrypoint regression and audit findings

Patch release after 4.9.1 — `domain-event-on-mutation` evaluates public/protected entrypoints through private `this.<helper>()` calls: a private mutator is covered by its public caller, a public method that records through a private helper is no longer a false positive, and a public method that mutates only through an unguarded private helper is now flagged. Also carries the audit findings for ArkOrder release counts, decisionTape cap, eventBus graph subscribers, and ESLint AST parity. Green `main` and a publish guard are required before release. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 331 | `RL902` | `done` | M | RL901 | Prepare **4.9.2**. Tag `v4.9.2` and GitHub Release exist. Published on npm `latest`; publish-npm preflight requires green CI for the tag SHA. Does not close `Z09` / `K01` |

### Patch 4.9.3 — AR06 AST guard receivers and plain events arrays

Patch release after 4.9.2 — repairs the 4.9.0 AST regression in `domain-event-on-mutation`: guard vocabulary at the head of a receiver chain (`ensureInvariants.rockIsOpen()`, `assertInvariants.rules.fact()`) and plain `this.events.push()` / `this._events.push()` count as evidence again, in AST, lexical, reset, and ESLint paths. No new guard words; unguarded mutations still fail. Consumer strict check drops from 168 to 5 real findings with the same 320 layer advisories. No `schemaVersion` bump. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 332 | `RL903` | `done` | S | RL902 | Prepare **4.9.3**. Tag `v4.9.3` and GitHub Release exist; publish-npm preflight requires green CI. Does not close `Z09` / `K01` |

### Patch 4.9.4 — issue audit batch: write-gate integrity and day-one honesty

Fixes the P1/P2 findings from the 2026-11-27 open-issue audit (#396, #397, #395, #387 escalated; #415/#411/#406/#404/#403/#401 kept, #402 remainder folded into #401). Grok write gate fails closed and a host-truncated `toolInput` denies; the hook root walks the written file's tree before the env root; a stale global arkgate denies fail-closed with the honest cause; start names the real first-check count instead of claiming clean; bun repos get an honest install refusal and a bun CI gate; install recovery classifies spawn-ENOENT (corepack hint) and ERESOLVE (npm escape hatch); Grok `config.toml` merges its primary table like Codex instead of overwriting it; `ci-merge-boundary` attributes runtime observation to the active host only; self-host hooks match the shipped template. Two new catalog codes: `WRITE_GATE_INPUT_TRUNCATED`, `WRITE_GATE_STALE_GLOBAL`. #398 stays parked as a documented threat-model residual. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 333 | `RL904` | `done` | M | RL903 | The audit fix batch above (findings #396/#397/#395/#387/#415/#411/#406/#404/#403/#401 + #402 remainder). Published on npm `latest` with GitHub Actions provenance; tag `v4.9.4` + GitHub Release exist |
| 334 | `RL905` | `done` | S | RL904 | Prepare **4.9.4**. Tag `v4.9.4` and GitHub Release exist. Published on npm `latest`. Publish run 46096529564: npm accepted with provenance (sigstore logIndex 4153135598); the post-publish checksum upload timed out on registry lag, so the checksums + content manifest + SBOM were attached to the release manually. Does not close `Z09` / `K01` |
| 335 | `FB01` | `done` | S | RL904 | Field feedback (4.9.3): `doctor.arkOrder.residual` / `arkRun.residual` counts advisory findings — warnings join the extra-plane residual in doctor, report JSON, and HTML (was a lying `0` in advisory mode) |
| 336 | `FB02` | `done` | M | RL904 | `extractArkOrderXiFieldWritesFromSource` on the TS AST: evidence is an object literal passed to an ORM write method (incl. Prisma `data:`), a mutating `entity.key =` / `this.key =`, or a SQL write column. Type annotations, SELECT projections, `Map.set(k, {…})`, and read mappers are no longer evidence (3/3 field false positives fixed); the lexical fallback no longer backtracks `\s*` into `role: Role | null` |
| 337 | `FB03` | `done` | S | FB02 | Declared xiKeys match their mechanical snake_case ↔ camelCase aliases (Drizzle/Prisma camelCase writes for snake_case SQL columns now hit; raw SQL hits camelCase declared keys) |
| 338 | `FB04` | `done` | S | — | `arkgate/order` exports `xiHashOf` / `sigmaHashOf` (aliases of `hashXiIdentity` / `hashSigmaIdentity`) so `ReleaseStore.load()` consumers can rehydrate without instantiating a throwaway plane |
| 339 | `FB05` | `done` | S | — | `--sensors` rows for ids shared across layer documents name the sibling files (`declaredIn` + guidance) so the ambiguity explains itself; `--promote --apply` already refuses to guess |

### Patch — policy-delta promotion sees coverageRoots

`--policy-base` / MCP policy-delta evaluated invariant coverage without the
declared `coverage.coverageRoots`, so a covered advisory → enforced promotion
came out `judgment-required` while `--promote` allowed the same edit. No schema
bump. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 300 | `CR02` | `done` | S | RL824 | `policy-delta-io.mjs` passes `coverageRoots` (and stats) to `evaluateInvariantCoverage`; a declared-roots promotion classifies as strengthening, matching `--promote`. Failing test first (`policyDeltaIoDirectCoverage.test.ts`). No schema bump |

### Phase OM — Orphan module advisory

Plan: [docs/plans/orphan-module-advisory/README.md](docs/plans/orphan-module-advisory/README.md).
Projects existing resolved import facts ([ADR 0026](docs/adr/0026-gate-waist-facts-in-verdict-out.md) D2;
[ADR 0037](docs/adr/0037-orphan-module-advisory.md)).
No `schemaVersion` bump. No config key (sidecar `.ark/entry-points.json`). No new skill name.
Does not close `Z09` / `K01`. Never in the write hook, MCP write tools, or `--strict-merge`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 301 | `OM01` | `done` | S | CR02 | ADR 0037: orphan advisory projects resolved facts; closed entry-evidence sources; sidecar not config; honesty states; ROADMAP freeze exception. Plan lock only |
| 302 | `OM02` | `done` | M | OM01 | `runArchitectureScan({ graphProjection })` returns a compact importer index for doctor/report; verdict + `factsHash` byte-identical; doctor memory scenario in `bench:memory` |
| 303 | `OM03` | `done` | M | OM01 | `entry-points-io.mjs`: package.json main/exports/bin/scripts per workspace (dist→src via bundler entry map / tsconfig), Next/Vite/Nest/Vercel/Storybook conventions, arkRun/arkOrder roots, config + ambient files, `.ark/entry-points.json` with `reviewBy` |
| 304 | `OM04` | `done` | L | OM02+OM03 | Domain `orphanModules.ts` + test/outside-include importer pass + dynamic reach; `doctor.orphanModules` JSON + Details + HTML parity; `ORPHAN_MODULE`; journey `deadwood` |
| 305 | `OM05` | `done` | M | OM04 | Tier 2 `UNUSED_EXPORT` in `--doctor --all` / `--report` only; conservative on default/namespace/star; bounded parse |
| 306 | `OM06` | `done` | S | OM02 | `flat-parent-pilot` reads the importer index instead of its lexical re-read; atlasgrid `pr6-doctor` golden unchanged |
| 307 | `OM07` | `done` | S | OM04+OM05 | Docs (package-surface, agent-guide, diagnostics, voice) + deepen `/ark-explore` `/ark-fix`; CHANGELOG |

### Phase DU — Cross-wall duplication advisory

Plan: [docs/plans/cross-wall-duplication/README.md](docs/plans/cross-wall-duplication/README.md).
**Exception to the ADR 0026 advisory freeze** ([ADR 0038](docs/adr/0038-cross-wall-duplication-advisory.md)):
one new evidence source (AST-token fingerprints) computed in Tooling at `--doctor --all` /
`--report` time; never in facts, the verdict, the write hook, MCP, or `--strict-merge`.
Fixed constants. No config key. No new skill. No `schemaVersion` bump.
Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 308 | `DU01` | `done` | S | OM07 | ADR 0038: fingerprints are doctor-time Tooling evidence, crossing-only via `findDeniedEdgeDecision`, fixed constants, Details-only, no config; freeze exception. Plan lock only |
| 309 | `DU02` | `done` | M | DU01 | Domain `cloneDetection.ts`: rolling hash + winnowing + pair buckets + extend + families; property tests; constants calibrated on copycat/atlasgrid/mother/eval corpora (ADR 0038 table; compare cap 200 → 1000) |
| 310 | `DU03` | `done` | M | DU02 | `duplication-io.mjs`: AST-token stream from the loaded `ts`, eligibility (tests/generated/.d.ts/header/oversize), two-phase bounded memory, caps → `partial` |
| 311 | `DU04` | `done` | M | DU03 | Crossing classification + destination hint; `doctor.crossWallDuplication` JSON + Details + HTML parity; `CROSS_WALL_DUPLICATE` / `CROSS_LAYER_DUPLICATE`; journey `copycat` |
| 312 | `DU05` | `done` | S | DU04 | `doctorAll` memory scenario (500 MiB ceiling; 193 MB at n=2000); self-host zero-noise test; docs + deepen `/ark-place` `/ark-fix`; CHANGELOG |
| 313 | `DU06` | `parked` | S | DU05 + field demand | Optional `.ark/duplication-acks.json` sidecar with `reviewBy` (contract-smell-acks precedent) |

### Phase IP — Invariant mutation probe

Plan: [docs/plans/invariant-mutation-probe/README.md](docs/plans/invariant-mutation-probe/README.md).
[ADR 0039](docs/adr/0039-invariant-mutation-probe.md) refines ADR 0014 D3 / ADR 0016: owner-invoked
execution **outside** the gate path; the artifact can only subtract promotability. Selective
per-invariant evidence — **not** a mutation score (the "100% mutation" freeze holds). Never in
the write hook, MCP, ESLint, `action.yml`, or `--strict-merge`. No config key. No new skill.
New public schema export (`./schema/invariant-probe`): the release train is likely a minor
(4.9.0); the maintainer confirms. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 314 | `IP01` | `done` | S | CR02 + OM04 | ADR 0039: trust model, asymmetric evidence, hash-bound freshness, wiring canaries, closed operators, `--write` persistence; freeze exception. Plan lock only |
| 315 | `IP02` | `done` | M | IP01 | Domain `invariantProbe.ts` + `invariantProbeSchema.ts` → `schemas/ark.invariant-probe.schema.json` + `./schema/invariant-probe` export; `testFilesNamingInvariant` |
| 316 | `IP03` | `done` | L | IP02 | Tooling sites (AST) + temp workspace (link farm, owner marker, cleanup) + runner adapters vitest/jest/node:test (no shell, group-kill timeout, env allowlist) |
| 317 | `IP04` | `done` | M | IP03 | `arkgate-check --probe-invariants[=<id>] [--write] [--json] [--runner]`; check-args conflicts; baseline → load canary → reach canary → mutants; exit 0/1/2 |
| 318 | `IP05` | `done` | M | IP04 | `InvariantCoverageEvidence.probe` (additive); `canPromoteInvariant` refuses fresh survived/not-reached; wired in sensor-promote-io + policy-delta-io + doctor ArkRules lines + rules-inventory; `INVARIANT_PROBE_SURVIVED` |
| 319 | `IP06` | `done` | M | IP05 | Journey `probeline` (node:test, zero deps); docs (configuration coverage paragraph, agent-guide, package-surface, diagnostics); deepen `/ark-contract` `/ark-coverage`; CHANGELOG |

### Patch — pre-hook write gate first, MCP prepare fallback (issue #277)

Contener: prefer the host PreToolUse / pre-hook write path. MCP `ark_prepare_write`
is fallback when that native path is missing or fail-open. Reuse the existing
`writePath.mode` ladder (`repair` / `reject-only` / `mcp-only`). No new schema.
Does not weaken `--strict-merge`. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 293 | `PH01` | `done` | S | WG01 | Host pre-hook first; MCP prepare fallback; compact Cursor requires the fail-closed hook; doctor/start name the fallback; host matrix documents hard vs advisory vs MCP-only. #277 / #280 |

### Patch — write-gate fail-closed host parity

Host-neutral fail-closed write: where a host exposes a native “deny when the
checker cannot run” flag, that flag is required for hard-write evidence. Cursor
`failClosed` is the first (and currently only) such flag. Soft hosts stay
advisory. Does not close `Z09` / `K01`. No `schemaVersion` bump. No new skill.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 274 | `WG01` | `done` | S | — | Cursor hard-write inventory requires `failClosed: true`; doctor/deny honesty names fail-open; `--require-write-hook cursor` fails on a fail-open hook. Host-neutral policy on the existing matrix. #231 CI green. |

### Patch — unclassified include is not a green check

Parked 4.8.4 residual: an `include` that classifies no file still passed green.
`ANALYSIS_COVERS_NO_FILES` already named include **and** layer; the include-only
walk left a vacuous pass. Dual-gate: write hook allowed those files; CI
`--strict-merge` did not. No `schemaVersion` bump. No new skill. Does not close
`Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 275 | `UC01` | `done` | S | WG01 | Refuse when include matches files and zero are classified; write hook denies the same files. Partial unclassified stays a warning. Report modes still diagnose. #233 |

### Patch — write hook layer specificity matches ark-check (issue #237)

Hook and CI must name the same layer when an explicit file pattern and a
broader glob both match. Agents were refactoring away from a design
`ark-check` already allowed. No `schemaVersion` bump. No new skill. Does
not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 276 | `HR01` | `done` | S | — | Hook `classifyProbe` reuses `layerForRelativePath` + ark-check specifier extensions; explicit file beats `src/lib/**`. LEXICAL copy names `ark-check` as authority. #237 |

### Patch — optional layer trust-boundary tags

Reuse the `layers[].description` metadata pipe. Add optional closed
`layers[].trustBoundary` (`public` | `auth` | `admin` | `internal`). Soft
guidance when present; absence silent. No import-rule matrix. No
`schemaVersion` bump. No new skill. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 277 | `TB01` | `done` | S | — | Optional `layers[].trustBoundary`; schema + policyHash strip + place/doctor/skills projection; invalid enum fails; absence silent |

### Patch — layer owners required (module ownership metadata)

Reuse the `layers[].description` / `trustBoundary` metadata pipe. Optional
`layers[].owners` (GitHub handle or email). Silent when absent. Opt-in
`requireLayerOwners` asks for owners on live houses: doctor next step,
`--strict-config`, write-gate deny. No `schemaVersion` bump. No new skill.
Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 278 | `LO01` | `done` | S | TB01 | Optional `layers[].owners` + `requireLayerOwners`; schema + policyHash strip + doctor/deny/skills; invalid identity fails; absence silent unless required |

### Patch — soft ADR presence when `--require-gates`

When gates are demanded, if there is no short decision-note home, guide the
human to `docs/adr/` (or `docs/decisions/`). Soft residual — not theater, not
a fail, silent when require-gates is off. Do not swallow policy-weaken or
new-layer-edge work. No `schemaVersion` bump. No new skill. Does not close
`Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 279 | `AP01` | `done` | S | LO01 | Soft ADR presence under `--require-gates` / adopted-strict; doctor next-step; conventional `docs/adr` homes; skills stay at 100% product |

### Patch — ADR path on policy weaken / new layer edge

AP01 left two Contener teeth as residuals: a free-floating `--policy-ack`
(reason only) and a silent new layer / new allow edge. Reuse the existing
policy-ack + `adr-presence` homes. Optional `adrPath` on the same ack JSON.
Fail-closed only on the existing policy-ack / `--strict-merge` plane.
No `requireAdr` flag, no `/ark-adr`, no `schemaVersion` bump, no new skill.
Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 290 | `AP02` | `done` | S | AP01 | ADR/decision-note path tied to policy weaken + new layer/allow edge; skills stay at 100% product (#264) |

### Patch — guide states/transitions artifact (doctor next step)

When a product-domain doc is already in play and the states → transitions
map is missing or only a heading, doctor names one next step. Soft residual —
not a fail, silent when that doc is absent. Status-field catalog is `SC01`.
No `schemaVersion` bump. No new skill. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 280 | `GS01` | `done` | S | AP01 | Doctor next-step for missing/incomplete states/transitions artifact; conventional domain homes; skills stay at 100% product |

### Patch — narrow status/transition catalog (opt-in sensor)

When Domain-role code already names a closed status/state vocabulary and a
domain doc is in play without a table (or one link), doctor catalogs those
names and asks for the short map. Soft residual — not a fail, silent when
Domain has no such vocabulary or that doc is absent. No `schemaVersion`
bump. No new skill. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 281 | `SC01` | `done` | S | GS01 | Opt-in Domain status/transition catalog + doctor residual when the map is thin; skills stay at 100% product |

### Patch — domain-invariant tests path required under adopted

When the tree is adopted (required CI or explicit advisory) and the catalog
has domain invariants, a missing or empty `coverage.testGlobs` /
`coverage.coverageRoots` fails closed. Doctor names the path. Reuses the
existing coverage keys. No `schemaVersion` bump. No new skill. Does not
close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 287 | `IT01` | `done` | S | SC01 | Adopted + domain invariants require a real tests path; missing/empty fails closed; happy path stays green (#255) |

### Patch — doctor green claims cite a file, config key, or test

Golden rule: a doctor green / Healthy line that can mislead must name a
concrete backing artifact, or be demoted. Reuses the existing doctor view
and the IT01 / ADR residual shape. No `schemaVersion` bump. No new skill.
Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 288 | `GR01` | `done` | S | IT01 | Doctor green / Healthy cites a file, config key, or test; uncited greens demote |

### Patch — coverageRoots required when any invariant is enforced

When any catalogued domain invariant is `enforced`, missing or empty
`coverage.coverageRoots` fails closed. Doctor names the path. Promote
refuses without roots. Reuses the existing coverage key. No
`schemaVersion` bump. No new skill. Does not close `Z09` / `K01`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 289 | `CR01` | `done` | S | GR01 | Enforced invariants require `coverage.coverageRoots`; missing/empty fails closed; happy path stays green |

### Patch 4.8.15 — local multi-worktree check DX (Pedro)

Field: many git worktrees / branches made `ark-check` feel like one
machine-wide multi-minute block. Reuse `--changed`; keep `--strict-merge`
fail-closed. Slice 2: dogfood #243 / #246 / #247. Does not close
`Z09` / `K01`. No `schemaVersion` bump. No new skill.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 282 | `LC01` | `done` | S | SC01 | Opt-in `--local` / `ARK_CHECK_LOCAL=1` reuses `--changed`; refuse `--strict-merge`; per-root isolation proof; write hooks stay lexical (#251) |
| 283 | `DF243` | `done` | S | LC01 | Dogfood #243: type-only `LAYER_IMPORT_VIOLATION` warning glyph when exit stays 0 |
| 284 | `DF246` | `done` | S | LC01 | Dogfood #246: `start --apply` refuse UX on the one-minute path |
| 285 | `DF247` | `done` | S | LC01 | Dogfood #247: start vs `--recommend` vs doctor share one projected governed coverage |

### Patch — skill catalog 100% product capacity (issue #216)

Pedro bar: the shipped skill *set* exercises Layers + ArkRules + ArkRun + ArkOrder
and Contener · Guiar · Ordenar. Skill count is secondary. ACS05 freeze opened for
this item only ([ADR 0036](docs/adr/0036-skill-catalog-product-capacity.md)).
Does not close `Z09` / `K01`. No `schemaVersion` bump. Extras stay off by default.
Skills never enforce.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 272 | `SK216` | `done` | M | RL811 | First-class `/ark-order`; retire shortcuts as one-release stubs; north-star routing; standing capacity check; `check:agent-skills` fails closed when a product plane is missing from skill bodies |

### Patch 4.8.5 — Antigravity skills refresh

Antigravity reads workspace `.agents/skills` and the official global catalog
`~/.gemini/config/skills`. `--agent-homes` only knew Claude/Grok, so agy catalogs
never updated. Default no-host install also omitted `antigravity`.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 222 | `AGY01` | `done` | M | — | `--antigravity-home` + `--agent-homes`; default tools include antigravity; dogfood `.agents/skills` links from templates |

Shipped phases (S/C/O/V through SK/TW/CX/DC) live in [CHANGELOG.md](CHANGELOG.md)
and git history. This file is the live implementation queue only.

### Phase AL — Alive in six months

Plan: [docs/plans/alive-in-six-months/README.md](docs/plans/alive-in-six-months/README.md).
**Does not close `Z09` / residual `RB-11`.** Do not invent adopter counts.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 179 | `AL01` | `done` | M | CX03 | D0 adopted: required GitHub `--strict-merge` status **or** `.ark/adoption-stance.json` `stance: advisory-only` |
| 180 | `AL02` | `done` | M | CX03 | Propia created-path: `--strict-merge` evaluates new UI `domain-logic-in-ui` vs merge-base |
| 181 | `AL03` | `done` | M | CX03 | Stewards or Adapt: empty `stewards[]` cannot print Healthy ENFORCE; T4/T5 need `--contract-session` |
| 182 | `AL04` | `done` | M | CX03 | First-run noun cut; compact doctor; `--doctor --all` prints Details |
| 183 | `AL05` | `parked` | S | required-status possible + 3 partners | Field enrollment. Does **not** close Z09 |
| 184 | `AL06` | `done` | S | AL04 | Compact first-screen vs Details independently invocable; first-screen honesty stays |

Engineering doing: none — **4.10.3** published. `LM01` / `RL9103` done; `BH01` / `BT01` / `RS01` / `CS39` / `LH01` / `HS10` / `TE01` / `RV01` / `DX09` are next (4.10.4). Parked rows unchanged below.
Parked: `AL05` field enrollment, `DU06` duplication acks, `Z09` / residual `RB-11` retained
adoption, and `K01` durability. Shipped phase detail and release history:
[CHANGELOG.md](CHANGELOG.md) and git history.

### Phase HS — One catalog, one root (4.7.1)

Plan body retired; release record: [CHANGELOG.md](CHANGELOG.md). Plan index: [docs/plans/](docs/plans/README.md).
Target **arkgate@4.7.1**. Does **not** close `Z09` / `K01`. No new skill names.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 201 | `HS01` | `done` | M | RN16 | Visible `arkgate@<version>. ` prefix on skill `description`; stamp-refresh without `--force` |
| 202 | `HS02` | `done` | L | HS01 | Canonical `.agents/skills`; Claude/Grok/OpenCode adapters; Cursor shares catalog (no `.cursor/commands` copy) |
| 203 | `HS03` | `done` | M | HS02 | Skip home skill/MCP write when project catalog exists; `--prune-home-duplicates`; doctor next action prune |
| 204 | `HS04` | `done` | S | RN15 | `/ark-contract` routes ArkRun extra (adopt / runtime / place); no `/ark-run` |
| 205 | `HS05` | `done` | M | HS03+HS04 | Docs + **4.7.1** published on npm `latest` |

### Phase RN — ArkRun gated complement

Plan body retired; release record: [CHANGELOG.md](CHANGELOG.md). Plan index: [docs/plans/](docs/plans/README.md).
Target **arkgate@4.7.0** (additive `arkRun`, schema `1.2`). Does **not** close `Z09` / `K01`.
Does not ship cloud adapters or a process singleton. Companion kernel stays
`@arkgate/runtime` (0.x; in-memory stores are reference-only).

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 185 | `RN01` | `done` | M | — | ADRs [0020](docs/adr/0020-arkrun-gated-extra-plane.md)–[0024](docs/adr/0024-arkrun-transport-ports.md) accepted in `docs/adr` (extra plane, companion isolation, anti-skip facts, mandatory declarations, transport ports) |
| 186 | `RN02` | `done` | L | RN01 | `arkRun` on `ark.config` schema `1.2`; `1.1` migrates; absence silent; invalid extra fails closed |
| 187 | `RN03` | `done` | L | RN02 | Resolver facts for kernel call sites, managed `new`, composition roots |
| 188 | `RN04` | `done` | L | RN03 | Tier-1 ArkRun sensors; advisory does not flip `valid`; enforced blocks |
| 189 | `RN05` | `done` | M | RN04 | Diagnostic catalog `ARKRUN_*` + dual-depth `nextAction` |
| 190 | `RN06` | `done` | M | RN04 | `arkgate/eslint` rules for the same sensors |
| 191 | `RN07` | `done` | L | RN05 | CLI / MCP / hook / preflight / CI extra-teeth parity — one verdict; enforced extra teeth only when classified |
| 192 | `RN08` | `done` | M | RN07 | Doctor / status / report `arkRun` section (`notAScore`); mergePlanes honesty; report-parity |
| 193 | `RN09` | `done` | M | RN01 | Brand ArkRun on `@arkgate/runtime`; keep `createStrictArkKernel` |
| 194 | `RN10` | `done` | L | RN09 | Interaction declarations + serializable information package (no factories) |
| 195 | `RN11` | `done` | L | RN09 | Local / blocking / broker-fallback transports; `ephemeral` default true |
| 196 | `RN12` | `done` | M | RN10 | Dev inspector: `127.0.0.1`, production veto, lazy load |
| 197 | `RN13` | `done` | M | RN10 | Graph slices: process/technical, degrees, query |
| 198 | `RN14` | `done` | L | RN07 | Skip corpus: extra absent = green; enforced = fail `new` / peer import / homemade bus |
| 199 | `RN15` | `done` | M | RN08 + freeze end | Deepen `/ark-runtime` `/ark-place` `/ark-adopt`; no new skill names |
| 200 | `RN16` | `done` | M | RN08 + RN14 | Public docs + **4.7.0** published on npm `latest`; durability honesty unchanged |
| 206 | `RN17` | `done` | M | RN16 | First experimental npm publish of `@arkgate/runtime@0.1.0-experimental.0` (`experimental` dist-tag). `/ark-runtime` can install `@arkgate/runtime@experimental`. Does not close Z09/K01 |

### Residual Phase Z

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 73 | `Z09` | `parked` | L | ≥8 consented adopters + independent review | Residual RB-11 close. Not an engineering `doing` slot |

### Phase PR — Production Runtime

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 207 | `K01` | `parked` | L | RN17 | Residual: in-process bus commit gaps, atomic outbox handoff, durable stores. 4.7.6 shipped workflow OCC / lease / `tx` / `resume` primitives only. Not an engineering `doing` slot. |

### Phase DX — ArkRun DX Relaxations

Shipped in published `arkgate@4.8.0+` (`ignoreDirectNewForErrors`, DTO/VO exemptions, `kernelRoots`). 4.7.6 predates them.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 208 | `DX01` | `done` | S | K01 | Auto-exempt `Error` subclasses (or classes ending in `Error`) from `ARKRUN_DIRECT_NEW` sensor, or add `ignoreDirectNewForErrors` config. |
| 209 | `DX02` | `done` | M | K01 | Establish naming convention (`*DTO`, `*VO`) or config pattern to exempt pure Value Objects / DTOs from strict instantiation rules. |
| 210 | `DX03` | `done` | S | K01 | Rename `arkRun.compositionRoots` to `arkRun.kernelRoots` (or `kernelFactories`) and/or relax `ARKRUN_MISSING_ROOT` to only require at least one kernel instantiation per glob, avoiding false positives on layer-wide globs. |

### Phase WH — Gate waist lock

Decision only. Does **not** close `Z09` / `K01`. No new skill names, sensors, or doctor planes.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 211 | `WH01` | `done` | S | — | [ADR 0026](docs/adr/0026-gate-waist-facts-in-verdict-out.md) accepted: waist is config + resolved facts → one analysis-result; new advisory must project existing facts; intelligence stays in skills/doors |

### Phase OR — ArkOrder gated extra

Plan body retired; release record: [CHANGELOG.md](CHANGELOG.md). Plan index: [docs/plans/](docs/plans/README.md).
ADRs [0027](docs/adr/0027-arkorder-gated-extra-plane.md)–[0030](docs/adr/0030-opt-in-extras-same-npm-package.md).
Fourth extra: operational pattern (ξ vs s). Subpath `arkgate/order` in package `arkgate`
(not `@arkgate/order`; not durable).
Does **not** close `Z09` / `K01`. Does **not** replace ArkRun. No new skill names.
v0 physics: `examples/arkorder-billing/` (`plan` / `cycle` / `tenancy`). This mother repo
does not turn `arkOrder` on against its 4 layers. First-contact voice stays Gate / Rules / Run;
ArkOrder is the fourth extra, named when the consumer opts in.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 212 | `OR01` | `done` | M | — | ADRs [0027](docs/adr/0027-arkorder-gated-extra-plane.md)–[0030](docs/adr/0030-opt-in-extras-same-npm-package.md) accepted; plan seed; ROADMAP Phase OR. No plane code. |
| 213 | `OR02` | `done` | L | OR01 | `arkgate/order` subpath: `createOrderPlane`, four verbs, clock injection, isolation smoke (root `arkgate` must not export the factory) |
| 214 | `OR03` | `done` | M | OR02 | Gallery `examples/arkorder-billing/` — 3-key SaaS physics; write-path split tests; do not touch `hexagonal-order-api` |
| 215 | `OR04` | `done` | L | OR01 | `arkOrder` on `ark.config` schema `1.3`; `1.2` migrates; absence silent; invalid extra fails closed; weakening ack |
| 216 | `OR05` | `done` | L | OR02+OR04 | Domain-pure `ARKORDER_*` facts/sensors; extraMergeTeeth; catalog + nextAction |
| 217 | `OR06` | `done` | M | OR05 | Skip corpus + `arkgate/eslint` envelope; extra absent = green; enforced fails missing plane / Domain import / generic update |
| 218 | `OR07` | `done` | M | OR03+OR05 | Deepen `/ark-place`; public docs; no `/ark-order` skill; durability honesty unchanged |

### Phase PK — One npm package

Plan lock: [ADR 0030](docs/adr/0030-opt-in-extras-same-npm-package.md) /
[ADR 0031](docs/adr/0031-one-package-extras-deprecate-companion.md). Order never
publishes `@arkgate/order`. ArkRun ships as `arkgate/runtime` in package `arkgate`;
`@arkgate/runtime` is deprecated leftover. Does **not** close `Z09` / `K01`. No new skill names.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 219 | `PK01` | `done` | L | — | Restore `arkgate/runtime` and `arkgate/nestjs` as **real** subpaths of package `arkgate`; deprecate `@arkgate/runtime`; keep root export gate-only; sensors teach `arkgate/runtime`; experimental = durability, not a second package ([ADR 0031](docs/adr/0031-one-package-extras-deprecate-companion.md)) |

### Phase XP — ArkOrder x ArkRun convergence (shipped in 4.8.5)

Plan body retired; release record: [CHANGELOG.md](CHANGELOG.md). Plan index: [docs/plans/](docs/plans/README.md).

Opened because two adopters, in separate sessions with no contact, both concluded "ArkOrder, no
documentation" and then requested features that already ship (`IngestEscalate`, `Projector`,
`maxXiKeys` + its sensors, `ProposeResult`, `XiSchema`). A surface nobody can find does not exist.
`XP01` outranks every feature here.

Measured, and it makes the convergence cheap: both extras already share `mode` and `managedLayers`
and diverge only on roots naming (`planeRoots` vs `compositionRoots`/`kernelRoots`). The activation
model is already one shape; it is not named, documented or tested as one.

| id | item | status |
|---|---|---|
| `XP01` | `docs/arkorder.md` — and that ArkOrder is a library plus sensors, not a service | done |
| `XP02` | one documented activation model across both planes; settle the roots naming split | done |
| `XP03` | ADR: does the runtime half (shadow/replay, provenance) belong to ArkRun? | done |
| `XP04` | information budget — declare what a scale may **not** observe | done |
| `XP05` | `sigma` freshness, explicitly not on xi | done |
| `XP06` | escalation target, including `human` | done |
| `XP07` | shadow / replay / compare, in whichever plane `XP03` picks | done |
| `XP08` | one activation surface in `ark-check --sensors` for both planes | done |

Rejected on purpose: a degraded-mode contract. It defends against an outage that cannot happen —
ArkOrder is a library and static sensors, not a service. Say so in the docs instead of building it.

### Patch 4.8.4 — the gate stops saying green over nothing

Field test on a 4511-file repository. Several ArkGate answers described its own limits as
facts about the user's code, and three said **green** over nothing.

| # | item | status |
|---|---|---|
| 1 | `coverage.testGlobs` / `coverage.maxFiles` config + numeric budget diagnostics | done |
| 2 | every discarded file counted and named, no silent drops | done |
| 3 | `--path-drift` — repo paths in strings, comments and docstrings | done |
| 4 | `--sensors` / `--promote` — promotability without paying for a run | done |
| 5 | git install without a build allowlist entry (`prepack` → `prepublishOnly`) | done |
| 6 | `ANALYSIS_COVERS_NO_FILES` — an empty analysis refuses instead of passing | done |
| 7 | peerIsolation `sharedRoots` + `allowedCrossSlice` — enforce the design, do not demand one | done |
| 8 | `coverage.coverageRoots` + `INVARIANT_COVERAGE_OUTSIDE_ROOTS` — coverage stops certifying tests no runner runs | done |
| 9 | a green run names the design bets it is not checking (`--plan`) | done |

Parked for the next patch: `docs/arkorder.md` existence is historical (XP01 shipped
the page); ArkRules cannot express a configuration invariant (a value pinned in a
file), which is why four rules live as vitest ratchets. Unclassified-include vacuous
green and write/CI disagree on those files closed by `UC01`. Remaining dual-gate
residual: a tree with *some* classified files still greens a plain `ark-check` while
`--strict-merge` fails on `CONFIG_UNCLASSIFIED_FILES` (intentional brownfield warning).

### Patch 4.8.3 — writes through an aggregate

[ADR 0032](docs/adr/0032-writes-via-aggregate-sensor.md). Application/Feature files that import a persistence driver and issue a write skip the aggregate. Advisory default.
[ADR 0029](docs/adr/0029-arkorder-anti-skip-facts.md) `xiKeys` + live sensors. No new skill names. Does **not** close `Z09` / `K01`. Does **not** copy consumer folder names.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 220 | `AW01` | `done` | M | — | Closed sensor `writes-via-aggregate`; Application + vertical-slice Features templates advisory; deepen place/adopt/contract |
| 221 | `OR08` | `done` | M | OR06 | `arkOrder.xiKeys`; `ARKORDER_XI_FIELD_WRITE`; `too-many-params` / `ingest-writes-xi` emit; billing rename recipe |

### Phase OD — Observability Dashboard (TUI)

Plan body retired; release record: [CHANGELOG.md](CHANGELOG.md). Plan index: [docs/plans/](docs/plans/README.md).
Interactive terminal dashboard consuming kernel ports to enforce production readiness and visualize architectural drift.

| Order | ID | Status | Size | Depends on | Outcome |
|---:|---|---|---:|---|---|
| 222 | `OD01` | `done` | M | — | TUI Foundation & CLI Entrypoint (`ark dashboard` / `ark-dashboard`) |
| 223 | `OD02` | `done` | M | OD01 | Hardening Status Panel (Memory defaults vs real stores) |
| 224 | `OD03` | `done` | L | OD01 | Drift Radar (Live `ObservabilityDriftReport` visualization) |
| 225 | `OD04` | `done` | M | OD01 | Sagas & Outbox Queue monitor |
