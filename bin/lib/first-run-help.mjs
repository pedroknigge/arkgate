/**
 * First-run CLI help (setup + check). Encyclopedia text stays behind --help --all.
 */

import { NORTH_STAR_ONE_LINE } from './product-copy.mjs';
import { KNOWN_TOOLS } from './skill-install.mjs';
import { TREE_CACHE_SECURITY_NOTE } from './tree-cache.mjs';

export function setupUsage() {
  return `arkgate (alias ark) — Write. Check. Ship.
When the agent writes a bad import, the write doesn’t land. Same check fails the PR.
${NORTH_STAR_ONE_LINE}

  arkgate start              preview (no writes)
  arkgate start --apply      write host + CI setup
                             (refuses weak coverage/shape; lock with --archetype/--preset/--force)
                             (refuses a plan too big for compact start; next: arkgate-check --init)
  arkgate-check --doctor     status — one next step
                             (if missing: npx --package=arkgate arkgate-check --doctor)

Stuck? Run status (--doctor). Do #1.
`;
}

export function upgradeUsage() {
  return `arkgate upgrade (alias ark upgrade) — preview vs apply.

  arkgate upgrade            preview managed updates (no writes)
  arkgate upgrade --apply    update the package, then the managed files
                             (with --no-install: only the previewed bytes; needs --plan-digest)

Files that you changed stay, and so does your own hook launcher. --accept-path <file> replaces one with the current template;
--refresh-skills does it for every changed skill. --accept-conflicts covers only files listed as conflicted or missing.
A gitignored missing file (absent-local) is recreated without that flag.
Exit: 0 applied and green, or nothing to do; 3 applied but red; 1 error;
2 a deleted file waits for consent, the others are written;
4 package updated, but a file with your edits has a new template: run the printed Next command;
5 the files are up to date, but a hook command of the project fails.
--verbose lists each current file and each older suggestion.
Scripts comparing against 1 must switch to non-zero.
Then: arkgate-check --doctor

Every flag: arkgate --help --all
`;
}

export function setupUsageAll() {
  return `arkgate (alias ark) — Write. Check. Ship.
When the agent writes a bad import, the write doesn’t land. Same check fails the PR.
${NORTH_STAR_ONE_LINE}

Usage:
  arkgate start   [--root <project>] [--tools <host>] [--require-write-hook <host>] [--with-mcp] [--install] [--apply] [--json]
  arkgate init    [--root <project>] [--preset hexagonal|layered|feature-sliced|monorepo|ui-surface|vertical-slice|ddd-bounded-contexts|clean-architecture|onion-architecture]
              [--archetype <playbook-id>] [--tools <list>] [--require-write-hook <host>] [--with-mcp] [--yes] [--force] [--no-strict]
  arkgate upgrade [--root <project>] [--tools <list>] [--apply] [--plan-digest <sha256>] [--accept-conflicts] [--accept-path <file[,file]>] [--refresh-skills] [--json] [--verbose] [--no-install] [--no-strict]
  arkgate preflight --changes <change-set.json> [--change-map <map.json>] [--root <project>] [--config ark.config.json] [--manifest <manifest.json>] [--tsconfig <tsconfig.json>] [--json]
  arkgate status  [--root <project>] [--config ark.config.json] [--json] [--vs <git-ref>]
              [--expected-root <abs>] [--expected-project-id sha256:…] [--tools <host>]
  arkgate skills doctor [--fix] [--global|--project] [--root PATH] [--json]
  arkgate agents-md [--root <project>] [--config ark.config.json] [--write] [--check] [--stdout] [--json]
                [--tools <host>]

Commands:
  start     New here? Analyze and preview the complete setup. Read-only unless --apply.
  init      Configure Ark project enforcement with explicit prompts.
  upgrade   Preview identity-proven Ark-managed asset updates. With package install,
            --apply bumps toward registry latest when behind (not only when CLI ≠ pin),
            writes the managed files, and verifies them. --apply --no-install writes
            the exact bytes of a preview (--plan-digest). --refresh-skills opts in to rewrite
            customized managed skills to package templates (never silent default).
            (alias: ark update)
  preflight Validate one atomic create/update/delete set without writing project files.
  status    Unified session/project manifest (identity, activation, last check, rules).
            Never prompts. Prefer --json for agents; CI=1 forces JSON.
  agents-md Version-matched agent contract projection (ACS04). Stamps package version +
            contract summary into a managed AGENTS.md block. Non-authoritative — not a
            gate input. Preview by default; --write merges without clobbering outside
            regions; --check fails on version drift; --stdout prints the block only.
            (aliases: agents-md, agent-projection)

Options:
  --yes        Non-interactive defaults: create config if needed, install gate templates, run strict check.
               (Also the implicit default when stdin/stdout are not a TTY — agents never hang on prompts.)
  --force      Allow generated files to overwrite existing files.
               Unlocks weak coverage/shape on start --apply. Does not unlock a plan too big for compact start.
  --no-strict  Skip the final strict ark-check run.
  --install    Pin and install arkgate as a project devDependency (default for start).
  --no-install Skip adding/installing arkgate as a project devDependency (start/upgrade).
  --apply       Apply a start plan; for upgrade, update the package and the managed files.
  --accept-conflicts
                Allow upgrade to recreate a deleted managed asset that is not gitignored, or replace a recorded conflict.
                A missing gitignored file (absent-local, for example per-machine .claude/settings.json) is recreated without this flag.
  --accept-path <file[,file]>
                Let upgrade replace the named generated files, also when you changed them (their edits are lost).
                In a host hook file it renews only the Ark hooks. An AGENTS.md of the project itself is refused.
  --plan-digest Digest emitted by an upgrade preview; required to apply managed bytes.
                upgrade --apply exits 0 when applied and the architecture check is green, 3 when applied but red,
                2 when a file waits for consent, 4 when only the package is updated, and 1 on error. Scripts comparing against 1 must switch to non-zero.
  --json        Emit the start/upgrade/status/agents-md preview as deterministic machine-readable JSON.
  --write       For agents-md: merge the version-matched projection into AGENTS.md and point CLAUDE.md at it.
  --check       For agents-md: exit 1 when projection stamp drifts from package version.
  --stdout      For agents-md: print the projection block only (no file write).
  --expected-root / --expected-project-id
                Optional project expectation for status (MCP-compatible binding check).
  --preset     Start from a named architecture preset instead of detection.
  --archetype  Application shape from templates/architecture-playbook.json (maps to the matching preset).
               Valid ids: crud-product, api-backend, frontend-surface, library-sdk, cli-utility,
               worker-pipeline, event-coordinator, integration-bridge, multi-app-workspace, prototype-spike,
               vertical-slice-product, ddd-bounded-contexts.
  --tools      One active agent host for start (${KNOWN_TOOLS.join(',')}).
               Omit to use the active host; a list or an unknown host is rejected (exit 2).
  --remove-host <host>
               Preview or apply removal of that compact host integration; re-add it with --tools <host>.
  --require-write-hook <host>
               Require and verify a hard local write hook for Claude, Grok, Antigravity, Cursor, or Codex.
               Codex covers complete local apply_patch only; OpenCode and fx have no write hook: the CLI check and CI.
  --with-mcp   Also register the optional Ark MCP server for the selected host (start/init). Off by default:
               it is advisory, and it stays resident in every agent session. The write hook and CI need none.

Interactive mode (TTY, no --yes): asks what application shape you are building and maps it to a preset.
Non-interactive (no TTY): uses the same defaults as --yes — never calls readline on a null interface.
`;
}

/** `--sensors` is contract + coverage-evidence only — never a full-check pass. */
const SENSORS_PARTIAL_MODE_LINE =
  'Contract + coverage-evidence only: no TypeScript, no analysis. Not a validity verdict.';

const SENSORS_DID_NOT_RUN = Object.freeze(['TypeScript', 'analysis']);

/**
 * Stamp a successful `--sensors --json` payload so agents cannot read exit 0 as
 * a full-check pass. Failure payloads (`sensors.ok === false`) stay untouched.
 */
function stampSensorsPartialModePayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  const sensors = payload.sensors;
  if (!sensors || typeof sensors !== 'object' || Array.isArray(sensors)) return payload;
  if (sensors.ok === false) return payload;
  return {
    ...payload,
    sensors: {
      ...sensors,
      notAVerdict: true,
      didNotRun: [...SENSORS_DID_NOT_RUN],
      partialMode: 'contract-only',
    },
  };
}

/**
 * After `runSensors`, name what this mode skipped. Human success prints the
 * line on stdout; JSON success restamps the captured object. Failures reprint
 * as-is so exit 2 does not look like a map.
 */
export async function withSensorsPartialModeHonesty(args, run) {
  if (args?.json) {
    const chunks = [];
    const original = console.log;
    console.log = (...parts) => {
      chunks.push(parts.map(String).join(' '));
    };
    try {
      await run();
    } finally {
      console.log = original;
    }
    const text = chunks.join('\n');
    if ((process.exitCode ?? 0) !== 0) {
      if (text) original(text);
      return;
    }
    try {
      original(JSON.stringify(stampSensorsPartialModePayload(JSON.parse(text)), null, 2));
    } catch {
      original(text);
    }
    return;
  }
  await run();
  if ((process.exitCode ?? 0) === 0) {
    console.log(SENSORS_PARTIAL_MODE_LINE);
  }
}

export function checkUsage() {
  return [
    'arkgate-check (alias ark-check) — Write. Check. Ship.',
    'When the agent writes a bad import, the write doesn’t land. Same check fails the PR.',
    NORTH_STAR_ONE_LINE,
    '',
    '  arkgate-check --doctor         where you are: one status light, one next action',
    '  arkgate-check --local --base <ref>      optional local / multi-worktree cheap check',
    '  arkgate-check --changed --base <ref>   local / pre-push: checks touched files only',
    '  arkgate-check --strict-merge   CI / merge gate (required GitHub status)',
    '  arkgate-check --sensors        which sensors can ever be enforced (does not run analysis)',
    '',
    'Every flag and command: arkgate-check --help --all',
  ].join('\n');
}

export function checkUsageAll() {
  return [
    'arkgate-check (alias ark-check) — Write. Check. Ship.',
    'When the agent writes a bad import, the write doesn’t land. Same check fails the PR.',
    NORTH_STAR_ONE_LINE,
    '',
    'Usage: arkgate-check | ark-check  (identical bins; product name ArkGate)',
    '       arkgate-check --version',
    '       arkgate-check --root <project> --config <ark.config.json> [--manifest <ark.manifest.json>] [--tsconfig <tsconfig.json>] [--strict-merge | --strict | --strict-config] [--policy-base <file> | --policy-base-ref <git-ref>] [--policy-ack <file>] [--fail-on-new-smells --base-ref <git-ref>] [--contract-diff] [--contract-session] [--local] [--changed] [--against <git-ref>] [--base <git-ref>] [--persona touch|contributor|agent|steward] [--author <id>] [--require-gates] [--require-write-hook <host>] [--json] [--json-out <file>] [--tree-cache <dir>] [--baseline [file]] [--report [file.html]] [--no-cache]',
    '       ark-check --doctor [--json] [--all] [--resident] [--fail-on-new-smells --base-ref <git-ref>]  compact first screen; --all prints Details; resident JSON falls back cold',
    '       ark-check --coverage [--json]          per-layer file counts + full unclassified list (report only, exit 0)',
    '       ark-check --plan [--json]              classified remediation plan (mechanical-safe / judgment / deferred) + goal; report only',
    '       ark-check --rules-inventory [--json]   brownfield rules inventory (AR13; deterministic candidates, not a score)',
    '       ark-check --path-drift [--base-ref <git-ref>] [--all] [--json] [--write]',
    '           literal path drift: repo paths inside strings, comments and docstrings that no longer resolve.',
    '           Anchored on the rename set vs --base-ref, so each finding carries a replacement; --write applies them.',
    '           --all adds the unanchored advisory sweep (candidates, not a verdict; never written).',
    '           Exit 0 ran and clean, 1 drift remains, 2 could not run (no usable base ref).',
    '       ark-check --sensors [--json]           every sensor with its tier and whether it can EVER be enforced, plus every declared rule',
    '           with its local id, the sensor it delegates to, its source file, its mode and why it can or cannot be promoted.',
    `           ${SENSORS_PARTIAL_MODE_LINE} Exit 0 on a report, 2 if the contract will not load.`,
    '       ark-check --promote [<ruleId>] [--json] [--apply]',
    '           what enforcing would cost: the findings each advisory rule already produces, from ONE run rather than one run per attempt.',
    '           Plan by default; --promote <ruleId> --apply (or --promote=<ruleId>) writes mode "enforced" into the ArkRules file that declares it.',
    '           A cost the run could not measure (incomplete analysis, classification floor) is named and --apply refuses. Exit 0 / 1 refused / 2 bad args.',
    '       ark-check --probe-invariants[=<id>] [--write] [--json] [--runner vitest|jest|node]',
    '           breaks each invariant\'s coverage.symbol on purpose (at most 3 small changes) in a temporary copy and runs only its covering tests',
    '           with your own runner. Not a score; never part of a check. --write saves .ark/invariant-probe.json: a fresh survived or',
    '           not-reached row refuses promotion. Your files are never changed. Exit 0 caught / 1 survived or not reached / 2 could not run.',
    '       ark-check --recommend [--json] [--write-plan]  application-shape plan; --write-plan emits ark-adoption-plan.json',
    '       ark-check --list-policy-packs            list the enthusiast packs with their ids (enthusiast-hexagonal, enthusiast-layered, …)',
    '       ark-check --apply-policy-pack <id> [--force]  write ark.config.json from templates/policy-packs/ (uses preset factory)',
    '       ark-check --suggest-include [--json]   propose include roots (TS packages / workspaces)',
    '       ark-check --adopt-contract [--write]   expand include + layer patterns from ungoverned dirs (never bare lib→Presentation)',
    '       ark-check --migrate-contract [--write] additive P0-A retrofit: inject app/api/** → Application when missing',
    '       ark-check --ratchet-cores              when raw graph is green (0 violations; baseline ignored), set optional:false on populated cores only (writes ark.config.json)',
    '       ark-check --watch                      re-run the check when governed files change (debounced)',
    '       ark-check --report [file.html] [--beginner] [--reset-origin] [--no-archive] [--open|--no-open]',
    '           HTML report + snapshots under .ark/reports/ (origin once, latest each run, history JSON)',
    '           Best-effort open in browser (local TTY). No-op if open fails. --no-open / ARK_NO_OPEN_REPORT=1 to skip; --open forces open.',
    '       ark-check --init [--preset hexagonal|layered|feature-sliced|monorepo|ui-surface|vertical-slice|ddd-bounded-contexts|vite-vercel-spa|clean-architecture|onion-architecture] [--force] [--follow-config-root]',
    '       --follow-config-root  On writes (init/install-agent-gates/migrate --write/…), adopt walked-up monorepo config root (default: keep explicit --root)',
    '       ark-check --install-agent-gates [--tools claude,cursor,codex,grok,antigravity,fx] [--require-write-hook <host>] [--with-mcp] [--skills-only] [--codex-home] [--claude-home] [--grok-home] [--antigravity-home] [--fx-home] [--agent-homes] [--force]',
    '       ark-check --update-baseline [file] --force --contract-session --author <steward>',
    '           freeze current violations (default .ark-baseline.json). --contract-session is required;',
    '           --force when freeze-refuse fires; --author when stewards[] is set.',
    '       ark-check --print-config eleven-layer',
    '',
    'Adopting Ark in an existing codebase? Run --update-baseline --force --contract-session --author <steward>',
    'once to freeze existing violations, commit the baseline file, and gate CI with --baseline: only NEW',
    'violations fail the check, so the ratchet only moves toward zero.',
    '',
    'Team parliament: law files (ark.config / arkrules / .ark-baseline.json) cannot ship in',
    'the same diff as product source. --changed --base <ref> checks touched files only.',
    '--local (or ARK_CHECK_LOCAL=1) is the same cheap path: it turns on --changed and',
    'stays per worktree root. It cannot combine with --strict-merge. Write hooks stay',
    'on the lexical snippet path; they do not run a full-tree check.',
    '--against <ref> ratchets new keys vs that ref\'s baseline. --contract-session is a',
    'steward law-only PR. Loosen / baseline-grow need stewards[] + --author when set.',
    '',
    '--init scans the project for the built-in layer directory conventions (src/domain,',
    'src/application, src/adapters/persistence, ...) and writes an ark.config.json covering',
    'only the layers that actually exist, with the default rules filtered to those layers.',
    'Undetected profile layers are printed as suggestions with their conventional',
    'directories. When nothing is detected, the full 11-layer starter profile is written',
    'instead (all layers optional, anchored at src/): each layer starts being enforced as',
    'soon as its directory gains source files — run the check to measure your tree.',
    '',
    'Resolves relative, tsconfig path-alias, and package imports via the TypeScript',
    'module resolver, then checks each resolved cross-layer import against the rules.',
    'Path aliases resolve against the NEAREST tsconfig.json above each source file, so',
    'monorepo packages with per-package configs work under a single --root. Pass',
    '--tsconfig to force one config for every file. If no tsconfig is found, path',
    'aliases are unavailable but relative/package imports still resolve.',
    '',
    'The correctness path resolves and parses one complete candidate on every invocation.',
    'Per-file facts cache defaults to $XDG_CACHE_HOME/ark-facts or ~/.cache/ark-facts',
    '(second local/self-hosted run is often ~20x faster). Override with ARK_CACHE_DIR;',
    'set ARK_CACHE_DIR= empty to disable; --no-cache / ARK_NO_CACHE=1 bypass for one run.',
    'Use --json-out <file> instead of piping --json through jq (keeps the exit code).',
    'Opt-in --tree-cache <dir> skips when the same git tree already passed.',
    TREE_CACHE_SECURITY_NOTE,
    '',
    'Config shape:',
    '{',
    '  "include": ["src"],',
    '  // optional: "exclude": ["**/vendor/**"], "excludeGenerated": false  (default skips *.gen.ts / *.generated.ts)',
    '  "layers": [',
    '    { "name": "DomainModel", "patterns": ["src/domain/**"], "intentPrefixes": ["Domain."],',
    '      "forbiddenGlobals": ["fetch", "process", "Date.now", "Math.random"] }',
    '  ],',
    '  "rules": [{ "from": "DomainModel", "to": "PersistenceAdapters", "allowed": false }]',
    '}',
    '',
    'Config warnings are advisory by default and are included in JSON output.',
    'Use --strict-config to make config warnings fail the check.',
    'Use --strict-merge for the fail-closed CI profile: --strict-config + --require-gates',
    'plus the security diagnostics surfaced by doctor. --strict is a compatibility alias.',
    'This merge profile never depends on an editor/agent hook.',
    'When a Git merge base is available, --strict-merge classifies the ark.config.json',
    'transition. Weakening or judgment-required findings fail unless --policy-ack names',
    'every finding, is bound to both policy hashes, and adrPath points at a short note',
    'under docs/adr/ or docs/decisions/. Use --policy-base/--policy-base-ref',
    'for an explicit comparison; ARK_POLICY_BASE_REF is the CI environment equivalent.',
    'The same merge profile blocks new UI business-rule files (domain-logic-in-ui) created',
    'versus that base; leftover design on existing files stays green. Missing base skips',
    'this check (does not exit 2). --fail-on-new-smells --base-ref remains the full',
    'new+worsened-on-touched-paths ratchet.',
    'Add --require-write-hook claude|grok|antigravity|cursor|codex to validate a hard local',
    'write boundary for that specific host. Codex covers complete local apply_patch only;',
    'hosted/specialized/direct-write paths and OpenCode remain CI-backed. Merge blocking requires',
    'repository policy to make the shared CI status required.',
    '',
    '--require-gates implies --strict-config and fails when the Ark contract in AGENTS.md',
    'or fail-closed CI is missing/invalid, or a registered Ark MCP server serves another project.',
    'Included but unclassified source files therefore stay red instead of false-green.',
    'If gates are required and there is no short decision note yet, it points at docs/adr/',
    '(or docs/decisions/) — a hint, not a fail. Off without --require-gates.',
    '',
    '--install-agent-gates writes AGENTS.md and the CI workflow for every project, plus',
    'tool-specific templates. --with-mcp also registers the optional, advisory Ark MCP server',
    'for the selected tools; without it, a registration that is there stays and none is added. Known tools: claude, cursor, codex, grok, antigravity',
    '(Claude/Grok/Antigravity/Cursor hard-write hooks when covered; Codex hard local apply_patch;',
    'shared CI check for all) and',
    'windsurf, cline, copilot, kiro, roo, continue, gemini',
    '(instruction-tier rule files derived from the same contract).',
    'It also installs the /ark-* skills shipped in templates/agent-skills/ into each',
    'detected tool\'s command location (.agents/skills/ canonical catalog;',
    '.claude/skills/ adapter only; .windsurf/workflows/,',
    '.clinerules/workflows/, .github/prompts/).',
    'Kiro, Roo, Continue, and Gemini have no command mechanism and receive only their',
    'rule file. Existing files are never overwritten without --force, so re-running',
    'after an update only adds what is missing. --skills-only restricts the write to',
    'just the /ark-* skills (safe to --force-refresh — it leaves a customized AGENTS.md,',
    'settings, and CI workflow untouched). Doctor / ark-check warn when an already-installed',
    'catalog is behind this package; that next action is --skills-only --force, not re-adopt.',
    'Pass --tools to pick which tool configs to write; otherwise they are auto-detected',
    'from their config directories (.claude/, .cursor/, .codex/, .grok/, .windsurf/,',
    '.clinerules/, .kiro/, .roo/, .continue/, .gemini/; copilot is explicit-only).',
    'claude+cursor+codex+grok+antigravity are written when nothing is detected.',
    '',
    'Generate a starter 11-layer config:',
    '  ark-check --print-config eleven-layer > ark.config.json',
    '',
    'Install agent + CI enforcement templates:',
    '  ark-check --install-agent-gates',
  ].join('\n');
}
