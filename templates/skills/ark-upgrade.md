---
name: ark-upgrade
description: Upgrade ArkGate. Preview first, keep customized files, then apply.
---

# /ark-upgrade — managed ArkGate upgrade

**Contener · Guiar · Ordenar.** In plain words: contain the write, guide the next
step, order leftover mess. This door is **Contener**: keep the pin current.
Skills never enforce — CLI / hooks / CI do.

**When:** bump the published `arkgate` package and refresh managed gates.
**Not when:** session 0 (`/ark-adopt`) or leftover design (`/ark-explore`).

## When / not when

| Use `/ark-upgrade` when… | Do **not** use it when… |
|--------------------------|-------------------------|
| Bump the pin and refresh managed gates | Session 0 / path missing → `/ark-adopt` |
| Preview then `--apply` in this turn | Leftover design / map → `/ark-explore`; apply Shape → `/ark-autopilot` |

## Steps

1. Preview: `arkgate upgrade` (no writes). Default is **hosts keep** — do not retire other hosts’ skills.
2. Apply in this turn: `arkgate upgrade --apply`. It updates the package and then writes the managed files. With `--no-install` it writes only the previewed files and needs `--plan-digest`.
   Exit 4 means: the package is updated, the files are not, because a file with local edits has a new template. Read that preview, then run the printed `Next:` command.
   Exit 2 means: a deleted file waits for consent, and the other files are written. Exit 5 means: the files are up to date, but a hook command of the project fails. Fix it.
3. Re-run `arkgate-check --doctor`. Customized files stay unless you name them with `--accept-path <file>` (or `--refresh-skills` for every customized skill).

## Checklist

- Preview unions `--tools` with hosts already in the repo. Multi-agent trees keep every host.
- Apply must run the package install of the new pin. Do not skip `npm install` unless `--no-install` is explicit.
- Refresh AGENTS.md **and** CLAUDE.md (same projection schema).
- Prefer project `.agents/skills`. Do not duplicate the catalog into `~/.codex/skills`.

The preview is the source of truth. Do not treat a filename or package version as proof of ownership.

## Autonomy contract

Invoking this skill **is** the approval. Preview, then `--apply` **in this turn**.
Stopping at preview is incomplete unless the probe failed. A customized or conflicted file does
not stop the others: it stays, the output names it, and you report it. Ask before you replace it.

If post-upgrade verification is red: **STOP**. Do not edit tests, titles, or config in the upgrade turn. Report `failing[]` and `behaviorChanges[]` and hand off. Incomplete? yes.

For session 0, start with `/ark-adopt` (or `ark-check --recommend`); brownfield
honesty is `/ark-adopt` before this upgrade flow.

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

**After upgrade:** refresh projection; re-doctor; compass residual still drives process, not scores.

## Suggested improvements (what to try next)

After `ark upgrade` (preview or apply), read the human **Suggested improvements** block: only the items
that are new since the previous version. JSON **`whatsNew`** and `--verbose` list all of them. Each item
has a concrete try/inspect action (advisory only — not a score). The items that need an action from you:

1. **Codex** — the upgrade writes `.codex/hooks.json`. Restart Codex/local Desktop, open `/hooks`, and
   trust each new or changed hook. Then inspect `doctor.writePath` after a governed `apply_patch`:
   only a complete runtime-observed local patch is hard; every other path still relies on required CI.
2. **Hooks beside the write gate** — contract summary at session start, a turn-end check of the work
   tree, and advice before a shell write. `ark-check --doctor --all` shows them for each host. They
   are not a write boundary.
3. **MCP server** — optional. New installs do not register it; the write hook, the CLI, and CI do not
   need it. A registration that is there stays. To opt out, delete the `ark` entry; no upgrade adds
   it back. After a package bump, restart it: a stale process returns `PROCESS_PACKAGE_STALE`.
4. **Customized skills** — `skillDrift`; `--refresh-skills` rewrites them, only with consent.

Never invent gate verdicts from these suggestions. Missing residual is honest empty, not green.

## Field truth (package install + skills + multi-project MCP)

| Situation | Honest product behavior |
|-----------|-------------------------|
| CLI version == `node_modules` but npm registry is ahead | `--apply` **installs** (does not false-skip). Inspect `reasonCode: BEHIND_REGISTRY`. |
| Offline / `npm view` failed | May skip with `REGISTRY_UNAVAILABLE` + `suggestedInstallCmd` — do not invent a version. |
| Skills customized after install | Preserved by default. Preview `skillDrift` shows counts. **`--refresh-skills`** rewrites customized *skills* only with consent. |
| Conflicted managed assets | The file stays and is named; the other files are updated. Replace it only with consent. |
| The project starts the hooks with its own launcher | A command with an Ark mode flag (`--hook`, `--session-context`, `--shell-hook`, `--stop-hook`) and `--config …ark.config.json`, `--hook-repair`, `--fail-on-new-smells`, or `--root-env` is an Ark hook. `--root` alone is not enough: such a hook belongs to the user. The upgrade keeps the launch text byte for byte and uses it for a new session hook. New shell and turn-end hooks use the generated launcher. Only a launch text that ArkGate generated is replaced. |
| The launcher refuses the new package version | The upgrade starts each launcher one time and prints `Hook command FAILED` with the command, the exit code, and the error line, and exits 5. The output says for which hosts the write gate is off and which hosts deny each write: fix the launcher in this turn. |
| A host file with hooks is not JSON (a comment, for example) | It stays, and the output names the line. No option replaces it. Repair the file, then run the upgrade again. |
| Files from `start` or `init`, never edited | `ark.managed.json` proves it: they are `stale` and update with no flag. Installs of 4.8.24 to 4.10.2 (with Bun: 4.9.5 to 4.10.2) have no record; the upgrade knows their published templates. A file without that proof stays, and the output says so: compare it before you replace it. A recorded file that the user deleted needs consent. |
| A customized gate, rule, or workflow file | Preserved. The preview prints the exact `--accept-path <file>` command for it. `--accept-conflicts` does not change it. |
| Multiple checkouts / monorepo packages | One `expectedRoot` per project; upgrade **each** pin; restart MCP after bump; prefer project-local CLI until identity matched **and** process version aligns. |
| Stale `~/.agents/skills`, leftover `~/.claude/skills` copies, or other host folders | Shared home is one real copy at `~/.agents/skills` (never downgrade). Claude gets an adapter symlink. Refresh: `--install-agent-gates --skills-only --agent-homes --force`. List leftovers: `arkgate skills doctor`. Clean: `arkgate skills doctor --fix` (moves into `~/.agents/.skill-trash/`). Project skills may lag with the pin. |
| Package moved; teammate still has old `/ark-*` skills | Doctor and `ark-check` warn. Refresh **skills only** (no re-adopt, no layers rewrite): `--install-agent-gates --skills-only --force`. |
| Active host not in `--tools` / manifest | Preview `hostSelection` notes it and suggests `--tools` expansion. |

**Post-apply:** read `postUpgradeChecks` (advisory). Confirm pin↔CLI, run doctor (compass + deepModuleCoach),
`agents-md --check`, `ark status --json`, and MCP version note if MCP was used.


## Dual engine (mandatory)

Use the semantic sensor (`ark-check --doctor --json` plus the strict contract
check) and direct inspection of every managed file the preview will change.
Neither signal replaces the other.


## MCP workspace binding (only when the optional Ark MCP is registered)

Before any `ark_*` MCP tool, call `ark_identity` with `project.expectedRoot` set to the exact
workspace root. Continue only when `binding.status === "matched"` and `authoritative === true`;
retain `projectIdentity.projectId`, then pass both `expectedRoot` and `expectedProjectId` under
`project` on every later MCP call. If identity is missing, mismatched, unverified, or the root is
uncertain, do not consume MCP analysis: use the workspace-local CLI and report that MCP
restart/retargeting is required. `ark://manifest` never satisfies this preflight.

**Process package honesty:** every tool response includes `processPackage` (`processArkgateVersion`,
`projectInstalledVersion`, `processPackageMismatch` / `processStale`, `nextAction`). After
`npm install arkgate@…`, **restart/retarget MCP** so process version matches install. From 4.6.4,
a stale MCP is non-authoritative: `ark_identity` diagnoses it and project tools return
`PROCESS_PACKAGE_STALE` until restart. Prefer project-local CLI meanwhile. A modern stale global
`ark upgrade` hands off automatically; pre-4.6.4 globals need one `npx arkgate upgrade` entry.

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
4. After upgrade, leftover architecture work is **`/ark-autopilot`** (never invent `mechanical-safe`).
5. CLI helpers: `ark-check --rules-inventory --json`, doctor JSON `rulesUnderContract`, sensors emit `ARKRULE_*` / `INVARIANT_UNCOVERED` / `INVARIANT_CATALOG_EMPTY` with `evidence.arkruleId`.
6. Schema `1.3` extras stay off unless already on. Pin teaches `arkgate/runtime` and `arkgate/order` (same tarball), not a second install. Wire after upgrade via `/ark-runtime` / `/ark-order`. Do not invent `/ark-run`.


### Upgrade + ArkRules
- Refresh skills + note if templates gained ArkRules deepen; do not force consumers to adopt `arkRules`.
- After upgrade: doctor `rulesUnderContract` if map exists; dual-truth note if `--no-install` left package pin old.

### Upgrade + extras
- Schema `1.3` extras (`arkRun` / `arkOrder`) stay off unless already on. Do not turn extras on during upgrade.
- Pin teaches `arkgate/runtime` (same tarball). `@arkgate/runtime` is retired. Do not send agents to the retired companion; the kernel guide is `node_modules/arkgate/docs/package-surface.md`.
- After 4.8.2, customized skills may lag — opt-in `--refresh-skills` with consent so the closed catalog picks up four-plane deepen + `/ark-order`. Add a name only with a live ROADMAP item.

## Safety contract

- Always invoke the **project-local** CLI (`npx arkgate` /
  `node node_modules/arkgate/bin/ark.mjs`). Bare PATH `ark` / `arkgate` is unsafe
  when a global 2.x install shadows the project (mutative legacy upgrade).
- `ark upgrade` (managed era) is read-only. It reports the selected profile and hosts, every
  managed asset, its content state, and the exact next command.
- `ark upgrade --apply` updates the dependency and lockfile, then the newly
  installed CLI writes the managed files. When a file with local edits also has a
  new template, it writes no file, exits 4, and prints a preview and one next command.
  An upgrade that starts from 4.10.2 or older always stops at that preview.
- The no-install preview's `nextCommand` includes
  `--plan-digest <sha256:…>` and applies only that exact candidate. A changed file
  or selection invalidates the digest instead of being overwritten.
- A missing or conflicted asset that is recorded as managed is not written without
  consent, unless the missing file is gitignored (`absent-local`, for example a
  per-machine `.claude/settings.json` in a fresh worktree): that file is recreated.
  The other files are written. Obtain user consent before `--accept-conflicts`
  or `--accept-path` on a real deletion or conflict. Every blocked asset carries
  `reason` and a `nextCommand`, which is a preview.
- Customized files are preserved. Unrelated source files and similar filenames
  are never adopted. The command never writes a Codex home or another global
  directory implicitly.
- Do not combine this flow with legacy `--force`, `--migrate-commands`, or
  `--codex-home` repair commands. Diagnose any older adoption debt separately.

## Read the states

| State | Meaning | Action |
|---|---|---|
| `current` | Content identity matches the candidate. | Record/adopt safely; metadata-only stamps may refresh. |
| `stale` | Recorded managed content still matches its old identity. | Safe candidate replacement. |
| `missing` | Candidate is absent and is not a gitignored local file. | Create if new; require consent if a recorded asset was deleted. Read `reason` and `nextCommand`. |
| `absent-local` | Recorded file is missing and gitignored (per-machine file in a fresh worktree). | Recreate it. No consent. |
| `customized` | User content diverged without a competing managed base. | Preserve it. Opt-in rewrite of one file: `--accept-path <file>` (its `nextCommand`). All customized skills: `--refresh-skills`. |
| `accepted` | The user named this file with `--accept-path`. | Replace it. In a host hook file only the Ark hooks change; other content stays. An `AGENTS.md` of the project is refused: use `agents-md --write`. |
| `conflicted` | Both managed base and user content diverged. | Preserve it and name it. The other files are written. Replace it only with consent (its `nextCommand`). In a host hook file the Ark hooks are updated without a conflict. |
| `retired` | A recorded asset is no longer selected by the candidate. | Preserve its file and manifest identity; take no action. |

## Procedure

1. **Resolve the project CLI (mandatory before any upgrade command).** Prefer the
   **project-local** binary — never bare `ark` / `arkgate` from PATH unless you
   prove it is this project's install.

   Resolution order:

   1. `node node_modules/arkgate/bin/ark.mjs` from the repository root (both `arkgate`
      and `ark` package bins map to this file).
   2. Package-manager exec from the project: `npx arkgate`, `pnpm exec arkgate`,
      `yarn arkgate`, etc.

   **Do not** use bare `ark` / `arkgate` from PATH unless `which ark` (or the
   resolved realpath) is under this project's `node_modules/arkgate`, or the
   binary reports the **same** version as `node_modules/arkgate/package.json` and
   supports managed upgrade.

   **Capability probe (abort if missing):** run
   `node node_modules/arkgate/bin/ark.mjs upgrade --help` (or the resolved local
   equivalent) and require a **managed upgrade** surface — help text must mention
   `--plan-digest` (and read-only `upgrade --json` preview). If the only available
   CLI is old (global Homebrew / npm global 2.x, or any binary whose help lacks
   `--plan-digest`), **stop**: skill incomplete; do **not** preview or apply.
   Global 2.x `ark upgrade` is mutative and can rewrite managed skills, forcing a
   later `--accept-conflicts` recovery.

   **Recovery (preferred → optional):**

   - Preferred: package-manager runner from project / `--root`
     (`npx arkgate upgrade …` / `pnpm exec arkgate upgrade …` / `yarn arkgate upgrade …`).
     This works when arkgate is **hoisted** and a nested package has no shallow
     `node_modules/arkgate`.
   - Secondary: `node node_modules/arkgate/bin/ark.mjs upgrade …` from the
     **workspace install root** (not a nested package lacking a local install).
   - Optional: refresh a global install with `npm i -g arkgate@latest` only if the
     user wants a global binary; still prefer project-local for this procedure.

   Record the resolved CLI path/version, read
   `node_modules/arkgate/package.json`, query `npm view arkgate version`, identify
   the repository package manager, and open the intervening entries of the changelog
   (`github.com/pedroknigge/arkgate/blob/main/CHANGELOG.md`; it is not in the npm package).
   Without network, read `postUpgrade.behaviorChanges` after the apply and name that source.
   Do not infer “latest” from `node_modules` alone.

2. **Preview managed content.** Using the **project-local** CLI from step 1
   (never a bare PATH `ark` that failed the probe), run:

   ```bash
   npx arkgate upgrade --json
   # or: node node_modules/arkgate/bin/ark.mjs upgrade --json
   ```

   Pass `--root <path>` and `--tools <active-host>` when selection would otherwise
   be ambiguous. Open the reported files that matter to this repository. Confirm
   that customized files remain non-applying and that any deletion/conflict stays
   as it is.

3. **Update.** If the registry is newer **or** CLI == pin but registry is ahead
   (field false-skip is fixed), run (project-local CLI):

   ```bash
   npx arkgate upgrade --apply
   ```

   This updates through the detected package manager (registry-aware) and hands control to the new
   package, which writes the managed files. On skip, read `reasonCode` / `suggestedInstallCmd` — agents
   must not invent recovery. Exit 0, 2, or 3: the files are written, continue with step 5. Exit 4, or a
   preview from an older starting version: continue with step 4.
   If already current (`ALREADY_CURRENT`), retain the read-only preview and still read `whatsNew`
   + `skillDrift`.

   For pnpm repositories with `minimumReleaseAge`, put the exception on
   `minimumReleaseAgeExclude` in pnpm config or `pnpm-workspace.yaml` (a CLI
   flag is not enough) when the new release is still cooling off, or keep using
   `npx --package=arkgate@<pin>` until the package is mature. Prove
   `pnpm install --frozen-lockfile` succeeds after a local add.

4. **Apply only the reviewed candidate.** Review the new preview, then run
   the preview's **exact** `nextCommand` as emitted (JSON field / human “Apply the
   exact preview with: …”). That command is already **project-local**
   (`npx arkgate` / `pnpm exec arkgate` / `yarn arkgate`, or the path of the installed CLI when you
   are not in the project directory — never bare PATH `ark`).
   Do **not** rewrite it to bare `ark upgrade`; pasting through a global 2.x PATH
   reintroduces the mutative footgun. Shape:

   ```bash
   npx arkgate upgrade --apply --no-install --plan-digest <preview-digest>
   ```

   If recorded deletion/conflict recovery is desired, ask first and then add
   `--accept-conflicts`. Never add it merely to make the run green.

   If the user wants the current template of one customized file, ask first, then run the
   `nextCommand` of that file (`--accept-path <file[,file]>`). It is a new read-only preview;
   apply it with its own digest. The edits in that file are lost, so show the diff before.

   If customized **skills** should match package templates after pin bump, ask first and add
   `--refresh-skills` on the digest-bound apply (or a new preview that includes the flag). Never
   add it merely to make the run green. Run a second preview and require `summary.changed: 0`
   (unless more deliberate refreshes remain).

5. **Verify enforcement and architecture (post-upgrade checks).** Read apply JSON
   `postUpgrade` (`verdict`, `failing`, `behaviorChanges`) and `postUpgradeChecks` when present.
   Exit 3 means the files were applied and the architecture check is red. Exit 2 means a deleted or
   edited file still waits for consent. Read `hookLaunchers`: `ok: false` is a write gate that is off. Also run:
   `npx arkgate-check --doctor --json` (or the project-local `ark-check`) and
   the same fail-closed architecture command used by managed apply (normally
   `npx arkgate-check --root . --config ark.config.json --strict-merge --json`; add
   `--baseline .ark-baseline.json` when that file exists, as the upgrade and CI do).
   Require `completeness: "complete"` and `ok: true` before calling the upgrade done.
   If post-upgrade verification is red: **STOP**. Do not edit tests, titles, or config in the upgrade turn. Report `failing[]` and `behaviorChanges[]` and hand off. Incomplete? yes.
   Handoff is `/ark-autopilot` after the report; do not regenerate a baseline without
   explicit approval. Confirm `doctor.improvementCompass` and
   `doctor.deepModuleCoach` honesty. Run `npx arkgate agents-md --check` and
   `npx arkgate status --json`. If MCP was used, restart MCP after package bump and re-bind
   identity. Treat provider-unavailable CI required-check evidence as `unverified`, never as proof
   that merges are blocked.

## Active host vs deferred hosts

**Active host:** its repo-local gate, skills, MCP/advisory surface, doctor evidence,
and strict check must be coherent before completion.

**Deferred hosts:** inactive hosts may remain untouched and must be named with a
future repair command when relevant. Deferred hosts never make Incomplete? `yes`
once the active host and shared repository surfaces are verified. A temporary
upgrade path or an actively selected host is not deferred.

The managed manifest retains the selected host set, so a later preview does not
silently switch to a different host. Home-level Codex setup is separate and is
never an implicit side effect of this skill.

## Subagent fan-out (optional, host-dependent)

Parallelize independent preview, changelog, and enforcement checks when the
host supports isolated subagents; otherwise fall back to sequential execution.

## Completion contract (skill incomplete if missing)

Skill incomplete if missing any required verification or any field below.

End with exactly this structure:

### Completion
- **Sensor:** commands/tools run
- **Opened:** real project and changelog paths read
- **Active host:** host and verified status
- **Deferred hosts:** `none` or host plus future action
- **Result:** old → new version and managed-upgrade outcome
- **Planes:** one-line split of residual **[Layer]** vs **[ArkRules]** vs **[ArkRun]** vs **[ArkOrder]** (or `n/a` if unused)
- **Compass:** top residual lenses | `n/a`
- **Handoff:** `/ark-…`, CLI action, or `none`
- **Incomplete?** `no` or `yes — <missing work>`

When `doctor.productHonesty.finished` is `false`, **Incomplete? no** is disallowed. Write `yes — <pilotLoop.extractionCard.move or residual>`.

If a required verification did not run, a hook launcher failed, or a file still waits
for consent, report the task incomplete. If post-upgrade verification is red: **STOP**. Do not edit tests, titles, or config in the upgrade turn. Report `failing[]` and `behaviorChanges[]` and hand off. Incomplete? yes.
Deferred hosts (including Codex when inactive) never make Incomplete? yes.
