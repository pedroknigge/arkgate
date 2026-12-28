/** Read-only-first `ark upgrade` orchestration. Managed identity logic lives separately. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import {
  arkCommand,
  buildPackageInstallSkipPayload,
  formatPackageInstallDecisionHuman,
} from '../ark-shared.mjs';
import { describePackageVersionDualTruth } from './field-install.mjs';
import {
  checkHookLaunchers,
  exitCodeFor,
  formatHookLaunchers,
  formatPostUpgradeHuman,
  formatRefusedAssets,
  hookLauncherAction,
  runPostUpgradeVerification,
  upgradeOutcome,
} from './upgrade-outcome.mjs';
import { __packageRoot } from './gate-files.mjs';
import { PACKAGE_MANAGER_MAX_BUFFER, shellQuote } from './start-install-recovery.mjs';
import { compareSemverCore, resolveProjectArkgatePackageJson } from './upgrade-package-decision.mjs';
import { acceptPathCommand, projectArkCommand } from './managed-record.mjs';
import {
  applyManagedUpgrade,
  managedUpgradeJson,
  managedUpgradeResult,
  planManagedUpgrade,
  renderManagedUpgrade,
  buildSkillDriftSummary,
  buildPostUpgradeChecks,
  buildHostSelectionHonesty,
} from './managed-upgrade.mjs';

function installedCli(root) {
  const requireFromProject = createRequire(path.join(root, 'package.json'));
  const packageJson = requireFromProject.resolve('arkgate/package.json');
  return path.join(path.dirname(packageJson), 'bin', 'ark.mjs');
}

export { compareSemverCore, resolveProjectArkgatePackageJson };

/** True when candidate is the same path as root or a descendant (after resolve). */
export function isPathInside(candidate, root) {
  const resolvedCandidate = path.resolve(candidate);
  const resolvedRoot = path.resolve(root);
  if (resolvedCandidate === resolvedRoot) return true;
  const relative = path.relative(resolvedRoot, resolvedCandidate);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function tryRealpath(filePath) {
  try {
    return fs.realpathSync(filePath);
  } catch {
    return path.resolve(filePath);
  }
}

/**
 * Recovery guidance for refused upgrades. Prefer package-manager-aware
 * `arkCommand` (works for hoisted monorepos where nested `--root` has no shallow
 * `node_modules/arkgate`). Shallow `node …/ark.mjs` is secondary and install-root only.
 * @param {string} root
 */
export function recoveryUseLocal(root) {
  const preferred = arkCommand(root, 'arkgate', 'upgrade …');
  return (
    `Use the project-local CLI (package-manager runner preferred):\n` +
    `  ${preferred}\n` +
    `From the workspace install root you may also run:\n` +
    `  node node_modules/arkgate/bin/ark.mjs upgrade …\n` +
    `Hoisted monorepos: prefer the package-manager form above — nested packages may lack a shallow node_modules/arkgate path.`
  );
}

/**
 * @param {{
 *   root?: string,
 *   cliVersion: string|null,
 *   projectVersion: string|null,
 *   cliPackageRoot: string,
 *   kind: 'older' | 'unknown-cli' | 'project-unreadable',
 *   projectPkgPath?: string,
 * }} detail
 */
function staleCliRefuseMessage(detail) {
  const { cliVersion, projectVersion, cliPackageRoot, kind, projectPkgPath } = detail;
  const recovery = recoveryUseLocal(detail.root ?? '.');
  if (kind === 'project-unreadable') {
    const where = projectPkgPath ? ` at ${projectPkgPath}` : '';
    const cliPart = cliVersion
      ? `this CLI (v${cliVersion} at ${cliPackageRoot})`
      : `this CLI (unknown version at ${cliPackageRoot})`;
    return (
      `Refusing ark upgrade: cannot read the project's arkgate version${where}; ${cliPart} is outside the install tree.\n` +
      `Use the project-local binary so managed upgrade can resolve a real install.\n` +
      recovery
    );
  }

  const versionLine =
    kind === 'unknown-cli' || !cliVersion
      ? `Refusing ark upgrade: this CLI (unknown version at ${cliPackageRoot}) is outside the project's arkgate install ` +
        `(v${projectVersion}).`
      : `Refusing ark upgrade: this CLI (v${cliVersion} at ${cliPackageRoot}) is older than the project's arkgate (v${projectVersion}).`;

  // Pre-managed era (before content-identity / plan-digest, ~3.8.0): mutative 2.x wording.
  const preManaged = !cliVersion || compareSemverCore(cliVersion, '3.8.0') < 0;
  const second = preManaged
    ? 'Global/stale arkgate 2.x mutates skills and is unsafe next to 3.8+/4.0 managed upgrade.'
    : 'Older outside-tree CLI must not manage a newer project install; use the project-local binary.';

  return `${versionLine}\n${second}\n${recovery}`;
}

/**
 * Fail-closed when this process is a global/stale arkgate CLI older than the
 * project's installed arkgate. Legacy global 2.x mutates skills; a newer
 * project pin must not be managed by an older outside-tree binary.
 *
 * Allow directly: no local install or CLI package root inside the project install tree
 * (realpath). Any outside-tree modern CLI prefers a project-local handoff, even at the same
 * or newer version, so one checkout never manages another through PATH state.
 *
 * @param {string} root project root for --root
 * @param {{
 *   cliVersion?: string|null,
 *   cliPackageRoot?: string|null,
 *   projectPackageJsonPath?: string|null,
 * }} [options]
 * @returns {{ refuse: boolean, handoff?: boolean, reason: string, message?: string, cliVersion?: string|null, projectVersion?: string|null, cliPackageRoot?: string|null, projectPackageRoot?: string|null }}
 */
export function evaluateStaleUpgradeCli(root, options = {}) {
  const projectPkgPath =
    options.projectPackageJsonPath ?? resolveProjectArkgatePackageJson(root);
  if (!projectPkgPath || !fs.existsSync(projectPkgPath)) {
    return { refuse: false, reason: 'no-local-arkgate' };
  }

  const cliPackageRoot = tryRealpath(options.cliPackageRoot ?? __packageRoot);
  const projectPackageRoot = tryRealpath(path.dirname(projectPkgPath));

  // Project-local CLI (node_modules/arkgate or same realpath via pnpm link) is always trusted.
  if (isPathInside(cliPackageRoot, projectPackageRoot)) {
    let projectVersion = null;
    try {
      const pkg = JSON.parse(fs.readFileSync(projectPkgPath, 'utf8'));
      projectVersion = typeof pkg.version === 'string' ? pkg.version : null;
    } catch {
      /* local path still trusted */
    }
    return {
      refuse: false,
      reason: 'project-local-cli',
      cliVersion: options.cliVersion ?? null,
      projectVersion,
      cliPackageRoot,
      projectPackageRoot,
    };
  }

  // Outside tree: need a readable project version to compare; fail closed if we cannot prove safety.
  let projectVersion = null;
  try {
    const pkg = JSON.parse(fs.readFileSync(projectPkgPath, 'utf8'));
    projectVersion = typeof pkg.version === 'string' ? pkg.version : null;
  } catch {
    return {
      refuse: true,
      reason: 'project-unreadable',
      message: staleCliRefuseMessage({
        root,
        cliVersion: typeof options.cliVersion === 'string' ? options.cliVersion : null,
        projectVersion: null,
        cliPackageRoot,
        kind: 'project-unreadable',
        projectPkgPath,
      }),
      cliVersion: typeof options.cliVersion === 'string' ? options.cliVersion : null,
      projectVersion: null,
      cliPackageRoot,
      projectPackageRoot,
    };
  }
  if (!projectVersion) {
    return {
      refuse: true,
      reason: 'project-version-missing',
      message: staleCliRefuseMessage({
        root,
        cliVersion: typeof options.cliVersion === 'string' ? options.cliVersion : null,
        projectVersion: null,
        cliPackageRoot,
        kind: 'project-unreadable',
        projectPkgPath,
      }),
      cliVersion: typeof options.cliVersion === 'string' ? options.cliVersion : null,
      projectVersion: null,
      cliPackageRoot,
      projectPackageRoot,
    };
  }

  const cliVersion =
    typeof options.cliVersion === 'string' && options.cliVersion
      ? options.cliVersion
      : null;
  if (!cliVersion) {
    return {
      refuse: true,
      reason: 'outside-tree-unknown-version',
      message: staleCliRefuseMessage({
        root,
        cliVersion: null,
        projectVersion,
        cliPackageRoot,
        kind: 'unknown-cli',
      }),
      cliVersion,
      projectVersion,
      cliPackageRoot,
      projectPackageRoot,
    };
  }

  if (compareSemverCore(cliVersion, projectVersion) < 0) {
    return {
      refuse: true,
      reason: 'stale-outside-cli',
      message: staleCliRefuseMessage({
        root,
        cliVersion,
        projectVersion,
        cliPackageRoot,
        kind: 'older',
      }),
      cliVersion,
      projectVersion,
      cliPackageRoot,
      projectPackageRoot,
    };
  }

  return {
    refuse: false,
    handoff: true,
    reason: 'outside-cli-project-local-preferred',
    cliVersion,
    projectVersion,
    cliPackageRoot,
    projectPackageRoot,
  };
}

function forwardedFlags(args) {
  return [
    ...(args.tools ? ['--tools', args.tools] : []),
    ...(args.acceptConflicts ? ['--accept-conflicts'] : []),
    ...(args.refreshSkills ? ['--refresh-skills'] : []),
    ...(args.acceptPaths ? ['--accept-path', args.acceptPaths] : []),
    ...(!args.strict ? ['--no-strict'] : []),
    ...(args.json ? ['--json'] : []),
    ...(args.verbose ? ['--verbose'] : []),
  ];
}

/**
 * Project-local nextCommand (never bare PATH `ark`) so paste-from-preview cannot re-hit global 2.x.
 * Uses the package-manager runner (`npx` / `pnpm exec` / `yarn`) + `arkgate` bin name, or the path of
 * the installed CLI when the user is not in the project directory.
 * @param {{ root: string, install?: boolean, tools?: string, acceptConflicts?: boolean, strict?: boolean, json?: boolean }} args
 * @param {string|null|undefined} planDigest
 */
export function buildUpgradeNextCommand(args, planDigest) {
  const flags = ['upgrade', '--apply', '--root', args.root];
  if (!args.install) flags.push('--no-install');
  if (!args.install && planDigest) flags.push('--plan-digest', planDigest);
  return projectArkCommand(args.root, [...flags, ...forwardedFlags(args)].map(shellQuote).join(' '));
}

/**
 * Command that applies this plan: with the package step, or exactly these bytes with --no-install.
 * A host that only this session names becomes explicit.
 */
function applyPlanCommand(plan, args) {
  return buildUpgradeNextCommand({ ...args, tools: args.tools ?? plan.sessionHost ?? undefined }, plan.planDigest);
}

/** Preview command for the files that wait for consent. */
function consentCommand(plan, args) {
  const waiting = plan.assets.filter((asset) => asset.blocked).map((asset) => asset.path);
  return acceptPathCommand(args.root, waiting, { tools: args.tools });
}

/**
 * Set by the CLI that ran the package step, for the installed CLI that it starts. The user asked
 * for the complete upgrade there, so files are written when nothing needs a decision.
 */
const PACKAGE_STEP = 'ARK_UPGRADE_PACKAGE_STEP';

/** @returns {{ from: string|null, to: string|null, installed: boolean } | null} */
function takePackageStep() {
  const text = process.env[PACKAGE_STEP];
  delete process.env[PACKAGE_STEP];
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

function packageStepLine({ from, to, installed }) {
  if (!installed || from === to) return `Package: arkgate@${to} was installed already.`;
  return from ? `Package: arkgate ${from} -> ${to}.` : `Package: arkgate@${to} installed.`;
}

function installedVersion(root) {
  try {
    return JSON.parse(fs.readFileSync(resolveProjectArkgatePackageJson(root), 'utf8')).version ?? null;
  } catch {
    return null;
  }
}

/** Start the project's hook launchers only when the package that they need is there. */
function hookLaunchers(root) {
  return resolveProjectArkgatePackageJson(root) ? checkHookLaunchers(root) : [];
}

function runProjectLocalCli({ script, argv }) {
  // In the directory of the caller: a relative --root names the same project there.
  const result = spawnSync(process.execPath, [script, ...argv], {
    stdio: 'inherit',
    env: { ...process.env, ARK_PROJECT_LOCAL_HANDOFF: '1' },
  });
  return result.status ?? 1;
}

export function runUpgradeCommand(args, dependencies) {
  const root = args.root;
  const packageStep = takePackageStep();
  // Fail closed before install/plan when PATH resolves a global/stale CLI older
  // than the project's installed arkgate (field footgun: Homebrew 2.x next to 3.8+/4.0).
  const staleGuard =
    typeof dependencies?.evaluateStaleUpgradeCli === 'function'
      ? dependencies.evaluateStaleUpgradeCli(root, {
          cliVersion: dependencies.cliVersion,
          cliPackageRoot: dependencies.cliPackageRoot,
        })
      : evaluateStaleUpgradeCli(root, {
          cliVersion: dependencies?.cliVersion,
          cliPackageRoot: dependencies?.cliPackageRoot,
        });
  if (staleGuard?.refuse || staleGuard?.handoff) {
    const projectLocalScript =
      typeof staleGuard.projectPackageRoot === 'string'
        ? path.join(staleGuard.projectPackageRoot, 'bin', 'ark.mjs')
        : null;
    if (
      process.env.ARK_PROJECT_LOCAL_HANDOFF !== '1' &&
      Array.isArray(dependencies?.rawArgv) &&
      projectLocalScript &&
      fs.existsSync(projectLocalScript)
    ) {
      const handoff =
        typeof dependencies.runProjectLocalCli === 'function'
          ? dependencies.runProjectLocalCli
          : runProjectLocalCli;
      return handoff({
        root,
        script: projectLocalScript,
        argv: dependencies.rawArgv,
      });
    }
  }
  if (staleGuard?.refuse) {
    const message = staleGuard.message || 'Refusing ark upgrade: stale CLI.';
    if (args.json) {
      // Machine-readable refuse (same exit 2) so agents parsing stdout JSON are not blind.
      console.log(
        JSON.stringify(
          {
            refused: true,
            reason: staleGuard.reason,
            message,
            cliVersion: staleGuard.cliVersion ?? null,
            projectVersion: staleGuard.projectVersion ?? null,
            cliPackageRoot: staleGuard.cliPackageRoot ?? null,
            projectPackageRoot: staleGuard.projectPackageRoot ?? null,
            nextCommand: arkCommand(root, 'arkgate', 'upgrade …'),
          },
          null,
          2
        )
      );
    } else {
      console.error(message);
    }
    return 2;
  }

  if (args.apply && args.install) {
    // FX01–FX02: registry-aware skip + structured skip truth (injectable probe for tests).
    const skipOptions = {
      ...(dependencies.registryLatest !== undefined
        ? { registryLatest: dependencies.registryLatest }
        : {}),
      ...(typeof dependencies.getRegistryLatest === 'function'
        ? { getRegistryLatest: dependencies.getRegistryLatest }
        : {}),
      ...(dependencies.skipRegistryProbe === true ? { skipRegistryProbe: true } : {}),
    };
    const decisionRaw =
      typeof dependencies.shouldSkipArkgateInstall === 'function'
        ? dependencies.shouldSkipArkgateInstall(root, dependencies.cliVersion, skipOptions)
        : {
            skip: false,
            reasonCode: 'NOT_INSTALLED',
            installedVersion: null,
            registryLatest: null,
            cliVersion: dependencies.cliVersion ?? null,
            reason: 'not-installed',
          };
    // Normalize injectable mocks that only return { skip, installedVersion }.
    const decision = {
      ...decisionRaw,
      reasonCode:
        decisionRaw.reasonCode ||
        (decisionRaw.skip
          ? 'ALREADY_CURRENT'
          : decisionRaw.installedVersion
            ? 'VERSION_DIFFERS'
            : 'NOT_INSTALLED'),
      reason:
        decisionRaw.reason ||
        (decisionRaw.skip ? 'already-current' : 'version-differs'),
      cliVersion: decisionRaw.cliVersion ?? dependencies.cliVersion ?? null,
      registryLatest: decisionRaw.registryLatest ?? null,
    };
    const versionBefore = installedVersion(root);
    const installArgv =
      typeof dependencies.packageInstallArgv === 'function'
        ? dependencies.packageInstallArgv
        : null;
    const targetSpec =
      decision.registryLatest && decision.reasonCode === 'BEHIND_REGISTRY'
        ? decision.registryLatest
        : 'latest';
    function fallbackPayload(spec = targetSpec, skipped = decision.skip === true) {
      return {
        schemaVersion: '1.0',
        notAScore: true,
        packageInstallSkipped: skipped,
        reasonCode: decision.reasonCode || 'UNKNOWN',
        reason: decision.reason || null,
        installedVersion: decision.installedVersion,
        cliVersion: decision.cliVersion,
        registryLatest: decision.registryLatest,
        suggestedInstallCmd: `npm install -D arkgate@${spec}`,
      };
    }
    if (decision.skip) {
      // Skip path must not call packageInstallArgv or spawn install (legacy contract).
      // Recovery command uses a portable default; agents can still read reasonCode.
      if (!args.json) {
        for (const line of formatPackageInstallDecisionHuman(fallbackPayload())) {
          console.log(line);
        }
      }
    } else {
      const [command, commandArgs] = installArgv
        ? installArgv(root, targetSpec)
        : ['npm', ['install', '-D', `arkgate@${targetSpec}`]];
      const payload = installArgv
        ? {
            ...buildPackageInstallSkipPayload(decision, root, installArgv),
            packageInstallSkipped: false,
            suggestedInstallCmd: `${command} ${commandArgs.join(' ')}`,
          }
        : {
            ...fallbackPayload(targetSpec, false),
            suggestedInstallCmd: `${command} ${commandArgs.join(' ')}`,
          };
      if (!args.json) {
        for (const line of formatPackageInstallDecisionHuman(payload)) {
          console.log(line);
        }
      }
      const install = spawnSync(command, commandArgs, {
        cwd: root,
        stdio: args.json ? ['ignore', 'ignore', 'pipe'] : 'inherit',
        encoding: 'utf8',
        maxBuffer: PACKAGE_MANAGER_MAX_BUFFER,
      });
      const exitCode = install.status ?? 1;
      if (exitCode !== 0) {
        if (args.json && install.stderr) console.error(install.stderr.trim());
        if (install.error) console.error(`${command} did not complete: ${install.error.message}`);
        if (args.json) {
          console.log(
            JSON.stringify(
              {
                packageInstallFailed: true,
                exitCode,
                ...payload,
              },
              null,
              2
            )
          );
        }
        const recovery = `${command} ${commandArgs.join(' ')}`;
        const rePreview = arkCommand(
          root,
          'arkgate',
          [
            'upgrade',
            '--no-install',
            '--root',
            shellQuote(root),
            ...(args.tools ? ['--tools', args.tools] : []),
            ...(!args.strict ? ['--no-strict'] : []),
            ...(args.json ? ['--json'] : []),
          ].join(' ')
        );
        console.error(
          `Package update failed (exit ${exitCode}). Fix the install and re-run:\n` +
            `  ${recovery}\n` +
            `Then: ${rePreview}`
        );
        return exitCode;
      }
    }
    // Re-enter via installed CLI so the managed plan uses the newly installed package bytes.
    let cli;
    try {
      cli = installedCli(root);
    } catch {
      console.error(
        'arkgate is not installed in this project after the package step. Install it, then re-run with --no-install.'
      );
      return 1;
    }
    const to = installedVersion(root);
    // A release older than this CLI does not know the package step: ask it for a preview.
    const knowsStep = compareSemverCore(to, dependencies.cliVersion) >= 0;
    const step = { from: versionBefore, to, installed: !decision.skip };
    return spawnSync(
      process.execPath,
      [cli, 'upgrade', '--root', root, '--no-install', ...(knowsStep ? ['--apply'] : []), ...forwardedFlags(args)],
      { stdio: 'inherit', env: { ...process.env, ...(knowsStep ? { [PACKAGE_STEP]: JSON.stringify(step) } : {}) } }
    ).status ?? 1;
  }

  const plan = planManagedUpgrade(root, {
    tools: args.tools,
    acceptConflicts: args.acceptConflicts,
    refreshSkills: args.refreshSkills === true,
    acceptPaths: args.acceptPaths,
  });
  const dualTruth = describePackageVersionDualTruth(root);
  const pinNote = ['PACKAGE_PIN_BEHIND_CLI', 'PACKAGE_PIN_ABSENT'].includes(dualTruth.code) ? dualTruth.note : null;
  const view = {
    tools: args.tools,
    verbose: args.verbose === true,
    ...(packageStep?.from ? { previousVersion: packageStep.from } : {}),
    skillDrift: buildSkillDriftSummary(plan),
    hostSelection: buildHostSelectionHonesty(plan),
  };
  const { wouldWrite, blocked, manifestChanged } = plan.summary;
  const needsApply = wouldWrite > 0 || (blocked > 0 && manifestChanged);
  const applyCommand = applyPlanCommand(plan, args);
  const next = needsApply ? applyCommand : blocked > 0 ? consentCommand(plan, args) : null;

  // The package step wrote no project file yet, and a plan with a conflict needs a preview first. A
  // deleted file does not: it stays deleted, and the others are written.
  const conflicted = plan.assets.some((asset) => asset.blocked && asset.state !== 'missing');
  const filesPending = packageStep !== null && args.apply && !args.planDigest && conflicted && needsApply;
  if (!args.apply || filesPending) {
    const launchers = filesPending ? hookLaunchers(root) : [];
    if (args.json) {
      // Always expose nextCommand for digest-bound content/manifest apply;
      // nothingToApply flags when content writes are zero so UIs do not urge apply.
      // FX03 skillDrift + FX07 hostSelection + FX08 whatsNew always on preview.
      console.log(
        managedUpgradeJson(plan, {
          nextCommand: applyCommand,
          skillDrift: view.skillDrift,
          hostSelection: view.hostSelection,
          ...(needsApply || blocked > 0 ? {} : { nothingToApply: true }),
          ...(filesPending
            ? {
                outcome: 'files-pending',
                blocked: true,
                reasonCode: 'managed-consent-required',
                packageStep,
                hookLaunchers: launchers,
              }
            : args.install === false
              ? { packageInstallSkipped: true, packageVersionTruth: dualTruth, ...(pinNote ? { note: pinNote } : {}) }
              : {}),
        })
      );
    } else {
      renderManagedUpgrade(plan, {
        ...view,
        ...(filesPending ? { heading: 'Ark managed upgrade: the package step is done; the project files wait for you.' } : {}),
      });
      if (pinNote && args.install === false) console.log(`Note: ${pinNote}`);
      if (packageStep) console.log(packageStepLine(packageStep));
      for (const line of formatHookLaunchers(launchers)) console.log(line);
      console.log(managedUpgradeResult(plan));
      if (filesPending) console.log('No project file is written yet: a file with your edits has a new template. The next command keeps your file and writes the others.');
      if (next === applyCommand) {
        console.log(
          `${args.install ? 'Next: update the package and the files' : 'Next: Apply the exact preview'} with: ${applyCommand}`
        );
      } else if (next) console.log(`Next: ${next}`);
    }
    return exitCodeFor(upgradeOutcome({ filesPending, nothingToApply: true }));
  }

  let applied;
  try {
    const ownDigest = packageStep && needsApply ? plan.planDigest : undefined;
    applied = applyManagedUpgrade(root, plan, args.planDigest ?? ownDigest);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const flags = ['upgrade', '--root', root, '--no-install', ...forwardedFlags(args)];
    const nextCommand = projectArkCommand(root, flags.map(shellQuote).join(' '));
    // A rollback keeps a file that another process changed in the meantime, and names it.
    const unchanged = !message.includes('rollback preserved');
    if (args.json) {
      console.log(JSON.stringify({ outcome: 'error', applied: false, error: message, nextCommand }, null, 2));
    }
    console.error(message);
    if (unchanged) console.error('No project file was changed.');
    console.error(`Next: ${nextCommand}`);
    return exitCodeFor(upgradeOutcome({ error }));
  }
  const launchers = hookLaunchers(root);
  const launcherAction = hookLauncherAction(launchers);
  if (applied.blocked) {
    for (const line of formatHookLaunchers(launchers)) console.error(line);
    console.error(formatRefusedAssets(applied, next).join('\n'));
    if (args.json) {
      console.log(
        managedUpgradeJson(applied, {
          blocked: true,
          outcome: 'blocked',
          reasonCode: applied.reasonCode ?? 'managed-consent-required',
          nextCommand: next,
          hookLaunchers: launchers,
        })
      );
    }
    return exitCodeFor(upgradeOutcome({ blocked: true }));
  }
  if (applied.nothingToApply && !applied.applied) {
    const idle = upgradeOutcome({ nothingToApply: true, applied: false, launcherFailed: launcherAction !== null });
    if (args.json) {
      console.log(
        JSON.stringify(
          { ...applied, outcome: idle.kind, ...(packageStep ? { packageStep } : {}), hookLaunchers: launchers },
          null,
          2
        )
      );
    } else {
      renderManagedUpgrade(applied, { ...view, heading: 'Ark managed upgrade: the project files are up to date.' });
      if (packageStep) console.log(packageStepLine(packageStep));
      for (const line of formatHookLaunchers(launchers)) console.log(line);
      console.log(managedUpgradeResult(applied));
      if (launcherAction) console.log(`Next: ${launcherAction}`);
    }
    return exitCodeFor(idle);
  }
  const postUpgrade = runPostUpgradeVerification(root, {
    strict: args.strict,
    arkCheck: dependencies.arkCheck,
    packageVersion: dependencies.cliVersion,
    ...(dependencies.checkResult ? { checkResult: dependencies.checkResult } : {}),
    ...(typeof dependencies.spawnArchitectureCheck === 'function'
      ? { checkResult: dependencies.spawnArchitectureCheck(root) }
      : {}),
  });
  const waiting = applied.assets.filter((asset) => asset.blocked && !asset.kept);
  const outcome = upgradeOutcome({
    applied: true,
    waiting: waiting.length > 0,
    launcherFailed: launcherAction !== null,
    postUpgrade,
  });
  const verification = {
    mode: postUpgrade.mode,
    exitCode: postUpgrade.exitCode,
    ...(postUpgrade.error ? { error: postUpgrade.error } : {}),
    ...(postUpgrade.stderr ? { stderr: postUpgrade.stderr } : {}),
  };
  // FX05: post-upgrade verification block (advisory, notAScore).
  const postUpgradeChecks = buildPostUpgradeChecks(root, {
    cliVersion: dependencies.cliVersion,
    verification: {
      ...verification,
      verdict: postUpgrade.verdict,
      failing: postUpgrade.failing,
    },
    dualTruth,
  });
  const postUpgradePayload = {
    verdict: postUpgrade.verdict,
    failing: postUpgrade.failing,
    behaviorChanges: postUpgrade.behaviorChanges,
    ...(postUpgrade.error ? { error: postUpgrade.error } : {}),
  };
  const waitingCommand = waiting.length > 0 ? consentCommand({ assets: waiting }, args) : null;
  if (args.json) {
    console.log(
      JSON.stringify(
        {
          ...applied,
          outcome: outcome.kind,
          verification,
          postUpgrade: postUpgradePayload,
          skillDrift: view.skillDrift,
          hostSelection: view.hostSelection,
          postUpgradeChecks,
          hookLaunchers: launchers,
          ...(waitingCommand ? { nextCommand: waitingCommand } : {}),
          ...(packageStep ? { packageStep } : {}),
          ...(!packageStep || dualTruth.dualTruth
            ? {
                packageInstallSkipped: !packageStep,
                packageVersionTruth: dualTruth,
                ...(pinNote ? { note: pinNote } : {}),
              }
            : {}),
        },
        null,
        2
      )
    );
    return exitCodeFor(outcome);
  }
  renderManagedUpgrade(applied, view);
  const checks = postUpgradeChecks.checks.filter((check) => args.verbose || check.ok === false);
  if (checks.length > 0) {
    console.log('Post-upgrade checks (advisory — not a score; never flips the gate):');
    for (const check of checks) {
      const mark = check.ok === true ? 'ok' : check.ok === false ? 'attention' : 'note';
      console.log(`  [${mark}] ${check.id}: ${check.detail}`);
    }
    if (args.verbose) console.log(`  [note] mcp: ${postUpgradeChecks.mcpNote}`);
  }
  if (applied.assets.some((asset) => asset.path === '.codex/hooks.json' && asset.willApply)) {
    console.log('Codex: open /hooks and trust each new or changed Ark hook.');
  }
  if (packageStep) console.log(packageStepLine(packageStep));
  if (pinNote) console.log(`Note: ${pinNote}`);
  console.log(managedUpgradeResult(applied));
  if (args.strict) for (const line of formatPostUpgradeHuman(postUpgrade)) console.log(line);
  else console.log('Architecture verification skipped (--no-strict).');
  for (const line of formatHookLaunchers(launchers)) console.log(line);
  console.log(`Next: ${launcherAction ?? nextAction(postUpgrade, waitingCommand)}`);
  return exitCodeFor(outcome);
}

function nextAction(postUpgrade, waitingCommand) {
  if (postUpgrade.verdict === 'red') return 'fix the failing rules above.';
  if (postUpgrade.verdict === 'error') return 'run arkgate-check --strict-merge to get the verdict.';
  return waitingCommand ?? 'review and commit the changed files.';
}
