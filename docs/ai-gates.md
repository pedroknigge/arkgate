# Gating AI Agents with ArkGate

**Write. Check. Ship.**
**When the agent writes a bad import, the write doesn’t land. The same check fails the pull request.**

Not an API Gateway. Not a folder linter. If the check is not required on the PR, the config
is just documentation.

AI can build fast—and make a mess just as fast.

Keep the product easy to understand, change, and trust.

Contain what the AI may write, and in what shape. Guide you with proven patterns and one next step. Order leftover mess toward a clean tree, a little at a time.

Safer changes, fewer surprises, and extra protection only when you choose it.

That is **Contener · Guiar · Ordenar**.

This page is host install depth (hooks / MCP / CI).

This page is **develop** depth (install hooks/MCP/CI per host). Product path: [use.md](use.md) ·
overview: [develop.md](develop.md) · hub: [README.md](README.md).

### Host write honesty (fail-closed)

| Host | Write-time boundary | Hard merge boundary |
|------|---------------------|---------------------|
| **Claude Code** | Hard PreToolUse for listed ops when installed + trusted + (for `hard:true`) runtime-observed | Required `arkgate-check --strict-merge` status |
| **Grok Build** | Hard PreToolUse for listed ops when installed + trusted + `failClosed` + (for `hard:true`) runtime-observed | Required `arkgate-check --strict-merge` status |
| **Google Antigravity** | Hard PreToolUse for listed write tools when installed + trusted + (for `hard:true`) runtime-observed | Required `arkgate-check --strict-merge` status |
| **Cursor** | Hard preToolUse for Write/StrReplace when installed + trusted + `failClosed` + runtime-observed | Required CI status (same check) |
| **OpenAI Codex** | Hard PreToolUse for complete local `apply_patch` in CLI/Desktop when installed + trusted + runtime-observed | Required CI status (same check) |
| **OpenCode** | **Advisory / best-effort** (MCP + optional experimental plugin) — **not** a hard boundary | Required CI status (same check) |

On Claude Code, Grok Build, Google Antigravity, Cursor, and Codex, an installed and trusted
PreToolUse hook can block the listed local operation before it lands on disk. Codex’s claim is
intentionally narrow: Ark must reconstruct the complete `apply_patch`, and a fresh hook invocation
must prove the operation. Current Codex CLI and local ChatGPT Desktop/App Server send the patch in
`tool_input.command`; hosted tools, specialized opt-out paths, shell/direct writes, and incomplete
patches remain outside that local claim. OpenCode `tool.execute.before` plugins have known subagent
bypass holes. Two inputs are refused fail-closed on every host: a host-truncated `tool_input`
(`toolInputTruncated` → `WRITE_GATE_INPUT_TRUNCATED` — a fragment can hide the denied edge), and a
fall-through to a stale global `arkgate-mcp` whose version does not satisfy the project's pin in a
worktree without a local install (`WRITE_GATE_STALE_GLOBAL`). See
the [canonical host support matrix](../README.md#host-enforcement-support) before installing. The
advisory-local / hard-CI split is a deliberate trade-off: local surfaces optimize feedback speed,
while a required merge status is the one boundary a repository can make every write path share.
Prefer fail-closed honesty over fake hard guarantees on advisory hosts.

**Write-gate order:** install and trust the host pre-hook first (hard when the host
can do it). MCP `ark_prepare_write` is fallback when that path is missing or
fail-open. OpenCode is MCP-only. Required CI is always the merge line.

Everything below uses the same `ark.config.json` as `arkgate-check` / `ark-check` (CI) — one
rules file shared by every surface. From **4.0**, optional **ArkRules** (`arkRules` map +
`arkrules/*.json`) ride the **same** write path, doctor, and CI adapter (ESLint runs the
file-local structure sensors only — see [ESLint](#eslint-editor-feedback--bounded-parity-envelope)); absence of ArkRules
does not change inter-layer verdicts. Optional ArkRun / ArkOrder extras ride that envelope
when on (`proposeRelease` then `apply`). Absence is silent. Label residual **`[Layer]`** vs
**`[ArkRules]`** vs **`[ArkRun]`** vs **`[ArkOrder]`**. See
[configuration — ArkRules](configuration.md#arkrules-intra-layer-opt-in) ·
[ArkOrder](arkorder.md).

Generate the layer contract once:

```bash
npx arkgate-check --init
# aliases: ark-check --init, ark init
```

For guided setup with prompts, use:

```bash
npx arkgate start          # read-only preview
npx arkgate start --apply  # apply exactly the previewed setup
# or: npx ark init
```

`ark start` detects one active host and previews a compact setup (≤5 files / 25 KB). Nothing is
written until `--apply`, which rejects stale inputs. Select a host with `--tools <host>`; use the
broader installer below only for the full `/ark-*` inventory.

You can also generate only the starter gate files for common agent runtimes and CI:

```bash
npx arkgate-check --install-agent-gates
```

The command writes templates for `.mcp.json`, Claude hooks, Cursor MCP/rules,
GitHub Actions, `AGENTS.md`, Codex `.codex/hooks.json` plus a TOML snippet under `docs/`, and (when
selected) Grok Build project files under `.grok/`, Antigravity `.agents/hooks.json` plus
`.agents/mcp_config.json`, and OpenCode
`opencode.json` MCP registration. It skips existing files unless
you pass `--force`, so review and commit only the templates that match your project.

**Doctor (W5):** `ark-check --doctor --json` includes `doctor.writePath`
(`mode`: `repair` | `reject-only` | `mcp-only` | `none`, plus `prepareWrite` /
`autoPatch` flags), the supported profile for the active host, and the evidence actually found.
`writePath.enforcementState` separately reports `supported`, `analyzed`, `configured`, `installed`,
`runtimeObserved`, `operation`, `operationCoverage`, `active`, `bypassable`, `required`, and `hard`
with structured evidence for local hooks, advisory MCP, and CI. Its public schema is
`arkgate/schema/enforcement-state`; `enforcementLadder` remains a compatibility projection. Doctor
leaves hook trust and required-status policy `unverified` without runtime/provider evidence and
prints an explicit red flag for installed-but-unverified local hooks. Only a fresh covered
PreToolUse/provider observation can set operation-scoped `hard:true`. Codex
`apply_patch` can expose a complete patch to the shared atomic preflight, but the host remains
bypassable/advisory because some Code Mode paths do not dispatch the project hook.

**Design fitness (3.0.1+):** the same doctor JSON may include `doctor.designFitness` and
`doctor.designSmells[]` (path evidence). Edge-clean `operatingMode: enforce` can still set
`designFitness.designWeak: true` (**ENFORCE · design-weak**). That global inventory remains Shape
residual, not a write-path failure. Required `arkgate-check --strict-merge` also evaluates
created-path `domain-logic-in-ui` when a merge base exists (Action inherits via `--strict` and
`ARK_POLICY_BASE_REF`; missing base skips, does not exit 2). Leftover design on existing files
stays Shape residual. Z10's opt-in `--fail-on-new-smells --base-ref` still blocks new/worsened
supported smells on touched paths. Companion plan JSON: `plan.patternBets[]` with `neverMechanicalSafe: true`
— never treat as write-boundary `autoPatch` / mechanical-safe. See
[package-surface.md](package-surface.md) and [brownfield-adoption.md](brownfield-adoption.md) §6.

If your project uses Codex or Grok, treat MCP registration as part of the default
setup, not an optional extra. Ark works best when the agent can call `ark_manifest`
before it writes code; that is the fast path to avoiding architecture drift during
generation. Registration on disk is not runtime proof: after the host starts the server, call
`ark_identity` with `project.expectedRoot` set to the exact project's absolute root and require
a `matched`, authoritative binding. Then call `ark_manifest` with that root plus the returned
project id before using project evidence.

## Claude Code — hook (recommended, hard block)

`ark-mcp --hook` is a one-shot PreToolUse gate: it reads the hook payload from stdin, computes the **post-edit** file content, validates it, and exits `2` (block, violations on stderr) or `0` (allow). The agent sees the violations and self-corrects.

Like `ark-check --baseline`, the hook ratchets: an edit is blocked only when it **adds**
violations relative to the file's current on-disk state, so files with pre-existing
(baselined) violations stay editable — they just can't get worse. New files block on
every violation. A contract failure (`WRITE_GATE_UNAVAILABLE`, e.g. a referenced ArkRules
file missing) is never ratcheted: it blocks edits to existing files as well as new ones.
The Codex `apply_patch` atomic preflight ratchets ArkRules-plane findings (`ARKRULE_*`,
`INVARIANT_*`) the same way against the base tree: debt the repository already has is
reported as a warning (`preExisting: true`), and only findings the patch adds block.

The hook classifies import targets with the same `layerForRelativePath` specificity as
`ark-check` (an explicit file pattern beats a broader glob such as `src/lib/**`).
`LEXICAL_EVIDENCE_INCOMPLETE` means the single-file check is provisional — `ark-check`
on the tree is the authority. Do not move files solely because the hook named a layer.

### Opt-in resident hook pilot (Z07)

Set `ARK_RESIDENT_HOOK=1` on both `ark-mcp` and its hook command. The pilot reuses the
authoritative evaluator without caching decisions; stale inputs fall back one-shot.
It is off by default, and `ApplyPatch` always uses the atomic one-shot preflight.
With that MCP resident, `ark-check --doctor --json --resident` reuses canonical facts but
recomputes live doctor surfaces; an absent or invalid snapshot falls back to the cold CLI.

### Opt-in repair payload (W4)

Default is **hard block with prose** on stderr. Hosts that can re-inject a fixed write
can enable a **machine-readable repair payload** (still exit `2` — **never** silent write):

| Enable | Effect on deny |
|--------|----------------|
| `--hook-repair` | Emit `ARK_REPAIR_JSON:…` and, when available, `ARK_AUTOPATCH_JSON:…` on stderr |
| `ARK_HOOK_REPAIR=1` | Same as `--hook-repair` (env, no template rewrite) |

`ARK_REPAIR_JSON` shape (stable additive):

```json
{
  "schemaVersion": "1.3",
  "mode": "lexical-compatibility",
  "valid": false,
  "completeness": "partial",
  "completenessReasons": [{ "code": "LEXICAL_EVIDENCE_INCOMPLETE", "message": "…" }],
  "repair": true,
  "decision": "deny",
  "filePath": "src/domain/use.ts",
  "layer": "DomainModel",
  "autoPatch": {
    "source": "import type { Row } from '../infra/types-only';\n…",
    "remediationKind": "import-type-from-pure-type-module",
    "confidence": 0.85,
    "valid": false,
    "lexicalValid": true,
    "completeness": "partial"
  }
}
```

When no mechanical-safe patch applies, `autoPatch` is `null` (host still re-reasons or uses
`ark_prepare_write` / judgment). Grok deny JSON also includes `autoPatch` + `"repair": true`
when repair mode is on.

`--install-agent-gates` writes Claude/Grok/Codex PreToolUse commands with `--hook-repair` enabled.
Reject-only installs: drop `--hook-repair` (or unset `ARK_HOOK_REPAIR`).

Add to your project's `.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Write|Edit|MultiEdit",
        "hooks": [
          {
            "type": "command",
            "command": "npx ark-mcp --hook --hook-repair --root . --root-env CLAUDE_PROJECT_DIR --config ark.config.json"
          }
        ]
      }
    ]
  }
}
```

That's the whole setup. Try asking the agent to import a persistence adapter from your domain layer:

```
Ark architecture gate blocked this write to src/domain/order.ts (layer: DomainModel):
- [FORBIDDEN_PATTERN] Forbidden pattern matched: /from ['"].*\/(infra|adapters|persistence|db)/i (line 1)
- [FORBIDDEN_IMPORT] Forbidden import target: "../adapters/persistence/pg-order-repository". (line 1)
Fix the violations and retry. After ark_identity matches, call ark_manifest with the same project expectation for the authoritative contract.
```

## Claude Code — SessionStart context injection (know the rules before the first token)

The write gate teaches by rejection; the SessionStart hook teaches up front.
`ark-mcp --session-context` prints a compact contract summary — layers, forbidden
globals, denied-edge count, baseline state, and the check command — which Claude Code
injects into the agent's context at session start:

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "npx ark-mcp --session-context --root . --root-env CLAUDE_PROJECT_DIR --config ark.config.json"
          }
        ]
      }
    ]
  }
}
```

What the agent sees:

```
Ark architecture contract governs this project (ark.config.json is authoritative).
Layers:
  - DomainModel: src/domain/** — forbidden globals: fetch, process, Date.now, Math.random
  - PersistenceAdapters: src/adapters/persistence/**
Rules: 10 denied layer edge(s). Full authoritative contract: ark_manifest after ark_identity.
Baseline: 3 frozen violation(s) — only NEW violations fail; do not add to them.
After edits run: npx ark-check --root . --config ark.config.json --strict
```

The hook belongs in the **project's** `.claude/settings.json` (that's what
`--install-agent-gates` generates). An existing `.claude/settings.json` (or `.codex/hooks.json`)
is **merged**, not skipped or replaced: Ark upserts only its own `SessionStart` / `PreToolUse`
`arkgate-mcp` entries and keeps `permissions`, `env`, other hook events, and your own hook
entries; re-running is a no-op. Only a file that is not a JSON object is left untouched (and
`--require-write-hook` then refuses until you fix it or pass `--force`). It is also safe by construction if you prefer it in
your global settings: without an `ark.config.json` in the project, `--session-context`
prints nothing and exits 0, so non-Ark projects are untouched.

## Claude Code — MCP server (contract discovery + on-demand validation)

The MCP server exposes tools plus one compatibility resource that agents can use proactively
(not an exhaustive list — `tools/list` is authoritative):

- **`ark_identity`** (tool) — returns the canonical project/config identity and this live MCP
  runtime identity. Call it first with
  `{ "project": { "expectedRoot": "/absolute/exact-project-root" } }`, then reuse the same root
  and returned `projectIdentity.projectId` as `project.expectedProjectId` on later calls. A
  descendant path is authoritative only when that matching id is also supplied.
- **`ark_manifest`** (tool) — returns the authoritative machine-readable architecture contract
  (layers + rules) after the identity handshake. Call it with the same project expectation before
  generating code.
- **`ark://manifest`** (resource) — compatibility-only discovery for standard MCP
  `resources/read`. Because that request has no portable project-expectation field, this resource
  is always `unverified` and non-authoritative.
- **`validate_code`** (tool) — validates a snippet against the architecture on demand (the write-path gate). May return additive **`autoPatch`** (W1) for mechanical-safe import-type rewrites.
- **`ark_prepare_write`** (tool) — **W2:** place + constrain + validate + optional autoPatch + judgmentBrief + contentHash in one call (composes `ark_place` + write gate).
- **`ark_prepare_change`** (tool) — **T02–T05:** read-only atomic create/update/delete preflight with cross-file edge/cycle findings and candidate fingerprints. Optional `changeMap` accepts strict schema `1.0` intent and returns its hash plus satisfied/missing/contradictory/unplanned structural convergence; behavioral completion is not evaluated. Omission is supported. MCP registration remains advisory unless the host makes invocation non-bypassable.
- **3.7.0 corrective boundary:** the compiler-free candidate graph can miss aliases/workspace
  edges that final TypeScript-backed CI resolves. Keep the strict CI backstop mandatory while
  [Phase Z](https://github.com/pedroknigge/arkgate/blob/main/docs/plans/enforcement-truth-at-speed/README.md)
  restores differential parity.
- Blocking CLI/MCP/hook diagnostics include the same deterministic `nextAction`. `AGENTS.md`, skill
  catalogs, session prose, and live LLM calls are not inputs to the enforcement verdict.
- **`ark_place`** (tool) — given a target file path, returns its layer, forbidden globals, and which layers it may / must not import. Call it *before* writing a new file so generated code lands in a governed location.
- **`ark_check`** (tool) — runs the full architecture check and returns structured violations (applies the baseline automatically when one exists).
- **`ark_coverage`** (tool) — per-layer file counts, the full unclassified-file list, and layers whose patterns match nothing.

Every Ark tool accepts the additive `project` expectation. Project-bound tool successes and
errors carry `projectIdentity`, `binding`, and `authoritative`. A legacy call with no expectation
stays callable but returns `binding.status: "unverified"` and `authoritative: false`; a wrong
root/id returns a mismatch before project evidence. Absolute project paths and
config/manifest/tsconfig inputs are real-path contained inside the server root. The process never
switches projects from input. The compatibility resource carries the same identity envelope but
is always unverified/non-authoritative.

`ark_check.verdict` keeps `identity`, `completeness`, `graph`, `coverage`, and `gates` separate.
Only `overallOk` combines them; a graph-clean result cannot paint an unverified binding,
incomplete analysis, empty/partial coverage, or inactive gates green.

Tools appear in the agent's tool list automatically — no skill or doc-reading needed — so the
agent can query the contract instead of shelling out and parsing.

```bash
claude mcp add ark -- npx ark-mcp --root . --config ark.config.json
```

or in `.mcp.json`:

```json
{
  "mcpServers": {
    "ark": {
      "type": "stdio",
      "command": "npx",
      "args": ["ark-mcp", "--root", ".", "--config", "ark.config.json"]
    }
  }
}
```

Use both: the MCP server for discovery, the hook for enforcement.

## Cursor

Cursor supports MCP servers (`.cursor/mcp.json`) and project hooks (`.cursor/hooks.json`):

```json
{
  "version": 1,
  "hooks": {
    "preToolUse": [
      {
        "command": "npx arkgate-mcp --hook --hook-repair --fail-on-new-smells --root . --root-env CURSOR_PROJECT_DIR --config ark.config.json",
        "matcher": "Write|StrReplace",
        "failClosed": true,
        "timeout": 30
      }
    ]
  }
}
```

When that hook is installed and trusted **and** `failClosed` is `true`, Cursor **hard-blocks**
agent `Write` / `StrReplace` for governed TypeScript sources (exit 2 or `permission: "deny"`).
A hook without `failClosed` is fail-open: if the checker cannot run, the write still lands
(same idea as a file permission — no checker, no write). Repair envelopes may emit;
Cursor does **not** guarantee Write `updated_input` reinjection — the agent must fix and retry
from `agent_message`. Shell, Tab, and human edits still rely on CI.

Pair with MCP + a rules file so the agent also calls advisory tools. `.cursor/rules/ark.mdc`:

```markdown
---
description: Ark architecture contract
alwaysApply: true
---

Before trusting Ark MCP evidence, call `ark_identity` with `project.expectedRoot`
set to the exact project root. Then call `ark_manifest`. The write gate is the project `.cursor/hooks.json` pre-hook when installed,
trusted, and `failClosed`. Call MCP `ark_prepare_write` / `validate_code` only
as fallback if that hook is missing or fail-open.
```

Your repository backstop remains CI: `ark-check` fails its check on anything that slips
through (Shell bypass, Tab, incomplete coverage). It blocks the merge only when that status
is required by repository policy.

## OpenAI Codex CLI and local Desktop

Recommended for Ark projects.

Platform authority: [Codex Hooks](https://developers.openai.com/codex/hooks) ·
[Advanced configuration](https://developers.openai.com/codex/config-advanced) ·
[App Server](https://developers.openai.com/codex/app-server). Project-local hooks run only after
the project and exact hook definition are trusted.

Codex 0.123+ dispatches `PreToolUse` for the native `apply_patch` handler. Ark installs
`.codex/hooks.json` with `ApplyPatch|apply_patch|Write|Edit|MultiEdit` aliases and reconstructs
every added or updated file in a multi-file patch before allowing it. The hook passes
`--root . --root-env CODEX_PROJECT_DIR`: ArkGate reads the environment directly without
POSIX shell expansion and safely falls back to the hook working directory.

The trusted hook is a hard boundary for the covered local operation, not a universal Codex
guarantee. ArkGate claims `hard:true` only while processing a complete runtime-observed
`apply_patch`; `.codex/hooks.json` on disk is merely configured/unverified. Hosted tools,
specialized opt-out paths, shell/direct writes, and incomplete reconstruction remain CI-backed.

```bash
npx ark-check --install-agent-gates --tools codex
```

The generated hook includes `--hook-repair`, so a rejected patch **may emit** a structured
repair envelope (same JSON shape as Claude/Grok). **Reinjection is not guaranteed** on Codex:
the host must re-apply any fix. Exit `2` is the supported deny, and required CI remains the
all-path hard merge boundary. Codex still needs hook trust enabled for the project.

Modern Codex resolves MCP servers from the active project's `.codex/config.toml`. Ark writes
that file with relative paths, so every repository owns its primary `ark` binding without
competing for a global slot:

```bash
npx ark-check --install-agent-gates --tools codex
# optional: install /ark-* skills and a legacy global MCP fallback under $CODEX_HOME
npx ark-check --install-agent-gates --codex-home
```

Project-scoped shape:

```toml
[mcp_servers.ark]
command = "npx"
args = ["arkgate-mcp", "--root", ".", "--config", "ark.config.json"]
```

This file means **configured on disk**, not active. Install and compact
`ark start --tools codex --json` therefore report the setup-time state explicitly:

```json
{
  "runtimeActivation": {
    "configuredOnDisk": true,
    "restartRequired": true,
    "runtimeObserved": false,
    "identityMatch": "unverified",
    "active": false
  }
}
```

Then **restart Codex** — it does not hot-load MCP servers — and call:

```json
{
  "tool": "ark_identity",
  "arguments": {
    "project": {
      "expectedRoot": "/absolute/exact-project-root"
    }
  }
}
```

The live response must say `binding.status: "matched"` and `authoritative: true`. Reuse its
`projectIdentity.projectId` with the same root on every subsequent Ark call, starting with
`ark_manifest`. A missing `ark_identity` or `ark_manifest` means the process is from an older
ArkGate build; restart the host and use the workspace-local CLI until the new server answers. A
mismatch means Codex is connected to another project's process; do not use its contract,
placement, Layers, ArkRules, or check evidence.

Setup-time `runtimeActivation` remains intentionally conservative: the installer/doctor cannot
observe a later MCP conversation from files alone. The matched `ark_identity` response is the
runtime observation for that caller and live process; it does not mutate the setup JSON.
`.codex/config.toml` by itself never upgrades `runtimeObserved` or `active`.

After a package bump, a long-lived Ark MCP whose package version no longer matches the project is
non-authoritative. `ark_identity` reports `processPackage.processStale`; project tools return
`PROCESS_PACKAGE_STALE` until Codex/local Desktop restarts or retargets the server. A modern
outside-tree/global `ark upgrade` hands the original invocation to the project-local CLI.

Codex uses an operation-scoped hard local patch hook plus advisory MCP for discovery/validation
and `ark-check` as the all-path hard merge backstop. Register all three as soon as the repo is
adopted.

### Legacy Codex home fallback

`$CODEX_HOME/config.toml` remains supported for older clients or an explicit global binding.
Because it is global, its `[mcp_servers.ark]` is a single primary. If project A is already
registered and you run `--codex-home` for project B without `--force`, Ark preserves A and
writes a scoped secondary table:

```toml
[mcp_servers.ark]            # primary — still project A
# ...

[mcp_servers.ark_proj-b_a1b2c3d4]  # secondary — basename + path hash (no slug collisions)
# absolute --root for B
```

| Goal | Command |
|------|---------|
| Install the normal project binding | `ark-check --install-agent-gates --tools codex` |
| Add B to the legacy home fallback | `ark-check --install-agent-gates --codex-home` |
| Make B the legacy home primary | `ark-check --install-agent-gates --codex-home --force` |
| Doctor: primary points at another permanent project | gap id `codex-home-multi-project` (warn if no secondary yet and session host is unknown/Codex; **info + `deferred`** when the session host is known and not Codex — e.g. Grok/Claude/Cursor; info if a scoped secondary is already present) |
| When using Codex: refresh home skills | Prefer project `.agents/skills`. If Codex lists `/ark-*` twice, prune home copies: `ark-check --install-agent-gates --skills-only --prune-home-duplicates`. `--codex-home` skips when the project catalog exists. |

When a valid project `.codex/config.toml` exists, it is the expected binding, but files alone
cannot prove which already-running process answered. Doctor therefore keeps an unrelated home
primary as collision evidence until the live `ark_identity` matches; it does not label that home
entry as the active project. Without a project binding, doctor surfaces the legacy multi-project
state directly. **Deferred (fix when using Codex):**
non-temp Codex-home gaps (`codex-home-multi-project`, stale `$CODEX_HOME/skills`) are
severity **info**, marked `deferred: true`, and omitted from doctor **Primary next action** /
**Also** list (formerly “Top actions”) when the session host is known and not Codex —
`/ark-upgrade` on Grok/Claude is not Incomplete because of them. **Temp/upgrade primary roots**
stay fail-closed urgent (rewritten, not multi-project).

### Shared Claude / Grok / Antigravity home skills {#shared-claude--grok-home-skills}

Project catalogs follow that checkout’s ArkGate pin (they may lag). Shared user-home catalogs
are the **machine floor**:

| Scope | Path | Flag |
|-------|------|------|
| Claude home | `$CLAUDE_HOME/skills` (default `~/.claude/skills`) | `--claude-home` |
| Grok home | `$GROK_HOME/skills` (default `~/.grok/skills`) | `--grok-home` |
| Antigravity home | `$ANTIGRAVITY_HOME/skills` (default `~/.gemini/config/skills`) | `--antigravity-home` |
| All four + Codex | same monotonic protocol | `--agent-homes` |

Antigravity’s official global catalog is `~/.gemini/config/skills` (workspace catalog remains
`.agents/skills`). Claude/Grok home copies override or duplicate the project catalog in the same
session, so `--agent-homes` skips those homes when `.agents/skills` already exists. The Antigravity
global catalog is the machine floor for **every** workspace, so `--antigravity-home` still writes
it. `--prune-home-duplicates` does **not** delete `~/.gemini/config/skills/ark-*`.

Doctor reports `agentHomeGaps` only when those catalogs already contain `ark-*` skills and
lag the installed package. Temp/upgrade `--root` never mutates default user homes. Cursor
sessions treat a stale Claude home as urgent because Cursor loads `~/.claude/skills`.
Antigravity sessions treat a stale `~/.gemini/config/skills` catalog as urgent.

Project `.agents/skills` can also lag after a teammate `npm install`s a new pin without
`ark upgrade`. Doctor and `ark-check` warn (content identity + `arkVersion`). Next action
is skills-only refresh — not a full re-adopt.

```bash
npx arkgate-check --install-agent-gates --skills-only --agent-homes --force
```

### Codex skill catalog (SKILL.md, not flat prompts)

Codex discovers skills as directories containing `SKILL.md` (Agent Skills standard):

| Scope | Path |
|-------|------|
| **Repo** (written by `--tools codex`) | `.agents/skills/<name>/SKILL.md` |
| **Home** (optional `--codex-home`) | `$CODEX_HOME/skills/<name>/SKILL.md` — skipped when the project catalog exists; Codex lists both otherwise |

Flat `.codex/prompts/*.md` files are **not** the invocable skill catalog. Install writes the
repo catalog above so AGENTS.md `/ark-*` references match what Codex can load. After install,
Ark verifies those references against each selected host catalog.

**Several repos on one machine:** repo catalogs are independent and follow each repository's
locally installed ArkGate package. A managed upgrade rewrites a repo skill only when its normalized
body changes; a package-version stamp alone is a no-op. The optional home catalog is shared, so
ArkGate 4.2.0+ installation is monotonic there: an older bundled source cannot replace a newer
managed home skill, even with `--force`. A pre-4.2 binary ignores the catalog/lock protocol and
can still overwrite those files, so upgrade every legacy repo before it runs `--codex-home`
(especially with `--force`). Identical content is idempotent, and preserved customization still
follows the explicit force contract. The shared skill only routes the workflow; project evidence remains
bound to the repo through `ark_identity`. Ark records the shared catalog in
`$CODEX_HOME/skills/.arkgate-catalog.json`, writes a durable
`.arkgate-catalog.pending.json` floor before mutations, and serializes concurrent installs.
Doctor suppresses home refresh gaps only when the maximum valid committed/pending floor is newer
than the repo package; an equal pending version remains actionable for recovery, and corrupt
metadata never counts as a floor. When a newer package retires a skill, Ark removes it only if the
bytes still match the prior managed identity; customized retired content is preserved and
released from Ark ownership.

**Parity & honesty (doctor / install):**

- Doctor distinguishes **missing / stale / legacy-prompts-only** for repo (`.agents/skills`) and
  home (`$CODEX_HOME/skills`). Home debt is **deferred** when the session host is not Codex.
- Legacy flat prompts alone are reported as non-loadable skill debt with a
  `--skills-only --tools codex --force` (repo) or `--codex-home --force` (home) fix.
- Codex **complete local `apply_patch` is hard** when `.codex/hooks.json` is trusted and the
  invocation is runtime-observed. MCP remains advisory; incomplete, hosted, specialized, shell,
  and direct-write paths rely on CI `--strict-merge` (or `--strict`) as a **required GitHub status
  context** (not “workflow file present”).
- CI workflows that run ark-check without the fail-closed profile (or with only
  `--strict-config`) surface gap `enforcement-ci-not-fail-closed`.

## Grok Build (xAI)

Grok reads project rules from **`AGENTS.md`**, project MCP from **`.grok/config.toml`**
(and repo-root `.mcp.json`), skills from **`.grok/skills/<name>/SKILL.md`**, and
hooks from **`.grok/hooks/*.json`**.

Install everything Ark needs for Grok:

```bash
npx ark-check --install-agent-gates --tools grok
```

That writes:

| Path | Role |
|------|------|
| `.grok/config.toml` | `[mcp_servers.ark]` → `ark-mcp` (relative `--root .`) |
| `.grok/hooks/ark-write-gate.json` | SessionStart context + PreToolUse write gate |
| `.grok/skills/ark-*/SKILL.md` | All `/ark-*` skills (slash-invocable) |
| `AGENTS.md` + `.mcp.json` + CI | Shared with other hosts |

Grok also loads Claude/Cursor MCP and skill paths when compat is enabled, so a repo
already wired for Claude often “just works” in Grok — but the native `.grok/*` layout
is the supported, commit-friendly path.

**Write gate:** Grok’s PreToolUse uses camelCase payloads (`toolName` / `toolInput`)
and may call `write` / `search_replace`. `ark-mcp --hook` accepts both Claude and Grok
shapes and returns a Grok-compatible `{ "decision": "deny", "reason": "…" }` on stdout
when it blocks.

**Trust:** the first time you open a project with hooks, run `/hooks-trust` (or
`grok --trust`) so project hooks and local MCP are allowed.

Manual MCP only:

```toml
# .grok/config.toml  (or: grok mcp add --scope project ark -- npx ark-mcp --root . --config ark.config.json)
[mcp_servers.ark]
command = "npx"
args = ["ark-mcp", "--root", ".", "--config", "ark.config.json"]
```

Then restart Grok or refresh via `/mcps`. Pair with CI `ark-check`; require that status if it
must block merges.

## Google Antigravity (`antigravity` / `agy`)

Antigravity loads project hooks from **`.agents/hooks.json`** (also
`~/.gemini/config/hooks.json` for user-global). Official PreToolUse **`decision: "deny"`** is a
hard block for matched tools.

Workspace MCP is **`.agents/mcp_config.json`** (also `~/.gemini/config/mcp_config.json` /
`~/.gemini/antigravity/mcp_config.json` for user-global). Antigravity does **not** load
repo-root `.mcp.json`. Opening a repo does not write these files — run the installer, trust
project hooks, then refresh MCP (`/mcp`) or restart.

Install:

```bash
npx ark-check --install-agent-gates --tools antigravity
# alias:
npx ark-check --install-agent-gates --tools agy
# refresh the official global catalog (all workspaces):
npx ark-check --install-agent-gates --skills-only --antigravity-home --force
```

| File | Role |
|------|------|
| `.agents/hooks.json` | Named hook `ark-write-gate` with PreToolUse on write tools |
| `.agents/mcp_config.json` | Official workspace MCP (`mcpServers.ark` stdio) |
| `GEMINI.md` | Instruction rule for Gemini CLI / legacy consumers sharing the tree |
| `.agents/skills/*/SKILL.md` | Agent Skills catalog (shared path with Codex) |
| `~/.gemini/config/skills/*/SKILL.md` | Official Antigravity **global** catalog (`--antigravity-home` / `--agent-homes`) |
| `AGENTS.md` + `.mcp.json` + CI | Shared with other hosts (`.mcp.json` is not the Antigravity MCP path) |

**Write tools covered:** `write_to_file`, `replace_file_content`, `multi_replace_file_content`.
`ark-mcp --hook` accepts the Antigravity stdin shape (`toolCall.name` / `toolCall.args` with
PascalCase fields such as `TargetFile`, `CodeContent`, `TargetContent`, `ReplacementContent`,
`ReplacementChunks`). **Gating is stdout `decision`** (official PreToolUse contract): allow →
`{ "decision": "allow" }` on stdout (exit 0); deny → `{ "decision": "deny", "reason": "…" }` on
stdout (exit 2). Exit codes are secondary/plumbing for hosts that also honor them.

**Honesty:** hard for listed ops when installed + trusted, and for `hard:true` only with
runtime-observed covered PreToolUse evidence (same ladder as Claude/Grok). Alternate tools,
`run_command` shell writes, and human edits still rely on required CI. Doctor reports installed
evidence under host `antigravity`.

**Do not** confuse with the instruction-tier `gemini` tool id (GEMINI.md only) — selecting
`antigravity` also refreshes `GEMINI.md` for shared consumers without removing the separate
`gemini` install path.

## OpenCode

OpenCode is first-class for MCP (`opencode.json` / `~/.config/opencode/opencode.json`) and supports
plugin hooks such as `tool.execute.before`. Plugin coverage is **not** a complete write boundary
(subagent and alternate tool paths may bypass).

Install:

```bash
npx ark-check --install-agent-gates --tools opencode
```

| File | Role |
|------|------|
| `opencode.json` | Merges local MCP server `ark` (`type: "local"`, command argv) |
| `.opencode/skills/*/SKILL.md` | Optional skill catalog when skills are installed |
| `AGENTS.md` + CI | Shared with other hosts |

**Write path (honest):** advisory MCP only. An optional experimental plugin template lives at
`templates/hooks/opencode-ark-write-gate.mjs` (copy into `.opencode/plugins/` if you want
best-effort `tool.execute.before` → `ark-mcp --hook`). Never claim hard write for OpenCode.
Pair with required CI `--strict-merge`.

Doctor detects `opencode.json` / `opencode.jsonc` MCP registration as advisory-write evidence for
host `opencode`.

## Instruction-tier agents: Windsurf, Cline, Copilot, Kiro, Roo Code, Continue, Gemini CLI

Agents without MCP or hook support still follow the contract through an always-on
project rule file. `ark-check --install-agent-gates` generates them (auto-detected
from `.windsurf/`, `.clinerules/`, `.kiro/`, `.roo/`, `.continue/`, `.gemini/`;
Copilot is explicit-only):

```bash
npx ark-check --install-agent-gates --tools windsurf,cline,copilot,kiro,roo,continue,gemini
```

| Tool | File written |
|------|--------------|
| Windsurf | `.windsurf/rules/ark.md` |
| Cline | `.clinerules/ark.md` |
| GitHub Copilot | `.github/copilot-instructions.md` |
| Kiro | `.kiro/steering/ark.md` |
| Roo Code | `.roo/rules/ark.md` |
| Continue | `.continue/rules/ark.md` |
| Gemini CLI | `GEMINI.md` (its primary context file; also reads `AGENTS.md`) |

All of them derive from the same contract as `AGENTS.md` and the Cursor rule, so the
steps cannot drift. These are advisory (the agent reads rules; nothing blocks the
write). Keep `ark-check` in CI and require its status when it must block merges.

## Any other agent runtime with shell hooks

If your runtime can run a shell command before file writes and pass the tool payload on stdin, `ark-mcp --hook` works as-is. The contract:

- stdin (Claude): JSON `{ "tool_name": "Write|Edit|MultiEdit", "tool_input": { "file_path": ..., ... } }`
- stdin (Grok): JSON `{ "toolName": "write|search_replace|…", "toolInput": { "file_path": ..., ... } }` (also accepts Claude names)
- stdin (Codex): JSON `{ "tool_name": "apply_patch", "tool_input": { "patch": "*** Begin Patch…" } }`
- stdin (Antigravity): JSON `{ "toolCall": { "name": "write_to_file|…", "args": { "TargetFile": …, … } } }`
- exit `0` → allow; exit `2` → block, human-readable violations on stderr
- Grok: `{ "decision": "deny", "reason": "…" }` on stdout when blocked
- Antigravity: **stdout `decision` is required** — allow → `{ "decision": "allow" }`; deny →
  `{ "decision": "deny", "reason": "…" }` (exit 2 still set on deny)
- plumbing problems (no stdin, malformed payload, non-file tools, non-source files, files outside
  `--root`) never block; Antigravity still emits `{ "decision": "allow" }` on those fail-open paths.
  "Outside `--root`" is judged after realpath: `/tmp` vs `/private/tmp` or a symlinked checkout is
  the same workspace and is gated
- a gate that **cannot run** blocks every governed source write (exit `2`, `WRITE_GATE_UNAVAILABLE`,
  plus the host deny JSON): `ark.config.json` missing / unparsable / invalid, a referenced ArkRules
  file missing or invalid, or `dist/` missing or broken. No checker, no write. This applies to
  existing files too: the same-file ratchet never cancels a contract failure. Writes to the law
  files (`ark.config.json` and every ArkRules file it references under `arkRules`) are still
  allowed so the contract can be repaired, but a write or `apply_patch` delete that would leave
  one unloadable is denied (`WRITE_GATE_UNAVAILABLE`)
- Codex `apply_patch`: the full grammar is reconstructed (`*** End of File`, a first hunk without
  `@@`, `*** Move to:` judged at the destination). A patch that truly cannot be reconstructed is
  allowed with a stderr notice and stays CI-backed
- the hook runs the same file-local extra planes CI runs on that file: enforced ArkRun editor
  sensors, enforced ArkRules structure sensors (`ARKRULE_STRUCTURE`), and enforced ArkOrder editor
  sensors (`ARKORDER_KERNEL_IN_DOMAIN`, `ARKORDER_GENERIC_UPDATE`, …), under the same
  classification floor. Cross-file evidence (invariant coverage, missing plane roots) stays
  CI-authoritative

## ESLint (editor feedback) — bounded parity envelope

For fast in-editor red squiggles, add the ESLint plugin.
Layer imports and purity globals are driven by **`ark.config.json`** (walk-up from the
linted file).

```js
// eslint.config.js  (flat config, ESM)
import ark from 'arkgate/eslint';

export default [
  ark.configs.recommended,
  // error: no-domain-infra-imports   → config-driven layer edges that fail ark-check
  // error: no-forbidden-globals      → layer.forbiddenGlobals from ark.config.json
  // error: no-denied-capabilities    → layer.capabilities.deny / layer.pure
  // error: no-arkrun-kernel-in-domain + no-arkrun-direct-new + no-arkrun-transport-bypass
  //          → arkRun extra (silent when absent; import / `new` envelope only)
  // error: no-arkorder-kernel-in-domain + no-arkorder-generic-update → arkOrder extra
  // error: arkrules-structure        → ArkRules structure sensors (file-local)
  // error: no-raw-event-publish + require-publish-source → runtime event hygiene
  // warn:  architecture-advisory     → the findings ark-check reports as warnings
];
```

```js
// eslint.config.cjs  (CommonJS works the same way)
const ark = require('arkgate/eslint');
module.exports = [ark.configs.recommended];
```

`require('arkgate/eslint')` returns the plugin itself (`configs`, `rules`, `meta`), the same
object as the ESM default export.

**Severity follows ark-check, per finding.** ESLint takes severity from the rule's configured
level; one rule cannot report some findings as errors and others as warnings. So the plugin
splits them by rule id. The blocking rules above report only findings that fail ark-check
(`severity: "error"`). Every finding ark-check reports as a warning (`failsStrict: false`)
reports on **`ark/architecture-advisory`** instead, which `recommended` sets to `warn`:

- type-only placement debt (a non-peer `import type` across a denied edge);
- a `CROSS_SIBLING_SLICE` crossing under `childSlices.siblings: "advisory"` (or not listed in
  `enforce`);
- `arkRun.mode`, `arkOrder.mode`, or an ArkRules rule set to `advisory`.

So `eslint` exits `0` wherever `arkgate-check` exits `0` for these findings, and a Next.js
build that runs ESLint does not fail on them. The warning text names the ark-check rule id.
The blocking rule and `architecture-advisory` share one evaluation per file, so enabling both
does not resolve a file's imports twice.

A hand-written config that turns on single rules without `architecture-advisory` does not
lose these findings. They fall back to the blocking rule id, at that rule's level, with the
text `[<ark-check rule id>; advisory — does not fail ark-check. Enable
ark/architecture-advisory …]`. Add `'ark/architecture-advisory': 'warn'` to see them as
warnings instead.
There is no baseline in the editor: a new advisory crossing past the recorded baseline, which
fails in CI, is still only a warning here.

**Messages are the ark-check text.** A layer denial reads
`Architecture: <ark-check message> Specifier: <import>`. That message carries the rule-level
`message` and the slice reason (cross-slice, cross-sibling, cross-parent, unclassifiable) plus
the type-only suffix. ArkOrder and ArkRules findings print the sensor's own message.

**Invalid contract.** When `ark.config.json` does not parse or validate, or a referenced
ArkRules file is missing or invalid, ESLint does not crash. The file gets one
`configInvalid` error carrying the validator text (fail closed, same as `ark-check`, which
exits `2`), and other rules and files keep linting.

**`eslint --cache`.** The plugin has `meta` (`arkgate@<version>`), so an upgrade invalidates
cached results. `configs.recommended` also carries `settings.ark.contractHash`, a fingerprint of
the `ark.config.json` (and referenced ArkRules files) found by walking up from the **current
working directory** of the process that reads `configs.recommended` — not from the config
file's directory. Editing that contract therefore invalidates the cache too. When ESLint runs
from another directory (`eslint -c some/dir/eslint.config.js` from elsewhere, or an editor
whose cwd is a workspace root above the project), the fingerprint covers a different contract
or none. Pin it to the config file's directory yourself:

```js
// eslint.config.js
import ark, { contractFingerprint } from 'arkgate/eslint';
const contractHash = contractFingerprint(import.meta.dirname);
export default [
  ark.configs.recommended,
  ...(contractHash ? [{ settings: { ark: { contractHash } } }] : []),
];
```

Not covered by the fingerprint: a second `ark.config.json` deeper in a monorepo,
`tsconfig.json` edits, and a cross-file target that appears or disappears. Use
`--cache-strategy content`, clear the cache, or rely on `ark-check` / CI, which stay the
source of truth.

**Exact layer-edge parity envelope:** the linted production source is inside `include`,
outside configured/generated exclusions, parse-clean, and uses a static `import`/`export` with
a **relative** or **tsconfig `paths` / `baseUrl` alias** (e.g. `@/*`) literal whose target is
on disk. Inside that envelope, ESLint uses the same layer glob specificity, rule decision,
severity, rule id, message, and evidence as the resolved CLI. It reloads `ark.config.json`
when its content changes and never invents a not-yet-created target. File-local facts
(`new`, ArkOrder, ArkRules structure) come from the editor buffer, so unsaved edits and
`--stdin --stdin-filename` are linted as written.

**Path-alias resolution:** like the CLI (`ts.findConfigFile`), the tsconfig is the one nearest
to the linted file, so a nested `apps/web/tsconfig.json` is used under a single root
`ark.config.json`. It is read as JSONC (comments, trailing commas, and `"@/*"` / `"**/*.ts"`
strings are safe). `extends` may be relative, absolute, a package (`@tsconfig/next/...`), or an
array. Inheritance follows TypeScript: a child's `paths` replaces the parent's, and `paths`
resolve against `baseUrl`, else against the tsconfig that declares them. Each target in a path
array is tried in order, and a `*` may sit mid-pattern. Parsed tsconfigs are cached and re-read
when the file changes. Not claimed: TypeScript project references, catch-all `*` mappings,
package/workspace bare imports, or symlink hops. Those stay CI / preflight / write-gate truth.

Outside that envelope—packages/workspaces, symlinks, CommonJS, `import = require`, dynamic
imports, virtual creates/deletes, unresolved targets, or complete cross-file candidates—ESLint
emits no layer-parity verdict. Use `ark preflight`, `ark_prepare_change`, the complete
ApplyPatch hook, or final strict CI; those paths consume the canonical resolved facts.

Additional rule notes:

- Relative and tsconfig-aliased imports resolve only to existing on-disk TS/JS targets; package bare imports are left to CI/TS.
- Value forbidden edges error (same pass/fail as `arkgate-check`). Type-only forbidden edges that are not `peerIsolation` walls are **placement debt**: a warning on `ark/architecture-advisory`, never an error — align with doctor `typeEdgePolicy`.
- `no-forbidden-globals` applies from the file layer’s `forbiddenGlobals`; the `globals` option is only a standalone fallback when no project config applies, never an override that weakens the project contract. Layers without either surface are not inventively restricted. It sees dotted access (`Date.now`), static bracket access (`Date['now']`, ``Date[`now`]``, `globalThis['fetch']`), and destructuring from a global (`const { now } = Date`, `const { now: n } = globalThis.Date`); a dynamic key (`Date[k]`) is not a verdict. `process` also owns exact value imports of `process` / `node:process`; type-only forms, subpaths, and `child_process` stay excluded. If the same layer also denies the `process` capability, this rule is the single `FORBIDDEN_GLOBAL` voice.
- `require-publish-source` uses the ark-check candidate test: the first argument is an Ark intent string (`'Domain.Order.Placed'`), an `{ intent }` object, or an intent-creator reference (`OrderPlaced`, `Events.OrderPlaced`). `source` counts in the first argument's `metadata`, or in the second or third argument. A generic `pubsub.publish('USER_CREATED', …)` or `client.publish({ topic })` is not flagged. The rule is silent without an `ark.config.json` and outside `include`, like ark-check.
- Without `ark.config.json`, `no-domain-infra-imports` emits no contract verdict.
- **ArkRun (RN06):** when `arkRun` is present, `no-arkrun-kernel-in-domain`,
  `no-arkrun-direct-new`, and `no-arkrun-transport-bypass` reuse the same
  `ARKRUN_*` sensors as ark-check. Envelope is the current file: package
  specifiers (kernel / closed broker list), `require` / export / dynamic-literal
  of those specifiers, and `new` of constructors admitted from this file's
  exported classes, `@arkgate/runtime` PascalCase imports, or on-disk
  relative/alias import targets. Absence of the extra is silent. Composition-root
  factory files skip `direct-new`. Domain-role layers skip `direct-new` and flag
  kernel imports (including type-only). Type-only broker imports do not flag
  transport-bypass. Missing-root and undeclared emit/handle/depend are **not**
  in this adapter — use CLI / preflight / CI.
- **ArkOrder:** when `arkOrder` is present, `no-arkorder-kernel-in-domain` flags an
  `arkgate/order` import, export-from, `require`, or dynamic import in a Domain-role layer — a
  layer named `Domain` / `DomainModel` / `Domain…`, or one whose `intentPrefixes` include
  `Domain.` — with the same sensor as ark-check. `no-arkorder-generic-update` runs the
  file-local ξ sensors: generic `update()`, ξ field writes, `ingest()` into a Release, and
  oversized `release()`. Missing-plane stays CLI / preflight / CI.
- **ArkRules:** `arkrules-structure` resolves the same Effective Contract as ark-check (a
  missing or invalid referenced file is the `configInvalid` error above) and runs the
  **structure** sensors on the linted file: `aggregate-private-state`,
  `always-valid-factory`, `domain-event-on-mutation`, `no-anemic-model` (always advisory),
  and the text heuristics for `orchestration-only`, `thin-adapter`, and
  `writes-via-aggregate`. Not in the ESLint adapter — use preflight, `ark_prepare_change`, or
  CI: invariant coverage and `INVARIANT_*` findings (they need test globs across files),
  empty `appliesTo` and empty invariant catalogs, the structural-hint budget, and persistence
  hints that need resolved import layers.

Rule ids are `ark/<kebab-name>`. Individual rules are also on `ark.rules` if you wire them by hand.
Prefer keeping editor + CI on the same `ark.config.json`. Use the rule-local `globals` list only
for standalone linting where no project contract applies.

## CI backstop

Whatever the agent side does, run the merge profile in CI:

```yaml
# Generated workflow: draft skip inside the script (not a job if:); PR fetches base fail-closed.
- name: Ark architecture check
  env:
    ARK_CACHE_DIR: .ark/cache
    ARK_POLICY_BASE_REF: ${{ github.event.pull_request.base.sha || github.event.before }}
    ARK_POLICY_BASE_BRANCH: ${{ github.base_ref }}
  run: |
    set -euo pipefail
    if [ "${{ github.event.pull_request.draft }}" = "true" ]; then
      echo "ark-check: draft PR — skipping (job still reports success)."
      exit 0
    fi
    BASE_REF="${ARK_POLICY_BASE_REF:-}"
    if [[ "$BASE_REF" =~ ^0{40,64}$ ]]; then BASE_REF=""; fi
    if [ "${{ github.event_name }}" = "pull_request" ]; then
      git fetch --no-tags origin "${ARK_POLICY_BASE_BRANCH}"
      if [ -z "$BASE_REF" ] || ! git cat-file -e "${BASE_REF}^{commit}" 2>/dev/null; then
        echo "ark-check: policy base ref missing after fetch; fail closed."
        exit 1
      fi
      export ARK_POLICY_BASE_REF="$BASE_REF"
      npx ark-check --root . --config ark.config.json --strict-merge \
        --fail-on-new-smells --base-ref "$BASE_REF"
    else
      # EH04: first push may have all-zero github.event.before — keep full merge without delta.
      if [ -n "$BASE_REF" ] && git cat-file -e "${BASE_REF}^{commit}" 2>/dev/null; then
        export ARK_POLICY_BASE_REF="$BASE_REF"
        npx ark-check --root . --config ark.config.json --strict-merge \
          --fail-on-new-smells --base-ref "$BASE_REF"
      else
        export ARK_POLICY_BASE_REF=""
        npx ark-check --root . --config ark.config.json --strict-merge
      fi
    fi
```

The required status command is `arkgate-check --strict-merge` (alias `--strict`): import edges
plus created-path `domain-logic-in-ui` when a Git base exists. The composite Action already runs
`--strict` and exports `ARK_POLICY_BASE_REF`; it needs no extra flags. Generated CI still adds
`--fail-on-new-smells --base-ref` when the SHA is resolvable (stricter than created-path).
On **pull_request**, a missing base after `git fetch` fails closed. On **push**, first-push
all-zero / unresolvable `before` keeps `--strict-merge` without the full smell ratchet (EH04).
Residual, path-only moves, unrelated work, and worsened rules in existing files stay green on
the merge command. Generated Claude/Grok hooks share the delta and golden-pattern repair hint.
MCP exposes the result but stays advisory.

**Facts cache:** defaults to `$XDG_CACHE_HOME/ark-facts` or `~/.cache/ark-facts` when
`ARK_CACHE_DIR` is unset — the second local/self-hosted run is often ~20× faster. Generated CI
and the Action set `ARK_CACHE_DIR=.ark/cache` and restore it with `actions/cache`. See
[self-hosted runners](self-hosted-runners.md).

**CLI vs required status:** `arkgate-check --strict-merge` / `ark-check --strict-merge` is the
**command**. The hard merge boundary is making that job a **required GitHub status context** —
not “workflow file present.”

**Skipped jobs and `needs:`:** GitHub reports a skipped job as a status that satisfies branch
protection. Doctor therefore counts an Ark job as fail-closed only when nothing can skip it on
purpose. Legitimate skips (drafts, tree-cache hits) use `exit 0` **inside the step script**,
never a job-level `if:`:

| Ark job shape | Workflow evidence | Required-status verdict (`ARK_DOCTOR_GITHUB=1`) |
|---------------|-------------------|--------------------------------------------------|
| No `if:`, or `if: true` / `always()` | fail-closed | required when its context is required |
| `needs:` jobs with no conditional `if:` anywhere up the chain | fail-closed (it only skips when a needed job fails) | required only when every needed job is also required; otherwise `unverified` plus gap `enforcement-ark-check-upstream-not-required` |
| Job-level `if:` on a profile output (or any other condition), or a conditional job in its `needs:` chain | not fail-closed (the skip reports success) | not counted |
| `continue-on-error: true` on the job or the Ark step | not fail-closed | not counted |

A required check bound to the GitHub Actions app counts. A check bound to another app stays
`unverified`. Doctor queries branch protection only with `ARK_DOCTOR_GITHUB=1` and a working `gh`.

Or use the repository's composite Action at a pinned release or commit. Pin the tag (or commit
SHA) that matches the `arkgate` version in your `package.json` and write hook. The Action runs the
checker from the ref you pin, so an older ref runs an older checker, and that checker rejects newer
config keys (for example `schemaVersion` 1.3, `childSlices`, `sliceIdentity`) with exit 2:

```yaml
- uses: pedroknigge/arkgate@v4.10.2 # same version as the arkgate devDependency
  with:
    root: .
    config: ark.config.json
    strict-config: 'true'
    baseline: ''
    version: ''
    github-token: ${{ github.token }}
```

| Action input | Default | Meaning |
|--------------|---------|---------|
| `root` | `.` | Project root to check. |
| `config` | `ark.config.json` | Config path relative to `root`. |
| `strict-config` | `true` | On the current Action revision, run the fail-closed `--strict` profile; an explicit older `version` uses its compatibility `--strict-config` path. |
| `baseline` | empty | Optional frozen-violation baseline; empty disables baseline mode. |
| `version` | empty | Optional exact npm version override; empty runs the code from the pinned Action revision. |
| `github-token` | empty | Token for a pull-request failure comment; empty skips the comment. |

### Vercel CI (Turborepo)

When using [Vercel CI](https://vercel.com/ci) instead of GitHub Actions YAML, tag your root `check:architecture` task with `"ci"` in `turbo.json` and point it at a fail-closed script in `package.json`:

```json
{
  "$schema": "https://turborepo.org/schema.json",
  "tasks": {
    "//#check:architecture": {
      "tags": ["ci"],
      "inputs": [
        "ark.config.json",
        ".ark-baseline.json",
        "arkrules/**",
        "src/**",
        "tsconfig*.json",
        "package.json"
      ]
    }
  }
}
```

```json
{
  "scripts": {
    "check:architecture": "ark-check --root . --config ark.config.json --strict-merge"
  }
}
```

ArkGate (`hasArkWorkflow`, `missingGates`, `--doctor`, and HTML reports) recognizes `turbo.json` tasks tagged `"ci"` (without `"!ci"`) whose `package.json` script invokes `ark-check` or `arkgate-check`, and checks for `--strict-merge` / `--strict` / `--require-gates`.

For an additional local human-commit check, copy the shipped hook template:

```bash
cp node_modules/arkgate/templates/hooks/pre-commit-ark .git/hooks/pre-commit
chmod +x .git/hooks/pre-commit
```

The template runs the project's architecture check before a commit. It is optional and local;
it does not replace the CI job or repository policy that makes the CI status required for merges.

`--strict-merge` requires strict config plus the shared gate files (`AGENTS.md`, MCP config,
and CI workflow) and fails on safety diagnostics. `--strict` is a compatibility alias. Neither
profile requires an editor hook; add `--require-write-hook claude|grok` only when CI must verify
that host-specific local boundary too. Configure reviewed exceptions explicitly:

```json
{
  "dynamicImportAllowlist": ["src/plugins/loader.ts"],
  "safety": {
    "maxTsSuppressions": 0,
    "maxAnyCasts": 0,
    "allowInMemory": false,
    "allowDisabledPeerIsolation": false
  }
}
```

`ark-check --doctor --json` reports counts under `doctor.safety`. An `any` cast is
reported as lost static assurance; it does not imply that a runtime schema was bypassed.

### Scanner soundness envelope

ArkGate uses the TypeScript compiler API for the governed source files. The resolved candidate
scanner used by CLI/preflight/MCP/complete-patch hooks recognizes these dependency forms:

- `import ... from 'literal'`, side-effect imports, and `export ... from 'literal'`;
- TypeScript `import x = require('literal')` external-module references;
- direct `import('literal')` and direct `require('literal')` calls; and
- relative, tsconfig path-alias, package, and installed workspace-package targets that resolve
  to source inside the project root. Third-party or escaped targets are deliberately not governed.

`createAICodeGate({ typescript })` recognizes the same syntax lexically, but it does not discover a
project resolver by itself. Its result is explicitly `mode: "lexical-compatibility"`,
`completeness: "partial"`, and `valid:false`; `lexicalValid` records whether those bounded checks
passed. A caller-supplied target resolver can improve feedback but does not turn the snippet into a
parity-capable complete-candidate verdict.

Direct `import(expr)` emits `DYNAMIC_IMPORT_NOT_ALLOWLISTED`; direct `require(expr)` emits
`DYNAMIC_REQUIRE_NOT_ALLOWLISTED`. They are warnings in the default reporting profile and fail
`--strict-config` / `--strict-merge`. The existing `dynamicImportAllowlist` name is retained for
compatibility and is the reviewed file-level exception for both forms. Aliased loaders (for
example `const load = require; load(expr)`) and runtime-computed module maps are not resolved.

Forbidden globals use single-file TypeScript binding: parameters, variables, functions, classes,
and imports declared in the file shadow ambient names. Bare ambient value references are reported
even when assigned to an alias, and static dotted access through `globalThis` is normalized (for
example `globalThis.Date.now()`). This is not whole-program data-flow analysis: computed property
names, aliases of dotted members, and cross-file symbol provenance are outside the current
envelope. When callers omit the `typescript` option, AICodeGate retains its conservative literal
fallback and does not claim symbol-aware parity; the shipped `ark-mcp` path supplies TypeScript.

Adopting Ark on an existing codebase with violations? Freeze them once and ratchet down:

```bash
npx ark-check --update-baseline   # writes .ark-baseline.json — commit it
npx ark-check --baseline          # only NEW violations fail
```

`--update-baseline` always measures the whole governed tree. It refuses `--changed` /
`--local` and ignores `ARK_CHECK_LOCAL=1`, because a changed-files scan would overwrite the
freeze with only that subset.

`ark-check --report` applies the committed `.ark-baseline.json` by default (the same file
`--doctor` reads), so the report, `.ark/reports/latest.json`, and `ark status` agree with
doctor on what is active versus frozen. A plain `ark-check` without `--baseline` is
unchanged, and so is a merge verdict: with `--strict` / `--strict-merge` / `--contract-diff`,
`--report` does **not** apply the implicit freeze (pass `--baseline` explicitly), so adding a
reporting flag can never turn a failing merge run green. Only `--report` refreshes the `ark status` last-check snapshot; a plain check or
`--doctor` does not write it.

`--update-baseline` also patches existing check **invocations** so CI keeps using the
new freeze file: `package.json` scripts and GitHub workflow `run:` lines that already
call `ark-check` / `arkgate-check` via `npx`, `pnpm`, `yarn`, `npm`, or `node`. Those
writes are outside the three law files (`ark.config.json`, `arkrules/`,
`.ark-baseline.json`) and are announced (`Synced --baseline into: …`). The matcher
does **not** append `--baseline` to YAML that only *names* the check — a
`concurrency.group` such as `ark-check-${{ github.ref }}`, or a job id `ark-check:`.
