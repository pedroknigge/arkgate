/**
 * ACS04 — version-matched agent contract projection (Tooling I/O).
 *
 * Gathers package version + ark.config layers + diagnostic short list, then
 * builds/merges the non-authoritative projection via Domain pure helpers.
 * Never prompts. Projection is never a gate input.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  AGENT_PROJECTION_NON_ENFORCEMENT_LABEL,
  ARK_AGENT_PROJECTION_SCHEMA_VERSION,
  DEFAULT_AGENT_PROJECTION_RULE_IDS,
  buildAgentProjectionBlock,
  buildAgentProjectionMeta,
  extractAgentProjectionBlock,
  mergeAgentProjectionDocument,
  parseAgentProjectionStamp,
  projectionMatchesPackageVersion,
} from './agent-projection.mjs';
import { getDiagnosticCatalogEntry } from './diagnostic-catalog.mjs';
import {
  arkCheckCommand,
  loadConfigLayersForAgents,
} from './ci-and-commands.mjs';
import { compactRouterHost, isSelfHostedLibraryAgents } from './gate-files.mjs';
import { isUnmodifiedProjection } from './legacy-gate-identity.mjs';
import { withManagedRecord } from './managed-record.mjs';
import { resolveEffectiveProjectRoot } from './project-root.mjs';
import { arkPackageVersion } from './skill-install.mjs';

function packageVersionFallback() {
  try {
    const pkgPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * Resolve catalog short-list entries (ruleId + title) from the public catalog.
 * @param {readonly string[]|null|undefined} [ruleIds]
 */
function resolveProjectionCatalogShortList(ruleIds) {
  const ids =
    Array.isArray(ruleIds) && ruleIds.length > 0 ? ruleIds : DEFAULT_AGENT_PROJECTION_RULE_IDS;
  return ids.map((ruleId) => {
    const entry = getDiagnosticCatalogEntry(ruleId);
    return {
      ruleId,
      title: entry?.title ?? ruleId,
    };
  });
}

function resolveProjectContract(options) {
  const startRoot = path.resolve(options.root || process.cwd());
  const configName = options.config || 'ark.config.json';
  let resolvedRoot = startRoot;
  let configPath = null;
  try {
    const resolved = resolveEffectiveProjectRoot(startRoot, {
      configName,
      writeMode: false,
    });
    resolvedRoot = path.resolve(resolved.root || startRoot);
    if (resolved.configFound && resolved.configPath) configPath = path.resolve(resolved.configPath);
  } catch {
    resolvedRoot = startRoot;
  }
  return { resolvedRoot, configPath: configPath ?? path.resolve(resolvedRoot, configName) };
}

/**
 * Pure-ish facts for Domain build (after path/config load).
 * @param {{
 *   root?: string,
 *   config?: string,
 *   arkgateVersion?: string,
 *   host?: string|null,
 *   profile?: 'compact'|'full'|null,
 *   layers?: Array<{name?: string, patterns?: string[], intentPrefixes?: string[], prefixes?: string[]}>|null,
 *   checkCommand?: string|null,
 * }} [options]
 */
function collectAgentProjectionFacts(options = {}) {
  const { resolvedRoot, configPath } = resolveProjectContract(options);

  const version =
    (typeof options.arkgateVersion === 'string' && options.arkgateVersion.trim()) ||
    arkPackageVersion() ||
    packageVersionFallback();

  let layers = options.layers;
  if (layers === undefined) {
    // Read the contract the caller named (--config), not a hardcoded ark.config.json.
    layers = loadConfigLayersForAgents(resolvedRoot, configPath);
  }

  const layerSummaries = Array.isArray(layers)
    ? layers.map((layer) => ({
        name: layer.name ?? layer.layer ?? 'Unknown',
        patterns: layer.patterns ?? [],
        intentPrefixes: layer.intentPrefixes ?? layer.prefixes ?? [],
      }))
    : [];

  const profile =
    options.profile === 'compact' || options.profile === 'full'
      ? options.profile
      : null;

  const checkCommand =
    typeof options.checkCommand === 'string' && options.checkCommand.trim()
      ? options.checkCommand.trim()
      : arkCheckCommand(resolvedRoot);

  const host =
    typeof options.host === 'string' && options.host.trim()
      ? options.host.trim().toLowerCase()
      : null;

  return {
    arkgateVersion: version,
    checkCommand,
    layers: layerSummaries,
    catalogShortList: resolveProjectionCatalogShortList(),
    host,
    profile: profile ?? 'full',
    diagnosticsDocsPath: 'docs/diagnostics.md',
    resolvedRoot,
  };
}

/**
 * Build projection block + meta for a project (no write).
 * @param {Parameters<typeof collectAgentProjectionFacts>[0]} [options]
 */
function buildProjectAgentProjection(options = {}) {
  const facts = collectAgentProjectionFacts(options);
  const block = buildAgentProjectionBlock(facts);
  const meta = buildAgentProjectionMeta(facts);
  return { facts, block, meta };
}

/**
 * Plan a merge into AGENTS.md (default path) without writing.
 * @param {{
 *   root?: string,
 *   config?: string,
 *   arkgateVersion?: string,
 *   host?: string|null,
 *   profile?: 'compact'|'full'|null,
 *   agentsPath?: string,
 *   targetRelativePath?: string,
 * }} [options]
 */
export function planAgentProjectionRefresh(options = {}) {
  const built = buildProjectAgentProjection(options);
  const root = built.facts.resolvedRoot;
  const relativePath = options.targetRelativePath || options.agentsPath || 'AGENTS.md';
  const absolutePath = path.isAbsolute(relativePath)
    ? relativePath
    : path.join(root, relativePath);

  let existing = null;
  if (fs.existsSync(absolutePath)) {
    try {
      existing = fs.readFileSync(absolutePath, 'utf8');
    } catch {
      existing = null;
    }
  }

  const selfHosted = Boolean(existing && isSelfHostedLibraryAgents(existing));
  const merge = mergeAgentProjectionDocument(existing, built.block);
  const stamp = parseAgentProjectionStamp(built.block);
  const existingStamp = existing ? parseAgentProjectionStamp(existing) : { arkgateVersion: null };
  const versionMatch = projectionMatchesPackageVersion(built.block, built.facts.arkgateVersion);
  const existingVersionMatch = existing
    ? projectionMatchesPackageVersion(existing, built.facts.arkgateVersion)
    : false;
  const extracted = existing ? extractAgentProjectionBlock(existing) : { block: null };

  return {
    root,
    path: absolutePath,
    relativePath: path.isAbsolute(relativePath)
      ? path.relative(root, relativePath) || 'AGENTS.md'
      : relativePath,
    selfHosted,
    action: merge.action,
    wouldWrite: merge.action !== 'unchanged',
    contentIdentity: merge.contentIdentity,
    previousBlockPresent: extracted.block != null,
    preservedOutsideBlock: merge.preservedOutsideBlock,
    packageVersion: built.facts.arkgateVersion,
    stampedVersion: stamp.arkgateVersion,
    existingStampedVersion: existingStamp.arkgateVersion,
    versionMatch,
    existingVersionMatch,
    nonAuthoritative: true,
    nonEnforcementLabel: AGENT_PROJECTION_NON_ENFORCEMENT_LABEL,
    schemaVersion: ARK_AGENT_PROJECTION_SCHEMA_VERSION,
    meta: built.meta,
    block: built.block,
    nextContent: merge.content,
  };
}

function realPath(file) {
  try {
    return fs.realpathSync(file);
  } catch {
    return null;
  }
}

/** True for a link to a file that is not in the project, or to nothing. */
function linksOutside(root, file) {
  if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) return false;
  const real = realPath(file);
  return real === null || !real.startsWith(realPath(root) + path.sep);
}

/**
 * Apply a planned projection refresh (write file).
 * @param {ReturnType<typeof planAgentProjectionRefresh>} plan
 * @param {{ write?: boolean }} [opts]
 */
function applyAgentProjectionRefresh(plan, opts = {}) {
  const shouldWrite = opts.write !== false;
  if (!plan.wouldWrite) {
    return { wrote: false, action: plan.action, path: plan.path };
  }
  if (!shouldWrite) {
    return { wrote: false, action: plan.action, path: plan.path, dryRun: true };
  }
  if (linksOutside(plan.root, plan.path)) {
    return { wrote: false, action: 'link-outside-project', path: plan.path };
  }
  fs.mkdirSync(path.dirname(plan.path), { recursive: true });
  fs.writeFileSync(plan.path, plan.nextContent.endsWith('\n') ? plan.nextContent : `${plan.nextContent}\n`);
  return { wrote: true, action: plan.action, path: plan.path };
}

/** True when one of AGENTS.md and CLAUDE.md is a link to the other. The one file has one block. */
function isOneInstructionFile(root) {
  const agents = realPath(path.join(root, 'AGENTS.md'));
  return agents !== null && agents === realPath(path.join(root, 'CLAUDE.md'));
}

/**
 * A compact AGENTS.md router stays compact, for the host that it selects. A file that is also
 * CLAUDE.md keeps the profile and the host of its block.
 */
function agentsRouterSelection(args) {
  const { resolvedRoot: root } = resolveProjectContract(args);
  const router = compactRouterHost(root);
  const [, profile = null, host = null] =
    router === null && isOneInstructionFile(root)
      ? (BLOCK_SELECTION.exec(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8')) ?? [])
      : [null, router === null ? null : 'compact', router === 'none' ? null : router];
  return { host: args.host ?? host, profile: args.profile ?? profile };
}

const BLOCK_SELECTION = /^- \*\*profile:\*\* `(compact|full)`(?: · \*\*host:\*\* `([a-z]+)`)?/m;

const PROJECTION_BLOCK =
  /<!--\s*arkgate:agent-projection:begin\b[^>]*-->[\s\S]*?<!--\s*arkgate:agent-projection:end\s*-->/i;

/** The text of an instruction file outside its Ark block. */
export const withoutProjection = (text) => text.replace(PROJECTION_BLOCK, '');

/**
 * Projection blocks that an upgrade brings up to date. Only the block changes, only in a file that
 * has one, and only when nobody edited it. A block that is current is not listed.
 * @returns {{ relativePath: string, edited: boolean, before: string, after: string }[]}
 */
export function planProjectionUpgrade(root) {
  if (!fs.existsSync(path.join(root, 'ark.config.json'))) return [];
  const agents = { targetRelativePath: 'AGENTS.md', ...agentsRouterSelection({ root }) };
  const isLink = fs.lstatSync(path.join(root, 'AGENTS.md'), { throwIfNoEntry: false })?.isSymbolicLink();
  const targets = isOneInstructionFile(root)
    ? [{ ...agents, targetRelativePath: isLink ? 'CLAUDE.md' : 'AGENTS.md' }]
    : [agents, { targetRelativePath: 'CLAUDE.md', host: 'claude' }];
  return targets.flatMap((target) => {
    const plan = planAgentProjectionRefresh({ root, ...target });
    if (plan.root !== path.resolve(root) || plan.selfHosted || plan.action !== 'block-replaced') return [];
    const before = fs.readFileSync(plan.path, 'utf8');
    const [found] = PROJECTION_BLOCK.exec(before);
    const next = plan.block.trimEnd();
    const edited = !isUnmodifiedProjection({
      root,
      block: found.replace(/\r\n/g, '\n'),
      target: next,
      stamped: plan.existingStampedVersion,
      version: plan.packageVersion,
    });
    const text = found.includes('\r\n') ? next.replace(/\n/g, '\r\n') : next;
    return { relativePath: plan.relativePath, edited, before, after: before.replace(found, () => text) };
  });
}

/**
 * CLI entry for `ark agents-md`. Never prompts.
 *
 * Flags (via args object):
 * - write / apply: merge projection into AGENTS.md
 * - check: exit 1 when stamp missing or version ≠ package (Ark-owned or block present)
 * - stdout: print projection block only
 * - json: machine-readable plan / result
 *
 * @param {{
 *   root?: string,
 *   config?: string,
 *   json?: boolean,
 *   write?: boolean,
 *   apply?: boolean,
 *   check?: boolean,
 *   stdout?: boolean,
 *   host?: string,
 *   profile?: 'compact'|'full',
 *   arkgateVersion?: string,
 *   writeOut?: (line: string) => void,
 *   writeErr?: (line: string) => void,
 * }} args
 * @returns {number} exit code
 */
export function runAgentProjectionCommand(args = {}) {
  const writeOut = args.writeOut ?? ((line) => console.log(line));
  const writeErr = args.writeErr ?? ((line) => console.error(line));
  const asJson = args.json === true || process.env.CI === '1' || process.env.CI === 'true';
  const doWrite = args.write === true || args.apply === true;
  const checkOnly = args.check === true;
  const stdoutOnly = args.stdout === true;

  try {
    const plan = planAgentProjectionRefresh({
      root: args.root,
      config: args.config,
      ...agentsRouterSelection(args),
      arkgateVersion: args.arkgateVersion,
    });
    const claudePlan = planAgentProjectionRefresh({
      root: args.root,
      config: args.config,
      host: args.host || 'claude',
      profile: args.profile,
      arkgateVersion: args.arkgateVersion,
      targetRelativePath: 'CLAUDE.md',
    });
    if (isOneInstructionFile(plan.root)) Object.assign(claudePlan, { wouldWrite: false, action: 'same-file' });

    if (stdoutOnly) {
      if (asJson) {
        writeOut(
          JSON.stringify(
            {
              schemaVersion: plan.schemaVersion,
              arkgateVersion: plan.packageVersion,
              nonAuthoritative: true,
              meta: plan.meta,
              block: plan.block,
            },
            null,
            2
          )
        );
      } else {
        writeOut(plan.block.endsWith('\n') ? plan.block.slice(0, -1) : plan.block);
      }
      return 0;
    }

    if (checkOnly) {
      // Drift: missing projection when file exists, or stamped version ≠ package.
      const hasFile = fs.existsSync(plan.path);
      const hasBlock = plan.previousBlockPresent;
      let ok = true;
      const reasons = [];
      if (hasFile && hasBlock && !plan.existingVersionMatch) {
        ok = false;
        reasons.push(
          `projection stamp ${plan.existingStampedVersion ?? '(none)'} ≠ package ${plan.packageVersion}`
        );
      }
      if (hasFile && !hasBlock && !plan.selfHosted) {
        // Consumer AGENTS without projection is drift for version-matched installs.
        ok = false;
        reasons.push('AGENTS.md is missing the managed agent-projection block');
      }
      // Self-hosted mother-repo may omit the block until maintainers insert it; not a hard fail
      // unless a block is present with the wrong version.
      if (plan.selfHosted && hasBlock && !plan.existingVersionMatch) {
        ok = false;
      }

      if (asJson) {
        writeOut(
          JSON.stringify(
            {
              ok,
              check: true,
              reasons,
              packageVersion: plan.packageVersion,
              existingStampedVersion: plan.existingStampedVersion,
              previousBlockPresent: plan.previousBlockPresent,
              selfHosted: plan.selfHosted,
              nonAuthoritative: true,
              path: plan.relativePath,
            },
            null,
            2
          )
        );
      } else if (ok) {
        writeOut(
          `agent projection OK — package ${plan.packageVersion}` +
            (hasBlock ? ` (stamped ${plan.existingStampedVersion})` : ' (no block; self-hosted or absent)')
        );
      } else {
        writeErr(`agent projection drift: ${reasons.join('; ')}`);
        writeErr(`Fix: ark agents-md --write  (regenerates the managed block; never a gate input)`);
      }
      return ok ? 0 : 1;
    }

    let applyResult = { wrote: false, action: plan.action, path: plan.path };
    let claudeApply = { wrote: false, action: claudePlan.action, path: claudePlan.path };
    if (doWrite) {
      applyResult = withManagedRecord(plan.root, () =>
        applyAgentProjectionRefresh(plan, { write: true })
      );
      claudeApply = applyAgentProjectionRefresh(claudePlan, { write: true });
    }

    if (asJson) {
      writeOut(
        JSON.stringify(
          {
            schemaVersion: plan.schemaVersion,
            arkgateVersion: plan.packageVersion,
            nonAuthoritative: true,
            path: plan.relativePath,
            hosts: {
              agentsMd: { path: plan.relativePath, wrote: applyResult.wrote, action: applyResult.action },
              claudeMd: {
                path: claudePlan.relativePath,
                wrote: claudeApply.wrote,
                action: claudeApply.action,
              },
            },
            action: applyResult.action,
            wrote: applyResult.wrote,
            wouldWrite: plan.wouldWrite,
            contentIdentity: plan.contentIdentity,
            preservedOutsideBlock: plan.preservedOutsideBlock,
            selfHosted: plan.selfHosted,
            meta: plan.meta,
            ...(doWrite ? {} : { preview: true, block: plan.block }),
          },
          null,
          2
        )
      );
      return 0;
    }

    if (doWrite) {
      for (const [file, result] of [[plan, applyResult], [claudePlan, claudeApply]]) {
        writeOut(
          `${result.wrote ? 'Wrote agent projection' : 'Agent projection unchanged'} (${result.action}) → ` +
            `${file.relativePath} · arkgate@${file.packageVersion}`
        );
      }
      if (applyResult.wrote || claudeApply.wrote) {
        writeOut('Non-authoritative: enforcement remains ark-check / hooks / CI.');
      }
    } else {
      writeOut(
        `Agent projection preview · arkgate@${plan.packageVersion} · action=${plan.action}` +
          (plan.wouldWrite ? ' (pass --write to apply)' : ' (already current)')
      );
      writeOut(`  path: ${plan.relativePath}`);
      if (claudePlan.wouldWrite) writeOut(`  also writes: ${claudePlan.relativePath} (${claudePlan.action})`);
      writeOut(`  contentIdentity: ${plan.contentIdentity}`);
      writeOut('  nonAuthoritative: true (not a gate input)');
      if (plan.selfHosted) {
        writeOut('  note: self-hosted library AGENTS — merge updates the managed block only');
      }
    }
    return 0;
  } catch (error) {
    writeErr(error instanceof Error ? error.message : String(error));
    return 2;
  }
}
