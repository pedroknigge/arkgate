#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline/promises';
import {
  arkCommand,
  buildArchitectureRecommendation,
  evaluateStartShapeConfidenceGate,
  resolveIncludeRoots,
  detectTsPackageRoots,
  resolveStartInitPreset,
  INIT_WIZARD_CHOICES,
  isValidArchetypeId,
  mapWizardChoiceToArchetype,
  packageInstallArgv,
  resolveArchetypePreset,
  resolveOperatingMode,
  shouldSkipArkgateInstall,
} from './ark-shared.mjs';
import { FALSE_GREEN_GAP_ID } from './lib/field-install.mjs';
import { startApplyNextLine } from './lib/analysis-completeness.mjs';

export { ensureProjectArkgateDependency };
import { validateHardWriteRequest } from './lib/enforcement-profiles.mjs';
import {
  applyStartPreview,
  emitStartSetupBudgetRefuse,
  evaluateStartSetupBudgetGate,
  planStart,
  projectCheckCommand,
  renderStartPreview,
} from './lib/start-preview.mjs';
import {
  ensureProjectArkgateDependency,
  formatStartPackageInstallFailure,
  pinArkgateForSetup,
  runStartPackageInstall,
} from './lib/start-install-recovery.mjs';
import { runUpgradeCommand } from './lib/upgrade-command.mjs';
import { detectActiveAgentHost } from './lib/skill-install.mjs';
import { loadArkConfigContract } from './lib/config-contract.mjs';
import { loadTypeScript } from './lib/typescript-host.mjs';
import {
  prepareChangeFromRoot,
  readChangeMapFile,
  readChangeSetFile,
  renderChangePreflight,
} from './lib/prepare-change.mjs';
import { runStatusCommand } from './lib/status-command.mjs';
import { runSkillsCommand } from './lib/skills-command.mjs';
import { runAgentProjectionCommand } from './lib/agent-projection-command.mjs';
import { setupUsage, setupUsageAll, upgradeUsage } from './lib/first-run-help.mjs';
import { runUpstreamReportCommand } from './lib/upstream-report.mjs';
import {
  dashboardHelp,
  isMcpCommand,
  isPassthroughCommand,
  runDashboard,
  runMcp,
  withDashboardHelp,
} from './lib/passthrough-commands.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const arkCheck = path.join(here, 'ark-check.mjs');
/**
 * Day-zero architecture picture: freeze origin under `.ark/reports/` as soon as
 * `ark.config.json` exists — **before** agent docs, skills, CI templates, or cleanups.
 * Idempotent: origin is written only once (`--report` archive semantics).
 */
/**
 * Day-zero HTML lives under `.ark/reports/`, never as a stray root artifact. The report
 * writer appends an `.ark/` rule only to an existing `.gitignore` (EH03); a fresh project
 * without one still sees `.ark/` as untracked.
 */
const DAY_ZERO_REPORT_PATH = path.join('.ark', 'reports', 'latest.html');

function freezeDayZeroOrigin(root) {
  const configPath = path.join(root, 'ark.config.json');
  if (!fs.existsSync(configPath)) {
    console.log(
      `  Skip origin freeze — no ark.config.json yet. After init: ${arkCommand(root, 'ark-check', '--report .ark/reports/latest.html')}`
    );
    return;
  }
  const originJson = path.join(root, '.ark', 'reports', 'origin.json');
  const already = fs.existsSync(originJson);
  console.log(
    already
      ? 'Architecture origin already frozen (.ark/reports/origin.*) — leaving it untouched.'
      : 'Freezing day-zero architecture picture (origin) before agent docs / gates…'
  );
  runArkCheck(
    ['--root', root, '--config', 'ark.config.json', '--report', DAY_ZERO_REPORT_PATH],
    { cwd: root }
  );
}

/** Commands that read a non-default contract file via --config. */
const CONFIG_FLAG_COMMANDS = new Set(['preflight', 'status', 'agents-md', 'agent-projection']);

export function parseArgs(argv) {
  const args = {
    command: undefined,
    root: process.cwd(),
    config: 'ark.config.json',
    yes: false,
    force: false,
    strict: true,
    install: true,
    installExplicit: false,
    apply: false,
    acceptConflicts: false,
    refreshSkills: false,
    planDigest: undefined,
    json: false,
    internalApply: false,
    skipPackageManager: false,
    removeHost: undefined,
    requireWriteHook: undefined,
    expectedRoot: undefined,
    expectedProjectId: undefined,
    baseline: undefined,
    write: false,
    check: false,
    stdout: false,
    help: false,
    all: false,
    version: false,
    passthrough: [],
  };

  const requireValue = (flag, index) => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('-')) {
      throw new Error(`Missing value for ${flag}. Run arkgate --help for usage.`);
    }
    return value;
  };

  // Scan from the first user token (index 2) so a leading flag like `ark --help` is
  // recognized: the command is the first NON-dash argument, not blindly argv[2].
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') args.root = path.resolve(requireValue(arg, i++));
    else if (arg === '--yes' || arg === '-y') args.yes = true;
    else if (arg === '--force') args.force = true;
    else if (arg === '--with-mcp') args.withMcp = true;
    else if (arg === '--no-strict') args.strict = false;
    else if (arg === '--baseline') {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('-')) {
        args.baseline = next;
        i += 1;
      } else {
        args.baseline = '.ark-baseline.json';
      }
    }
    else if (arg === '--install') {
      args.install = true;
      args.installExplicit = true;
    }
    else if (arg === '--no-install') {
      args.install = false;
      args.installExplicit = true;
    }
    else if (arg === '--apply') args.apply = true;
    else if (arg === '--accept-conflicts') args.acceptConflicts = true;
    else if (arg === '--refresh-skills') args.refreshSkills = true;
    else if (arg === '--accept-path') args.acceptPaths = requireValue(arg, i++);
    else if (arg === '--plan-digest') args.planDigest = requireValue(arg, i++);
    else if (['--json', '--verbose', '--write', '--check', '--stdout', '--all'].includes(arg)) args[arg.slice(2)] = true;
    else if (arg === '--internal-apply') args.internalApply = true;
    else if (arg === '--skip-package-manager') args.skipPackageManager = true;
    else if (arg === '--remove-host') args.removeHost = requireValue(arg, i++).trim().toLowerCase();
    else if (arg === '--preset') args.preset = requireValue(arg, i++);
    else if (arg === '--config') args.config = requireValue(arg, i++);
    else if (arg === '--changes') args.changes = requireValue(arg, i++);
    else if (arg === '--change-map') args.changeMap = requireValue(arg, i++);
    else if (arg === '--manifest') args.manifest = requireValue(arg, i++);
    else if (arg === '--tsconfig') args.tsconfig = requireValue(arg, i++);
    else if (arg === '--archetype') args.archetype = requireValue(arg, i++);
    else if (arg === '--tools') args.tools = requireValue(arg, i++);
    else if (arg === '--require-write-hook') {
      args.requireWriteHook = requireValue(arg, i++).trim().toLowerCase();
    }
    else if (arg === '--expected-root') args.expectedRoot = path.resolve(requireValue(arg, i++));
    else if (arg === '--expected-project-id') args.expectedProjectId = requireValue(arg, i++);
    else if (arg === '--vs') args.vs = requireValue(arg, i++);
    else if (arg === '--help' || arg === '-h' || arg === 'help') args.help = true;
    else if (arg === '--version' || arg === '-V') args.version = true;
    else if (!arg.startsWith('-') && args.command === undefined) {
      args.command = arg;
      // dashboard / report / mcp own their flags; pass the rest through untouched.
      if (isPassthroughCommand(arg)) {
        args.passthrough = argv.slice(i + 1);
        break;
      }
    }
    else throw new Error(`Unknown argument: ${arg}. Run arkgate --help for usage.`);
  }

  return args;
}

function cliVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** The check JSON of a large repo passes the 1 MB default of spawnSync. */
const CHECK_JSON_MAX_BUFFER = 512 * 1024 * 1024;

function runArkCheck(args, options = {}) {
  const result = spawnSync(process.execPath, [arkCheck, ...args], {
    cwd: options.cwd,
    stdio: options.stdio ?? 'inherit',
    encoding: 'utf8',
    maxBuffer: CHECK_JSON_MAX_BUFFER,
  });
  if (result.error) console.error(`ark-check did not complete: ${result.error.message}`);
  return result.status ?? 1;
}

function gateInstallArgs(args) {
  return [
    '--root', args.root, '--install-agent-gates',
    ...(args.tools ? ['--tools', args.tools] : []),
    ...(args.requireWriteHook ? ['--require-write-hook', args.requireWriteHook] : []),
    ...(args.withMcp ? ['--with-mcp'] : []),
    ...(args.force ? ['--force'] : []),
  ];
}

function isInteractiveTty() {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

async function resolveStartHost(args) {
  if (args.tools || args.removeHost) return args.tools;
  const active = detectActiveAgentHost();
  if (!isInteractiveTty() || args.yes) return active ?? undefined;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (
      await rl.question(
        `Which agent should receive Ark's compact router? [${active ?? 'skip for now'}] `
      )
    )
      .trim()
      .toLowerCase();
    return answer || active || undefined;
  } finally {
    rl.close();
  }
}

/**
 * True when prompts should be skipped and guided defaults applied.
 * Agents typically have no TTY — never call readline on a null interface.
 */
export function shouldUseNonInteractiveDefaults(args, tty = isInteractiveTty()) {
  return Boolean(args?.yes || !tty);
}

async function askYesNo(rl, question, defaultYes = true) {
  if (!rl) {
    // Defensive: non-TTY callers must not reach here; return the default rather than throw.
    return defaultYes;
  }
  const suffix = defaultYes ? ' [Y/n] ' : ' [y/N] ';
  const answer = (await rl.question(`${question}${suffix}`)).trim().toLowerCase();
  if (!answer) return defaultYes;
  return answer === 'y' || answer === 'yes';
}

async function resolveArchetypeInteractive(rl, root) {
  console.log('');
  console.log('What are you building? (application shape — not a framework name)');
  for (const choice of INIT_WIZARD_CHOICES) {
    console.log(`  ${choice.key}. ${choice.label}`);
  }
  const answer = (await rl.question('Choose 1–8 [8]: ')).trim() || '8';
  const mapped = mapWizardChoiceToArchetype(answer);
  if (!mapped) {
    console.log('Unrecognized choice — analyzing the repo instead.');
    return resolveArchetypeFromRecommend(root);
  }
  if (mapped === 'auto') {
    return resolveArchetypeFromRecommend(root);
  }
  return mapped;
}

function resolveArchetypeFromRecommend(root) {
  const rec = buildArchitectureRecommendation(root);
  console.log(`Suggested shape: ${rec.archetype} — ${rec.label} (confidence ${rec.confidence})`);
  return rec.archetype;
}

function resolveInitPreset(args) {
  if (args.preset) return { preset: args.preset, archetype: args.archetype };
  if (args.archetype) {
    if (!isValidArchetypeId(args.archetype)) {
      throw new Error(
        `Unknown archetype "${args.archetype}". Run ark-check --recommend to see a suggested shape.`
      );
    }
    const resolved = resolveArchetypePreset(args.archetype);
    return { preset: resolved.preset, archetype: resolved.archetype, label: resolved.label };
  }
  return null;
}

async function init(args) {
  const root = args.root;
  const configPath = path.join(root, 'ark.config.json');
  const nonInteractive = shouldUseNonInteractiveDefaults(args);
  const interactive = !nonInteractive;
  const rl = interactive
    ? readline.createInterface({ input: process.stdin, output: process.stdout })
    : null;

  try {
    if (nonInteractive && !args.yes) {
      console.log(
        'Non-interactive session (no TTY) — using guided defaults (same as --yes). Pass flags to override.'
      );
    }

    let archetype = args.archetype;
    let preset = args.preset;

    if (interactive && !preset && !archetype) {
      archetype = await resolveArchetypeInteractive(rl, root);
    }

    if (!preset && archetype) {
      const resolved = resolveArchetypePreset(archetype);
      preset = resolved.preset;
      console.log(`Using archetype ${archetype} → preset ${preset} (${resolved.label})`);
    } else if (!preset && nonInteractive && !archetype) {
      // non-TTY / --yes without explicit shape: recommend → preset
      const rec = buildArchitectureRecommendation(root);
      preset = rec.preset;
      archetype = rec.archetype;
      console.log(`Auto-selected archetype ${archetype} → preset ${preset}`);
    }

    let shouldInit = !fs.existsSync(configPath);
    if (fs.existsSync(configPath)) {
      shouldInit = args.force
        ? true
        : nonInteractive
          ? false
          : await askYesNo(rl, 'ark.config.json already exists. Regenerate it?', false);
    }

    if (shouldInit) {
      const initArgs = ['--root', root, '--init'];
      if (preset) initArgs.push('--preset', preset);
      if (args.force) initArgs.push('--force');
      const status = runArkCheck(initArgs, { cwd: root });
      if (status !== 0) return status;
    } else {
      console.log('Skipped ark.config.json generation.');
    }

    // Pin arkgate before the gate templates that call its bins (CI workflow, host hooks).
    console.log('');
    pinArkgateForSetup(root, args, cliVersion);

    // Origin first: contract-on-tree picture before AGENTS.md / skills / CI templates.
    console.log('');
    freezeDayZeroOrigin(root);

    const installGates =
      nonInteractive || (await askYesNo(rl, 'Configure agent and CI gate templates?', true));
    if (installGates) {
      const status = runArkCheck(gateInstallArgs(args), { cwd: root });
      if (status !== 0) return status;
    }

    const baselineFile = args.baseline ? path.resolve(root, args.baseline) : null;
    if (baselineFile) {
      if (!fs.existsSync(baselineFile) || args.force) {
        const baselineStatus = runArkCheck(
          ['--root', root, '--config', 'ark.config.json', '--update-baseline', args.baseline, '--contract-session'],
          { cwd: root }
        );
        if (baselineStatus !== 0) return baselineStatus;
      }
    }

    const runStrict =
      args.strict &&
      (nonInteractive || (await askYesNo(rl, 'Run strict architecture check now?', true)));
    if (runStrict) {
      const strictArgs = ['--root', root, '--config', 'ark.config.json', '--strict-merge'];
      // A tree without debt gets no baseline file.
      if (baselineFile && fs.existsSync(baselineFile)) {
        strictArgs.push('--baseline', args.baseline);
      }
      if (args.requireWriteHook) {
        strictArgs.push('--require-write-hook', args.requireWriteHook);
      }
      return runArkCheck(strictArgs, { cwd: root });
    }

    console.log(
      `Ark init complete. Run \`${projectCheckCommand(root, '--root . --config ark.config.json --strict-merge')}\` before merging.`
    );
    if (archetype) {
      console.log(`Shape: ${archetype}. Plan: ${projectCheckCommand(root, '--recommend')}`);
    }
    console.log(
      `Day-zero origin: .ark/reports/origin.* (frozen once; later --report shows evolution vs origin).`
    );
    console.log(`Adoption health: ${projectCheckCommand(root, '--doctor')}`);
    return 0;
  } finally {
    rl?.close();
  }
}

// `ark start` — the guided entry point (co-pilot Phase G). One command takes a newcomer from
// "I have a project" to "governed, with a plan" in plain language, without knowing any skill
// names: look at the code → suggest a shape → set up one compact host router → show the plan. It only
// orchestrates existing steps (recommend → init → --plan) and frames each in outcome terms.
async function start(args) {
  if (!args.internalApply) {
    args.tools = await resolveStartHost(args);
    const preview = await planStart(args, {
      arkCheck,
      cliPath: fileURLToPath(import.meta.url),
      cliVersion,
      packageInstallArgv,
    });
    // NEW-START-LOW-CONFIDENCE-SHAPE: refuse apply on all apply paths when shape is weak.
    if (args.apply) {
      const gate = evaluateStartShapeConfidenceGate({
        confidence: preview.analysis?.confidence,
        projectedCoveragePercent: preview.projectedCoverage?.percent,
        totalFiles: preview.projectedCoverage?.totalFiles,
        // An existing ark.config.json is a locked shape: start keeps it verbatim, so an
        // idempotent re-run (or the remove-host restore command) must not be re-gated on
        // auto-detected confidence. Low coverage still surfaces as an unresolved decision.
        explicitShape:
          Boolean(args.archetype || args.preset) ||
          fs.existsSync(path.join(args.root, 'ark.config.json')),
        force: Boolean(args.force),
      });
      if (!gate.ok) {
        if (args.json) {
          console.log(
            JSON.stringify(
              {
                ok: false,
                error: 'start-shape-confidence-gate',
                ...gate,
                preview,
              },
              null,
              2
            )
          );
        } else {
          console.error('Refusing ark start --apply: shape confidence / coverage gate failed.');
          for (const reason of gate.reasons ?? []) console.error(`  • ${reason}`);
          console.error('Choices:');
          for (const choice of gate.choices ?? []) console.error(`  • ${choice}`);
          renderStartPreview(preview);
        }
        return 2;
      }
      if (!evaluateStartSetupBudgetGate(preview.setupBudget).ok) {
        emitStartSetupBudgetRefuse(preview, args.json);
        return 2;
      }
    }
    if (args.json) console.log(JSON.stringify(preview, null, 2));
    else if (!args.apply) renderStartPreview(preview);
    else renderStartPreview(preview, { applying: true });
    if (!args.apply) return 0;
    applyStartPreview(args.root, preview);
    // DL-START-APPLY-MESSAGE: single honest summary (do not claim preview-no-write after apply).
    if (!args.json) {
      if (preview.changes.length === 0) {
        console.log('Start apply complete — nothing to change (already set up).');
      } else {
        console.log(`Applied ${preview.changes.length} start mutation(s).`);
      }
    }
    // After applying exact preview bytes, install the pinned package when requested
    // (preview itself never runs the package manager — field: start left pin without node_modules).
    // Host removal never needs the package: no network, no package.json edits.
    if (
      args.install &&
      !args.removeHost &&
      preview.mode !== 'remove-host' &&
      !args.skipPackageManager &&
      fs.existsSync(path.join(args.root, 'package.json'))
    ) {
      const skip = shouldSkipArkgateInstall(args.root, cliVersion());
      if (!skip.skip) {
        const [command, commandArgs] = packageInstallArgv(args.root, `^${cliVersion()}`);
        const installCommand = `${command} ${commandArgs.join(' ')}`;
        if (!args.json) console.log(`Installing package: ${installCommand}`);
        // Keep stdout clean for --json consumers (package managers are chatty on stdout).
        const install = runStartPackageInstall(command, commandArgs, args.root);
        if (install.status !== 0) {
          console.error(
            formatStartPackageInstallFailure({
              exitStatus: install.status,
              installCommand,
              hostOutput: `${install.stdout}\n${install.stderr}`,
              packageVersion: cliVersion(),
              spawnErrorCode: install.spawnErrorCode,
            })
          );
          return install.status;
        }
      }
    }
    if (!args.json) {
      console.log(startApplyNextLine(args.root, projectCheckCommand(args.root, '--doctor')));
    }
    return 0;
  }
  const root = args.root;
  const nonInteractive = shouldUseNonInteractiveDefaults(args);
  const interactive = !nonInteractive;
  const rl = interactive
    ? readline.createInterface({ input: process.stdin, output: process.stdout })
    : null;

  try {
    console.log("Let's set up Ark for your project.");
    console.log(
      "I'll walk the tree, create a compact host-specific guardrail setup, then show a plan."
    );
    console.log(
      'Nothing in your product code is changed — only Ark config, one active-host router, and a CI template.'
    );
    if (nonInteractive && !args.yes) {
      console.log(
        'Non-interactive session (no TTY) — using guided defaults (same as --yes). Pass flags to override.'
      );
    }

    // 1) Look at the project.
    let rec;
    try {
      rec = buildArchitectureRecommendation(root);
    } catch {
      rec = undefined;
    }

    // 2) Suggest a shape, in plain language, and confirm. An explicit --archetype/--preset
    // locks the shape: it must drive the written contract, not just bypass the preview gate.
    const explicitShape = resolveInitPreset(args);
    let archetype = explicitShape ? explicitShape.archetype : rec?.archetype;
    if (explicitShape) {
      console.log('');
      console.log(
        explicitShape.archetype
          ? `Using your shape: ${explicitShape.archetype} → preset ${explicitShape.preset}.`
          : `Using your preset: ${explicitShape.preset}.`
      );
    } else if (rec) {
      console.log('');
      console.log(`Your project looks like: ${rec.label}.`);
      if (rec.analogy) console.log(`In plain terms — ${rec.analogy}`);
      if (rec.mature) {
        console.log('');
        console.log(
          `This is an established codebase (${rec.signals?.sourceFileCount} files), so Ark will ADOPT it:`
        );
        console.log('match the contract to how your code is already organized, and flag only genuine issues.');
      }
      const proceed =
        nonInteractive || (await askYesNo(rl, '\nSet Ark up for this shape?', true));
      if (!proceed) {
        archetype = interactive ? await resolveArchetypeInteractive(rl, root) : rec.archetype;
      }
    } else if (interactive) {
      archetype = await resolveArchetypeInteractive(rl, root);
    }

    // 2b) Pin arkgate as a project devDependency so CI/npx do not depend on a stale global.
    // Default install=true; only --no-install skips. (installExplicit tracks user override for copy.)
    pinArkgateForSetup(root, args, cliVersion);

    // 3) Contract first (config only). Greenfield → shape preset; established repo → detection,
    // so the contract anchors to directories you already have instead of aspirational globs.
    console.log('');
    console.log('Setting up Ark contract…');
    const configPath = path.join(root, 'ark.config.json');
    if (!fs.existsSync(configPath)) {
      const initArgs = ['--root', root, '--init'];
      // Explicit shape bypasses detection entirely (monorepo/ui-surface heuristics included).
      const startPreset = explicitShape?.preset
        ? explicitShape.preset
        : resolveStartInitPreset(root, rec ?? {}, archetype);
      const includeRoots = resolveIncludeRoots(root);
      const tsPackages = detectTsPackageRoots(root);
      const nestedTsPackages = tsPackages.filter((entry) => entry !== '.');
      if (startPreset === 'vite-vercel-spa') {
        initArgs.push('--preset', 'vite-vercel-spa');
        console.log('  Vite/Vercel SPA layout detected — include src,api,lib; api→Application; db clients→Persistence.');
      } else if (startPreset === 'monorepo' || startPreset === 'ui-surface') {
        initArgs.push('--preset', startPreset);
        const shown = includeRoots.length > 0 ? includeRoots : nestedTsPackages;
        console.log(
          shown.length > 0
            ? `  Multi-package / TS package layout detected — profile include: ${shown.join(', ')}.`
            : '  Multi-package layout detected — using monorepo profile.'
        );
      } else if (startPreset) {
        initArgs.push('--preset', startPreset);
      }
      const status = runArkCheck(initArgs, { cwd: root });
      if (status !== 0) return status;
    } else {
      console.log('  Found an existing ark.config.json — keeping it.');
    }

    // 4) Compact start deliberately avoids reports/history and copied skills. A report can
    // be requested later, after the small host-specific setup is accepted.
    console.log('');
    console.log('Skipping day-zero report archive in compact start (run ark-check --report later if wanted).');

    // 5) Agent + CI gate templates for exactly one active host.
    console.log('');
    console.log('Installing agent and CI gate templates…');
    {
      const status = runArkCheck([...gateInstallArgs(args), '--compact'], { cwd: root });
      if (status !== 0) return status;
    }

    // 6) Show the plan: what's safe to auto-fix vs what needs a decision.
    console.log('');
    console.log('Your architecture plan:');
    runArkCheck(['--root', root, '--config', 'ark.config.json', '--plan'], { cwd: root });

    // Capture plan + doctor JSON for an honest wrap-up. Mode MUST match --doctor
    // (emptyLayers, core-optional, presentation bag) — never claim ENFORCE from plan alone.
    const planCapture = spawnSync(
      process.execPath,
      [arkCheck, '--root', root, '--config', 'ark.config.json', '--plan', '--json'],
      { cwd: root, encoding: 'utf8', maxBuffer: CHECK_JSON_MAX_BUFFER }
    );
    const doctorCapture = spawnSync(
      process.execPath,
      [arkCheck, '--root', root, '--config', 'ark.config.json', '--doctor', '--json'],
      { cwd: root, encoding: 'utf8', maxBuffer: CHECK_JSON_MAX_BUFFER }
    );
    let planOk = true;
    let governedPercent = null;
    let mode = 'adapt'; // conservative default — never default to enforce
    try {
      const parsed = JSON.parse(planCapture.stdout || '{}');
      planOk = parsed.ok === true && parsed.plan?.goal?.met === true;
      governedPercent = parsed.plan?.goal?.governedPercent ?? null;
      const totalFiles = parsed.plan?.goal?.totalFiles ?? null;

      let doctorMode = null;
      try {
        const doc = JSON.parse(doctorCapture.stdout || '{}');
        doctorMode = doc.doctor?.operatingMode ?? null;
        // Prefer doctor's mode (includes emptyLayers + coreOptional + presentation-bag honesty).
        if (doctorMode === 'suggest' || doctorMode === 'adapt' || doctorMode === 'enforce') {
          mode = doctorMode;
        } else {
          // Fallback: recompute with honesty inputs from doctor payload when present.
          const emptyLayers = doc.doctor?.emptyLayers ?? [];
          const coreOptionalWithFiles = Array.isArray(doc.doctor?.adoption?.coreOptional)
            ? doc.doctor.adoption.coreOptional.length
            : 0;
          const total = totalFiles || doc.doctor?.governed?.totalFiles || 0;
          const presentationShare =
            total > 0 && typeof doc.doctor?.governed?.percent === 'number'
              ? null // presentationShare only from coverage layers when available
              : null;
          mode = resolveOperatingMode({
            governedPercent: totalFiles === 0 ? 0 : governedPercent,
            planMet: parsed.plan?.goal?.met === true,
            mature: Boolean(rec?.mature),
            totalFiles: totalFiles ?? total,
            emptyLayers,
            coreOptionalWithFiles,
            presentationShare,
          });
        }
      } catch {
        mode = resolveOperatingMode({
          governedPercent: totalFiles === 0 ? 0 : governedPercent,
          planMet: parsed.plan?.goal?.met === true,
          mature: Boolean(rec?.mature),
          totalFiles,
        });
      }

      // Fresh greenfield with good coverage but no real tree yet → suggest, not enforce theatre.
      if (mode === 'enforce' && rec && !rec.mature && (governedPercent ?? 0) < 80) {
        mode = 'suggest';
      }
      // Empty scope from plan JSON is always adapt.
      if (parsed.plan?.goal?.emptyScope || totalFiles === 0) {
        mode = 'adapt';
        planOk = false;
      }
      // Never claim ENFORCE wrap-up if doctor would not (double-lock).
      if (mode === 'enforce' && doctorMode && doctorMode !== 'enforce') {
        mode = doctorMode;
      }
    } catch {
      // If capture fails, stay conservative: don't claim full enforcement.
      mode = 'adapt';
      planOk = false;
    }

    // 7) Plain-language wrap-up — one next step, status light only.
    // Modes are detected (Suggest/Adapt/Enforce), not user-picked settings.
    // Soft-block false-green using the same doctor adoption gap (no second detector).
    let falseGreenGap = null;
    let adopted = null;
    try {
      const doc = JSON.parse(doctorCapture.stdout || '{}');
      falseGreenGap = (doc.doctor?.adoption?.gaps ?? []).find(
        (g) => g?.id === FALSE_GREEN_GAP_ID
      );
      adopted = doc.doctor?.adoptionStance ?? null;
    } catch {
      falseGreenGap = null;
    }
    if (falseGreenGap && mode === 'enforce') {
      mode = 'adapt';
      planOk = false;
    }

    console.log('');
    if (falseGreenGap) {
      console.log('Done — status: ADAPT (contract may be a false green — do not stop at a clean plan).');
      console.log('What happens now:');
      console.log(`  • ${falseGreenGap.message}`);
      console.log(`  • Next: ${falseGreenGap.fix}`);
    } else if (mode === 'enforce' && planOk) {
      if (adopted === 'required-merge' || adopted === 'advisory-only-acked') {
        console.log('Done — status: ENFORCE (gates can honestly protect you).');
        console.log('What happens now:');
        console.log('  • Every edit is checked (in CI and, if wired, at write time).');
      } else {
        console.log('Done — status: ENFORCE (contract edges clean; merge boundary not adopted).');
        console.log('What happens now:');
        console.log(
          '  • CI workflow written; make the GitHub status required on arkgate-check --strict-merge, or write .ark/adoption-stance.json with stance: "advisory-only".'
        );
      }
    } else if (mode === 'suggest') {
      console.log('Done — status: SUGGEST (starting shape installed; expand as you grow).');
      console.log('What happens now:');
      if (governedPercent != null) {
        console.log(`  • Ark governs ~${governedPercent}% of in-scope files — low is normal on a fresh scaffold.`);
      }
    } else {
      console.log('Done — status: ADAPT (contract still aligning with your real layout).');
      console.log('What happens now:');
      if (governedPercent != null) {
        console.log(
          `  • Governed ~${governedPercent}% — a "clean" plan with low coverage checks almost nothing.`
        );
      }
    }
    console.log('');
    console.log('Next (the only flow you need):');
    console.log(`  1. Status: ${arkCommand(root, 'arkgate-check', '--doctor')} — do primary next action #1`);
    if (falseGreenGap) {
      console.log('  2. Session 0 in your agent:  /ark-adopt — fix the architecture config first');
      console.log('     → reclassify I/O dirs out of Application; leftover design later via /ark-explore then /ark-autopilot.');
    } else {
      console.log('  2. Session 0 in your agent:  /ark-adopt');
      console.log('     → mark the path (greenfield or brownfield). Day-to-day new files: /ark-place.');
    }
    console.log(`  3. After edits:    ${arkCommand(root, 'arkgate-check', '--root . --config ark.config.json --strict-merge')}`);
    if (mode === 'adapt' && planOk && !falseGreenGap) {
      console.log(
        `  4. When green but cores still optional: ${arkCommand(root, 'arkgate-check', '--ratchet-cores')} → honest ENFORCE`
      );
    }
    console.log('');
    console.log('Optional later: leftover design → /ark-explore then /ark-autopilot; bump → arkgate upgrade.');
    return 0;
  } finally {
    rl?.close();
  }
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  // Before --version/--help: the MCP server owns stdout (JSON-RPC) and all of its flags.
  if (isMcpCommand(args.command)) return runMcp(args.passthrough);
  if (args.version) {
    console.log(cliVersion());
    return 0;
  }
  if (args.help && (args.command === 'upgrade' || args.command === 'update')) {
    console.log(upgradeUsage());
    return 0;
  }
  if (args.command === 'dashboard' && args.passthrough.some((arg) => ['--help', '-h', 'help'].includes(arg))) {
    console.log(dashboardHelp);
    return 0;
  }
  if (args.help || !args.command) {
    console.log(
      withDashboardHelp(args.all ? setupUsageAll() : setupUsage(), Boolean(args.all))
    );
    return 0;
  }

  if (args.command === 'dashboard') return runDashboard(args.passthrough);
  if (args.command === 'skills') return runSkillsCommand(args.passthrough);

  if ((args.requireWriteHook || args.withMcp) && !['start', 'init'].includes(args.command)) {
    console.error('--require-write-hook and --with-mcp are supported by ark start and ark init.');
    return 2;
  }
  if (
    args.command !== 'preflight' &&
    (args.changes || args.changeMap || args.manifest || args.tsconfig)
  ) {
    console.error('--changes, --change-map, --manifest, and --tsconfig are supported by ark preflight.');
    return 2;
  }
  if (args.config !== 'ark.config.json' && !CONFIG_FLAG_COMMANDS.has(args.command)) {
    console.error('--config is supported by ark preflight, ark status, and ark agents-md.');
    return 2;
  }
  const enforcement = validateHardWriteRequest({
    root: args.root,
    host: args.requireWriteHook,
    tools: args.tools,
    force: args.force,
  });
  if (!enforcement.ok) {
    console.error(enforcement.error);
    return 2;
  }
  if (enforcement.host) {
    args.requireWriteHook = enforcement.host;
    if (!args.tools) args.tools = enforcement.tools.join(',');
  }

  if (args.command === 'start') {
    try {
      return await start(args);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      return 2;
    }
  }

  if (args.command === 'init') {
    try {
      return await init(args);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      return 2;
    }
  }

  if (args.command === 'upgrade' || args.command === 'update') {
    try {
      return runUpgradeCommand(args, {
        arkCheck,
        packageInstallArgv,
        runArkCheck,
        cliVersion: cliVersion(),
        rawArgv: process.argv.slice(2),
        shouldSkipArkgateInstall,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (args.json) console.log(JSON.stringify({ outcome: 'error', applied: false, error: message }, null, 2));
      console.error(message);
      return 2;
    }
  }

  if (args.command === 'preflight') {
    try {
      if (!args.changes) throw new Error('ark preflight requires --changes <change-set.json>.');
      const configPath = path.isAbsolute(args.config)
        ? args.config
        : path.join(args.root, args.config);
      const config = loadArkConfigContract(
        JSON.parse(fs.readFileSync(configPath, 'utf8')),
        configPath
      ).config;
      const changeMap = args.changeMap ? readChangeMapFile(args.root, args.changeMap) : undefined;
      const manifestPath = args.manifest
        ? path.resolve(args.root, args.manifest)
        : undefined;
      const manifest = manifestPath ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : undefined;
      const loadedTypeScript = await loadTypeScript(args.root);
      const result = prepareChangeFromRoot({
        root: args.root,
        config,
        configSource: configPath,
        changes: readChangeSetFile(args.root, args.changes),
        ts: loadedTypeScript.ts ?? undefined,
        tsconfig: args.tsconfig,
        manifest,
        ...(changeMap ? { changeMap: changeMap.input, changeMapSource: changeMap.source } : {}),
      });
      if (args.json) console.log(JSON.stringify(result, null, 2));
      else renderChangePreflight(result);
      return result.valid ? 0 : 1;
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      return 2;
    }
  }

  if (args.command === 'status') {
    return runStatusCommand({
      root: args.root,
      config: args.config,
      json: args.json,
      expectedRoot: args.expectedRoot,
      expectedProjectId: args.expectedProjectId,
      host: args.tools,
      arkgateVersion: cliVersion(),
      vs: args.vs,
    });
  }

  if (args.command === 'report') {
    return runUpstreamReportCommand({
      root: args.root, json: args.json, yes: args.yes,
      arkgateVersion: cliVersion(), argv: args.passthrough,
    });
  }

  if (args.command === 'agents-md' || args.command === 'agent-projection') {
    return runAgentProjectionCommand({
      root: args.root,
      config: args.config,
      json: args.json,
      write: args.write,
      apply: args.apply,
      check: args.check,
      stdout: args.stdout,
      host: args.tools,
      arkgateVersion: cliVersion(),
    });
  }

  console.error(`Unknown command: ${args.command}`);
  console.error(withDashboardHelp(setupUsage(), false));
  return 2;
}

// Only run when executed as the CLI entry (not when imported by unit tests).
function entryPath(file) {
  try {
    return fs.realpathSync(file);
  } catch {
    return path.resolve(file);
  }
}

const isMain = Boolean(process.argv[1]) && entryPath(process.argv[1]) === entryPath(fileURLToPath(import.meta.url));
if (isMain) {
  process.exitCode = await main();
}
