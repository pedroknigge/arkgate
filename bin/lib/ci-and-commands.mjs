/**
 * Package-manager commands, agent instruction text, and CI workflow templates.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  arkCommand,
  DEFAULT_INTENT_PREFIXES,
  DEFAULT_LAYER_DIRECTORIES,
} from '../ark-shared.mjs';
import {
  DEFAULT_AGENT_PROJECTION_RULE_IDS,
  buildAgentProjectionBlock,
} from './agent-projection.mjs';
import { getDiagnosticCatalogEntry } from './diagnostic-catalog.mjs';
import { addPackageJsonPropertyPreservingFormat } from './field-install.mjs';
import { renderHostSupportMatrixMarkdown } from './host-support-matrix.mjs';
import { ciRepositoryRoot, ciWorkflowFiles, projectDirInRepository } from './ci-workflow-files.mjs';
import { hasCheckArchitectureScript, readPackageJson } from './gate-files.mjs';
import { arkPackageVersion } from './skill-install.mjs';
import {
  arkMcpCommandParts,
  arkgateIsProjectDependency,
  packageManagerEvidence,
  pinnedArkgateRunner,
} from './package-manager.mjs';

/** The hosted runner images have no Bun. */
const SETUP_BUN = { uses: 'oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2.2.0' };

export function checkArgsForRoot(root, { requireGates = false } = {}) {
  const baselineFlag = fs.existsSync(path.join(root, '.ark-baseline.json'))
    ? ' --baseline .ark-baseline.json'
    : '';
  const profile = requireGates ? '--strict-merge' : '--strict-config';
  return `--root . --config ark.config.json ${profile}${baselineFlag}`;
}

export function packageManager(root) {
  const pm = localPackageManager(root);
  if (arkgateIsProjectDependency(root)) return pm;
  // arkgate is not pinned: the local runner would ask npm for a package named `ark-check`
  // (404) or run a stale global, so name the exact arkgate that generated this workflow.
  const run = `${pinnedArkgateRunner()} ark-check ${checkArgsForRoot(root, { requireGates: true })}`;
  // No package.json: nothing to install, and setup-node's cache needs a lockfile.
  if (!readPackageJson(root)) return { cache: null, setup: [], install: null, run };
  return { ...pm, run };
}

function localPackageManager(root) {
  // CI always require-gates; baseline follows checkArgsForRoot.
  const checkArgs = checkArgsForRoot(root, { requireGates: true });
  // Same detection as every emitted command (execRunner): honors the packageManager field and
  // won't let a stray pnpm-lock.yaml hijack an npm project (package-lock.json wins the tie).
  const { pm, dir: packageManagerRoot } = packageManagerEvidence(root);
  if (pm === 'bun') {
    // #415: wire the existing `bun run` branch so a bun repo gets a bun gate instead of
    // an npm gate that can never go green. setup-node has no bun cache; omit it.
    return {
      cache: null,
      setup: [SETUP_BUN],
      install: 'bun install',
      run: `bunx ark-check ${checkArgs}`,
    };
  }
  if (pm === 'pnpm') {
    return {
      cache: 'pnpm',
      setup: ['corepack enable'],
      install: 'pnpm install --frozen-lockfile',
      // Same runner as execRunner(): skip pnpm's verify-deps gate (ERR_PNPM_IGNORED_BUILDS).
      run: `pnpm --config.verify-deps-before-run=false exec ark-check ${checkArgs}`,
    };
  }
  if (pm === 'yarn') {
    return {
      cache: 'yarn',
      setup: ['corepack enable'],
      install: 'yarn install --frozen-lockfile',
      run: `yarn ark-check ${checkArgs}`,
    };
  }
  // Monorepo hosts (e.g. Next app under frontend/) often have a root package.json only for
  // arkgate while real app deps live in frontend/package.json. Install both so CI can resolve
  // the tree; ark-check itself only needs the root arkgate install.
  const frontendPkg = fs.existsSync(path.join(root, 'frontend', 'package.json'));
  const rootInstall = fs.existsSync(path.join(packageManagerRoot, 'package-lock.json')) ? 'npm ci' : 'npm install';
  const install = frontendPkg
    ? `${rootInstall} && (cd frontend && ${fs.existsSync(path.join(root, 'frontend', 'package-lock.json')) ? 'npm ci' : 'npm install'})`
    : rootInstall;
  return {
    cache: 'npm',
    setup: [],
    install,
    run: `npx ark-check ${checkArgs}`,
  };
}

// The runner prefix (npx / pnpm exec / yarn) is added per project by arkCheckCommand
// so a pnpm-only repo never gets an `npx` instruction — see execRunner() in ark-shared.mjs.
export function arkCheckCommand(root) {
  return arkCommand(root, 'ark-check', checkArgsForRoot(root));
}

export function checkArchitectureScriptSnippet(root) {
  // The package manager's runner resolves the installed binary; `node bin/ark-check.mjs`
  // only works inside Ark's own repo. Package-manager aware so a pnpm/yarn repo isn't
  // handed an `npx` alias that violates its "never npx" policy.
  return `"check:architecture": "${arkCheckCommand(root)}"`;
}

/**
 * Insert a package.json scripts entry while preserving indentation / formatting
 * (same contract as pinArkgateDevDependency format-preserving edits).
 * @param {string} source
 * @param {string} scriptName
 * @param {string} scriptValue
 */
function addPackageScriptPreservingFormat(source, scriptName, scriptValue) {
  return addPackageJsonPropertyPreservingFormat(
    source,
    'scripts',
    scriptName,
    scriptValue
  );
}

/**
 * Ensure package.json has `check:architecture` so local/CI parity is not a post-start gap.
 * Never overwrites an existing script (even if stale). Preserves package.json formatting.
 *
 * @param {string} root
 * @param {{ write?: boolean }} [opts]
 * @returns {{ changed: boolean, reason: 'added'|'already'|'no-package-json', script?: string }}
 */
export function ensureCheckArchitectureScript(root, opts = {}) {
  const write = opts.write !== false;
  const pkgPath = path.join(root, 'package.json');
  if (!fs.existsSync(pkgPath)) return { changed: false, reason: 'no-package-json' };
  if (hasCheckArchitectureScript(root)) return { changed: false, reason: 'already' };
  const script = arkCheckCommand(root);
  if (write) {
    const source = fs.readFileSync(pkgPath, 'utf8');
    const next = addPackageScriptPreservingFormat(source, 'check:architecture', script);
    fs.writeFileSync(pkgPath, next.endsWith('\n') ? next : `${next}\n`);
  }
  return { changed: true, reason: 'added', script };
}

// Canonical agent contract. AGENTS.md and the Cursor rule both derive from this single
// source so the steps can never drift out of sync between the two files. `steps(checkCommand)`
// is a builder because the check command's runner prefix varies with the package manager.
const AGENT_CONTRACT = {
  mcpHandshake: `Only if the optional Ark MCP server is registered: call \`ark_identity\` first, with \`project.expectedRoot\` set to the exact project root's absolute path, then reuse that root plus the returned \`projectIdentity.projectId\` on every Ark MCP call. A descendant path is authoritative only when the matching project id is also supplied. If the binding is not \`matched\` or the reported root differs, do not use MCP evidence: use the local CLI. The \`ark://manifest\` resource is compatibility-only and always unverified/non-authoritative.`,
  steps: (checkCommand) => [
    `Read \`ark.config.json\`: it is the authoritative Ark contract. The local CLI is the way to check it.`,
    `Keep source files inside the layer boundaries declared in \`ark.config.json\`.`,
    `Do not bypass Ark publishers, event contracts, or source metadata for runtime mutations.`,
    `After edits, run \`${checkCommand}\`.`,
    `If Ark reports violations, fix the architecture instead of weakening the gate.`,
    AGENT_CONTRACT.mcpHandshake,
  ],
};

/**
 * Placement table for AGENTS.md. Prefer live `ark.config.json` layers when provided
 * so custom contracts (e.g. 8-layer monorepo) do not get a stock 11-layer table.
 *
 * @param {Array<{ name?: string, layer?: string, patterns?: string[], intentPrefixes?: string[], prefixes?: string[] }>|null|undefined} [layers]
 */
export function layerPlacementTable(layers) {
  if (Array.isArray(layers) && layers.length > 0) {
    const rows = layers
      .map((layer) => {
        const name = layer.name ?? layer.layer ?? 'Unknown';
        const patterns = (layer.patterns ?? [])
          .map((pattern) => `\`${pattern}\``)
          .join(', ') || '—';
        const prefixes = (layer.intentPrefixes ?? layer.prefixes ?? [])
          .map((prefix) => `\`${prefix}\``)
          .join(', ') || '—';
        return `| ${name} | ${patterns} | ${prefixes} |`;
      })
      .join('\n');
    return `| Layer | Patterns (from ark.config.json) | Intent prefixes |
|-------|----------------------------------|-----------------|
${rows}`;
  }
  const rows = DEFAULT_INTENT_PREFIXES.map((entry) => {
    const dirs = (DEFAULT_LAYER_DIRECTORIES[entry.layer] ?? [])
      .map((directory) => `\`${directory}/\``)
      .join(', ');
    return `| ${entry.layer} | ${dirs} | ${entry.prefixes.map((p) => `\`${p}\``).join(', ')} |`;
  }).join('\n');
  return `| Layer | Conventional directories (under the source root) | Intent prefixes |
|-------|---------------------------------------------------|-----------------|
${rows}`;
}

/**
 * Load project layers for AGENTS generation. Returns null when config is absent/invalid
 * so callers fall back to the stock 11-layer table.
 * @param {string} root
 * @param {string} [configPath] contract file (defaults to `<root>/ark.config.json`)
 */
export function loadConfigLayersForAgents(root, configPath = path.join(root, 'ark.config.json')) {
  try {
    const cfgPath = configPath;
    if (!fs.existsSync(cfgPath)) return null;
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (!Array.isArray(cfg?.layers) || cfg.layers.length === 0) return null;
    return cfg.layers;
  } catch {
    return null;
  }
}

/**
 * ACS04 — version-matched projection block embedded in install AGENTS templates.
 * Labeled non-authoritative; never a gate input.
 * @param {string} root
 * @param {{ host?: string|null, profile?: 'compact'|'full' }} [opts]
 */
export function agentProjectionBlockForRoot(root, opts = {}) {
  const liveLayers = loadConfigLayersForAgents(root);
  const layerSummaries = Array.isArray(liveLayers)
    ? liveLayers.map((layer) => ({
        name: layer.name ?? layer.layer ?? 'Unknown',
        patterns: layer.patterns ?? [],
        intentPrefixes: layer.intentPrefixes ?? layer.prefixes ?? [],
      }))
    : [];
  const catalogShortList = DEFAULT_AGENT_PROJECTION_RULE_IDS.map((ruleId) => {
    const entry = getDiagnosticCatalogEntry(ruleId);
    return { ruleId, title: entry?.title ?? ruleId };
  });
  const version = arkPackageVersion() || 'unknown';
  return buildAgentProjectionBlock({
    arkgateVersion: version,
    checkCommand: arkCheckCommand(root),
    layers: layerSummaries,
    catalogShortList,
    host: opts.host ?? null,
    profile: opts.profile === 'compact' ? 'compact' : 'full',
    diagnosticsDocsPath: 'docs/diagnostics.md',
  });
}

export function agentInstructions(root) {
  const checkCmd = arkCheckCommand(root);
  const startCmd = arkCommand(root, 'ark', 'start');
  const doctorCmd = arkCommand(root, 'ark-check', '--doctor');
  const steps = AGENT_CONTRACT.steps(checkCmd)
    .map((step, index) => `${index + 1}. ${step}`)
    .join('\n');
  const liveLayers = loadConfigLayersForAgents(root);
  const placementTable = layerPlacementTable(liveLayers);
  const projectionBlock = agentProjectionBlockForRoot(root, { profile: 'full' });
  const placementBody = liveLayers
    ? `\`ark.config.json\` is authoritative for this project. Place new code in these **${liveLayers.length}** configured layer(s) — do not invent an ungoverned location or assume the stock 11-layer layout:

${placementTable}

When creating a NEW kind of code that no existing layer covers, add a layer to \`ark.config.json\` first (via \`/ark-adopt\`), then place the file.`
    : `\`ark.config.json\` is authoritative for this project. When creating a NEW kind of code
that no existing layer covers (a saga, a background job, a read model, ...), use the
default 11-layer placement below and add the layer to \`ark.config.json\` — do not invent
an ungoverned location:

${placementTable}`;
  return `# Ark Enforcement

${projectionBlock}
## Default agent flow (if unsure, do only this)

1. Status anytime: \`${doctorCmd}\` — what's wrong and what to do first (not a mode picker).
2. If \`ark.config.json\` is missing: run \`${startCmd}\` once (preview), then \`${startCmd} --apply\`.
3. Guided end-to-end work (“make architecture sound”): **\`/ark-autopilot\`** — explore → dual plan A (edges) + B (shape) → write mechanical-safe and judgment; one Shape refactor. Day-zero origin is frozen by \`ark start\`/\`ark init\` (or adopt if missing) **before** agent docs.
4. After ordinary feature edits: run \`${checkCmd}\` (teams: \`ark-check --changed --base origin/dev\`). On violations → **\`/ark-autopilot\`** (or \`/ark-place\` for new files). **Do not edit** \`ark.config.json\` / \`.ark-baseline.json\` in a product PR — that is a steward \`--contract-session\`. If doctor shows **Stewards (advisory)**, ask who owns the law — do not invent \`stewards[]\`.

Do **not** skill-shop the full table for routine work. When unsure, do doctor top action #1 only
(re-run doctor after). Do **not** jump to \`/ark-autopilot\` unless #1 or a STOP handoff names it.
Skills are **dual-engine**: deterministic CLI sensors + exploratory read of *this* repo — not JSON-only wrappers.
When a skill says **STOP — do not continue this skill as complete**, stop and invoke the named handoff skill.

## Host enforcement support

${renderHostSupportMatrixMarkdown()}

### Subagent fan-out
If the host supports **parallel subagents**, skills may ask you to fan out **read-only**
scouts (disjoint path scopes) and merge in the parent. If the host does **not**,
**fall back to sequential** — one cluster/step at a time. Never parallel-write the same
files; never weaken the gate via subagents.

## Skill routing (expert depth — triggers → skill)

**Escapes, not a second curriculum.** Do **not** run overlapping skills for the same job.
Pick **one** primary skill. Prefer doctor top action #1 when unsure.
Filter: **Contener · Guiar · Ordenar** — contain the write, guide the next step, order leftover mess. Skills never enforce. First-class extras:
\`/ark-runtime\` (ArkRun) · \`/ark-order\` (ArkOrder).

| When | Invoke | Not this |
|------|--------|----------|
| Unsure what to do next | **Doctor top action #1** (\`${doctorCmd}\`), then re-run doctor | skill-shopping, defaulting to autopilot |
| Make architecture sound (guided apply path) | **/ark-autopilot** | explore-only, coverage-only |
| **Messy / leftover design work after green** | **Single path:** \`/ark-explore\` shape-focus → plan B, then \`/ark-autopilot\` applies one pilot | coverage, explore-only, skill-shopping |
| Map / residual / dual-plan seed only (no apply, already know you want recon) | \`/ark-explore\` | coverage (fitness only) |
| Greenfield shape / empty tree | \`/ark-adopt\` | explore-only |
| Brownfield / wrong config / false-green | \`/ark-adopt\` | explore-only |
| Edit \`ark.config.json\` layers/rules/intents | \`/ark-adopt\` (session 0) or \`/ark-autopilot\` | coverage |
| New file “where does this go?” | \`/ark-place\` | adopt if the path is missing |
| Gate violation on a change (small cluster) | \`/ark-autopilot\` | explore-only |
| Drive plan **A** to goal.met | \`/ark-autopilot\` | coverage |
| Ark **fitness** only (governed%, gates, baseline, install gaps) | \`/ark-coverage\` | leftover design work (use single path above) |
| One design decision, 2–3 options | \`/ark-explore\` (one decision) | coverage; apply → autopilot |
| Explain / HTML report tour | \`/ark-explain\` | explore |
| Bump arkgate + refresh hosts | \`/ark-upgrade\` | — |
| Optional runtime kernel evaluate | \`/ark-runtime\` | order plane → \`/ark-order\` |
| Optional ArkOrder evaluate / wire | \`/ark-order\` | extra off → \`/ark-adopt\`; skip grind → \`/ark-autopilot\` |

**Post-green door:** when doctor reports ENFORCE · leftover design work, the **primary** next action is the single Shape path above — not a choice among explore / coverage / think. Doctor JSON: \`postGreenPath\` / \`primaryNextAction\`.

**Phases (brownfield honesty):** Align (contract truth) → Stabilize (real baseline) → Shape (golden pattern + pilot). Empty plan A after Stabilize still leaves Shape work — that is the single post-green path, not “healthy finished.”

## Before editing TypeScript or JavaScript source files

${steps}

## Where new code belongs

${placementBody}

The project is only considered Ark-enforced when its host-appropriate write path is configured
and the CI check passes. Claude/Grok/Antigravity/Cursor provide hard local boundaries for their
listed operations. Codex provides a hard boundary for complete local apply_patch when
.codex/hooks.json is trusted and runtime-observed; hosted/specialized/direct-write paths remain
CI-backed. OpenCode has no write hook: the CLI check and CI are its gate. The Ark MCP server is
optional and advisory on every host. The experimental runtime is not required.
`;
}

/**
 * Compact onboarding uses one project router instead of copied slash-command
 * skills. The package CLI remains the canonical capability source; the marker makes the selected host verifiable by the strict gate.
 */
export function compactAgentInstructions(root, host = null) {
  const selectedHost = host || 'none';
  const checkCmd = arkCheckCommand(root);
  const doctorCmd = arkCommand(root, 'ark-check', '--doctor');
  const installSkills = arkCommand(
    root,
    'ark-check',
    `--install-agent-gates --skills-only --tools ${selectedHost === 'none' ? '<host>' : selectedHost}`
  );
  const projectionBlock = agentProjectionBlockForRoot(root, {
    host: selectedHost === 'none' ? null : selectedHost,
    profile: 'compact',
  });
  // Progressive disclosure: primary path only. Full /ark-* catalog is expert depth
  // (install via --skills-only). See docs/product-voice.md.
  return `# Ark Enforcement

<!-- arkgate:compact-router host=${selectedHost} -->
${projectionBlock}
## Compact router

**Primary path (do this):**

Contener · Guiar · Ordenar — contain the write, guide the next step, order leftover mess.

1. Status anytime: \`${doctorCmd}\` — what's wrong and what to do first.
2. Read the **Improvement compass** section (not a score). Name residual lenses in plain language when present (SoC, DIP, domain, …). Out-of-scope lenses (performance, app security tooling, full resilience) stay honest — do not invent Ark enforcement for them.
3. Day to day: read \`ark.config.json\` to place a new file in its layer, then run \`${checkCmd}\` after edits. The host pre-hook is the write gate when installed; where the host has none, this check and CI are the gate. On a deny, fix the illegal import — do not weaken \`ark.config.json\`.
4. ${AGENT_CONTRACT.mcpHandshake}
5. The host-readable projection is AGENTS.md and CLAUDE.md (same schema).

**Single door when residual remains:**
- **Edges debt** (import/capability violations) → fix with the gate / plan; skill pack only if doctor names a skill.
- **Design leftover / residual shape lenses** (compass leftover while imports may look green) → \`/ark-explore\` then \`/ark-autopilot\` (one refactor) — never “you’re done” on green imports alone.
- Empty plan A + leftover design work → **not finished**.

**Two-axis done (never collapse):**
1. **Architecture residual** — status / doctor / compass (scan). Prefer deep modules; name seams; test at the public interface.
2. **Feature / ticket residual** — does the change match the requested behavior? (process outside the package).
**Enforce green ≠ feature done.** No package LLM verdict for either axis.

The selected host is \`${selectedHost}\`. Host registration and CI are installed with this file.
This compact router is enough for normal feature work.

## Expert depth (optional)

Full \`/ark-*\` skills (including guided end-to-end \`/ark-autopilot\`) are **not** the default
curriculum. Install them only when doctor top action #1, residual compass, or a STOP handoff names a skill:

\`${installSkills}\`
`;
}

export function mcpJson(root) {
  return `${JSON.stringify({
    mcpServers: {
      ark: {
        type: 'stdio',
        ...arkMcpCommandParts(root, ['--root', '.', '--config', 'ark.config.json']),
      },
    },
  }, null, 2)}\n`;
}

/** fx stdio MCP: documented `command` array. No secrets — fx inherits only a small env set. */
export function fxMcpJson(root) {
  const { command, args } = arkMcpCommandParts(root, ['--root', '.', '--config', 'ark.config.json']);
  return `${JSON.stringify({
    mcpServers: {
      ark: {
        type: 'stdio',
        command: [command, ...args],
      },
    },
  }, null, 2)}\n`;
}

// Optional home fallback reference. Normal Codex installs write the project-scoped
// `.codex/config.toml`; `--codex-home` is for older clients or an explicit global binding.
export function codexTomlSnippet(root) {
  const { command, args } = arkMcpCommandParts(root, [
    '--root',
    '/absolute/path/to/project',
    '--config',
    '/absolute/path/to/project/ark.config.json',
  ]);
  if (command === 'node') args[0] = `/absolute/path/to/project/${args[0]}`;
  const argsToml = args.map((value) => `"${value}"`).join(', ');
  return `# Optional global fallback for older Codex clients. Modern Codex uses the generated
# project-scoped .codex/config.toml instead. If you install this fallback manually, restart
# Codex and keep ABSOLUTE paths because $CODEX_HOME/config.toml is global.
[mcp_servers.ark]
command = "${command}"
args = [${argsToml}]
`;
}

/**
 * Compact always-on rule for instruction-tier hosts (Windsurf, Cline, GitHub Copilot,
 * Kiro, ...): agents that read a project rule file but have no hooks.
 * Derived from the same AGENT_CONTRACT as AGENTS.md and the Cursor rule so the steps
 * can never drift; points at AGENTS.md for the full placement table.
 */
export function instructionRule(root) {
  const steps = AGENT_CONTRACT.steps(arkCheckCommand(root))
    .map((step, index) => `${index + 1}. ${step}`)
    .join('\n');
  return `# Ark architecture contract

This project's architecture is governed by Ark (\`ark.config.json\` is authoritative).
Before writing or editing TypeScript or JavaScript source files:

${steps}

See \`AGENTS.md\` for the full contract and the layer placement table.
`;
}

export function cursorRule(root) {
  return `---
description: Ark architecture contract
alwaysApply: true
---

\`ark.config.json\` is the authoritative Ark contract: place each file in the layer it declares.
The write gate is the host pre-hook when \`.cursor/hooks.json\` is installed, trusted, and
\`failClosed\`. After edits, run:

\`\`\`bash
${arkCheckCommand(root)}
\`\`\`

If Ark reports violations, fix the architecture instead of bypassing the gate.

${AGENT_CONTRACT.mcpHandshake}
`;
}

// Default CI Node when the project declares nothing. A current LTS, NOT the
// oldest supported: the npm-ci-lockfile-mismatch failure only happens when CI's
// npm is OLDER than the npm that wrote the lockfile, so defaulting high is safer.
// Bumped 20 → 22 → 24 as consumer lockfiles moved with newer local npm.
const DEFAULT_CI_NODE_VERSION = '24';

/**
 * Read Node majors from sibling GitHub Actions workflows (not ark-check.yml).
 * A stale generated ark gate must not pin us to an old default when the project's
 * real CI already runs a newer Node (classic "CI green / Ark red" false gate).
 * @param {string} root
 * @returns {string | null} highest major found, or null
 */
export function detectNodeMajorFromWorkflows(root) {
  const majors = [];
  for (const { file, text } of ciWorkflowFiles(root)) {
    // Ignore our own template so regenerating does not re-read a stale 20/22 pin.
    if (/^ark-check(?:-.*)?\.ya?ml$/i.test(file)) continue;
    // node-version: '24' | "24" | 24 | 24.x  (skip node-version-file: lines)
    for (const match of text.matchAll(/(?:^|\n)\s*(?:- )?node-version:\s*['"]?(\d+)/g)) {
      majors.push(Number(match[1]));
    }
  }
  if (majors.length === 0) return null;
  // Highest major: older CI npm is the class that fails against modern lockfiles.
  return String(Math.max(...majors));
}

// Decide the Node the generated CI should use, preferring the project's own
// declaration so CI's npm matches the dev's (a mismatch makes `npm ci` fail with
// "missing from lock file" — a red gate unrelated to architecture). In order:
//   1. .nvmrc / .node-version → setup-node's node-version-file (exact, best)
//   2. package.json engines.node → its concrete major
//   3. sibling workflows' node-version (highest major; excludes ark-check.yml)
//   4. a current-LTS default
export function detectCiNode(root) {
  // setup-node reads the file path from the repository top.
  const projectDir = projectDirInRepository(root);
  const places = projectDir === '.' ? [[root, '']] : [[root, `${projectDir}/`], [ciRepositoryRoot(root), '']];
  for (const [directory, prefix] of places) {
    for (const file of ['.nvmrc', '.node-version']) {
      if (fs.existsSync(path.join(directory, file))) return { kind: 'file', value: `${prefix}${file}` };
    }
  }
  const enginesNode = readPackageJson(root)?.engines?.node;
  if (typeof enginesNode === 'string') {
    const major = enginesNode.match(/\d+/)?.[0];
    if (major) return { kind: 'version', value: major };
  }
  const fromWorkflows = detectNodeMajorFromWorkflows(root);
  if (fromWorkflows) return { kind: 'version', value: fromWorkflows };
  return { kind: 'default', value: DEFAULT_CI_NODE_VERSION };
}

const LOCKFILES = {
  npm: ['package-lock.json'],
  pnpm: ['pnpm-lock.yaml'],
  yarn: ['yarn.lock'],
};

/** setup-node looks for the lockfile at the repository top only, and fails when there is none. */
function lockfileCache(root, cache) {
  const { dir } = packageManagerEvidence(root);
  const lockfile = LOCKFILES[cache]?.find((file) => fs.existsSync(path.join(dir, file)));
  if (!lockfile) return { cache: null };
  const place = dir === root
    ? projectDirInRepository(root)
    : path.relative(ciRepositoryRoot(root), dir).split(path.sep).join('/');
  return place && place !== '.' ? { cache, cacheDependencyPath: `${place}/${lockfile}` } : { cache };
}

/**
 * The workflow of a project below the repository top. GitHub reads it only at the top, which is
 * outside `--root`, so Ark gives the text and does not write the file. Null at the top.
 * @param {string} root
 * @param {{ lintScript?: string | null, typecheckScript?: string | null }} [quality]
 * @returns {{ path: string, projectDir: string, content: string } | null}
 */
export function repositoryTopWorkflow(root, quality) {
  const projectDir = projectDirInRepository(root);
  if (projectDir === '.') return null;
  const pm = packageManager(root);
  return {
    path: `.github/workflows/ark-check-${workflowSlug(projectDir)}.yml`,
    projectDir,
    content: githubWorkflow({ ...pm, ...lockfileCache(root, pm.cache) }, detectCiNode(root), quality, projectDir),
  };
}

/** Text that hands the workflow above to the user. */
export function repositoryTopWorkflowNote({ path: file, projectDir, content }) {
  return [
    `GitHub runs workflows only from the top of the Git repository, and this project is ${projectDir}.`,
    `Ark did not write a CI workflow. To get the merge gate, save this as ${file} at the repository top:`,
    '',
    content,
  ].join('\n');
}

const workflowSlug = (projectDir) => projectDir.replace(/[^A-Za-z0-9_-]+/g, '-');
const yamlPath = (value) => (/^[\w./-]+$/.test(value) ? value : JSON.stringify(value));

/**
 * @param {{ install: string, run: string, cache: string, cacheDependencyPath?: string, setup: (string | { uses: string })[] }} pm
 * @param {{ kind: string, value: string }} ciNode
 * @param {{ lintScript?: string | null, typecheckScript?: string | null }} [quality]
 * @param {string} [projectDir] project below the repository top
 */
export function githubWorkflow(pm, ciNode, quality = {}, projectDir = '.') {
  const nested = projectDir !== '.';
  const suffix = nested ? `-${workflowSlug(projectDir)}` : '';
  // pnpm/yarn setup (corepack enable) MUST run before actions/setup-node so the package
  // manager is on PATH when setup-node's `cache: pnpm|yarn` tries to resolve the store —
  // otherwise the cache step fails on a fresh runner ("Unable to locate executable file: pnpm").
  const setupSteps = pm.setup
    .map((step) => (typeof step === 'string' ? `      - run: ${step}` : `      - uses: ${step.uses}`))
    .join('\n');
  // node-version-file keeps CI locked to the dev's exact toolchain; an explicit
  // version comes from engines.node; the default carries a hint for the mismatch
  // symptom since we can't know which npm wrote the lockfile.
  const nodeSetup =
    ciNode.kind === 'file'
      ? `          node-version-file: ${yamlPath(ciNode.value)}`
      : ciNode.kind === 'version'
        ? `          node-version: '${ciNode.value}'`
        : `          # If the install step fails with "missing from lock file" / lockfile out
          # of sync, your local package manager is newer than this Node's — add a
          # .nvmrc with your Node version so CI matches the dev environment.
          node-version: '${ciNode.value}'`;
  // When the root package.json already has lint/typecheck, emit CI steps so deploy-path
  // honesty matches local scripts (Next/CRA often run these in production build).
  const install = pm.install || '';
  const runPrefix = install.startsWith('pnpm')
    ? 'pnpm run'
    : install.startsWith('yarn')
      ? 'yarn'
      : install.startsWith('bun')
        ? 'bun run'
        : 'npm run';
  const qualityBlock = [
    quality.typecheckScript ? `      - name: Typecheck\n        run: ${runPrefix} ${quality.typecheckScript}` : '',
    quality.lintScript ? `      - name: Lint\n        run: ${runPrefix} ${quality.lintScript}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  return `name: Ark architecture gate${nested ? ` (${projectDir})` : ''}

on:
  pull_request:
    # ready_for_review: the draft skip below is green, so "Ready for review" must start a new run.
    types: [opened, synchronize, reopened, ready_for_review]
  push:
    branches: [main, master]

jobs:
  # Optional per-author self-hosted map (compatible with --strict-merge; no job-level if:):
  # runs-on: \${{ fromJSON('{"alice":["self-hosted","ci-alice"],"bob":["self-hosted","ci-bob"]}')[github.event.pull_request.user.login || github.actor] || 'ubuntu-latest' }}
  ark-check${suffix}:
    runs-on: ubuntu-latest
${nested ? `    defaults:\n      run:\n        working-directory: ${yamlPath(projectDir)}\n` : ''}    steps:
      - name: Checkout
        uses: actions/checkout@v7
        with:
          fetch-depth: 0
${setupSteps ? `${setupSteps}\n` : ''}      - name: Setup Node
        uses: actions/setup-node@v7
        with:
${nodeSetup}
${pm.cache ? `          cache: ${pm.cache}\n` : ''}${pm.cacheDependencyPath ? `          cache-dependency-path: ${yamlPath(pm.cacheDependencyPath)}\n` : ''}${pm.install ? `      - name: Install dependencies\n        run: ${pm.install}\n` : ''}${qualityBlock ? `${qualityBlock}\n` : ''}      - name: Restore ArkGate facts cache
        uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0
        with:
          path: \${{ runner.temp }}/arkgate-cache
          key: arkgate-facts${suffix}-\${{ runner.os }}-\${{ hashFiles('**/ark.config.json', '**/tsconfig*.json', '**/arkrules/**') }}-\${{ github.sha }}
          restore-keys: |
            arkgate-facts${suffix}-\${{ runner.os }}-\${{ hashFiles('**/ark.config.json', '**/tsconfig*.json', '**/arkrules/**') }}-
            arkgate-facts${suffix}-\${{ runner.os }}-
      - name: Ark architecture check
        env:
          # Outside the checkout, so a pull request cannot commit cache files.
          ARK_CACHE_DIR: \${{ runner.temp }}/arkgate-cache
          ARK_POLICY_BASE_REF: \${{ github.event.pull_request.base.sha || github.event.before }}
          ARK_POLICY_BASE_BRANCH: \${{ github.base_ref }}
        run: |
          set -euo pipefail
          # Skip drafts inside the step (not a job-level if:) so the status still reports.
          if [ "\${{ github.event.pull_request.draft }}" = "true" ]; then
            echo "ark-check: draft PR — skipping (job still reports success)."
            exit 0
          fi
          BASE_REF="\${ARK_POLICY_BASE_REF:-}"
          if [[ "\$BASE_REF" =~ ^0{40,64}$ ]]; then
            BASE_REF=""
          fi
          if [ "\${{ github.event_name }}" = "pull_request" ]; then
            # Fail closed on PRs: fetch the real base so policy delta is not stale on persistent checkouts.
            if [ -n "\${ARK_POLICY_BASE_BRANCH:-}" ]; then
              git fetch --no-tags origin "\$ARK_POLICY_BASE_BRANCH"
            fi
            if [ -z "\$BASE_REF" ] || ! git cat-file -e "\${BASE_REF}^{commit}" 2>/dev/null; then
              echo "ark-check: policy base ref missing after fetch; fail closed."
              exit 1
            fi
            export ARK_POLICY_BASE_REF="\$BASE_REF"
            ${pm.run} --fail-on-new-smells --base-ref "\$BASE_REF"
          else
            # EH04: first push uses all-zero github.event.before — skip delta smells, keep full merge gate.
            if [ -n "\$BASE_REF" ] && ! git cat-file -e "\${BASE_REF}^{commit}" 2>/dev/null; then
              git fetch --no-tags --depth=1 origin "\$BASE_REF" 2>/dev/null || true
            fi
            if [ -n "\$BASE_REF" ] && git cat-file -e "\${BASE_REF}^{commit}" 2>/dev/null; then
              export ARK_POLICY_BASE_REF="\$BASE_REF"
              ${pm.run} --fail-on-new-smells --base-ref "\$BASE_REF"
            else
              export ARK_POLICY_BASE_REF=""
              ${pm.run}
            fi
          fi
`;
}
