---
name: ark-autopilot
description: Fix illegal imports and one leftover-design refactor. CLI is a sensor; you edit files.
---

# /ark-autopilot — Apply the path

**Contener · Guiar · Ordenar.** In plain words: contain the write, guide the next
step, order leftover mess. This door is **Guiar**: apply leftover design and illegal
imports, one small change at a time. Skills never enforce — CLI / hooks / CI do.

**When:** the user wants architecture cleaned end-to-end, or leftover design after a map.
**Not when:** map only (`/ark-explore`), session 0 / config lying (`/ark-adopt`), or one new file (`/ark-place`).

## Steps

1. Read `arkgate-check --doctor` (do #1).
2. Fix import-rule debt; if leftover design remains, apply **one** small refactor.
   When doctor JSON has `noDomainFrontend`, that refactor is one pure rule into
   Domain — not another UI helper. Soft. Silent when Domain already has files.
   When doctor JSON has `prototypeShortcuts`, that refactor is one file-store
   move into Persistence, or one admin literal behind Domain / an auth tag.
   Soft. Silent when those houses are absent or the shortcut is already home.
3. Re-run doctor. Never weaken `ark.config.json`.

**This is the apply door.** Invoking it **is** the approval. Run `arkgate-check --doctor` for the next step.

## Autonomy contract

The CLI is a **sensor and gate**. **CLI budget:** one doctor / `--plan`; open files; **write**;
re-check. Forbidden as the result: “4 safe / 4 judgment — approve?”, dumping `--plan` JSON,
or a `STOP` that defers the same apply job. Do that work **here**.

Apply plan A (`mechanical-safe` **and** judgment). If leftover design work remains, apply
**one** small refactor this turn, then re-doctor. Never batch every Shape bet.

Composes **explore → sensors → dual plan → write**. Validate with ark-check; never weaken the gate.
**Team lock:** do not edit `ark.config.json`, `arkrules/*`, or `.ark-baseline.json` in this
turn unless the user invoked a steward contract session. Feature diffs use
`ark-check --local --base <merge-ref>` or `ark-check --changed --base <merge-ref>`.
`--local` is the optional cheap path for many worktrees; it cannot combine with
`--strict-merge`. Growing the baseline is steward-only.

**Not a plan grinder.** Empty `--plan` does **not** mean “architecture is healthy” without
the explore pass and dual-plan section B (pattern / Shape bets).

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

**Guided vibe path:** phase 0 = doctor + compass residual. Shape: one refactor this turn (invoke = OK). Never script “done” while residual lenses remain.

## When / not when

| Use `/ark-autopilot` when… | Do **not** use it when… |
|----------------------------|-------------------------|
| “Make architecture sound” end-to-end | Map only, no apply → `/ark-explore` |
| Brownfield or greenfield with apply | Session 0 / config lying → `/ark-adopt` first, then return |
| User wants A + B planned and **applied** | New file only → `/ark-place` |
| **Apply** leftover design (one Shape refactor) | User said map only |
| Extra skip cluster (`ARKRUN_*` / `ARKORDER_*`) after extra is on | Extra off → `/ark-adopt` (advisory); evaluate one bus → `/ark-runtime`; evaluate one order-plane candidate → `/ark-order` |
| Spaghetti under ENFORCE: Shape work (invoke = apply one pilot) | — |

**Post-green door:** `/ark-explore` shape-focus → dual-plan B, **then this skill applies one
pilot**. Prefer that order when `postGreenPath` / leftover design work is the primary residual.

## Related onboarding

- **Greenfield:** `/ark-adopt` or `ark-check --recommend` / `ark start`.
- **Brownfield:** `/ark-adopt` — match config to reality; do not force a starter preset.
- **Deep map only:** `/ark-explore` — full recon / dual-plan seed without applying.
- **Adoption fitness only:** `/ark-coverage` — governed% + capability gaps (not pattern dual-plan).
- **Default path:** `ark start` → `ark-check --doctor` → **`/ark-autopilot`** (this skill) for guided work.

## Dual engine (mandatory)

| Engine | Role |
|--------|------|
| **Deterministic** | `ark-check` plan/coverage/doctor, mechanical-safe kinds, write/CI gates, exit codes, origin snapshot |
| **Exploratory** | You map **this** product’s real tree: entry points, coupling, false greens, field path, pattern debt |

**Forbidden:** only printing `--plan` JSON or “4 safe / 4 judgment — approve?” without a
decision-grade explore pass **and** without opening violating files.

**Required:**
1. **Explore pass** (below) **before** claiming a loop strategy — same bar as `/ark-explore`, budgeted.
2. CLI sensors: `--plan --json`, `--coverage --json` / `--doctor` as needed.
3. **Dual plan** always emitted (sections A and B).
4. **Open every file** in plan A `steps[]` (and `target` if present) before classifying a fix.
5. **“How to fix”** for each A cluster and each B pattern bet.
6. Apply A → re-run ark-check → rollback on regression. **Never auto-apply B** as mechanical-safe.
7. **One-pilot loop for B:** when leftover design / design-weak, take **`pilotLoop.nextPilot`** (one extraction card)
   → apply **only** that pilot **in this turn** → **re-doctor**. Never multi-pilot batch B; residual
   outside the pilot may remain and must not be called “healthy finished.”
8. **Reshape decision memory:** read `doctor.physicalCohesion.reshapeDecisions` before acting on
   mirror facts. Outcome first: a current rejected/deferred verdict means “intentional/deferred
   layout — no pilot”; never reconstruct that dead card from `findings`. When the user accepts,
   defers, or rejects a live card, persist its exact `decisionTarget` with a non-empty reason and
   optional `reviewBy` in `.ark/reshape-decisions.json`; never infer a verdict from golden prose.
   A cohesion residual starts **one** reshape judgment card on `pilotLoop.nextPilot`
   (one pilot, then re-doctor). The loop is active when a pilot candidate exists,
   including that reshape card when the tree is not design-weak. It does not start
   a pattern-bet batch.

## MCP workspace binding (only when the optional Ark MCP is registered)

Before any `ark_*` MCP tool, call `ark_identity` with `project.expectedRoot` set to the exact
workspace root. Continue only when `binding.status === "matched"` and `authoritative === true`;
retain `projectIdentity.projectId`, then pass both `expectedRoot` and `expectedProjectId` under
`project` on every later MCP call. If identity is missing, mismatched, unverified, or the root is
uncertain, do not consume MCP analysis: use the workspace-local CLI and report that MCP
restart/retargeting is required. `ark://manifest` never satisfies this preflight.
For an atomic write batch, run `arkgate preflight --changes <change-set.json>`. When the
optional Ark MCP server is registered, `ark_prepare_change` gives the same check; treat its
result as authoritative only when the `project` envelope is `matched`.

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
4. Editing `arkrules/*` or promoting modes and fixing structure sensors is **this skill** (judgment, never invent `mechanical-safe`).
5. CLI helpers: `ark-check --rules-inventory --json`, doctor JSON `rulesUnderContract`, sensors emit `ARKRULE_*` / `INVARIANT_UNCOVERED` / `INVARIANT_CATALOG_EMPTY` with `evidence.arkruleId`.
6. Absence of extras is **valid**. Extra skip clusters grind **here** after the extra is on. Evaluate one bus → `/ark-runtime`; evaluate one order-plane candidate → `/ark-order`. Do not invent `/ark-run`. Skills never enforce.


### Autopilot + ArkRules
- After explore/doctor: if inventory has high-confidence candidates **or** user wants domain rules, include **[ArkRules] plan A/B**:
  - A: mechanical-safe remains inter-layer only; structure/invariant fixes are **judgment**.
  - B: one pilot = one rule (declare in `arkrules/<Layer>.json` → implement → test title/symbol → re-doctor).
- Never promote advisory→enforced without coverage evidence and declared
  `coverage.coverageRoots` (`canPromoteInvariant` / policy-delta). Missing
  roots refuse promotion — otherwise OUTSIDE_ROOTS stays silent.
- End report must list what was **layer-edge** work vs **intra-layer rule** work.

### Autopilot + ArkRun
When `arkRun` is present:
- Grind skip clusters with judgment: `ARKRUN_DIRECT_NEW` / `ARKRUN_TRANSPORT_BYPASS` / `ARKRUN_KERNEL_IN_DOMAIN` / `ARKRUN_MISSING_ROOT`. Never invent `mechanical-safe` for new emits / homemade buses.
- Factory only inside `arkRun.kernelRoots` (`compositionRoots` alias). Import `arkgate/runtime`. Doctor `arkRun` is `notAScore`. Information package may carry `decisionTape` `{ xiHash, event, residual }` (`appendDecisionTape`). Shadow / compare / replay stay in-memory.
- Extra off → `/ark-adopt` (advisory) or `/ark-runtime` (evaluate one candidate). Do not invent `/ark-run`.
- Skills never enforce.

### Autopilot + ArkOrder
When `arkOrder` is present:
- Grind skip clusters with judgment: `ARKORDER_MISSING_PLANE` / `ARKORDER_KERNEL_IN_DOMAIN` / `ARKORDER_GENERIC_UPDATE` / `ARKORDER_TOO_MANY_PARAMS` / `ARKORDER_INGEST_WRITES_XI` / `ARKORDER_XI_FIELD_WRITE` / `ARKORDER_UNVALVED_RELEASE`. First freeze with `release()`; later ξ change is `proposeRelease` then `apply`. `refreshSigma`; ingest residual `absorb | escalate_up | hold` + `reasonCode`; capacity pack; `createMemoryReleaseStore`; `ingestTravelAction`; ArkRun `decisionTape`. Never `update`/`patch`/`set`. Name `xiKeys`; do not persist those keys from a use-case. Do not “fix” a derived status by adding it to `xiKeys`; that institutionalizes the skip, so derive it on read or fold it from ingest. Doctor / status `arkOrder` is `notAScore`.
- Extra off → `/ark-adopt` (advisory). Wire one candidate → `/ark-order`.
- Skills never enforce.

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

Useful first wave: **core product tree** | **field path** (examples/starters) | **agent install surfaces** (hooks vs templates).

## Explore pass (phase 0 — mandatory, first)

Do this **before** grinding plan A — plan lists *violations*, not *product reality*.  
Use the **`/ark-explore` decision-grade bar** (compressed into the autopilot report, not optional fluff).
Include explore **§G** when spaghetti / design-weak signals fire.

1. **Headline** — product one-liner + honesty (mode, governed%, false-green / false-promise /
   leftover design work risk).
2. **Map** — entry points, lived layout vs globs (one screen). **Concurrent patterns** table when ≥2 styles.
3. **Phase ladder** — name **Align | Stabilize | Shape** (explore §G).
4. **Field path** — if `examples/` / gallery / starter docs exist: open ≥2, **run** their check when cheap; flag soft-green or broken demos. Else `Field path: n/a` + internal norm.
5. **Agent/gate reality** — installed hooks vs install templates (e.g. `--hook` vs `--hook-repair`); MCP; CI gate present.
6. **Coupling** — fan-in / exports / importers for hotspots (LOC alone is a hint).
7. **False-green soft block** — doctor/coverage: empty Domain/Persistence while Application owns I/O (`airtable`, `supabase`, `prisma`, `drizzle`, `repositories`, …). Doctor gap id: `contract-false-green-io-under-application`. If so:
   **STOP — do not continue this skill as complete.** **STOP — false-green:** fix the architecture config **in this turn** (same job as `/ark-adopt`) before claiming ENFORCE. Do not claim goal.met / ENFORCE from type-only cleanup while doctor reports `contract-false-green-io-under-application`.
8. **Seed dual plan B** — 2–5 pattern / Shape bets ranked (impact × effort × enforceability). Each B row needs pilot + success signal; I/O bets need an **extraction card** (explore §G).

Min bar: **≥12 source files** across **≥4 meaningful directories** (not only files in `steps[]`).  
Standalone long report: `/ark-explore`. Adoption fitness only: `/ark-coverage`.

## Dual plan (always emit)

| Section | Source | Question | Auto-apply? |
|---------|--------|----------|-------------|
| **A. Remediation** | `--plan --json` + opened step files | What must change so the **gate** is honest? | Write `mechanical-safe` **and** judgment |
| **B. Pattern / Shape** | Explore §B/§G (not coverage alone) | What **design** must improve even if A is empty? | **Never** as mechanical-safe |

**Section A** — group by edge; treat `peerIsolation` / cross-slice as **judgment**.  
**Section B** examples: choose golden pattern + pilot migrate-on-touch, peerIsolation, move rules out of UI, write-path repair, split god modules, Domain placement / intents, facade SQL → port/adapter (extraction card). Cap **3–5** B rows. Each row: evidence path + **así te lo re-soluciono** + next skill/command + **success signal** + **pilot** (+ kill-switch if new layer).

B does **not** count as “architecture healthy finished.” Report B as `proposed | deferred | applied`.  
When A is empty and B is non-empty: status is **`goal.met on edges · Shape residual open`** — never “done” without listing B.
Prefer CLI `patternBets[]` / `designSmells[]` when present; apply **one** B pilot this turn using
**extraction cards** (`node_modules/arkgate/docs/brownfield-adoption.md` §6) — never mechanical-safe, never silent, never multi-pilot.
If B will take multiple PRs, offer (do not require) persisting a short Shape plan under the
repo so the next agent session continues the same pilot — still never auto-apply B.

## Origin snapshot (day-zero picture)

- **When:** as soon as `ark.config.json` exists and `.ark/reports/origin.json` is missing — **before** applying fixes and **before** treating “done”. Prefer that `ark start` / `ark init` already froze origin **before** agent docs; if missing, freeze now.
- **How:** `ark-check --report ark-report.html` (writes origin once under `.ark/reports/`).
- **Never** `--reset-origin` unless the user explicitly wants a new baseline.
- **Do not** wait until the end of the loop to create origin the first time — later reports need a frozen “before” picture.
- End of run: re-`--report` for **latest** + evolution vs origin (origin stays frozen).

## Operating modes (detected, not picked)

Status lights from doctor — not settings you choose. Rank residual honestly:

| Light | Means | Your move (this skill) |
|-------|--------|------------------------|
| **Suggest** | Thin/new tree; contract not control plane | Finish `ark start` → re-doctor; do not skill-shop |
| **Adapt** | Contract/tree disagree or debt open | Explore + adopt/loop/contract; do not claim guarded |
| **Enforce** | Honest coverage + clean checked **edges** | Confirm gates + CI; emit dual-plan B only if residual found |
| **Enforce · leftover design work** | Imports clean; design still messy | **Primary Shape door:** explore shape-focus → dual-plan **B** → apply **one** small refactor. Empty plan A ≠ done. Never mechanical-safe B. False-done forbidden. |

- **Setup (Suggest):** no config → `ark start` (start freezes origin after config, before gates).
- **Align (Adapt):** open debt, low honesty, or false-green → explore + adopt/loop; do not claim “guarded”.
- **Guard (Enforce):** `goal.met`, solid governed%, no false-green → confirm gates; still emit dual plan B if explore found residual.
- **Guard · design-weak:** same as Enforce on edges, **plus** mandatory dual-plan B / pilot card; Incomplete? must not claim healthy finished while residual remains.

## Flow

0. **Explore pass** — decision-grade recon (see above); seed plan B.
1. **Setup if needed** — `ark start` if no `ark.config.json`. Trust `--recommend` / playbook:
   `vertical-slice-product` and `ddd-bounded-contexts` are first-class shapes (not hexagonal by default).
2. **Origin if missing** — freeze day-zero (`--report`) immediately after contract exists.
3. **Sensors** — `--plan --json`, doctor/coverage as needed.
4. **Emit dual plan** — A from plan steps (files opened); B from explore (3–5 bets).
5. **Concentrated edge?** — if one edge dominates A:
   **STOP — do not continue this skill as complete.** **STOP — concentrated edge:** rewrite `ark.config.json` **in this turn** with source evidence (do not freeze a wrong config or grind N freezes).
6. **Worktree preferred** — discardable git worktree when possible.
7. **Mechanical-safe (A only)** — kinds from the mechanical-safe table; one step, validate, rollback.
8. **Judgment (A)** — implement with full “así te lo re-soluciono” (use the deterministic `blueprint` / `judgmentBrief.blueprint` TypeScript skeleton when present for `FORBIDDEN_GLOBAL`, `CAPABILITY_VIOLATION`, `LAYER_IMPORT_VIOLATION`, `ARKORDER_*`, or `ARKRUN_DIRECT_NEW`); validate; rollback on fail.
9. **Pattern bets (B)** — apply **one** extraction-card pilot this turn; leave the rest queued. Never weaken the gate to clear B.
10. **Manifiesto** — loose business rules → Domain placement + `intentPrefixes` / intents; write config here if the path is still dishonest.
11. **Final report** — re-`--report`; evolution vs origin; A applied vs open; B proposed/deferred; gates on.
12. **Strict check** — `ark-check --strict-config` (dead preset globs are advisory; real violations still fail).
13. **Core ratchet (when green)** — if plan `goal.met` and doctor still **ADAPT** only because
    populated cores are `optional: true`, run `ark-check --ratchet-cores` then `--doctor`.
    Never ratchet while active violations remain or false-green gap is open.

## Mechanical-edit hygiene (outcome gate)

- Header injection must **merge into the existing doc comment**; the kept result has one `/**`, not stacked headers.
- Route completion or movement must **preserve the original typed `defineRoute<…>(opts, handler)` call**; reconstruct that call instead of extracting untyped opts/handler constants that drop generics or contextual typing.
- A convention-only `*-data.ts` stub is not a fix: move the real code or **leave the placeholder file uncreated**; never write `import "server-only"; export {}` as an empty naming token.
- Keep the edit only when the **previously clean file stays typecheck-clean**. Otherwise roll it back and treat the change as judgment.

## Never

- Disable rules, broaden allows, or baseline **new** debt to “finish”.
- Claim clean while judgment A steps were skipped without user decision.
- Claim ENFORCE / “done” when doctor reports `contract-false-green-io-under-application` (adopt first).
- Claim “done” solely because plan A is empty while explore/B residual remains unlisted.
- Replace host Nest/DI with the runtime kernel unasked.
- Invent `/ark-run`. Use `/ark-order` to wire one plane candidate.
- Auto-apply pattern (B) bets as if they were mechanical-safe.
- Create origin only after a long cleanup (freezes a polished “before” that never was).

## Done criteria

- Explore pass completed (decision-grade map + paths + field path or n/a + phase + B seeds).
- Dual plan emitted (A and/or B; if both empty, one-line justification with evidence no design-weak smells).
- Origin present under `.ark/reports/origin.*` (frozen this run or earlier).
- Every applied A step validated by real `ark-check`.
- Final plan `goal.met` true **or** remaining A steps listed with file-level proposals.
- Open **B / Shape opportunities** listed with success signals; report HTML paths cited when used.
- If A empty and design-weak present: B listed — **Incomplete?** must not claim full healthy stop.

## Completion contract (skill incomplete if missing)

End with **exactly** these headings (markdown `###`):

### Completion
- **Sensor:** commands/tools run
- **Opened:** real paths read (or `n/a` only if pure install/upgrade with no source analysis)
- **Result:** one-line outcome
- **Planes:** one-line split of residual **[Layer]** vs **[ArkRules]** vs **[ArkRun]** vs **[ArkOrder]** (or `n/a` if unused)
- **Compass:** top residual lenses | `n/a`
- **Handoff:** `/ark-…` / CLI / `none`
- **Incomplete?** `no` | `yes — <what is missing>`

When `doctor.productHonesty.finished` is `false`, **Incomplete? no** is disallowed. Write `yes — <pilotLoop.extractionCard.move or residual>`.

If a **STOP** handoff applies and you continued as if done, set **Incomplete?** to `yes`.
**Skill incomplete if missing** any of the bullets above.
