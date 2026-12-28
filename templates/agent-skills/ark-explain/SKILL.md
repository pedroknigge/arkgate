---
name: ark-explain
description: Explain the rules file in plain language and generate the HTML report.
---

# /ark-explain — Understand this project's architecture

**Contener · Guiar · Ordenar.** In plain words: contain the write, guide the next
step, order leftover mess. This door is **Guiar**: teach the path in plain language.
Skills never enforce — CLI / hooks / CI do.

**Not a first-run door.** Teach / HTML tour only. Session 0 → **`/ark-adopt`**.
Map → **`/ark-explore`**. Apply → **`/ark-autopilot`**.
Wire ArkRun → **`/ark-runtime`**. Wire ArkOrder → **`/ark-order`**.

The user wants to understand the architecture, a specific rule, or why the gate blocked them.

## Improvement compass (process preflight)

When doctor is available, read `doctor.improvementCompass` (or the human **Improvement compass** section).
Name 1–3 **residual** lenses in plain language before skill-shopping. Always `notAScore` — never invent
0–10 scores or Excellent/Good ranks.

**What the user should feel next:** fewer blocked AI writes, clearer folders, safer domain — then jargon.

**Anti false-done:** empty plan A + residual lenses / design-weak → **Incomplete? yes**. Green edges alone
are not “architecture finished.” A doctor green / Healthy line must name a
file, config key, or test; uncited green is unfinished.

**AI-easy architecture:** ports over concrete I/O in domain; one concern per module; golden pattern for
new files; place before write (`/ark-place` / prepare-write).

**Out of scope (honest):** scalability/performance, full app-security tooling (SAST), and full resilience
patterns are **out-of-scope** lenses — say so; do not invent Ark enforcement for them.

**Tour by lenses** (teach, not score). Prefer showcase HTML + doctor compass section when explaining residual.

## When / not when

| Use `/ark-explain` when… | Do **not** use it when… |
|--------------------------|-------------------------|
| Plain-language tour of layers/rules/report | Decision-grade recon / dual-plan → `/ark-explore` |
| “Why did the gate block me?” pedagogy | Apply fixes → `/ark-autopilot` |
| Generate / walk HTML showcase report | Fitness numbers only → `/ark-coverage`; brownfield action → `/ark-adopt` |
Your job is to **teach with this repo's real data** and leave a shareable visual artifact.

## Dual engine (mandatory)

| Engine | Role |
|--------|------|
| **Deterministic** | CLI / MCP / contract sensors — exit codes, plan kinds, coverage numbers, install status |
| **Exploratory** | You open **this** repo's real files and product surface before concluding |

The CLI is a **sensor**, never the whole job. Claiming done without the exploratory bar for this skill is **incomplete**.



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
4. Editing `arkrules/*` or applying structure fixes is **`/ark-adopt`** / **`/ark-autopilot`** (never invent `mechanical-safe`).
5. CLI helpers: `ark-check --rules-inventory --json`, doctor JSON `rulesUnderContract`, sensors emit `ARKRULE_*` / `INVARIANT_UNCOVERED` / `INVARIANT_CATALOG_EMPTY` with `evidence.arkruleId`.
6. Extras silent when off. Doctor `arkRun` / `arkOrder` is `notAScore`. Do not force extras. Wire one kernel candidate via `/ark-runtime`; one order-plane candidate via `/ark-order`. Do not invent `/ark-run`.


### Explain + ArkRules
- HTML/plain tour: section **Layers** and section **Rules under contract (ArkRules)** —
  when `arkRules` is active the showcase lists **per-layer counts**, **structure sensors**
  (id / sensor / mode), **uncovered** invariants (call them out), and a **covered sample**.
  Compact doctor names ArkRules only when the map is on; absence stays silent.
  Empty `invariants[]` on a populated Domain is residual (`INVARIANT_CATALOG_EMPTY`), not “all covered”.
  Inactive HTML map stays a short opt-in note. Counts are never a score.
- Spoken tour: name 2–4 real invariant IDs and one structure sensor from this repo’s
  `arkrules/*` (open the files — do not invent). Residual candidates → `--rules-inventory`.
- **Teach the product model (required when arkRules is active):**
  - **[Layer]** = dependency direction / purity / capabilities.
  - **[ArkRules] structure** = module-shape **heuristics** (orchestration-only, thin-adapter, …);
    enforced is not proof of Domain extraction.
  - **[ArkRules] invariants** = named business policies as **data + coverage evidence**
    (symbol/test); not a runtime engine and not a substitute for behavior tests.
  - Green edges + covered catalog ≠ elegant Shape (design-weak residual stays honest).
- Never merge Layers and ArkRules into one “architecture score.”

### Explain + extras
- Extras silent when off. If `arkRun` is on, doctor `arkRun` is `notAScore` — never a tour score. Do not force extras.
- If `arkOrder` is on, teach the valve in plain language: first freeze is `release()`; later pattern change is `proposeRelease` then `apply`; `refreshSigma` refreshes saldo; ingest returns `absorb | escalate_up | hold` plus `reasonCode`; capacity is a data pack; `ReleaseStore` is in-memory; ArkRun may carry `decisionTape`. Never `update`.

## Subagent fan-out (optional, host-dependent)

If the host supports **parallel subagents** and the task splits cleanly (e.g. multiple
dirs to sample), fan out read-only scouts; otherwise **fall back to sequential**.
Parent merges and still emits the **### Completion** contract. Never parallel-write
the same files or weaken the gate.

## Always do this first (showcase report)

1. Run the full HTML report (uses the real contract + coverage + gates):

   ```bash
   npx ark-check --root . --config ark.config.json --report ark-report.html
   ```

   Prefer the project's package-manager runner if gates already emit one
   (`pnpm … exec ark-check` / `yarn` / `npx`).

   This also maintains snapshots under **`.ark/reports/`**:
   - `origin.json` / `origin.html` — frozen **day-zero** report (`ark start`/`ark init`
     freezes this **right after** `ark.config.json`, before agent docs/CI templates)
   - `latest.json` / `latest.html` — every run
   - `history/*.json` — last ~20 machine-readable points for later tooling

   If origin already exists, the HTML includes **Evolution vs origin** (score, governed%,
   violations, files per layer). Do not delete origin unless the user explicitly wants a
   new baseline (`--reset-origin`).

2. Tell the user the path to `ark-report.html` and `.ark/reports/origin.html`.
   Mention `.ark/` should stay gitignored (Ark appends that on first report when possible).

3. **Open the report in the default browser** (mandatory when `ark-report.html` exists and
   this is a local interactive session — skip only in CI/headless or if the user said not to):

   Detect OS and run **one** simple open (best-effort; do not fail the skill if open fails):

   | OS | Command |
   |----|---------|
   | **macOS** | `open ark-report.html` |
   | **Linux** | `xdg-open ark-report.html` |
   | **Windows** | `start ark-report.html` (cmd) or `Invoke-Item ark-report.html` (PowerShell) |

   One-liner that picks the host OS (from the project root, after the report was written):

   ```bash
   # macOS / Linux / Windows (Git Bash or similar)
   case "$(uname -s 2>/dev/null || echo unknown)" in
     Darwin*) open ark-report.html ;;
     Linux*)  xdg-open ark-report.html ;;
     MINGW*|MSYS*|CYGWIN*|Windows_NT) start ark-report.html 2>/dev/null || cmd.exe /c start ark-report.html ;;
     *) open ark-report.html 2>/dev/null || xdg-open ark-report.html 2>/dev/null || true ;;
   esac
   ```

   Prefer the absolute path if the cwd is not the project root. This only opens the file in
   the **default browser** — no special flags, no browser selection.

4. Optionally also run:

   ```bash
   npx ark-check --coverage
   npx ark-check --doctor
   npx ark-check --plan
   ```

   so your spoken explanation matches the report's governed%, operating mode
   (SUGGEST / ADAPT / ENFORCE), and the plan's safe-to-auto vs decision counts.

The HTML report is the visual twin of this skill: architecture map, files per layer,
dependency direction, matrix, violations, **ArkRules under contract** (when mapped),
enforcement points, Ark fitness score, and a **Senior diagnostics** block (coupling
fan-in/out, deny density, purity surface, pattern forensics, baseline taxonomy) for
tech leads.

When explaining the **plan**, name the four `mechanical-safe` remediation kinds only
(type-only move, pure-type file relocate, `import type` of pure-type modules,
`import-type-of-type-exports` for named type exports from mixed modules; W6 port-proof inject is judgment when proof holds) — everything
else is judgment/deferred and must not be auto-applied.

**Type-edge honesty:** type-only denied edges are **placement debt** (`typeOnly` +
`failsStrict: false`) — prefer SharedTypes / owning layer; they do not fail merge like value
edges. Doctor `productHonesty` and `violations.typeEdgePolicy` must not be sold as “all done”
when residual signals remain (`physical-cohesion-residual` included).

## Spoken / written explanation

1. **Load the real contract**: `ark.config.json`, `AGENTS.md`, and—when MCP is available—
   `ark_identity` with the exact project root followed by `ark_manifest` with the same root plus
   returned project id. `ark://manifest` is compatibility-only and always
   unverified/non-authoritative.
2. **If asked generally** ("explain the architecture"), produce a guided tour:
   - Operating mode + governed% (honest: low coverage means green checks almost nothing).
   - Dual-match: exact Domain file listings under another layer glob are
     intentional. Trust doctor #1. Glob-repair #1 names this tree's overlapping
     roots, not a canned `api/**`.
   - Each major layer: name, purpose, one real file from this repo, file count if known.
   - Dependency direction in one short diagram (ASCII is fine).
   - Enforcement points that are actually on: write gate, CI, ESLint, baseline.
   - If a DI/kernel framework border exists, explain public surface vs internals.
3. **If asked about a specific rule or block**, answer with: the rule, the consequence it
   prevents, and the sanctioned fix (usually a port). If they want it fixed now:
   **STOP — do not continue this skill as complete.** **STOP — fix requested:** invoke `/ark-autopilot`.
   This skill stays read-only.
4. **If asked "what's a port/adapter/saga…"**, two sentences + this-repo example or conventional path.

## Operating rules

- Prefer generating the HTML report even when the question is narrow — then zoom the prose.
- Read-only for source code: this skill does not refactor product files (writing the report
  HTML is fine).
- Calibrate depth: one-rule questions get a paragraph; full tours get structure + report.
- Every jargon term gets a one-line plain definition on first use.
- End with:
  - the strict check from `package.json` (or `ark-check --root . --config ark.config.json --strict-config`)
  - `/ark-place` for "where does new code go?"
  - the path to `ark-report.html`
  - **open that HTML in the default browser** (step 3 above: `open` / `xdg-open` / `start`)
    if you have not already — so the user sees the showcase without hunting for the file

## Related

- Onboarding: `/ark-adopt`, `ark-check --recommend`, `node_modules/arkgate/docs/enthusiast/README.md`
- Brownfield: `/ark-adopt`, `node_modules/arkgate/docs/brownfield-adoption.md`
- Autopilot: `/ark-autopilot` after the user understands the contract

## Completion contract (skill incomplete if missing)

End with **exactly** these headings (markdown `###`):

### Completion
- **Sensor:** commands/tools run (include report + browser-open command when used)
- **Opened:** real paths read (or `n/a` only if pure install/upgrade with no source analysis)
- **Result:** one-line outcome (include `ark-report.html` path; note if browser open was attempted)
- **Planes:** one-line split of residual **[Layer]** vs **[ArkRules]** vs **[ArkRun]** vs **[ArkOrder]** (or `n/a` if unused)
- **Compass:** top residual lenses | `n/a`
- **Handoff:** `/ark-…` / CLI / `none`
- **Incomplete?** `no` | `yes — <what is missing>`

When `doctor.productHonesty.finished` is `false`, **Incomplete? no** is disallowed. Write `yes — <pilotLoop.extractionCard.move or residual>`.

Prefer **Incomplete?** `yes` if the showcase report was generated but the browser-open step was
skipped without CI/headless/user-opt-out reason.

If a **STOP** handoff applies and you continued as if done, set **Incomplete?** to `yes`.
**Skill incomplete if missing** any of the bullets above.
