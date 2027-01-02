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
| **Claude Code** | Hard PreToolUse for listed ops when installed + trusted + (for `hard:true`) runtime-observed; the write still lands when the hook cannot run | Required `arkgate-check --strict-merge` status |
| **Grok Build** | Hard PreToolUse for listed ops when installed + trusted + `failClosed` + (for `hard:true`) runtime-observed | Required `arkgate-check --strict-merge` status |
| **Google Antigravity** | Hard PreToolUse for listed write tools when installed + trusted + (for `hard:true`) runtime-observed; the write still lands when the hook cannot run | Required `arkgate-check --strict-merge` status |
| **Cursor** | Hard preToolUse for Write/StrReplace when installed + trusted + `failClosed` + runtime-observed | Required CI status (same check) |
| **OpenAI Codex** | Hard PreToolUse for complete local `apply_patch` in CLI/Desktop when installed + trusted + runtime-observed | Required CI status (same check) |
| **OpenCode** | **Advisory / best-effort** (MCP + optional experimental plugin) — **not** a hard boundary | Required CI status (same check) |
| **fx** | **Advisory only** (skills + optional MCP). Stable fx has no pre-write hook; command hooks are the fx **dev channel** only | Required CI status (same check) |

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
can do it). When that path is missing or fail-open, run the CLI:
`npx ark-check --root . --config ark.config.json --strict` (or `ark preflight --changes <file>`
for one batch). The Ark MCP server is optional ([opt in](#optional-mcp-server)); its
`ark_prepare_write` is one more fallback when it is registered. OpenCode and fx have no hook, so
their gate is the CLI and CI. Required CI is always the merge line.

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

`ark start` detects one active host and previews a compact setup (at most 8 gate files and
less than 32 KB). Nothing is written until `--apply`, which rejects stale inputs. Select a host with `--tools <host>`; use the
broader installer below only for the full `/ark-*` inventory.

You can also generate only the starter gate files for common agent runtimes and CI:

```bash
npx arkgate-check --install-agent-gates
```

The command writes templates for Claude hooks, Cursor hooks/rules, GitHub Actions, `AGENTS.md`,
Codex `.codex/hooks.json`, and (when selected) the Grok Build hook under `.grok/` and Antigravity
`.agents/hooks.json`. It skips existing files unless you pass `--force`, so review and commit only
the templates that match your project. It does **not** register the Ark MCP server.

### Optional MCP server

The write hook and CI enforce the contract. The Ark MCP server is advisory: the agent must call
it, and every answer is also in the CLI (`ark status --json`, `ark-check`, `ark preflight`). A
registered stdio server is also one more process for each open agent session. Therefore new
installs do not register it, and no doctor verdict depends on it. Ask for it explicitly:

```bash
npx arkgate start --with-mcp --apply
npx arkgate-check --install-agent-gates --tools claude --with-mcp
```

| Host | Registration file |
|------|-------------------|
| Claude Code | `.mcp.json` |
| Cursor | `.cursor/mcp.json` |
| Codex | `.codex/config.toml` (and `$CODEX_HOME/config.toml` with `--codex-home`) |
| Grok Build | `.grok/config.toml` |
| Antigravity | `.agents/mcp_config.json` |
| OpenCode | `opencode.json` |
| fx | `.mcp.json` (documented fx form: `command` array). Project servers stay ignored until `/trust` or `/mcp approve`. Global alternative: `~/.fx/mcp.json`. Do not put secrets in the config; local servers inherit only a small env set. |

- **Launch:** the registration starts `node node_modules/arkgate/bin/ark-mcp.mjs` directly, with no
  package-manager wrapper process. In a workspace package whose arkgate is hoisted, the path points
  up to the workspace `node_modules`. The package runner (`npx`, `pnpm exec`, `yarn`, `bunx`) is used
  only when that file cannot exist, such as Yarn Plug'n'Play.
- **Your registration is the record.** `ark upgrade` keeps an existing `ark` entry and changes a
  wrapper launch that Ark generated to the direct one; your `env` and other keys stay. It never adds
  an entry where there is none, and an empty `mcpServers` object counts as none. A command that you
  wrote yourself is not changed.
- **Opt out:** delete the `ark` entry. Nothing else depends on it.
- **A present entry must be correct.** `--require-gates` still denies a registration that does not
  start exactly one Ark server for this project root. Repair it or remove it. In the registry
  file of another host, only a launch that Ark can read and that names another project is denied.
- **Ark does not guess at TOML.** An `ark` entry that is inline or dotted, or whose `args` use more
  than one line, stays as it is. Ark never adds a second definition beside it.

**Doctor (W5):** `ark-check --doctor --json` includes `doctor.writePath`
(`mode`: `repair` | `reject-only` | `mcp-only` | `none`, plus `prepareWrite` /
`autoPatch` flags), the supported profile for the active host, and the evidence actually found.
`writePath.enforcementState` separately reports `supported`, `analyzed`, `configured`, `installed`,
`runtimeObserved`, `operation`, `operationCoverage`, `active`, `bypassable`, `required`, and `hard`
with structured evidence for local hooks, the optional MCP registration, and CI. Its public schema is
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

If you register the optional MCP server, registration on disk is not runtime proof: after the host
starts the server, call
`ark_identity` with `project.expectedRoot` set to the exact project's absolute root and require
a `matched`, authoritative binding. Then call `ark_manifest` with that root plus the returned
project id before using project evidence.

## Claude Code — hook (recommended, hard block)

`ark-mcp --hook` is a one-shot PreToolUse gate: it reads the hook payload from stdin, computes the **post-edit** file content, validates it, and exits `2` (block, violations on stderr) or `0` (allow). (Antigravity counts a decision only with exit `0`, so there the deny is JSON on stdout.) The agent sees the violations and self-corrects.

Like `ark-check --baseline`, the hook ratchets: an edit is blocked only when it **adds**
violations relative to the file's current on-disk state, so files with pre-existing
(baselined) violations stay editable — they just can't get worse. New files block on
every violation. A contract failure (`WRITE_GATE_UNAVAILABLE`, e.g. a referenced ArkRules
file missing) is never ratcheted: it blocks edits to existing files as well as new ones.
The Codex `apply_patch` atomic preflight ratchets the same way against the base tree, for
every finding that `ark-check --update-baseline` can freeze: layer edges, forbidden globals,
capabilities, cycles, publish metadata, and the ArkRules, ArkRun and ArkOrder planes. Debt
the repository already has is reported as a warning (`preExisting: true`), and only findings
the patch adds block. A type-only import excuses no value import. The project-wide safety
totals are never old debt. The deny names the file and line of each finding.
`ark_prepare_change` and `ark preflight` share this verdict.

Missing evidence ratchets too. A file with a syntax error, or a tsconfig that TypeScript cannot
read, does not block a patch that repairs it or that does not touch it: the patch passes, and
the answer names what is still not judged in full (`baseCompletenessReasons` and
`candidateCompletenessReasons` in JSON). A patch blocks when it adds such a gap, or when a file
that it writes does not parse; the deny then names the reason, for example `PARSE_FAILURE`, and
the file. When the facts are `unavailable`, every patch blocks with that reason.

The Write/Edit hook, `validate_code` and `ark_prepare_write` find the target of an import with
the module resolution of `ark-check`: TypeScript, with the nearest tsconfig or the one of
`--tsconfig`. This covers path aliases, `baseUrl`, `extends`, workspace links, package `exports`
and `imports`, and the own package name. An import of an asset (`.json`, `.css`, `?raw`, `?url`)
or of a declaration without JavaScript is not a layer edge. A target that does not exist yet is
judged by its path. If a tsconfig cannot be read, an import that needs it is not judged, and the
hook says so on stderr. In a scanned file, a write that closes a two-file import cycle is blocked
when `cyclePolicy` is `strict`.

The layer of a target comes from the same `layerForRelativePath` specificity as `ark-check` (an
explicit file pattern beats a broader glob such as `src/lib/**`).
`LEXICAL_EVIDENCE_INCOMPLETE` means the single-file check is provisional — `ark-check`
on the tree is the authority. Do not move files solely because the hook named a layer.

### Compiled-code cache

On Node 22.1 or later the hook, the MCP server, and `ark-check` keep compiled code between runs
in `arkgate-<uid>/compile-cache` below the system temp directory. Only your user can open it.
It never holds a verdict. `NODE_DISABLE_COMPILE_CACHE=1` turns it off; `NODE_COMPILE_CACHE=<dir>`
moves it.

### Opt-in resident hook pilot (Z07)

Set `ARK_RESIDENT_HOOK=1` on both `ark-mcp` and its hook command. The pilot reuses the
authoritative evaluator without caching decisions. A changed tsconfig, `package.json` or lockfile
builds the evaluator again; after a changed contract or TypeScript library the hook runs one-shot
and that server gives up the endpoint.
It is off by default. The server acknowledges a hook at once. Without that acknowledgement the
hook runs one-shot; with it, the hook waits up to 5 s for the verdict (15 s for a patch), or
`ARK_RESIDENT_HOOK_TIMEOUT_MS`. One server per project answers. When it stops, or is killed,
another open server of the same project takes over.
With that MCP resident, `ark-check --doctor --json --resident` reuses canonical facts but
recomputes live doctor surfaces; an absent or invalid snapshot falls back to the cold CLI.

### Opt-in repair payload (W4)

Default is **hard block with prose** on stderr. Hosts that can re-inject a fixed write
can enable a **machine-readable repair payload** (still a deny — **never** silent write):

| Enable | Effect on deny |
|--------|----------------|
| `--hook-repair` | Emit `ARK_REPAIR_JSON:…` and, when available, `ARK_AUTOPATCH_JSON:…` on stderr |
| `ARK_HOOK_REPAIR=1` | Same as `--hook-repair` (env, no template rewrite) |

`ARK_REPAIR_JSON` shape (stable additive):

```json
{
  "schemaVersion": "1.5",
  "mode": "lexical-compatibility",
  "valid": false,
  "completeness": "partial",
  "completenessReasons": [{ "code": "LEXICAL_EVIDENCE_INCOMPLETE", "message": "…" }],
  "diagnostics": [{ "ruleId": "LAYER_IMPORT_VIOLATION", "location": { "file": "src/domain/use.ts", "line": 1 }, "nextAction": "…" }],
  "enforcement": { "activeHost": "claude", "localWrite": { "installed": true, "hard": false } },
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
when repair mode is on. Antigravity shows the agent only the `reason`, so there `ARK_AUTOPATCH_JSON:…`
is at its end.

`--install-agent-gates` writes the write hook of each host (Claude, Codex, Cursor, Grok, Antigravity)
with `--hook-repair` enabled.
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
            "command": "npx ark-mcp --hook --hook-repair --fail-on-new-smells --root . --root-env CLAUDE_PROJECT_DIR --config ark.config.json"
          }
        ]
      }
    ]
  }
}
```

That's the whole setup. The installer writes a longer command that does the same without the package
runner; see [How a hook starts](#how-a-hook-starts). Claude Code lets a tool call continue when a hook
cannot run. From v2.1.295 you can add `"onFailure": "block"` to the hook to change that; Ark does not
set it, because its effect in older versions is not documented.

Try asking the agent to import a persistence adapter from your domain layer:

```
blocked src/domain/order.ts — Layer "DomainModel" must not import "PersistenceAdapters".
Next: Define a port in DomainModel, inject the PersistenceAdapters implementation, test at the public interface, then preflight again.
[LAYER_IMPORT_VIOLATION]
…
Fix: Depend on a port/interface owned by an inner layer instead, or move this code to a layer allowed to make this import.
```

## Claude Code — SessionStart context injection (know the rules before the first token)

The write gate teaches by rejection; the SessionStart hook teaches up front.
It runs on every host with hooks; see
[Session start, turn end, and shell writes](#session-start-turn-end-and-shell-writes-every-host).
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
            "command": "npx ark-mcp --session-context --format claude --root . --root-env CLAUDE_PROJECT_DIR --config ark.config.json"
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
Rules: 10 denied layer edge(s). Full contract: ark.config.json.
Baseline: 3 frozen violation(s) — only NEW violations fail; do not add to them.
After edits run: npx ark-check --root . --config ark.config.json --strict-config --baseline
If Ark reports violations, fix the architecture instead of weakening the gate.
```

The command has `--baseline` only when the project has a baseline file.

The hook belongs in the **project's** `.claude/settings.json` (that's what
`--install-agent-gates` generates). An existing `.claude/settings.json` (or `.codex/hooks.json`)
is **merged**, not skipped or replaced: Ark upserts only its own `SessionStart` / `PreToolUse` / `Stop`
`arkgate-mcp` entries and keeps `permissions`, `env`, other hook events, and your own hook
entries; re-running is a no-op. Only a file that is not a JSON object is left untouched (and
`--require-write-hook` then refuses until you fix it or pass `--force`). It is also safe by construction if you prefer it in
your global settings: without an `ark.config.json` in the project, `--session-context`
prints nothing and exits 0, so non-Ark projects are untouched.

## Session start, turn end, and shell writes (every host)

The write hook sees only the edit tools of the host. A heredoc, `sed -i`, `tee`, `git apply`, or
`node` writes a file without that hook. `--install-agent-gates`, `ark start`, and `ark upgrade`
install three more hooks beside it. **None of them is a write boundary.** In the host matrix
`operationCoverage.shell` stays `false`, and `--require-write-hook` does not ask for them. Required
CI stays the gate for every path.

<!-- arkgate:turn-matrix:start -->
| Host | Session context | Turn-end event | Can hold the turn | Pre-shell event | Undecided shell write |
|------|-----------------|----------------|-------------------|-----------------|-----------------------|
| Claude Code | `SessionStart` | `Stop` | Yes | PreToolUse `Bash` | Runs; the agent gets a message |
| Grok Build | `SessionStart` (output ignored) | `Stop` | **No** (output ignored) | PreToolUse `Bash` | Runs; the hook says nothing |
| Google Antigravity | `SessionStart` | `Stop` | Yes | PreToolUse `run_command` | Runs; the agent gets a message |
| Cursor | `sessionStart` | `stop` | Yes | `beforeShellExecution` | Runs; the agent gets a message |
| OpenAI Codex | `SessionStart` | `Stop` | Yes | PreToolUse `Bash` | Runs; the agent gets a message |
<!-- arkgate:turn-matrix:end -->

The table follows the vendor documentation of 2026-12-27. Ark tests each shape with started hook
processes and the documented payloads, not inside each host.

**Output ignored:** Grok Build reads the output of a hook only for `PreToolUse` and
`UserPromptSubmit`. `SessionStart` and `Stop` are passive there, so the agent does not get the
contract summary, and the turn-end check cannot hold the turn. Ark installs both hooks, but only the
write gate and CI count on Grok Build. OpenCode has none of these hooks.

Vendor documentation: [Claude Code](https://code.claude.com/docs/en/hooks) ·
[Codex](https://learn.chatgpt.com/docs/hooks) ·
[Cursor](https://cursor.com/docs/hooks) ·
[Grok Build](https://docs.x.ai/build/features/hooks) ·
[Antigravity](https://antigravity.google/docs/hooks/).

### How a hook starts

A package runner (`npx`, `pnpm exec`, `yarn`) adds its own start time to each hook. When `arkgate` is
installed in the project (`node_modules/arkgate`), the generated command is
`node -e "…" arkgate-mcp …`. It loads the installed launcher in the same process.

- **It finds the project.** The search starts at the root variable of the host
  (`CLAUDE_PROJECT_DIR`, `CURSOR_PROJECT_DIR`, `GROK_WORKSPACE_ROOT`), or else at the directory in
  which the host starts the hook, and goes up. A session in a subfolder finds the same package.
- **It is not weaker than the runner.** If the launcher does not load, for example in a checkout
  without `node_modules`, the command starts the package runner with the same arguments and gives
  back its exit code. So one committed file serves the whole team.
- **One text for each shell.** The program has no `$`, `%`, backtick, or inner double quote, so that
  `sh`, Git Bash, PowerShell, and `cmd.exe` read it in the same way. Ark tests it with `sh`; the
  Windows shells are not tested.
- **The runner stays** without a local install, with Yarn Plug'n'Play, with Bun, with a Node.js
  version that pnpm manages, and for the **Codex write gate**. Codex skips a hook whose text changed
  until you trust it again, so a faster text could turn that gate off.

### Session context (`--session-context --format <host>`)

The hook prints the contract summary in the JSON shape of the host. `--format` takes `claude`,
`codex`, `cursor`, `grok`, or `antigravity`; without it the output is plain text. The hook looks
for the nearest `ark.config.json` above the session directory, so a session that starts in
`packages/x` gets the contract of the repository. Without a contract it prints nothing and exits 0.

### Turn-end check (`--stop-hook --format <host>`)

When the agent wants to end its turn, the hook compares the work tree with the commit that was
`HEAD` at the start of the session: commits of the session, tracked changes, and untracked files.
It uses the rules and the baseline of `ark-check --changed`.

- **It holds the turn** when the work tree adds a violation that this commit does not have. The
  agent gets the first violation (`file:line`, rule id), one next step, and the count of the others.
  A contract that got weaker, is deleted, or is not readable, and a baseline that grew, are held too.
  The source is judged also when the contract or the baseline changed.
- **Old violations are not held:** the ones of the start commit, of a file that only moved, and of a
  commit from before the session that a pull or a merge brought. A file that the baseline froze is
  held after a move, because CI needs a new baseline entry for the new path.
- **Your uncommitted work from before the session is not held.** The session hook records the changed
  source and JSON files with their hashes. A violation is skipped only while its file, the imported
  file, the contract, and the module resolution still have that content. When the agent changes one
  of them, the violation is held. More than 2,000 changed files are not recorded, and a file of more
  than 1 MB is not: their violations are held.
- **Start of the session:** the session hook records it. Without that hook, or in a session without
  an id, the first turn end compares with `HEAD`, and only CI sees what that turn committed.
- **Commits of the session** are the ones that a command in this work tree made after the start,
  also when they are already pushed. The check reads them from the reflog of `HEAD`. A new commit
  that a pull brought from a remote, and an old commit that a rebase only moved, do not count.
  Without a reflog, each commit made after the start counts.
- **Each contract counts.** In a repository with more than one `ark.config.json`, the nearest
  contract judges each changed file, wherever the session started.
- **Module resolution:** a changed `tsconfig*.json`, `jsconfig*.json`, or resolution field of
  `package.json` (`imports`, `exports`, `main`, `types`) starts a check of the whole contract. A base
  config with another name does not. The check does not see a file that git ignores.
- **It does not loop.** The turn ends with a message when the same content was already reported in
  this session, or after three holds in one chain of continuations. A host that sends no loop field
  is held once for the same set of violations. A violation that was reported and then committed is
  not reported again. The hook reads `stop_hook_active` (Claude Code,
  Codex), `loop_count` (Cursor; the installed hook also sets `loop_limit: 3`), and
  `continuationActive` (Antigravity). A turn that you cancelled is not checked.
- **It is cheap when nothing changed.** Without a changed governed file or contract file, it does
  not load TypeScript. It also remembers the content that was clean, for seven days, in your private
  directory below the system temp directory.
- **It never traps the agent.** On an internal error or a time limit the turn ends, and the message
  says that the check did not run and that CI is the gate. The installed host timeout is 120 s; the
  check stops itself after 100 s. `ARK_STOP_HOOK_TIMEOUT_MS` changes that second limit.
- **No git repository, or no commit yet:** no hold, and one note per session. The same applies when
  the analysis is partial and finds no new violation.

### Pre-shell check (`--shell-hook --format <host>`)

Before a shell command runs, the hook looks for output redirects, heredocs, `sed -i`, `perl -i`,
`tee`, `git apply`, `patch`, `cp`, and `mv` onto a governed source path.

- **Deny** only when all of these are true: the command holds the complete new text (one literal
  heredoc into `cat >` or `tee`, with no append and no expansion), the target is a literal governed
  path, no `cd` comes before it, and the write hook denies that text for that path.
- **Advise** for each other write that it recognizes. The command runs, and the agent gets a message
  that names the files and the check to run. The hook never asks: an agent that works alone has
  nobody to answer. Claude Code and Codex get context without a decision; Cursor and Antigravity get
  "allow" with a message. Grok Build documents no message beside an allow, so there the hook says
  nothing. The hook judges all the texts of one command together and stops after 20 s; what it did
  not judge gets the message.
- **Silent** for all other commands. A command without a candidate pattern starts no analysis.
  The check takes about as long as an empty Node process, plus the package runner where the hook
  [still needs it](#how-a-hook-starts). Cursor filters the command text first, so a plain command
  starts nothing there.

This check is best effort and is **not complete**. It does not see an interpreter (`node -e`,
`python`), a script, `xargs`, a glob, or a path in a variable. If the check itself fails, the
command runs. The turn-end check and CI see the result.

### Existing installs

An install without these hooks stays valid: no gate turns red. `ark-check --doctor --all` lists the
turn-end check per host, and the JSON has it in
`doctor.writePath.inventory.hosts.<host>.turnEndCheck`. In a hook file that you changed, `ark
upgrade` adds the missing Ark groups, brings an Ark command that ArkGate generated to the new
version and `--format`, and keeps your arguments, entries, and keys. An Ark hook that your project
starts with its own launcher keeps that launch text byte for byte, and a new session hook in the file
starts in the same way. New shell and turn-end hooks use the generated launcher: a gate launcher can
exit 2 when it fails, and then a checkout without packages could not run its install command. While
your launch text itself still names an older ArkGate version, the upgrade leaves that file, names
it, and writes the others. If you remove a
group after an upgrade, `ark upgrade` does not add it again, also not in a later release;
`ark-check --install-agent-gates --tools <host> --force` does. `ark start --remove-host <host>` takes
out all Ark groups and leaves yours.

**Antigravity:** the matcher of an older install names only retired tools, so that hook does not run
on a current version. `ark upgrade` replaces the matcher when you did not edit the group. Until then
the doctor does not count the file as a hard gate.

**Codex trust:** Codex trusts each hook by the hash of its definition and skips a new or changed
hook until you review it. After an install or an upgrade, open `/hooks` in Codex and trust the
session, shell, and turn-end hooks. When `arkgate` is a dependency of the project, the write-gate
command stays the same, so its trust stays. Without that dependency the command names the version
(`npx -y -p arkgate@<version>`), so each upgrade changes it: trust the write gate again too, or it
does not run.

## Claude Code — optional MCP server (contract discovery + on-demand validation)

Register it with `--with-mcp`; see [Optional MCP server](#optional-mcp-server).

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
  The preflight resolves imports as `ark-check` does (aliases, workspaces). Required CI stays the
  merge boundary.
- Blocking CLI/MCP/hook diagnostics include the same deterministic `nextAction`. `AGENTS.md`, skill
  catalogs, session prose, and live LLM calls are not inputs to the enforcement verdict.
- **`ark_place`** (tool) — given a target file path, returns its layer, forbidden globals, and which layers it may / must not import. `filePath` can be absolute, in any spelling of the root; the answer gives it relative to the project. Call it *before* writing a new file so generated code lands in a governed location.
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

When the server is registered, its tools appear in the agent's tool list. The CLI gives the same
answers without it.

```bash
claude mcp add ark -- node node_modules/arkgate/bin/ark-mcp.mjs --root . --config ark.config.json
```

or in `.mcp.json`:

```json
{
  "mcpServers": {
    "ark": {
      "type": "stdio",
      "command": "node",
      "args": ["node_modules/arkgate/bin/ark-mcp.mjs", "--root", ".", "--config", "ark.config.json"]
    }
  }
}
```

The hook enforces; the MCP server only answers questions.

## Cursor

Cursor supports project hooks (`.cursor/hooks.json`). This is the write gate; the installer adds
the [three hooks for session start, turn end, and shell](#session-start-turn-end-and-shell-writes-every-host)
beside it:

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

Pair with a rules file so the agent also runs the CLI. The installer generates
`.cursor/rules/ark.mdc`; its core is:

```markdown
---
description: Ark architecture contract
alwaysApply: true
---

`ark.config.json` is the authoritative Ark contract: place each file in the layer it declares.
The write gate is the host pre-hook when `.cursor/hooks.json` is installed, trusted, and
`failClosed`. After edits, run `npx ark-check --root . --config ark.config.json --strict-config`.
Only if the optional Ark MCP server is registered: call `ark_identity` first with
`project.expectedRoot` set to the exact project root, then `ark_manifest`.
```

With `--with-mcp` the installer also registers the server in `.cursor/mcp.json`.

Your repository backstop remains CI: `ark-check` fails its check on anything that slips
through (Shell bypass, Tab, incomplete coverage). It blocks the merge only when that status
is required by repository policy.

## OpenAI Codex CLI and local Desktop

Recommended for Ark projects.

Platform authority: [Codex Hooks](https://learn.chatgpt.com/docs/hooks) ·
[Advanced configuration](https://developers.openai.com/codex/config-advanced) ·
[App Server](https://developers.openai.com/codex/app-server). Project-local hooks run only after
the project and exact hook definition are trusted.

Codex 0.123+ dispatches `PreToolUse` for the native `apply_patch` handler. Ark installs
`.codex/hooks.json` with `ApplyPatch|apply_patch|Write|Edit|MultiEdit` aliases and reconstructs
every added or updated file in a multi-file patch before allowing it. When it cannot follow one
section, it still judges the files that it can read, and it names the others. The hook passes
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

The MCP server is optional. Modern Codex resolves MCP servers from the active project's
`.codex/config.toml`. With `--with-mcp`, Ark writes that file with relative paths, so every
repository owns its primary `ark` binding without competing for a global slot:

```bash
npx ark-check --install-agent-gates --tools codex --with-mcp
# optional: install /ark-* skills under $CODEX_HOME; add --with-mcp for a legacy global MCP fallback
npx ark-check --install-agent-gates --codex-home
```

Project-scoped shape:

```toml
[mcp_servers.ark]
command = "node"
args = ["node_modules/arkgate/bin/ark-mcp.mjs", "--root", ".", "--config", "ark.config.json"]
```

This file means **configured on disk**, not active. Install and compact
`ark start --tools codex --with-mcp --json` therefore report the setup-time state explicitly:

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

Codex uses an operation-scoped hard local patch hook and `ark-check` as the all-path hard merge
backstop. Set up both as soon as the repo is adopted.

### Legacy Codex home fallback

`$CODEX_HOME/config.toml` remains supported for older clients or an explicit global binding.
Because it is global, its `[mcp_servers.ark]` is a single primary. If project A is already
registered and you run `--codex-home --with-mcp` for project B without `--force`, Ark preserves A and
writes a scoped secondary table. It does the same when it cannot read the `args` of the primary:

```toml
[mcp_servers.ark]            # primary — still project A
# ...

[mcp_servers.ark_proj-b_a1b2c3d4]  # secondary — basename + path hash (no slug collisions)
# absolute --root for B
```

| Goal | Command |
|------|---------|
| Install the normal project binding | `ark-check --install-agent-gates --tools codex --with-mcp` |
| Add B to the legacy home fallback | `ark-check --install-agent-gates --codex-home --with-mcp` |
| Make B the legacy home primary | `ark-check --install-agent-gates --codex-home --with-mcp --force` |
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

### Shared home skills {#shared-claude--grok-home-skills}

Project catalogs follow that checkout’s ArkGate pin (they may lag). The shared user-home
catalog is the **machine floor**: one real copy at `~/.agents/skills/<name>/`.

| Scope | Path | Flag |
|-------|------|------|
| Canonical home | `~/.agents/skills` | `--agent-homes` / `--codex-home` / `--claude-home` / `--grok-home` / `--antigravity-home` / `--fx-home` |
| Claude adapter | `~/.claude/skills/<name>` → `../../.agents/skills/<name>` | written when Claude is present |

Hosts that read `.agents/skills` get nothing in their own folder: Codex, fx, Cursor, Antigravity,
Gemini CLI, OpenCode, Grok Build TUI (global), Qwen, Windsurf/Devin, Copilot. Never write
`~/.fx/skills`, `~/.grok/skills`, or `~/.gemini/config/skills`. Claude Code does not read
`.agents/skills`, so it gets the adapter symlink only.

`--prune-home-duplicates` and `arkgate skills doctor --fix` **move** owned leftover copies into
`~/.agents/.skill-trash/<YYYYmmdd-HHMMSS>/` (project: `<project>/.agents/.skill-trash/…`).
Restore by moving a folder back. Foreign folders (different frontmatter `name:`, or no
`SKILL.md`) are never touched.

Doctor reports `agentHomeGaps` only when `~/.agents/skills` already contains `ark-*` skills and
lags the installed package. Temp/upgrade `--root` never mutates default user homes.

```bash
npx arkgate skills doctor
npx arkgate skills doctor --fix
npx arkgate skills doctor --json
```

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
| **Home** (optional `--codex-home`) | `~/.agents/skills/<name>/SKILL.md` — Codex reads this catalog; leftover `$CODEX_HOME/skills` copies are cleaned |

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

Grok reads project rules from **`AGENTS.md`**, optional project MCP from **`.grok/config.toml`**
(and repo-root `.mcp.json`), skills from **`.agents/skills/<name>/SKILL.md`**, and
hooks from **`.grok/hooks/*.json`**. Project Grok Build TUI may also see the Claude adapter
at `.claude/skills` (possible, unverified). Do not write `.grok/skills`.

Install everything Ark needs for Grok:

```bash
npx ark-check --install-agent-gates --tools grok
```

That writes:

| Path | Role |
|------|------|
| `.grok/hooks/ark-write-gate.json` | PreToolUse write gate, plus the session, shell, and turn-end hooks (Grok Build ignores the output of the session and turn-end hooks) |
| `.agents/skills/ark-*/SKILL.md` | All `/ark-*` skills (slash-invocable) |
| `.grok/config.toml` | Only with `--with-mcp`: `[mcp_servers.ark]` (relative `--root .`) |
| `AGENTS.md` + CI | Shared with other hosts |

Grok also loads Claude/Cursor MCP and skill paths when compat is enabled, so a repo
already wired for Claude often “just works” in Grok — but the native `.grok/*` layout
is the supported, commit-friendly path.

**Write gate:** Grok’s PreToolUse uses camelCase payloads (`toolName` / `toolInput`)
and may call `write` / `search_replace`. `ark-mcp --hook` accepts both Claude and Grok
shapes and returns a Grok-compatible `{ "decision": "deny", "reason": "…" }` on stdout
when it blocks. The hook has `"failClosed": true`, the documented key to deny the write when the hook
cannot run.

**Trust:** the first time you open a project with hooks, run `/hooks-trust` (or
`grok --trust`) so project hooks and local MCP are allowed.

Manual MCP only:

```toml
# .grok/config.toml
[mcp_servers.ark]
command = "node"
args = ["node_modules/arkgate/bin/ark-mcp.mjs", "--root", ".", "--config", "ark.config.json"]
```

Then restart Grok or refresh via `/mcps`. Pair with CI `ark-check`; require that status if it
must block merges.

## Google Antigravity (`antigravity` / `agy`)

Antigravity loads project hooks from **`.agents/hooks.json`** (also
`~/.gemini/config/hooks.json` for user-global). Official PreToolUse **`decision: "deny"`** is a
hard block for matched tools. The host counts it only from a hook that exits `0` with valid JSON. A
hook that fails, or runs out of time, lets the write through, and no option changes that.

Optional workspace MCP is **`.agents/mcp_config.json`** (also `~/.gemini/config/mcp_config.json` /
`~/.gemini/antigravity/mcp_config.json` for user-global). Antigravity does **not** load
repo-root `.mcp.json`. Opening a repo does not write these files — run the installer, trust
project hooks, then restart (or refresh MCP with `/mcp` when you registered it).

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
| `.agents/hooks.json` | Named hook `ark-write-gate` with PreToolUse on write tools, plus `ark-session-context`, `ark-shell-check`, and `ark-turn-end-check` |
| `.agents/mcp_config.json` | Only with `--with-mcp`: official workspace MCP (`mcpServers.ark` stdio) |
| `GEMINI.md` | Instruction rule for Gemini CLI / legacy consumers sharing the tree |
| `.agents/skills/*/SKILL.md` | Agent Skills catalog (shared path with Codex) |
| `~/.agents/skills/*/SKILL.md` | Canonical home catalog (`--antigravity-home` / `--agent-homes`) |
| `AGENTS.md` + CI | Shared with other hosts |

**Write tools covered:** `write_file` (`Path`, `Content`, `Append`) and `edit_file` (`Path`,
`Target`, `Replacement`). The [vendor documentation](https://antigravity.google/docs/hooks/) names
these tools and compares the matcher with that exact name. The matcher also keeps the retired names
for an older Antigravity: `write_to_file`, `replace_file_content`, and
`multi_replace_file_content` (`TargetFile`, `CodeContent`, `TargetContent`, `ReplacementContent`,
`ReplacementChunks`). `ark-mcp --hook` reads both forms from `toolCall.name` and `toolCall.args`.

**Answer:** always exit `0`, with one JSON object on stdout: `{ "decision": "allow" }` or
`{ "decision": "deny", "reason": "…" }`. The violations are also on stderr. Ark tests this with
started hook processes and the documented payloads. A run inside the Antigravity application is **not
verified**.

**Honesty:** hard for listed ops when installed + trusted, and for `hard:true` only with
runtime-observed covered PreToolUse evidence (same ladder as Claude/Grok). Alternate tools,
`run_command` shell writes, and human edits still rely on required CI. Doctor reports installed
evidence under host `antigravity`.

**Do not** confuse with the instruction-tier `gemini` tool id (GEMINI.md only) — selecting
`antigravity` also refreshes `GEMINI.md` for shared consumers without removing the separate
`gemini` install path.

## OpenCode

OpenCode has no hard write hook. It supports plugin hooks such as `tool.execute.before` and MCP
servers (`opencode.json` / `~/.config/opencode/opencode.json`). Plugin coverage is **not** a complete write boundary
(subagent and alternate tool paths may bypass).

Install:

```bash
npx ark-check --install-agent-gates --tools opencode
```

| File | Role |
|------|------|
| `opencode.json` | Only with `--with-mcp`: merges local MCP server `ark` (`type: "local"`, command argv) |
| `.opencode/skills/*/SKILL.md` | Optional skill catalog when skills are installed |
| `AGENTS.md` + CI | Shared with other hosts |

**Write path (honest):** nothing blocks a write on OpenCode. The agent runs the CLI, and CI is the
gate. An optional experimental plugin template lives at
`templates/hooks/opencode-ark-write-gate.mjs` (copy into `.opencode/plugins/` if you want
best-effort `tool.execute.before` → `ark-mcp --hook`). Never claim hard write for OpenCode.
Pair with required CI `--strict-merge`.

Doctor reports an `opencode.json` / `opencode.jsonc` MCP registration as advisory-write evidence
for host `opencode`; without one it says that the CLI and CI are the gate.

## fx

fx (Vercel, stable **v0.0.21**) is an **advisory** host. Stable fx has no pre-write hook:
command hooks live on the fx **dev channel** only. ArkGate does **not** ship a `.fx/hooks.json`
hard-write adapter in this change. Follow-up: add that adapter after stable fx ships hooks.

Install:

```bash
npx ark-check --install-agent-gates --tools fx
```

| File | Role |
|------|------|
| `.agents/skills/*/SKILL.md` | Native skill catalog. fx also reads `.fx/skills` and home catalogs. Duplicate skill names make `$name` load **neither** skill. fx does **not** follow symbolic links in `~/.fx/skills/`. |
| `.mcp.json` | Only with `--with-mcp`: stdio server `ark` with a `command` **array**. No secrets in the file. |
| `AGENTS.md` + CI | Shared with other hosts. Required `arkgate-check --strict-merge` is the merge gate. |

**Write path (honest):** nothing blocks a write on stable fx. The agent runs the CLI, and CI is
the gate. Never claim hard write for fx.

**MCP trust:** fx ignores project servers in `.mcp.json` until you run `/trust` or
`/mcp approve ark` (or `fx mcp approve ark`).

Doctor reports a `.mcp.json` Ark registration as advisory-write evidence for host `fx`. Detect
fx from a project `.fx` / `.fx.json`, or from `AI_AGENT=fx` on a shell that fx started.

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
- stdin (Codex): JSON `{ "tool_name": "apply_patch", "tool_input": { "command": "*** Begin Patch…" } }`
- stdin (Antigravity): JSON `{ "toolCall": { "name": "write_file|edit_file", "args": { "Path": …, … } } }`
- exit `0` → allow; exit `2` → block, human-readable violations on stderr (Antigravity: see below)
- Grok: `{ "decision": "deny", "reason": "…" }` on stdout when blocked
- Antigravity: **stdout `decision` is required** — allow → `{ "decision": "allow" }`; deny →
  `{ "decision": "deny", "reason": "…" }`. The exit code is `0` in both cases
- plumbing problems (no stdin, malformed payload, non-file tools, non-source files, files outside
  `--root`) never block; Antigravity still emits `{ "decision": "allow" }` on those fail-open paths.
  "Outside `--root`" is judged after realpath: `/tmp` vs `/private/tmp` or a symlinked checkout is
  the same workspace and is gated. On a disk that ignores letter case, the name on disk counts:
  `SRC/domain/x.ts` is `src/domain/x.ts`. A relative path is relative to the payload `cwd`; without
  one, to the hook process directory, or to `--root` when that directory is not in the project. A
  write through a link is judged by the layer of the real path when `include` reaches that path. A
  file that `include` reaches only through a link is judged under the path of the link, also when
  the write names the real path
- a file that the scan skips gets no verdict, as in `ark-check`: a path that no `include` entry
  reaches, `exclude`, test files (`*.test.*`, `*.spec.*`) and skipped folders (`__tests__`, `tests`,
  `dist`, …) below the `include` entry. A file in a `layers[].exclude` folder is a declared hole:
  the hook allows it, and `ark-check` still reports `CONFIG_UNCLASSIFIED_FILES`
- one contract governs one file. A file below a nested `ark.config.json` outside the scope of the
  session contract is judged by the nested one, also when one patch touches both projects; the first
  deny wins. Inside that scope, the session contract keeps judging, and a new nested contract is
  denied (`POLICY_WEAKENING_BLOCKED`) unless the contract session is on
- a gate that **cannot run** blocks every governed source write (exit `2`, `WRITE_GATE_UNAVAILABLE`,
  plus the host deny JSON): `ark.config.json` missing / unparsable / invalid, a referenced ArkRules
  file missing or invalid, or `dist/` missing or broken. No checker, no write. This applies to
  existing files too: the same-file ratchet never cancels a contract failure. Writes to the law
  files (`ark.config.json` and every ArkRules file it references under `arkRules`) are still
  allowed so the contract can be repaired, but a write or `apply_patch` delete that would leave
  one unloadable is denied (`WRITE_GATE_UNAVAILABLE`)
- Codex `apply_patch`: Ark follows the sections in order, as the Codex engine does (empty
  `Add File`, `*** End of File`, a first hunk without `@@`, a file named two times, `*** Move to:`
  judged at the destination, a heredoc around the patch). Files outside `--root` are skipped, and
  the rest of the patch is still judged. When Ark cannot follow a section, each file that it did
  read gets the single-file check, and a stderr notice names the files that were not judged; those
  stay CI-backed. Such a section for a law file is denied. An edit whose `old_string` is not in the
  file gets the same notice
- a payload that does not arrive in 20 s on a non-blocking stdin is denied (`WRITE_GATE_UNAVAILABLE`)
- the hook runs the same file-local extra planes CI runs on that file: enforced ArkRun editor
  sensors, enforced ArkRules structure sensors (`ARKRULE_STRUCTURE`), and enforced ArkOrder editor
  sensors (`ARKORDER_KERNEL_IN_DOMAIN`, `ARKORDER_GENERIC_UPDATE`, …), under the same
  classification floor, which counts the new file too. Cross-file evidence (invariant coverage,
  missing plane roots) stays CI-authoritative
- `safety.maxAnyCasts` and `safety.maxTsSuppressions` are project totals: the `apply_patch`
  preflight and `ark-check` check them, and Write/Edit does not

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

**Invalid contract.** When `ark.config.json` cannot be read, does not parse or validate, or a
referenced ArkRules file is missing or invalid, ESLint does not crash. The file gets one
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
on disk. Files the CLI walk skips (`*.test.*` / `*.spec.*`, `.d.ts`, and `tests`, `__tests__`,
`fixtures`, `examples`, `dist` and similar folders below an include root) get no verdict from a
contract-driven rule. Inside that envelope, ESLint uses the same layer glob specificity, rule decision,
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
array is tried in order, and a `*` may sit mid-pattern. A bare specifier that no pattern matches
is looked up below `baseUrl`. An emitted extension names its source (`./db.js` → `db.ts`). A
declaration next to JavaScript (`leg.d.ts`, `leg.js`) names that JavaScript, because the program runs
it. A declaration alone, a `.json` file or a style file is not a layer edge. Parsed tsconfigs are cached and re-read
when the file changes; a new, nearer `tsconfig.json` or `ark.config.json` is seen within two
seconds. Not claimed: TypeScript project references, catch-all `*` mappings,
package/workspace bare imports, or symlink hops. Those stay CI / preflight / write-gate truth.

Outside that envelope—packages/workspaces, symlinks, CommonJS, `import = require`, dynamic
imports, virtual creates/deletes, unresolved targets, or complete cross-file candidates—ESLint
emits no layer-parity verdict. Use `ark preflight`, `ark_prepare_change`, the complete
ApplyPatch hook, or final strict CI; those paths consume the canonical resolved facts.

Additional rule notes:

- Relative and tsconfig-aliased imports resolve only to existing on-disk TS/JS targets; package bare imports are left to CI/TS.
- Value forbidden edges error (same pass/fail as `arkgate-check`). Type-only forbidden edges that are not `peerIsolation` walls are **placement debt**: a warning on `ark/architecture-advisory`, never an error — align with doctor `typeEdgePolicy`.
- `no-forbidden-globals` applies from the file layer’s `forbiddenGlobals`; the `globals` option is only a standalone fallback when no project config applies, never an override that weakens the project contract. Layers without either surface are not inventively restricted. It sees dotted access (`Date.now`), static bracket access (`Date['now']`, ``Date[`now`]``, `globalThis['fetch']`), and destructuring from a global (`const { now } = Date`, `const { now: n } = globalThis.Date`); a dynamic key is a use of the path before it: `process.env[k]` is reported when `process.env` or `process` is listed, and `Date[k]` with only `Date.now` listed is not. `process` also owns exact value imports of `process` / `node:process`; type-only forms, subpaths, and `child_process` stay excluded. If the same layer also denies the `process` capability, this rule is the single `FORBIDDEN_GLOBAL` voice.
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
- The ArkRun, ArkOrder, and ArkRules rules read the syntax tree with the TypeScript package of the
  project, as ark-check does. A project without one gets a text scan, which can miss a form.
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
on:
  pull_request:
    # The draft skip below is green, so "Ready for review" must start a new run.
    types: [opened, synchronize, reopened, ready_for_review]
```

```yaml
# Generated workflow: draft skip inside the script (not a job if:); PR fetches base fail-closed.
- name: Ark architecture check
  env:
    ARK_CACHE_DIR: ${{ runner.temp }}/arkgate-cache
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

**Drafts:** GitHub does not start a run on "Ready for review" unless `types` names
`ready_for_review`. Without it, the green status of the skipped draft run stays on the commit and
the pull request can merge unchecked. Doctor names this gap `enforcement-ci-draft-not-rechecked`.
`arkgate upgrade` updates a workflow that you did not edit. In a workflow with your edits, add the
`types` line yourself.

**A package inside a repository:** GitHub reads workflows only at the top of the repository. When
the Ark project is a subdirectory, a workflow file in that subdirectory never runs. ArkGate does not
write there: `ark start` and `--install-agent-gates` print the workflow and its path at the
repository top, and you add it. That workflow sets `defaults.run.working-directory`. Doctor and
`--require-gates` read the top directory, and count a run only when it checks this project: by
`working-directory`, by a `cd`, by `--root`, or by the `root` input of the Action. A path that only
the runner knows (a variable or a matrix value) and a workspace filter (`pnpm --filter`, `npm -w`)
are not proof.

**Command forms that count:** `npx`, `npm exec --`, `pnpm exec`, `pnpm`, `yarn`, `yarn run`, `bunx`,
`bun x`, `node_modules/.bin/…`, and a `package.json` script that runs the check. `npm exec` without
`--` does not count, because npm then takes the flags for itself. A command can continue on the next
line with `\`.

**Lint and typecheck steps:** the generated workflow adds a step only for a script that the
`package.json` of the project has, by its own name (`typecheck`, `type-check`, `check:types`, `tsc`;
`lint`, `lint:ci`, `check:lint`, `eslint`). It adds none for a script that only a nested package has.

The required status command is `arkgate-check --strict-merge` (alias `--strict`): import edges
plus created-path `domain-logic-in-ui` when a Git base exists. The composite Action already runs
`--strict` and exports `ARK_POLICY_BASE_REF`; it needs no extra flags. Generated CI still adds
`--fail-on-new-smells --base-ref` when the SHA is resolvable (stricter than created-path).
On **pull_request**, a missing base after `git fetch` fails closed. On **push**, first-push
all-zero / unresolvable `before` keeps `--strict-merge` without the full smell ratchet (EH04).
When the base commit has no contract (the pull request that adds Ark, and the push after its merge),
there is nothing to compare: the run prints a note and keeps the rest of `--strict-merge`.
Residual, path-only moves, unrelated work, and worsened rules in existing files stay green on
the merge command. The generated write hooks share the delta and golden-pattern repair hint.
MCP exposes the result but stays advisory.

**Facts cache:** defaults to `$XDG_CACHE_HOME/ark-facts` or `~/.cache/ark-facts` when
`ARK_CACHE_DIR` is unset — the second local/self-hosted run is often ~20× faster. Generated CI
and the Action keep it outside the checkout (`${{ runner.temp }}/arkgate-cache`) and restore it with
`actions/cache`. A cache directory that holds a committed file is ignored. See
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
- uses: pedroknigge/arkgate@v4.10.3 # same version as the arkgate devDependency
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
| `cache` | `true` | Restore the facts cache in a directory outside the checkout. |
| `changed` | `false` | Check only the files that the pull request or push changed, plus their import closure. The base is the pull-request base or the commit before the push, so the checkout needs `fetch-depth: 0`. Without a usable base (first push, shallow checkout) the Action says so and checks the whole tree. |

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

`--strict-merge` requires strict config plus the shared gate files (`AGENTS.md` and the CI
workflow; an MCP registration is optional, but a present one must bind this project) and fails on safety diagnostics. `--strict` is a compatibility alias. Neither
profile requires an editor hook; add `--require-write-hook <host>` (`claude`, `grok`,
`antigravity`, `cursor`, or `codex`) only when CI must verify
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
example `globalThis.Date.now()`). A layer that forbids `globalThis` itself forbids each of these
reads. This is not whole-program data-flow analysis: computed property
names, aliases of dotted members, and cross-file symbol provenance are outside the current
envelope. When callers omit the `typescript` option, AICodeGate retains its conservative literal
fallback and does not claim symbol-aware parity; the shipped `ark-mcp` path supplies TypeScript.

Adopting Ark on an existing codebase with violations? Freeze them once and ratchet down:

```bash
npx ark-check --update-baseline --contract-session   # writes .ark-baseline.json — commit it
npx ark-check --baseline                             # only NEW violations fail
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
call `ark-check` / `arkgate-check` via `npx`, `pnpm`, `yarn`, `npm`, or `node`. In `AGENTS.md`,
`CLAUDE.md`, and the host rule files it adds the flag to the generated check command. Those
writes are outside the three law files (`ark.config.json`, `arkrules/`,
`.ark-baseline.json`) and are announced (`Synced --baseline into: …`). When the last debt is gone,
the command deletes the baseline and takes the flag out of the same files. The matcher
does **not** append `--baseline` to YAML that only *names* the check — a
`concurrency.group` such as `ark-check-${{ github.ref }}`, or a job id `ark-check:`.
