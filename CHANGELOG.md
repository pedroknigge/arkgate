# Changelog

All notable changes to ArkGate (`arkgate`; formerly `ark-runtime-kernel`) are documented here or
in the immutable pre-2.0 archive linked below.

## 4.10.5 — 2027-01-02

Patch release — mutation testing skips the Claude skill adapter directory symlinks, so the publish gate can copy the tree. **4.10.4 was never published to npm.** Tag `v4.10.4` and its GitHub Release stand; `publish-npm` failed on those symlinks. Install 4.10.5 for the skill-install contract from 4.10.4 plus this fix. No `schemaVersion` bump. No required config migration. Does not close `K01` / `Z09`.

**Status: prepared.**

### Fixed

- Stryker `ignorePatterns` includes `.claude/skills`. Those paths are directory symlinks to `.agents/skills`; `copyfile` died `EISDIR` and blocked mutation on the 4.10.4 publish path.

## 4.10.4 — 2027-01-02

Patch release — skill install keeps one real copy per `/ark-*` skill in `.agents/skills`, Claude Code gets a symlink adapter, leftover host-folder copies move to trash, and `arkgate skills doctor` lists duplicates (#456). No `schemaVersion` bump. No required config migration. Does not close `K01` / `Z09`.

**Status: tagged, not published.** Tag `v4.10.4` and the GitHub Release stand. `publish-npm` failed: Stryker `copyfile` died `EISDIR` on `.claude/skills` directory symlinks. This version was never published to npm. Use 4.10.5.

Read this before you upgrade:

- **Skills.** Project catalogs stay at `.agents/skills/<name>/`. Home catalogs move to `~/.agents/skills/<name>/`. Claude Code still reads `.claude/skills/<name>` through a symlink to that catalog.
- **Upgrade leftovers.** Run `npx arkgate skills doctor` to list duplicate or legacy copies. `npx arkgate skills doctor --fix` moves owned leftovers into `.agents/.skill-trash/<stamp>/`. Restore by moving a folder back.
- **Hosts.** Do not keep a second real copy under `.grok/skills`, `.fx/skills`, `.opencode/skills`, or `~/.gemini/config/skills`. Those hosts read `.agents/skills`.

### Added

- `arkgate skills doctor [--fix] [--json] [--global|--project] [--root PATH]`. Dry run by default. Exit 0 clean, 1 findings, 2 usage error (#456).
- vendored skill placement module `bin/lib/skill-place.mjs` with install, cleanup, doctor, and uninstall (#456).

### Changed

- home skill install writes one real copy at `~/.agents/skills` and a Claude adapter when Claude is present. It no longer writes `~/.claude/skills` real copies, `~/.grok/skills`, `~/.fx/skills`, or `~/.gemini/config/skills` (#456).
- project skill install writes `.agents/skills` and a Claude adapter. Grok and OpenCode read `.agents/skills`; leftover `.grok/skills` and `.opencode/skills` copies are cleaned (#456).
- `--codex-home`, `--claude-home`, `--grok-home`, `--antigravity-home`, `--fx-home`, and `--agent-homes` refresh the canonical home catalog. The monotonic never-downgrade rule stays on that copy. Temp/upgrade `--root` still does not mutate the default home (#456).
- owned duplicate, legacy, redundant, and broken skill paths move to trash. Foreign folders are left alone (#456).

## 4.10.3 — 2026-12-28

Patch release — the MCP server is opt-in, hooks and `ark-check` use much less CPU and memory, `ark upgrade` finishes in one command, and shell writes get a check at the end of the turn (#398, #399, #450, #451). No `schemaVersion` bump. No required config migration. Does not close `K01` / `Z09`.

**Status: released.** `npm view arkgate@4.10.3 version`.

Read this before you upgrade:

- **MCP.** A new install does not register the Ark MCP server. Add `--with-mcp` to register it. An upgrade keeps a registration that you have, and never adds one.
- **Exit codes of `ark upgrade --apply`.** `2`: a file waits for your consent, and the other files can be written already. `4`: the package is updated, and the project files wait for a preview. `5`: the files are up to date, but a hook command of the project fails.
- **Upgrade from 4.10.2 or older.** The old CLI runs the first step, so run the second command that it prints.
- **Invariant tests.** A title must hold the whole invariant id, and a disabled test does not count. A gap that was hidden can now show.
- **Workspace packages.** An import by package name (`@acme/ui`) is now judged as the same import by path, built or not. A forbidden import that was hidden can now show. For a type, write `import type`.
- **Baseline.** `(process as T).env` is now named `process.env`. If your baseline holds such a use, run `--update-baseline` again.
- **Codex.** Open `/hooks` after the upgrade and trust the Ark hooks again.

### Added

- session context for each host. `arkgate-mcp --session-context --format <host>` prints the contract summary in the JSON shape of Claude Code, Codex, Cursor, Grok Build or Antigravity. Cursor and Antigravity now get a generated session hook (#399).
- turn-end check (`arkgate-mcp --stop-hook`). Before the agent ends its turn, it compares the work tree with the commit at the start of the session and holds the turn on a new violation, also after a write by heredoc, `sed -i`, `tee`, `git apply` or `node`, and also when the agent already committed it. It does not hold the same content twice, and it lets the turn end when it cannot run. It is not a write boundary (#398).
- best-effort pre-shell check (`arkgate-mcp --shell-hook`). It gives the agent a message before a shell command writes a governed file, never asks, and denies only a complete literal heredoc that breaks a rule. On Grok Build it says nothing (#398).
- doctor and the host matrix name the turn-end check per host. `operationCoverage.shell` stays `false`, and an install without the new hooks stays valid.
- exit code 4 of `ark upgrade --apply`: the package is updated, but the project files wait for a preview because a file with your edits has a new template.
- after an upgrade, each hook launcher starts one time. A failure shows the command, the exit code, the error line and the hosts whose write gate is off.
- `ark upgrade --apply` exits 5 when the files are up to date but a hook command of the project fails. Scripts must accept this new code.

### Changed

- an MCP tool that needs code not yet loaded asks for a restart if the package was replaced on disk.
- new installs do not register the Ark MCP server. The write hook, the CLI and CI enforce; the server is advisory and stays resident in each agent session. Add `--with-mcp` to `ark start`, `ark init` or `ark-check --install-agent-gates` to register it.
- a registered Ark MCP server starts with `node node_modules/arkgate/bin/ark-mcp.mjs`, without a package-manager wrapper process. `ark upgrade` moves a launch command that Ark generated and keeps your `env` and other keys. It does not change commands that you wrote.
- `ark upgrade` never adds an MCP registration that you do not have or that you removed. `ark.managed.json` no longer records MCP registration files.
- doctor, report and gate checks treat the MCP server as optional. A registration that is present but does not serve this project still fails `--require-gates`.
- for `ark start --tools codex`, the JSON field `runtimeActivation` is present only when the run writes or already has a Codex MCP registration.
- new kernel option `disposeTimeoutMs` (default 5000) limits the wait of `dispose()`. After the limit, a step or a compensation that ends is not saved, and `resume()` runs it again.
- a workflow that starts while the kernel drains is saved before `start()` rejects with `WorkflowDisposedError`, so `resume()` on a new kernel can run it.
- When a tsconfig cannot be read, the hook names each import that it could not judge.
- The doctor lists of files that nothing imports and of flat parents follow workspace links, package imports and nested tsconfigs.
- an invariant is covered only by a title that holds its whole id. `INV-TOTAL-CAP` or `INV-TOTAL_max` no longer covers `INV-TOTAL`; put a space or a colon after the id.
- a disabled test (`it.skip`, `it.todo`, `xit`, or a test inside `describe.skip`) no longer covers an invariant; `it.each`, `it.only`, `it.concurrent` and `it.prop` titles now do.
- when test files exist but none names an enforced invariant, ark-check reports `tests-disappeared` and `--strict-config` fails; before, it reported missing test globs and passed.
- a patch that touches several Ark projects is judged by the contract of each project
- validate_code and ark_prepare_write report FILE_OUT_OF_SCOPE for a file that ark-check does not scan
- for a monorepo package, a CI run counts only when it checks that package (`working-directory`, `cd`, `--root`, or the Action `root` input).
- `start`, `init` and `--install-agent-gates` write `ark.managed.json` with the hashes of the files that Ark wrote. Commit it.
- `ark upgrade --accept-path <file[,file]>` replaces only the customized generated files that you name.
- `ark agents-md --write` names each file that it writes, CLAUDE.md included.
- in a hook file that you extended, `ark upgrade` and `--install-agent-gates` add only the missing Ark hook groups and refresh the Ark commands that you did not edit. Your entries keep their bytes.
- `ark.managed.json` records the hook modes that were installed (`hookModes`). A hook group that you remove after an upgrade stays removed in later releases.
- `ark start --remove-host grok` also removes the Grok hook file of an older release.
- Codex skips new or changed hooks until you trust them. After the upgrade, open `/hooks` and review the Ark hooks. If `arkgate` is not a dependency of the project, the write-gate command also changes: trust it again too, or it does not run.
- the host matrix and the doctor say that Grok Build ignores the output of the session and turn-end hooks, so the turn-end check cannot hold a turn there.
- the doctor no longer counts an Antigravity hook file that names only retired tools as a hard write gate.
- `ark upgrade --apply` updates the package and the managed files in one command when no file needs a decision.
- a file with your edits no longer stops the upgrade of the other files. It stays, and the output names it. Exit code 2 now means that a file waits for consent and the others can be written already.
- `ark upgrade` also updates the Ark block in AGENTS.md and CLAUDE.md of the project when nobody edited it.
- `ark upgrade` ends with the result and the next action and lists only suggestions that are new since the previous version. `--verbose` lists all.
- the skills give the CLI path first and use MCP tools only when the optional server is registered.
- the advice for `ATOMIC_PREFLIGHT_UNAVAILABLE` and the rules inventory names `ark preflight --changes <file>`.
- a title in a custom test function (`const dbIt = it.extend(...)`) covers an invariant when the call has a body and the name ends in `Describe`, `It` or `Test`, or when the file makes the function from a test function. Other calls whose name only ends in the same letters, such as `emit(...)` or `createContext(...)`, no longer count.
- a forbidden global that is read through `as`, `!` or parentheses is named by its full path: `(process as T).env` is `process.env`, before `process`. A baseline that holds such a use shows it as new; run `--update-baseline` again.
- a file that you deleted after the install is not created again without your consent.
- `ark preflight` and `ark_prepare_change` can pass while `candidateCompleteness` is `partial`, when the tree had the same gap before the change. The command and the `apply_patch` hook name what is still not judged in full.
- `ark_place` and `ark_prepare_write` return `filePath` relative to the project when the input is an absolute path inside it.
- an edit of a file that is already in an import cycle passes the write hook when the cycle keeps the same files. `ark-check` still reports the cycle, and a write that makes or grows a cycle is still denied.
- with `ark-check --changed`, an edit of any file of an import cycle that is not in the baseline fails, also when the edit does not make the cycle. Before, only an edit of the first file by name did. An edit that makes a frozen cycle smaller passes.

### Security

- `ark-check` ignores a disk cache inside the checkout when Git tracks a file in it, or when Git gives no answer. A pull request can no longer commit forged cache files that hide a violation. The run does the full check and prints `Disk cache ignored`.
- the GitHub Action and generated workflows keep the facts cache outside the checkout (`${{ runner.temp }}/arkgate-cache`). Workflows with `ARK_CACHE_DIR: .ark/cache` continue to work.
- cached facts identify a source by SHA-256 and belong to one build of ArkGate. Before, a file rewritten to match the old 32-bit hash could reuse old facts and pass the check.
- The Write/Edit hook, `validate_code` and `ark_prepare_write` find the target of an import with the module resolution of `ark-check`. A denied import through a workspace package, package `exports` or `imports`, the own package name, `..`, `baseUrl`, a second alias target, a `*` in the middle, a catch-all alias, an inherited or nested tsconfig, or `--tsconfig` is now blocked.
- a read with a dynamic key (`process.env[name]`, also through `as`, `!` or parentheses) is a use of the path before the key in ark-check, the write hook and ESLint. Pure layers that read the environment this way get new findings.
- the write hook, `ark preflight` and the resident doctor ignore a disk cache directory that Git tracks, as ark-check does.
- one unusual directive in a Codex apply_patch no longer turns the write gate off for the whole patch; Ark judges every file that it can read and names the others on stderr
- a patch section for ark.config.json or a referenced ArkRules file that Ark cannot read is denied unless the contract session is on
- a nested ark.config.json inside the scope of the current contract no longer turns the write hook off, and its creation is denied unless the contract session is on
- on a disk that ignores letter case, a path with other letter case no longer avoids the write hook or the law-file guard
- the GitHub Action with `changed: 'true'` no longer passes a push that contains a violation. It compares with the commit before the push or the pull-request base. Without a usable base it checks the whole tree. Use `fetch-depth: 0`.
- in CI, `ark-check --changed` uses the base that the job names (`ARK_POLICY_BASE_REF`, then the target branch of the pull request). It stops with exit 2 when that base is not in the checkout, and checks the whole tree when HEAD is already in the base.
- the generated workflow runs again on "Ready for review", so a draft PR cannot merge on the green status of its skipped run. `arkgate upgrade` does not rewrite workflows: add `types: [opened, synchronize, reopened, ready_for_review]` to an existing one. Doctor names this gap.
- a workflow inside a monorepo package no longer counts as the merge gate, because GitHub does not run it. `ark start` prints the workflow for the top of the repository. A package that relied on the old file now fails `--strict-merge` until you add the workflow there.
- `ark-check --changed`, `--local`, `--persona` and the GitHub Action with `changed: 'true'` check the whole tree when a `tsconfig*.json`, a `jsconfig*.json` or a resolution field of `package.json` changed. Before, a changed path alias could send an unchanged file to a forbidden layer and pass.
- a workflow line that a backslash joins to a command such as `echo` no longer counts as an ark-check run.
- the hook program reads `--root=<dir>` and `--config=<file>`. Before, it ignored this form and judged a write with the default contract, so a forbidden write could pass.
- the Write/Edit hook judges a file that `include` reaches only through a link, also when the write names the real path. Before, some of these writes passed and ark-check found them later.
- `validate_code`, `ark_prepare_write` and `ark_place` find the layer of an absolute `filePath` in each spelling of the project root (a linked checkout, `/tmp` and `/private/tmp`). Before, they gave a clean result.
- when a hook payload has no `cwd`, Write and `apply_patch` read a relative path from the same directory. Before, a patch from a subfolder, or a write from outside the project, could pass without a check.

### Fixed

- a resident hook client that stopped waiting could crash the MCP server.
- after a resident server was killed, its dead socket blocked the resident hook. Another open server of the same project now takes over.
- the resident hook gave up before a large project could answer. The server now acknowledges first (protocol 2), and the client then waits up to 5 s, or 15 s for a patch.
- the resident hook accepted ARK_CONTRACT_SESSION=yes/on where the one-shot hook denies. Both now accept only 1 or true.
- `ark upgrade` stopped in OpenCode projects with 'opencode.json template has no [mcp_servers.ark] section'.
- the HTML report counted `.cursor/mcp.json` as a write gate. It now looks for the real hook files.
- a resident doctor session now also notices edits in test, coverage and contract files.
- ArkOrder now sees a plane imported from a declared index root by a file in the same folder, even if the folder name is not in the file text (for example import { plane } from './').
- a same-size edit whose modification time was restored no longer reuses stale cached facts.
- `ark upgrade --apply` no longer reports a false `ARCHITECTURE_CHECK` red when the check JSON is larger than 1 MB (#451). When the verification gives no readable verdict, `postUpgrade.verdict` is `error` with `postUpgrade.error`, `outcome` is `applied-unverified`, and the exit is 1.
- package installs that `upgrade` and `start` run are no longer killed when their captured output is larger than 1 MB.
- policy delta fails closed when a git call times out, is killed, or is truncated. Before, the comparison could be skipped or the base file list could be empty. File names outside ASCII are now read correctly.
- `--tree-cache` no longer reuses a marker for a dirty work tree, another project directory, other arguments, another base commit, or another arkgate version. Existing markers are not reused.
- design delta always reports a copy of a UI rule that still exists as new. Before, the result depended on the path order.
- `arkgate report --submit` shows the gh error when the issue is refused (`gh-issue-create-failed`).
- ArkRun: overlapping publishes no longer lose projection updates. Events reach one projection one at a time; the event whose handlers finish first is applied first.
- ArkRun: resume() of a compensating workflow finishes the undo and returns the failed snapshot. It no longer runs the remaining steps.
- ArkRun: a failing audit trail no longer skips compensations or hides the step error.
- ArkRun: the default workflow store keeps at most maxHistorySize snapshots. Finished workflows leave first, unfinished ones always stay. New option: InMemoryWorkflowStore({ maxRecords }).
- ArkRun: createSaga().run() works again after its own finished run. Timeouts above 24.8 days no longer expire at once.
- ArkRun: interceptor patches and allowAdditionalFields: false treat names such as __proto__ and constructor as normal fields.
- ArkRun: runtime layer resolution uses the longest matching prefix, like the static gate. peerIsolation walls no longer block declared intent relationships.
- ArkRun inspector: dispose() and close() no longer hang and can be called again. Stalled SSE readers are cut off at 8 MiB. Requests with a Host that is not loopback get 403. In-memory audit is never shown as durable.
- ArkOrder: a `__proto__` key that comes from JSON stays in the pattern as data. Before, it was dropped without an error.
- ArkOrder: a closed `xiSchema` (`additionalProperties: false`) now rejects keys such as `constructor` and `toString`.
- ArkOrder: events that differ only in a Date now have different `eventId` values. The `eventId` of an event with a Date in its payload changes with this release.
- ArkOrder with ArkRun: a wired `restore()` is on the decision tape before all later decisions, and also when the audit store fails.
- Dashboard: bad inspector data does not stop the dashboard, and response fields cannot send terminal control sequences or forge lines.
- Dashboard: workflow and outbox lines show the full counts, not the size of the 32-row sample.
- Dashboard: unknown store durability never shows as green OK.
- Dashboard: the screen stays visible while a slow inspector answers, failed polls release their sockets, and a closed pipe ends the process with no error.
- ESLint: imports resolve like ark-check. `./db.js` names `db.ts`, bare specifiers are looked up below `baseUrl`, and `.json`, `.css` and `.d.ts` files are no longer layer edges. Projects that write `.js` specifiers can see findings in the editor that ark-check already reported.
- ESLint: tests, declaration files and the folders ark-check skips get no contract verdict.
- ESLint: a new, nearer `ark.config.json` or `tsconfig.json` is seen within two seconds, an unreadable contract is one `configInvalid` error, and a broken slice ArkRules file has its own `--cache` fingerprint.
- ESLint: `no-arkrun-direct-new` honours `arkRun.kernelRoots`; template-literal `import()` / `require()` and `import x = require('arkgate/order')` are reported; `typeof process.env` in type position is not.
- Forbidden globals: `(globalThis as T).process`, `Date!.now()`, `({ now: x } = Date)`, nested and parameter destructuring, and `export default fetch` are found. Before, they passed the gate.
- `arkgate dashboard` stops its child process when it gets a termination signal.
- `ark start` reads plan and doctor JSON larger than 1 MB.
- write hook: relative paths in a payload use the session directory (`cwd`). A session in a subfolder can no longer pass a forbidden import.
- write hook: multi-line edits of files with Windows line endings are judged. If `old_string` is not in the file, the hook says that it did not judge the edit.
- write hook: one file outside the project, or `Add File` over an existing file, no longer turns the gate off for the whole `apply_patch`.
- write hook and `analyzeProject`: `./x.js` resolves to `x.ts` first, as in `ark-check`.
- write hook: it waits for a payload that arrives late, and accepts a payload that starts with a byte order mark.
- write hook: a `>=` or compound `arkgate` range in a workspace package no longer blocks every write.
- resident hook (opt-in): it stays fast after a `package.json`, lockfile or tsconfig change, sees new aliases, and gives way to a current server when its contract is old.
- scan: a symlink no longer hides the real folder from its layer. A linked file is judged by its real path when `include` reaches it, so some projects can see new violations or changed file paths.
- MCP server: `validate_code` and `ark_prepare_write` follow a changed or new `tsconfig.json` without a restart. Running checks stop when the server stops, and a closed client no longer causes a crash trace.
- type-only imports: `import Db, { type Row } from '...'` is a runtime import. A forbidden edge in this form now blocks; before, it passed as type-only debt.
- forbidden globals: `declare const process`, an interface, a type or an `import type` with the name of a forbidden global no longer turns the check off. A `require` that the file only declares counts as a real require.
- forbidden globals: aliases inside functions (`const C = Date; C.now()`) and from destructuring (`const { Date: D } = globalThis`) are found.
- ESLint: `no-forbidden-globals` reports `(Date as any).now()`, `(Date satisfies T).now()`, `(<T>Date).now()` and destructuring defaults, as ark-check does.
- `--tree-cache` no longer reuses a pass from a changed-files run, another author, a contract session or an older team base, and does the full check when Git ignores or does not show a source file that the check reads.
- a `--tree-cache` hit gives JSON with `--json` and writes the file with `--json-out`. A run with `--report` is never skipped. `--json-out` also writes its file when the team gate ends the run early.
- `ark-check` no longer stops with exit code 2 when the cache directory is not usable.
- `--fail-on-new-smells` no longer reports an old rule as new in an included UI file that has no layer.
- `ark start` prints an apply command with the flags that you used. Before, that command could apply a different plan without the host hook.
- `--codex-home` no longer overwrites a Codex `ark` entry whose `args` use more than one line. A refresh of the project table keeps your other keys.
- `--require-gates` finds an Ark MCP entry for another project in every host file. CI can become red if such an entry is in your repository: repair it or remove it.
- a `.cursor/mcp.json` or `.mcp.json` with comments and no Ark server no longer fails `--strict-merge`.
- after a move to Yarn Plug'n'Play, install, upgrade and `--migrate-commands` replace the `node node_modules/...` MCP launch, which cannot start there.
- `--with-mcp` never writes a second `ark` definition beside an inline or dotted Codex or Grok entry, also with `--force`.
- `ark upgrade` reports a check that crashes without a verdict as a tool error (exit 1), not as a rule failure (exit 3).
- `ark start --remove-host codex` no longer says that the MCP server is configured, and its restore command brings back the MCP entry that it removed.
- the recovery command after a partial install repeats `--with-mcp` and `--codex-home`.
- ArkRun: one failing projection no longer stops the projections after it.
- ArkRun: `kernel.dispose()` ends workflow retry delays and starts no more steps. The run rejects with `WorkflowDisposedError` and stays resumable.
- ArkOrder: `release()` and `refreshSigma()` refuse a `sigma.releasedAt` after the plane clock. Before, the plane could not start again from its store.
- ArkOrder with ArkRun: `ingest()` waits for each `send` or `raise` that a callback starts without `await`, and rejects when it fails. Before, the failure could end the process.
- NestJS: `ArkModule.forRoot()` creates one kernel for each application and disposes it at application shutdown. A kernel that you pass in stays yours to dispose.
- `kernel.dispose()` and NestJS `app.close()` no longer lose events. The kernel waits for running workflow steps, handlers, projections and broker handoffs before it clears the subscriptions.
- at a signal, a NestJS application with `enableShutdownHooks()` now saves the running workflow step before the process ends.
- `GET /workflows` and `ark-dashboard` name failed and active workflows also after more than 32 workflows. The order of the sample is now failed, active, completed.
- `onAbsorb` and `onEscalate` of `wireOrderPlane` accept `return { intent, payload }` with a typed intent in strict TypeScript.
- The hook no longer blocks an import of a `.json`, `.css`, `.svg` or `.vue` file, a `?raw` or `?url` import, or a declaration without JavaScript. `ark-check` gives these no layer edge.
- The hook no longer blocks a workspace package such as `@repo/db` because of its name when the contract allows the edge or no layer owns the package files.
- An exact path alias (`@ui`) no longer matches other packages that start with the same text (`@ui-kit/x`), and the tsconfig nearest to the file wins over the root one.
- The check for a two-file import cycle in the hook and in `ark_prepare_write` now runs in every project. It ignores files that `ark-check` does not scan.
- a string such as `'image/*'` or `'//cdn'`, or a regular expression with `/*`, no longer hides ArkRun and ArkOrder calls that follow it, and call text inside a string is no longer reported.
- ArkRun reads nested type arguments, `new Service;`, names with `$`, `ark['send']`, and declarations written with a template literal or a quoted key.
- the ESLint rule `no-arkorder-generic-update` gives the verdict of ark-check for filters, upserts, nested keys, computed keys and a release object passed by name.
- ArkRules treats `#name` members as private, and reports public parameter properties, `this.n++`, `this[key] = value` and destructuring into `this`. Classes that use these forms can get new findings.
- ArkRules `appliesTo` and `coverage.testGlobs` accept `{a,b}` as layer patterns do. Write a literal brace as `\{`.
- `import.defer()` and `import.source()` give the same layer edge and the same dynamic-import warning as `import()`.
- `analyzeProject` and `analyzeChange` resolve extensionless JavaScript modules and index files, and see imports that come after a quote in a regular expression or in JSX text.
- `ark preflight` and the apply_patch hook see a file that the same patch creates, moves or deletes when an import reaches it through a workspace link or a directory link. The deletion of a file link no longer hides its target.
- an import of JavaScript with a declaration file (`leg.js` with `leg.d.ts`, or a package with `types` and `main`) is a layer edge to the JavaScript in ark-check and ESLint.
- a link to nothing, for example an editor lock file, no longer stops the check or the hook.
- `--tree-cache` no longer skips a check after a change of an ignored or external tsconfig, a baseline, an installed package, a workspace link or the tool build. It records nothing when HEAD moves during the check.
- a cached fact is used only when the file also has the same inode.
- apply_patch, ark_prepare_change and ark preflight no longer block a change for layer, global, capability, cycle, ArkRun or ArkOrder findings that the tree already has; only new findings block
- the apply_patch deny names the file and line of each finding
- the write hook uses the same identity as the baseline, so a rewritten import of the same file is allowed and a new forbidden global is denied
- the write hook and the MCP tools give no contract findings for files that ark-check does not scan, such as test files and skipped folders
- a new file in a layers[].exclude folder no longer blocks apply_patch; ark-check still reports it
- the write hook and ark-check agree on ArkRun and ArkOrder for side-effect, namespace, template and type-only imports
- the first file of a project, and a file that lifts the project over the classification floor, no longer escape enforced ArkRules in the write hook
- the session context prints a check command with --baseline when a baseline exists, and with the config name of the run
- the generated Bun workflow installs Bun, and Ark counts it as the merge gate. The `bunx`, `bun x`, `pnpm ark-check`, `yarn run`, `npm exec --`, `npx --no-install` and `node_modules/.bin` forms also count.
- on Yarn 1, hook commands use `yarn --silent`, so hosts get clean JSON on stdout. The hook text changes, so Codex can ask you to trust the hook again.
- `ark start --apply` works at a Yarn 2+ workspace root (no `-W`), and reports a missing package manager only when it is missing.
- in a workspace package, Ark uses the package manager of the workspace and does not fall back to npm or leave a second lockfile.
- `--migrate-commands` updates the hook files of all hosts, including `.codex/hooks.json` and `.cursor/hooks.json`, and names a workflow that still uses the old package manager.
- `ark init` and `--install-agent-gates` no longer write an invalid package.json when `scripts` or `devDependencies` is an inline object.
- `ark init --baseline --yes` writes the baseline and runs the strict check; before, it always exited 2.
- `ark upgrade` updates the files of an unedited install, also of 4.10.0 to 4.10.2, and keeps each file that you changed.
- `ark start` prints an apply command that runs without a global install and uses the same version.
- `ark status` and `arkgate report` say pass when the check passes with type-only debt; that debt is shown as `nonBlockingDebt`.
- `ark start --remove-host` works after `ark agents-md --write`, and the strict check stays green.
- `ark start` no longer blames a root tool config when the first check fails for another reason.
- `--install-agent-gates --force` prints the name of the manifest and not `undefined`.
- the baseline command that `ark-check` prints includes `--contract-session` and works as written.
- the session-context hook finds the nearest `ark.config.json` above the session directory, so a session that starts in `packages/x` gets the contract (#399).
- `ark-check --changed` counts `.mts` and `.cts` files. Before, a change with only these files passed without a check.
- the Google Antigravity write gate now covers the current tools `write_file` and `edit_file`, and denies with JSON and exit 0 as the vendor documents. The older gate did not block on current versions. Run `ark upgrade` to refresh the hook file.
- the generated Grok Build write hook sets `failClosed` on the hook itself, where the vendor documents it.
- an Ark hook that a project starts with its own launcher is recognized. The upgrade keeps the launch text byte for byte, and a new session hook starts in the same way.
- `--install-agent-gates` adds no second write hook next to an Ark hook that a project launcher starts.
- each command that `ark upgrade` prints works when it is pasted, also when `--root` is a symbolic link or the shell is in another directory.
- a red check after an upgrade shows its real reason, for example the missing file.
- the check after `ark upgrade --apply` uses the frozen baseline, as the generated CI job does. A project with a baseline no longer gets exit 3 for frozen violations.
- `arkgate-check --doctor --all` no longer prints an empty ArkOrder section.
- `--strict-merge` and `--require-gates` accept a `coverage.testGlobs` entry with a wildcard inside a folder name, such as `tests/un*/**`, when a folder with that name start exists.
- the pull request that adds Ark, and the push after its merge, no longer fail in the generated workflow with `Design delta unavailable: base file unavailable (ark.config.json)`. When the base commit has no contract, `--fail-on-new-smells` prints a note and compares nothing. A base that Git cannot resolve still fails.
- the generated workflow runs only lint and typecheck scripts that the `package.json` of the project has, by their real names (for example `type-check` or `lint:ci`). It adds no step for a script that only a nested package has.
- Ark reads the `packages` list of `pnpm-workspace.yaml` also without indentation, with a comment after an item, as a flow list, and with CRLF line ends.
- a workflow that continues the `ark-check` command on the next line with a backslash counts as the merge gate.
- `ci-not-fail-closed` names a skippable `if:` only when that is the cause.
- a workflow file with CRLF line ends, as in a Windows checkout, is recognised by `--strict-merge` and doctor.
- `ark start`, `ark init` and `ark-check --install-agent-gates` work on Node 18 and on early Node 20 and 22 releases. They stopped with exit 2 (`require() of ES Module`).
- a second `ark start --apply` without `--force` keeps the text that you added to `AGENTS.md`. It changes only the Ark block and the lines that name the host.
- `ark start --apply` without `--tools` and without a detected host keeps the host that `AGENTS.md` names.
- `--update-baseline` also puts `--baseline` in the check command of `AGENTS.md`, `CLAUDE.md` and the host rule files. When the last debt is gone, it takes the flag out of these files, `package.json` and the workflows.
- the first adoption of a contract may be in one change with product files, so `ark init --baseline --yes` works on a feature branch and with uncommitted edits. When the base has a contract, a mixed change is denied as before.
- on Bun, one `ark start --apply` writes `bunx` in all generated files.
- when you run `ark start` or `ark init` from another directory, the next command that it prints names the project.
- `ark start --remove-host` removes the `.mcp.json` registration that `--with-mcp` wrote for hosts without their own registry file, for example Gemini and Windsurf.
- the preview of `ark start` no longer writes into the project through a link, for example when `AGENTS.md` is a link to `CLAUDE.md`. Ark also does not write through a link that leaves the project; the output names it.
- `ark start` and `--install-agent-gates`, also with `--force`, keep the write gate of each other package in a host hook file.
- a hook of your own with `--hook --root .` is no longer treated as an Ark hook. Ark does not replace it and does not start its own hooks with it.
- the upgrade starts each hook command in the directory and with the variables of its host, prints the real error line, and says for which hosts the write gate is off and which hosts deny each write.
- `ark upgrade` updates a host hook file that starts with a byte order mark. A host file that is not JSON stays, the output names the line, and no option replaces your settings.
- unedited installs of 4.8.24 to 4.10.2 without an install record update with no flag (with Bun: from 4.9.5). A file without that proof is reported as unproven, not as edited.
- your own lines in the generated AGENTS.md are no conflict when a release changes only the Ark block or the version.
- when only a deleted file waits for consent, one `ark upgrade --apply` writes the other files and exits 2.
- a red check after an upgrade names its rules also when they are warnings or findings about completeness, policy or design.
- `ark upgrade` finds a package that is hoisted to the workspace root, and does not install the same version again.
- `ark upgrade --json` prints JSON also on an error, and the next apply removes temporary files that a stopped apply left.
- the preview counts each file that stays.
- in a project with its own gate launcher, new shell and turn-end hooks use the generated launcher, so they do not block the install command in a checkout without packages.
- the turn-end check does not hold the agent for uncommitted violations that were there before the session. It holds them when the agent changes the file or its cause.
- a file with merge-conflict markers, or a tsconfig that TypeScript cannot read, no longer blocks every `apply_patch`, `ark_prepare_change` and `ark preflight`. A patch can repair the file or change other files. A patch that adds such a gap is denied, and the deny names the reason and the file.
- `forbiddenGlobals: ["globalThis"]` is now enforced by ark-check and `apply_patch` for reads such as `globalThis.process.env` and `globalThis.Date.now()`, as in the Write hook. The entries of another layer do not change the result.
- ArkRun no longer reports `ARKRUN_DIRECT_NEW` in ark-check and `apply_patch` for a package class, a local class or a parameter that only has the same name as a project class.
- an `apply_patch` hunk with a very large number of added lines is judged. Before, it was denied with a stack overflow error.
- a source file with thousands of joined strings, `||` terms or chained calls no longer stops `ark-check`, the doctor or the write hook with "Maximum call stack size exceeded" in a project without forbidden globals.
- an import that follows an `export` without a semicolon now has its own line and kind in the ArkRun import scan.
- `--fail-on-new-smells` reports a new UI rule also when a test file, an excluded file or a file outside `include` has a helper with the same name.
- a Codex project that starts its Ark hooks with its own launcher and keeps the generated arguments passes `--strict-merge`, `--strict` and `--require-gates`.
- the pull request that adds Ark together with a baseline also passes with `ark-check --changed` and with the Action input `changed: 'true'`. When the base has a contract, a baseline that grows is still refused.
- when CLAUDE.md is a link to AGENTS.md, or the opposite, `ark upgrade` and `ark agents-md --write` treat them as one file with one Ark block and keep its profile.
- `ark upgrade` no longer stops when a generated file is a symbolic link or is in a linked folder. That file stays, the output names the link, and the other files are written.
- `ark agents-md --write` does not write through a link that leaves the project; the output names it.
- `ark-check --changed` and the GitHub Action with `changed: 'true'` report an import cycle when any file of the cycle changed. Before, a change that closed a cycle passed unless it also edited the first file of the cycle by name.
- ark-check and `apply_patch` find a forbidden import of a workspace package. The import is judged by the source file that the build output comes from, so that the verdict is the same before and after a build.
- a class of the platform that comes through a cast (`new (globalThis as any).Notification()`), and a class from a URL import (`bun:`, `npm:`, `https:`), is not a direct `new` of a project class.
- the repair data of a denied `apply_patch` lists what blocks and the warnings of the changed files. Before, it listed each warning of the project: 9.5 MB in a large repository.
- the Write hook denies `new X()` on a project class that comes through a namespace barrel, an object barrel, a default re-export, a destructured namespace or `import()`, as ark-check does.
- `ark-check --changed` checks the whole tree when a changed file is a base config that a tsconfig extends, whatever its name (`config/typescript/base.json`).
- a test title in `it.effect`, `it.live`, `it.scoped` or `it.scopedLive` covers an invariant.

### Performance

- the one-shot write hook for `apply_patch`, `ark_prepare_change` and `--prepare` use the same cache as `ark-check`. On a repo with 12,700 governed files, a warm hook needs about 8 s of CPU, not 93 s, and half of the memory. If a host stops the hook during a first cold run, the work is kept and a later run finishes it.
- `ark-check` after one edited file uses about 30% less CPU work on the same repo. Findings do not change.
- an unchanged tree reuses its scan when `tsconfig.json` extends a package file, or when the cache directory is inside the scanned tree.
- the write hook, --session-context and MCP start load the engine, TypeScript and the file tree only when they need them. On a large private TypeScript repo, hook CPU fell from 2.0 s to 0.4 s, session context from 2.5 s to 0.1 s, and MCP start from 1.1 s to 0.2 s.
- the hook, the MCP server and ark-check keep a per-user Node compile cache (Node 22.1+). NODE_DISABLE_COMPILE_CACHE=1 turns it off.
- `ark-check` reuses the last complete full-tree result when the tool, the contract, the options and every file, directory and link it looked at are unchanged. On a large private TypeScript repo, a warm run went from 24.4 s to 1.3 s CPU and from 730 MB to 272 MB. Any difference causes a full scan. `--no-cache`, `ARK_NO_CACHE=1` and an empty `ARK_CACHE_DIR` turn it off.
- after an edit, invariant coverage and ArkRules hints reuse per-file evidence and do not read the whole tree again (about 23% fewer instructions for the full run on the same repo).
- the canonical analysis uses about 4 times less CPU on a large private TypeScript repo, and a full warm ark-check runs 40% fewer instructions. Findings do not change.
- the ArkRun extractors no longer slow down quadratically on files with many exports or long comments.
- a cold ark-check on a large private TypeScript repo (about 14.7k governed files) uses about 36% fewer CPU instructions. Forbidden-global analysis no longer probes the disk for each import and binds only the files that declare a relevant name, module resolution reads each directory once, and a package import resolves once per package scope.
- the facts cache keeps one file per contract (facts-v1-<key>.json.gz, the 8 last used). Projects and branches with different contracts no longer evict each other.
- the write hook with `--fail-on-new-smells` reads the touched files, not the whole tree. On a large private TypeScript repo an allowed write went from 15.0 s to 2.6 s CPU.
- design-delta base findings are cached by base tree (#450). `--no-cache`, `ARK_NO_CACHE=1` and an empty `ARK_CACHE_DIR=` bypass it.
- ArkRun: requestGraph globs run in linear time.
- ArkRun: publish is about 1.8 times faster on a small strict kernel and about 9.6 times faster with 200 registered use cases (CPU time).
- ArkOrder: `proposeRelease` and `apply` do not copy or sort sigma again, and reuse its own hash. With 5000 sigma keys they use about 4.5 times less CPU. Ingest uses about 19% less CPU.
- ESLint: linting no longer lists the governed tree for every rule and file. On a 2000-file project the CPU time per file falls from about 383 ms to about 10 ms (8 ms of that is ESLint and the parser). Slice ArkRules files (`childSlices.arkRulesFile`) are still found, with at most one walk every two seconds.
- ark-check parses no JSDoc and walks each file once. A cold check used 13 % fewer instructions on a repository with 12.7k files and 30 % fewer on a generated one with much JSDoc.
- a slow warm run does not rewrite a large facts cache for a few edits.
- when arkgate is installed in the project, the generated hooks start with `node` directly instead of the package runner, and fall back to the runner when the package is not there. The Codex write gate keeps its command, so its trust stays.
- `ark-check` and the write hook no longer slow down quadratically on files with a long comment, many empty lines, large object literals or many exports without semicolons when ArkRun or ArkOrder is active.

### Toolchain

- Development toolchain: vitest 5, Stryker 10, tsup 9, fast-check 5, @types/node 26, @nestjs/common 12, knip 6.58, jscpd 5.4.4, esbuild 0.28.2, ajv 8.21, acorn 8.19.2. npm audit reports no findings. Building and testing the repository now needs Node 22.18+ or 24; the published package still supports Node 18+.
- The repository typechecks with TypeScript 7.1.2. The analysis host stays at TypeScript 6.0.3, because TypeScript 7.1 still ships no classic compiler API. The packed compatibility matrix now tests TypeScript 7.1.2.
- NestJS 12 is tested. It is ESM-only: a CommonJS project needs Node 20.19+ or 22.12+ and `module: nodenext`.
- CI: the Node 18/20/22/24 jobs load the built package with production dependencies only and run the architecture gate. All GitHub Actions are pinned to their latest releases. ESLint 9 and 10 are both exercised.
- The GitHub Action (`action.yml`) uses actions/cache v6.1.0, which needs Actions Runner 2.327.1 or later on self-hosted runners.

## 4.10.2 — 2026-12-20

Patch release — self-hosted / per-author CI field notes (#447): default facts cache, draft-skip-in-script, PR base fetch fail-closed, `--json-out`, `--tree-cache`, shell portability, and a self-hosted runners guide. No `schemaVersion` bump. No required config migration. Does not close `K01` / `Z09`.

**Status: released.** `npm view arkgate@4.10.2 version`.

### Added

- **Default facts cache.** When `ARK_CACHE_DIR` is unset, the per-file facts cache uses `$XDG_CACHE_HOME/ark-facts` or `~/.cache/ark-facts`. Explicit empty `ARK_CACHE_DIR=` still disables; `--no-cache` / `ARK_NO_CACHE=1` bypass. Generated CI and the Action keep `.ark/cache` + `actions/cache`. Cache invalidation now also keys on the TypeScript parser version so a host upgrade does not replay stale ASTs.
- **`--json-out <file>`.** Writes check JSON to a file so scripts keep the process exit code (prefer over `ark-check --json | jq`).
- **`--tree-cache <dir>`.** Opt-in “one check per git tree” skip for steward-owned runners (`HEAD^{tree}` + check name). Never records or hits on draft PRs. Not safe on hosted/shared runners.
- **Self-hosted runners guide.** [docs/self-hosted-runners.md](docs/self-hosted-runners.md) covers facts cache, draft skip inside the step, per-author `runs-on` map, tree-cache security, policy-base fetch, JSON redirect, shell portability, and the OS-user boundary.

### Changed

- **Generated workflow.** Draft PRs `exit 0` inside the step (no job-level `if:`). Pull requests `git fetch` the base branch and fail closed if the policy SHA is missing. Push events keep the EH04 soft path for first-push all-zero `before`. Optional per-author `runs-on` map is commented above `ubuntu-latest`.
- **Composite Action portability.** Redirects check output to a file (no pipe/`PIPESTATUS`); expands args with `${ARGS[@]+"${ARGS[@]}"}` for macOS bash 3.2 under `set -u`.

### Docs

- [ai-gates.md](docs/ai-gates.md) CI backstop, [develop.md](docs/develop.md), [docs/README.md](docs/README.md), and README “Fast at scale” updated for the default cache and self-hosted patterns.

## 4.10.1 — 2026-12-19

Patch release — design-delta base reads use one `git cat-file --batch` instead of one `git show` per file (~100× on large repos). No `schemaVersion` bump. No required config migration. Does not close `K01` / `Z09`.

**Status: released.** `npm view arkgate@4.10.1 version`.

### Fixed

- **Design-delta base read spawn storm (#443).** `evaluateGitDesignDelta` (`--fail-on-new-smells --base-ref`) read every layer-governed base blob with one `git show` process per file. It now batches those blobs through a single `git cat-file --batch` (same raw bytes as `git show`, fail-closed on missing). Verdict unchanged; wall time drops from minutes to seconds on large trees.
- **Supply chain.** `vite` override `8.3.3` → `8.3.8` closes GHSA-p4f5-76q4-ffq7 (critical RCE on a network-exposed dev server). `npm run security:audit:all` is 0 at high+.

## 4.10.0 — 2026-12-16

Minor release — the 2026-12 Musk audit: merged shard coverage, one-package runtime retirement, redirect-skill retirement, package budget ratchet, law-only contract session in CI, and an adoption-harness fix. No `schemaVersion` bump. No required config migration. Does not close `K01` / `Z09`.

**Status: released.** `npm view arkgate@4.10.0 version`.

### Added

- **Merged coverage in CI.** The 8 shards emit Vitest blobs (`ARK_COVERAGE_SHARD=1` disables partial thresholds); the `build` job merges them once and enforces the floors. The full matrix measured 456 s wall with a 90 s `build` job, replacing the 738 s second full suite. Coverage: 84.04% statements / 75.44% branches / 89.95% functions / 87.42% lines.
- **Law-only CI contract session.** `ci-profile` detects `law_only`; a law PR with `docs/adr/policy-ack.json` runs `ark-check --contract-session --author <actor> --policy-ack ...`. Mixed law + product PRs stay on the normal gate. ADR 0040 retires three dead generated-domain patterns; ADR 0041 records why the per-module CLI mirrors stay.
- **`npm run budget:update`.** Records the real packed candidate, enforces 5% headroom, and requires `--approve "<reason>"` to raise a ceiling. `release/package-budgets.v1.json` moves to schema v2 with the current candidate and approvals.
- **Retired-skill cleanup.** `--install-agent-gates` prunes managed project copies of the five retired redirect skills when the file carries `arkVersion`; `--prune-home-duplicates` includes them for home catalogs.
- **Adoption harness classification.** A zero-write refusal from the start confidence gate is `Adapt`, not `P1 destructive-onboarding`; preview/apply parity is checked only when apply succeeds, and a failed apply that wrote files stays P1.

### Changed

- **One package.** `@arkgate/runtime` companion retired: no `packages/runtime`, no publish workflow, no `build:runtime`, no `--runtime-only`. `arkgate/runtime`, `arkgate/nestjs`, and `arkgate/order` remain in the `arkgate` tarball; the hexagonal example uses `arkgate/runtime`.
- **Skill catalog.** The five redirect names (`ark-architect`, `ark-contract`, `ark-fix`, `ark-loop`, `ark-think`) are retired; the catalog is nine first-class doors.
- **Tarball trim.** `CHANGELOG.md` (160 KB) is repo-only; README/docs use absolute changelog links.
- **CI hardening.** Four packed-matrix gates share `.github/actions/require-scheduled/action.yml`; hidden Vitest blobs upload with `include-hidden-files: true`; full `npm audit --audit-level=high` runs in CI and release; mutation remains release/local only and the dead `confidence_cmd` output is removed.
- **Performance budgets.** `doctorResidentWarm@10000` ceiling 800 → 919 ms (30% over the recorded cycle observation; the 879 ms outlier sits below it); Z07 PR wall 10 s → 12 s after a 10,019 ms flake.
- **Module budgets.** `layerMatch.ts`, `ark-shared.mjs`, and `ark-mcp-runtime.mjs` have ceilings; workspace detection extracted to `bin/lib/workspace-detect.mjs`; `ark-shared` 2,159 → 1,926 lines.
- **CI runner capacity.** The workspace-portability macOS cell uses `macos-26-intel`; arm64 `macos-latest` runners can queue 20+ min and the portability tests are OS-level.

### Fixed

- **Supply chain.** `minimatch` 11.0.10 and `cross-spawn` 7.1.2 close the new advisories; `npm audit` is 0.
- **Test hygiene.** `noExternalHostRefs` scans git-tracked files only; MCP tests clean stale runtime copies; `q06` is 119 lines of structural checks; `arkCheck` is split into 5 files with 136 tests preserved.
- **Docs truth.** Retired runtime/skill references removed from active docs, eval fixtures, and examples; `plan.md` (866 lines), four stale `.grok` queue workflows, and the five redirect templates are removed.

### Removed

- `@arkgate/runtime` companion package and publish workflow.
- 5 redirect skill names/templates/symlinks.
- `CHANGELOG.md` from the npm tarball.
- 3 dead `bin/lib/*` patterns from the repo's DomainModel layer (ADR 0040).

## 4.9.7 — 2026-11-29

Patch release — audit actions from the 2026-11-29 Musk pass: a cache-key correctness fix, a sharded test loop, one release command, and three new invariant properties. No `schemaVersion` bump. No required config migration. Does not close `K01` / `Z09`.

**Status: released.** `npm view arkgate@4.9.7 version`.

### Fixed

- **Facts cache key ignored the extra planes (false green).** `resolvedFactsEvidenceRequirementsHash` hashed `arkRun` as a hand-picked subset and omitted `arkRules` and `arkOrder`, but both gate extraction (class shapes, ArkOrder plane calls). A warm `ARK_CACHE_DIR` cache built with an extra off was reused after the extra was turned on, so its facts (and verdicts) depended on cache history. The hash now carries the whole declared `arkRun` / `arkOrder` / `arkRules` objects. Reproduced with a real resolver: `classShapes` 0 vs 1 and `arkOrderPlaneCalls` 0 vs 1 at the same evidence hash before the fix.
- **App-rooted packages with `main`/`exports` were unclassified.** `packageRole` treats an app shell with `main` as a library, and library globs stay under `packages/` or `libs/`. The monorepo preset now includes app-rooted units in the application/presentation source globs, so `apps/web/src/index.ts` has an owner. Found by the new P02 property.
- **Two functions disagreed on an equal-specificity layer tie.** Enforcement used declaration order; reporting sorted by name. Both now use score, then name. A layer reorder that can move files is `judgment-required` in policy delta when two layers share a pattern.
- **All 45 open Dependabot alerts are fixed.** 32 Next.js advisories in the two eval fixtures move from `16.3.6` to `16.4.5`. The 13 root dev/transitive alerts move to patched lines: `vite` `8.3.3` (via the allowed override, `vitest` 4.1.12 declares `^8`), `@vitest/mocker` `4.1.12`, `fast-uri` `3.1.9`, `minimatch` `11.0.1`, `qs` `6.16.1`, and `zod` `4.6.7`. `npm audit` reports 0 vulnerabilities and `npm run security:audit` (production only) reports 0.
- **`write-path-detect.mjs` per-file coverage floor recalibrated for the V8 remap.** The full suite measures 67.39% statements / 66.66% lines under vitest 4.1.12 + vite 8.3.3; the 26-test direct file still covers 100% in isolation. The floor moves from 69/68.5 to 67/66; global floors are unchanged and still above their limits.

### Added

- **`npm run release:prepare -- <X.Y.Z>`.** Updates package/lock/server/`src/version.ts`/the pinned Action example, refuses a missing CHANGELOG block or Status line, and regenerates release truth. A release bump is one command instead of eight hand edits.
- **P01 facts-cache invariance.** Warm facts after config A equal no-cache facts for config B, for every pair of extra-plane configs.
- **P02 monorepo partition.** Every generated source file has one owner and no equal-specificity tie across random workspace shapes.
- **P04/P05 layer tie + policy reorder.** A declared reorder that can move files needs an acknowledgement.

### Changed

- **Test suite in 8 shards.** `test-suite` runs `vitest --shard=i/8` on separate runners; the required `build` job needs every shard. Each job builds `dist/` once, and `tests/helpers/ensureDist.ts` rebuilds only when it is stale, so no test file rebuilds `dist/` concurrently. The coverage floor runs on the full matrix (`main` / explicit label) and on every publish path.
- Measured locally: 8 shards, 71–232 s per shard, 613 + 483 + 574 + 420 + 392 + 460 + 480 + 691 tests. The earlier serial run on the same machine exceeded 45 min.



## 4.9.6 — 2026-11-29

Patch release — **people-ease minimization**: one generated release truth, a one-minute quickstart, a −29% documentation cut, and verification ratchets. No `schemaVersion` bump. No required config migration. Does not close `K01` / `Z09`.

**Status: released.** `npm view arkgate@4.9.6 version`.

### Changed

- **Generated release truth.** `npm run generate:release-truth` stamps the current/npm-latest lines in `AGENTS.md`, `ROADMAP.md`, and `docs/README.md` from `CHANGELOG.md` + `package.json`; `npm run check:release-truth` fails on drift and runs in CI after the architecture gate.
- **One-minute quickstart.** README "Start in one minute" is now 3 commands + a 16-word lead (was 340 words); the pnpm/coverage-lock/rules-file caveats moved to a "Start caveats" section below the fold.
- **Documentation mass cut (Batch B).** `docs/archive/roadmap-history.md`, 2.x/3.x release notes, shipped plan bodies (one `docs/plans/README.md` index), stale audit/field evidence; `docs/agent-guide.md` 13,567 → ~3,510 words. Canonical corpus −29%.
- **q06 release-surface ratchets.** 32 per-era `/s`-span pins and 18 era tests that read deleted docs removed; the suite reads the generated artifact and asserts every head CHANGELOG block carries a `Status:` line.
- **Script trim.** `test:gate-only`, `test:scale-bench`, `test:adoption-harness` removed (zero references); CI-wired `eval:comparative` and the z07-wired scale-bench test file stay.

### Fixed

- The 4.9.5 CHANGELOG block carried no `Status:` line, so the generated npm-latest label fell back to 4.9.4 while npm `latest` was already 4.9.5.

## 4.9.5 — 2026-11-28

Patch release — **3.5×–25× `ark-check` speedup**, opt-in gzipped per-file fact cache (`ARK_CACHE_DIR`), incremental GitHub Actions CI, and native **Vercel CI** (`turbo.json`) support. No `schemaVersion` bump. No required config migration.

**Status: released.** `npm view arkgate@4.9.5 version`.

### Added

- **Opt-in compressed per-file facts cache (`ARK_CACHE_DIR`).** `bin/lib/facts-disk-cache.mjs` persists `{ mtimeMs, size, contentHash, parsed, slices }` in `facts-v1.json.gz` (32 MB cap), keyed globally by `(arkgateVersion, evidenceHash, compilerOptionsHash, tsconfigHash)`. Hits on `(mtimeMs, size)` locally (0 file reads, 0 TS parses) and falls back to `contentHash` on fresh CI checkouts. `--no-cache` and `ARK_NO_CACHE=1` bypass cleanly.
- **Incremental GitHub Actions CI.** `action.yml` adds `cache` (default `'true'`, restores/saves `.ark/cache` via pinned `actions/cache`) and `changed` (default `'false'`) inputs; generated `.github/workflows/ark-check.yml` and this repo's `.github/workflows/ci.yml` restore `.ark/cache` and cancel superseded PR runs (`concurrency.cancel-in-progress`).
- **Vercel CI (`turbo.json`) support.** `bin/lib/vercel-ci.mjs`, `gate-files.mjs`, `weakest-link.mjs`, `html-report.mjs`, and `docs/ai-gates.md` recognize `turbo.json` tasks tagged `"ci"` (without `"!ci"`) whose `package.json` script runs `ark-check` / `arkgate-check` with `--strict-merge` / `--strict` / `--require-gates`.

### Changed

- **Cold-path speedups (100% parity verified on 10,934 files / 83.0 MB):**
  - `src/domain/arkOrderFacts.ts`: O(1) substring pre-checks (`OrderPlane`, `createOrderPlane`, `arkgate/order`, `xiKeyAliases`, `planeRootImportHint`, `release`/`proposeRelease`, `cannotObserve`), memoized `arkOrderGlobToRegExp`, and `prepareReleaseCallScan`.
  - `src/domain/invariantCoverage.ts`: `if (!name || !content.includes(name)) return undefined` before `maskNonCode` in `declarationShape` and `classMemberShape`.
  - `src/domain/persistenceWriteHint.ts`: substring pre-checks before `DRIVER_BINDING_RE`, `DRIVER_ANNOTATION_RE`, `LOCAL_CLIENT_IMPORT_RE`, and `TAGGED_SQL_RE`.
  - `src/kernel/resolvedAnalysis.ts`: O(1) `Map` lookup in `contentViolations` and skip re-running `buildArkRuleFileHints` for files already present in `input.fileHints`.
  - `bin/lib/invariant-coverage-io.mjs` & `bin/lib/resolved-candidate-facts.mjs`: memoized `matchSimpleGlob` and hoisted `forbiddenGlobalSegments` + compiled root regexes.
- **Measured blind benchmark (a large private TypeScript repo, 10,934 files):** `75.7 s` → **`21.9 s`** cold (`--no-cache`, **3.45×**) and **`9.1 s`** warm (`ARK_CACHE_DIR`, **8.36×** total; `resolveCandidateFacts` **47.2 s → 1.9 s**, **24.9×**; `facts-v1.json.gz` **2.34 MB**), with identical `323` violations and `4,141` warnings.

## 4.9.4 — 2026-11-27

Patch release (`RL904`) — closes the P1/P2 findings from the 2026-11-27 open-issue audit. No `schemaVersion` bump. No required config migration. Does not close `K01` / `Z09`. This does **not** turn `arkOrder` on.

**Status: released.** `npm view arkgate@4.9.4 version`.

### Fixed

- **Grok write gate fails closed (#396).** `grokHooks` emits `failClosed: true` on the PreToolUse entry (same contract as Cursor), and a host-truncated `toolInput` (`toolInputTruncated`) denies with `WRITE_GATE_INPUT_TRUNCATED` instead of being validated as if complete. Contract-load failures already exited 2; these were the two remaining fail-open vectors.
- **Hook root walks the written file's tree before the env root (#397).** `discoverHookRoot` no longer short-circuits on the env-derived root when it holds a config: the payload walk runs first, so a write into a sibling worktree is judged by that tree's own contract. In-project writes resolve to the same config as before.
- **A stale global arkgate denies fail-closed (#395).** When a fresh worktree has no local install and the running `arkgate-mcp` version does not satisfy the project's pin, the hook exits 2 with `[WRITE_GATE_STALE_GLOBAL]` and the honest cause instead of denying every write with schema noise from the wrong schema. A local install that the runner resolves (or a direct test-harness invocation over one) is deliberate and never denied.
- **Day-one honesty (#387).** `start` / `start --apply` no longer report `claimedClean: true` when the shadow first check fails: `start --json` gains `firstCheck.violationCount`, the human apply prints the finding count, and the `--init` copy no longer claims "the strict check passes now" — green is measured, not assumed.
- **Grok `config.toml` merges instead of overwriting (#406).** The asset is `toml-section` scope (same as Codex): re-install upgrades only the `[mcp_servers.ark]` table and preserves the rest of the user's TOML.
- **Self-host hooks match the shipped template (#403).** The mother repo's `.claude` and `.codex` PreToolUse hooks carry `--fail-on-new-smells` again, and `.cursor/hooks.json` exists with the fail-closed Cursor contract.

### Changed

- **Bun is detected and honestly refused (#415).** `bun.lock` / `bun.lockb` / `packageManager: bun` no longer pass as npm: start says so, names `bun add -d arkgate@<version>`, and skips the doomed npm install; the generated CI gate uses the existing bun branch (`bun install` + `bunx ark-check`) instead of an npm gate that can never go green.
- **Install recovery classifies its causes (#411, #388).** Spawn-ENOENT / exit 127 leads with `corepack enable` and the npx fallback instead of repeating the failed command; ERESOLVE names the `--legacy-peer-deps` / `--force` escape hatch.
- **Host detection: `ANTIGRAVITY_AGENT` (#402 remainder, #401).** The session detector and the resident-doctor env list both know it, and `COMPACT_HOST_FILES` has real `antigravity` / `opencode` entries so compact setup stops reporting a false "compact host registration missing".
- **`ci-merge-boundary` attributes runtime observation (#404).** `fired` is per host — only the `activeHost` observed in this session — instead of marking every configured host `observed` because any one hook fired.
- **Doctor extra-plane residual counts advisory findings (field feedback).** `doctor.arkOrder.residual` / `doctor.arkRun.residual` (and the report/HTML twins) read `0` in advisory mode while `ARKORDER_*` / `ARKRUN_*` sat in `warnings`; advisory findings now join the residual.
- **`ARKORDER_XI_FIELD_WRITE` is AST-scoped (field feedback).** Evidence is an object literal passed to an ORM write method (including Prisma's `data:` payload), a mutating `entity.key =` / `this.key =` assignment, or a SQL write column (`INSERT INTO … (<key>)`, `UPDATE … SET <key> =`). Type annotations (`role: Role | null` no longer backtracks the lookahead), `SELECT` projections, `Map.set(k, {…})`, and read mappers stopped firing — 3/3 real false positives from the field are gone. Declared `xiKeys` also match their mechanical snake_case ↔ camelCase aliases, so Drizzle/Prisma camelCase writes hit snake_case SQL columns and vice versa.
- **`arkgate/order` exports `xiHashOf` / `sigmaHashOf`** (aliases of `hashXiIdentity` / `hashSigmaIdentity`) so `ReleaseStore.load()` consumers rehydrate without instantiating a throwaway plane just to compute a hash.
- **`--sensors` explains shared ids (field feedback).** A row whose id is declared in several layer documents names the sibling files (`declaredIn`) with the rename-or-edit guidance; `--promote --apply` already refused to guess.

## 4.9.3 — 2026-11-27

Patch release — repairs the 4.9.0 AST regression in `domain-event-on-mutation` so the TypeScript path accepts the guard and publish evidence that 4.8.32's lexical path accepted. No `schemaVersion` bump. No required config migration. Does not close `K01` / `Z09`. This does **not** turn `arkOrder` on.

**Status: released.** `npm view arkgate@4.9.3 version`.

### Fixed

- **`domain-event-on-mutation` accepts guard receiver chains.** `ensureInvariants.rockIsOpen()`, `ensureInvariants.fact()`, and `assertInvariants.rules.fact()` now count as guard evidence. The AST check previously tested only the called member name (`rockIsOpen` / `fact`), so it missed the guard vocabulary at the head of the receiver chain. A method that mutates with no guard and no publish still fails.
- **Plain `events` / `_events` arrays count as publish.** `this.events.push(...)` and `this._events.push(...)` are accepted in the AST check, the lexical fallback, and the events-reset idiom, matching the 4.8.32 lexical path. The existing `pendingEvents`, `domainEvents`, `uncommittedEvents`, and `recordedEvents` names remain supported.
- **ESLint ArkRules parity.** The editor rule and `ark-check` agree on both patterns; the 4.9.2 parity claim now covers guard receiver chains and plain `events`.
- **Consumer regression closed.** On the blocked consumer tree the strict check drops from 168 `domain-event-on-mutation` findings to 5 real ones (`HiringRequest.execute`, `PositionProfile.execute`, `LineRetainageLedger.apply` / `.load` / `.open`) while the 320 advisory `LAYER_IMPORT_VIOLATION` sibling-slice findings stay identical to 4.8.32. No baseline was changed.

No guard words were added and no module-level throw became a guard. A configurable guard/publish vocabulary (`requireRule`, `history.push`) is a follow-up, not part of this patch.

## 4.9.2 — 2026-11-27

Patch release — consumer upgrade unblock, ArkOrder precision, ArkRun graph/tape fixes, ESLint AST parity, and a green-CI publish guard. No `schemaVersion` bump. No required config migration. Does not close `K01` / `Z09`. This does **not** turn `arkOrder` on.

**Status: released.** `npm view arkgate@4.9.2 version`.

### Fixed

- **`domain-event-on-mutation` evaluates entrypoints, not isolated helpers (consumer regression).** The 4.9.0 AST rewrite checked every mutating method by itself, so a private helper such as `CityRegistration.bump()` was flagged even when every public caller recorded an event, and a public method such as `rename()` was flagged when it recorded through a private helper. The sensor now builds the intra-class `this.<helper>()` call graph, propagates mutation and guard/publish evidence, and evaluates public/protected entrypoints. Private helpers are covered by their caller; an unguarded public method that mutates only through a private helper is now flagged (a previous false negative). Consumer finding counts can shift: re-run `ark-check` after upgrading and triage remaining public entrypoints; do not baseline them.
- **ArkOrder release key counts require a plane receiver.** `lock.release({ ...8 keys })` / `other.release(...)` no longer produce `ARKORDER_TOO_MANY_PARAMS`. Local `const` spreads are expanded (`plane.release({ ...XI })`), unknown spreads stay `incomplete`, and a known lower bound above `maxXiKeys` still fails closed. The editor path and the full resolver both pass declared `arkOrder.planeRoots`.
- **Shared ArkRun `decisionTape` no longer shrinks.** Two `wireOrderPlane` bridges on one kernel now keep the largest requested cap; a later wire cannot silently truncate an earlier wire's records. The kernel `maxDecisionTapeSize` remains the hard ceiling.
- **`kernel.requestGraph()` sees runtime subscribers.** `eventBus.subscribe(intent, handler, subscriberId?)` accepts an optional stable id; `getSubscribers()` projects named handlers, and anonymous handlers get a stable `anonymous:<intent>:<ordinal>` label. They appear as observed `reactsTo` edges in the process slice.
- **ESLint ArkRules uses the same AST as CLI/hook.** The editor rule loads the project TypeScript (or ArkGate's `typescript-ark-host` fallback) and calls `extractClassShapesFromSource` with the compiler API. A dead closure that mentions `record`/`throw` no longer masks a mutator, matching `ark-check`.
- **Removed dead `pendingTimers` state** from `createArkKernel` and corrected the `restore()` comment that still mentioned a same-ξ `release()`.

### Changed

- **Z07 bounded feedback restored headroom.** Full mode runs the pure lane first, then two independent single-fork serial lanes (runtime and adapter parity). The adapter parity test reuses a fresh `dist/` instead of running a second `tsup` build inside the corpus. Full wall dropped from ~35.7 s on `main` to under 20 s locally, under the existing 40 s budget; the cap was not raised.
- **Publish npm is fail-closed on red CI.** Real publishes now require the tag commit's `ci.yml` run to be `success` (`actions: read`); dry runs skip the guard. This closes the 4.9.1 path that published while `main` was red.
- **Additive API:** `EventBus.subscribe` accepts an optional third `subscriberId`; `EventBus.getSubscribers?()` is optional. Existing two-argument subscriptions are unchanged.

## 4.9.1 — 2026-11-27

Patch release — CLI runtime minimization, dead-code removal, and repo-shape walk speedup across `bin/ark-shared.mjs`, `bin/ark-check-runtime.mjs`, and `bin/lib/check-args.mjs`. No `schemaVersion` bump. No required config migration. Does not close `K01` / `Z09`. This does **not** turn `arkOrder` on.

**Status: released.** `npm view arkgate@4.9.1 version`.

### Changed
- **CLI runtime minimization (-593 net LOC):** removed 10 unused imports across `bin/` plus dead local/branch code (`FSD_DIR_NAMES`, unreachable `hinted` queue in `treeHasArkOrderCandidate`, duplicate `lib` branch in `runAdoptContract`), collapsed duplicated config-containment/error/preset-rule helpers, and replaced the repetitive `parseArgs` `else if` chain in `bin/lib/check-args.mjs` with data-driven flag maps.
- **Repo-shape discovery speedup:** replaced 8 separate full-tree BFS walks (`dirExistsAnywhere`) in `collectRepoShapeSignals` with a single `collectExistingDirNames` pass and reused `repoUnits` in `collectAggregatedDeps`.

## 4.9.0 — 2026-11-27

Minor release — 4-phase correctness, static AST precision, ArkRun evolution, and build deduplication across `arkgate`, `arkgate/order`, and `arkgate/runtime`. No `schemaVersion` bump. Does not close `K01` / `Z09`. This does **not** turn `arkOrder` on.

**Status: released.** `npm view arkgate@4.9.0 version`.

### Fixed
- **ArkRun (`arkgate/runtime`):** `broker` → `local` fallback honors `ephemeral: true` (`awaitHandlers`); `createLenientArkKernel()` respects lenient registry/naming/source defaults; `deprecated` event contracts emit `warnings` and `event.contractDeprecated` trace/audit without failing `ok: true`; `actualType(null)` returns `'null'` (with optional `nullable: true`); `InMemoryEventBuffer.clear()` resets `evictedPendingCount`; `createArkKernel({ workflowStore })` wires durable stores and classifies them in `hardening.durability.stores`; `/graph` returns `500` JSON instead of throwing and SSE guards broken client writes.
- **ArkOrder (`arkgate/order`):** `assertXiSchema` enforces `xiSchema.required`; calling `release()` on an initialized plane fails closed with `ARKORDER_UNVALVED_RELEASE`; `proposePatternChange` uses exact structural `xiRecordsEqual` instead of 32-bit FNV-1a hash; ArkRun, ArkOrder, and ArkRules share one canonical `isDomainRoleLayer` helper in `src/domain/sourcePolicy.ts` (including `entity`/`entities`/`aggregate`/`aggregates`).
- **ArkGate write-gate & safety:** PreToolUse `Write`/`Edit`/`MultiEdit`/`ApplyPatch` on `ark.config.json` and referenced `arkrules/*.json` runs policy-delta classification and blocks unacknowledged weakenings with exit `2` (`POLICY_WEAKENING_BLOCKED`); removed hardcoded `projectPackageName === 'arkgate'` safety exemption in `src/kernel/resolvedAnalysis.ts`.

### Added
- **TypeScript AST extractors (with lexical fallback):** migrated `src/domain/arkOrderFacts.ts` (shorthand properties, quoted keys, URLs/ternaries, spread `incomplete`, local `const` object resolution) and `domain-event-on-mutation` in `src/domain/arkRuleSensors.ts` to TS AST checks.
- **ArkRun evolution:** unified declared + runtime observed edges (`origin: 'declared' | 'observed' | 'both'`), 0-1 BFS `neighborhood()` (`interaction` cost `0`, `component` cost `1`), Mermaid reserved keyword escaping; bidirectional `broker.onInbound(deliver)` without broker echo + `Promise.allSettled` `AggregateError` aggregation; `ComponentRegistry` `(kernel, input)` factories, `has()`, `hasSingleton()`, gated `replaceForTest` / `ArkTestHarness.override()`, and `kernel.dispose()`; real-time push SSE over `traceSinks` with bounded `maxEvents` ring buffer and safe read-only loopback `/console` with per-startup random CSP nonce; composable `wireOrderPlane(kernel, plane, ...)` bridge with bounded `decisionTape` and audited `restore()`.

### Changed
- **Resident hook speed:** `residentRuntimeIdentity` uses fast `package.json` version + `stat(package.json, dist/index.js)` inside `node_modules` (full SHA-256 hash retained for local dev checkouts and `ARK_RESIDENT_STRICT_HASH=1`).
- **Build & tarball deduplication:** unified `tsup.config.ts` with `splitting: true` across all five public entries, minified generated CLI mirrors (`generate-cli-pure`, `generate-layer-match`), and deduplicated `templates/skills/` in the published tarball via `templates/agent-skills/*/SKILL.md` (tarball unpacked size reduced from 7.20 MB to 5.68 MB, packed from 2.01 MB to 1.62 MB; zero-build git installs preserved).

## 4.8.33 — 2026-11-24

Weekly ship. No `schemaVersion` bump. Does not close `K01` / `Z09`. This does **not** turn `arkOrder` on.

**Status: released.** `npm view arkgate@4.8.33 version`.

**Breaking behavior.** A declared workspace outside `include`, with no reason in `workspaceExclusions`, fails the check (`CONFIG_WORKSPACE_OUT_OF_INCLUDE`). Add it to `include`, or list it in `workspaceExclusions` with a reason.

### Fixed
- `LayerClassification.resolve` in `src/domain/layerMatch.ts` is the one classifier. Nested eslint/vite/tsdown/svelte configs are tooling. A catch-all overlap is `CONFIG_CATCH_ALL_OVERLAP`. Closes #407 and #410 (#414).

### Added
- Verification skill, feature map, and PR evidence (#413). Dogfood stats (#412, #416).

## 4.8.32 — 2026-11-14

Weekly ship. **No required config migration.** Does not close `K01` / `Z09`. This does **not** turn `arkOrder` on.

**Status: released.** `npm view arkgate@4.8.32 version`.

### Fixed
- `src/**` overlap; doctor does not call one layer full governance (#393, #391).
- skill-catalog: no `.agents/skills`; `--install-agent-gates --skills-only` (#394, #390).

## 4.8.31 — 2026-11-06

**Patch** over **4.8.30**. Weekly ship (#382, #385). **Write. Check. Ship.** **No required config migration.** No `schemaVersion` bump. Does not close `K01` / `Z09`. This mother `ark.config.json` still does **not** turn `arkOrder` on.

**Status: released** (tag `v4.8.31`). Run `npm view arkgate@4.8.31 version` to confirm (#314).

### Fixed
- `utils/` and `lib/` under a Next app with `pages/api` stay Application, so those helpers stay importable and doctor does not show red violations (#382, #380).
- A stock pnpm workspace is green after `start`: Application may import Persistence, app UI may import a shared schema, and app-local `auth/` is Application. A check before install calls its violation count partial, and `start` names `pnpm install` when a tsconfig extends a package that is not installed (#385, #383).

## 4.8.30 — 2026-10-30

**Patch** over **4.8.29**. Weekly ship (#375, #378). **Write. Check. Ship.** **No required config migration.** No `schemaVersion` bump. Does not close `K01` / `Z09`. This mother `ark.config.json` still does **not** turn `arkOrder` on.

**Status: released** (tag `v4.8.30`). Run `npm view arkgate@4.8.30 version` to confirm (#314).

### Fixed
- Monorepo `start` no longer writes overlapping layer globs; `apps/` shell dirs stay Presentation roots (#375). A settings-only `pnpm-workspace.yaml` is no longer classified multi-app; root `*.config.*` stays out of Domain; package size ceilings are the measured pack plus 1 KB (#378).
- A `pnpm-workspace.yaml` that only holds settings (`allowBuilds`, `catalog`) is not a multi-app workspace. `start` keeps a single package with `src/` and `exports` on library-sdk, and root `*.config.*` files (Rollup, Vite, ESLint) stay out of DomainModel. Apply does not call projected coverage a clean result when the first check would fail on a tool config that placement created (#378, #376).

### Changed
- Gate package size ceilings only (#378, #376). Old ceilings were 2013772 packed and 7187323 unpacked. Linux pack of this branch measured 2014694 packed and 7192923 unpacked, 304 files. New ceilings are that measurement plus 1024 bytes: 2015718 packed and 7193947 unpacked. File count stays 304. No other budget, floor, or golden changed.

## 4.8.29 — 2026-10-23

**Patch** over **4.8.28**. Weekly ship (#369, #370, #371). **Write. Check. Ship.** **No required config migration.** No `schemaVersion` bump. Does not close `K01` / `Z09`. This mother `ark.config.json` still does **not** turn `arkOrder` on.

**Status: released** (tag `v4.8.29`). Run `npm view arkgate@4.8.29 version` to confirm (#314).

### Fixed
- In a pnpm/turbo workspace, `start` classifies each shared package instead of putting `packages/<name>/src/**` on DomainModel. UI lands on Presentation, database and auth clients on Persistence, and an API router on Application. A pure package such as `packages/schema` stays Domain. A Button import is not a domain violation, and a domain file that imports the database still fails (#369, #366).
- `start --apply` inserts `arkgate` among `devDependencies` when that object is already sorted, so a dependency-order lint stays green. A failed install leads with the first error line, and says when arkgate's own edit failed that check (#370, #367).
- A partial `check` names the cause, including a tsconfig that extends a package that isn't installed. `doctor` does not recommend `--strict-merge` while analysis is incomplete (#370, #367).
- `hookResidentWarm` CI ceiling is 99 ms. Ubuntu 24.04 image `20261018.339` measured 75.453–85.917 ms, and `main` misses the old 75 ms ceiling on that image too. The previous image measured 48.687 ms (#370, #367).

## 4.8.28 — 2026-10-19

**Patch** over **4.8.27**. Weekly ship (#363, #364, #362). **Write. Check. Ship.** **No required config migration.** No `schemaVersion` bump. Does not close `K01` / `Z09`. This mother `ark.config.json` still does **not** turn `arkOrder` on.

**Status: released** (tag `v4.8.28`). Run `npm view arkgate@4.8.28 version` to confirm (#314).

### Fixed
- On a Next app with no `src/`, `start` includes root `components/` and `lib/`, so governed coverage is not a false 100% (#363, #361).
- With no `ark.config.json`, every command names the same first step, `arkgate start`. `check` and `--strict-merge` exit 1 with `NO_ARK_CONFIG` (#364, #358).

## 4.8.27 — 2026-10-14

**Patch** over **4.8.26**. First-principles enforcement, public layer entrypoints, and remediation blueprints (P0–P5). **Write. Check. Ship.** **No required config migration.** No `schemaVersion` bump. Does not close `K01` / `Z09`. This mother `ark.config.json` still does **not** turn `arkOrder` on.

**Status: released** (tag `v4.8.27`). Run `npm view arkgate@4.8.27 version` to confirm (#314).

### Added
- `layers[].entrypoints` public surface contract enforced across `ark-check`, `arkgate/eslint`, `AICodeGate`, and `ark-mcp` at the `findDeniedEdgeDecision` waist, with policy-delta classification and config warnings.
- `ark_place` and `ark_prepare_write` project `entrypoints` and `targetEntrypoints` so agents know which public barrel/entrypoint to import before writing.
- Deterministic TypeScript remediation `blueprint` (`judgmentBrief.blueprint`) on rejections for `LAYER_IMPORT_VIOLATION` (including `entrypoints`), `FORBIDDEN_GLOBAL`, `CAPABILITY_VIOLATION`, `ARKORDER_*`, and `ARKRUN_*`.
- `ark init --baseline [path]` freezes existing violations into `.ark-baseline.json` via `--write-baseline` and wires `--baseline` into `--strict-merge` during brownfield onboarding.
- Immediate 2-hop value cycle detection (`A -> B -> A`) in single-file `Write`/`Edit` hooks and `ark_prepare_write` when `cyclePolicy` is `"strict"`, plus warm resident `ApplyPatch` / `apply_patch` evaluation (`1500ms` window) and incremental `ResolverIngestCache`.

### Fixed
- `arkRuleSensors` masks comments and strings before evaluating `aggregate-guards-invariants` and `immutable-value-object` method bodies, and recognizes structural `if (...) throw` guard clauses.
- Enabled `treeshake: true` in `tsup.config.ts` and `packages/runtime/tsup.config.ts`, shrinking compiled runtime bundles.

## 4.8.26 — 2026-10-13

**Patch** over **4.8.25**. #353 and #354. **Write. Check. Ship.** **No required config migration.** No `schemaVersion` bump. Does not close `K01` / `Z09`. This mother `ark.config.json` still does **not** turn `arkOrder` on.

**Status: released** (tag `v4.8.26`). Run `npm view arkgate@4.8.26 version` to confirm (#314).

### Fixed
- `--root` is always the analyzed tree. `--config` is only a file: an explicit path never replaces `--root` with the config's folder (#353, #352).
- `--strict` refuses a config outside the Git repository before base-ref discovery, including on the trunk (#354).

## 4.8.25 — 2026-10-05

**Patch** over **4.8.24**. Weekly accumulate (#342, #344, #345, #346, #347, #348, #349, #350). **Write. Check. Ship.** **No required config migration.** `childSlices.arkRulesFile` and pinned `sliceAliases` need 4.8.25. No `schemaVersion` bump. Does not close `K01` / `Z09`. This mother `ark.config.json` still does **not** turn `arkOrder` on.

**Status: released** (tag `v4.8.25`). Run `npm view arkgate@4.8.25 version` to confirm (#314).

### Added
- Per-slice ArkRules file `childSlices.arkRulesFile` and pinned `sliceAliases` (#342, #341).
- `arkgate-check --probe-invariants[=<id>]` checks that the tests covering an
  invariant actually pin it. A test title that names the rule proves the test
  exists, not that it would fail if the rule broke. For each invariant with a
  `coverage.symbol`, the probe copies the project to a temporary folder and
  runs only the covering tests (titles that name the id, and tests that import
  the symbol's file) with your own runner — vitest, jest or `node --test`:
  unchanged, then with the file throwing on load, then with the symbol
  throwing when called, then with at most three small changes inside it
  (negate a guard, drop a `throw`, flip or shift a comparison, shift a
  constant). Each invariant reads `killed`, `survived`, `not-reached`,
  `inconclusive` or `unprobeable`, with the change that went unnoticed and the
  line. Your files are never changed. Report by default; `--write` saves
  `.ark/invariant-probe.json` (new schema export `arkgate/schema/invariant-probe`).
  Exit 0 when nothing survived, 1 when something did, 2 when it could not run.
  Not a score.
- Promotion reads the committed probe result. When `.ark/invariant-probe.json`
  has a fresh `survived` or `not-reached` row — the symbol file, its covering
  tests and the invariant unchanged since the run — `--promote` and the policy
  delta refuse to promote that invariant to `enforced` (blocker
  `probe-survived`). A stale, `killed`, `inconclusive` or missing result
  changes nothing, so every promotion without the file behaves as before.
  Status and `--rules-inventory` show the probe state per invariant when the
  file exists; new catalog id `INVARIANT_PROBE_SURVIVED` (advisory, never in
  the check). The probe runs only when you start it: never from the write
  hook, MCP, ESLint, the GitHub Action or `--strict-merge`, and it refuses to
  combine with them. The runner gets a short environment allowlist (no
  tokens); that is best effort, not a sandbox. No config key, no new skill;
  `/ark-contract` and `/ark-coverage` explain the blocker and the next test to
  write.
- Status lists code copied across a wall. When a slice wall denies an import,
  the cheapest way around it is a copy, and a copy is not an import.
  `--doctor --all`, the HTML report and `--doctor --all --json` (under
  `doctor.crossWallDuplication`) now list near-identical code whose copies sit
  on two sides of a slice wall, in two child slices of one universe, or in two
  layers, with a place the shared code could live (the declared shared root,
  the universe common folder, or the lower layer both sides may import).
  Copies inside one slice are counted, never listed. It reads token
  fingerprints taken while status runs, with the TypeScript ArkGate already
  loaded; they never enter the check, so the verdict and `factsHash` do not
  change. Tests, `.d.ts`, generated files and files over 256 KB are skipped.
  Fixed thresholds (at least 50 tokens, 5 lines, most names matching), no
  config key. Compact status never runs it; its JSON says `not-run` and names
  the command. When a cap stops the pass the section says `partial` and how
  much was left. New catalog ids `CROSS_WALL_DUPLICATE` and
  `CROSS_LAYER_DUPLICATE` (advisory). Never a score, never in the write hook,
  MCP, ESLint, `--changed`, or `--strict-merge`. No new skill; `/ark-place`
  names the destination and `/ark-fix` moves one copy at a time.
- Status lists the files nothing imports. A governed file with no importer —
  no governed file, test, project script, or known entry point — shows in
  `--doctor --all`, the HTML report, and `--doctor --json` under
  `doctor.orphanModules`; compact status prints one count line at most. It
  reads the import edges the check already resolved, so the verdict and
  `factsHash` do not change. Entry points come from `package.json` (built
  `dist/` paths map back to source), CI workflow run steps, Next / Vite / Nest /
  Vercel / Storybook conventions, the arkRun / arkOrder roots, config and setup
  files, ambient declaration files, and an optional `.ark/entry-points.json`
  (glob + reason + optional `reviewBy`; not a config key). Files only tests
  import are counted, not listed. When a dynamic import, `import.meta.glob`, a
  quoted path, or an unresolved import may still reach a file, the item says
  so and the list is `partial`. `--doctor --all` and `--report` also list
  exports nothing imports by name. New catalog ids `ORPHAN_MODULE` and
  `UNUSED_EXPORT` (advisory). Never a score, never in the write hook, MCP
  write tools, ESLint, or `--strict-merge`. No new skill; `/ark-explore` maps
  the list and `/ark-fix` deletes one file at a time through the write gate.
- Soft doctor residual when Domain is declared but empty and the UI holds the
  rules (`noDomainFrontend`). Projects empty Domain + presentation share, or
  the existing `domain-logic-in-ui` smell. Friendly next step: one Domain file
  (`/ark-place`) then one small refactor. Not a fail. Silent when there is no
  frontend, Domain already has files, or the UI bag is too thin. No new skill,
  schema, smell id, or config key.
- Narrow opt-in status/transition catalog: when Domain-role code already
  names a closed status/state vocabulary and a domain doc is in play without
  a table (or one link), doctor JSON may add `statusTransitionCatalog` with
  those names. Friendly next step. Not a fail. Silent when Domain has no
  status vocabulary, or the domain doc is absent, or the map is already
  present. No new skill, schema, or config key.
- Doctor residual when a product-domain doc is already in play
  (`docs/domain.md` or a sibling) and there is no states → transitions table
  (or one link) yet. Friendly next step. Not a fail. Silent when that doc is
  absent. No new skill, schema, or status-field sensor.
- Soft ADR / decision-note presence when `--require-gates` (or
  `--strict` / `--strict-merge` / doctor adopted-strict) is on and the tree
  has no `docs/adr/` or `docs/decisions/` note yet. Doctor residual + a
  friendly next step. Not a fail. Silent when require-gates is off. No new
  skill, schema, or config key. Policy weaken still uses `--policy-ack`.
- Optional `layers[].owners` on each layer (GitHub handle or email, same
  identity as `stewards`) and optional `requireLayerOwners`. Absence is
  silent. When the require flag is on, doctor names the first house without
  an owner, `--strict-config` refuses, and the write gate denies a write into
  that house. Owners are stripped from `policyHash`; the require flag stays
  in the hash. Invalid identity fails the schema. No new skill or
  `schemaVersion` bump. Compact starters may omit.
- Optional `layers[].trustBoundary` on each layer: `public` | `auth` | `admin` |
  `internal`. Who this folder is for. Schema validates the closed list; a wrong
  value fails. Absence is silent — never a doctor residual, never
  `--strict-config`, never a score. Place / prepare-write / MCP / doctor /
  coverage / HTML show `trust: public` when present. Stripped from `policyHash`
  like `stewards` and `layers[].description`. No import-rule matrix. Not host/CI
  TLS. No new skill or `schemaVersion` bump. Compact starters may omit.
- Doctor residual when `arkRules` is on, Domain has code, and `invariants[]` is
  empty (`INVARIANT_CATALOG_EMPTY`). Points at the file to fill. Advisory unless
  a domain structure rule is already enforced — then `--strict-merge` can refuse.
  No `arkRules` map, or no Domain files, stays silent. Domain starters ship two
  short phrase templates so the shape is visible. No new skill, schema, or flag.

### Changed
- `brace-expansion` is overridden to 5.0.12 (Dependabot medium, quadratic expansion) (#350).
- Eval fixtures pin Next.js 16.3.6 (#346).
- The package no longer ships `bin/lib/ark-order-invariants.mjs`, `bin/lib/ark-order-error.mjs`, or `bin/lib/stable-hash.mjs`; no CLI loaded them. ArkOrder invariants still ship in `arkgate/order`. One new generated CLI module, `bin/lib/schema-validation.mjs`, holds the JSON-Schema walker shared by the config and ArkRules contracts.
- Internal cleanup with no public export or behavior change: about 390 unused internal exports removed (knip) and hand-written copy/paste duplication cut from 1.01% to 0% (jscpd). Maintainers: `npm run check:knip` and `npm run check:duplication` run in the CI build job.
- Compact `--doctor` names ArkRules only when the `arkRules` map is on
  (one breath + counts, not a score). Absence stays silent. Reuses
  `rulesUnderContract` — no new schema, flag, or skill. `--doctor --all`
  prints the same lines under **ArkRules (not a score)**.
- PR / CI skill gate: `npm run check:agent-skills` now fails closed when a
  product plane (Layers, ArkRules, ArkRun, ArkOrder) or Contener · Guiar ·
  Ordenar drops out of first-class skill bodies or living hubs. Reuses
  `ARK_SKILL_CAPACITY` via Domain `validateSkillProductCapacity` — no new
  schema or skill. Deny copy stays plain. Skills never enforce.
- Write-gate host parity: Cursor hard-write evidence now requires the host-native
  `failClosed: true` flag (same idea as a file permission — if the checker cannot
  run, the write must not land). A Write/StrReplace hook without that flag is
  fail-open: doctor, `--require-write-hook`, and honesty JSON say so and do not
  claim a hard block. Hosts without a native flag stay as before (deny when the
  hook runs; hook-crash behavior is host-owned). Soft hosts stay advisory.
  Required CI is still the shared merge line. No new skill, schema, or host.

### Fixed
- `writes-via-aggregate` flags tagged-template SQL writes (`UPDATE`, `MERGE`, `TRUNCATE`, including `ONLY`, quoted names, and interpolated tables). Comments, `FOR UPDATE`, and `DO UPDATE SET` stay silent (#344, #343).
- `--policy-base` and MCP policy-delta now judge an advisory → enforced
  invariant promotion with the declared `coverage.coverageRoots`, the same way
  `--promote` does. Before, a covered promotion with roots declared came out
  `judgment-required` ("Declare coverage.coverageRoots…") while `--promote`
  allowed it.
- The flat-parent suggestion in status reads the resolved importer index
  instead of re-reading every file for import text.
- Doctor sees CI jobs gated by `needs:`: a job that runs the fail-closed Ark check behind unconditional jobs (such as a CI-profile job) now counts as a merge gate; `ciMergeBoundary.ci.workflowPresent` / `merge-gate` no longer report it absent. Jobs a profile output can skip, jobs with `continue-on-error`, and chains with a conditional job still do not count.
- With `ARK_DOCTOR_GITHUB=1`, the Ark check counts as required only when every job that can skip it is required too (a skipped job satisfies branch protection); otherwise the doctor reports `unverified`, `arkCheckUpstreamNotRequired`, and the gap `enforcement-ark-check-upstream-not-required`. Required checks bound to the GitHub Actions app now correlate (`arkCheckSourceBound: true`).
- Write hook and `ark-check` now agree on overlapping layer globs: the hook
  probes the same specifier extensions as `ark-check` and classifies with
  `layerForRelativePath` (explicit `money.ts` beats `src/lib/**`). Field
  case: Persistence importing `@/lib/finance/money` is allowed when the
  contract says DomainModel, not denied as ApplicationOrchestration
  (issue [#237](https://github.com/pedroknigge/arkgate/issues/237)).
  `LEXICAL_EVIDENCE_INCOMPLETE` no longer calls the hook the final verdict —
  `ark-check` is the authority. No new schema, flag, or skill.
- An `include` that matches files but classifies none of them no longer prints
  a green check. `ANALYSIS_COVERS_NO_FILES` already said include **and** layer;
  the refusal now counts classified files, not only the include walk. The write
  hook denies those same files (`CONFIG_UNCLASSIFIED_FILES`) so write and
  `--strict-merge` agree. Partial unclassified stays a warning on a plain check.
  `--plan` / `--coverage` / `--doctor` still diagnose. No new flag or schema.
- Library / package-monorepo `arkgate start` no longer writes Next App Router /
  Pages API / `app/api` layer captions when the tree has no Next
  (issue [#213](https://github.com/pedroknigge/arkgate/issues/213)). Next-flavored
  doctor copy still appears when Next is detected. Same start command; no new flag.
- Cold `--doctor` no longer treats a full governed list as a `--changed` scope
  (issue [#212](https://github.com/pedroknigge/arkgate/issues/212)). Full-tree
  status uses the unbounded facts path; import-closure + a second
  `resolveModuleName` pass stay on `--changed` only. Extra-plane extractors
  (ArkRun / ArkOrder / class-shape) stay silent when that plane is off. Same
  compact first screen. No new flag or cache.
- Fresh `arkgate start --apply` (and every other path that stamps a new
  `ark.config.json`) now writes `$schema` at `arkgate@4` on unpkg, not the stale
  `@2` pin (issue [#211](https://github.com/pedroknigge/arkgate/issues/211)).
  Existing configs keep whatever URL they already have. Editor completion
  matches the 4.x line you just installed.

## 4.8.24 — 2026-09-29

**Patch** over **4.8.23**. Follow-ups to the hierarchical slices shipped in 4.8.23
(issues #335–#338), every defect a full audit of the gate and its add-ons
confirmed, and much lower memory per validation (#339). **Write. Check. Ship.**
**No required config migration:** a config that loads in 4.8.23 still loads;
ids that changed meaning warn (`CONFIG_CHILD_SLICES_INERT`,
`CONFIG_SLICE_LEGACY_STARS_ID`) and keep their 4.8.23 verdict for one release.
No `schemaVersion` bump. Does not close `K01` / `Z09`. This mother
`ark.config.json` still does **not** turn `arkOrder` on.

**Minimum version 4.8.24 for the new config fields** (`sharedImportsSlice`
object form with `stopAt`, `childSlices.message`, `childSlices.siblings.ratchet`).
arkgate 4.8.23 and older reject them at config load. Pin 4.8.24 in the write
hook and CI first.

**Status: released** (tag `v4.8.24`). This file does not assert registry
state; run `npm view arkgate@4.8.24 version` to confirm (#314).

### Added
- `sharedImportsSlice` accepts `{ "mode": "deny-cross-parent", "stopAt": [...] }`. The whole-graph `CROSS_PARENT_VIA_SHARED` walk never starts at or passes through a stop file, so a declared composition root (`kernel/bootstrap.ts`, `kernel/registrations/**`) is no longer reported as a crossing. `stopAt` matches like a shared root or an alias glob; a stop that covers the whole tree or a whole layer root is rejected. Findings carry `via`, and doctor `sharedWalkHubs` names a likely undeclared composition root. Adding stops is a weakening policy delta. The string forms are unchanged. arkgate 4.8.23 and older reject the object (issue [#335](https://github.com/pedroknigge/arkgate/issues/335)).
- Optional `childSlices.message` sets the text for inner-wall findings (`CROSS_SIBLING_SLICE`, universe common code importing a child). Without it ArkGate uses its own text; the rule `message` stays the universe-wall text and is never reused on inner-wall findings. Same text in ark-check, CI, the write hook, MCP, and ESLint (issue [#337](https://github.com/pedroknigge/arkgate/issues/337)).
- Optional `childSlices.siblings.ratchet`: `true` always fails a new advisory crossing, `false` only measures (issue [#336](https://github.com/pedroknigge/arkgate/issues/336)).
- `arkgate mcp` / `ark mcp` start the stdio MCP server (same as `arkgate-mcp`).
- ESLint: warn-level `ark/architecture-advisory` rule (findings ark-check reports as warnings) and `ark/arkrules-structure` (ArkRules structure sensors on the same Effective Contract).
- New advisory `ARKRULE_FILE_UNREFERENCED` for an `arkrules/*.json` the config does not reference, and `doctor.rulesMigration`.
- `ark-dashboard --help`, `--version`, `--once`, `ARK_DASHBOARD_URL`.
- `npm run bench:memory` regression guard (budgets in `eval/performance/memory-budgets.v1.json`).

### Changed
- **Memory and speed.** ark-check, `--doctor`, the write hook, ApplyPatch preflight, the MCP server and the ESLint plugin use much less memory; verdicts are byte-identical. On a 20k-file repo: ark-check peak 422 → 303 MB (3.7 → 2.3 s), ApplyPatch hook 649 → 414 MB (9.5 → 3.6 s), Write hook 163 → 146 MB (0.68 → 0.24 s), MCP server after 50 calls 725 → 442 MB. Sources are read one at a time and released, the facts hash streams, module resolution is memoized per run, the Write/Edit hook no longer walks the whole `include` tree for tsconfig aliases, and preflight reuses base parses.
- Advisory sibling crossings are advisory on day 1. The anti-growth ratchet is judged per rule and turns on only when the baseline in use already records an advisory sibling crossing of that rule (issue [#336](https://github.com/pedroknigge/arkgate/issues/336)).
- `CONFIG_CHILD_SLICES_VERSION` (and the other new-key version warnings) fire only with evidence that the repo pins an older arkgate (exact `package.json` dependency, installed copy, lockfile, hook script, or CI workflow). The finding points at that file and line and names the version to bump to (issue [#338](https://github.com/pedroknigge/arkgate/issues/338)).
- `childSlices` on a rule without `peerIsolation: true` and `allowed: false` still loads (as in 4.8.23) but is inert; ark-check now warns `CONFIG_CHILD_SLICES_INERT` and says how to fix it (add both flags to the rule, or remove `childSlices`). No config that loads in 4.8.23 fails to load.
- `sliceIdentity: "stars"` keeps every star binding (`modules/*/api/*` binds `orders/api/v1`, not `api/v1`). **Migration:** a `sliceAliases` `to` or an `allowedCrossSlice` / `childSlices.allowedCrossSlice` entry written against the 4.8.23 id (`api/v1/x`, `api/v1`) keeps loading and keeps its 4.8.23 verdict for this release: the alias joins the universe whose old id it names, and the allowance still clears the edge it cleared. ark-check warns `CONFIG_SLICE_LEGACY_STARS_ID` and names the new id to write (`orders/api/v1/x`). A legacy alias target is rejected at config load only when it maps to more than one universe shape of the rule. The legacy form is removed in the next minor release.
- `childSlices.commonFolders` counts only a folder directly under the universe; the same name inside a child belongs to that child.
- The write hook fails closed: if it cannot run inside an Ark project (invalid config, missing ArkRules file, missing `dist/`), governed writes are denied with exit 2 (`WRITE_GATE_UNAVAILABLE`) instead of exit 1, which hosts let through. The hook finds its project root like ark-check: a set `--root-env` variable, else the root that holds `ark.config.json`, else it walks up from the payload (written file, `cwd`, `workspace_roots`) to the nearest `ark.config.json`. A write outside any Ark project (no `ark.config.json` found) is allowed, as in 4.8.23.
- `ark start --apply --remove-host <host>` removes only the Ark hook entries from a merged `.claude/settings.json`, `.codex/hooks.json`, `.cursor/hooks.json` or `.agents/hooks.json` (same identity as the merge) and keeps every user key and hook; the file is deleted only when nothing else remains. "customized" is reported only when the Ark entry itself was edited.
- An enforced invariant with `coverage: { test: false }` and no `coverage.symbol` is uncovered; `coverage.symbol: "Class.member"` needs the member declared in that class.
- ArkOrder `apply()` only accepts a proposal bound to the current Release (`ARKORDER_STALE_PROPOSAL`); `restore()` never changes ξ or rolls the version back; `ReleaseStore.load()` is validated; the plane advances only after `save()`; `informationBudget` is enforced when a Release is created.
- ArkRun: the default event buffer is capped and settles after local delivery; broker handoff failures are recorded (`event.handoffFailed`); config kernels with canonical layer names enforce hard observed-layer-flow.
- `ark-check --update-baseline` always freezes the whole tree and refuses `--changed` / `--local`.

### Fixed
- `--changed`, `--local`, `--against` and `--persona` no longer give a false green: paths resolve relative to `--root` (monorepo packages), non-ASCII names are kept, large or failed git listings exit 2, and a missing base ref exits 2 (`changed-needs-base`) instead of "nothing changed".
- `--changed` catches a new `CROSS_PARENT_VIA_SHARED` created by editing only a shared-root file, and no longer warns `CONFIG_LAYER_PATTERN_NO_MATCHES` for untouched layers.
- `ark-check --report`, `latest.json`, `--doctor` and `ark status` agree on frozen versus active findings.
- Write path parity with CI: the hook, `validate_code`, `ark_prepare_write`, `ark_prepare_change` and ApplyPatch preflight enforce ArkRules structure sensors and ArkOrder editor sensors, load ArkRules like ark-check, handle realpath aliases, and accept the full Codex `apply_patch` format.
- MCP: `validate_code` / `ark_check` output schemas pass MCP SDK validation (tools no longer disappear); a stale contract returns `CONTRACT_STALE`; `ark_status` honors `--config`; `arkgate-mcp --help` / `--version` exit.
- MCP Registry: `server.json` runs `npx arkgate@<version> mcp --root .`; the old descriptor never started the server.
- CommonJS TypeScript consumers: `.d.cts` declarations ship and are mapped for every entry.
- ESLint: warnings in ark-check are warnings in ESLint; messages carry the rule message and slice reason; ArkOrder rules show real text at 1-based columns; tsconfig JSONC / nearest tsconfig / `extends` are read correctly; an invalid config reports one diagnostic instead of crashing; `require('arkgate/eslint')` returns the plugin (it also carries a non-enumerable `__esModule`, so Babel `_interopRequireWildcard` and TypeScript `__importStar` still see every named export); `--cache` invalidates on contract change; forbidden-globals catches destructuring and bracket access.
- Slices: adapter diagnostics carry `reasonId` and the universe pair; `CROSS_PARENT_VIA_SHARED` honors the universe `allowedCrossSlice`; fail-closed reasons are named in the hook and MCP; folder-form `sliceAliases` cover their subtree; the flat-parent move card counts every resolved importer; `SHARED_IMPORTS_SLICE` is catalogued.
- Setup: `ark start --archetype/--preset` writes that shape; re-running `ark start --apply` works; `--remove-host` does not touch packages; existing `.claude/settings.json` / `.codex/hooks.json` are merged instead of skipped or wiped; `typecheck` is added only when TypeScript is present; the steward lock holds under `--strict-merge --contract-session`; `ark status --config` / `ark agents-md --config` work; starter ArkRules ids are unique.
- ArkRules: policy delta reads base ArkRules from the base ref (demoting an enforced rule is weakening); class-shape sensors see generic classes, ignore braces in strings and regexes, and skip a `static { … }` initialization block (it is not a public member); `ArkRulesValidationError` is exported from the root.
- ArkRun: undeclared emit/handle/depend count only kernel-traced receivers (`res.send`, `require.resolve`, rxjs `subscribe` are ignored); typed `send(Creator)` resolves names; `ArkModule.forRoot()` is a composition root; `arkgate/runtime` and `arkgate/nestjs` share one kernel chunk (`instanceof` works). A namespace import of a composition root (`import * as main from '../main'; main.ark.publisher(..)`) is traced as a kernel receiver, and an untraced receiver counts when its name carries one of the project's effective intent prefixes (configured `layers[].intentPrefixes` plus the canonical ones), not only `Domain.`/`Application.`….
- ArkOrder: `ARKORDER_XI_FIELD_WRITE` recognizes Prisma/ORM clients by construction, `GENERIC_UPDATE` / `INGEST_WRITES_XI` false positives removed, `xi-ttl` and `information-budget` sensors emit, NaN/Infinity rejected, documented types exported, and the shipped `bin/lib/ark-order-invariants.mjs` loads.
- Docs: the composite Action pin tracks the current release, and configuration.md names the real policy-delta entry points.
- Generated CI workflows, host hooks and MCP entries in a project that does not
  have arkgate as a local dependency run `npx -y -p arkgate@<exact version> <bin>`
  instead of a bare `npx ark-check` / `npx arkgate-mcp` (npm resolved those as a
  nonexistent package, or ran a stale global). Without a `package.json` the workflow
  skips the install step and the npm cache. `--migrate-commands` rewrites bare runners
  into the pinned form, and `--doctor` leads with `PACKAGE_PIN_ABSENT` when a generated
  file still uses the local runner without the pin.
- `ark-check --json` answers every fatal error with a JSON envelope (`POLICY_BASE_UNREADABLE` when a CI base ref such as `GITHUB_BASE_REF` cannot be read in the checkout, otherwise `CHECK_ERROR`), not only `CONFIG_INVALID`; exit code stays 2.
- Security: CodeQL `js/polynomial-redos` in the steward email check and two incomplete-sanitization alerts are closed.

## 4.8.23 — 2026-09-28

**Patch** over **4.8.22**. Hierarchical slices: the issue #326 series
(#327–#333). **Write. Check. Ship.** **No required config migration.** Every
new field is optional; absent keeps today's output. No `schemaVersion` bump.
Does not close `K01` / `Z09`. This mother `ark.config.json` still
does **not** turn `arkOrder` on.

**Minimum version 4.8.23 for the new config fields.** arkgate 4.8.22 and older
reject `childSlices` and `sharedImportsSlice: "deny-cross-parent"` at config
load. Pin 4.8.23 in the write hook and CI first.

**Status: released** (tag `v4.8.23`). This file does not assert registry
state; run `npm view arkgate@4.8.23 version` to confirm (#314).

### Added
- Optional `childSlices` on a `peerIsolation` rule: an inner wall under today's universe wall. Absent, behavior and output stay the same. Present, a cross-universe deny is `reasonId` `CROSS_PARENT_SLICE` (never advisory) and a sibling crossing is `CROSS_SIBLING_SLICE` (`siblings`: `deny` or `advisory`). `commonFolders` and flat files are universe common. `parentMayImportChild` defaults to false. The baseline key does not include `reasonId`. Advisory siblings still fail when they grow past the recorded baseline, and `productHonesty.finished` stays false while any child wall is advisory. Doctor reports `{ crossParent, crossSibling, pairs }`. arkgate 4.8.22 and older reject the key. Wildcards and aliases are not part of that introduction (#328).
- `sharedImportsSlice` may be `"deny-cross-parent"`. The direct shared-root hop stays a `SHARED_IMPORTS_SLICE` warning. ark-check and CI add `reasonId` `CROSS_PARENT_VIA_SHARED` when a slice reaches another universe only through a shared root. A shared hop inside one universe is not a finding. `"deny"` is unchanged. The write hook and ESLint see one edge at a time and do not block the path. The baseline key does not include `reasonId`. arkgate 4.8.22 and older reject the value at config load. Does not close `K01` (#329).
- `childSlices.siblings` may be `{ "default": "advisory" | "deny", "enforce": [...] }`. A `CROSS_SIBLING_SLICE` whose importer is an enforced child id or subtree path is an error. Other sibling crossings stay warnings, and a new one past the recorded baseline still fails. `default: "deny"` denies every sibling crossing. The string forms `"deny"` and `"advisory"` stay the same. `ruleId` stays `LAYER_IMPORT_VIOLATION`. The baseline key does not include `reasonId`. `productHonesty.finished` stays false while `default` is advisory. An enforce list does not finish the house. The write hook, ESLint, ark-check, and CI all see the per-edge severity. A build that still types `siblings` as a string enum rejects the object at config load. Does not close `K01` (#330).
- `childSlices.allowedCrossSlice` accepts a whole-segment `*` (`features/projects/*`). It clears only a `CROSS_SIBLING_SLICE` inside one universe. It does not clear `CROSS_PARENT_SLICE` or `CROSS_PARENT_VIA_SHARED`. A pattern that can name two universes warns `CONFIG_CHILD_SLICE_CROSS_UNIVERSE` and the cross-parent finding still fires. A bare name is rejected at config load. `**` and a partial segment are rejected. The universe `allowedCrossSlice` still treats `*` as a literal. Adding an entry is a weakening policy delta; a wildcard that widens a literal entry is weakening too. `ruleId` stays `LAYER_IMPORT_VIOLATION`. The baseline key does not include `reasonId`. The write hook, ESLint, ark-check, and CI all see the per-edge decision. A build that still rejects unknown `childSlices` fields rejects the key at config load. arkgate 4.8.22 and older reject `childSlices`. Does not close `K01` (#331).
- `childSlices.sliceAliases` maps a folder outside the slice trees onto a child slice (`{ "from": "lib/compliance/**", "to": "features/projects/compliance" }`). The file takes that universe id and that child id for both walls, so an import into another universe is `CROSS_PARENT_SLICE`. A bare name, a universe id alone, an unknown universe, and a wildcard in `to` are rejected at config load. A glob that overlaps a slice folder is rejected. Two aliases that match the same file are rejected. Doctor lists each alias as an owed move (files, target slice, destination folder) and does not count the files as finished. Adding aliases is a strengthening policy delta. Removing them is weakening. Additions and removals together, including a retarget, need a judgment. `ruleId` stays `LAYER_IMPORT_VIOLATION`. The baseline key does not include `reasonId`. The write hook, ESLint, snippet analysis, ark-check, and CI all see the alias. A build that still rejects unknown `childSlices` fields rejects the key at config load. arkgate 4.8.22 and older reject `childSlices`. Does not close `K01` (#332).
- Doctor suggests a move for a flat file that sits at universe level when exactly one child slice imports it (`doctor.flatParentPilot`). The card names the file, that child, and a destination folder inside the child that keeps the file's layer. Two importers, or none, produce no card. The sentence is a suggestion. It does not change ark-check, `ruleId`, `reasonId`, or the baseline key. The reshape destination check uses the same slice identity as the walls, so `sliceIdentity: "stars"` does not treat two children as one slice. No new config field. Does not close `K01` (#333).

## 4.8.22 — 2026-09-27

**Patch** over **4.8.21**. Daily accumulate (2026-09-27 ART) of the ships
that landed after 4.8.21 published: `coverage.symbol` recognizes
`export const X: Type =` (including `=>` inside a function type) and a
cross-file comment is reported as `no declaration matched`
([#324](https://github.com/pedroknigge/arkgate/pull/324) /
[#322](https://github.com/pedroknigge/arkgate/issues/322)), test titles that
contain the other quote character count as coverage
([#324](https://github.com/pedroknigge/arkgate/pull/324) /
[#323](https://github.com/pedroknigge/arkgate/issues/323)), and a packed
journey matrix in CI
([#324](https://github.com/pedroknigge/arkgate/pull/324)).
**Write. Check. Ship.** **No required config migration.** No
`schemaVersion` bump. No new behavior change: both fixes only accept
coverage that 4.8.21 wrongly rejected. Does not close `K01` / `Z09`. This
mother `ark.config.json` still does **not** turn `arkOrder` on.

**Status: released** (tag `v4.8.22`). This file does not assert registry
state; run `npm view arkgate@4.8.22 version` to confirm the package is
available (#314).

### Fixed
- Test-title coverage accepts a `describe`/`it` title that contains the other
  quote character, such as `it("… <input type='file'> …")`
  ([#324](https://github.com/pedroknigge/arkgate/pull/324) /
  [#323](https://github.com/pedroknigge/arkgate/issues/323)).
- Const-declaration coverage accepts a type annotation between the name and
  `=`, including `=>` inside a function type (`export const X: ReadonlyArray<…> =`,
  `export const f: (a: A) => B =`). When that declaration does not match and the
  only comment is in a different file, the message is `no declaration matched`,
  not "appears only in a comment"
  ([#324](https://github.com/pedroknigge/arkgate/pull/324) /
  [#322](https://github.com/pedroknigge/arkgate/issues/322)).

### Known limitation
- `coverage.symbol` still does not recognize a declaration exported through
  an export list (`const X = …` plus `export { X }`). Declare it with
  `export const X` (or point `coverage.symbol` at a function, class, type,
  interface, or enum declaration) until that form is supported.

### Changed
- Internal: packed journey matrix (`journey(fixture, steps)`) installs the
  npm tarball into a vendored realistic fixture (`ledgerline`) and compares
  a JSON subset to a committed golden. CI runs one job per fixture. Unit tests and coverage
  floors are unchanged. No product behavior change
  ([#324](https://github.com/pedroknigge/arkgate/pull/324)).

## 4.8.21 — 2026-09-26

**Patch** over **4.8.20**. Daily accumulate (2026-09-26 ART) of the ships
that landed after 4.8.20 published: a bare invariant-id mention is not
coverage and `coverage.symbol` accepts `type` / `interface` / `enum` again
([#319](https://github.com/pedroknigge/arkgate/pull/319) /
[#310](https://github.com/pedroknigge/arkgate/issues/310),
[#307](https://github.com/pedroknigge/arkgate/issues/307)), one explained
`arkgate upgrade --apply` outcome with exit `3` for applied but red
([#320](https://github.com/pedroknigge/arkgate/pull/320) /
[#311](https://github.com/pedroknigge/arkgate/issues/311),
[#312](https://github.com/pedroknigge/arkgate/issues/312)), optional
`sliceIdentity: "stars"`
([#318](https://github.com/pedroknigge/arkgate/pull/318) /
[#308](https://github.com/pedroknigge/arkgate/issues/308)), grouped
`SHARED_IMPORTS_SLICE` human output
([#316](https://github.com/pedroknigge/arkgate/pull/316) /
[#313](https://github.com/pedroknigge/arkgate/issues/313)), pilot loop sees
reshape pilots
([#317](https://github.com/pedroknigge/arkgate/pull/317) /
[#309](https://github.com/pedroknigge/arkgate/issues/309)), README
first-contact rewrite
([#306](https://github.com/pedroknigge/arkgate/pull/306)), and docs fixes
([#315](https://github.com/pedroknigge/arkgate/pull/315)).
**Write. Check. Ship.** **Behavior change:** some repos that are green
today can turn red, and scripts that compare `arkgate upgrade --apply`
against exit `1` must compare non-zero. See the two notes under Changed.
No `schemaVersion` bump. Does not close `K01` / `Z09`. This mother
`ark.config.json` still does **not** turn `arkOrder` on.

**Status: released** (tag `v4.8.21`). This file does not assert registry
state; run `npm view arkgate@4.8.21 version` to confirm the package is
available (#314).

### Changed
- **Behavior change.** A comment, a string, a test body, or an import that merely
  mentions an invariant id no longer counts as coverage. Only a `describe` /
  `it` / `test` / `context` title does. Repos that were green because a comment
  or a string contained the id will turn red. One-line fix: move the id into
  the `it()` title.
  ([#319](https://github.com/pedroknigge/arkgate/pull/319) /
  [#310](https://github.com/pedroknigge/arkgate/issues/310))
- **Behavior change for scripts.** `arkgate upgrade --apply` reports one
  outcome. Exit `0` means applied and the architecture check is green (or
  there was nothing to apply). Exit `3` means applied but red, so scripts
  that compare against exit `1` must compare non-zero. Exit `2` means
  blocked until you consent. Exit `1` means error, including a stale `--plan-digest` (that path was exit `2`). A stale CLI
  outside the project still refuses with exit `2` before any plan. JSON stays
  additive: `outcome`, `postUpgrade.verdict`, `postUpgrade.failing`
  (`ruleId`, `count`, `sample`), `postUpgrade.behaviorChanges`, and on each
  blocked asset `reason` plus `nextCommand`. A recorded file that is missing
  and gitignored is `absent-local` and is recreated without consent (a
  per-machine `.mcp.json` in a fresh worktree). A deleted file that is not
  gitignored still needs `--accept-conflicts`. Behavior-change lines come from
  the shipped per-version table (same sentences as these notes):
  - 4.8.20: coverage.symbol now requires a real declaration (some green repos turn red)
  - 4.8.21: a bare mention of an invariant id no longer counts as coverage (only describe/it titles or declarations, incl. type/interface/enum)
  - 4.8.21: upgrade exit code 3 = applied but red. Scripts comparing against 1 must switch to 'non-zero'
  ([#320](https://github.com/pedroknigge/arkgate/pull/320) /
  [#311](https://github.com/pedroknigge/arkgate/issues/311),
  [#312](https://github.com/pedroknigge/arkgate/issues/312)).
- README first screen is the one-minute story: what (**Contener · Guiar · Ordenar**),
  why, `npx arkgate@<version> start`, and one honest red check (fail-open named).
  Host matrix, not-that line, and release index sit below `## Appendix`.
  Release history points at CHANGELOG.md, the site changelog, and the docs hub.
  ([#306](https://github.com/pedroknigge/arkgate/pull/306))

### Added
- Optional per-rule `sliceIdentity`: `path` (default) or `stars`.
  Absent and `path` keep today's slice ids byte for byte, so baselines and
  `allowedCrossSlice` need no migration. `stars` names a starred
  `sliceFolders` prefix as the last literal plus the star bindings
  (`lib/features/*/*` and `lib/repositories/features/*/*` both yield
  `features/projects/rfi`). Doctor warns when two prefixes collapse onto one
  id and names both paths. Additive. No `schemaVersion` bump.
  ([#318](https://github.com/pedroknigge/arkgate/pull/318) /
  [#308](https://github.com/pedroknigge/arkgate/issues/308)).

### Fixed
- `coverage.symbol` accepts `type`, `interface`, and `enum` declarations
  again (a `function`, `class`, `const`, or method still counts).
  `INVARIANT_UNCOVERED` names what the scan found — for example found `type X`
  in a file, or that the id appears only in a comment or a test body — instead
  of saying no symbol was declared when one was.
  ([#319](https://github.com/pedroknigge/arkgate/pull/319) /
  [#307](https://github.com/pedroknigge/arkgate/issues/307)).
- Human `ark-check` groups `SHARED_IMPORTS_SLICE` advisories into one line per
  rule and layer edge (the count and three examples) instead of one line per
  import. The line names `ark-check --json` and `ark-check --doctor` for the
  full list. `--json` is unchanged: one warning object per edge. Doctor prints
  every edge. No engine change
  ([#316](https://github.com/pedroknigge/arkgate/pull/316) /
  [#313](https://github.com/pedroknigge/arkgate/issues/313)).
- Doctor `pilotLoop` turns on when a pilot is proposed, including a
  physical-cohesion reshape card on a tree that is not design-weak.
  `summarizePilotLoop` takes one candidate list and is active only when
  that list is non-empty. It still names **one** extraction card
  (`nextPilot` / `extractionCard`, same fields). Further candidates stay
  queued. Inactive reason is `no-pilot-candidates` (replaces
  `not-design-weak` and `no-pattern-bets`). Skill completion contracts
  derive **Incomplete?** from `doctor.productHonesty.finished`: when
  `finished` is false, **Incomplete? no** is disallowed and the agent
  writes `yes — <pilotLoop.extractionCard.move or residual>`
  ([#317](https://github.com/pedroknigge/arkgate/pull/317) /
  [#309](https://github.com/pedroknigge/arkgate/issues/309)).
- Docs: the 4.8.20 header states its behavior change instead of "no
  required config migration", and starred anchored `sliceFolders` wording
  matches the code (the slice id includes the literal prefix plus the star
  bindings) in configuration, the agent guide, and the adopt skill
  ([#315](https://github.com/pedroknigge/arkgate/pull/315)).

## 4.8.20 — 2026-09-25

**Patch** over **4.8.19**. Daily accumulate (2026-09-25 ART) of the ships
that landed after 4.8.19 published: `coverage.symbol` is a non-test
declaration
([#301](https://github.com/pedroknigge/arkgate/pull/301) /
[#291](https://github.com/pedroknigge/arkgate/issues/291)), reshape pilot
stays in the source layer and slice
([#299](https://github.com/pedroknigge/arkgate/pull/299) /
[#295](https://github.com/pedroknigge/arkgate/issues/295)),
physical-cohesion residual clears finished and elegant
([#302](https://github.com/pedroknigge/arkgate/pull/302) /
[#296](https://github.com/pedroknigge/arkgate/issues/296)), anchored
starred `sliceFolders`
([#300](https://github.com/pedroknigge/arkgate/pull/300) /
[#294](https://github.com/pedroknigge/arkgate/issues/294)), shared roots
cannot import a slice when opted in
([#303](https://github.com/pedroknigge/arkgate/pull/303) /
[#297](https://github.com/pedroknigge/arkgate/issues/297)), pnpm Age
install-fail recovery
([#293](https://github.com/pedroknigge/arkgate/pull/293) /
[#292](https://github.com/pedroknigge/arkgate/issues/292)), vitest 4.1.11
([#298](https://github.com/pedroknigge/arkgate/pull/298)), Dependabot
vitest 5 ignore
([#304](https://github.com/pedroknigge/arkgate/pull/304)), and docs
([#244](https://github.com/pedroknigge/arkgate/pull/244),
[#234](https://github.com/pedroknigge/arkgate/pull/234)).
**Write. Check. Ship.** **Behavior change:** some repos that are green
today can turn red. See the migration note under Changed. No
`schemaVersion` bump. Does not close `K01` / `Z09`. This mother
`ark.config.json` still does **not** turn `arkOrder` on.

**Status: published** (npm `latest` is **4.8.20**).

### Changed
- **Migration.** This is a behavior change. Some repos that are green today
  will turn red when `coverage.symbol` only appeared in tests or imports.
  Move the invariant id into a `describe`/`it` title, or point
  `coverage.symbol` at a function, class, or const declaration; `type` and
  `interface` symbols are currently rejected
  ([#307](https://github.com/pedroknigge/arkgate/issues/307)).
  `symbolEvidenceFile` is the non-test file that declares the symbol.
  Discard counters (`depthLimited`, the per-file byte cap, and the other
  existing reasons) are printed on green doctor and `--rules-inventory`
  output too; the depth and byte caps themselves stay internal
  ([#301](https://github.com/pedroknigge/arkgate/pull/301) /
  [#291](https://github.com/pedroknigge/arkgate/issues/291)).
- `sliceFolders` accepts a starred prefix (`lib/features/*/*`), anchored
  like `sharedRoots`. For a starred anchored pattern the slice id includes
  the literal prefix plus the directories the stars bind
  (`lib/features/projects/rfi`), so parallel trees get different ids
  (tracked in [#308](https://github.com/pedroknigge/arkgate/issues/308)).
  A star never binds a filename; a file
  directly under that prefix stays in the last directory
  (`lib/features/projects`). Bare `sliceFolders` names no longer treat a
  filename as the slice child segment.
  `src/components/features/projects/rfi-status-pill.tsx` with `["projects"]`
  is not a slice. Bare names under `src/lib/features` behave exactly as
  before: `src/lib/features/projects/rfi/x.ts` with `["features"]` stays
  `features/projects` (a regression test covers it)
  ([#300](https://github.com/pedroknigge/arkgate/pull/300) /
  [#294](https://github.com/pedroknigge/arkgate/issues/294)).

### Fixed
- Reshape pilot destinations stay in the source file's layer and slice. A
  proposal that would leave both is withheld instead of pointing at
  `src/features/`
  ([#299](https://github.com/pedroknigge/arkgate/pull/299) /
  [#295](https://github.com/pedroknigge/arkgate/issues/295)).
- Doctor no longer calls the tree finished or elegant while a
  physical-cohesion finding is still unsuppressed. The gate verdict is
  unchanged, and the reshape card stays one judgment
  ([#302](https://github.com/pedroknigge/arkgate/pull/302) /
  [#296](https://github.com/pedroknigge/arkgate/issues/296)).
- A `peerIsolation` rule may set `sharedImportsSlice` to `"deny"`. A
  declared shared root then may not import a slice
  (`shared root … → slice …`). The default stays off, so current walls
  stay green. A slice importing a shared root stays allowed.
  `allowedCrossSlice` does not excuse this hop. Doctor lists shared-root
  → slice bridges even when the flag is off. A green run still says the
  wall is direct-only
  ([#303](https://github.com/pedroknigge/arkgate/pull/303) /
  [#297](https://github.com/pedroknigge/arkgate/issues/297)).
- Age-gated `start --apply` install failure no longer reprints the same
  `pnpm add` as the primary next step. Recovery names pnpm Age, leads
  with `npx --package=arkgate@<pin> arkgate-check --doctor`, and says
  `minimumReleaseAgeExclude` must live in pnpm config or
  `pnpm-workspace.yaml` (a CLI flag is not enough)
  ([#293](https://github.com/pedroknigge/arkgate/pull/293) /
  [#292](https://github.com/pedroknigge/arkgate/issues/292)).

### Dependencies
- Dev dependency `vitest` and `@vitest/coverage-v8` are on 4.1.11, which
  pulls `@vitest/mocker@4.1.11` and closes
  [GHSA-82fw-gwwq-j7x9](https://github.com/vitest-dev/vitest/security/advisories/GHSA-82fw-gwwq-j7x9)
  (moderate path traversal via redirect mocks). Vitest 4's V8 coverage
  provider remaps with AST analysis, so the same suite reports a larger
  branch denominator; coverage floors moved to just under those measured
  numbers. No tests were removed
  ([#298](https://github.com/pedroknigge/arkgate/pull/298)).
- Dependabot ignores vitest 5 (`vitest`, `@vitest/coverage-v8`, and
  `@vitest/mocker` at `>= 5.0.0`) until Node 22.12+ is the floor.
  Version-update pull requests stay off; the cooldown is 7 days
  ([#304](https://github.com/pedroknigge/arkgate/pull/304)).
- Docs: anonymized live dogfood sales stats
  ([#244](https://github.com/pedroknigge/arkgate/pull/244)); `UC01` marked
  done after [#233](https://github.com/pedroknigge/arkgate/pull/233)
  ([#234](https://github.com/pedroknigge/arkgate/pull/234)).

## 4.8.19 — 2026-09-20

**Patch** over **4.8.18**. Daily accumulate (2026-09-20 ART) of the five
ships that landed after 4.8.18 published: pre-hook write gate first
([#280](https://github.com/pedroknigge/arkgate/pull/280)), honest
workspace evidence + playground exclude
([#286](https://github.com/pedroknigge/arkgate/pull/286)), skill stamp
refresh ([#285](https://github.com/pedroknigge/arkgate/pull/285)),
honest start docs and install-fail next step
([#287](https://github.com/pedroknigge/arkgate/pull/287)), and honest
recommend label when `uiHeavy` is true
([#289](https://github.com/pedroknigge/arkgate/pull/289)).
**Write. Check. Ship.** **No required config migration.** No
`schemaVersion` bump. Does not close `K01` / `Z09`. This mother
`ark.config.json` still does **not** turn `arkOrder` on.

**Status: published** (npm `latest` is **4.8.19**).

### Changed
- Write-gate order: install and trust the host pre-hook first. MCP
  `ark_prepare_write` is fallback when that path is missing or fail-open.
  Compact Cursor now requires the fail-closed hook (MCP alone is not
  enough). Doctor / start / host matrix name the fallback
  ([#280](https://github.com/pedroknigge/arkgate/pull/280)).

### Fixed
- Stranger-path `--recommend` treats `pnpm-workspace.yaml` (even without
  `package.json#workspaces`) as workspace evidence, and no longer says
  "not a workspace monorepo" on a workspace tree. Start / recommend skip
  playground, fixture, and scaffold trees the same way the check walk
  does ([#286](https://github.com/pedroknigge/arkgate/pull/286)).
- Managed upgrade refreshes a skill's `arkVersion` / `arkgate@X.Y.Z`
  description stamp when the body is unchanged (`state: current`).
  Frozen redirect stubs no longer keep a stale picker version after a
  pin bump. Reuses `planSkillInstall` `stamp-refresh`;
  `summary.metadataRefresh` counts those writes
  ([#285](https://github.com/pedroknigge/arkgate/pull/285) /
  [#284](https://github.com/pedroknigge/arkgate/issues/284)).
- Stranger start path no longer leads with `npm install -D arkgate`
  (hard-fail on `workspace:*`). Docs lead with `npx arkgate start`;
  `start --apply` already pins with `pnpm add -w` / `yarn add -W`.
  pnpm `minimumReleaseAge` recovery is a one-liner. Doctor after a
  failed install leads with resolve the package, not "make CI required"
  ([#287](https://github.com/pedroknigge/arkgate/pull/287) /
  [#268](https://github.com/pedroknigge/arkgate/issues/268)).
- `start` / `--recommend` no longer labels a UI monorepo as "API server
  without UI in this repository" when `uiHeavy` is true. The one-minute
  label becomes "API-heavy monorepo with UI packages". Default monorepo
  start parks `web/**` / `web/src/**` on PresentationAdapters
  ([#289](https://github.com/pedroknigge/arkgate/pull/289) /
  [#288](https://github.com/pedroknigge/arkgate/issues/288)).

## 4.8.18 — 2026-09-18

**Patch** over **4.8.17**. Daily accumulate (2026-09-18 ART) of the six
ships that landed after 4.8.17 published: monorepo DomainModel globs
([#269](https://github.com/pedroknigge/arkgate/pull/269)), packed
README latest-truth
([#270](https://github.com/pedroknigge/arkgate/issues/270) /
[#272](https://github.com/pedroknigge/arkgate/pull/272)), deep pstack
audit ([#273](https://github.com/pedroknigge/arkgate/pull/273)), doctor
#1 dual-match honesty
([#275](https://github.com/pedroknigge/arkgate/pull/275)), compact-start
size refuse ([#274](https://github.com/pedroknigge/arkgate/pull/274)),
and stale-skill Guiar
([#278](https://github.com/pedroknigge/arkgate/pull/278)).
**Write. Check. Ship.** **No required config migration.** No
`schemaVersion` bump. Does not close `K01` / `Z09`. This mother
`ark.config.json` still does **not** turn `arkOrder` on.

**Status: published** (npm `latest` is **4.8.18**).

### Added
- Doctor and `ark-check` warn when installed `/ark-*` skills are behind
  this package (canonical `.agents/skills` included, even with no host
  marker dir). Primary next action is skills-only refresh
  (`--install-agent-gates --skills-only --force`) — not a full re-adopt
  ([#278](https://github.com/pedroknigge/arkgate/pull/278)).
- Maintainer pstack audit report (core + add-ons) at
  `docs/audit/2026-09-17-pstack-deep-product-audit.md`
  ([#273](https://github.com/pedroknigge/arkgate/pull/273)). Report
  only. No product code.

### Fixed
- Monorepo `arkgate start` no longer puts whole-app roots (`api/**`,
  `client/**`) on DomainModel next to the finer globs. Domain stays
  package-scoped (`packages/*/src/**`, `**/domain/**`). When dual-match
  is huge, doctor #1 is “fix overlapping layer globs” with one example,
  not only “make CI required”
  ([#269](https://github.com/pedroknigge/arkgate/pull/269)).
- Packed README / docs hub no longer pin npm `latest` to an older
  version than this tarball. `check:package-files` and the
  packed-artifact path refuse that waiting-room pin
  ([#270](https://github.com/pedroknigge/arkgate/issues/270) /
  [#272](https://github.com/pedroknigge/arkgate/pull/272)).
- Doctor #1 no longer treats intentional Domain+Tooling file+glob
  dual-lists as a glob leak, and overlapping-glob copy names the tree's
  real roots instead of a canned `api/**` sermon
  ([#275](https://github.com/pedroknigge/arkgate/pull/275)).
- `doctorResidentWarm` CI ceiling is 800ms after docs-only main already
  missed 680ms (p95 697–707ms). Same miss as #270 / the audit tip
  ([#275](https://github.com/pedroknigge/arkgate/pull/275)).
- Cold `arkgate start --apply` now refuses a plan that is too big for
  compact start **before** any “writing…” copy, names the file/byte
  numbers, and prints one next action (`arkgate-check --init`).
  `--force` does not unlock the size lock
  ([#274](https://github.com/pedroknigge/arkgate/pull/274)).

## 4.8.17 — 2026-09-17

**Patch** over **4.8.16**. Daily accumulate of the two ships that landed
after 4.8.16 published: ADR path on policy weaken / new layer edge
([#264](https://github.com/pedroknigge/arkgate/pull/264)) and the
policy-delta-ack-match confidence retarget
([#265](https://github.com/pedroknigge/arkgate/pull/265)).
**Write. Check. Ship.** **No required config migration.** No
`schemaVersion` bump. Does not close `K01` / `Z09`. This mother
`ark.config.json` still does **not** turn `arkOrder` on.

**Status: published** (npm `latest` is **4.8.17**).

### Added
- A weaken, new layer, or new allow edge must name a short ADR /
  decision-note path on `--policy-ack` (`adrPath`). A free-floating
  reason is not enough
  ([#264](https://github.com/pedroknigge/arkgate/pull/264)).

### Fixed
- Retarget `policy-delta-ack-match` onto the current
  `policyDeltaAcknowledgementMatches` body so the 90% confidence
  floor still holds after #264
  ([#265](https://github.com/pedroknigge/arkgate/pull/265)).

## 4.8.16 — 2026-09-16

**Patch** over **4.8.15**. Daily accumulate of the five ships that landed
after 4.8.15 published: invariant tests path
([#255](https://github.com/pedroknigge/arkgate/pull/255)), doctor green
cites ([#256](https://github.com/pedroknigge/arkgate/pull/256)),
coverageRoots when enforced
([#257](https://github.com/pedroknigge/arkgate/pull/257)),
`start --apply` install honesty
([#259](https://github.com/pedroknigge/arkgate/pull/259)), and prototype
shortcuts ([#260](https://github.com/pedroknigge/arkgate/pull/260)).
**Write. Check. Ship.** **No required config migration.** No
`schemaVersion` bump. Does not close `K01` / `Z09`. This mother
`ark.config.json` still does **not** turn `arkOrder` on.

**Status: prepared** (npm `latest` remains **4.8.15** until Actions `publish-npm`
runs with `tag=v4.8.16` and `dry_run=false`).

### Added
- Adopted trees with domain invariants must name a real tests path, so
  coverage cannot certify a test no runner runs
  ([#255](https://github.com/pedroknigge/arkgate/pull/255)).
- Doctor green / healthy lines now cite a file, config key, or test — an
  uncited line cannot look healthy
  ([#256](https://github.com/pedroknigge/arkgate/pull/256)).
- When a domain invariant is enforced, `coverage.coverageRoots` is
  required. Test globs alone are not enough
  ([#257](https://github.com/pedroknigge/arkgate/pull/257)).
- Soft residual when SQLite, a JSON-file store, or admin literals stand
  in for Persistence or Domain
  ([#260](https://github.com/pedroknigge/arkgate/pull/260)).

### Changed
- `start --apply` fails closed if the package install fails, and names
  the exact command to recover
  ([#259](https://github.com/pedroknigge/arkgate/pull/259)).
- Pack ceilings remeasured on the IT01 CI pack (run 34848276803).
  ≥10% headroom. No new product surface.

## 4.8.15 — 2026-09-13

**Patch** over **4.8.14**. Pre-adoption ship bar: opt-in `--local` /
`ARK_CHECK_LOCAL` cheap multi-worktree check
([#251](https://github.com/pedroknigge/arkgate/pull/251)) and dogfood
honesty
([#252](https://github.com/pedroknigge/arkgate/pull/252) / [#243](https://github.com/pedroknigge/arkgate/issues/243) /
[#246](https://github.com/pedroknigge/arkgate/issues/246) /
[#247](https://github.com/pedroknigge/arkgate/issues/247)).
**Write. Check. Ship.** **No required config migration.** No
`schemaVersion` bump. Does not close `K01` / `Z09`. This mother
`ark.config.json` still does **not** turn `arkOrder` on.

**Status: prepared** (npm `latest` remains **4.8.14** until Actions `publish-npm`
runs with `tag=v4.8.15` and `dry_run=false`).

### Added
- Opt-in local / multi-worktree cheap check: `--local` or `ARK_CHECK_LOCAL=1`
  reuses `--changed` (touched files + import closure) and stays per `--root`.
  Explicit `--local --strict-merge` is refused so CI Contener stays fail-closed.
  The env var is ignored under `--strict-merge` and under `--doctor` /
  `--coverage` / `--plan` / `--report` / `--promote`. JSON may add `local`,
  `scope: "changed"`, `analysisRoot`. Write hooks stay lexical. No new schema,
  cache, skill, or second analysis engine. Design:
  [docs/plans/local-check-worktree-dx/README.md](docs/plans/local-check-worktree-dx/README.md).

### Fixed
- Publish confidence gate: retarget drifted critical mutation islands
  (`config-loading`, `empty-analysis-refusal`, host fail-open / none-gap)
  after owners + classified-file growth, and add tests that kill those
  mutants. Threshold stays 90% with zero NoCoverage. Does not change
  runtime behavior.
- Dogfood honesty: type-only `LAYER_IMPORT_VIOLATION` prints `⚠` (not `✖`)
  when the check still exits 0 ([#243](https://github.com/pedroknigge/arkgate/issues/243));
  one-minute `start --apply` copy and the start preview footer name the
  deliberate lock flags (`--archetype`, `--preset`, `--force`,
  `ark-check --recommend`) without softening the refuse gate
  ([#246](https://github.com/pedroknigge/arkgate/issues/246)); start,
  `--recommend`, and doctor share one `computeCoverage` definition of
  projected governed coverage
  ([#247](https://github.com/pedroknigge/arkgate/issues/247)).

## 4.8.14 — 2026-09-06

**Patch** over **4.8.13**. Catch npm `latest` up to `main`: first-class
`/ark-order` (#217 / #216) and the other ships that landed after tag
`v4.8.13`. **Write. Check. Ship.** **No required config migration.** No
`schemaVersion` bump. Does not close `K01` / `Z09`. This mother
`ark.config.json` still does **not** turn `arkOrder` on.

**Status: prepared** (npm `latest` remains **4.8.13** until Actions `publish-npm`
runs with `tag=v4.8.14` and `dry_run=false`).

### Added
- Skill catalog covers 100% of product capacity (issue [#216](https://github.com/pedroknigge/arkgate/issues/216) /
  [ADR 0036](docs/adr/0036-skill-catalog-product-capacity.md) / [#217](https://github.com/pedroknigge/arkgate/pull/217)).
  First-class `/ark-order` mirrors `/ark-runtime` for ArkOrder. Leftover
  `/ark-architect` / `/ark-contract` / `/ark-fix` / `/ark-loop` / `/ark-think`
  stay as one-release redirect stubs. Remaining doors speak Contener · Guiar ·
  Ordenar and name the sibling for each job. ACS05 “no new skill names” freeze
  opened; the catalog stays closed in Domain (`ARK_SKILL_NAMES`). Leftover
  `/ark-fix` / `/ark-loop` stubs keep the Y04 mechanical-edit hygiene outcomes.
  Skills never enforce.

### Changed
- First-contact leftovers after the north-star / billing / one-breath ships
  ([#225](https://github.com/pedroknigge/arkgate/pull/225)): gallery index and
  the hexagonal demo open in ordinary English; `arkgate-check --help` leads with
  the deny; the write-gate fallback and the two newcomer deny codes
  (`LAYER_IMPORT_VIOLATION`, `ARKORDER_UNVALVED_RELEASE`) drop ξ /
  “architecture contract” from the first line.
- Doctor / start first-contact always tell the ArkOrder one-breath (what it
  is, when to use it, next step) even when the extra is off ([#224](https://github.com/pedroknigge/arkgate/pull/224)).
  Reuses `/ark-order` and `examples/arkorder-billing`. Verdicts stay silent (not a
  score; Layers unchanged).
- First-contact now names **Contener · Guiar · Ordenar** in ordinary English
  (contain the write, guide the next step, order leftover mess)
  ([#222](https://github.com/pedroknigge/arkgate/pull/222)). README, doctor
  one-light, CLI help, host projections, and first-class skills share the same
  breath. Write. Check. Ship. stays the deny.
- Billing gallery is the undeniable ArkOrder proof path
  ([#223](https://github.com/pedroknigge/arkgate/pull/223)): site/docs
  (`docs/use.md`, docs hub, enthusiast) →
  [examples/README.md](https://github.com/pedroknigge/arkgate/blob/main/examples/README.md)
  → [examples/arkorder-billing](https://github.com/pedroknigge/arkgate/tree/main/examples/arkorder-billing)
  (first freeze `release()`, later `proposeRelease` then `apply`). Still GitHub-only;
  not added to the npm tarball or `GALLERY_STARTERS`.
- Living docs (AGENTS hub, claims matrix, agent-guide skill install, product-voice
  filter) restate the catalog after `#217`: first-class `/ark-order`, leftover
  shortcuts as one-release stubs, ACS05 freeze opened, Domain still closes
  `ARK_SKILL_NAMES`. The skill *set* covers Layers + ArkRules + ArkRun + ArkOrder
  (Contener · Guiar · Ordenar). Historical 14/14 100% and last 4.8.3 C-020 stay
  Planned.
- Pre-adoption publish is the thin path: slim CI on prepare PRs (no `release`
  label or branch-name full-matrix), annotated tags (unsigned allowed),
  CHANGELOG + `publish-npm` provenance. MCP registry, site, companion republish,
  and `docs/releases/` notes stay optional.

### Fixed
- `--changed` no longer builds facts for the whole include tree (issue
  [#205](https://github.com/pedroknigge/arkgate/issues/205) /
  [#221](https://github.com/pedroknigge/arkgate/pull/221)). The check now
  resolves touched sources plus their import closure, skips the unused
  tsconfig file walk, and does not list every governed file just to filter
  the diff. File-local ArkRules sensors stay on the touched set. Full-tree
  `ark-check` is unchanged. Dual gate (write + PR) stays the merge line.
- Short `arkgate-check --help` now names `--changed --base <ref>` as the local /
  pre-push fast path (issue [#204](https://github.com/pedroknigge/arkgate/issues/204) /
  [#220](https://github.com/pedroknigge/arkgate/pull/220)).
  Encyclopedia `--help --all` is unchanged.
- `ark-check` human warnings now print `path:line` the way denies already do
  (ArkOrder / ArkRun advisory findings already carried the location; the
  printer dropped it). Findings with no file say so — they are about the
  project rules, not a line you just edited. The green `--plan` pointer names
  the first evidence path next to each design smell (issue #203).
- `start --apply` / `--install-agent-gates` now merge the Ark write-path
  contract into a project-owned `AGENTS.md` and upsert `mcpServers.ark` in
  existing `.mcp.json` (and host copies) without `--force`. Doctor no longer
  reports `gatesMissing: ["AGENTS.md", ".mcp.json"]` after the stranger happy
  path on a repo that already had those files (issue #210).

## 4.8.13 — 2026-09-06

**Patch** over **4.8.12**. Publish gate: remaining ArkOrder doctor/deny branches so
`test:confidence` / `release:npm` clears the 81% floor. Tag `v4.8.12` stands;
this is the ship. **Write. Check. Ship.** **No required config migration.** No
`schemaVersion` bump. Does not close `K01` / `Z09`. No new skill names. This
mother `ark.config.json` still does **not** turn `arkOrder` on.

**Status: prepared** (tag `v4.8.13` and the GitHub Release already exist;
npm `latest` remains **4.8.11** until Actions `publish-npm` runs with
`tag=v4.8.13` and `dry_run=false`).

### Fixed
- Confidence coverage: remaining ArkOrder doctor/deny `Next:` and HTML/doctor
  residual paths so the publish job is not blocked by a 0.03-point branch miss.

## 4.8.12 — 2026-09-05

**Patch** over **4.8.11**. First-contact honesty for the optional ArkOrder extra.
Sensors, valve, and `arkgate/order` already shipped on 4.8.11; this projects
them through doctor / start / status / the check label, in plain words.
**Write. Check. Ship.** **No required config migration.** No `schemaVersion` bump.
Does not close `K01` / `Z09`. No new skill names. This mother `ark.config.json`
still does **not** turn `arkOrder` on.

**Status: tagged, not published** (tag `v4.8.12` stands; `publish-npm` failed
the 81% branch floor at 80.97%. Do not retag. Do not ship this version to npm.
Consumers stay on **4.8.11** until **4.8.13** is published.
npm `latest` remains **4.8.11**).

### Added
- Doctor / HTML / status `arkOrder` section (`notAScore`), same envelope as
  ArkRun. Absence is a silent row. When on: one-breath + named choices + leftover count.
- Check prints `[ArkOrder]` on `ARKORDER_*` denies (and `[ArkRun]` on
  `ARKRUN_*`) so rewriting `plan` like a seat count reads as clearly as a bad import.
- `ark start` preview says extras stay off — layers only, they stop bad imports.

### Changed
- Merge-planes honesty now names enforced ArkOrder skip findings. The stamp
  already claimed this plane; `failMergeWhen` now matches.
- First-contact copy (README, use, doctor, deny `Next:`, start, gallery) uses
  the one-minute breath. No ξ / Haken / slaving on the first screen.

## 4.8.11 — 2026-09-02

**Patch** over **4.8.10**. Nested `--config` with `--root` stays inside that
tree. Library Shape splits `adapterContract` and `agentProjection` so the AI
edits one concern at a time. **Write. Check. Ship.** **No required config migration.**
No `schemaVersion` bump. Does not close `K01` / `Z09`. No new skill names.

**Status: published** (on npm `latest`; see `docs/releases/4.8.11.md`).

### Fixed
- Nested `--config` is a file path: `ark-check --root examples/app --config
  examples/app/ark.config.json` no longer treats the nested config as a
  walk-up filename and no longer scans the invoker `cwd` (`include` is relative
  to `--root`). Basename walk-up still applies when `--config` is
  `ark.config.json`.
- `doctorResidentWarm` CI budget ceiling is 680ms (~12% headroom after the
  adapterContract split). Still far below one-shot doctor.

### Changed
- Domain Shape: `adapterContract` types/schema and finding-ref helpers are
  their own modules; the public facade stays under the god-module floors.
  Callers still import `src/domain/adapterContract.ts`. CLI pure helpers follow
  the DF03 split.
- Domain Shape: `agentProjection` types/markers, body/meta formatters, and
  merge/stamp are their own modules; the public facade re-exports. Callers still
  import `src/domain/agentProjection.ts`. Generated CLI children stay in
  DomainModel so the facade does not import Tooling.
- Dev-tree pins: `browserslist` 4.28.8 (GHSA-73wf-gq98-2v4g) and `fast-uri`
  3.1.7 (GHSA-5jgf-p345-68v8 and siblings). These are lock/override pins, not a
  consumer API change.

## 4.8.10 — 2026-09-02

**Patch** over **4.8.9**. Field first-aggregate sensors. Incomplete analysis
never looks green: an enforced sensor that cannot see its scope is not a pass.
**Write. Check. Ship.** **No required config migration.** No `schemaVersion` bump.
Does not close `K01` / `Z09`. No new skill names.

**Status: published** (on npm `latest`; see `docs/releases/4.8.10.md`).

### Added
- `arkgate report` / `ark report` on the existing dual bins: draft an upstream GitHub issue for
  `pedroknigge/arkgate` (`package.json` `bugs.url`), never the consumer repo. Default prints the
  draft (arkgate version + last-check snippet). Create only with `--submit` and
  `--i-confirm-submit` (or TTY `Type submit to send`). `--yes` does not submit. Missing or
  unauthenticated `gh` prints the draft and the exact `gh issue create` command, then exits 2.
  Not `ark-check --report` (HTML). Does not close `K01` / `Z09`. No new skill names.

### Fixed
- Structural-hint budget: when eligible governed files exceed `coverage.maxFiles`
  (default `400`), emit `ARKRULE_HINT_BUDGET_EXHAUSTED` with exact hinted/governed
  counts and per-sensor reviewed N/M of scope. `--strict-config` fails if an
  enforced hint sensor is truncated. No `arkrules.hintBudget` key.
- `--update-baseline` GitHub rewrite touches only `ark-check` / `arkgate-check`
  invocation lines (`run:` / package scripts). It does not append `--baseline` to
  `concurrency.group` or job-id lines that merely name the check. Writes outside
  the three law files are announced (`Synced --baseline into: …`).
- DomainModel class sensors: method finder is paren-balanced, so a later broken
  method is visible. Remaining truncation is reported (`shape analysed until
  character N`), not silent green.
- One shared invariant-word list (`ensureInvariants` / `raise` / `record` / `.push(`).
  Assignment `=` is distinct from `===` / `!==` / `<=` / `>=`. `pendingEvents = []`
  is idiomatic; events-array `.push(` counts as publish. Object literals and
  multiline params are not public fields.
- `ARKRULE_SCOPE_EMPTY` is not freezable, even with `--force`. It is a config
  diagnostic, not code debt. No `allowEmptyScope` key.
- `ARKRULE_STRUCTURE` freeze keys include the sensor id (and symbol when present).
  A freeze for `orchestration-only` does not silence `thin-adapter` or
  `writes-via-aggregate` on the same file. v1 empty-target keys remain exact-match
  only.
- Intent-prefix checks apply only at declared intent-reference sites (`publish` /
  `subscribe` / `defineIntent` / `registerHandler`, `intent` / `onEvent` /
  `reactsTo`, publish `metadata.source`). Not every string literal. No
  `kernel.dtypePrefixes`. A kernel DType such as `Management.EvmInspection.Data`
  does not trip `LAYER_INTENT_REFERENCE_VIOLATION`.
- A5: `writes-via-aggregate` treats `@/lib/db` (and local `…/db`) as an IO import
  without opening tsconfig. Write tokens require callee `db` / `tx` / `client` /
  `prisma` / `drizzle`; `repo.update(` is not a write. Optional resolved-import
  facts: PersistenceAdapters layer is a driver.
- IO import hints match `postgres` and `drizzle-orm/postgres-js` (package
  subpaths), in lockstep for ArkRules and ArkOrder. `require()` matches the same
  packages.
- React/UI `.set()` is not `ARKORDER_GENERIC_UPDATE`. Only `plane` /
  `orderPlane` callees (or a file that constructs `createOrderPlane`) count as ξ
  mutation. `Map` / `URLSearchParams` / `useState` setters stay silent.
- `--sensors` success is not a validity verdict. Stdout names the contract-only
  skip (`Contract + coverage-evidence only: no TypeScript, no analysis. Not a
  validity verdict.`); `--json` stamps `notAVerdict` / `didNotRun` /
  `partialMode=contract-only`. It does not print `Ark check passed`.

### Changed
- `coverage.maxFiles` schema description, configuration docs, and diagnostics name
  that the same budget also bounds structural-hint preload for `orchestration-only`,
  `thin-adapter`, and `writes-via-aggregate`.
- Brownfield: law-then-product PR sequence when a rule’s folder does not exist yet
  (advisory or placeholder path, then product, then promote). STRUCTURE key compat
  for v1 empty-target rows is documented.
- A10: baseline regenerate note lists
  `ark-check --update-baseline --force --contract-session --author <steward>`.
  Doctor concentration looks at `sensor` / `arkruleId`; orchestration-only
  majority is code debt, not “Fixing the contract”. Short `--help`: `--sensors`
  does not run analysis; `--help --all` lists `--update-baseline` / `--author`.
  AO11 9-vs-7 is not a bug.
- A11: `--changed` bounds file-local structural sensors and hint load to the
  touched files. Import-edge, layer, and cycle sensors still see the full
  governed graph. Optional process-local hint cache by content hash. Does not
  claim 170s becomes seconds. No second analysis engine.

## 4.8.9 — 2026-09-01

**Patch** over **4.8.8**. Field diagnostic honesty: doctor default homedir, live
`peerIsolation` walls are not dead rules, skippable CI is `ci-not-fail-closed`
not `missing-gates`, blocked upgrade JSON carries `reasonCode` + `nextCommand`,
content identity vs raw `afterHash`, cross-layer `peerIsolation` docs, and
intent-reference checks share the import classifier. Field ArkOrder:
`appliesTo`, watchlist vs `maxXiKeys`, `restore`, default clock, `hashOf`,
`.d.ts` honesty, packaged example URL, and ingest-payload honesty.
**No required config migration.** No `ark.config.json` schema bump. Does not close `K01` / `Z09`.
No new skill names.

**Status: published** (on npm `latest`; see `docs/releases/4.8.9.md`).

### Added
- Optional `arkOrder.appliesTo` globs (same engine as layers). `managedLayers`
  still required; empty or absent `appliesTo` keeps today's all-files-in-layer
  emit; a Persistence write outside the globs stays silent.
- `OrderPlane.restore(release)` installs a previously frozen `Release` (current
  + version). Hash remains the identity. Not durable. Does not close `K01`.
- Public `arkgate/order` exports `hashOf` (alias of `hashReleasePayload`) so a
  stored `Release.hash` can be verified without calling `release()`.

### Fixed
- `--doctor` no longer throws when `CLAUDE_HOME` / `GROK_HOME` / `ANTIGRAVITY_HOME`
  are unset (`skillsDirFor` now defaults `os.homedir()`).
- `contract-dead-rule` skips a live `peerIsolation` wall (`allowed: false` on a
  same-layer or cross-layer pair). A self-allow stays dead. The fix text never
  tells an agent to delete that wall.
- `--strict-merge` / `--require-gates` still fail skippable CI (`if:` other than
  `true` / `always()`), but as `ci-not-fail-closed` (names the workflow file).
  `missing-gates` remains only for files that are actually absent.
- Blocked `ark upgrade --apply --json` includes `reasonCode: managed-consent-required`
  and a digest-bound `nextCommand` already carrying `--accept-conflicts`. Apply stays
  atomic.
- `LAYER_INTENT_REFERENCE_VIOLATION` uses the same `peerIsolation` classifier as
  imports (`fromPath` + `sharedRoots`). Shared-root files do not inherit the
  slice-wall message. Cross-slice file imports still deny.
- Default `createOrderPlane` clock is Kernel `Date.now()` (was `0` with no
  warning). Domain stays clock-free. Tests that need determinism still inject.

### Changed
- Public managed-upgrade assets expose `beforeIdentity` / `afterIdentity`.
  `afterHash` is the SHA-256 of the raw desired bytes; `state: current` is content
  identity, so stamp-only `arkVersion` drift can be current with unequal raw hashes.
- Docs: a slice wall on a cross-layer edge is a `peerIsolation` rule on that
  `from`/`to` pair (`allowed: false`). Domain files without a slice fail-closed
  unless listed in `sharedRoots`. No new engine mode, key, or skill.
- `maxXiKeys` caps one `release()` / `assertXiKeyCap` only. `xiKeys` is a
  repo-wide watchlist; eight named keys with `maxXiKeys` 7 is valid config.
  Sensor `arkorder-too-many-params` fires on `release()` `keyCount`, not on
  config list length.
- Public `dist/order` `.d.ts` no longer says declarations-only / no runtime.
- Packaged docs point the billing gallery at the GitHub tree
  (`https://github.com/pedroknigge/arkgate/tree/main/examples/arkorder-billing`).
  The folder is not in the npm tarball; `examples/` is not added to
  `package.json` `files`.
- Ingest payload-dependent escalation stays deliberate: `classifyIngest` uses
  `kind`; `ConstraintPack` forbids user predicates. "Second week failing a
  goal" is a domain/projector kind, not a pack function.

## 4.8.8 — 2026-09-01

**Patch** over **4.8.7**. ArkRun gains an opt-in terminal dashboard and bounded,
payload-free inspector monitors. ArkOrder and first-contact docs gain honesty copy.
**No required config migration.** No `ark.config.json` schema bump. Does not close
`K01` / `Z09`.

**Status: published** (see `docs/releases/4.8.8.md`).

### Added
- Dual **`ark-dashboard` / `arkgate-dashboard`** bins render the loopback ArkRun
  inspector with ANSI and polling. `ark dashboard` / `arkgate dashboard` dispatch
  to the same executable; this is a view, never a gate verdict.
- ArkRun inspector snapshots report explicit store durability facts. Default
  `InMemory*` stores remain visibly memory-only and never earn a durable green.
- Loopback-only **`GET /outbox`** and **`GET /workflows`** return sanitized queue
  summaries and full counts. Samples are capped at 32, payloads are omitted, the
  inspector still refuses production, and nothing here supplies durable storage.

### Changed
- Existing skills and docs now teach the elimination question before a modeller
  names `xiKeys`: recomputable statuses such as `paid` are derived, not frozen.
  This is guidance, not a runtime invariant or new sensor; the check remains
  silent on semantic entailment.
- Eight canonical public openings now share the same four plain-English story
  paragraphs. STAR remains the writing method, not a visible heading or labels.

## 4.8.7 — 2026-08-31

**Patch** over **4.8.6**. Phase **LD** — layer description projection. Optional
`layers[].description` is an **app-context caption** (what this folder is in the
product), not architecture jargon. Place, doctor, coverage, and the HTML report
show it when present. Caption-only edits do not change `policyHash`.
**No required config migration.** No `schemaVersion` bump. Does not close `K01` / `Z09`.
No new skill names.

**Status: published** (see `docs/releases/4.8.7.md`).

### Added
- Public name for existing `layers[].description`. Example:
  `"Purchase requests — from asked to received."`
- Place / prepare-write / MCP JSON, doctor JSON + human, coverage JSON, and the
  HTML Purpose column project the caption when present.
- `/ark-adopt` writes the caption from the product map or glossary; `/ark-place`
  prints it next to layer name + globs.

### Changed
- `policyHash` omits `layers[].description` the same way it omits `stewards`.
  Caption-only is neutral. Absence stays silent: never a residual, never a
  score, never `--strict-config` fail.

## 4.8.6 — 2026-08-31

**Patch** over **4.8.5**. Phase **LV** — ArkOrder valved loop. First `release()`
freezes ξ; later pattern change is `proposeRelease` then `apply`. σ identity is
not ξ identity. ingest returns a closed residual. Capacity is data. ArkRun
carries the decision tape. **No required config migration.** Does not close
`K01` / `Z09`. No `/ark-order` skill.

**Status: published** (see `docs/releases/4.8.6.md`).

### Added
- **`apply(ProposeResult)`** on `createOrderPlane`. Unvalved second freeze of a
  different ξ fails `ARKORDER_UNVALVED_RELEASE` at runtime (not a lexical sensor).
- **`xiHash` / `sigmaHash` / `refreshSigma`** — saldo refresh does not mint a pattern.
- **Ingest residual** `absorb | escalate_up | hold` bound to `xiHash` + event
  identity. Closed `reasonCode`: `not-in-pattern` | `stale-sigma` | `pack` |
  `capacity`. `proposed_patch` only on `escalate_up`. `IngestEscalate.target` remains.
- **Capacity pack as data** (`kind` / `sigmaKey` / `payloadKey` / `op`). No user
  predicates. Over-cap is residual, not a homemade kind.
- **ArkRun decision tape** on the information package (`{ xiHash, event, residual }`).
  Component snapshot API unchanged. `shadow` / `compare` / `replay` in-process.
- **`ReleaseStore` port** with in-memory default. Optional catalog digest keyed by
  `catalogReleaseId`. Not durable. Not K01.
- Thin gallery bridge: absorb may `send`; `escalate_up` human may `raises`.

### Changed
- Public sentence: **ArkOrder freezes the pattern through a valve. ArkRun is how
  the residual travels.** Skills `/ark-adopt` `/ark-place` `/ark-autopilot` deepen.
  Doctor / status remain `notAScore`.

## 4.8.5 — 2026-08-31

**Patch** over **4.8.4**. Phase **XP** (ArkOrder × ArkRun) plus Antigravity skill
refresh. ArkOrder is a **library plus sensors, not a service** — that sentence
now has a canonical page. The runtime half (shadow / replay / compare) is
ArkRun and in-memory. **No required config migration.** Does not close `K01` /
`Z09`.

**Status: published** (see `docs/releases/4.8.5.md`).

### Added
- **`docs/arkorder.md`:** named APIs adopters were redesigning (`createOrderPlane`,
  `IngestEscalate`, `Projector`, `maxXiKeys`, `ProposeResult`, `XiSchema`,
  `xiKeys`, four verbs). Ships in the npm tarball. [ADR 0033](docs/adr/0033-arkorder-runtime-half-is-arkrun.md):
  shadow/replay/provenance belong to ArkRun.
- **Information budget** (`createOrderPlane({ informationBudget })`, not a
  config key) — a scale may not observe a denied kind
  (`ARKORDER_INFORMATION_BUDGET`).
- **σ freshness, never ξ** — `createOrderPlane({ sigmaMaxAgeMs })` /
  `σ.freshUntil`; age falls back to `release.releasedAt` when σ has no
  timestamp. ξ keys named ttl/freshUntil/maxAge fail
  (`ARKORDER_XI_TTL`, `ARKORDER_STALE_SIGMA`).
- **`IngestEscalate.target`** including `human`.
- **ArkRun** `shadowInformationPackage` / `compareInformationPackages` /
  `replayInformationPackages` — in-memory, not a bus, not durable.
- **`--antigravity-home`:** monotonic install into `$ANTIGRAVITY_HOME/skills`
  (default `~/.gemini/config/skills`). `--agent-homes` includes it. Unlike
  Claude/Grok homes, this catalog is the machine floor for every workspace.

### Changed
- Extra activation is one shape (`mode` + `managedLayers`). Roots stay distinct:
  `arkOrder.planeRoots` vs `arkRun.kernelRoots` (`compositionRoots` alias).
  `ark-check --sensors` lists both extras in one table.
- Default `--install-agent-gates` host set includes `antigravity` when nothing
  is detected.

## 4.8.4 — 2026-08-30

**Status: published** (see `docs/releases/4.8.4.md`).

**Patch** over **4.8.3**. Invariant coverage stops hiding its own limits: the scan budget and the
test globs are config, every discarded file is counted in the diagnostic, and coverage stops
implying it knows a test runs. New `--path-drift` sees the class the gate is structurally blind to:
repo paths living in strings, comments and docstrings that a rename left behind.
**No required config migration.**

### Added
- **peerIsolation declared exceptions — `sharedRoots` and `allowedCrossSlice` on a rule.** Fail-closed denies on absence of evidence, so a repo that keeps shared code outside `features/<slice>/` (`ui/`, `hooks/`, `lib/permissions/`) got hundreds to thousands of violations, essentially none of them a real cross-slice import. `sharedRoots` declares those roots shared on purpose — a declaration is evidence, so they stop reading as unclassifiable. It is **anchored** (the root starts the path, optionally after one `src/` or `app/`) and a bare `*` / `**` is refused, so a root can never exempt a tree the author did not declare; `allowedCrossSlice: [{ from, to }]` declares one directed slice→slice edge, same shape as the layer edges in `rules[]`. Two different slices with nothing declared still deny, a file that is neither in a slice nor under a declared shared root still fails closed, and a shared root never shadows a real slice id. Both are `weakening` findings in `ark policy-delta`. The layer route stays the recommended model; this enforces the design of a repo that chose otherwise on purpose.
- The peerIsolation denial now **names which reason fired**: `cross-slice edge features/a → features/b` (a fact about your code) vs `unclassifiable path (src/widgets/x.tsx)`, `no slice folders`, `no path evidence` (facts about our evidence). Both the engine and the ESLint adapter emit it.
- **`arkgate-check --sensors` and `arkgate-check --promote` — promotability, before you pay for a run.**
  Moving a rule from `advisory` to `enforced` was discovered by trial: edit the ArkRules JSON, wait
  ~160s for a full run on a real repository, read the result, `git checkout` it back. Four attempts
  before the map was clear, and one ended in a rejection naming a sensor id the author had never
  typed — a rule called `types-only` refused with *"sensor `no-anemic-model` is Tier-2
  advisory-only"*. On the field repository almost every declared rule turned out to be promotable
  and nobody knew. Both surfaces are read-only by default and neither invents a second opinion: they
  project the declarations the gate already reads.
  **`--sensors [--json]`** lists all 22 sensors ArkGate ships across the three planes (ArkRules,
  ArkRun, ArkOrder) with plane, tier and whether each can *ever* be enforced — 19 can, 3 never —
  and it says **how**: only ArkRules is promoted per rule, ArkRun and ArkOrder are switched by the
  plane-level `arkRun.mode` / `arkOrder.mode`, so a bare "can be enforced" would answer in a
  currency this surface cannot spend. Tier-2 therefore shows up **before** the rule is written, not
  after the run. Underneath it lists every rule the contract declares, each with its local id, its
  sensor, its layer, the file it was declared in, its mode, and the reason it can or cannot be
  promoted. Three blockers, each named: `tier-2-advisory-only` (`no-anemic-model`,
  `arkrun-skip-resolve` — heuristics, advisory forever), `no-structure-teeth` (`invariant-coverage`
  as a *structure* entry emits no coverage findings; only a zero-match `appliesTo` would still
  fail), and `no-coverage-evidence`, whose wording is `canPromoteInvariant`'s own so this surface
  can never promise a promotion the gate then refuses. No TypeScript, no analysis — the contract,
  the ArkRules documents and the coverage evidence walk, which is a filesystem walk plus a text
  match and never executes a test. Exit 0 on a report, **2** when the contract or its ArkRules
  references will not load, or when the governed-file scan itself fails: reporting every invariant
  as uncovered because ArkGate could not collect the inputs would be our limitation printed as a
  fact about your tests.
  **`--promote [<ruleId>] [--json] [--apply]`** adds the price. Advisory rules are already evaluated
  on every run, so the findings each one produces are in the analysis that just happened, stamped
  with the rule that produced them: **one** run prices **every** declared rule, which is the whole
  difference from one run per attempt. Findings are keyed on `<sourceFile>#<ruleId>`, not the bare
  id — ids are unique per ArkRules *document*, not across them, and the bare id pooled two rules'
  findings and reported each one's as the other's. **A price the run could not measure is not
  printed as a price:** an incomplete analysis, or a classification floor that demotes every
  enforced ArkRules finding to a warning, is named above the numbers and drops `wouldBlock` to zero,
  because promoting under the floor buys a label and not a tooth — the gate would still pass, which
  is the exact false green this patch set exists to remove. Plan by default — there is no
  `--dry-run` in `bin/` and this does not introduce one. `--apply` needs one named rule id
  (`--promote <ruleId> --apply`, or `--promote=<ruleId>` for an id starting with `-`); it refuses a
  bare `--promote --apply` rather than rewriting the contract in bulk, refuses an id declared in two
  documents rather than silently writing the first, and refuses to make a contract change on a cost
  this run did not measure. `--promote` cannot be combined with a mode that answers first
  (`--sensors`, `--coverage`, `--plan`, `--doctor`, …), which used to print that report and exit 0
  having written nothing, nor with a narrowed or baselined scope (`--changed`, `--against`,
  `--baseline`), which would report an undercount as the price. The write binds to the rule that was
  priced (a concurrent edit that changed its sensor is refused), writes every byte before it
  truncates so a failed write cannot leave the project without a loadable contract, goes through one
  `O_NOFOLLOW` descriptor with an nlink check and a realpath containment test, and names its
  refusals: `symlink`, `hard-link`, `not-utf8`, `outside-root`, `short-write`. A document that was
  already indented keeps its indentation and its trailing newline; a minified one comes back
  pretty-printed, because the write is a JSON round-trip rather than a targeted text edit. Exits:
  `0` preview or write succeeded, `1` unknown rule id or refused write, `2` bad arguments or the
  ArkRules references would not load.
- **`arkgate-check --path-drift` — literal path drift (`LITERAL_PATH_DRIFT`, `LITERAL_PATH_UNRESOLVED`).**
  A repo path written inside a string, a comment or a docstring is invisible to every tool in the
  gate: `tsc` resolves imports, not strings, and ESLint does not either, so a rename compiles green
  and the reference lies afterwards. Field data from a real 783-rename migration (49 source
  directories gone) found the drift in **four** forms and every hand sweep covered one and let the
  others through: the tsconfig alias, a relative literal, a path written without the `src/` prefix,
  and prose — the largest class (24 references in 21 files) and the only one with no detector
  anywhere, found in `.ts`, `.tsx` and a `.css`. Two modes, because they make different claims.
  **Anchored** (default) matches against the rename set from `git diff --find-renames <base-ref>`
  taken *against the working tree*, so a staged-but-uncommitted rename counts too; a finding carries a
  replacement written in the author's own form — alias stays alias, relative is recomputed relative,
  a prefix-less path keeps its coordinate space — the rewrite is mechanical and one-directional, so
  `--write` applies it under the house plan-by-default convention, and a run exits 1 while anchored
  drift remains. **Unanchored** (`--all`) lists literals that look like a repo path and do not
  resolve; advisory, never written, never fails a run. It is opt-in on purpose: on a repository that
  *writes about* paths it produced 4085 candidates out of 9536 literals, nearly all illustrative —
  listing that by default would be ArkGate's inability to resolve a string presented as a fact about
  your code, the same defect class as the coverage budget. The count is printed either way, so
  opting out of the list is never opting out of knowing. Anchoring is conservative: only a rename
  whose source really is gone and that has exactly one destination may anchor, ambiguous sources are
  counted and reported, and a candidate is drift only when the **full** extracted token fails to
  resolve — through the bare path, the usual source extensions and `index.*`, so an extensionless
  reference is not mistaken for a dead one. Prose punctuation is trimmed off the token and generated
  files are never read. The scan reads every text format where a path is written by hand
  (`.ts .tsx .mts .cts .js .jsx .mjs .cjs .css .scss .json .md`) — deliberately wider than the
  TS/TSX gate the type-aware extractors use — and counts every file it refused, by reason. Three things must hold before a replacement is proposed: a rename explains the reference, the
  destination itself resolves (otherwise the fix only moves the drift), and the destination is
  path-shaped — a git path is raw bytes, and one carrying a quote or a newline would edit the program
  instead of repairing a reference. With no usable base ref the run prints *anchored mode did not
  run*, no tick at all, and **exit 2** — a green mark over a check that never happened is the same
  false green this patch is about, and a pipeline reads the status, not the tick. The three exits are
  `0` ran and clean, `1` drift remains, `2` could not run.
  `--write` refuses rather than risk a file and names every refusal: a symlinked leaf or parent, a
  hard link, content that is not valid UTF-8 (a whole-file rewrite would replace the byte with
  U+FFFD), a token that moved since the scan, a path outside the root. It goes through one
  `O_NOFOLLOW` descriptor so the name is never resolved twice. A replacement must still be a path:
  a rename whose destination is the literal's own directory would otherwise render as the bare `./`
  and turn `require("./c")` into `require("./")`. The walk is bounded by a total byte budget as well as a file count (a per-file cap
  times a file count is not a bound), it refuses symlinks, and `--write` re-checks containment
  against the real path immediately before writing, so a link swapped in after the scan cannot carry
  a write out of the tree.
- **`coverage.coverageRoots` (optional):** the project declares where its test runner actually
  executes. Coverage evidence is a filesystem walk plus a text match — ArkGate never executes a
  test and never reads a runner config — so a covering test in a folder no runner runs used to
  certify an invariant exactly like one that runs, and `INVARIANT_UNCOVERED: 0` could be a false
  green. With `coverageRoots` declared, a covering test found outside them raises the new advisory
  `INVARIANT_COVERAGE_OUTSIDE_ROOTS` and blocks promotion of that invariant to `enforced`. Two
  declarations compared against each other; nothing is executed. Absence stays silent: without a
  declaration there is nothing to compare.
- **`coverage` config (optional):** `coverage.testGlobs` replaces the built-in test-name heuristic
  and `coverage.maxFiles` sets the evidence file budget (default `400`). Both were already
  implemented inside the loader but unreachable from `ark.config.json`; `ark-check`, doctor
  (`rulesUnderContract`), and policy-delta now all pass them. Absence is silent.

### Changed
- **`INVARIANT_UNCOVERED` says what it verified:** the old text ("not covered by a test title or
  declared symbol") reads as *there is no test*, and its absence reads as *there is a test and it
  runs* — neither is something a text match knows. The message now states the check it performed:
  no scanned test names the invariant in a `describe`/`it` title and no declared symbol was found,
  and ArkGate never executes tests.
- **`INVARIANT_UNCOVERED` carries numbers:** a budget-exhausted verdict reports files loaded, the
  cap in force, tests retained, files discarded at the cap, and names `coverage.maxFiles` as the
  knob that raises it. Tests dropped for naming no catalogued invariant are counted in the message
  instead of vanishing.
- **No silent discards in the coverage scan:** oversize files (256KB cap), unreadable files
  (permissions, broken symlinks) and directories past the walk depth limit (8) are counted by
  reason and reported in `INVARIANT_UNCOVERED` alongside budget and no-mention drops. Symlinked
  test files are now scanned instead of being skipped by the walk without a trace — but only when
  the link resolves inside the project root. A link pointing outside is refused and counted: a file
  that is not in this repo must never prove an invariant covered.

- **A green run names `--plan` when the design bets are still open.** `--plan` is built, it is
  good, and it was invisible: a whole adopter session went by without opening it, because
  `✔ Ark check passed` reads as *finished*. Clean import edges are not a settled design, and the
  closing line was saying only the first half of what the run already knows. A passing human run
  now prints one dim line underneath it — the smell count, the ids, and the command — whenever
  deterministic design smells remain. It is report-only in the strictest sense: it can fire only on
  a run that already passed, it adds no warning and never touches the exit code, and it stays silent
  when the pass has nothing behind it (a line that always prints is a line nobody reads), on
  `--changed`, where a partial scan would print one slice's count as if it were the tree's, and on
  `--watch`, where it would reappear on every save. Its weakness test is `isDesignWeak` over the
  **blocking** violation count, the same input doctor already uses, so the line and
  `doctor.designFitness.designWeak` cannot disagree — non-blocking type-only placement debt is a
  green run and still gets the pointer. And a baselined run is not called clean: with suppressions
  in force the clause reads *"No blocking import-rule violations (N suppressed by baseline)"*,
  because the summary line directly above already says a violation was frozen. `--json` is
  unchanged.

### Fixed
- **The Tier-2 rejection names the rule you wrote.** `sensor "no-anemic-model" is Tier-2
  advisory-only and cannot be enforced` now reads `rule "types-only" uses sensor "no-anemic-model",
  which is Tier-2 advisory-only and cannot be enforced (arkgate-check --sensors lists which sensors
  can)`. Naming only the vocabulary id left the author hunting for which of their rules it meant,
  at one full run per guess.
- **An analysis that covers zero files refuses instead of passing** (new
  `ANALYSIS_COVERS_NO_FILES`). Every rule is vacuously satisfied on an empty set, so a green over
  zero governed files certifies nothing while reading exactly like a green over a governed tree —
  the one false green CI trusts. Measured: pointing `--config` at a copy of the contract outside
  the tree moved the effective root to the copy's directory, every layer pattern matched nothing,
  and `ark-check` printed 30 advisory warnings, a closing `✔ Ark check passed`, and exit 0; under
  `--strict` it exited 1 for an unrelated reason (*"Ark gates are not installed"*) that sent the
  user to `ark init` and never mentioned the empty analysis. The refusal is checked before
  `--require-gates`, so the real reason wins. It separates ArkGate's limitation from a fact about
  the repo: it fires when source exists under the analyzed root and the contract governs none of
  it, or when the analyzed root is not the root that was asked for — and stays silent on a
  genuinely greenfield repo, where `--init` is designed to land a contract before the code. The
  report modes are untouched: `--plan`, `--coverage` and `--doctor` still describe an empty scope
  (`empty-scope`) rather than refusing, because they are how the refusal gets fixed — so do not
  gate CI on a report mode. "Is there source here" is answered by a probe the contract cannot
  steer: it ignores the contract's own `exclude` (otherwise `exclude: ["**"]` buys the green back),
  skips dot-directories, never follows a symlink (an unrelated out-of-root link must not turn a
  diagnostic into a crash), skips `*.config.*` so a polyglot repo whose only TS is `vite.config.ts`
  is greenfield rather than a mismatch, and stops at 200 files — the message says *at least N* when
  it did. The whole check is evaluated lazily, so the cheap exits (a `--changed` run whose diff
  touches no product path, `--require-gates` with the gates present) still pay nothing for a walk
  they never needed.
- **The production diagnostic-id fixture is pinned in both directions.**
  `tests/fixtures/diagnostic-catalog/production-rule-ids.json` had two tests over it and both
  asserted fixture ⊆ catalog, so a production-emitted id added to the catalog and forgotten in the
  fixture could not fail anything. `ARKORDER_XI_FIELD_WRITE` (emitted since 4.8.3) sat in exactly
  that hole, and `ARKRULE_INVARIANT` with it. Two assertions added — every catalogued id must be
  listed, and every `ARKORDER_RULE_IDS` / `ARKRUN_RULE_IDS` sensor id must be listed — and both
  missing ids are now in the fixture.
- **`npm test` no longer dirties the tree.** `tests/unit/static-check/q05AiVelocity.test.ts`
  spawned `eval/ai-velocity-run.mjs` with `cwd: REPO`, which rewrote the **tracked**
  `eval/ai-velocity-report.json` on every run — its `generatedAt` is fresh each time, and that
  pure-timestamp diff has already ridden into two commits. The harness now takes `--report` (and
  `--baseline`) so the test writes into a temp dir and removes it in a `finally`, matching the
  sibling test in the same file, and it now asserts both the tracked report **and** the tracked
  baseline are byte-identical after the run. Seeding the baseline is now `--write-baseline` only:
  it used to be written on any run where the file was missing, which is the same class of surprise
  one level down. `--report` and `--baseline` must differ (aliased, the report was read back as its
  own baseline and the run printed PASS without producing one) and neither may name a directory.
  Default paths are unchanged for `npm run eval:ai-velocity`.
- **`coverage.maxFiles` is bounded.** It had no upper limit, and a schema `maximum` would
  have been silently ignored (the config validator implements no such keyword), so any
  integer became a memory budget. Clamped to 20000.
- **Files read vs files retained.** `stats.filesLoaded` counted retained files only, while
  the budget diagnostic named `coverage.maxFiles` as the knob — implying it bounds I/O. It
  bounds retention: a test is read before it can be judged for naming an invariant. The
  scan now counts `filesRead` and the diagnostic says which of the two the cap bounds.
- **Depth-limited directories are counted once.** `'.'` overlaps `tests/` and `src/` in the
  walk, so one deep subtree was reported once per overlapping root — and a directory
  refused at depth from the far root was counted even when a nearer root walked it fine.
  Only directories no walk ever entered are counted now.
- **Discards are counted per file, not per visit:** `coverage.testGlobs` widens the test walk to the
  repo root, which overlaps the other walk roots. Each discarded file was counted — and read — once
  per overlapping root, inflating every number in the diagnostic 2–3x for exactly the users who
  opted into the new config.
- **The budget is reported exhausted only when it cost a file.** Landing exactly on the cap with
  nothing dropped no longer tells the user to raise a cap that discarded nothing, and files past the
  cap are no longer read before being discarded. Paths that were never coverage candidates
  (directories, out-of-root paths) are no longer counted against the budget.
- **A git install no longer needs a build-allowlist entry — and no longer fails outright.**
  `pnpm add git+https://github.com/pedroknigge/arkgate` did not install this package: it stopped
  with `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED`, because `prepack: npm run build` is a build script
  and pnpm refuses to run one for a git-hosted package that is not in `allowBuilds`. Reproduced on
  4.8.3 verbatim. The only way through was adding `arkgate` to `allowBuilds` — an allowlist a real
  adopter reserves for native binaries with written justification, for a script that shells out to
  `npm` in a repo whose first rule forbids it. They shipped a `pnpm patch` instead, which is a fair
  reading of the situation and the wrong thing to have to do. Adding the "obvious" `prepare` hook
  makes it strictly worse (measured: same hard error). So the package now declares **no `prepack`,
  no `prepare`, and no install script at all**; the publish path builds explicitly in
  `scripts/release-npm.mjs`, with `prepublishOnly` as the backstop for a bare `npm publish` — pnpm
  does not run `prepublishOnly` when it prepares a git dependency, so the backstop costs the
  consumer nothing. `npm pack` no longer builds as a side effect; the three callers that relied on
  that now build first, and `check:package-files` turns a missing `dist/` from a warning
  into an error, because that is the failure this change makes reachable.
  What a git install then gives you is stated rather than implied, in the new
  [Installing from git](docs/package-surface.md#installing-from-git) section and in the README:
  the `arkgate` / `arkgate-check` CLIs and the `arkgate/schema*` exports work, because `bin/` and
  `schemas/` are committed — that is what the zero-build CLI is for. The library exports
  (`arkgate`, `/eslint`, `/order`, `/runtime`, `/nestjs`) and `ark-mcp` do **not**, because they
  resolve into `dist/`, which is a build output and is not committed. `ark-mcp` now says exactly
  that instead of `Run "npm run build" first`, which is not advice a consumer inside `node_modules`
  can act on. Shipping the library over the git path too would mean committing build output; that
  is a separate decision and is not made here.

## 4.8.3 — 2026-08-30

**Patch** over **4.8.2**. Persistence writes in a use-case skip the aggregate (`writes-via-aggregate`). ArkOrder **`xiKeys`** names the slow product decisions; a managed-layer Prisma/pg write of those keys is `ARKORDER_XI_FIELD_WRITE`. Dead sensors (`too-many-params`, `ingest-writes-xi`) now emit. No new skill names. Does not close `K01` / `Z09`. **No required config migration.**

**Status: published** (see `docs/releases/4.8.3.md`).

### Added
- **`writes-via-aggregate`:** tier-1 structure sensor (ADR 0032). Direct evidence = persistence driver import **and** a write token (`.insert` / `.create` / `INSERT INTO` / …). Default advisory; promotable. Absence of the rule is silent.
- Application + vertical-slice Features starter rules ship the sensor advisory. `/ark-place` `/ark-adopt` `/ark-contract` name the skip. No `Externals/` / `admission.ts` folder religion.
- **`arkOrder.xiKeys`:** optional 3–5 slow names. Empty stays silent. A use-case that persists a named key is `ARKORDER_XI_FIELD_WRITE`. Copy billing, rename the keys. Membership ids are not keys.
- ArkOrder sensors `ARKORDER_TOO_MANY_PARAMS` and `ARKORDER_INGEST_WRITES_XI` now emit (they were catalog-only).

## 4.8.2 — 2026-08-30

**Patch** over **4.8.1**. Frozen 13 skills match four-plane honesty: ArkOrder on
adopt / place / autopilot; ArkRun `kernelRoots`; kernel import `arkgate/runtime`.
No `/ark-order` / `/ark-run`. Does not close `K01` / `Z09`. **No required config migration.**

**Status: published** (see `docs/releases/4.8.2.md`).

### Changed
- **Skills four-plane honesty:** existing 13 names teach Layers, ArkRules, ArkRun, and ArkOrder. Adopt (session-0: schema `1.3+`, `planeRoots`, `maxXiKeys`) and Autopilot (grind) name ArkOrder; Place hands ArkOrder grind to Autopilot. ArkRun `kernelRoots` is preferred (`compositionRoots` alias). Kernel import is `arkgate/runtime` (companion deprecated). Skills never enforce.

## 4.8.1 — 2026-08-30

**Patch** over **4.8.0**. ArkRules invariant coverage reads tests first and retains only files that mention a declared invariant id, so large repos no longer report `INVARIANT_UNCOVERED` / `never-had-tests` while covering tests sit on disk. Does not close `K01` / `Z09`. **No required config migration.**

**Status: published** (see `docs/releases/4.8.1.md`).

### Fixed
- **INVARIANT_UNCOVERED on large trees:** `loadInvariantCoverageInputs` spent `MAX_COVERAGE_FILES` (400) on production facts before walking tests. Any repo with more than 400 governed files got `testGlobsMissing: true` and a false *never-had-tests* claim. Tests walk first; with `invariantIds`, a test is retained only if it mentions a catalog id. Doctor and policy-delta use the same ids. When the file budget is exhausted, the diagnostic says so instead of claiming the suite never existed.

## 4.8.0 — 2026-08-29

**Minor** over **4.7.6**. One npm package **`arkgate`**: extras opt-in by config + subpath.
**ArkOrder** (`arkgate/order`) on schema `1.3`. **ArkRun** kernel is `arkgate/runtime` in
the same tarball. `@arkgate/runtime` is **deprecated**. Does not close `K01` / `Z09`.
ArkRules unchanged.

**Status: published** (see `docs/releases/4.8.0.md`).

### Added
- **ArkOrder extra (`arkOrder`):** optional, silent when absent. Enforced skip: missing plane, Domain import of `arkgate/order`, generic `update` of ξ.
- **`arkgate/order`:** `createOrderPlane` with `release` / `project` / `ingest` / `proposeRelease`. Root `arkgate` export stays the gate.
- **Billing gallery:** `examples/arkorder-billing/` consumer projector (`plan` / `cycle` / `tenancy`).
- **`arkgate/runtime` and `arkgate/nestjs`:** real subpaths of package `arkgate` (ADR 0031). Root export stays the gate.

### Changed
- **`@arkgate/runtime` deprecated.** Prefer `import { createStrictArkKernel } from 'arkgate/runtime'`. Companion remains a leftover 0.x `experimental` pin.
- **Gate waist (WH01 / ADR 0026):** the parity-capable check is config + resolved-candidate-facts → one analysis-result. New doctor advisory surfaces must project existing facts and must not become a second verdict. Does not move shipped compass/coach. Does not close `K01` / `Z09`.
- **Config schema `1.3`:** additive `arkOrder`. `1.2` configs migrate. Absence is silent.

### Fixed
- **`K01` honesty:** 4.7.6 shipped workflow OCC / lease / `tx` / `resume` primitives. It does not close in-process bus commit gaps or durable outbox. `K01` stays parked.
- **Release-surface pin:** ROADMAP / CONTRIBUTING / `q06ReleaseSurfaces` name npm `latest` as **4.7.6** (the #173 merge left the 4.7.5 pin).
- **CodeQL alert 16:** `scripts/release-npm.mjs` invokes npm with `execFileSync` and an argv array (no shell). Closes `js/shell-command-injection-from-environment`.
- **Antigravity MCP path:** `--install-agent-gates --tools antigravity` (and compact start) writes official workspace `.agents/mcp_config.json`. Doctor evidence for host `antigravity` no longer treats shared `.mcp.json` as loaded by the host.

## 4.7.6 — 2026-08-26

**Patch** over **4.7.5**. Production durability *primitives* for ArkRun (`tx`, OCC, leases, `resume`). Adds those hooks to the workflow engine. **No required config migration.** Companion `@arkgate/runtime` is republished as `0.1.0-experimental.1`.
Does **not** close `K01` (in-process bus commit gaps and durable outbox remain).

**Status: published** (on npm `latest`; see `docs/releases/4.7.6.md`).

### Changed
- **ArkRun (Workflow Engine):** added `tx` argument to `EventBus` and Sagas for database transactions.
- **ArkRun (Workflow Engine):** added optimistic concurrency control (`version` increments) and worker lease (`claim()`, `ownerId`, `expiresAt`) primitives.
- **ArkRun (Workflow Engine):** added `engine.resume()` to rehydrate interrupted sagas without repeating completed steps.

## 4.7.5 — 2026-08-26

**Patch** over **4.7.4**. First-contact is **Write. Check. Ship.** README H1, ASCII
pipeline, product-voice lock, and npm/MCP description use the deny: when the agent
writes a bad import, the write doesn’t land. **No required config migration.** Does
not close Z09 / K01. Companion `@arkgate/runtime` is not republished.

**Status: published** (on npm `latest`; see `docs/releases/4.7.5.md`).

### Changed

- **README H1** is `ArkGate — Write. Check. Ship.` Deny: when the agent writes a bad
  import, the write doesn’t land. ASCII: WRITE → CHECK → SHIP, Domain ─✕─▶
  Infrastructure, Setup / In progress / Ready.
- **Product voice** locks verbs, deny, and human status lights (Setup / In progress /
  Ready / Ready · needs a refactor). `--doctor` flag stays.
- **npm and MCP description** are the deny. ADR 0001 product title is Write. Check.
  Ship. Historical 4.6.2 three-beat line stays in that release note.

## 4.7.4 — 2026-08-26

**Patch** over **4.7.3**. First experimental npm publication of `@arkgate/runtime`
(`0.1.0-experimental.0`, dist-tag `experimental`, never `latest`). `/ark-runtime` can
install the companion from the registry. **No required config migration.** Does not
close Z09 / K01.

**Status: published** (see `docs/releases/4.7.4.md`). Companion:
`npm view @arkgate/runtime dist-tags --json`.

### Added

- **`@arkgate/runtime` publish path (RN17):** root `publish-npm.yml` publishes the
  companion under `experimental` (never `latest`) when that version is unpublished.
  Companion-only: `publish-runtime.yml`. First registry copy still needs the npm org
  `@arkgate` plus GitHub `NPM_TOKEN` (OIDC is registered only for unscoped `arkgate`).
  Verify with `npm view @arkgate/runtime dist-tags --json`. In-memory stores are still
  not production durability.

## 4.7.3 — 2026-08-25

**Patch** over **4.7.2**. Remaining first-contact copy: README H1, below-fold headings,
product-voice lexicon, live site pages, and doctor HTML strings. Same deny.
**No required config migration.** Does not close Z09 / K01.

**Status: published** (on npm `latest`; see `docs/releases/4.7.3.md`).

### Changed

- **README H1** is the deny, not “Architecture Co-pilot”. Below the fold: two kinds of
  rules (not “two planes”); required CI is the hard line (not “merge gate”).
- **Product voice** North star and lexicon prefer rules file / the write is rejected /
  doctor. Allowlist wins.
- **npm keywords** drop `co-pilot` / `write-gate`.
- **Doctor HTML** strings drop co-pilot. ADR 0001 product title unchanged. Historical
  4.6.2 three-beat line stays in that release note.

## 4.7.2 — 2026-08-25

**Patch** over **4.7.1**. Public copy uses ordinary software words: if the AI writes an
illegal import, the write is rejected; the same check fails the pull request. Not an API Gateway.
Not a folder linter. If the check is not required on the PR, the rules file is
just documentation. **No required config migration.** Does not close Z09 / K01.

**Status: published** (on npm `latest`; see `docs/releases/4.7.2.md`).

### Changed

- **First-contact wording (common language):** README, use/develop/docs hub/enthusiast,
  agent-guide, ai-gates, package-surface openings, compact agent router, skill picker
  `description` frontmatter, first-run CLI help, compact doctor strings, Action and MCP
  descriptions, npm `description`, and the live product site lead with the deny. How:
  one rules file, one check, one next step. Authority:
  [product voice](docs/product-voice.md). ADR 0001 product title unchanged. Historical
  4.6.2 three-beat line stays in that release note.

## 4.7.1 — 2026-08-25

**Patch** over **4.7.0**. One project skill catalog, visible package version in the
skill picker, no home duplicates, ArkRun routed through existing skill names.
**No required config migration.** Does not close Z09 / K01.

**Status: published** (on npm `latest`; see `docs/releases/4.7.1.md`).

### Added

- **Visible skill version (picker):** install stamps `description` with
  `arkgate@<version>. ` so Codex/Claude/Cursor/Grok show the package pin without
  opening the file. `arkVersion:` in YAML stays for doctor. Same-body stamp drift
  refreshes without `--force` (`stamp-refresh`).
- **`--prune-home-duplicates`:** removes frozen `/ark-*` copies from
  `$CODEX_HOME/skills`, `~/.claude/skills`, and `~/.grok/skills` when the project
  already has `.agents/skills`. Never deletes non-Ark skills.

### Changed

- **One project catalog:** `.agents/skills/<name>/SKILL.md` is the byte source.
  Claude / Grok / OpenCode get relative adapter links. Cursor/Codex/Antigravity
  already read `.agents/skills` — no second copy. `.cursor/commands/ark-*.md` is
  no longer written (Cursor listed commands + skills as two copies).
- **`--codex-home` / `--agent-homes`:** skip home skill write (and home MCP bind)
  when the project catalog or `.codex/config.toml` already exists. Codex lists
  user+repo; a home copy is why `/ark-*` appeared twice and stayed old.
- **Doctor:** when home `ark-*` and project `.agents/skills` both exist, next
  action is prune, not `--codex-home --force`.
- **`/ark-contract`:** routes ArkRun extra edits (first extra `/ark-adopt`,
  companion `/ark-runtime`, new files `/ark-place`). No new skill names.

## 4.7.0 — 2026-08-25

**Minor** over **4.6.7**. Ships **ArkRun**: an opt-in extra on schema `1.2` for kernel
usage and complete declarations, plus companion `@arkgate/runtime` DX. Absence is
silent (Layers / ArkRules verdicts unchanged). In-memory stores remain
reference-only. **No required config migration.** Does not close Z09 / K01.

**Status: published** (on npm `latest`; see `docs/releases/4.7.0.md`).

### Added

- **`arkRun` extra on `ark.config.json` schema `1.2` (RN02):** optional inline
  `{ mode, compositionRoots, managedLayers, requireDeclarations }`. `1.1` and
  earlier configs migrate in memory; absence is silent (Layers / ArkRules
  verdicts unchanged). Unknown keys, unknown `managedLayers` names, and empty
  `compositionRoots` in `enforced` mode fail closed (`ARKRUN_MISSING_ROOT`).
  Advisory → enforced is a strengthening policy delta; demotion or deletion is
  weakening and needs the existing hash-bound ack. ESLint envelope is RN06
  (landed below); CI extra teeth landed in RN07. Does not close Z09 / K01.

- **ArkRun resolver facts on resolved-candidate-facts schema `1.2` (RN03):**
  additive optional `arkRunKernelCalls`, `arkRunManagedNews`, and
  `arkRunCompositionRootHits`. `1.0`/`1.1` payloads stay loadable (empty
  arrays). Syntax evidence only — sensors consume these in RN04. Absence of
  `arkRun` still leaves Layers / ArkRules verdicts unchanged. Does not close
  Z09 / K01.

- **ArkRun tier-1 sensors (RN04):** when `arkRun` is present, closed sensors
  emit `ARKRUN_MISSING_ROOT`, `ARKRUN_KERNEL_IN_DOMAIN`, `ARKRUN_DIRECT_NEW`,
  `ARKRUN_UNDECLARED_EMIT`, `ARKRUN_UNDECLARED_HANDLE`, `ARKRUN_UNDECLARED_DEPEND`,
  and `ARKRUN_TRANSPORT_BYPASS`. Advisory findings never flip `valid`; enforced
  blocks. Absence of the extra is still silent on Layers / ArkRules verdicts.
  Optional `arkRunDeclarations` facts stay additive on schema `1.2`. Dual-depth
  catalog nextAction is RN05 (landed below). Does not close Z09 / K01.

- **ArkRun diagnostic catalog dual-depth (RN05):** closed `ARKRUN_*` catalog
  entries have dual-depth remediation: casual `enthusiastHint` plus engineer
  `nextAction` (target interpolates the call-site literal or specifier). Adding
  an existing declaration-list string is `mechanical-safe` (`arkrun-declaration-list`)
  only when that literal is already present; other ArkRun findings stay
  `judgment`. Sensors, adapter fallback, and CLI remediation share
  `deterministicNextAction`. Does not close Z09 / K01.

- **ArkRun ESLint envelope (RN06):** `arkgate/eslint` recommended config adds
  `ark/no-arkrun-kernel-in-domain`, `ark/no-arkrun-direct-new`, and
  `ark/no-arkrun-transport-bypass`. Same `ARKRUN_*` sensors as ark-check for
  the import / `new` envelope; silent when `arkRun` is absent. Missing-root and
  undeclared-* stay CLI/MCP/preflight. Does not close Z09 / K01.

- **ArkRun extra-teeth parity (RN07):** CLI `--strict-merge`, MCP `ark_check` /
  snippet write, PreToolUse hook, atomic preflight, and CI share one ArkRun
  verdict. Enforced extra teeth arm only when the layer plane is classified
  (same ≥50% governed / ≥1 populated-layer floor as ArkRules); advisory and
  absence stay silent on `valid`. Doctor/status `arkRun` section landed in
  RN08 below. Does not close Z09 / K01.

- **ArkRun doctor / status / report (RN08):** `ark-check --doctor`, HTML
  `--report`, and `ark status` / MCP `ark_status` expose an `arkRun` section
  that is always `notAScore`. Residual is a finding-id count, never a score or
  LLM verdict. `mergePlanes.arkRun` states whether the extra can fail merge;
  advisory and absence never arm extra teeth. Report parity requires
  `data-advisory="arkRun"`. Does not close Z09 / K01.

- **ArkRun companion branding (RN09):** `@arkgate/runtime` README and public
  docs brand the kernel **ArkRun**. `createStrictArkKernel` stays the factory
  (per-instance; no process-wide singleton). Kernel implementation stays out of
  the `arkgate` tarball. Branding is not a production-durability claim. Does not
  close Z09 / K01.

- **ArkRun interaction declarations (RN10):** `@arkgate/runtime` `register()`
  accepts `uses` / `reactsTo` / `raises` / `sends` plus optional tooling-only
  `extendedInfo`. `getDependencyInformationPackage()` returns a JSON-serializable
  snapshot of ids, lifetime, and declarations — never factories, live instances,
  or input DTOs. Companion registrations may omit declarations for local
  experiments; enforced `arkRun` on the gate still requires them. Does not close
  Z09 / K01.

- **ArkRun transport ports (RN11):** `@arkgate/runtime` `send()` is one call site
  for `local` / `localBlocking` / `broker`. `ephemeral` defaults true (await local
  recording or adapter accept — not a durability claim). Missing broker adapter
  falls back to in-process local delivery, not cloud portability. No cloud SDKs
  ship in the package. Does not close Z09 / K01.

- **ArkRun dev inspector (RN12):** `@arkgate/runtime` `startInspector()` /
  `startArkRunInspector()` is opt-in. Default bind is `127.0.0.1`; `NODE_ENV=production`
  vetoes start; public hosts (`0.0.0.0`, `::`) are rejected. HTTP is lazy-loaded.
  `GET /snapshot` and `GET /events` (SSE) serve the information package plus
  transport facts (no factories, no shipped cloud SDKs). Does not close Z09 / K01.

- **ArkRun graph slices (RN13):** `@arkgate/runtime` `requestGraph()` slices the
  information package into `process` (raises / reactsTo / sends) or `technical`
  (`uses`) graphs. Optional `nodeIds`, `degreesOfSeparation`, and include/exclude
  query keep a neighborhood. `formatArkRunGraphMermaid()` / `graph.mermaid` is a
  helper string, never a score. Inspector `GET /graph` serves the same slice.
  Does not close Z09 / K01.

- **ArkRun skip corpus (RN14):** `tests/fixtures/arkrun-skip-corpus/` is the
  executable proof: Application `new`, same-layer peer import, and homemade
  `EventEmitter` stay green when `arkRun` is absent (Layers / ArkRules match
  schema `1.1`) and fail write path, CLI, MCP, and `--strict-merge` when the
  extra is enforced. Does not close Z09 / K01.

- **ArkRun skill-body deepen (RN15):** `/ark-runtime`, `/ark-place`, and
  `/ark-adopt` teach the extra vs companion (advisory adopt, kernel-only
  scaffold, composition-root wiring). Frozen **13** names — no `/ark-run`.
  Skills never enforce; doctor `arkRun` stays `notAScore`. Agent Skills layout
  stays 1:1 with `templates/skills`. Does not close Z09 / K01.

## 4.6.7 — 2026-08-24

**Patch** over **4.6.6**. Production-hardening: CODEOWNERS, eval/pack honesty, CLI extracts,
spawn timeouts, and HTML list cap. **No required config migration.** Does not close Z09.

**Status: published** (on npm `latest`; see `docs/releases/4.6.7.md`).

### Changed

- **CODEOWNERS:** `/src/`, `/bin/`, and `/schemas/` owned by `@pedroknigge`. GitHub still
  needs `require_code_owner_reviews` (or an approving-review count) for that file to
  enforce; the in-tree list is the product control.

- **Eval comparative fixture:** `saas-dashboard/without-ark` is a real Presentation→Domain
  **value** import. Type-only was non-blocking and made the nightly oracle go false-green.

- **npm pack JSON:** `scripts/npm-pack-report.mjs` strips ANSI and parses JSON lines that
  actually have `filename`. Empty `[]` / `{}` stay empty; missing filename still throws.

- **CLI extracts:** hook payload, package-manager helpers, and check args/config/watch live
  in `bin/lib/`. Module-budget maxima were not raised.

- **git/gh timeouts:** `SPAWN_TIMEOUT_MS = 8000` on git/gh `spawnSync`. Timeout is
  fail-closed (`status !== 0`).

- **HTML violation cap:** beginner and full showcase lists share a cap of 12 plus
  `+N more (T total)`. KPI tiles still use the full array.

## 4.6.6 — 2026-08-22

**Patch** over **4.6.5**. Phase AL corrective honesty plus a slimmer public docs surface.
**No required config migration.** Does not close Z09. AL05 stays parked.

**Status: published** (see `docs/releases/4.6.6.md`).

### Changed

- **D0 adopted (AL01):** a tree is adopted only when a required GitHub status runs
  `arkgate-check --strict-merge`, or `.ark/adoption-stance.json` records explicit
  `stance: "advisory-only"`. Doctor / start / status no longer sound like success from
  `AGENTS.md` or a workflow file alone. `operatingMode: enforce` stays contract-fit
  (`ok` / `goal.met` / `--strict-merge` unchanged). Does not close Z09.

- **`--strict-merge` / `--strict` created-path design delta (AL02):** the advertised merge
  command now evaluates `domain-logic-in-ui` for **created** files versus the Git merge
  base (`--base-ref`, then `ARK_POLICY_BASE_REF`, then `origin/$GITHUB_BASE_REF`, then
  local discovery). Historical residual and a stronger rule in an **existing** UI file
  stay green. Missing base skips the check (does not exit 2), matching Action first-push
  / EH04. `--fail-on-new-smells --base-ref` remains the full new+worsened-on-touched-paths
  ratchet (Z10 unchanged). The GitHub Action needs no extra flags: `--strict` inherits
  `ARK_POLICY_BASE_REF`.

- **Stewards or Adapt (AL03):** empty `stewards[]` cannot print Healthy ENFORCE (doctor
  unfinished residual `empty-stewards`; `operatingMode` stays `enforce`). T4 weakening
  and T5 `--update-baseline` require `--contract-session` even with an empty list;
  `--policy-ack` remains the hash tooth. `--force` does not skip the session. Does not
  flip all `--strict-merge` to team preflight when the list is empty.

- **First-run noun cut (AL04):** `ark start --help`, `ark start` preview, and the first
  doctor screen each stay at **≤12** product nouns. Default `arkgate-check --doctor` is
  compact; `--doctor --all` prints Details. Compass and deep-module coach stay in JSON and
  drop from human output. No new skill names, scores, or LLM verdicts.

- **Docs surface:** npm `CHANGELOG.md` keeps Unreleased + 4.6.x (pre-4.6 in
  `docs/archive/CHANGELOG-pre-4.6.md`). Live `ROADMAP.md` is the current queue; full
  history is archived. README / use lead with adopted = required merge status.

## 4.6.5 — 2026-08-19

**Patch** over **4.6.4**. Adoption, placement, doctor, upgrade, and write-path honesty for
existing Next.js trees and multi-host teams. **No required config migration.**

**Status: published** (see `docs/releases/4.6.5.md`).

### Changed

- **Adopt starter:** existing trees get SharedKernel (types/constants), CompositionRoot (wiring),
  and `src/**/domain/**`. Flattened `src/lib/**` is not dumped into Application. Adopt writes
  `.ark/golden-pattern.json` (load-bearing for place).
- **Place:** `filePath` is required (fail-closed). Never invents `components/*.tsx` or defaults
  to Presentation.
- **LAYER_IMPORT nextAction:** branches by import kind — constants/types → Domain/SharedKernel;
  kernel/events from Persistence → do not emit; port only for a real use-case.
- **Reserved empty globs:** `reserved` / `allowEmpty` so `--strict-config` does not fail on
  future houses. Typo warning only if the glob is not reserved.
- **Parse / lexical:** `ANALYSIS_PARSE_INCOMPLETE` includes the TypeScript line + message.
  Contract `exclude` paths skip the write hook. Incremental mid-edit parse does not deny.
  `LEXICAL_EVIDENCE_INCOMPLETE` hook deny does not tell the agent to call `ark_prepare_change`.
- **WritePath / CI honesty:** `.ark/ci-merge-boundary.json` — hook configured-not-fired,
  per-host writePath (Claude hard vs Cursor soft), CI present-but-not-required, GitHub Free
  cannot require. Hook green is not tree green.
- **Upgrade:** preview default is hosts keep (union `--tools` with existing). Apply installs
  the bumped package unless `--no-install`. Projection writes AGENTS.md and CLAUDE.md.
  Prefer project `.agents/skills`; home must not duplicate the catalog.
- **Doctor JSON:** stable envelope `{ schemaVersion, envelope: "doctor", ok, doctor }`.
  ENFORCE + empty plan A → Shape, not reinstall gates. Distinguishes installed vs stale skills.
- **Graph scan:** threshold scales with included file count (floor 2500, cap 8000) so a
  ~3300-file Next.js tree is not deferred.
- **INVARIANT_UNCOVERED:** `never-had-tests` (adopt residual) vs `tests-disappeared` (regression).
- **CLI-first:** identity handshake is optional when the CLI already resolved the root.

## 4.6.4 — 2026-08-18

**Patch** over **4.6.3**. `ark upgrade` now tells Codex users how to activate the local
`apply_patch` boundary after upgrading: refresh the project hook, restart Codex/local Desktop,
trust the exact hook definition, and verify `doctor.writePath` after a governed patch.
**No required config migration.**

**Status: published** (see `docs/releases/4.6.4.md`).

### Changed

- **Upgrade JSON:** `whatsNew.items` includes stable id `codex-hard-write` with the exact
  `--install-agent-gates --tools codex --force` command and evidence to inspect.
- **Upgrade human output:** **Suggested improvements** prints the same refresh/restart/trust/check
  path on preview and apply, including nothing-to-apply previews.
- **Upgrade skill:** flat and Agent Skills guidance tells Codex to exercise a governed
  `apply_patch` and keeps hosted/specialized/shell/direct/incomplete/human paths CI-backed.
- **Stale MCP fail-closed:** when process version no longer matches the project install,
  `ark_identity` reports non-authoritative evidence and project tools return
  `PROCESS_PACKAGE_STALE` until restart/retarget.
- **Global CLI handoff:** a modern stale global `ark upgrade` delegates the original invocation
  to the project-local `node_modules/arkgate/bin/ark.mjs` instead of managing from the wrong PATH
  version. Pre-4.6.4 globals still require one `npx arkgate upgrade` entry.

## 4.6.3 — 2026-08-18

**Patch** over **4.6.2**. Codex CLI and local ChatGPT Desktop/App Server now get a
runtime-proven pre-write block for complete `apply_patch` calls. ArkGate accepts the current
`tool_input.command` payload, while incomplete, hosted, specialized, shell/direct, and human
write paths remain CI-backed. **No required config migration.**

**Status: published** (npm `latest` from signed tag `v4.6.3`; OIDC run `32167523804`;
see `docs/releases/4.6.3.md`).

### Changed

- **Codex hook payload:** current `PreToolUse` `apply_patch` bodies are read from
  `tool_input.command`; historical patch/input/content fields stay compatible.
- **Operation-scoped hard write:** a complete trusted and runtime-observed local patch can report
  `hard:true` and exit `2` before disk mutation. Hook files alone stay unverified.
- **Honesty surfaces:** host matrix, doctor/status, `--require-write-hook codex`, onboarding,
  upgrade self-service, skills, and public docs now share the same boundary.
- **All-path backstop:** required `arkgate-check --strict-merge` CI remains mandatory. MCP stays
  advisory and repair reinjection is not claimed.

## 4.6.2 — 2026-08-16

**Patch** over **4.6.1**. First-contact copy: a newcomer (human or coding agent) sees what
to do in a few lines — `arkgate` / `arkgate-check --help`, start wrap-up, doctor light +
#1, write-gate deny, SessionStart, MCP tool order, and the five doors. Same 13 skill names.
**No required config migration.**

**Status: published** (on npm `latest`; see `docs/releases/4.6.2.md`).

### Changed

- **First-run help:** `arkgate --help` and `arkgate-check --help` are short; encyclopedia
  text is `--help --all`. `arkgate upgrade --help` is preview vs apply.
- **Start wrap-up:** doctor → `/ark-adopt` session 0 (not `/ark-autopilot` as step 1).
- **Doctor:** operating-mode light + primary next action #1 print first.
- **Write-gate deny:** `blocked {file} — {reason}` then `Next:` (move the import / `/ark-place`).
  Rule id on a following line. No “call ark_manifest”.
- **Agents:** SessionStart points at `/ark-adopt` or `arkgate-check --doctor`. `ark_identity`
  is first. `ark_check` is a scan (pass/fail/incomplete), not a yes/no architecture score.
  `server.json` first sentence is the layers definition.
- **Skills:** five doors open with when + steps. Shortcuts are not the first-run menu.
- **Status:** `nextAction` is `map-leftover-design` when leftover design work remains
  (never `stay-enforced`).
- **npm `description`:** `One architecture config. One check. One coach.` (not “co-pilot”).
- **`docs/use.md`:** Cursor hard-blocks Write/StrReplace when hooks are trusted;
  Codex/OpenCode stay advisory.

## 4.6.1 — 2026-08-14

**Patch** over **4.6.0**. Five-door autonomy (skills write or map in-turn; CLI is sensor +
gate) plus team parliament (law vs feature: stewards, mixed-PR deny, ratchet vs the merge
base, cheap `--changed` check). Same 13 skill names. Steward identity is a GitHub handle or
email, not git `user.name`. **No required config migration.**

**Status: published** (on npm `latest`; see `docs/releases/4.6.1.md`).

### Added

- **Five-door autonomy (SK01–SK05):** `/ark-adopt`, `/ark-place`, `/ark-autopilot`,
  `/ark-explore`, `/ark-upgrade` write or map in the same turn. The other eight names stay
  installed as shortcuts. Invoking a door is the approval; the CLI does not apply the change.
- **Team parliament (TW01–TW08):** mixed law+product deny; optional `stewards` (GitHub handle
  or email); `--contract-session` / `--contract-diff` / `--changed --base` / `--against` /
  `--persona` / `--author`; `ark status --vs`; doctor `stewardNudge` (ask or show list drift).
  `stewards` is excluded from the policy hash.

### Changed

- Doctor, compact router, and public lanes prefer the five doors. Historical changelogs stay
  as shipped.
- Published 4.6.1 tarball `README.md` still banners 4.6.0 (packed at `1eadc96` before the
  pointer flip). Tree README on `main` is current. No 4.6.2 for that banner.

## 4.6.0 — 2026-08-12

**Minor** over **4.5.7**. Understandable Ark: doctor, HTML, skills, and public docs use common
software words (import rules, leftover design work, pre-write block) while **ArkGate** and
**ArkRules** stay as product names. Shared Claude/Grok agent homes get the same monotonic
“always latest” floor Codex already had. **No required config migration.** JSON field names
and `ruleId`s stay stable. No new skill names, sensors, or scores.

**Status: published** (on npm `latest`; see `docs/releases/4.6.0.md`).

### Added

- **Shared Claude/Grok home skills:** `--claude-home`, `--grok-home`, and `--agent-homes`
  write monotonic home catalogs (Codex-parity lock + floor). Doctor reports stale
  `~/.claude/skills` / `~/.grok/skills` when those catalogs exist. Temp/upgrade `--root`
  never mutates default user homes.

### Changed

- **Human language:** doctor, HTML report, compact router, skills, and public lanes prefer
  common terms. Leftover design work replaces “design-weak” in human copy; JSON `designWeak`
  is unchanged.

## 4.5.7 and earlier

Pre-4.6 history lives in the maintainer archive, not the npm changelog:
[docs/archive/CHANGELOG-pre-4.6.md](docs/archive/CHANGELOG-pre-4.6.md).
