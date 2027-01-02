# ArkGate — Agent Integration Guide

**Write. Check. Ship.**
**When the agent writes a bad import, the write doesn't land. The same check fails the pull request.**

Not an API Gateway. Not a folder linter. If the check is not required on the PR, the config is just documentation.

AI can build fast—and make a mess just as fast.

Keep the product easy to understand, change, and trust.

Contain what the AI may write, and in what shape. Guide you with proven patterns and one next step. Order leftover mess toward a clean tree, a little at a time.

Safer changes, fewer surprises, and extra protection only when you choose it.

That is **Contener · Guiar · Ordenar**. Skills and projections never enforce.

This guide is the **develop** reference for agents and codegen: write hooks, advisory MCP tools, CI, and `/ark-*` skills. Product path: [use.md](use.md) · Integration overview: [develop.md](develop.md) · Docs hub: [README.md](README.md) · host matrix: [README](../README.md#host-enforcement-support) — the local/CI split is a deliberate trade-off, not a gap: local hooks are best-effort, required CI owns correctness · voice: [product-voice.md](product-voice.md) · TS boundary: [typescript-support.md](typescript-support.md). CLI names: prefer **`arkgate` / `arkgate-check` / `arkgate-mcp`**; aliases `ark` / `ark-check` / `ark-mcp` work for one major.

## Default path (4.0.0)

```text
ark start → ark start --apply → ark-check --doctor
  day to day: compact router / write hook + ark-check
  guided work: install skill pack → /ark-autopilot
```

`arkgate-check --doctor` shows what is wrong + what to do first. Full `/ark-*` skills are expert depth:

```bash
npx ark-check --install-agent-gates --skills-only --force
```

After the pin moves, a stale `.agents/skills` catalog is fine — doctor warns and the next action is the same skills-only refresh, not a gate rewrite.

### Write-path honesty

Claude/Grok/Antigravity/Cursor can hard-block listed PreToolUse ops when installed and trusted; Codex CLI/Desktop can hard-block a complete `apply_patch` via a trusted `.codex/hooks.json`. Hosted tools, shell/direct writes, incomplete patch reconstruction, and OpenCode remain CI-backed or advisory. Write-gate order: host pre-hook first; then the CLI (`ark preflight`, `ark-check --strict`). The Ark MCP server is [optional](ai-gates.md#optional-mcp-server) and not registered by default. A turn-end hook checks the work tree against the start of the session, and a best-effort pre-shell hook warns about shell writes; neither is a write boundary ([details](ai-gates.md#session-start-turn-end-and-shell-writes-every-host)). For every host the repository-wide hard boundary is a **required GitHub status context** running `arkgate-check --strict-merge`. Details: [ai-gates.md](ai-gates.md). Pair **`ark status --json`** with **`ark-check --doctor`** (`doctor.writePath`).

**MCP project identity (4.2.0):** when the optional MCP server is registered, before trusting project-specific MCP evidence, call `ark_identity` with `project.expectedRoot` = the exact absolute project root; reuse root + returned `projectIdentity.projectId` on every later call. Only `binding.status: "matched"` with `authoritative: true` is authoritative.

### Session recipe (agent turn) {#session-recipe-agent-turn}

1. **Bind identity** — `ark status --json --expected-root <exact absolute root>`. If the optional MCP server is registered, call `ark_identity` with that root first. Only `matched` + `authoritative` counts.
2. **Read status** — `ark status --json` (or MCP `ark_status`): identity, activation, last check, next action.
3. **Act** — address residual / next action / stable `findingRef`. Never invent green residual lenses.
4. **Doctor when compass mode is not `full`** — run `ark-check --doctor --json` before treating residual as complete.
5. **Report ArkGate defects upstream (human confirms first)** — `arkgate report` drafts an issue for `pedroknigge/arkgate`; submit only with `--submit --i-confirm-submit` or a TTY confirmation. Never auto-file; never file on the consumer repo.

```bash
npx ark status --json --expected-root /abs/project/root
npx ark-check --doctor --json      # full residual map
npx ark report                     # draft only
```

`--doctor --json` is a stable envelope (4.6.5+). A green line names a file, config key, or test — uncited green is not honest. Hook green is not tree green.

### Multi-project MCP and upgrade honesty (4.5.6)

One checkout = one `project.expectedRoot`. If you registered the optional MCP server, restart it after `npm install arkgate@…` — stale processes return `PROCESS_PACKAGE_STALE` / `processPackageMismatch` until restart. Upgrade each package that pins arkgate. Skills: `skillDrift` + optional `--refresh-skills`; customized bodies are never silently overwritten. `start`, `init`, and `--install-agent-gates` write `ark.managed.json` (`"origin": "install"`): the hashes of the files that Ark wrote. Commit it. A file that still has its hash updates with no flag; a file that you changed stays, and the preview prints `ark upgrade --accept-path <file>` to replace that one file. A recorded file that you deleted is not created again without your consent. Installs of 4.8.24 to 4.10.2 (with Bun: 4.9.5 to 4.10.2) have no record: the upgrade knows the files that these releases wrote, and updates them when they have no edit. For any other file without a record it says that it cannot prove that the file has no edits, and the file stays.

```bash
npx arkgate upgrade --json          # skillDrift, whatsNew, hostSelection
npx arkgate upgrade --apply         # package and files in one command
```

| Exit | Meaning of `ark upgrade --apply` |
|------|----------------------------------|
| `0` | Applied and green, or nothing to do |
| `1` | Error, or the check gave no verdict |
| `2` | A deleted file, or a hook file that still starts an older version, waits for your consent. The other files are written |
| `3` | Applied, and the architecture check is red |
| `4` | The package is updated, the project files are not: a file that an earlier upgrade recorded has your edits and a new template. Read the preview, then run the printed `Next:` command |
| `5` | Nothing else is wrong, but a hook command of the project fails. The managed files are up to date |

- A file that you edited stays, and the output names it. It does not stop the other files, and the exit is still `0`. The preview command that replaces it is printed too.
- In an `AGENTS.md` that ArkGate generated, your own lines stay. When a release changes only the Ark block or the version there, the upgrade writes the block and asks nothing.
- A host file that is not JSON (for example, it has a comment) stays, and the output says which line is the problem. No option replaces it, because your other settings are in it. A byte order mark is no problem, and it stays.
- In an instruction file of the project (`AGENTS.md`, `CLAUDE.md`), only the Ark block is brought up to date. A block with your edits stays.
- **Your own hook launcher stays.** A hook command with an Ark mode flag (`--hook`, `--session-context`, `--shell-hook`, `--stop-hook`) is an Ark hook when `arkgate-mcp` starts it, or when it also has `--config …ark.config.json`, `--hook-repair`, `--fail-on-new-smells`, or `--root-env`. Then it does not matter what starts it. A hook with only `--hook --root .` is a hook of yours: Ark leaves it alone. The upgrade keeps your launch text byte for byte and adds only a missing `--format`. A new session hook starts in the same way; a new shell or turn-end hook uses the generated launcher, because it must not block when it cannot start. Each host file can have its own launcher. An install, also with `--force`, keeps the gate of each other package or contract in the file. A launch text that ArkGate generated (the `node -e "…" arkgate-mcp` direct start, `npx`, `npm exec`, `pnpm exec`, `yarn`, `bunx`, or `node …/node_modules/arkgate/bin/ark-mcp.mjs`) moves to the newest generated one.
- After the files are written, the upgrade starts each different hook launcher one time in `--session-context` mode, in the directory and with the variables that its host gives it (Antigravity starts in `.agents/`). If one fails, it prints the command, the exit code, the error line, and what this does in each host: the write gate is off (`writeGateOff` in `hookLaunchers`), or the host denies each write (`writesDenied`: `failClosed` in Cursor and Grok Build, or exit 2). If the contract does not parse, the output says so and does not blame the launcher. The doctor and a preview do not run project code.
- With `--json`, an error is JSON too: `{ "outcome": "error", "applied": false, "error", "nextCommand" }`.
- The result and the next action are the last lines. Suggestions list only what is new since your previous version; `--verbose` or `--json` lists all.
- The CLI that you have now runs the first step. When you start from 4.10.2 or older, it stops after the package step with a preview (exit `0`): run the command in its last line.

If `postUpgrade.verdict` is `red`, stop: report `failing` and `behaviorChanges`; do not edit tests, titles, or config in that turn. If it is `error`, the check itself did not finish (`postUpgrade.error` says why): that is a tool error, not a rule failure. Run `arkgate-check --strict-merge` to get the verdict.

### Two-axis done recipe

Architecture residual (`ark status` / doctor / compass) and feature/ticket residual (user brief, PR, tracker) are **separate axes** — never collapse them. **Enforce green ≠ feature done**; axis 2 is never a package LLM verdict.

### Improvement compass (doctor + status)

Doctor projects residual architecture work as a closed set of **lenses** (`doctor.improvementCompass`). Always `notAScore: true`; never feeds `valid`, strict-merge exit, or plan `goal.met`. Status projects a thin copy with honest **`improvementCompass.mode`**: `full` | `subset` | `unavailable` — incomplete facts never render as green residual.

### Unified status snapshot (4.3+)

```bash
npx ark status --json [--expected-root /abs/project/root]
```

Invalid config → `contract: { valid: false, errors }` + next action `fix-config`. MCP parity tool: **`ark_status`**; schema `arkgate/schema/status-manifest`; **not a score**.

**Stable finding refs (4.3):** every factory-emitted diagnostic carries `findingRef`, `targetKey` (baseline-compatible freeze identity), and `docsCodePath` (`docs/diagnostics.md#RULE_ID`). Schema: `arkgate/schema/analysis-result` **1.5**.

**Version-matched agent projection:** `npx ark agents-md [--write|--check|--stdout]` embeds a managed, non-authoritative AGENTS.md block stamped with the installed version, and points `CLAUDE.md` at it. The compact router keeps its selected host. **Agent Skills packaging:** the same closed catalog ships under `templates/agent-skills/<name>/SKILL.md` for the `npx skills` channel — see [Install skills](#install-skills-ark-and-ecosystem).

## Architecture playbook and `ark-check --recommend`

Read the **tool-agnostic application shape**, not a vendor label: `templates/architecture-playbook.json` maps twelve archetypes to named presets, phased 11-layer adoption, and anti-patterns. Scoring is deterministic and source/graph-first; all playbook prose is English (`locale: "en"`).

### Terminal

```bash
npx ark-check --recommend [--json]
```

Exit 0; prints archetype, preset, `confidence`, `runnerUp`, `why`, `evidence`, `adoptInOrder.phase1`, `firstCommand`, `checkCommand`. Close shapes or projected coverage < 90% set `requiresConfirmation: true`. JSON is the contract for MCP `ark_recommend` and `/ark-adopt`.

### Terminal onboarding (Phase B) {#terminal-onboarding-phase-b}

```bash
npx ark start --yes               # read-only preview: shape → contract → host → CI
npx ark start --yes --apply       # apply the previewed compact setup
npx ark init --baseline --yes     # brownfield: freeze existing debt + wire --baseline in CI
npx ark-check --doctor            # what is wrong + what to do first
```

Non-interactive shape: `npx ark init --archetype crud-product --yes`; also `--watch`, `--ratchet-cores`, `--report beginner.html --beginner`.

**Package pin:** `start`/`init` pin `arkgate` in `devDependencies` before writing CI and hooks; without a pin, generated commands run `npx -y -p arkgate@<exact version> <bin>` and `--doctor` leads with `PACKAGE_PIN_ABSENT`. `--report` applies the committed baseline by default (never under `--strict`/`--strict-merge`). `--ratchet-cores` flips populated core layers to `optional: false` once the raw graph is clean and governed coverage ≥ 50%. `ark start --remove-host <host>` previews removal of the Ark files and Ark hook entries of that host, and takes the host out of the compact `AGENTS.md`; your text and edited files stay. A second `ark start --apply` without `--force` also keeps your text in `AGENTS.md`: it changes only the Ark block and the lines that name the host. Without `--tools` and without a detected host it keeps the host that `AGENTS.md` names.

**Five doors:** `/ark-adopt` (session 0) · `/ark-place` (place **and write**) · `/ark-autopilot` (plan A + one Shape refactor) · `/ark-explore` (map, no apply) · `/ark-upgrade` (preview then apply). Extras: `/ark-runtime` (ArkRun), **`/ark-order`** (ArkOrder). The old redirect names are retired.

**Team parliament:** feature work must not edit `ark.config.json` / `arkrules/*` / `.ark-baseline.json`; prefer `ark-check --local --base <ref>` locally, `--strict-merge` in CI.

**Doctor advisory surfaces (all `notAScore`, never gate inputs):** `designFitness` / `designSmells[].outcome` with a post-green pilot path; `contractHealth` meta-lint (acks in `.ark/contract-smell-acks.json`); opt-in capability walls; `ambientState` acks; `physicalCohesion` / `reshapePilot` cards; `governanceWeight` band. Never claim finished while `doctor.productHonesty.finished` is false.

### Deploy-path quality (lint/types before the host build)

Ark does not reimplement ESLint. Doctor detects, from framework signals, missing lint/typecheck scripts and CI steps (`deploy-path-lint-script-missing`, `deploy-path-lint-not-in-ci`, `deploy-path-typecheck-script-missing`, `deploy-path-typecheck-not-in-ci`). Pre-merge order: `lint` → `typecheck` → `arkgate-check` → `build`.

### Empty scope, include roots, and contract adopt

When `include` matches zero TS/JS files, that is **not done** (`goal.emptyScope`): a plain or `--strict` check **exits 1 with `ANALYSIS_COVERS_NO_FILES`** rather than passing vacuously. A genuine greenfield repo still passes so `ark init` can land a contract. `--plan`/`--coverage`/`--doctor` exit 0 and report `empty-scope` — do not gate CI on a report mode. Ark governs TypeScript/JS only.

```bash
npx ark-check --suggest-include --json    # workspaces + nested package.json+TS roots
npx ark-check --adopt-contract --write    # expand include + UI patterns (no rule weakening)
npx ark-check --coverage
```

### Which rules can be enforced (`--sensors`, `--promote`) {#which-rules-can-be-enforced---sensors---promote}

Both surfaces are read-only and project the declarations the gate reads.

```bash
npx ark-check --sensors [--json]              # the map: what can ever be enforced
npx ark-check --promote [--json]              # the price: what enforcing would cost, one run
npx ark-check --promote <ruleId> --apply      # write mode "enforced" into that rule's own file
```

`--sensors` lists every sensor (ArkRules, ArkRun, ArkOrder) with plane, tier, and enforceability. Only the ArkRules plane is promoted per rule; ArkRun/ArkOrder switch by plane-level `mode`. Promotion blockers, named when they fire: `tier-2-advisory-only`, `no-structure-teeth`, `no-coverage-evidence`, `probe-survived` (see [Probe an invariant](#probe-an-invariant)). Exit 0 on a report; **2** when the contract or ArkRules references will not load.

`--promote` prices **every** declared rule from findings already in the run (`<sourceFile>#<ruleId>`). An unmeasured price is never printed: incomplete analysis is a floor, and below the classification floor an enforced finding demotes to a warning (`wouldBlock: 0`). `--apply` needs one named rule id, refuses bulk or ambiguous ids. Exit 0 preview/success, 1 unknown id or refused write, 2 bad arguments.

### Probe an invariant {#probe-an-invariant}

A test title that names an invariant proves the test exists, not that it would fail if the rule broke.

```bash
npx arkgate-check --probe-invariants[=INV-ID] [--write] [--runner vitest]
```

For each invariant with a `coverage.symbol`, it copies the project to a temp folder and runs only the covering tests with your own runner: unchanged must pass; file-throwing must fail (else `inconclusive`); symbol-throwing must fail (else `not-reached`); up to three small mutations must each fail (else `survived`). Rows read `killed`, `survived`, `not-reached`, `inconclusive`, `unprobeable`. Not a score; your files are never changed. A fresh `survived`/`not-reached` row makes `--promote` and policy delta refuse that invariant. Never runs from the write hook, MCP, ESLint, CI, or `--strict-merge`. Exit 0 clean, 1 survived/not-reached, 2 could not run.

### Literal path drift after a rename (`--path-drift`)

A repo path inside a string or comment is invisible to `tsc` and ESLint; a rename compiles green and the reference lies.

```bash
npx ark-check --path-drift --base-ref origin/main [--write] [--all]
```

**Anchored** (default): the path is gone and one rename in `git diff --find-renames` explains where it went; findings carry a replacement in the author's own form. **Unanchored** (`--all`): unresolvable path-shaped literals — advisory, never written. Exit `0` clean · `1` anchored drift remains · `2` could not run (never a green tick). `--write` refuses and names it (`symlink`, `hard-link`, `not-utf8`, `token-moved`, `outside-root`). Scope is wider than the TS gate (`.ts .js .css .json .md` …).

### Files nothing imports

Orphan modules are read from import edges the check already resolved — no second analysis, never a verdict input.

```bash
npx arkgate-check --doctor [--all] [--json]   # doctor.orphanModules
```

A file is listed only when no governed file, test, script, or known entry point imports it (`package.json`, CI steps, framework conventions, `.ark/entry-points.json`). Dynamic/unresolved possibilities mark the section `partial` — read those before deleting. Delete one file at a time through the write gate.

### Copies across a wall

```bash
npx arkgate-check --doctor --all [--json]   # doctor.crossWallDuplication
```

A copy is listed only when its two files sit on two sides of an enforced wall (two slices / two layers); copies inside one slice are counted, never listed. The suggested home comes from your `sharedRoots`, `childSlices.commonFolders`, or the lower layer. Tests, `.d.ts`, generated files, and files over 256 KB are never read.

### Presets, cycles, generated files

- Presets: `hexagonal` / `layered` / `feature-sliced` / `monorepo` / `ui-surface` / `vertical-slice` / `ddd-bounded-contexts` / `vite-vercel-spa`.
- `cyclePolicy`: `strict` (default; value cycles fail) · `soft`/`framework-soft` (warnings) · `off`. Type-only edges never form cycles.
- Codegen paths `**/*.gen.ts(x)` / `**/*.generated.ts(x)` are not scanned (`excludeGenerated: false` overrides).

### MCP `ark_recommend` and `/ark-adopt` (Phase C)

`ark-mcp` exposes **`ark_recommend`** — same JSON as `ark-check --recommend --json`. Run that command (or `/ark-adopt`; or the tool, when the optional server is registered) before generating structure on greenfield or early-adoption repos. `--session-context` appends a one-line enthusiast hint when coverage is low.

### Adoption plan artifact, policy packs, enthusiast track

```bash
npx ark-check --recommend --write-plan        # ark-adoption-plan.json (optional commit; never weakens the gate)
npx ark-check --list-policy-packs
npx ark-check --apply-policy-pack enthusiast-hexagonal   # or layered, feature-sliced, monorepo
```

Diátaxis pages for the full enthusiast path: [docs/enthusiast/](enthusiast/README.md).

### Agent workflow (before codegen)

**Default path first:** `ark start` → `ark start --apply` → `ark-check --doctor`. Do action #1; do not skill-shop around it. Greenfield depth (only when doctor or a thin tree points here): `ark-check --recommend --json` → scaffold only `adoptInOrder.phase1` → `ark init --archetype <id> --yes` → optional `--write-plan` and gallery starter → `/ark-place` per file → re-check with `--doctor`, then `--strict`.

### Golden pattern for new code (Q03)

Optional `.ark/golden-pattern.json` (`name`, `norm`, `newCodeHome`, `examplePath`) records the **one** layout style for *new* files. Advisory only: never a gate, never clears design-weak; malformed → `invalid: true`. Legacy paths stay migrate-on-touch.

### Write protocol (2.10+ / Track W)

| Surface | Role |
|---------|------|
| MCP **`ark_prepare_write`** | Place + constrain + validate + optional `autoPatch` + `judgmentBrief` in one call |
| MCP **`ark_prepare_change`** / CLI **`ark preflight --changes <file> --json`** | Atomic verdict for one complete batch; never writes |
| Write-gate **`autoPatch`** | Mechanical-safe **import type** rewrites only; discarded unless post-patch lexical validation passes |
| PreToolUse **`--hook-repair`** | On deny: `ARK_REPAIR_JSON` on stderr; the write stays denied |
| Design delta | `--fail-on-new-smells --base-ref <ref>` blocks only new/worsened supported smells; a base file that no scan reads (a test, an excluded path, a path outside `include`) does not count as the old place of a rule; missing base fails closed; a base commit without a contract (adoption) is skipped with a note |

Single-file surfaces are named **lexical compatibility surfaces**: `lexicalValid` yes, `valid:false` until complete-candidate preflight. The strict gate remains the merge boundary. Do not invent layers outside the 11-layer profile or named presets — classify `utils/`, `lib/` via `/ark-adopt`. Brownfield: `/ark-adopt` + [brownfield-adoption.md](brownfield-adoption.md).

## Supported agent hosts

Day zero is the compact path from `ark start` — router + write path + CI plan, not the full skill pack.

```bash
npx arkgate-check --install-agent-gates --tools claude,cursor,codex,grok,antigravity,opencode,fx
```

| Host | Hook paths (+ registration with `--with-mcp`) | Skills path |
|------|------------------|-------------|
| Claude Code | `.claude/settings.json` (+ `.mcp.json`) | Adapter `.claude/skills/` → `.agents/skills/`; home adapter under `~/.claude/skills` |
| Cursor | `.cursor/hooks.json`, `.cursor/rules/ark.mdc` (+ `.cursor/mcp.json`) | Repo `.agents/skills/` |
| OpenAI Codex | `.codex/hooks.json` (+ `.codex/config.toml`, not runtime-active until restart + identity match) | Repo `.agents/skills/`; home `~/.agents/skills` |
| Grok Build | `.grok/hooks/ark-write-gate.json` (+ `.grok/config.toml`) | Repo `.agents/skills/`; home `~/.agents/skills` |
| Antigravity | `.agents/hooks.json` (+ `.agents/mcp_config.json`) | Repo `.agents/skills/`; home `~/.agents/skills` |
| OpenCode | No hook: CLI + CI (+ `opencode.json`, advisory) | Repo `.agents/skills/` |
| fx | No hook on stable: CLI + CI (+ `.mcp.json` command array, advisory) | Repo `.agents/skills/`; home `~/.agents/skills` |

A path reference, not a guarantee table — full setups: [ai-gates.md](ai-gates.md). Repo catalogs stay pinned and isolated; shared **home** catalogs are the machine floor (latest additive, never downgrade). Absent home trees are normal — doctor stays quiet.

### Install skills — Ark and ecosystem {#install-skills-ark-and-ecosystem}

**Closed catalog** (`ARK_SKILL_NAMES`): first-class doors only. The *set* must exercise Layers + ArkRules + ArkRun + ArkOrder and route (when / not when / handoff). First-class **`/ark-order`**; the ACS05 freeze was opened for that door ([ADR 0036](adr/0036-skill-catalog-product-capacity.md)); Domain still closes the list — add a name only with a live ROADMAP item. Filter: **Contener · Guiar · Ordenar**. Skills never decide pass/fail.

Copy-paste agent prompt first:

```text
Install ArkGate skills with one real copy per skill in .agents/skills. Claude Code gets a symlink adapter only. Do not write .fx/skills, .grok/skills, or other host skill folders. Then run: npx arkgate-check --install-agent-gates --skills-only --force && npx arkgate skills doctor
```

Then per-platform commands:

```bash
npx ark-check --install-agent-gates --skills-only --force      # Ark expert pack
npx skills add ./node_modules/arkgate/templates/agent-skills   # ecosystem
npx arkgate skills doctor                                     # list duplicates (dry run)
npx arkgate skills doctor --fix                               # move owned leftovers to trash
```

Trash lives at `~/.agents/.skill-trash/<YYYYmmdd-HHMMSS>/` (project: `.agents/.skill-trash/…`). Restore by moving a folder back to its original path.

Two channels: **Ark install** (`--install-agent-gates`: catalogs + hooks/CI, MCP only with `--with-mcp`) and the **Agent Skills ecosystem** (`npx skills add`). Authoring source: flat `templates/skills/<name>.md`; generated 1:1 package root `templates/agent-skills/<name>/SKILL.md`; drift guard `npm run check:agent-skills`.

First-class names: `ark-adopt`, `ark-autopilot`, `ark-coverage`, `ark-explain`, `ark-explore`, `ark-order`, `ark-place`, `ark-runtime`, `ark-upgrade`. The old redirect names (`ark-architect`, `ark-contract`, `ark-fix`, `ark-loop`, `ark-think`) are retired. Root API: `ARK_SKILL_NAMES` / `ARK_FIRST_CLASS_SKILL_NAMES` / `validateAgentSkillsPackage`.

## ArkRun kernel: contract discovery

The **ArkRun** kernel (`arkgate/runtime`) is **experimental** and not required for static gate adoption; from 4.8.0 (ADR 0031) it lives in the same `arkgate` tarball. `@arkgate/runtime` is **retired** — do not install it for new work. Prefer `createStrictArkKernel()`; each call creates an isolated instance.

```ts
import { createStrictArkKernel } from 'arkgate/runtime';

const ark = createStrictArkKernel();
const contract = ark.manifest().toJSON();
```

Read `contract` and `ark.observability.report()` before generating or modifying code. Package surface policy: [package-surface.md](package-surface.md).

## Naming Conventions

Prefix = layer: `Domain.*`, `Application.*`, `Adapter.Persistence.*` / `Adapter.Integration.*`, `Workflow.*` / `Job.*`, `Presentation.*` / `Reporting.*`, plus `Metadata.*`, `Security.*`, `Audit.*`, `Observability.*`, `Kernel.*`. Declare relationships at definition time.

Strict kernels enforce the **observed** producer→event layer flow at publish time (`enforceObservedLayerFlow: 'hard'` default; violations throw `ObservedLayerFlowViolationError` before delivery). Layers map to intents via `layers[].intentPrefixes`; `peerIsolation` walls are not evaluated at runtime.

Published events need a registered source intent and a matching event contract. Prefer `ark.publisher(sourceIntent).publish(...)` — it stamps `metadata.source` and rejects overrides. Interceptors must be **add-only**.

## Code Generation Validation

Use `createAICodeGate()` for early lexical feedback, then complete-candidate preflight:

```ts
const gate = createAICodeGate({ intents: registry.list(), enforceIntentAllowlist: true, typescript: ts });
const result = gate.validate(generatedSource, { filePath, agentId, layer });
// result.lexicalValid: one-file verdict. result.valid stays false until preflight + strict check.
```

Passing the `typescript` module enables AST/symbol checks (dependencies, forbidden globals, raw publish calls, missing `metadata.source`, source-layer mismatches). Violation codes include `LAYER_IMPORT_VIOLATION`, `FORBIDDEN_GLOBAL`, `RAW_EVENT_PUBLISH`, `PUBLISH_MISSING_SOURCE`, `PUBLISH_SOURCE_LAYER_MISMATCH`, `FORBIDDEN_*`, `UNKNOWN_INTENT`. **Full catalog:** every public `ruleId` with why/fix anchors lives in [diagnostics.md](diagnostics.md) (`#RULE_ID` anchors) and root API `DIAGNOSTIC_CATALOG`. Never invent free-form rule ids.

### Monorepo, Nest, aliases, peer isolation

- **Turborepo/Nx:** `ark init --preset monorepo`; conventional roots (`apps/`, `packages/`, `libs/`) are the include fallback; layers match by folder **name** across packages. Ark does not reimplement the Nx graph.
- **Nest:** prefer `hexagonal` with filename overlays; literal `src/contexts/*` bounded contexts → `ddd-bounded-contexts`.
- **Clean/Onion:** aliases of `hexagonal`.
- **Peer isolation:** same-layer is always allowed unless a rule sets `peerIsolation: true` + `allowed: false`, which denies only importer/importee pairs resolving to **different slice ids** (fail-closed: unclassifiable → deny). `sliceFolders` / `sliceIdentity` name slices; `childSlices` adds a second wall; `sharedRoots` and `allowedCrossSlice` declare shared roots and directed edges on purpose. Fixes are **judgment**, never mechanical-safe.

```bash
npx ark-check --init                       # generate config from the actual layout
npx ark-check --print-config eleven-layer  # full template
```

`ark-check` resolves relative, alias, package/workspace, `import =`, `import()` and `require()` edges plus intent/prefix evidence (nearest `tsconfig.json` unless `--tsconfig`). Intent-prefix checks apply only at declared intent-reference sites — real event/saga string refs still fail closed. Partial analysis forces `goal.met`/`valid`/`ok` false (strict exit 1; unavailable exit 2).

Use the optional ESLint plugin for fast local feedback aligned with CI (`arkgate/eslint` → `configs.recommended`): `ark/no-domain-infra-imports`, `ark/no-forbidden-globals`, `ark/no-denied-capabilities`, ArkRun/ArkOrder extras, `ark/arkrules-structure`, `ark/no-raw-event-publish`, `ark/require-publish-source`; advisory findings ride warn-level `ark/architecture-advisory`. An invalid contract is one `configInvalid` error per file, not a crash. See [ai-gates.md](ai-gates.md).

## Runtime Observability

```ts
const bus = createEventBus({ maxHistorySize: 1000, auditTrail, traceSinks });
const trace = bus.getTrace();   // event.published, policy.hardViolation, handler.error, …
```

`ark.observability.report()` compares declared productions with observed flows — `observedButUndeclared` is the high-signal review queue. For tests, `createArkTestHarness(ark)` inspects events, traces, audit, outbox, and snapshots without private internals.

## Extension Points (External Layers)

Implement in **external** packages, not the Ark core: `AIGateExtension` (AST analyzers), `Policy` / `LayerFlowRule`, `WorkflowStore`, `ReadModelStore`, `AuditStore`, `EventBufferStore` (durable stores), `EventInterceptor` (add-only enrichment).

## Ports and Adapters

Prefer ports with explicit ownership and allowlists:

```ts
const PaymentGateway = definePort<PaymentGatewayPort>('PaymentGateway', {
  ownerLayer: 'ApplicationOrchestration',
  allowedAdapters: ['Adapter.Integration.StripePaymentGateway'],
});
createAdapter(PaymentGateway, stripeAdapter, { layer: 'IntegrationAdapters', requiredKeys: ['charge'] });
```

`createAdapter` rejects names/intents not in `allowedAdapters`. PresentationAdapters, IntegrationAdapters, and BackgroundJobsScheduling are **boundary-only on purpose**: Ark governs what they may import and publish; it does not replace your web framework, HTTP clients, or scheduler.

## Write-Path Gate (MCP) {#write-path-gate-mcp}

`arkgate-mcp` / `ark-mcp` exposes ArkGate over MCP (JSON-RPC over stdio; prefers a usable project TypeScript API, else exact `typescript-ark-host@6.0.3`) so an agent can ask for the contract and a verdict. The server is optional: installs register it only with [`--with-mcp`](ai-gates.md#optional-mcp-server), and the CLI gives the same answers. `arkgate mcp` starts the same server. Without `--config` it reads `ark.config.json` when present and still starts in a fresh project; an explicit missing `--config` exits 1.

1. **Identity handshake** — call `ark_identity` with `{ project: { expectedRoot: "/absolute/exact-project-root" } }`; reuse root + returned `projectIdentity.projectId` as `project.expectedProjectId` on later calls.
2. **`ark_manifest`** — authoritative contract discovery after the handshake. The `ark://manifest` resource is compatibility only — always `unverified`, never a verdict input.

Thirteen tools, every one accepting additive `project: { expectedRoot, expectedProjectId? }`: `ark_identity`, `ark_manifest`, `validate_code` (single-file lexical; always partial until preflight), `ark_check` (`verdict.overallOk` is the combined fact), `ark_policy_delta` (classify a contract transition; never edits; weakening needs `adrPath`), `ark_coverage`, `ark_place` (fail-closed home + constraints), `ark_prepare_write` (placement + validation + patch + `judgmentBrief`), `ark_prepare_change` (atomic batch preflight; never writes), `ark_recommend`, `ark_suggest_include`, `ark_rules_inventory`, `ark_status`. Never a score.

Every project-bound response carries the identity envelope (`projectId` stable across restarts). The contract is loaded once at startup: after it changes on disk, every tool except `ark_identity` returns `CONTRACT_STALE` until restart. Binding states: `matched` (authoritative), `unverified`, `mismatch`. `verdict.overallOk` is true only when binding is matched, analysis complete, graph valid, coverage complete, and both write and merge gates active.

For hook enforcement, `ark-mcp --hook` reads a PreToolUse payload from stdin and exits `2` with violations on stderr to block the write (`0` to allow). For an Antigravity payload the deny is JSON on stdout with exit `0`, because that host ignores the decision of a hook that fails. `--session-context`, `--stop-hook`, and `--shell-hook` take `--format <host>` and answer in the shape of that host. When the turn-end hook holds you, do its one next step; do not weaken the contract. MCP registration alone is advisory on every host — the agent must call the tool. Decision rationale: [ADR 0017](adr/0017-mcp-project-identity-binding.md).

## ArkRun kernel workflow (not the default path)

For adopters who **opt into** the experimental kernel. Default remains `ark start` → doctor → compact router.

1. **Read** `ark.manifest().toJSON()`
2. **Generate** from registered intents, profiles, metadata, projections, workflows
3. **Inspect snippets** with `createAICodeGate().validate()` (lexical, partial)
4. **Validate the complete candidate** with `ark_prepare_change` or `ark-check --strict`
5. **Lint** with `arkgate/eslint` recommended rules
6. **Wire** relationships via `registry.define(..., { dependsOn, produces })`
7. **Register** event contracts before publishing in strict mode
8. **Observe** via `bus.getTrace()`, `auditTrail.query()`, outbox records, projection checkpoints, `ark.observability.report()`
9. **Optional loopback inspector** via `ark.startInspector()` — JSON facts only

### Dev inspector queue endpoints and dashboard bins

`startInspector()` binds loopback only, answers only loopback `Host` names, refuses production, and serves `GET /snapshot` (also `/`), `GET /events` (SSE), `GET /graph`, `GET /outbox` (row summaries, **no event payloads**), `GET /workflows`. Dual bins **`ark-dashboard` / `arkgate-dashboard`** poll `--url` on `--interval`; the inspector binds a random port unless `{ port }` is passed — set `ARK_DASHBOARD_URL`.

The in-memory event buffer is capped at `maxHistorySize` (default 1000); local deliveries are marked `dispatched`, so `/outbox` shows real backlog only. A failed broker handoff records `event.handoffFailed`; an injected `eventBuffer` stays relay-owned. Presentation stays in Tooling (`bin/`); do not couple a TUI into `src/kernel`.
