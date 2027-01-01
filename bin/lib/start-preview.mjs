import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  arkCommand,
  buildArchitectureRecommendation,
  evaluateStartShapeConfidenceGate,
  isRootToolConfigRel,
  START_APPLY_REFUSE_FOOTER,
  treeHasArkOrderCandidate,
} from '../ark-shared.mjs';
import { MANAGED_MANIFEST_PATH, recordWithoutHost, unmodifiedPaths } from './managed-record.mjs';
import { withProjectedGovernedCoverage } from './projected-governed-coverage.mjs';
import { classificationScopeSuffix, vacuousContainmentNote } from './product-copy.mjs';
import { ARKORDER_FIRST_CONTACT_NEXT, ARKORDER_ONE_BREATH } from './ark-order-doctor.mjs';
import { resolveFirstStep } from './first-step.mjs';
import {
  instructionRule,
  repositoryTopWorkflow,
  repositoryTopWorkflowNote,
} from './ci-and-commands.mjs';
import { PLANNED_PROJECT_ENV } from './ci-workflow-files.mjs';
import { withoutCompactHost } from './compact-router.mjs';
import { detectDeployPathQuality } from './deploy-path.mjs';
import { inspectArkCiGate } from './gate-files.mjs';
import {
  antigravityHooks,
  claudeSettings,
  codexHooks,
  cursorHooks,
  grokHooks,
} from './hook-templates.mjs';
import {
  removeAntigravityArkHook,
  removeClaudeStyleArkHooks,
  removeCursorArkHook,
} from './hook-merge.mjs';
import { codexPrimaryTable, codexProjectMcpIsValid } from './codex-home.mjs';
import {
  MCP_REGISTRATION_FILES,
  mcpRegistrationFilesFor,
  refreshArkMcpRegistration,
  removeArkMcpRegistration,
} from './mcp-registration.mjs';
import {
  execRunner,
  isHoistedWorkspacePackage,
  localRunnerIsThisVersion,
  pinnedArkgateRunner,
} from './package-manager.mjs';
import { codexRuntimeActivation } from './enforcement-state.mjs';
import { shellQuote } from './start-install-recovery.mjs';

const COMPACT_HOST_TEMPLATES = {
  claude: (root) => [['.claude/settings.json', claudeSettings(root)]],
  grok: (root) => [['.grok/hooks/ark-write-gate.json', grokHooks(root)]],
  antigravity: (root) => [['.agents/hooks.json', antigravityHooks(root)]],
  cursor: (root) => [['.cursor/hooks.json', cursorHooks(root)]],
  codex: (root) => [['.codex/hooks.json', codexHooks(root)]],
  opencode: () => [],
  fx: () => [],
  windsurf: (root) => [['.windsurf/rules/ark.md', instructionRule(root)]],
  cline: (root) => [['.clinerules/ark.md', instructionRule(root)]],
  copilot: (root) => [['.github/copilot-instructions.md', instructionRule(root)]],
  kiro: (root) => [['.kiro/steering/ark.md', instructionRule(root)]],
  roo: (root) => [['.roo/rules/ark.md', instructionRule(root)]],
  continue: (root) => [['.continue/rules/ark.md', instructionRule(root)]],
  gemini: (root) => [['GEMINI.md', instructionRule(root)]],
};

/**
 * Host hook files the installer merges into (keeping user keys). Removal drops only the
 * Ark-owned entries, with the same identity as the merge helper.
 */
const MERGED_HOOK_FILE_REMOVERS = {
  '.claude/settings.json': removeClaudeStyleArkHooks,
  '.codex/hooks.json': removeClaudeStyleArkHooks,
  '.cursor/hooks.json': removeCursorArkHook,
  '.agents/hooks.json': removeAntigravityArkHook,
  '.grok/hooks/ark-write-gate.json': removeClaudeStyleArkHooks,
};

/** Registry files of one host. Older installs also gave Antigravity a `.mcp.json`. */
function mcpFilesOwnedByHost(host) {
  const own = mcpRegistrationFilesFor(new Set([host]));
  return host === 'antigravity' ? ['.mcp.json', ...own] : own;
}

function treeFiles(root) {
  const files = new Map();
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (COPY_SKIPS.has(entry.name)) continue;
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile()) {
        files.set(path.relative(root, absolute).split(path.sep).join('/'), fs.readFileSync(absolute));
      }
    }
  };
  visit(root);
  return files;
}

const COPY_SKIPS = new Set(['.git', 'node_modules', 'dist', 'coverage']);
const skipCopy = (base) => (source) => !path.relative(base, source).split(path.sep).some((part) => COPY_SKIPS.has(part));

/**
 * Copy of the project for the plan. No link of the copy leads out of it: the plan writes through
 * links, for example AGENTS.md to CLAUDE.md, and must not reach a real file.
 * @returns {string[]} links whose target is outside the project; the copy holds the content
 */
function copyProject(root, shadowRoot) {
  // A link keeps its text; by default Node makes it an absolute link to the real target.
  fs.cpSync(root, shadowRoot, { recursive: true, verbatimSymlinks: true, filter: skipCopy(root) });
  const realRoot = fs.realpathSync(root);
  const inside = (file) => file === realRoot || file.startsWith(realRoot + path.sep);
  const outside = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(path.join(shadowRoot, directory), { withFileTypes: true })) {
      const relative = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(relative);
      if (!entry.isSymbolicLink()) continue;
      const link = path.join(shadowRoot, relative);
      const text = fs.readlinkSync(link);
      const source = path.join(realRoot, relative);
      const real = fs.existsSync(source) ? fs.realpathSync(source) : null;
      // A link to nothing: a write through it creates the target.
      if (!real && !path.isAbsolute(text) && inside(path.resolve(path.dirname(source), text))) continue;
      if (real && inside(real)) {
        if (!path.isAbsolute(text)) continue;
        fs.rmSync(link);
        fs.symlinkSync(path.join(shadowRoot, path.relative(realRoot, real)), link, fs.statSync(real).isDirectory() ? 'junction' : 'file');
        continue;
      }
      fs.rmSync(link);
      outside.push(relative.split(path.sep).join('/'));
      // A target that holds this project would copy itself.
      if (real && !realRoot.startsWith(real + path.sep)) {
        fs.cpSync(real, link, { recursive: true, dereference: true, filter: skipCopy(real) });
      }
    }
  };
  visit('');
  return outside;
}

function normalizedContent(content, shadowRoot, root) {
  if (!content) return content;
  const text = content.toString('utf8');
  return text.includes('\u0000') ? content : Buffer.from(text.split(shadowRoot).join(root));
}

function digest(content) {
  return `sha256:${crypto.createHash('sha256').update(content ?? Buffer.alloc(0)).digest('hex')}`;
}

const CODEX_HOOK_TRUST =
  'Codex write hook is configured on disk, not runtime-verified: trust this project in Codex so it loads .codex/hooks.json, then open /hooks and trust each Ark hook (Codex skips a new or changed hook)';

function writeGateOrderGuarantee(tools) {
  const host = typeof tools === 'string' ? tools.trim().toLowerCase() : '';
  if (host === 'opencode' || host === 'fx') {
    return 'Write gate: none on this host (it has no write hook). Run the CLI check after edits; required CI is the merge line.';
  }
  if (['claude', 'grok', 'antigravity', 'cursor', 'codex'].includes(host)) {
    return 'Write gate: host pre-hook. Required CI is the merge line.';
  }
  return 'Write gate: host pre-hook when the host has one, else the CLI check. Required CI is the merge line.';
}

function change(pathname, before, after) {
  return {
    path: pathname,
    action: !before ? 'create' : !after ? 'delete' : 'edit',
    beforeHash: before ? digest(before) : null,
    afterHash: after ? digest(after) : null,
    beforeBase64: before ? before.toString('base64') : null,
    afterBase64: after ? after.toString('base64') : null,
  };
}

/** Compact start budget. arkrules/ and the install record count toward bytes, not gate files. */
export function setupBudget(changes) {
  const generatedChanges = changes.filter((item) => item.path !== 'package.json');
  const gateChanges = generatedChanges.filter(
    (item) => !item.path.startsWith('arkrules/') && item.path !== MANAGED_MANIFEST_PATH
  );
  const arkrulesFiles = generatedChanges.filter((item) => item.path.startsWith('arkrules/')).length;
  const bytes = generatedChanges.reduce(
    (total, item) => total + (item.afterBase64 ? Buffer.from(item.afterBase64, 'base64').length : 0),
    0
  );
  const maxFiles = 8;
  const maxBytes = 32 * 1024;
  return {
    files: generatedChanges.length,
    gateFiles: gateChanges.length,
    arkrulesFiles,
    bytes,
    maxFiles,
    maxBytes,
    ok: gateChanges.length <= maxFiles && bytes < maxBytes,
  };
}

/** One next write when compact start is the wrong size. `--force` does not unlock. */
const START_SETUP_BUDGET_NEXT = 'arkgate-check --init';

function formatSetupKb(bytes) {
  return `${Math.max(1, Math.round(Number(bytes) / 1024))} KB`;
}

/**
 * Compact-start size lock. `--force` unlocks coverage/shape only — never this.
 * @param {object|null|undefined} setupBudget
 * @param {{ force?: boolean }} [options]
 */
export function evaluateStartSetupBudgetGate(setupBudget, { force = false } = {}) {
  if (!setupBudget || setupBudget.ok) {
    return { ok: true, forceIgnored: Boolean(force) };
  }
  const reasons = [];
  const maxFiles = setupBudget.maxFiles ?? 8;
  const maxBytes = setupBudget.maxBytes ?? 32 * 1024;
  const gateFiles =
    typeof setupBudget.gateFiles === 'number' ? setupBudget.gateFiles : setupBudget.files;
  if (typeof gateFiles === 'number' && gateFiles > maxFiles) {
    reasons.push(`${gateFiles} gate files (max ${maxFiles})`);
  }
  if (typeof setupBudget.bytes === 'number' && setupBudget.bytes >= maxBytes) {
    reasons.push(`${formatSetupKb(setupBudget.bytes)} (max ${formatSetupKb(maxBytes)})`);
  }
  if (reasons.length === 0) {
    reasons.push('the planned write is larger than compact start allows');
  }
  return {
    ok: false,
    reasons,
    nextAction: START_SETUP_BUDGET_NEXT,
    forceBypasses: false,
    setupBudget,
  };
}

/**
 * Human refuse / preview warning. Avoids the first-run phrase "Compact setup budget".
 * @param {object|null|undefined} setupBudget
 * @param {{ applying?: boolean }} [options]
 */
export function formatStartSetupBudgetRefuse(setupBudget, { applying = true } = {}) {
  const gate = evaluateStartSetupBudgetGate(setupBudget);
  if (gate.ok) return '';
  const facts = gate.reasons.map((reason) => `  • ${reason}`).join('\n');
  const next = `--force does not unlock this. Next: ${gate.nextAction}`;
  if (applying) {
    return `Refusing ark start --apply: this plan is too big for compact start.\n${facts}\n${next}`;
  }
  return `This plan is too big for compact start.\n${facts}\nApply will refuse. ${next}`;
}

/** Apply-path emit: JSON envelope or human refuse. Call before any “writing…” copy. */
export function emitStartSetupBudgetRefuse(preview, json) {
  const gate = evaluateStartSetupBudgetGate(preview.setupBudget);
  if (json) {
    console.log(
      JSON.stringify({ ok: false, error: 'start-setup-budget-gate', ...gate, preview }, null, 2)
    );
    return;
  }
  console.error(formatStartSetupBudgetRefuse(preview.setupBudget, { applying: true }));
}

/** `arkgate start …` for the arkgate version that made this preview, and for the same project. */
function startCommand(root, flags) {
  const here = path.resolve(root) === process.cwd();
  const runner = here && localRunnerIsThisVersion(root) ? execRunner(root) : pinnedArkgateRunner();
  return [`${runner} arkgate start`, ...(here ? [] : [`--root ${shellQuote(root)}`]), ...flags].join(' ');
}

/** `ark-check …` that reads the project at `root`, also when the user is in another directory. */
export function projectCheckCommand(root, flags) {
  if (fs.realpathSync(root) === process.cwd()) return arkCommand(root, 'ark-check', flags);
  const rest = flags.replace('--root . ', '');
  return `${pinnedArkgateRunner()} ark-check --root ${shellQuote(root)} ${rest}`;
}

/** The command that applies the plan of this preview: same project, host, and shape. */
function applyCommand(args) {
  return startCommand(args.root, [
    '--apply',
    ...[
      ['--remove-host', args.removeHost],
      ['--tools', args.tools],
      ['--require-write-hook', args.requireWriteHook],
      ['--archetype', args.archetype],
      ['--preset', args.preset],
    ].flatMap(([flag, value]) => (value ? [`${flag} ${shellQuote(value)}`] : [])),
    ...(args.withMcp ? ['--with-mcp'] : []),
    ...(args.install === false ? ['--no-install'] : []),
    ...(args.force ? ['--force'] : []),
    ...(args.strict ? [] : ['--no-strict']),
  ]);
}

function commands(root, args, helpers) {
  const result = [];
  // Default install=true: surface the package pin/install command unless --no-install.
  if (args.install !== false && fs.existsSync(path.join(root, 'package.json'))) {
    const [command, commandArgs] = helpers.packageInstallArgv(root, `^${helpers.cliVersion()}`);
    result.push(`${command} ${commandArgs.join(' ')}`);
  }
  result.push(arkCommand(root, 'ark-check', '--init'));
  const host = `${args.tools ? ` --tools ${args.tools}` : ''}${args.withMcp ? ' --with-mcp' : ''}`;
  result.push(arkCommand(root, 'ark-check', `--install-agent-gates --compact${host}`));
  result.push(arkCommand(root, 'ark-check', '--plan --json'));
  result.push(arkCommand(root, 'ark-check', '--coverage --json'));
  return result;
}

function startPreviewApplyWillRefuse(preview) {
  if (preview?.setupBudget?.ok === false) return false;
  const analysis = preview?.analysis;
  const totalFiles = preview?.projectedCoverage?.totalFiles;
  const configOnDisk =
    typeof preview?.root === 'string' &&
    preview.root.length > 0 &&
    fs.existsSync(path.join(preview.root, 'ark.config.json'));
  const gate = evaluateStartShapeConfidenceGate({
    confidence: analysis?.confidence,
    projectedCoveragePercent: preview?.projectedCoverage?.percent,
    totalFiles: typeof totalFiles === 'number' ? totalFiles : undefined,
    explicitShape: analysis?.explicitShape === true || preview?.shapeLocked === true || configOnDisk,
    force: preview?.force === true,
  });
  return gate.ok === false;
}

/**
 * @param {object} preview
 * @param {{ applying?: boolean }} [options] when applying=true, do not claim “no files were changed”
 */
export function renderStartPreview(preview, options = {}) {
  const applying = options.applying === true;
  const budgetOk = preview.setupBudget?.ok !== false;
  if (applying) {
    console.log(
      preview.changes.length === 0
        ? 'Ark start apply — reviewing plan (no mutations pending).'
        : `Ark start apply — writing ${preview.changes.length} planned mutation(s).`
    );
  } else {
    console.log('Ark start preview — no files were changed.');
  }
  if (!applying) {
    if (!budgetOk) {
      console.log(formatStartSetupBudgetRefuse(preview.setupBudget, { applying: false }));
    } else {
      const lead = resolveFirstStep({
        configPresent: true,
        applyWillRefuse: startPreviewApplyWillRefuse(preview),
        justRan: 'arkgate start --apply',
      });
      console.log(lead ?? `Apply this plan with: ${preview.applyCommand ?? startCommand(preview.root ?? process.cwd(), ['--apply'])}`);
    }
  }
  if (preview.analysis) {
    console.log(`Your project looks like: ${preview.analysis.label}.`);
  }
  console.log(applying ? 'Files create/edit/delete:' : 'Files to create/edit/delete:');
  if (preview.changes.length === 0) console.log('  (none)');
  for (const change of preview.changes) {
    console.log(`  ${change.action.padEnd(6)} ${change.path}`);
  }
  if (!applying) {
    console.log('Setup: install package + host gates (see --json).');
    console.log(
      preview.ciWorkflow
        ? `Preview does not write. Apply prints the CI workflow to save as ${preview.ciWorkflow.path} at the repository top.`
        : 'Preview does not write. Apply installs CI.'
    );
    console.log('Optional extras stay off. This start is layers only — they stop bad imports.');
    if (preview.arkOrderCandidate === true) {
      console.log(ARKORDER_ONE_BREATH);
      console.log(ARKORDER_FIRST_CONTACT_NEXT);
    }
    console.log(START_APPLY_REFUSE_FOOTER);
  }
  if (preview.runtimeActivation?.configuredOnDisk === true) {
    console.log('Host: the Codex MCP server is configured but not verified yet. Restart Codex, then confirm this project.');
  }
  if ((preview.hostGuarantees || []).includes(CODEX_HOOK_TRUST)) console.log(CODEX_HOOK_TRUST);
  const writeGateOrder = (preview.hostGuarantees || []).find((line) =>
    String(line).startsWith('Write gate:')
  );
  if (writeGateOrder) console.log(writeGateOrder);
  if (preview.unresolvedDecisions.length > 0) {
    console.log('Unresolved decisions:');
    for (const decision of preview.unresolvedDecisions) console.log(`  ${decision}`);
  }
  if (applying) {
    const percent = preview.projectedCoverage?.percent;
    if (preview.claimedClean === false) {
      console.log('The first check would fail. Projected coverage is not a clean result.');
      if (preview.firstCheck?.arkCreated?.length > 0) {
        for (const row of preview.firstCheck.arkCreated) {
          console.log(`  ${row.ruleId}  ${row.file}`);
        }
      } else if (Number.isInteger(preview.firstCheck?.violationCount)) {
        console.log(
          `  ${preview.firstCheck.violationCount} finding(s) the generated contract already reports on this tree.`
        );
      }
    } else if (percent != null) {
      const note = preview.containmentNote;
      const scope = preview.projectedCoverage?.scopeLine;
      const scopeText = scope ? `. ${scope}` : '';
      console.log(
        note
          ? `${note} — not full governance (${percent}% of in-scope files classified)${scopeText}`
          : `Projected governed coverage: ${percent}%${scopeText}`
      );
    }
    const verified = (preview.hostGuarantees || []).find((line) =>
      String(line).startsWith('Hard-write hook verified')
    );
    if (verified) console.log(verified);
    if (preview.ciWorkflow) console.log(`\n${repositoryTopWorkflowNote(preview.ciWorkflow)}`);
  } else {
    console.log('Review complete file contents with --json.');
  }
}

export function applyStartPreview(root, preview) {
  if (!evaluateStartSetupBudgetGate(preview.setupBudget).ok) {
    throw new Error(formatStartSetupBudgetRefuse(preview.setupBudget, { applying: true }));
  }
  for (const change of preview.changes) {
    const target = path.join(root, change.path);
    const current = fs.existsSync(target) ? fs.readFileSync(target) : null;
    const currentHash = current ? digest(current) : null;
    if (currentHash !== change.beforeHash) {
      throw new Error(`Refusing to apply stale preview: ${change.path} changed after planning.`);
    }
    if (change.action === 'delete') {
      fs.rmSync(target, { force: true });
      continue;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.from(change.afterBase64, 'base64'));
  }
}

function planHostRemoval(args) {
  const host = args.removeHost;
  const templateFactory = COMPACT_HOST_TEMPLATES[host];
  if (!templateFactory) throw new Error(`Unknown compact host: ${host}.`);
  const changes = [];
  const unresolvedDecisions = [];
  const unmodified = unmodifiedPaths(args.root);
  for (const [relativePath, expected] of templateFactory(args.root)) {
    const target = path.join(args.root, relativePath);
    if (!fs.existsSync(target)) continue;
    const before = fs.readFileSync(target);
    // Generated by another version or for another runner, and not edited since.
    if (unmodified.has(relativePath)) {
      changes.push(change(relativePath, before, null));
      continue;
    }
    const remover = MERGED_HOOK_FILE_REMOVERS[relativePath];
    if (remover && before.toString('utf8') !== expected) {
      const removal = remover(before.toString('utf8'), expected);
      if (removal.status === 'removed') {
        changes.push(
          change(relativePath, before, removal.text == null ? null : Buffer.from(removal.text))
        );
      } else if (removal.status === 'customized') {
        unresolvedDecisions.push(
          `${relativePath}: the Ark hook entry was customized and was left untouched.`
        );
      } else if (removal.status === 'unreadable') {
        unresolvedDecisions.push(`${relativePath} is not readable JSON and was left untouched.`);
      }
      continue;
    }
    if (before.toString('utf8') !== expected) {
      unresolvedDecisions.push(`${relativePath} was customized and was left untouched.`);
      continue;
    }
    changes.push(change(relativePath, before, null));
  }

  const mcpFiles = mcpFilesOwnedByHost(host);
  for (const relativePath of mcpFiles) {
    const target = path.join(args.root, relativePath);
    if (!fs.existsSync(target)) continue;
    const before = fs.readFileSync(target);
    const removal = removeArkMcpRegistration(relativePath, before.toString('utf8'), args.root);
    if (removal.status === 'removed') {
      changes.push(
        change(relativePath, before, removal.text == null ? null : Buffer.from(removal.text))
      );
    } else if (removal.status === 'customized') {
      unresolvedDecisions.push(`${relativePath}: the Ark MCP server was customized and was left untouched.`);
    }
  }

  const agentsPath = path.join(args.root, 'AGENTS.md');
  if (fs.existsSync(agentsPath)) {
    const before = fs.readFileSync(agentsPath);
    const after = withoutCompactHost(before.toString('utf8'), args.root, host);
    if (after !== null) changes.push(change('AGENTS.md', before, Buffer.from(after)));
    else {
      unresolvedDecisions.push(
        `AGENTS.md is not the compact router of ${host} and was left untouched.`
      );
    }
  }

  const recordPath = path.join(args.root, MANAGED_MANIFEST_PATH);
  const record = recordWithoutHost(
    args.root,
    host,
    new Map(
      changes.map((item) => [
        item.path,
        item.afterBase64 === null ? null : Buffer.from(item.afterBase64, 'base64').toString('utf8'),
      ])
    )
  );
  if (record !== null) {
    changes.push(change(MANAGED_MANIFEST_PATH, fs.readFileSync(recordPath), Buffer.from(record)));
  }

  const codexConfig = changes.find((item) => item.path === '.codex/config.toml');
  const runtimeActivation =
    host === 'codex' && codexConfig
      ? codexRuntimeActivation({
          configuredOnDisk: codexProjectMcpIsValid(
            Buffer.from(codexConfig.afterBase64 ?? '', 'base64').toString('utf8'),
            args.root
          ),
          restartRequired: true,
        })
      : null;

  return {
    version: 1,
    root: args.root,
    readOnly: true,
    mode: 'remove-host',
    host,
    analysis: null,
    projectedCoverage: { percent: null, classifiedFiles: 0, totalFiles: 0 },
    changes,
    setupBudget: setupBudget(changes),
    applyCommand: applyCommand(args),
    commands: [
      startCommand(args.root, [
        `--tools ${host}`,
        ...(changes.some((item) => mcpFiles.includes(item.path)) ? ['--with-mcp'] : []),
        '--apply',
      ]),
    ],
    hostGuarantees: ['host removal is limited to Ark-owned compact artifacts', 'restore with the displayed --tools command'],
    unresolvedDecisions,
    ...(runtimeActivation ? { runtimeActivation } : {}),
  };
}

export async function planStart(args, helpers) {
  if (args.removeHost) return planHostRemoval(args);
  const root = args.root;
  const before = treeFiles(root);
  let recommendation = null;
  // Wire --archetype / --preset into the plan so apply locks the chosen shape (not just recommend).
  if (args.archetype || args.preset) {
    recommendation = {
      archetype: args.archetype || args.preset,
      label: args.archetype
        ? `explicit archetype ${args.archetype}`
        : `explicit preset ${args.preset}`,
      confidence: 1,
      mature: false,
      explicitShape: true,
      preset: args.preset || null,
    };
  } else {
    try {
      const rec = withProjectedGovernedCoverage(buildArchitectureRecommendation(root), root);
      recommendation = {
        archetype: rec.archetype,
        label: rec.label,
        confidence: rec.confidence,
        mature: rec.mature,
        projectedGovernedCoverage: rec.signals?.projectedGovernedCoverage,
      };
    } catch {
      recommendation = null;
    }
  }
  const shadowRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-start-preview-'));
  // Every process below plans for the project that this copy stands for.
  process.env[PLANNED_PROJECT_ENV] = JSON.stringify([shadowRoot, path.resolve(root)]);
  try {
    const outside = copyProject(root, shadowRoot);
    const childArgs = ['start', '--root', shadowRoot, '--internal-apply', '--skip-package-manager'];
    if (args.yes) childArgs.push('--yes');
    if (args.force) childArgs.push('--force');
    if (!args.strict) childArgs.push('--no-strict');
    // Propagate install intent into the shadow plan so package.json pin is in the diff by default.
    if (args.install === false) childArgs.push('--no-install');
    else childArgs.push('--install');
    if (args.tools) childArgs.push('--tools', args.tools);
    if (args.withMcp) childArgs.push('--with-mcp');
    if (args.requireWriteHook) childArgs.push('--require-write-hook', args.requireWriteHook);
    // Lock archetype/preset into the shadow apply so the plan matches the gate bypass.
    if (args.archetype) childArgs.push('--archetype', args.archetype);
    if (args.preset) childArgs.push('--preset', args.preset);
    const planned = spawnSync(process.execPath, [helpers.cliPath, ...childArgs], {
      cwd: shadowRoot,
      encoding: 'utf8',
      stdio: 'pipe',
      maxBuffer: 64 * 1024 * 1024,
    });
    if ((planned.status ?? 1) !== 0) {
      throw new Error(`Unable to produce a safe start plan (exit ${planned.status ?? 1}): ${planned.error?.message ?? (planned.stderr || planned.stdout)}`.trim());
    }
    const coverageRun = spawnSync(process.execPath, [helpers.arkCheck, '--root', shadowRoot, '--config', 'ark.config.json', '--coverage', '--json'], { cwd: shadowRoot, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
    let coverage = {};
    try {
      coverage = JSON.parse(coverageRun.stdout || '{}').coverage || {};
    } catch {
      coverage = {};
    }
    const afterRaw = treeFiles(shadowRoot);
    // After the snapshot: a check that writes cache files must not become a planned mutation.
    const firstCheck = observeShadowFirstCheck(shadowRoot, helpers);
    const after = new Map([...afterRaw].map(([file, content]) => [file, normalizedContent(content, shadowRoot, root)]));
    if (isHoistedWorkspacePackage(root)) refreshRegistrationsForProject(before, after, root);
    const changes = [];
    const linkedAway = new Set();
    for (const file of [...new Set([...before.keys(), ...after.keys()])].sort()) {
      const link = outside.find((name) => file === name || file.startsWith(`${name}/`));
      if (link !== undefined) {
        const real = path.join(root, file);
        const now = fs.existsSync(real) ? fs.readFileSync(real) : undefined;
        if (!now?.equals(after.get(file) ?? Buffer.alloc(0))) linkedAway.add(link);
        continue;
      }
      const oldContent = before.get(file);
      const newContent = after.get(file);
      if ((oldContent && newContent && oldContent.equals(newContent)) || (!oldContent && !newContent)) continue;
      changes.push(change(file, oldContent, newContent));
    }
    const percent = coverage.governed?.percent ?? null;
    const containmentNote =
      typeof percent === 'number' && percent >= 80 ? vacuousContainmentNote(coverage) : null;
    const scopeLine = classificationScopeSuffix(coverage);
    const ciWorkflow = inspectArkCiGate(root).present
      ? null
      : repositoryTopWorkflow(shadowRoot, detectDeployPathQuality(shadowRoot));
    const codexSelected = args.tools === 'codex';
    const codexConfig = after.get('.codex/config.toml')?.toString('utf8');
    const runtimeActivation =
      codexSelected && codexPrimaryTable(codexConfig)
        ? codexRuntimeActivation({
            configuredOnDisk: codexProjectMcpIsValid(codexConfig, root),
            restartRequired: true,
          })
        : null;
    return annotateApplyHonesty({
      version: 1,
      root,
      readOnly: true,
      analysis: recommendation,
      projectedCoverage: {
        percent,
        classifiedFiles: coverage.governed?.classifiedFiles ?? 0,
        totalFiles: coverage.governed?.totalFiles ?? coverage.totalFiles ?? 0,
        ...(scopeLine ? { scopeLine } : {}),
      },
      ...(containmentNote ? { containmentNote } : {}),
      changes,
      ...(ciWorkflow ? { ciWorkflow } : {}),
      setupBudget: setupBudget(changes),
      applyCommand: applyCommand(args),
      commands: commands(root, args, helpers),
      hostGuarantees: [
        args.requireWriteHook
          ? `Hard-write hook verified for ${args.requireWriteHook}`
          : ciWorkflow
            ? `no CI merge gate yet: add ${ciWorkflow.path} at the repository top`
            : 'shared CI merge gate will be installed',
        writeGateOrderGuarantee(args.tools),
        'preview phase performs no writes in the target project',
        'apply writes the exact bytes identified by each afterHash',
        ...(codexSelected ? [CODEX_HOOK_TRUST] : []),
        ...(runtimeActivation
          ? [
              'Codex MCP is configured on disk, not runtime-verified',
              'restart Codex and match ark_identity expectedRoot before trusting MCP verdicts',
            ]
          : []),
      ],
      unresolvedDecisions: [
        ...(percent !== null && percent < 90 ? [`Projected governed coverage is ${percent}%; review unclassified files before treating the contract as complete.`] : []),
        ...[...linkedAway].map((file) => `${file} is a link to a place outside this project, so Ark does not write there. Replace it with a real file, or add the Ark text yourself.`),
      ],
      force: args.force === true,
      shapeLocked:
        Boolean(args.archetype || args.preset || args.force) ||
        fs.existsSync(path.join(root, 'ark.config.json')),
      arkOrderCandidate: treeHasArkOrderCandidate(root),
      ...(runtimeActivation ? { runtimeActivation } : {}),
    }, firstCheck);
  } finally {
    delete process.env[PLANNED_PROJECT_ENV];
    fs.rmSync(shadowRoot, { recursive: true, force: true });
  }
}

/**
 * The shadow copy has no parent workspace, so it plans a launcher inside the package while
 * arkgate is hoisted above it. Plan each registration this run writes for the real project.
 */
function refreshRegistrationsForProject(before, after, root) {
  for (const relativePath of MCP_REGISTRATION_FILES) {
    const planned = after.get(relativePath);
    if (!planned || before.get(relativePath)?.equals(planned)) continue;
    const text = refreshArkMcpRegistration(relativePath, planned.toString('utf8'), root, {
      keepNodeLauncher: false,
    });
    after.set(relativePath, Buffer.from(text));
  }
}

/**
 * The shadow check's violations on root tool configs. Those are Ark-created:
 * the plan placed a Rollup/Vite/ESLint config in a governed layer (#376).
 * A check that did not exit with JSON does not invent a failure.
 */
function observeShadowFirstCheck(shadowRoot, helpers) {
  if (!helpers?.arkCheck || !fs.existsSync(path.join(shadowRoot, 'ark.config.json'))) {
    return { ok: null, arkCreated: [] };
  }
  const run = spawnSync(
    process.execPath,
    [helpers.arkCheck, '--root', shadowRoot, '--config', 'ark.config.json', '--json', '--no-cache'],
    {
      cwd: shadowRoot,
      encoding: 'utf8',
      maxBuffer: 512 * 1024 * 1024,
      timeout: 120_000,
    }
  );
  if (run.error || run.status === null) return { ok: null, arkCreated: [] };
  let parsed = {};
  try {
    parsed = JSON.parse(run.stdout || '{}');
  } catch {
    return { ok: null, arkCreated: [] };
  }
  const violations = Array.isArray(parsed.violations) ? parsed.violations : [];
  const arkCreated = violations
    .filter((row) => isRootToolConfigRel(row?.file))
    .map((row) => ({
      file: String(row.file),
      ruleId: String(row.ruleId ?? ''),
      message: String(row.message ?? ''),
    }));
  return { ok: run.status === 0 && parsed.ok === true, arkCreated, violationCount: violations.length };
}

/**
 * Apply may write the plan and still must not call coverage a clean result when
 * the first check would fail — on a root tool config Ark placed in a layer, or on
 * any other finding the generated contract already has on this tree (#387: bun
 * dogfood showed 440 self-made violations under `claimedClean: true`).
 */
export function annotateApplyHonesty(preview, firstCheck) {
  const arkCreated = Array.isArray(firstCheck?.arkCreated) ? firstCheck.arkCreated : [];
  const claimedClean = arkCreated.length === 0 && firstCheck?.ok !== false;
  const unresolvedDecisions = [...(preview?.unresolvedDecisions ?? [])];
  if (arkCreated.length > 0) {
    const names = arkCreated.map((row) => `${row.file} (${row.ruleId})`).join(', ');
    unresolvedDecisions.push(
      `The first check would fail on ${names}. A root tool config was placed in a governed layer. Projected coverage is not a clean result.`
    );
  } else if (firstCheck?.ok === false) {
    // #387: findings the init contract already carries that Ark did not place —
    // name the count instead of calling the day-one result clean.
    const count = Number.isInteger(firstCheck?.violationCount) ? firstCheck.violationCount : null;
    unresolvedDecisions.push(
      count != null
        ? `The first check would fail with ${count} finding(s) the generated contract already reports on this tree. Projected coverage is not a clean result.`
        : 'The first check would fail on the generated contract. Projected coverage is not a clean result.'
    );
  }
  return {
    ...preview,
    firstCheck: {
      ok: firstCheck?.ok ?? null,
      arkCreated,
      violationCount: firstCheck?.violationCount ?? null,
    },
    claimedClean,
    unresolvedDecisions,
  };
}
