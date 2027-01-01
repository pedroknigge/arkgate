/**
 * Migrate command runners and install agent-gate templates.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  arkCommand,
  detectPackageManager,
  execRunner,
  presentLockfiles,
} from '../ark-shared.mjs';
import { projectDirInRepository } from './ci-workflow-files.mjs';
import { withCompactHost } from './compact-router.mjs';
import { hookRunner, npxArkgatePrefixLength } from './package-manager.mjs';
import {
  codexPromptsDir,
  codexSkillsDir,
  codexConfigPath,
  codexHomeHasOwnOrBrokenArk,
  isTempOrUpgradeRoot,
  usesDefaultCodexHome,
  wireCodexMcp,
} from './codex-home.mjs';
import { PREFERRED_MCP_BIN } from './hook-templates.mjs';
import { addMissingArkHooks } from './hook-merge.mjs';
import {
  GENERATED_WORKFLOW,
  buildManagedAssetCatalog,
  mergeableGateFile,
} from './managed-asset-catalog.mjs';
import {
  isManagedAssetCustomizedOnDisk,
  syncManagedManifestFromDisk,
  tryReadManagedManifest,
} from './managed-upgrade.mjs';
import {
  hasCheckArchitectureScript,
  ensureTypecheckScript,
  compactRouterHost,
  inspectArkCiGate,
  writeTemplate,
} from './gate-files.mjs';
import {
  repositoryTopWorkflow,
  repositoryTopWorkflowNote,
  arkCheckCommand,
  checkArchitectureScriptSnippet,
  ensureCheckArchitectureScript,
} from './ci-and-commands.mjs';
import { KNOWN_TOOLS, resolveTools, verifyHostSkillCatalog } from './skill-install.mjs';
import {
  MCP_REGISTRATION_FILES,
  arkMcpRegistrationState,
  mcpRegistrationFilesFor,
  refreshArkMcpRegistration,
  registerArkMcp,
  repairArkMcpRegistration,
} from './mcp-registration.mjs';
import {
  MANAGED_MANIFEST_PATH,
  acceptPathCommand,
  isInstallRecord,
  recordInstall,
  withManagedRecord,
} from './managed-record.mjs';
import { applySkillCatalogFollowup } from './skill-catalog-apply.mjs';
import { installRepoSkillFile, skillInstallNote } from './skill-write.mjs';
import { detectDeployPathQuality } from './deploy-path.mjs';
import {
  COMMAND_GATE_TEXT_FILES,
  HOST_HOOK_FILES,
  PREFERRED_CHECK_BIN,
  RUNNER_BEFORE_ARK,
} from './mcp-adoption.mjs';
import { inspectCodexInstallActivation, printCodexActivationHandoff, reportPartialInstall } from './install-activation.mjs';
import {
  hasHardWriteHook,
  validateHardWriteRequest,
  validateSelectedTools,
} from './enforcement-profiles.mjs';

export { buildManagedAssetCatalog };

/** The runner that the installer writes before an Ark command in this file. */
function runnerForFile(root, rel) {
  return HOST_HOOK_FILES.includes(rel) ? hookRunner(root) : execRunner(root);
}

/** Files that Ark writes whose Ark command does not use the runner of this project. */
export function staleRunnerGateFiles(root) {
  const stale = [];
  const workflow = projectDirInRepository(root) === '.' ? [GENERATED_WORKFLOW] : [];
  for (const rel of [...COMMAND_GATE_TEXT_FILES, ...workflow]) {
    const runners = readRegistration(root, rel)?.match(RUNNER_BEFORE_ARK) ?? [];
    const want = runners.length > 0 ? runnerForFile(root, rel) : '';
    if (runners.some((runner) => runner !== want)) stale.push(rel);
  }
  for (const rel of MCP_REGISTRATION_FILES) {
    const { command, args } = arkMcpRegistrationState(rel, readRegistration(root, rel));
    // `node` starts the installed launcher; an absent or custom launch has no command here.
    if (!command || command === 'node') continue;
    const want = execRunner(root);
    // Unpinned project: a bare `npx <bin>` MCP entry 404s the same way a text command does.
    const barePinnedNpx = want.startsWith('npx ') && npxArkgatePrefixLength(args) === 0;
    if (command !== want.split(' ')[0] || barePinnedNpx) stale.push(rel);
  }
  return stale;
}

/** The migration does not touch the workflow: its setup and install steps change with the runner. */
export function staleRunnerFix(root, stale) {
  const migrate = `run ${arkCommand(root, 'ark-check', '--install-agent-gates --migrate-commands')}`;
  const workflow =
    `change the install step and the runner in ${GENERATED_WORKFLOW}, ` +
    `or delete it and run ${arkCommand(root, 'ark', 'start --apply')} again`;
  return [
    ...(stale.some((rel) => rel !== GENERATED_WORKFLOW) ? [migrate] : []),
    ...(stale.includes(GENERATED_WORKFLOW) ? [workflow] : []),
  ].join('; ');
}

// When more than one lockfile is present the project is ambiguous. detectPackageManager()
// resolves it (package-lock.json wins so a stray pnpm-lock.yaml can't hijack an npm project),
// but the user should know it happened and how to make it explicit — otherwise a leftover
// lockfile silently steers which runner every emitted command uses.
export function warnLockfileConflict(root) {
  const locks = presentLockfiles(root);
  if (locks.length <= 1) return;
  const chosen = detectPackageManager(root);
  const files = { pnpm: 'pnpm-lock.yaml', yarn: 'yarn.lock', npm: 'package-lock.json', bun: 'bun.lock' };
  console.log('');
  console.log(
    `Note: multiple lockfiles present (${locks.map((pm) => files[pm]).join(', ')}). Treating this`
  );
  console.log(
    `as a ${chosen} project — Ark commands use "${execRunner(root)}". If that's wrong, set`
  );
  console.log(
    '"packageManager" in package.json (e.g. "pnpm@9") to declare it, or remove the stray lockfile.'
  );
}

// --migrate-commands: rewrite ONLY the Ark command runner in existing gate files to the
// project's package manager (no --force clobber). Closes the upgrade gap where a repo that
// adopted before the package-manager-aware templates keeps a stale `npx`.
// A registered Ark MCP server gets its current launch command; dual ark-mcp + arkgate-mcp
// residue from partial renames collapses to one.
export function runMigrateCommands(root) {
  withManagedRecord(root, () => migrateCommands(root));
}

function migrateCommands(root) {
  const runner = execRunner(root);
  const changed = [];
  for (const rel of COMMAND_GATE_TEXT_FILES) {
    const full = path.join(root, rel);
    let text;
    try {
      text = fs.readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    let next = text.replace(RUNNER_BEFORE_ARK, runnerForFile(root, rel));
    // Prefer primary product bins in command strings (aliases still work if left alone).
    next = next
      .replace(/\bark-mcp\b(?!\.mjs)/g, PREFERRED_MCP_BIN)
      .replace(/\bark-check\b(?!\.mjs)/g, PREFERRED_CHECK_BIN);
    // Do not blanket-replace bare `ark` — it appears in prose ("Ark check", product name).
    if (next !== text) {
      fs.writeFileSync(full, next);
      changed.push(rel);
    }
  }
  for (const rel of MCP_REGISTRATION_FILES) {
    const full = path.join(root, rel);
    let text;
    try {
      text = fs.readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    const next = repairArkMcpRegistration(rel, text, root);
    if (next !== text) {
      fs.writeFileSync(full, next);
      changed.push(rel);
    }
  }
  const pm = runner === 'pnpm exec' || runner.startsWith('pnpm ') ? 'pnpm' : runner;
  console.log(`Migrated ArkGate command runners to "${pm}" and normalized MCP bins in gate files.`);
  if (changed.length === 0) {
    console.log('  Nothing to change — runners and MCP bins already look correct.');
  } else {
    for (const rel of changed) console.log(`  updated ${rel}`);
    console.log(
      '  (runner + single MCP launch command; customized non-command content is untouched.)'
    );
  }
  const stale = staleRunnerGateFiles(root);
  if (stale.length > 0) console.log(`  Still stale: ${stale.join(', ')} — ${staleRunnerFix(root, stale)}.`);
  warnLockfileConflict(root);
}

/** Text of a host registration file: '' when there is none, null when it cannot be read. */
function readRegistration(root, relativePath) {
  try {
    return fs.readFileSync(path.join(root, relativePath), 'utf8');
  } catch (error) {
    return error?.code === 'ENOENT' ? '' : null;
  }
}

/** Keep registrations that are there current; add one only when `--with-mcp` asks for it. */
function installArkMcpRegistrations(root, tools, args) {
  const requested = args.withMcp ? mcpRegistrationFilesFor(tools) : [];
  return MCP_REGISTRATION_FILES.flatMap((relativePath) => {
    const asked = requested.includes(relativePath);
    const existing = readRegistration(root, relativePath);
    if (existing === null) return asked ? { relativePath, status: 'failed' } : [];
    let next = existing;
    if (asked) next = registerArkMcp(relativePath, existing, root, args.force, tools);
    else if (args.skillsOnly || arkMcpRegistrationState(relativePath, existing).state !== 'managed') return [];
    else next = refreshArkMcpRegistration(relativePath, existing, root);
    if (next === null) return { relativePath, status: 'skipped-non-ark' };
    if (next === existing) return { relativePath, status: 'skipped' };
    return writeTemplate(root, relativePath, next, true);
  });
}

/** False only when the compact AGENTS.md is proven to be as Ark wrote it. A link gives no proof. */
function isEditedRouter(root, content) {
  try {
    return isManagedAssetCustomizedOnDisk(root, 'AGENTS.md', content);
  } catch {
    return true;
  }
}

export function runInstallAgentGates(args) {
  const root = args.root;
  if (args.migrateCommands) {
    runMigrateCommands(root);
    return;
  }
  if (args.tools != null) {
    const selection = validateSelectedTools(args.tools);
    if (!selection.ok) {
      console.error(selection.error);
      process.exitCode = 2;
      return;
    }
    args.tools = selection.tools;
  }
  const writeRequest = validateHardWriteRequest({
    root,
    host: args.requireWriteHook,
    tools: args.tools,
    force: args.force,
  });
  if (!writeRequest.ok) {
    console.error(writeRequest.error);
    process.exitCode = 2;
    return;
  }
  if (writeRequest.host && args.tools == null) {
    args.tools = writeRequest.tools;
  }
  if (writeRequest.host && args.skillsOnly && !hasHardWriteHook(root, writeRequest.host)) {
    console.error(
      `--skills-only cannot install the requested ${writeRequest.host} hard-write hook. ` +
      'Remove --skills-only or omit --require-write-hook.'
    );
    process.exitCode = 2;
    return;
  }
  const hasCheckScript = hasCheckArchitectureScript(root);
  // S4.2: when a managed-upgrade manifest is already present, a bare
  // --install-agent-gates (no --force / --compact) defaults to skills-only so a
  // refresh cannot clobber customized gates or invalidate upgrade planDigest.
  // Missing AGENTS still gets a full install (gates need repair).
  const manifest = tryReadManagedManifest(root);
  const managedPresent = manifest !== null && !isInstallRecord(manifest);
  let defaultedSkillsOnly = false;
  if (
    managedPresent &&
    !args.skillsOnly &&
    !args.compact &&
    !args.force &&
    fs.existsSync(path.join(root, 'AGENTS.md'))
  ) {
    args.skillsOnly = true;
    defaultedSkillsOnly = true;
  }
  // Without --tools, a compact run keeps the host that AGENTS.md already names.
  const priorCompactHost = compactRouterHost(root);
  const keptHost = KNOWN_TOOLS.includes(priorCompactHost) ? priorCompactHost : null;
  const { tools, source } = args.compact && args.tools == null
    ? { tools: new Set(keptHost ? [keptHost] : []), source: keptHost ? 'compact-kept' : 'compact-none' }
    : resolveTools(args);
  if (args.compact && tools.size > 1) {
    console.error('--compact accepts exactly one selected host. Pass --tools <host>.');
    process.exitCode = 2;
    return;
  }
  const toolSource =
    source === 'explicit'
      ? 'from --tools'
      : source === 'detected'
        ? 'auto-detected from config dirs'
        : source === 'compact-kept'
          ? 'from AGENTS.md'
        : source === 'compact-none'
          ? 'no active host detected'
        : 'default set — no agent config dirs found';
  console.log(`Agent gates for: ${[...tools].sort().join(', ')} (${toolSource})`);
  // Progressive disclosure (3.9.0): compact = router; skills-only = expert pack.
  if (!args.json) {
    const host = [...tools][0];
    const later = host ? ` --tools ${host}` : '';
    if (args.compact) console.log(`Profile: compact router. Expert skills later: ${arkCommand(root, 'ark-check', `--install-agent-gates --skills-only${later} --force`)}`);
    else if (defaultedSkillsOnly) {
      console.log(
        `Profile: skills-only refresh (default — ${MANAGED_MANIFEST_PATH} present). ` +
          'Full gate rewrite: re-run with --force (preserves customized content-identity assets and recomputes managed digest).'
      );
    } else if (args.skillsOnly) console.log('Profile: expert skill pack only (refreshes /ark-*; leaves customized gates).');
    else console.log('Profile: full agent gates. Compact-only onboarding: ark start.');
  }
  // --skills-only refreshes just the canonical /ark-* skills, which are safe to
  // overwrite (they track the package). The gate/instruction files (AGENTS.md,
  // settings.json, CI workflow, rules) are the ones users customize, so a plain
  // `--force` clobbers them — this is the safe way to pick up new skill versions.
  // Do not mutate package.json under --skills-only (typecheck bootstrap is gates/CI).
  const earlyWritten = new Set();
  if (!args.skillsOnly) {
    // S4.4: always write check:architecture on gate install / start (including compact).
    const checkBootstrap = ensureCheckArchitectureScript(root, { write: true });
    if (checkBootstrap.changed) earlyWritten.add('package.json');
    if (checkBootstrap.changed && !args.json) {
      console.log(
        `Added package.json script "check:architecture": "${checkBootstrap.script}" (local/CI parity).`
      );
    }
    // Bootstrap typecheck before CI template so generated workflow includes the step.
    const typecheckBootstrap = ensureTypecheckScript(root, { write: !args.compact });
    if (typecheckBootstrap.changed && !args.compact) earlyWritten.add('package.json');
    if (typecheckBootstrap.changed && !args.compact && !args.json) {
      console.log(
        `Added package.json script "typecheck": "${typecheckBootstrap.script}" (tsconfig present; local/CI parity).`
      );
    }
    if (typecheckBootstrap.reason === 'no-typescript' && !args.compact && !args.json) {
      console.log(
        'tsconfig/jsconfig found but typescript is not a dependency — skipped the "typecheck" script and CI step (add typescript as a devDependency, then "typecheck": "tsc --noEmit").'
      );
    }
  }
  const catalog = buildManagedAssetCatalog({
    root,
    tools,
    compact: args.compact,
    skillsOnly: args.skillsOnly,
    codexMcpSnippet: args.withMcp,
  });
  const { skills, version } = catalog;
  const assetKindByPath = new Map(
    catalog.assets.map((asset) => [asset.relativePath, asset.kind ?? 'gate'])
  );
  const templates = catalog.assets.map(({ relativePath, content }) => [relativePath, content]);

  const results = templates.map(([relativePath, content]) => {
    // S4.1: preserve content-identity customized/conflicted managed assets even under --force.
    const kind = assetKindByPath.get(relativePath) ?? 'gate';
    if (kind === 'skill') {
      return installRepoSkillFile(root, relativePath, content, version, args.force);
    }
    if (
      args.force &&
      managedPresent &&
      isManagedAssetCustomizedOnDisk(root, relativePath, content, kind)
    ) {
      const existing = readRegistration(root, relativePath);
      const upgraded = addMissingArkHooks(relativePath, existing, content) ?? existing;
      if (upgraded !== existing) return writeTemplate(root, relativePath, upgraded, true);
      return { relativePath, status: 'skipped-customized' };
    }
    const merge = mergeableGateFile(relativePath, args.force);
    if (merge) {
      // Upsert Ark's entry into a shared host file without --force; never wipe sibling keys.
      let existing = '';
      try {
        existing = fs.readFileSync(path.join(root, relativePath), 'utf8');
      } catch {
        // Missing file → write the generated Ark template.
      }
      if (!existing) return writeTemplate(root, relativePath, content, true);
      const merged = merge.fn(existing, content);
      if (merged == null) {
        // Unmergeable file: never guess. --force replaces it only where that is explicit consent.
        return merge.forceReplaces && args.force
          ? writeTemplate(root, relativePath, content, true)
          : { relativePath, status: 'skipped-non-ark' };
      }
      if (merged === existing) return { relativePath, status: 'skipped' };
      return writeTemplate(root, relativePath, merged, true);
    }
    const isRouter = args.compact && relativePath === 'AGENTS.md' && priorCompactHost !== null;
    if (isRouter && !args.force && isEditedRouter(root, content)) {
      // The user edited this router: change only the parts that Ark writes in it.
      const existing = readRegistration(root, relativePath);
      const next = withCompactHost(existing, root, priorCompactHost, [...tools][0] ?? 'none');
      if (next === null || next === existing) return { relativePath, status: 'skipped' };
      return writeTemplate(root, relativePath, next, true);
    }
    return writeTemplate(root, relativePath, content, args.force || isRouter);
  });
  results.push(...installArkMcpRegistrations(root, tools, args));

  console.log(
    `Ark agent gate templates (scope=repo; source=${version ? `arkgate@${version}` : 'arkgate@unknown'}):`
  );
  let staleSkipped = 0;
  let preservedCustomized = 0;
  for (const result of results) {
    const marker =
      result.status === 'written'
        ? 'wrote'
        : result.status === 'merged'
          ? 'merged'
          : result.status === 'skipped-non-ark'
            ? 'kept'
            : result.status === 'skipped-customized'
              ? 'kept'
              : result.status === 'failed'
                ? 'FAILED'
                : 'skipped';
    // A skipped skill reads as "you're fine" — but it may be a version behind.
    // Say which, so the user isn't left guessing (and knows the safe refresh cmd).
    let note = '';
    if (result.status === 'skipped-customized') {
      preservedCustomized += 1;
      note = '  (customized — content-identity preserved)';
    } else if (result.status === 'skipped' && result.skillPlan) {
      note = `  (${skillInstallNote(result.skillPlan)})`;
      if (result.skillPlan.reason === 'existing-preserved') {
        staleSkipped += 1;
      }
    }
    console.log(`  ${marker.padEnd(7)} ${result.relativePath}${note}`);
  }
  if (preservedCustomized > 0 && !args.json) {
    const kept = results.filter((result) => result.status === 'skipped-customized');
    console.log(
      `  ${preservedCustomized} customized managed asset(s) preserved. To replace them (their edits are lost):`
    );
    console.log(`    ${acceptPathCommand(root, kept.map((result) => result.relativePath))}`);
  }
  if (staleSkipped > 0 && !args.skillsOnly) {
    console.log('');
    console.log(
      `  ${staleSkipped} skill(s) are outdated but were left untouched. Refresh them with:`
    );
    console.log(`    ${arkCommand(root, 'ark-check', '--install-agent-gates --skills-only --force')}`);
  }

  const { skillNames, homeResults } = applySkillCatalogFollowup({
    root,
    tools,
    skills,
    version,
    args,
  });

  // Optional legacy/home fallback. A project-scoped .codex/config.toml registration
  // (above) is preferred: it avoids cross-project primary binding conflicts.
  //
  // Skip home MCP mutation when the project root is a temp/upgrade scratch *and*
  // CODEX_HOME is the default (~/.codex). Fixtures and agent smokes must not rewrite
  // the developer's real config.toml with a temp --root. --codex-home still refreshes
  // home *skills* below; MCP binding of a temp root into default home is never safe.
  // A redirected CODEX_HOME (tests/isolation) may still wire as requested.
  let codexMcp = null;
  const codexProjectConfig = '.codex/config.toml';
  const projectCodexMcp =
    arkMcpRegistrationState(codexProjectConfig, readRegistration(root, codexProjectConfig)).state !==
    'absent';
  const wantCodexWire =
    !args.compact &&
    args.codexHome &&
    (args.withMcp || (!args.skillsOnly && codexHomeHasOwnOrBrokenArk(root)));
  const skipHomeWire =
    wantCodexWire &&
    ((isTempOrUpgradeRoot(root) && usesDefaultCodexHome()) || projectCodexMcp);
  if (wantCodexWire && !skipHomeWire) {
    codexMcp = wireCodexMcp(root, args.force);
    console.log('');
    console.log(`Codex MCP registration (${codexMcp.file}):`);
    if (codexMcp.status === 'written-multi') {
      console.log(
        `  ${'wrote'.padEnd(7)} [mcp_servers.${codexMcp.table}] (multi-project — primary [mcp_servers.ark] left unchanged; --force rebinds primary)`
      );
    } else if (codexMcp.status === 'skipped') {
      console.log(`  ${'skipped'.padEnd(7)} [mcp_servers.ark] already present (use --force to overwrite)`);
    } else if (codexMcp.status === 'failed') {
      console.log(`  ${'FAILED'.padEnd(7)} [mcp_servers.ark] (${codexMcp.message})`);
    } else {
      const verb = codexMcp.status === 'updated' ? 'updated' : 'wrote';
      console.log(`  ${verb.padEnd(7)} [mcp_servers.ark] with absolute paths`);
      console.log('          RESTART Codex — it does not hot-load MCP servers.');
      console.log(
        '          Then expect: tools ark_identity, ark_manifest, validate_code, ark_check, ark_coverage, ark_place.'
      );
    }
  } else if (skipHomeWire) {
    const reason = projectCodexMcp ? 'project-config' : 'temp-root';
    codexMcp = { status: 'skipped', file: codexConfigPath(), reason };
    if (projectCodexMcp && !args.json) {
      console.log('');
      console.log(
        'Skip Codex home MCP — project .codex/config.toml is the binding. Home config pointing at another checkout is leftover; do not rebind it from this install.'
      );
    }
  }

  const { codexProjectConfigured, runtimeActivation } =
    inspectCodexInstallActivation(root, tools.has('codex') && !args.skillsOnly);
  if (reportPartialInstall({
    root,
    tools,
    withMcp: args.withMcp,
    codexHome: args.codexHome,
    results,
    homeResults,
    earlyWritten,
    codexMcp,
    runtimeActivation,
  })) {
    process.exitCode = 1;
    return;
  }
  if (writeRequest.host) {
    if (!hasHardWriteHook(root, writeRequest.host)) {
      console.error(`\nFailed to verify the ${writeRequest.host} hard-write hook after install.`);
      process.exitCode = 1;
      return;
    }
    console.log(`\nHard-write hook verified for ${writeRequest.host}.`);
  }
  if (!managedPresent || !args.force) {
    recordInstall(root, {
      assets: catalog.assets,
      hosts: [...tools].sort(),
      profile: args.compact ? 'compact' : 'full',
      updateOnly: args.skillsOnly,
    });
  }
  // S4.1: after --force, recompute ark.managed.json so a prior upgrade planDigest
  // is not left silently broken (field: force clobber → digest mismatch).
  const wroteManaged =
    results.some((r) => r.status === 'written' || r.status === 'merged') ||
    homeResults.some((r) => r.status === 'written');
  if (args.force && managedPresent) {
    try {
      const sync = syncManagedManifestFromDisk(root, {
        tools: [...tools],
        profile: args.compact ? 'compact' : 'full',
      });
      if (!args.json) {
        console.log('');
        console.log(
          sync.wrote
            ? `Recomputed ${MANAGED_MANIFEST_PATH} after --force (planDigest ${sync.planDigest.slice(0, 18)}…). Run a fresh ark upgrade preview before --apply.`
            : `${MANAGED_MANIFEST_PATH} already matches on-disk content after --force.`
        );
      }
    } catch (error) {
      if (!args.json) {
        console.log('');
        console.log(
          `Warning: could not recompute ${MANAGED_MANIFEST_PATH} after --force (${error instanceof Error ? error.message : String(error)}). Run a new ark upgrade preview before --apply.`
        );
      }
    }
  } else if (args.force && wroteManaged && !args.skillsOnly) {
    // No prior manifest: still warn that any in-flight upgrade preview is stale.
    if (!args.json) {
      console.log('');
      console.log(
        'Note: --force rewrote gate files. If you had an ark upgrade preview open, run a new preview (planDigest changed).'
      );
    }
  }

  const topWorkflow =
    args.skillsOnly || inspectArkCiGate(root).present
      ? null
      : repositoryTopWorkflow(root, detectDeployPathQuality(root));
  if (topWorkflow) console.log(`\n${repositoryTopWorkflowNote(topWorkflow)}`);

  console.log('');
  console.log('Next steps:');
  console.log('  1. Review the generated files and commit the ones that match your tools.');
  console.log(`  2. Run: ${arkCheckCommand(root)}`);
  if (!hasCheckScript && !hasCheckArchitectureScript(root)) {
    console.log('  3. Add the package.json alias if you want `run check:architecture`:');
    console.log(`     ${checkArchitectureScriptSnippet(root)}`);
  }
  if (tools.has('antigravity') && !args.compact) {
    console.log('');
    console.log('  Antigravity: PreToolUse deny is hard for listed write tools when hooks are trusted.');
    console.log('    - Install path: `.agents/hooks.json` (+ GEMINI.md for legacy Gemini consumers).');
    console.log('    - Trust project hooks; pair with required CI --strict-merge.');
  }
  if (tools.has('opencode') && !args.compact) {
    console.log('');
    console.log('  OpenCode write path (honest):');
    console.log('    - Local: no write hook. Run the check above after edits (optional experimental plugin only).');
    console.log('    - Hard merge backstop: CI --strict-merge + required status check.');
    console.log('    - Not equivalent to Claude/Grok/Antigravity PreToolUse hard-write.');
  }
  if (tools.has('fx') && !args.compact) {
    console.log('');
    console.log('  fx write path (honest):');
    console.log('    - Local: no write hook on stable fx (command hooks are the fx dev channel only).');
    console.log('    - Skills: `.agents/skills` (do not also copy the same names into `.fx/skills`).');
    console.log('    - MCP: optional `.mcp.json` (command array). Trust with `/trust` or `/mcp approve`.');
    console.log('    - Hard merge backstop: CI --strict-merge + required status check.');
  }
  if ((tools.has('codex') || args.codexHome)) {
    console.log('');
    if (projectCodexMcp && tools.has('codex') && !args.skillsOnly) {
      printCodexActivationHandoff(root, codexProjectConfigured, runtimeActivation);
    }
    if (codexMcp && codexMcp.status !== 'failed') {
      console.log(
        `  Codex: ark MCP registered in ${codexMcp.file} — restart Codex, then bind with ` +
          '`ark_identity` and read the contract with `ark_manifest`.'
      );
    }
    if (tools.has('codex') && !args.compact) {
      console.log('  Codex write path (honest):');
      console.log('    - Local: .codex/hooks.json PreToolUse hard-blocks a complete local apply_patch (Codex CLI / local Desktop) once the project is trusted and a hook run is runtime-observed; on disk it is configured, not verified.');
      console.log('    - Outside that claim (hosted tools, hook opt-out, shell writes, incomplete patch reconstruction): CI --strict-merge + required status check.');
      console.log('    - Codex skips a new or changed hook until you trust it: open /hooks and review each Ark hook.');
      console.log('    - Repair envelopes may emit, but Codex reinjection is not guaranteed (unlike Claude/Grok hard-write + repair).');
    }
    if (args.codexHome) {
      // Report what the home write actually did (it is skipped when the project catalog exists).
      if (homeResults.some((r) => r.status === 'written')) {
        console.log(
          `  Codex: refreshed home skills under ${codexSkillsDir()}/<name>/SKILL.md (Codex skill catalog).`
        );
      } else if (homeResults.some((r) => r.status === 'failed')) {
        console.log(`  Codex: home skills NOT written under ${codexSkillsDir()} (see failures above).`);
      } else if (homeResults.length === 0) {
        console.log(
          '  Codex: home skills not written — project .agents/skills is the catalog (Codex reads repo scope).'
        );
      } else {
        console.log(`  Codex: home skills under ${codexSkillsDir()} already current (no changes).`);
      }
    } else if (tools.has('codex') && skills.length > 0 && !args.compact) {
      console.log(
        '  Codex: project skills at `.agents/skills/<name>/SKILL.md` (Agent Skills REPO scope).'
      );
      console.log(
        `  Optional multi-project home copy: ${arkCommand(root, 'ark-check', '--install-agent-gates --codex-home')}`
      );
      console.log(
        `  (writes $CODEX_HOME/skills; legacy flat prompts at ${codexPromptsDir()} are not the skill catalog).`
      );
      // Best-effort note when dead prompts still sit under the repo.
      try {
        const promptDir = path.join(root, '.codex', 'prompts');
        if (fs.existsSync(promptDir)) {
          const legacy = fs.readdirSync(promptDir).filter((n) => /^ark-[a-z0-9-]+\.md$/.test(n));
          if (legacy.length > 0) {
            console.log(
              `  Note: ignoring ${legacy.length} legacy .codex/prompts/ark-*.md file(s) — not loadable as Codex skills.`
            );
          }
        }
      } catch {
        // ignore
      }
    }
  }

  // Post-install: AGENTS.md /ark-* refs must exist in each selected host catalog.
  // Compact routers intentionally omit those refs (package/MCP is the router).
  if (!args.compact && skills.length > 0) {
    const catalog = verifyHostSkillCatalog(root, tools, {
      skillNames: skills.map(([name]) => name),
    });
    if (!catalog.ok) {
      console.log('');
      console.error(
        `Skill catalog verification failed: ${catalog.missing.length} AGENTS.md /ark-* reference(s) missing from host catalogs.`
      );
      for (const miss of catalog.missing.slice(0, 12)) {
        console.error(`  missing ${miss.tool}: ${miss.path}`);
      }
      if (catalog.missing.length > 12) {
        console.error(`  …and ${catalog.missing.length - 12} more`);
      }
      process.exitCode = 1;
      return;
    }
    if (catalog.checkedTools.length > 0 && catalog.referenced.length > 0) {
      console.log('');
      console.log(
        `Skill catalog verified: ${catalog.referenced.length} AGENTS.md /ark-* skill(s) present for ${catalog.checkedTools.join(', ')}.`
      );
    }
  }
  warnLockfileConflict(root);
}
