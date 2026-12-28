#!/usr/bin/env node
/** Authoritative MCP and one-shot hook runtime, loaded by the lightweight launcher. */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildProcessPackageHonesty } from './lib/mcp-process-package.mjs';
import {
  DEFAULT_INTENT_PREFIXES,
  DEFAULT_LAYER_DIRECTORIES,
  DEFAULT_RULES,
  globToRegExp,
  layerForFile,
  detectWorkspaces,
  detectTsPackageRoots,
  resolveIncludeRoots,
} from './ark-shared.mjs';
import { analyzePolicyDelta, effectiveCapabilityDeny, stableSerialize } from './lib/analysis-engine.mjs';
import { createImportTargetResolver, tsconfigInputPaths } from './lib/import-resolve.mjs';
import { validateWithAutoPatch, resolveImportFileAbs } from './lib/auto-patch.mjs';
import { composePrepareWrite } from './lib/prepare-write.mjs';
import { placementDescriptionFields } from './lib/layer-description.mjs';
import { sliceRuleIdsForFile } from './ark-layer-match.mjs';
import { loadArkConfigContract } from './lib/config-contract.mjs';
import {
  canonicalPathIncludingMissing,
  effectiveLayerRules,
  forbiddenGlobalsByLayer,
  loadMcpContract,
  manifestLayersOf,
  pathIsWithin,
} from './lib/mcp-contract.mjs';
import {
  declaresSliceRuleFiles,
  directoryArkRulesReader,
  loadEffectiveArkRules,
  loadEffectiveArkRulesFromDisk,
} from './lib/effective-contract-load.mjs';
import { loadArkRulesContract } from './lib/arkrules-contract.mjs';
import { ARK_ANALYSIS_RESULT_SCHEMA, createAdapterResult } from './lib/adapter-contract.mjs';
import {
  ARK_PROJECT_IDENTITY_SCHEMA,
  PROJECT_BINDING_SCHEMA,
  PROJECT_EXPECTATION_SCHEMA,
  createProjectId,
  createProjectIdentity,
} from './lib/project-identity.mjs';
import { ARK_STATUS_MANIFEST_SCHEMA } from './lib/status-manifest.mjs';

/** Reading `warnings` walks the governed tree; a tree that cannot be walked has no drift to list. */
function driftPaths(snapshot) {
  try {
    return snapshot.warnings.map((warning) => warning.path);
  } catch {
    return [];
  }
}

function arkRulesCatalogForManifest(snapshot) {
  if (snapshot?.errors?.length || !snapshot?.arkRules) return {};
  const structure = (snapshot.arkRules.structure ?? []).map((r) => ({
    id: r.id,
    sensor: r.sensor,
    mode: r.mode,
    layer: r.provenance?.layer,
    sourceFile: r.provenance?.sourceFile,
  }));
  const invariants = (snapshot.arkRules.invariants ?? []).map((r) => ({
    id: r.id,
    description: r.description,
    aggregate: r.aggregate,
    mode: r.mode,
    layer: r.provenance?.layer,
    sourceFile: r.provenance?.sourceFile,
    coverage: r.coverage,
  }));
  // ADR 0012 D2: an unreferenced arkrules/*.json is visible drift (advisory).
  const unreferencedFiles = driftPaths(snapshot);
  if (structure.length === 0 && invariants.length === 0 && unreferencedFiles.length === 0) {
    return {};
  }
  return {
    arkRulesCatalog: {
      structure,
      invariants,
      ...(unreferencedFiles.length > 0 ? { unreferencedFiles } : {}),
    },
  };
}
import { loadTypeScript } from './lib/typescript-host.mjs';
import { validateSnippetAnalysis } from './lib/snippet-analysis.mjs';
import { isExtraPlaneFinding } from './lib/extra-merge-teeth.mjs';
import { loadGoldenPattern, attachGoldenToPlacement } from './lib/golden-pattern.mjs';
import {
  isCandidateSourceInScope,
  prepareChangeFromRoot,
  remainingGap,
} from './lib/prepare-change.mjs';
import {
  collectGovernedFiles,
  governedTreeHasLinks,
  isGovernableSourceFile,
} from './lib/scan-files.mjs';
import { classifyChangeSet, evaluateTeamGate } from './lib/team-parliament.mjs';
import { contractSessionFrom } from './lib/team-parliament-io.mjs';
import {
  captureHookOutput,
  normalizeHookPayload,
  hookPayloadCwd,
  patchText,
  proposedSource,
  emitHostAllow,
  emitHostDeny,
  formatWriteGateDeny,
  unclassifiedIncludedWriteDeny,
  requiredOwnerWriteDeny,
} from './lib/mcp-hook-payload.mjs';
import { codexPatchWrites } from './lib/codex-patch.mjs';
import { canonicalPathLoose, isOtherCheckout, relativeToHookRoot } from './lib/hook-paths.mjs';
import {
  canonicalizeCandidateChanges,
  createResolverIngestCache,
  resolvedCompilerInputPaths,
  resolvedInputIdentities,
} from './lib/resolved-candidate-facts.mjs';
import { createResidentInputLedger, residentEnvironmentIdentity } from './lib/resident-hook.mjs';
import {
  evaluateWriteDesignDelta,
  formatDesignDeltaBlock,
} from './lib/design-delta.mjs';
import { attachPolicyAdrNote } from './lib/adr-path.mjs';
import {
  candidateArkRulesMatchProject,
  readPolicyAcknowledgement,
  resolvePolicyDeltaArkRules,
} from './lib/policy-delta-io.mjs';

const arkCheckBin = fileURLToPath(new URL('./ark-check.mjs', import.meta.url));
const arkMcpLauncher = fileURLToPath(new URL('./ark-mcp.mjs', import.meta.url));

/** MCP tool result for a thrown error: its message as text, flagged isError. */
function toolErrorResult(error) {
  return {
    content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
    isError: true,
  };
}

/** MCP tool result for a `{ valid }` verdict: pretty JSON text + structuredContent. */
function validityToolResult(result) {
  return {
    content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    structuredContent: result,
    isError: !result.valid,
  };
}

function sha256Hex(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function inferLayer(filePath, config, root) {
  if (!filePath) return undefined;
  return layerForFile(root, filePath, config.layers);
}

/** Pattern match only — layer.exclude is an intentional ungoverned hole, not a miss. */
function layerPatternClaimsFile(filePath, config, root) {
  if (!filePath) return false;
  const layers = (config.layers ?? []).map((layer) => ({ ...layer, exclude: [] }));
  return Boolean(layerForFile(root, filePath, layers));
}

/**
 * A link does not move code to another layer: like ark-check, prefer the governed real path. A
 * file that only a link brings into scope has the name that the link gives it.
 */
function governedSpelling(root, config, relative) {
  const inScope = (file) => isCandidateSourceInScope(config, file.split(path.sep).join('/'));
  const canonicalRoot = canonicalPathLoose(root);
  const real = relativeToHookRoot(canonicalRoot, canonicalPathLoose(path.join(root, relative)));
  if (real !== null && inScope(real)) return real;
  if (real === null || inScope(relative) || !isGovernableSourceFile(path.basename(real))) {
    return relative;
  }
  if (real.split(path.sep).includes('node_modules')) return relative;
  try {
    if (!governedTreeHasLinks(root, config)) return relative;
    const change = { path: real.split(path.sep).join('/'), content: '' };
    const [linked] = canonicalizeCandidateChanges({ root, config, changes: [change] });
    return inScope(linked.path) ? linked.path.split('/').join(path.sep) : relative;
  } catch {
    // ark-check stops on the same tree; it says nothing about this file.
    return relative;
  }
}

/** The project file that a tool argument names, under the name that the hook and ark-check use. */
function governedArgument(root, config, filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) return filePath;
  const relative = relativeToHookRoot(root, filePath);
  if (relative === null) return filePath;
  return governedSpelling(root, config, relative).split(path.sep).join('/');
}

const distEntry = new URL('../dist/index.js', import.meta.url);

/** Changes when another build of this package takes the place of the running one. */
function packageBuildIdentity() {
  const stat = fs.statSync(distEntry, { throwIfNoEntry: false });
  return stat && `${stat.size}:${stat.mtimeMs}`;
}

async function loadArk() {
  if (!fs.existsSync(distEntry)) {
    throw new Error(
      'ark-mcp requires the built library at dist/index.js, and this install does not have it. ' +
        'The npm tarball ships dist/; a git install (git+https://…/arkgate) ships only the ' +
        'committed sources, so arkgate/arkgate-check work but ark-mcp and every "import arkgate*" ' +
        'do not. Install from npm (npm i arkgate); building is only possible in a clone of the ' +
        'repository, not in this node_modules copy, which ships no devDependencies. ' +
        'See docs/package-surface.md, "Installing from git".'
    );
  }
  try {
    return await import('../dist/index.js');
  } catch (err) {
    throw new Error(
      `ark-mcp failed to load dist/index.js — it exists but will not import, so this is a ` +
        `broken or partial build rather than a git install (rebuild with "npm run build" in a ` +
        `clone of the repository): ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }
}

const SOURCE_FILE = /\.[cm]?[jt]sx?$/;

/** Inputs whose candidate contents are not modeled by the source-only virtual overlay. */
function isResolvedAnalysisInput(relativePath, args, config, compilerInputs) {
  const relative = String(relativePath).replace(/\\/g, '/');
  try {
    const candidate = resolvedInputIdentities(args.root, [relative]);
    // Referenced ArkRules files are contract inputs too: a patch that edits one cannot
    // be preflighted against the catalog loaded from disk.
    const known = resolvedInputIdentities(args.root, [
      args.config, args.manifest, args.tsconfig, ...compilerInputs, ...arkRulesInputPaths(args.root, config),
    ]);
    if ([...candidate].some((identity) => known.has(identity))) return true;
  } catch {
    return true;
  }

  const basename = path.posix.basename(relative);
  if (basename === 'package.json') return true;
  if (/^(?:tsconfig|jsconfig)(?:\.[^/]+)?\.jsonc?$/i.test(basename)) return true;
  if (
    ['pnpm-workspace.yaml', 'pnpm-workspace.yml', 'lerna.json', 'nx.json'].includes(basename)
  ) {
    return true;
  }
  return /(?:^|\/)configs?\/[^/]+\.jsonc?$/i.test(relative);
}

async function hookEnforcement(root, host, operation, completePatch = false) {
  const { detectWritePathCapabilities } = await import('./lib/write-path-detect.mjs');
  return detectWritePathCapabilities(root, host, {
    boundary: 'pre-tool',
    operation,
    completePatch,
  }).enforcementLadder;
}

/** Memoized zero-argument loader. */
function once(load) {
  let value;
  let loaded = false;
  return () => {
    if (!loaded) {
      value = load();
      loaded = true;
    }
    return value;
  };
}

function extraMergeTeethClassification(root, config, files) {
  const layers = config.layers ?? [];
  let classified = 0;
  const populated = new Set();
  for (const abs of files) {
    const layer = layerForFile(root, abs, layers);
    if (layer) {
      classified += 1;
      populated.add(layer);
    }
  }
  return {
    governedPercent: files.length > 0 ? Math.round((classified / files.length) * 100) : 0,
    populatedLayerCount: populated.size,
  };
}

/**
 * Load the Effective ArkRules the same way ark-check does. Errors are kept (never
 * thrown) so each surface decides: write paths fail closed, manifest/inventory degrade.
 * Only child-slice rule files need the governed tree; `warnings` walks it when read.
 */
function loadArkRulesSnapshot(root, config, governedFiles) {
  try {
    return loadEffectiveArkRulesFromDisk(
      root,
      config,
      declaresSliceRuleFiles(config)
        ? { files: governedFiles().map((file) => path.relative(root, file).split(path.sep).join('/')) }
        : {}
    );
  } catch (error) {
    return {
      arkRules: null,
      warnings: [],
      errors: [error instanceof Error ? error.message : String(error)],
      referenced: new Set(),
    };
  }
}

/** A file the scan skips has no findings, and it is not proven clean either. */
function outOfScopeAnalysis(file) {
  return {
    mode: 'lexical-compatibility',
    valid: false,
    lexicalValid: true,
    completeness: 'partial',
    completenessReasons: [
      {
        code: 'FILE_OUT_OF_SCOPE',
        message: `ark-check does not scan ${file} (include, exclude, or a skipped file name or folder), so no contract rule applies to it.`,
        file,
      },
    ],
    violations: [],
  };
}

/**
 * Single-file validator: layer plane plus every extra plane CI enforces on the same file
 * (ArkRun, ArkRules structure, ArkOrder), with the same classification floor. `surface`
 * only tunes guidance text (hook vs MCP).
 */
function snippetValidator({
  engine: { gate, ts, resolveImportTarget },
  root,
  config,
  filePath,
  layer,
  relFile,
  governedFiles,
  arkRulesSnapshot,
  surface,
  explicitLayer = false,
}) {
  const relative =
    relFile ||
    (typeof filePath === 'string'
      ? path.relative(root, path.resolve(root, filePath)).split(path.sep).join('/')
      : undefined);
  const inRoot =
    typeof relative === 'string' &&
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith('../') &&
    !path.isAbsolute(relative);
  const inScope = inRoot ? isCandidateSourceInScope(config, relative) : false;
  if (inRoot && !inScope && !explicitLayer) return () => outOfScopeAnalysis(relative);
  // An engine outlives one request; files and tsconfigs can change between two.
  resolveImportTarget?.refresh?.();
  const base = {
    root,
    layer,
    filePath,
    relFile: relative,
    inScope,
    isScanned: (file) => isCandidateSourceInScope(config, file),
    cyclePolicy: config?.cyclePolicy ?? 'strict',
    ...(typeof resolveImportTarget === 'function' ? { resolveImportTarget } : {}),
    ...(surface ? { surface } : {}),
  };
  const arkRulesOn = (arkRulesSnapshot?.arkRules?.structure?.length ?? 0) > 0;
  const contractErrors = arkRulesSnapshot?.errors ?? [];
  if (!config?.arkRun && !config?.arkOrder && !arkRulesOn && contractErrors.length === 0) {
    return (source) => validateSnippetAnalysis({ gate, ts, source, context: base });
  }
  const context = {
    ...base,
    ...(config.arkRun ? { arkRun: config.arkRun } : {}),
    ...(config.arkOrder ? { arkOrder: config.arkOrder } : {}),
    ...(arkRulesOn ? { arkRules: arkRulesSnapshot.arkRules } : {}),
    ...(contractErrors.length > 0 ? { contractErrors } : {}),
    layers: config.layers ?? [],
  };
  // The floor only ever demotes extra-plane findings, and measuring it walks the governed
  // tree: judge without it first, then again with it when there is something to demote.
  // The candidate counts too: ark-check measures the tree that this write gives.
  const classification = once(() =>
    extraMergeTeethClassification(root, config, [
      ...new Set([...governedFiles(), ...(inScope ? [path.resolve(root, relative)] : [])]),
    ])
  );
  return (source) => {
    const strictest = validateSnippetAnalysis({ gate, ts, source, context });
    if (!strictest.violations.some(isExtraPlaneFinding)) return strictest;
    return validateSnippetAnalysis({
      gate,
      ts,
      source,
      context: { ...context, classification: classification() },
    });
  };
}

function configuredConfigPath(args) {
  return path.isAbsolute(args.config) ? args.config : path.join(args.root, args.config);
}

/**
 * Referenced ArkRules files (config.arkRules: layer -> project-relative path), keyed by
 * canonical absolute path. These are law files exactly like ark.config.json.
 */
function referencedArkRulesFiles(args, config) {
  const refs = config?.arkRules;
  const out = new Map();
  if (!refs || typeof refs !== 'object') return out;
  for (const [layer, raw] of Object.entries(refs)) {
    const rels = typeof raw === 'string' ? [raw] : Array.isArray(raw) ? raw : [];
    for (const rel of rels) {
      if (typeof rel !== 'string' || rel.length === 0) continue;
      out.set(canonicalPathLoose(path.resolve(args.root, rel)), { layer, rel });
    }
  }
  return out;
}

function lawFileLabel(args, absolute) {
  return (relativeToHookRoot(args.root, absolute) ?? path.basename(absolute))
    .split(path.sep)
    .join('/');
}

/** A new contract below this one, inside its scope: two contracts would claim the same files. */
function createsNestedContract(args, config, { filePath, content }) {
  if (path.isAbsolute(args.config) || typeof content !== 'string') return false;
  const target = canonicalPathLoose(path.resolve(args.root, filePath));
  const relative = relativeToHookRoot(canonicalPathLoose(args.root), target)?.split(path.sep).join('/');
  const name = path.posix.normalize(args.config.replace(/\\/g, '/'));
  return (
    // A case-insensitive disk finds the contract under any letter case.
    relative?.toLowerCase().endsWith(`/${name.toLowerCase()}`) === true &&
    !fs.existsSync(target) &&
    isCandidateSourceInScope(config, `${relative.slice(0, -name.length)}source.ts`) &&
    !isOtherCheckout(args.root, target)
  );
}

/** Law changes that no comparison of two contracts can decide. */
function undecidedLawDeny(args, config, writes, { configPath, arkRulesFiles, unread }) {
  const unreadLaw = unread.map(canonicalPathLoose).find((file) => file === configPath || arkRulesFiles.has(file));
  const nested = writes.find((write) => createsNestedContract(args, config, write));
  if (!unreadLaw && !nested) return null;
  const file = lawFileLabel(args, unreadLaw ?? path.resolve(args.root, nested.filePath));
  const reason = unreadLaw
    ? `Ark cannot read the patch section for ${file}, so it cannot compare the new contract with the current one`
    : `a second contract at ${file} would claim files that ${args.config} governs`;
  return {
    file,
    message: formatWriteGateDeny({
      file,
      reason,
      ruleId: 'POLICY_WEAKENING_BLOCKED',
      nextAction: unreadLaw
        ? 'Send a patch whose hunks match the current file, or re-run with ARK_CONTRACT_SESSION=1.'
        : `Change ${args.config} in place, or re-run with ARK_CONTRACT_SESSION=1.`,
    }),
  };
}

/**
 * Law-file guard: a write that replaces the configured ark.config.json, or an ArkRules
 * file it references, with content the contract loader rejects (or deletes it) would
 * switch enforcement off for every later write. Deny it up front with the loader's
 * reason. `content: null` / `delete: true` is a deletion.
 *
 * Valid replacements are also classified by policy delta: weakening edits require an
 * explicit contract session (`ARK_CONTRACT_SESSION=1`) or a matching `--policy-ack`.
 * `unread` lists law-file candidates of patch sections that Ark could not read: a change that
 * cannot be judged also needs the session.
 */
function lawFileWriteDeny(args, config, writes, { contractSession = false, unread = [] } = {}) {
  const configPath = canonicalPathLoose(configuredConfigPath(args));
  const arkRulesFiles = referencedArkRulesFiles(args, config);
  if (!contractSession) {
    const outside = undecidedLawDeny(args, config, writes, { configPath, arkRulesFiles, unread });
    if (outside) return outside;
  }
  let candidateConfig;
  let lawTargetLabel = null;
  const writeOverlay = new Map();

  for (const write of writes) {
    if (typeof write?.filePath !== 'string') continue;
    const target = canonicalPathLoose(path.resolve(args.root, write.filePath));
    const deleting = write.delete === true || write.content === null;
    if (!deleting && typeof write.content === 'string') {
      writeOverlay.set(target, write.content);
    }
    const isConfig = target === configPath;
    const arkRulesRef = isConfig ? undefined : arkRulesFiles.get(target);
    if (!isConfig && !arkRulesRef) continue;
    if (!deleting && typeof write.content !== 'string') continue;
    const file = isConfig ? lawFileLabel(args, configPath) : arkRulesRef.rel;
    if (lawTargetLabel === null) lawTargetLabel = file;
    let reason = null;
    if (deleting) {
      reason = 'the file would be deleted';
    } else {
      try {
        const parsed = JSON.parse(write.content);
        if (isConfig) candidateConfig = loadArkConfigContract(parsed, configPath).config;
        else loadArkRulesContract(parsed, arkRulesRef.rel, arkRulesRef.layer);
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error);
      }
    }
    if (reason === null) continue;
    return {
      file,
      message: formatWriteGateDeny({
        file,
        reason: `this write would leave ${file} unloadable, which switches the write gate off: ${reason}`,
        ruleId: 'WRITE_GATE_UNAVAILABLE',
        nextAction: isConfig
          ? 'Write a complete, valid contract (same schema ark-check --strict-config reads); do not remove or empty ark.config.json.'
          : `Write a complete, valid ArkRules file for layer ${arkRulesRef.layer} (same schema ark-check loads); to drop it, remove its arkRules reference from ark.config.json in a law change.`,
      }),
    };
  }

  if (lawTargetLabel === null || !fs.existsSync(configPath)) return null;

  const nextConfig = candidateConfig ?? config;
  const canonicalRoot = canonicalPathLoose(args.root);
  const diskReader = directoryArkRulesReader(canonicalRoot);
  const candidateReader = (rel) => {
    const canonical = canonicalPathLoose(path.resolve(canonicalRoot, ...rel.split('/')));
    if (writeOverlay.has(canonical)) {
      return { ok: true, content: writeOverlay.get(canonical) };
    }
    return diskReader(rel);
  };
  const baseLoaded = loadEffectiveArkRules(config, diskReader, { missingAsEmpty: true });
  const candidateLoaded = loadEffectiveArkRules(nextConfig, candidateReader, {
    missingAsEmpty: true,
  });
  if (candidateLoaded.errors.length > 0) {
    const detail = candidateLoaded.errors
      .map((issue) => `${issue.path}: ${issue.message}`)
      .join('; ');
    return {
      file: lawTargetLabel,
      message: formatWriteGateDeny({
        file: lawTargetLabel,
        reason: `this write would leave ${lawTargetLabel} unloadable, which switches the write gate off: ${detail}`,
        ruleId: 'WRITE_GATE_UNAVAILABLE',
        nextAction:
          'Write a complete, valid contract and referenced ArkRules files (same schema ark-check loads).',
      }),
    };
  }

  let acknowledgement;
  if (args.policyAck) {
    try {
      acknowledgement = readPolicyAcknowledgement(args.root, args.policyAck);
    } catch {
      acknowledgement = undefined;
    }
  }
  const delta = attachPolicyAdrNote(
    analyzePolicyDelta({
      baseConfig: config,
      candidateConfig: nextConfig,
      baseArkRules: baseLoaded.arkRules,
      candidateArkRules: candidateLoaded.arkRules,
      acknowledgement,
    }),
    { root: args.root, acknowledgement, failClosed: true }
  );
  if (delta.classification !== 'weakening') return null;
  if (contractSession || (delta.acknowledged && delta.valid)) return null;

  const weakeningFindings = delta.findings.filter((f) => f.classification === 'weakening');
  const summary = weakeningFindings
    .slice(0, 3)
    .map((f) => `${f.path}: ${f.message}`)
    .join('; ');
  const extraCount = weakeningFindings.length > 3 ? ` (+${weakeningFindings.length - 3} more)` : '';
  return {
    file: lawTargetLabel,
    message: formatWriteGateDeny({
      file: lawTargetLabel,
      reason: `this write weakens the architecture contract (${summary || 'policy weakening detected'}${extraCount})`,
      ruleId: 'POLICY_WEAKENING_BLOCKED',
      nextAction:
        'Keep the existing rule in place, or re-run with ARK_CONTRACT_SESSION=1 (or a matching --policy-ack).',
    }),
  };
}

function designDeltaViolations(delta) {
  return (delta?.changes ?? []).map((change) => ({
    ruleId: 'DESIGN_SMELL_REGRESSION',
    file: change.evidence.path,
    line: change.evidence.line,
    target: change.fingerprint,
    message:
      `[${change.smellId}] ${change.evidence.symbol ?? change.evidence.path} is a ` +
      `${change.classification} supported design smell (${change.evidence.kind}).`,
    suggestion: change.repairHint,
  }));
}

/**
 * One-shot PreToolUse gate (Claude Code + Grok Build hook contracts): payload on stdin,
 * exit 2 + violations on stderr to block, exit 0 to allow. Grok also receives a deny
 * decision JSON on stdout. Gate plumbing problems (no stdin, malformed JSON, non-file
 * tools, non-source files) never block the agent.
 */
async function runHook(session, args, hookInput, output) {
  let payload;
  try {
    payload = JSON.parse(hookInput ?? fs.readFileSync(0, 'utf8'));
  } catch {
    return;
  }

  await runHookPayload(payload, session, args, undefined, output);
}

/** `session` is `{ config, loadEngine }`: only a payload that needs a parse loads the engine. */
async function runHookPayload(
  payload,
  { config, loadEngine },
  args,
  attemptContext,
  output
) {
  const { toolName, toolInput, grokStyle, antigravityStyle, cursorStyle, operation } =
    normalizeHookPayload(
      payload,
      attemptContext?.grokHookEvent ?? Boolean(process.env.GROK_HOOK_EVENT),
      attemptContext?.cursorHost
    );
  const effectiveContractSession =
    typeof attemptContext?.contractSession === 'boolean'
      ? attemptContext.contractSession
      : contractSessionFrom({});
  const payloadCwd = hookPayloadCwd(payload);
  // #396: a host-truncated tool_input is a FRAGMENT, not the write. Validating it as if
  // complete can hide the denied edge inside the missing tail. The only honest verdict
  // for a fragment is fail-closed deny; the agent re-sends the full write.
  if (payload?.toolInputTruncated === true || payload?.tool_input_truncated === true) {
    const file =
      typeof toolInput?.file_path === 'string'
        ? toolInput.file_path
        : typeof toolInput?.filePath === 'string'
          ? toolInput.filePath
          : null;
    const message = formatWriteGateDeny({
      file,
      reason:
        'the host truncated this tool input (toolInputTruncated), so the gate cannot judge the full write',
      ruleId: 'WRITE_GATE_INPUT_TRUNCATED',
      nextAction: 'Re-send the write with the full input (a smaller diff or a split edit), then retry.',
    });
    emitHostDeny(output, { antigravityStyle, cursorStyle, grokStyle, message, file });
    output.status(2);
    return;
  }
  const judgeFile = (tool, input, sink, attempt = attemptContext) =>
    judgeFileWrite(
      { toolName: tool, toolInput: input, grokStyle, antigravityStyle, cursorStyle, operation, payloadCwd },
      { config, loadEngine },
      args,
      attempt,
      effectiveContractSession,
      sink
    );
  if (toolName === 'ApplyPatch') {
    const { writes: patchWrites, unread, complete } = codexPatchWrites(
      patchText(toolInput),
      args.root,
      payloadCwd ?? args.root,
      args.config
    );
    const lawDeny = lawFileWriteDeny(
      args,
      config,
      patchWrites.map((change) => ({
        filePath: change.filePath,
        content: change.delete === true ? null : change.content,
        delete: change.delete === true,
      })),
      { contractSession: effectiveContractSession, unread }
    );
    if (lawDeny) {
      emitHostDeny(output, { antigravityStyle, cursorStyle, grokStyle, ...lawDeny });
      output.status(2);
      return;
    }
    const patchChangeSet = classifyChangeSet(patchWrites.map((change) => String(change.path)));
    const patchLawGate = evaluateTeamGate({
      changeSet: patchChangeSet,
      contractSession: effectiveContractSession,
    });
    if (patchLawGate.deny && patchChangeSet.mixed) {
      const message = patchLawGate.message;
      output.stderr(`Ark architecture gate: ${message}\n`);
      if (grokStyle) {
        output.stdout(`${JSON.stringify({ decision: 'deny', reason: message })}\n`);
      }
      output.status(2);
      return;
    }
    const sourceWrites = patchWrites.filter((change) =>
      isGovernableSourceFile(path.basename(String(change.path)))
    );
    if (!complete) {
      // The atomic preflight needs the whole patch. Each file that Ark did read gets the
      // single-file check; only the rest stays CI-backed, and the notice names it.
      const partOfPatch = { host: 'codex', operation: 'apply_patch', completePatch: false };
      for (const change of sourceWrites) {
        if (change.delete === true) continue;
        const { answer, output: sink } = captureHookOutput();
        const file = { file_path: change.filePath, content: change.content };
        await judgeFile('Write', file, sink, { ...attemptContext, ...partOfPatch });
        if (answer.status === 0) continue;
        output.stdout(answer.stdout);
        output.stderr(answer.stderr);
        output.status(answer.status);
        return;
      }
      const names = unread.map((file) => lawFileLabel(args, file)).join(', ') || 'a part of it';
      output.stderr(
        `Ark architecture gate: this apply_patch could not be fully reconstructed, so ${names} was ` +
          'not judged here and the other files got only the single-file check; CI (--strict-merge) ' +
          'still checks the result.\n'
      );
      emitHostAllow(output, { antigravityStyle, cursorStyle });
      return;
    }
    let compilerInputs = new Set();
    const nonSourceWrites = patchWrites.filter(
      (change) => !isGovernableSourceFile(path.basename(String(change.path)))
    );
    if (sourceWrites.length > 0 && nonSourceWrites.length > 0) {
      const { ts } = await loadEngine();
      try {
        compilerInputs = new Set(
          resolvedCompilerInputPaths({
            root: args.root,
            config,
            ts,
            tsconfig: args.tsconfig,
            changes: sourceWrites.map(({ path: relativePath, content, delete: deleted }) =>
              deleted
                ? { path: relativePath, delete: true }
                : { path: relativePath, content }
            ),
          })
        );
      } catch {
        // Without a trustworthy closure, no mixed source/non-source candidate may borrow
        // the source-only resolved verdict.
        compilerInputs = new Set(
          nonSourceWrites.map((change) => String(change.path).replace(/\\/g, '/'))
        );
      }
    }
    const analysisInputWrites = patchWrites.filter((change) =>
      isResolvedAnalysisInput(change.path, args, config, compilerInputs)
    );
    let canonicalizationError;
    let canonicalSourceWrites = [];
    try {
      canonicalSourceWrites = canonicalizeCandidateChanges({
        root: args.root,
        config,
        changes: sourceWrites,
      });
    } catch (error) {
      canonicalizationError = error;
    }
    const governedWrites = canonicalSourceWrites.filter((change) =>
      isCandidateSourceInScope(config, change.path)
    );
    const layerlessWrites = governedWrites.filter(
      (change) =>
        change.delete !== true &&
        !inferLayer(change.path, config, args.root) &&
        !layerPatternClaimsFile(change.path, config, args.root)
    );
    if (layerlessWrites.length > 0) {
      const first = layerlessWrites[0];
      const deny = unclassifiedIncludedWriteDeny(first.path);
      const message = formatWriteGateDeny({
        file: first.path,
        reason: deny.message,
        ruleId: deny.ruleId,
        nextAction: deny.nextAction,
      });
      emitHostDeny(output, {
        antigravityStyle,
        cursorStyle,
        grokStyle,
        message,
        file: first.path,
      });
      output.status(2);
      return;
    }
    const unownedWrite = governedWrites.find((change) => {
      if (change.delete === true) return false;
      const house = inferLayer(change.path, config, args.root);
      return Boolean(requiredOwnerWriteDeny(config, house, change.path));
    });
    if (unownedWrite) {
      const house = inferLayer(unownedWrite.path, config, args.root);
      const deny = requiredOwnerWriteDeny(config, house, unownedWrite.path);
      const message = formatWriteGateDeny({
        file: unownedWrite.path,
        reason: deny.message,
        ruleId: deny.ruleId,
        nextAction: deny.nextAction,
      });
      emitHostDeny(output, {
        antigravityStyle,
        cursorStyle,
        grokStyle,
        message,
        file: unownedWrite.path,
      });
      output.status(2);
      return;
    }
    const changes = governedWrites.map(({ path: relativePath, content, delete: deleted }) =>
      deleted ? { path: relativePath, delete: true } : { path: relativePath, content }
    );
    let result;
    try {
      if (canonicalizationError) throw canonicalizationError;
      if (sourceWrites.length > 0 && analysisInputWrites.length > 0) {
        throw new Error(
          `Complete patch changes resolved-analysis input(s) ${analysisInputWrites
            .map((change) => change.path)
            .sort()
            .join(', ')}; source-only virtual preflight cannot model those contents.`
        );
      }
      if (changes.length === 0) {
        emitHostAllow(output, { antigravityStyle, cursorStyle });
        return;
      }
      const { ts, ingestCache } = await loadEngine();
      result = prepareChangeFromRoot({
        root: args.root,
        config,
        configSource: path.isAbsolute(args.config)
          ? args.config
          : path.join(args.root, args.config),
        changes,
        overlayChanges: sourceWrites.map(({ path: relativePath, content, delete: deleted }) =>
          deleted ? { path: relativePath, delete: true } : { path: relativePath, content }
        ),
        ts,
        tsconfig: args.tsconfig,
        manifest: args.projectManifest,
        ingestCache,
        contractSession: effectiveContractSession,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const adapterResult = createAdapterResult({
        valid: false,
        completeness: 'unavailable',
        mode: 'resolved-candidate-facts',
        violations: [
          {
            ruleId: 'ATOMIC_PREFLIGHT_UNAVAILABLE',
            file: '<change-set>',
            message,
            nextAction: 'Fix the complete patch or analysis environment, then preflight the same patch again.',
          },
        ],
      });
      output.stderr(
        `Ark architecture gate could not preflight this complete ${toolName}: ${message}\n`
      );
      if (args.hookRepair) {
        output.stderr(
          `ARK_REPAIR_JSON:${JSON.stringify({
            ...adapterResult,
            repair: true,
            decision: 'deny',
            enforcement: await hookEnforcement(args.root, 'codex', 'apply_patch', true),
            autoPatch: null,
          })}\n`
        );
      }
      if (grokStyle) {
        output.stdout(
          `${JSON.stringify({ decision: 'deny', reason: message, analysis: adapterResult })}\n`
        );
      }
      output.status(2);
      return;
    }
    const designDelta = args.failOnNewSmells
      ? evaluateWriteDesignDelta({ root: args.root, config, changes, ts: (await loadEngine()).ts })
      : null;
    if (result.valid && (designDelta?.valid ?? true)) {
      // An allow must not hide that a part of the tree was not judged.
      const gap = remainingGap(result);
      if (gap) output.stderr(`ArkGate: ${gap}\n`);
      emitHostAllow(output, { antigravityStyle, cursorStyle });
      return;
    }
    // Pre-existing (ratcheted) findings ride as warnings; the deny names what blocks.
    const blocking = result.diagnostics.filter((d) => d.severity === 'error');
    const shown = blocking.length > 0 ? blocking : result.diagnostics;
    const first = shown[0];
    // The finding can be in a file that the patch does not name.
    const located = ({ location, message: text }) =>
      location?.file?.startsWith('<') === false ? `${location.file}${location.line ? `:${location.line}` : ''}: ${text}` : text;
    const message = formatWriteGateDeny({
      file: `${changes.length} file(s)`,
      reason: first?.message ? located(first) : `this ${toolName} breaks the architecture layers`,
      ruleId: first?.ruleId,
      nextAction: first?.nextAction,
      extraLines: [
        ...shown.slice(1).map((d) => `[${d.ruleId}] ${located(d)}`),
        ...(designDelta && !designDelta.valid
          ? formatDesignDeltaBlock(designDelta).split('\n').slice(1)
          : []),
        'No project file was written. Fix the complete patch and retry.',
      ],
    });
    output.stderr(`${message}\n`);
    if (args.hookRepair) {
      output.stderr(
          `ARK_REPAIR_JSON:${JSON.stringify({
            ...aboutChanges(result, changes),
            valid: false,
            ...(designDelta ? { designDelta } : {}),
            repair: true,
            decision: 'deny',
          enforcement: await hookEnforcement(args.root, 'codex', 'apply_patch', true),
          autoPatch: null,
        })}\n`
      );
    }
    output.status(2);
    return;
  }
  if (!['Write', 'Edit', 'MultiEdit'].includes(toolName)) {
    // Non-file tools: fail-open. Antigravity still needs an explicit allow decision.
    emitHostAllow(output, { antigravityStyle, cursorStyle });
    return;
  }
  await judgeFile(toolName, toolInput, output);
}

/** The result with all that blocks, and only the other warnings of the changed files: a host reads all of it. */
function aboutChanges(result, changes) {
  const changed = new Set(changes.map((change) => change.path));
  const warnings = result.warnings?.filter(({ failsStrict, file }) => failsStrict !== false || changed.has(file));
  const blocks = ({ ruleId, location }) =>
    warnings?.some((warning) => warning.ruleId === ruleId && (warning.file ?? location?.file) === location?.file);
  return {
    ...result,
    ...(warnings ? { warnings } : {}),
    diagnostics: result.diagnostics.filter(
      (one) => one.severity === 'error' || changed.has(one.location?.file) || blocks(one)
    ),
  };
}

/** The single-file check of a Write / Edit / MultiEdit, or of one file of a patch. */
async function judgeFileWrite(
  { toolName, toolInput, grokStyle, antigravityStyle, cursorStyle, operation, payloadCwd },
  { config, loadEngine },
  args,
  attemptContext,
  contractSession,
  output
) {
  const rawFilePath = toolInput.file_path;
  if (typeof rawFilePath === 'string' && !SOURCE_FILE.test(rawFilePath)) {
    // Law files are not source, but a write that leaves ark.config.json or a referenced
    // ArkRules file unloadable (or weakens the contract without session/ack) must be denied.
    const resolvedLawPath = path.resolve(payloadCwd ?? args.root, rawFilePath);
    const source = proposedSource(toolName, { ...toolInput, file_path: resolvedLawPath });
    const lawDeny =
      typeof source === 'string'
        ? lawFileWriteDeny(
            args,
            config,
            [{ filePath: resolvedLawPath, content: source }],
            { contractSession }
          )
        : null;
    if (lawDeny) {
      emitHostDeny(output, { antigravityStyle, cursorStyle, grokStyle, ...lawDeny });
      output.status(2);
      return;
    }
  }
  if (
    typeof rawFilePath !== 'string' ||
    !SOURCE_FILE.test(rawFilePath) ||
    rawFilePath.endsWith('.d.ts')
  ) {
    emitHostAllow(output, { antigravityStyle, cursorStyle });
    return;
  }
  // Containment compares the caller's spelling first, then the canonical (realpath)
  // spelling: /tmp vs /private/tmp or a symlinked checkout is the same workspace.
  // Every downstream consumer then sees the path re-spelled under args.root.
  const rootRelative = relativeToHookRoot(
    args.root,
    path.resolve(payloadCwd ?? attemptContext?.cwd ?? process.cwd(), rawFilePath)
  );
  if (rootRelative === null) {
    emitHostAllow(output, { antigravityStyle, cursorStyle });
    return;
  }
  const rel = governedSpelling(args.root, config, rootRelative);
  const filePath = path.join(args.root, rel);
  const segments = rel.split(path.sep);
  if (segments.includes('node_modules')) {
    emitHostAllow(output, { antigravityStyle, cursorStyle });
    return;
  }
  const normalizedRel = rel.split(path.sep).join('/');
  // Files that the ark-check walk does not read (tests, fixtures, dist, outside `include`) get no
  // verdict from a contract rule.
  if (!isCandidateSourceInScope(config, normalizedRel)) {
    emitHostAllow(output, { antigravityStyle, cursorStyle });
    return;
  }

  const source = proposedSource(toolName, { ...toolInput, file_path: filePath }, () =>
    output.stderr(
      'Ark architecture gate: old_string is not in the current file, so this edit could not be ' +
        'applied and was not judged here; CI (--strict-merge) still checks the result.\n'
    )
  );
  if (typeof source !== 'string') {
    emitHostAllow(output, { antigravityStyle, cursorStyle });
    return;
  }

  const layer = inferLayer(filePath, config, args.root);
  if (!layer && !layerPatternClaimsFile(filePath, config, args.root)) {
    const deny = unclassifiedIncludedWriteDeny(normalizedRel);
    const message = formatWriteGateDeny({
      file: normalizedRel,
      reason: deny.message,
      ruleId: deny.ruleId,
      nextAction: deny.nextAction,
    });
    emitHostDeny(output, {
      antigravityStyle,
      cursorStyle,
      grokStyle,
      message,
      file: normalizedRel,
    });
    output.status(2);
    return;
  }
  const ownerDeny = requiredOwnerWriteDeny(config, layer, normalizedRel);
  if (ownerDeny) {
    const message = formatWriteGateDeny({
      file: normalizedRel,
      reason: ownerDeny.message,
      ruleId: ownerDeny.ruleId,
      nextAction: ownerDeny.nextAction,
    });
    emitHostDeny(output, {
      antigravityStyle,
      cursorStyle,
      grokStyle,
      message,
      file: normalizedRel,
    });
    output.status(2);
    return;
  }
  if (relativeToHookRoot(canonicalPathLoose(args.root), canonicalPathLoose(filePath)) === null) {
    throw new Error(`Refusing to write through a symlink outside project root: ${normalizedRel}`);
  }
  const engine = await loadEngine();
  const { ts } = engine;
  const governedFiles = once(() => collectGovernedFiles(args.root, config));
  const validateOnce = snippetValidator({
    engine,
    root: args.root,
    config,
    filePath,
    layer,
    relFile: normalizedRel,
    governedFiles,
    arkRulesSnapshot: loadArkRulesSnapshot(args.root, config, governedFiles),
    surface: 'hook',
  });
  // W1: one validation pass (+ optional autoPatch). Original write still blocked when
  // invalid; hosts must apply autoPatch explicitly (never silent write).
  const result = ts
    ? validateWithAutoPatch({
        source,
        filePath,
        root: args.root,
        ts,
        validate: validateOnce,
        resolveTargetAbs: resolveImportFileAbs,
      })
    : (() => {
        const once = validateOnce(source);
        return {
          valid: Boolean(once.valid),
          completeness: once.completeness,
          completenessReasons: once.completenessReasons,
          violations: once.violations ?? [],
          autoPatch: null,
        };
      })();
  const designDelta = args.failOnNewSmells && layer
    ? evaluateWriteDesignDelta({
        root: args.root,
        config,
        changes: [{ path: normalizedRel, content: source }],
        ts,
      })
    : null;
  // An allow must not hide an import that the project's own setup keeps from being judged.
  const allow = () => {
    for (const { code, message } of result.completenessReasons ?? []) {
      if (code !== 'LEXICAL_EVIDENCE_INCOMPLETE') output.stderr(`ArkGate: ${normalizedRel}: ${message}\n`);
    }
    emitHostAllow(output, { antigravityStyle, cursorStyle });
  };
  if (result.valid && (designDelta?.valid ?? true)) {
    allow();
    return;
  }

  // Ratchet semantics (same philosophy as ark-check --baseline): an edit is blocked only
  // when it ADDS violations relative to the file's current on-disk state. Otherwise a
  // pre-existing violation — frozen in a baseline or predating Ark adoption — would make
  // every subsequent edit to that file un-writable while CI passes. Same-file keys ignore
  // line numbers (edits shift them); simpler than full baselineKey (no file/layer fields
  // needed — this file is fixed).
  // Contract-level failures (WRITE_GATE_UNAVAILABLE: a referenced ArkRules file missing
  // or invalid) say nothing about this file's content. The on-disk version reports the
  // same one, so ratcheting it would cancel it and let every edit to an existing file
  // skip the sensors that could not load. They are never pre-existing: always deny.
  const ratchetExempt = (rule) =>
    rule.startsWith('ANALYSIS_') || rule === 'WRITE_GATE_UNAVAILABLE';
  // The target is the one ark-check freezes: the resolved file for an import, the access
  // path for a global.
  const violationKey = ({ ruleId, target, message, details }) => {
    const frozen =
      ruleId === 'LAYER_IMPORT_VIOLATION' && target
        ? engine.resolveImportTarget?.(target, filePath)?.relPath
        : details?.accessPath;
    return `${ruleId}|${frozen ?? target ?? message}`;
  };
  let existingCounts = new Map();
  try {
    const current = fs.readFileSync(filePath, 'utf8');
    for (const violation of validateOnce(current).violations) {
      if (ratchetExempt(String(violation.ruleId ?? violation.code))) continue;
      const key = violationKey(violation);
      existingCounts.set(key, (existingCounts.get(key) ?? 0) + 1);
    }
  } catch {
    // New file: nothing pre-exists, every violation is new.
  }
  const newViolations = (result.violations ?? []).filter((violation) => {
    const rule = String(violation.ruleId ?? violation.code);
    // Incremental mid-edit parse errors are normal for agents — do not deny solely on them.
    if (rule === 'ANALYSIS_PARSE_INCOMPLETE') return false;
    if (ratchetExempt(rule)) return true;
    const key = violationKey(violation);
    const remaining = existingCounts.get(key) ?? 0;
    if (remaining === 0) return true;
    existingCounts.set(key, remaining - 1);
    return false;
  });
  if (newViolations.length === 0 && (designDelta?.valid ?? true)) {
    allow();
    return;
  }
  const combinedViolations = [...newViolations, ...designDeltaViolations(designDelta)];
  const adapterResult = createAdapterResult({
    valid: false,
    completeness: result.completeness,
    completenessReasons: result.completenessReasons,
    violations: combinedViolations.map((violation) => ({
      ...violation,
      file: violation.file ?? normalizedRel,
    })),
  });

  const firstDiagnostic = adapterResult.diagnostics[0];
  const suggestions = [
    ...new Set(combinedViolations.map((violation) => violation.suggestion).filter(Boolean)),
  ];
  const autoPatch = result.autoPatch;
  // W4: structured repair payload is opt-in (--hook-repair / ARK_HOOK_REPAIR).
  // Default remains hard block with prose only — hosts that cannot re-inject stay clean.
  const repair = Boolean(args.hookRepair);
  const message = formatWriteGateDeny({
    file: rel,
    reason: firstDiagnostic?.message || (layer ? `${layer} write breaks the layers` : 'this write breaks the layers'),
    ruleId: firstDiagnostic?.ruleId,
    nextAction: firstDiagnostic?.nextAction,
    extraLines: [
      ...((result.completenessReasons ?? [])
        .filter((reason) => reason.code === 'LEXICAL_EVIDENCE_INCOMPLETE')
        .map((reason) => reason.message)
        .filter(Boolean)),
      ...adapterResult.diagnostics.slice(1).map(
        (diagnostic) =>
          `[${diagnostic.ruleId}] ${diagnostic.message}${diagnostic.location.line ? ` (line ${diagnostic.location.line})` : ''}`
      ),
      ...(suggestions.length > 0 ? suggestions.map((s) => `Fix: ${s}`) : []),
      ...(autoPatch && repair
        ? [
            `autoPatch available (${autoPatch.remediationKind}, confidence ${autoPatch.confidence}): ` +
              (antigravityStyle
                ? 'apply the patched source from ARK_AUTOPATCH_JSON in this message'
                : 'apply the patched source from ARK_AUTOPATCH_JSON / ARK_REPAIR_JSON on stderr' +
                  (grokStyle ? ' (or autoPatch in the deny JSON on stdout)' : '')) +
              ' instead of re-drafting. Gate still denies this write (never silent apply).',
          ]
        : []),
      ...(autoPatch && !repair
        ? [
            `Mechanical-safe autoPatch is available (${autoPatch.remediationKind}). ` +
              'Enable repair payload with ARK_HOOK_REPAIR=1 or --hook-repair to receive ' +
              'machine-readable source (still hard-blocks; host re-injects).',
          ]
        : []),
    ],
  });
  output.stderr(message + '\n');

  if (repair) {
    // Structured envelope for any host that can re-inject. Never writes the file.
    const repairPayload = {
      ...adapterResult,
      ...(designDelta ? { designDelta } : {}),
      repair: true,
      decision: 'deny',
      filePath: normalizedRel,
      enforcement: await hookEnforcement(
        args.root,
        attemptContext?.host ??
          (antigravityStyle
            ? 'antigravity'
            : cursorStyle
              ? 'cursor'
              : grokStyle
                ? 'grok'
                : 'claude'),
        attemptContext?.operation ??
          operation ??
          (antigravityStyle
            ? toolName === 'Edit'
              ? 'replace_file_content'
              : toolName === 'MultiEdit'
                ? 'multi_replace_file_content'
                : 'write_to_file'
            : cursorStyle
              ? toolName === 'Edit'
                ? 'StrReplace'
                : 'Write'
              : grokStyle
                ? toolName === 'Edit'
                  ? 'search_replace'
                  : 'write'
                : toolName),
        attemptContext?.completePatch ?? toolName === 'Write'
      ),
      ...(layer ? { layer } : {}),
      ...(autoPatch
        ? {
            autoPatch: {
              ...autoPatch,
            },
          }
        : { autoPatch: null }),
    };
    output.stderr(`ARK_REPAIR_JSON:${JSON.stringify(repairPayload)}\n`);
    if (autoPatch) {
      output.stderr(`ARK_AUTOPATCH_JSON:${JSON.stringify(autoPatch)}\n`);
    }
  }

  // Grok Build honors { decision: "deny" } on stdout (exit 2 alone is also deny).
  // autoPatch in stdout only when repair mode is on (same opt-in as stderr).
  if (grokStyle) {
    output.stdout(
      JSON.stringify({
        decision: 'deny',
        reason: message,
        analysis: adapterResult,
        ...(designDelta ? { designDelta } : {}),
        ...(repair && autoPatch ? { autoPatch } : {}),
        ...(repair ? { repair: true } : {}),
      }) + '\n'
    );
  }
  // Cursor preToolUse: permission deny + agent_message (exit 2 also blocks).
  if (cursorStyle) {
    output.stdout(
      JSON.stringify({
        permission: 'deny',
        agent_message: message,
        user_message: `ArkGate blocked write to ${rel}`,
      }) + '\n'
    );
  }
  output.status(2);
}

/** Referenced ArkRules files (existing or not): editing/deleting one invalidates caches. */
function arkRulesInputPaths(root, config) {
  return Object.values(config?.arkRules ?? {})
    .flat()
    .filter((value) => typeof value === 'string' && value.length > 0)
    .map((value) => path.resolve(root, value));
}

/** Scans in progress: nobody reads their answer once this server is gone. */
const runningChecks = new Set();

/**
 * Stop the scans and run `cleanup` when the client is gone or the host stops the server. A
 * signal handler removes itself and raises the signal again, so the process still dies by it.
 * A closed stdin is no such proof: a script may close it and then read the answers.
 */
function stopOnExit(cleanup) {
  const stop = () => {
    for (const child of runningChecks) child.kill();
    cleanup();
  };
  process.once('exit', stop);
  process.stdout.on('error', (error) => {
    if (error.code !== 'EPIPE') throw error;
    process.exit(0);
  });
  if (process.platform === 'win32') return;
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    process.once(signal, () => {
      stop();
      process.kill(process.pid, signal);
    });
  }
}

/** ark-check as a child process; the server keeps serving signals and resident hooks meanwhile. */
function runArkCheckJsonFromRoot(root, config, extraArgs, manifest, tsconfig) {
  const childArgs = [
    arkCheckBin,
    '--root',
    root,
    '--config',
    config,
    ...(manifest ? ['--manifest', manifest] : []),
    ...(tsconfig ? ['--tsconfig', tsconfig] : []),
    '--json',
    ...extraArgs,
  ];
  const options = { encoding: 'utf8', timeout: 600_000, maxBuffer: 512 * 1024 * 1024 };
  return new Promise((resolve) => {
    const child = execFile(process.execPath, childArgs, options, (error, stdout, stderr) => {
      runningChecks.delete(child);
      // A numeric code is ark-check's own exit status: its JSON is still the answer.
      if (error && (error.killed || typeof error.code === 'string')) {
        resolve({ data: null, raw: `ark-check failed to execute: ${error.message}` });
        return;
      }
      try {
        resolve({ data: JSON.parse(stdout), raw: stdout });
      } catch {
        resolve({ data: null, raw: stdout || stderr || 'ark-check produced no output' });
      }
    });
    runningChecks.add(child);
  });
}

/** Write-gate profile with the SAME semantics ark-check (CI) applies to the config:
 *   - rules: config.rules ?? DEFAULT_RULES  (ark-check readConfig substitutes DEFAULT_RULES)
 *   - intent prefixes: the config layers that declare intentPrefixes; when none do, fall
 *     back to DEFAULT_INTENT_PREFIXES (mirrors ark-check's layerForIntent fallback).
 * Only layers WITH prefixes enter the profile, so no layer has empty prefixes (which would
 * also make it unresolvable). A project with no layers at all gets the 11-layer default.
 */
function gateProfile(ark, contract) {
  const { config, projectManifest } = contract;
  const rules = effectiveLayerRules(contract);
  const manifestLayers = manifestLayersOf(projectManifest);
  if (manifestLayers.length > 0) {
    return ark.createArchitectureProfile({
      name: projectManifest.architecture.profile ?? 'manifest',
      layers: manifestLayers.map((layer) => ({ name: layer.name, prefixes: layer.prefixes })),
      rules,
    });
  }
  const configLayers = config.layers ?? [];
  if (configLayers.length === 0) return ark.elevenLayerProfile;
  const withPrefixes = configLayers.filter((layer) => (layer.intentPrefixes ?? []).length > 0);
  return ark.createArchitectureProfile({
    name: 'ark.config',
    layers:
      withPrefixes.length > 0
        ? withPrefixes.map((layer) => ({ name: layer.name, prefixes: layer.intentPrefixes }))
        : DEFAULT_INTENT_PREFIXES.map((d) => ({ name: d.layer, prefixes: d.prefixes })),
    rules,
  });
}

/** The write gate, its TypeScript host and its resolver: everything a verdict on source needs. */
async function createGateEngine(contract) {
  const { args, config, projectManifest } = contract;
  const ark = await loadArk();
  const typescript = await loadTypeScript(args.root);
  const ts = typescript.ts ?? undefined;
  const configLayers = config.layers ?? [];
  const intents = Array.isArray(projectManifest?.intents)
    ? projectManifest.intents.map((i) => (typeof i === 'string' ? i : i?.name)).filter(Boolean)
    : [];
  const resolveImportTarget = createImportTargetResolver(ts, args.root, config, {
    tsconfig: args.tsconfig,
  });
  const gate = ark.createAICodeGate({
    architectureProfile: gateProfile(ark, contract),
    intents,
    enforceIntentAllowlist: intents.length > 0,
    typescript: ts,
    forbiddenGlobals: forbiddenGlobalsByLayer(config),
    // Layer → effective capability deny set (U04 walls). Same opt-in surface the
    // CLI enforces; the gate applies it whenever the target file's layer is known.
    capabilityWalls: Object.fromEntries(
      configLayers
        .map((layer) => [layer.name, effectiveCapabilityDeny(layer)])
        .filter(([name, deny]) => name && deny.length > 0)
    ),
    // Layers explicitly flagged as infrastructure in ark.config.json may import
    // infrastructure — the built-in infra-import heuristics skip them (in addition
    // to layers whose name conventionally signals an infra role). Lets a project
    // with an unconventionally-named infra layer opt in without renaming.
    infrastructureLayers: configLayers
      .filter((layer) => layer.name && layer.mayImportInfrastructure === true)
      .map((layer) => layer.name),
    // Contract-first: one resolve step yields layer + relPath for rules + peerIsolation.
    resolveImportTarget,
    architectureLayers: configLayers.map((layer) => ({
      name: layer.name,
      patterns: layer.patterns,
      ...(Array.isArray(layer.entrypoints) ? { entrypoints: layer.entrypoints } : {}),
    })),
    allowNonLiteralDynamicImport: (filePath) => {
      if (!filePath || !Array.isArray(config.dynamicImportAllowlist)) return false;
      const relative = relativeToHookRoot(args.root, filePath);
      if (relative === null) return false;
      const rel = relative.split(path.sep).join('/');
      return config.dynamicImportAllowlist.some((pattern) => {
        if (typeof pattern !== 'string') return false;
        try {
          return globToRegExp(pattern).test(rel);
        } catch {
          return false;
        }
      });
    },
  });
  return { gate, ts, typescript, resolveImportTarget, ingestCache: createResolverIngestCache(config) };
}

/** Project files besides the contract that decide how the engine resolves an import. */
const RESOLUTION_FILES = [
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'yarn.lock',
  '.yarnrc.yml',
];

/**
 * The engine of a long-lived process with the identity of what it was built from. A changed
 * input builds it again; a change during the build is seen by the check after it. `library`
 * no longer matches when the TypeScript that Node keeps loaded was replaced on disk.
 */
function refreshingEngineLoader(contract, version) {
  const { args } = contract;
  let library;
  let built;
  return async () => {
    for (;;) {
      const typescript = await loadTypeScript(args.root);
      const libraryPaths = [typescript.resolvedPath].filter(Boolean);
      if (library?.paths[0] !== libraryPaths[0]) library = createResidentInputLedger(libraryPaths);
      const identity = residentEnvironmentIdentity(
        [
          ...tsconfigInputPaths(typescript.ts, args.root, args.tsconfig),
          ...RESOLUTION_FILES.map((relative) => path.join(args.root, relative)),
        ],
        [version, typescript.source, String(typescript.version), String(typescript.resolvedPath)]
      );
      if (built?.identity !== identity) built = { identity, pending: createGateEngine(contract) };
      else if (built.engine) return { ...built, library };
      const current = built;
      current.engine = await current.pending;
    }
  };
}

export async function runArkMcp({ hookInput, hookRoot, output } = {}) {
  const processStartedAt = new Date().toISOString();
  const runtimeId = randomUUID();
  const contract = loadMcpContract(process.argv, { hookRoot });
  const { args, resolvedRoot, configPath, config, manifestPath, projectManifest } = contract;

  if (args.hook) {
    const loadEngine = once(() => createGateEngine(contract));
    await runHook({ config, loadEngine }, args, hookInput, output);
    return;
  }

  const ark = await loadArk();
  const loadCurrentEngine = refreshingEngineLoader(contract, ark.version);
  const loadEngine = async () => (await loadCurrentEngine()).engine;
  const configLayers = config.layers ?? [];
  const usedProjectConfig = configLayers.length > 0;
  const profile = gateProfile(ark, contract);
  const forbiddenGlobals = forbiddenGlobalsByLayer(config);
  const effectiveArkRulesSnapshot = loadArkRulesSnapshot(args.root, config, () =>
    collectGovernedFiles(args.root, config)
  );

  const contractInputPaths = [
    configPath,
    ...(manifestPath ? [manifestPath] : []),
    ...arkRulesInputPaths(args.root, config),
    ...[...effectiveArkRulesSnapshot.referenced].map((file) => path.resolve(args.root, file)),
  ].filter(Boolean);
  const startupContractIdentity = residentEnvironmentIdentity(contractInputPaths);

  let residentHookControl;
  stopOnExit(() => residentHookControl?.cleanup());
  if (process.env.ARK_RESIDENT_HOOK === '1') {
    const { startResidentHookControl } = await import('./lib/resident-server.mjs');
    residentHookControl = await startResidentHookControl({
      args,
      config,
      contractStale,
      evaluateHook: (engine, payload, requestArgs, attemptContext, output) =>
        runHookPayload(
          payload,
          { config, loadEngine: () => engine },
          requestArgs,
          attemptContext,
          output
        ),
      launcher: arkMcpLauncher,
      loadEngine: loadCurrentEngine,
    });
  }

  const startupBuild = packageBuildIdentity();
  /** Modules few sessions need. Never mix a package replaced on disk into this running process. */
  const loadPackageModule = (load) => {
    if (packageBuildIdentity() !== startupBuild) {
      throw new Error(
        'The arkgate package this MCP process started from was replaced on disk. ' +
          'Restart the MCP server, then re-run ark_identity.'
      );
    }
    return load();
  };

  const SERVER_INFO = { name: 'arkgate', version: ark.version };
  const DEFAULT_PROTOCOL = '2024-11-05';
  const projectIdentity = createProjectIdentity({
    projectId: createProjectId(resolvedRoot, configPath, sha256Hex),
    resolvedRoot,
    resolvedConfigPath: configPath,
    arkgateVersion: ark.version,
    contractHash: `sha256:${sha256Hex(
      stableSerialize({
        config,
        projectManifest: projectManifest ?? null,
        // Unreferenced rule files are advice about the tree, not part of the contract.
        arkRules: {
          arkRules: effectiveArkRulesSnapshot.arkRules,
          warnings: [],
          errors: effectiveArkRulesSnapshot.errors,
        },
      })
    )}`,
    contractSource: projectManifest
      ? 'manifest'
      : fs.existsSync(configPath)
        ? 'project'
        : 'default-profile',
    runtimeId,
    processStartedAt,
  });
  const projectIdentityOutputSchema = {
    type: ARK_PROJECT_IDENTITY_SCHEMA.type,
    additionalProperties: ARK_PROJECT_IDENTITY_SCHEMA.additionalProperties,
    required: ARK_PROJECT_IDENTITY_SCHEMA.required,
    properties: ARK_PROJECT_IDENTITY_SCHEMA.properties,
  };
  const verificationOutputSchema = {
    anyOf: [{ type: 'boolean' }, { const: 'unverified' }],
  };
  const checkVerdictOutputSchema = {
    type: 'object',
    additionalProperties: false,
    required: ['identity', 'completeness', 'graph', 'coverage', 'gates', 'overallOk'],
    properties: {
      identity: {
        type: 'object',
        additionalProperties: false,
        required: ['status', 'ok'],
        properties: {
          status: { enum: ['matched', 'unverified', 'mismatch'] },
          ok: { type: 'boolean' },
        },
      },
      completeness: {
        type: 'object',
        additionalProperties: false,
        required: ['status', 'ok'],
        properties: {
          status: { type: 'string', minLength: 1 },
          ok: { type: 'boolean' },
        },
      },
      graph: {
        type: 'object',
        additionalProperties: false,
        required: ['ok', 'violations'],
        properties: {
          ok: { type: 'boolean' },
          violations: { type: ['integer', 'null'], minimum: 0 },
        },
      },
      coverage: {
        type: 'object',
        additionalProperties: false,
        required: ['ok', 'governedPercent', 'unclassified', 'emptyScope'],
        properties: {
          ok: { type: 'boolean' },
          governedPercent: { type: ['number', 'null'], minimum: 0, maximum: 100 },
          unclassified: { type: ['integer', 'null'], minimum: 0 },
          emptyScope: { type: ['boolean', 'null'] },
        },
      },
      gates: {
        type: 'object',
        additionalProperties: false,
        required: [
          'ok',
          'localWriteActive',
          'advisoryMcpActive',
          'advisoryMcpRuntimeObserved',
          'ciMergeActive',
        ],
        properties: {
          ok: { type: 'boolean' },
          localWriteActive: verificationOutputSchema,
          advisoryMcpActive: { const: true },
          advisoryMcpRuntimeObserved: { const: true },
          ciMergeActive: verificationOutputSchema,
        },
      },
      overallOk: { type: 'boolean' },
    },
  };
  // withProjectContext always spreads processPackage (FX06) into structuredContent;
  // both oneOf branches are additionalProperties:false, so it must be declared.
  const processPackageOutputSchema = {
    type: 'object',
    additionalProperties: false,
    required: [
      'schemaVersion',
      'notAScore',
      'processArkgateVersion',
      'projectInstalledVersion',
      'processPackageMismatch',
      'processStale',
      'nextAction',
    ],
    properties: {
      schemaVersion: { const: '1.0' },
      notAScore: { const: true },
      processArkgateVersion: { type: ['string', 'null'] },
      projectInstalledVersion: { type: ['string', 'null'] },
      processPackageMismatch: { type: 'boolean' },
      processStale: { type: 'boolean' },
      nextAction: { type: 'string', minLength: 1 },
    },
  };
  const contractStaleOutputSchema = { type: 'boolean' };
  const analysisResultWithProjectSchema = {
    type: ARK_ANALYSIS_RESULT_SCHEMA.type,
    additionalProperties: ARK_ANALYSIS_RESULT_SCHEMA.additionalProperties,
    allOf: ARK_ANALYSIS_RESULT_SCHEMA.allOf,
    required: [
      ...(ARK_ANALYSIS_RESULT_SCHEMA.required ?? []),
      'projectIdentity',
      'binding',
      'authoritative',
      'processPackage',
    ],
    properties: {
      ...ARK_ANALYSIS_RESULT_SCHEMA.properties,
      projectIdentity: projectIdentityOutputSchema,
      binding: PROJECT_BINDING_SCHEMA,
      authoritative: { type: 'boolean' },
      processPackage: processPackageOutputSchema,
      contractStale: contractStaleOutputSchema,
      lexicalValid: { type: 'boolean' },
      verdict: checkVerdictOutputSchema,
    },
  };
  const projectBindingErrorSchema = {
    type: 'object',
    additionalProperties: false,
    required: ['ok', 'error', 'projectIdentity', 'binding', 'authoritative', 'processPackage'],
    properties: {
      ok: { const: false },
      error: {
        type: 'object',
        additionalProperties: false,
        required: ['code', 'message'],
        properties: {
          code: { type: 'string', minLength: 1 },
          message: { type: 'string', minLength: 1 },
        },
      },
      projectIdentity: projectIdentityOutputSchema,
      binding: PROJECT_BINDING_SCHEMA,
      authoritative: { type: 'boolean' },
      processPackage: processPackageOutputSchema,
      contractStale: contractStaleOutputSchema,
    },
  };
  // MCP (and the TypeScript SDK) require outputSchema.type === 'object' at the top level.
  const projectAwareAnalysisResultSchema = {
    type: 'object',
    oneOf: [analysisResultWithProjectSchema, projectBindingErrorSchema],
  };

  function unverifiedBinding() {
    return {
      status: 'unverified',
      authoritative: false,
      message:
        'No project expectation was supplied. Call ark_identity with project.expectedRoot ' +
        'before treating MCP evidence as authoritative.',
    };
  }

  function mismatchBinding(code, message, expectation = {}) {
    return {
      status: 'mismatch',
      authoritative: false,
      ...(expectation.expectedRoot ? { expectedRoot: expectation.expectedRoot } : {}),
      ...(expectation.expectedProjectId
        ? { expectedProjectId: expectation.expectedProjectId }
        : {}),
      code,
      message,
    };
  }

  function nestedProjectConfig(expectedRoot) {
    let current = expectedRoot;
    while (pathIsWithin(resolvedRoot, current) && current !== resolvedRoot) {
      const candidate = path.join(current, 'ark.config.json');
      if (fs.existsSync(candidate)) return fs.realpathSync(candidate);
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
    return undefined;
  }

  function bindingForExpectation(expectation) {
    if (expectation === undefined) return unverifiedBinding();
    if (!expectation || typeof expectation !== 'object' || Array.isArray(expectation)) {
      return mismatchBinding(
        'INVALID_PROJECT_EXPECTATION',
        'project must be an object containing expectedRoot and/or expectedProjectId.'
      );
    }
    const rawExpectedRoot = expectation.expectedRoot;
    const rawExpectedProjectId = expectation.expectedProjectId;
    if (
      rawExpectedRoot !== undefined &&
      (typeof rawExpectedRoot !== 'string' ||
        rawExpectedRoot.trim() === '' ||
        !path.isAbsolute(rawExpectedRoot))
    ) {
      return mismatchBinding(
        'INVALID_PROJECT_EXPECTATION',
        'project.expectedRoot must be a non-empty absolute path.'
      );
    }
    if (
      rawExpectedProjectId !== undefined &&
      (typeof rawExpectedProjectId !== 'string' ||
        !/^sha256:[a-f0-9]{64}$/.test(rawExpectedProjectId))
    ) {
      return mismatchBinding(
        'INVALID_PROJECT_EXPECTATION',
        'project.expectedProjectId must be a sha256:<64 lowercase hex> identity.'
      );
    }
    if (rawExpectedRoot === undefined && rawExpectedProjectId === undefined) {
      return unverifiedBinding();
    }
    if (rawExpectedRoot === undefined) {
      if (rawExpectedProjectId !== projectIdentity.projectId) {
        return mismatchBinding(
          'PROJECT_ID_MISMATCH',
          `Expected project id ${rawExpectedProjectId}, but this MCP is bound to ` +
            `${projectIdentity.projectId}.`,
          { expectedProjectId: rawExpectedProjectId }
        );
      }
      return {
        status: 'unverified',
        authoritative: false,
        expectedProjectId: rawExpectedProjectId,
        message:
          'project.expectedProjectId matched, but expectedRoot is required for an ' +
          'authoritative workspace binding.',
      };
    }

    let expectedRoot;
    try {
      expectedRoot = canonicalPathIncludingMissing(rawExpectedRoot);
    } catch (error) {
      return mismatchBinding(
        'PROJECT_ROOT_MISMATCH',
        error instanceof Error ? error.message : String(error),
        { expectedRoot: rawExpectedRoot, expectedProjectId: rawExpectedProjectId }
      );
    }
    if (!pathIsWithin(resolvedRoot, expectedRoot)) {
      return mismatchBinding(
        'PROJECT_ROOT_MISMATCH',
        `Expected workspace ${expectedRoot}, but this ArkGate MCP is bound to ${resolvedRoot}.`,
        { expectedRoot, expectedProjectId: rawExpectedProjectId }
      );
    }
    const nestedConfig = nestedProjectConfig(expectedRoot);
    if (nestedConfig && nestedConfig !== configPath) {
      return mismatchBinding(
        'PROJECT_ROOT_MISMATCH',
        `Expected workspace ${expectedRoot} belongs to a nested ArkGate project at ` +
          `${nestedConfig}, but this MCP is bound to ${configPath}.`,
        { expectedRoot, expectedProjectId: rawExpectedProjectId }
      );
    }

    if (
      rawExpectedProjectId !== undefined &&
      rawExpectedProjectId !== projectIdentity.projectId
    ) {
      return mismatchBinding(
        'PROJECT_ID_MISMATCH',
        `Expected project id ${rawExpectedProjectId}, but this MCP is bound to ` +
          `${projectIdentity.projectId}.`,
        { expectedRoot, expectedProjectId: rawExpectedProjectId }
      );
    }
    if (expectedRoot !== resolvedRoot && rawExpectedProjectId === undefined) {
      return {
        status: 'unverified',
        authoritative: false,
        expectedRoot,
        message:
          `Expected workspace ${expectedRoot} is inside this MCP project, but an exact project ` +
          'root is required for the initial authoritative handshake. Call ark_identity at the ' +
          `project root ${resolvedRoot}, then reuse its projectIdentity.projectId for descendant calls.`,
      };
    }
    return {
      status: 'matched',
      authoritative: true,
      ...(expectedRoot ? { expectedRoot } : {}),
      ...(rawExpectedProjectId ? { expectedProjectId: rawExpectedProjectId } : {}),
    };
  }

  function bindingForToolPaths(toolName, toolArguments, currentBinding) {
    if (currentBinding.status === 'mismatch') return currentBinding;
    const candidates = [];
    if (['validate_code', 'ark_place', 'ark_prepare_write'].includes(toolName)) {
      candidates.push(toolArguments?.filePath);
    }
    if (toolName === 'ark_prepare_change') {
      for (const change of toolArguments?.changes ?? []) candidates.push(change?.path);
      for (const file of toolArguments?.changeMap?.files ?? []) candidates.push(file?.path);
    }
    for (const candidate of candidates) {
      if (typeof candidate !== 'string' || candidate === '') continue;
      const absolute = path.isAbsolute(candidate)
        ? candidate
        : path.resolve(resolvedRoot, candidate);
      let canonical;
      try {
        canonical = canonicalPathIncludingMissing(absolute);
      } catch (error) {
        return mismatchBinding(
          'PROJECT_ROOT_MISMATCH',
          error instanceof Error ? error.message : String(error),
          {
            expectedRoot: currentBinding.expectedRoot,
            expectedProjectId: currentBinding.expectedProjectId,
          }
        );
      }
      if (!pathIsWithin(resolvedRoot, canonical)) {
        return mismatchBinding(
          'PROJECT_ROOT_MISMATCH',
          `Tool ${toolName} received ${canonical}, which is outside the MCP project root ` +
            `${resolvedRoot}.`,
          {
            expectedRoot: currentBinding.expectedRoot,
            expectedProjectId: currentBinding.expectedProjectId,
          }
        );
      }
    }
    return currentBinding;
  }

  /**
   * FX06 — process package vs project install honesty (multi-project field truth).
   * Process arkgateVersion is startup-loaded; after consumer `npm i arkgate@newer`,
   * long-lived MCP can report a stale process version until restart.
   * Algorithm lives in bin/lib/mcp-process-package.mjs for unit coverage.
   */
  function processPackageHonesty() {
    return buildProcessPackageHonesty({
      processVersion: typeof ark.version === 'string' ? ark.version : null,
      root: resolvedRoot,
    });
  }

  /**
   * Contract inputs (config, manifest, referenced ArkRules) are loaded once at startup.
   * An edit afterwards makes this process's gate, manifest, and contractHash stale:
   * report it and fail project tools closed (CONTRACT_STALE) instead of answering
   * authoritatively from the old contract while ark_check reads the new one.
   */
  function contractStale() {
    return residentEnvironmentIdentity(contractInputPaths) !== startupContractIdentity;
  }

  function contextFor(binding) {
    const processPackage = processPackageHonesty();
    const stale = contractStale();
    return {
      projectIdentity,
      binding,
      // A correctly bound project is still non-authoritative when this long-lived
      // process loaded a different package version (or contract) than the project
      // now has on disk.
      authoritative: binding.authoritative && !processPackage.processStale && !stale,
      processPackage,
      ...(stale ? { contractStale: true } : {}),
    };
  }

  function withProjectContext(result, binding) {
    const context = contextFor(binding);
    const content = Array.isArray(result?.content)
      ? result.content.map((block) => {
          if (block?.type !== 'text' || typeof block.text !== 'string') return block;
          let body;
          try {
            body = JSON.parse(block.text);
          } catch {
            body = result?.isError
              ? {
                  ok: false,
                  error: {
                    code: 'ARK_TOOL_ERROR',
                    message: block.text,
                  },
                }
              : { ok: true, result: block.text };
          }
          if (!body || typeof body !== 'object' || Array.isArray(body)) {
            body = { ok: !result?.isError, result: body };
          }
          return {
            ...block,
            text: JSON.stringify({ ...body, ...context }, null, 2),
          };
        })
      : [{ type: 'text', text: JSON.stringify(context, null, 2) }];
    let structuredContent =
      result?.structuredContent &&
      typeof result.structuredContent === 'object' &&
      !Array.isArray(result.structuredContent)
        ? { ...result.structuredContent, ...context }
        : undefined;
    if (!structuredContent && content[0]?.type === 'text') {
      try {
        const parsed = JSON.parse(content[0].text);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          structuredContent = parsed;
        }
      } catch {
        /* withProjectContext always renders text blocks as JSON above */
      }
    }
    return {
      ...result,
      ...context,
      content,
      ...(structuredContent ? { structuredContent } : {}),
    };
  }

  function bindingFailureResult(binding) {
    return withProjectContext(
      {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              ok: false,
              error: {
                code: binding.code,
                message: binding.message,
              },
            }),
          },
        ],
        isError: true,
      },
      binding
    );
  }

  function staleContractFailureResult(binding) {
    return withProjectContext(
      {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              ok: false,
              error: {
                code: 'CONTRACT_STALE',
                message:
                  `ark.config.json, the project manifest, or a referenced ArkRules file changed ` +
                  `since this MCP process started (contractHash ${projectIdentity.contractHash}). ` +
                  'Restart the MCP server, then re-run ark_identity. Until then use the ' +
                  'project-local CLI (npx arkgate-check), which reads the current contract.',
              },
            }),
          },
        ],
        isError: true,
      },
      binding
    );
  }

  function staleProcessFailureResult(binding) {
    const processPackage = processPackageHonesty();
    return withProjectContext(
      {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              ok: false,
              error: {
                code: 'PROCESS_PACKAGE_STALE',
                message: processPackage.nextAction,
              },
            }),
          },
        ],
        isError: true,
      },
      binding
    );
  }

  const TOOLS = [
    {
      name: 'ark_identity',
      description:
        'First call. Prove this MCP process is the right project: pass project.expectedRoot ' +
        '(exact absolute root) and reuse the returned projectId. Do this before any other Ark tool. ' +
        'A missing/unmatched root or processPackage.processStale means restart/retarget the host ' +
        'and use the project-local CLI until identity and package versions align.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'ark_manifest',
      description:
        'Return the machine-readable architecture contract with an authoritative project ' +
        'binding when project.expectedRoot matches this MCP project. Prefer this tool over ' +
        'the ark://manifest compatibility resource, whose standard MCP read shape cannot ' +
        'carry a portable project expectation.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'validate_code',
      description:
        "Single-file lexical check of a source snippet against Ark's architecture " +
        '(forbidden infra imports, unknown intents, layer-reference violations, and the enforced ' +
        'ArkRun / ArkRules structure / ArkOrder sensors CI runs on that file). One file can never ' +
        'prove the whole candidate, so the result is always partial: valid:false and isError:true ' +
        'until complete-candidate preflight. Read lexicalValid and violations for the snippet ' +
        'verdict; use ark_prepare_change (or arkgate-check) for a green result. For hard ' +
        'write-path blocking use the `arkgate-mcp --hook` PreToolUse hook, not this tool. ' +
        'Returns { valid, lexicalValid, completeness, violations, autoPatch? }. autoPatch (when ' +
        'present) is a mechanical-safe rewrite of the source (import type conversion); hosts may ' +
        'apply it instead of re-drafting.',
      inputSchema: {
        type: 'object',
        properties: {
          source: { type: 'string', description: 'Full source text about to be written.' },
          layer: {
            type: 'string',
            description:
              'Architecture layer of the target file (e.g. DomainModel). If omitted, ' +
              'inferred from filePath via ark.config.json layer patterns.',
          },
          filePath: {
            type: 'string',
            description: 'Target file path (used to infer layer and for messages).',
          },
        },
        required: ['source'],
      },
      outputSchema: projectAwareAnalysisResultSchema,
    },
    {
      name: 'ark_check',
      description:
        'Scan the project for architecture findings (layer-import violations, forbidden globals, ' +
        'cycles, config warnings). Returns pass/fail/incomplete plus evidence — not a yes/no ' +
        'architecture score. Same engine as arkgate-check. Applies the baseline when one exists. ' +
        'isError when the scan fails. Prefer after ark_identity.',
      inputSchema: {
        type: 'object',
        properties: {
          strict: {
            type: 'boolean',
            description: 'Fail on config warnings too (--strict-config). Default true.',
          },
          baseline: {
            type: 'boolean',
            description:
              'Suppress pre-frozen violations via .ark-baseline.json. Default: auto (on when the file exists).',
          },
        },
      },
      outputSchema: projectAwareAnalysisResultSchema,
    },
    {
      name: 'ark_policy_delta',
      description:
        'Classify a complete ark.config.json transition as strengthening, neutral, ' +
        'judgment-required, or weakening. Pass the previous baseConfig and optional ' +
        'candidateConfig (defaults to this project contract). Weakening and judgment-required ' +
        'results set isError unless acknowledgement exactly matches both policy hashes and all ' +
        'blocking finding ids, and adrPath names a short note under docs/adr/ or docs/decisions/. ' +
        'Read-only; never edits the contract.',
      inputSchema: {
        type: 'object',
        properties: {
          baseConfig: {
            type: 'object',
            description: 'Previous complete ark.config.json object.',
          },
          candidateConfig: {
            type: 'object',
            description: 'Candidate complete config; defaults to the current project contract.',
          },
          baseArkRuleFiles: {
            type: 'object',
            description:
              'Base ArkRules catalog as data: { "<path from baseConfig.arkRules>": <ArkRules file JSON> }. ' +
              'Required when baseConfig maps arkRules; otherwise the call is refused rather than ' +
              'classifying ArkRule demotions/deletions as neutral.',
          },
          candidateArkRuleFiles: {
            type: 'object',
            description:
              'Candidate ArkRules catalog as data, same shape. Defaults to the files on disk when ' +
              'candidateConfig is omitted or maps the same arkRules files as the project contract ' +
              '(the project ark.config.json passed verbatim counts).',
          },
          acknowledgement: {
            type: 'object',
            description:
              'Optional schemaVersion/basePolicyHash/candidatePolicyHash/findingIds/reason object. ' +
              'When the transition needs an acknowledgement, adrPath must name a short note under docs/adr/ or docs/decisions/.',
          },
        },
        required: ['baseConfig'],
      },
    },
    {
      name: 'ark_coverage',
      description:
        'Report what each layer actually governs: per-layer file counts, the FULL list of ' +
        'unclassified (ungoverned) files, layers whose patterns match nothing, and layers ' +
        'with no rule edge. Use this to audit config coverage instead of hand-rolling ' +
        'find/readdir. Report only — never an error.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'ark_place',
      description:
        'Place a file in the architecture: filePath is required (fail-closed without it — never invents components/*.tsx or defaults to Presentation). ' +
        'Returns layer, mayImport / mustNotImport, forbiddenGlobals, and goldenPattern ' +
        '(load-bearing for NEW code when .ark/golden-pattern.json exists — adopt generates it). ' +
        'When the matched layer has layers[].description, the JSON includes description; the field is omitted when absent. ' +
        'When the matched layer has layers[].trustBoundary (public|auth|admin|internal), the JSON includes trustBoundary; omitted when absent. ' +
        'When the matched layer has layers[].owners, the JSON includes owners; omitted when absent. ' +
        'Call BEFORE writing a new file to learn the layer. ' +
        'Prefer ark_prepare_write only as fallback when the host has no hard pre-hook (or that hook is missing / fail-open) and you already have the source snippet.',
      inputSchema: {
        type: 'object',
        properties: {
          filePath: {
            type: 'string',
            description: 'Path (relative to project root or absolute) of the file to place.',
          },
          description: {
            type: 'string',
            description:
              'What you are building. Does not invent a path — pass filePath. Without filePath the tool fail-closes.',
          },
        },
        required: ['filePath'],
      },
    },
    {
      name: 'ark_prepare_write',
      description:
        'Prepare a write against the architecture contract: place (filePath required; fail-closed without it — never invents a path) + ' +
        'constrain (layer, mayImport, mustNotImport, forbiddenGlobals) + validate source + optional ' +
        'mechanical-safe autoPatch + judgmentBrief when judgment is needed + contentHash for host commit. ' +
        'Also returns the versioned new/worsened designDelta for the proposed full file. ' +
        'Composes ark_place + write-gate. Fallback when the host has no trusted hard pre-hook (or that hook is fail-open). When a hard hook is installed, the host already gates the write; this tool stays available but is not the primary gate. ' +
        'When the matched layer has layers[].description, the JSON includes description; the field is omitted when absent. ' +
        'When the matched layer has layers[].trustBoundary (public|auth|admin|internal), the JSON includes trustBoundary; omitted when absent. ' +
        'When the matched layer has layers[].owners, the JSON includes owners; omitted when absent. ' +
        'Single-file evidence is partial, so valid stays false (isError:true) until complete-candidate preflight; read lexicalValid for the snippet verdict and use ark_prepare_change for a green result. ' +
        'Returns { filePath, layer, description?, trustBoundary?, owners?, valid, lexicalValid, violations?, autoPatch?, judgmentBrief?, contentHash, ... }.',
      inputSchema: {
        type: 'object',
        properties: {
          source: { type: 'string', description: 'Full source text about to be written.' },
          filePath: {
            type: 'string',
            description: 'Target path (preferred). Used for layer inference and autoPatch resolution.',
          },
          description: {
            type: 'string',
            description:
              'What you are building (hint only). Does not invent a path — pass filePath. Without filePath the tool fail-closes.',
          },
          layer: {
            type: 'string',
            description: 'Optional explicit layer override (otherwise inferred from filePath).',
          },
        },
        required: ['source', 'filePath'],
      },
    },
    {
      name: 'ark_prepare_change',
      description:
        'Validate one complete governed-source create/update/delete batch as an atomic in-memory candidate. ' +
        'Catches cross-file forbidden edges and cycles before any host write, and returns ' +
        'per-file content hashes plus base/candidate tree and policy hashes. Never writes files.',
      inputSchema: {
        type: 'object',
        properties: {
          changes: {
            type: 'array',
            description:
              'Full candidate batch. Each item is {path, content} for create/update or {path, delete:true}.',
            items: {
              type: 'object',
              properties: {
                path: { type: 'string' },
                content: { type: 'string' },
                delete: { type: 'boolean' },
              },
              required: ['path'],
            },
          },
          changeMap: {
            type: 'object',
            description:
              'Optional strict schema 1.0 architecture change map. Omit it to use ordinary atomic preflight.',
          },
        },
        required: ['changes'],
      },
    },
    {
      name: 'ark_recommend',
      description:
        'Score this repository against templates/architecture-playbook.json and return the ' +
        'tool-agnostic application shape to adopt (archetype, preset, phased layer plan, ' +
        'analogy, anti-patterns). Same structured output as ark-check --recommend --json. ' +
        'Call BEFORE generating project structure on greenfield or early-adoption repos.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'ark_suggest_include',
      description:
        'Propose ark.config.json include roots from workspaces and nested TypeScript packages ' +
        '(polyglot-safe). Same idea as ark-check --suggest-include. Use when coverage is empty ' +
        'or the contract misses package roots.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'ark_rules_inventory',
      description:
        'Deterministic brownfield rules inventory (AR13): validation-in-controller, magic constants, ' +
        'anemic entities, mutation-without-guard. Returns honest counts (inventoried/under-contract/frozen) ' +
        '— never a numeric score. Same plane as ark-check --rules-inventory.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'ark_status',
      description:
        'Unified session/project status manifest (ACS03): project identity binding, honest write-path ' +
        'activation, last-check summary, ArkRules residual counts, and primary next action. Same ' +
        'envelope as `ark status --json`. Never prompts; never a numeric score. Prefer after ' +
        'ark_identity so project.expectedRoot is bound.',
      inputSchema: { type: 'object', properties: {} },
      outputSchema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          status: ARK_STATUS_MANIFEST_SCHEMA,
          projectIdentity: projectIdentityOutputSchema,
          binding: PROJECT_BINDING_SCHEMA,
          authoritative: { type: 'boolean' },
          processPackage: processPackageOutputSchema,
          contractStale: contractStaleOutputSchema,
        },
      },
    },
  ];

  for (const tool of TOOLS) {
    tool.inputSchema = {
      ...tool.inputSchema,
      properties: {
        ...(tool.inputSchema.properties ?? {}),
        project: PROJECT_EXPECTATION_SCHEMA,
      },
    };
  }

  const RESOURCES = [
    {
      uri: 'ark://manifest',
      name: 'Ark architectural contract',
      description:
        'Compatibility-only architecture contract resource. Standard MCP resource reads cannot ' +
        'portably carry a project expectation, so this surface is always unverified and ' +
        'non-authoritative. Use the ark_manifest tool for bound contract evidence.',
      mimeType: 'application/json',
    },
  ];

  // Layers from the 11-layer profile that this project has NOT declared, with their
  // conventional directories: tells the agent where a new kind of code (a saga, a job,
  // a read model, ...) belongs BEFORE it improvises a location the gate can't govern.
  // A default layer is dropped when the project already claims any of its intent
  // prefixes under another name (e.g. a `core` layer owning `Domain.`) — suggesting
  // DomainModel there would tell the agent to create a second layer for the same
  // prefix, making longest-prefix resolution ambiguous.
  function suggestedLayers() {
    const activeNames = new Set([
      ...configLayers.map((layer) => layer.name),
      ...profile.layers.map((layer) => layer.name),
    ]);
    const claimedPrefixes = new Set(
      profile.layers.flatMap((layer) =>
        (layer.prefixes ?? []).map((p) => (p.endsWith('.') ? p : `${p}.`))
      )
    );
    return DEFAULT_INTENT_PREFIXES.filter(
      (entry) =>
        !activeNames.has(entry.layer) &&
        !entry.prefixes.some((p) => claimedPrefixes.has(p.endsWith('.') ? p : `${p}.`))
    ).map((entry) => ({
      layer: entry.layer,
      intentPrefixes: entry.prefixes,
      conventionalDirectories: DEFAULT_LAYER_DIRECTORIES[entry.layer] ?? [],
    }));
  }

  function manifestText(binding = unverifiedBinding()) {
    const context = contextFor(binding);
    if (projectManifest) {
      return JSON.stringify(
        {
          ...projectManifest,
          source: projectManifest.source ?? 'manifest',
          ...context,
        },
        null,
        2
      );
    }
    const suggestions = suggestedLayers();
    const contractLayers = usedProjectConfig
      ? configLayers.map((layer) => ({
          ...layer,
          prefixes: Array.isArray(layer.intentPrefixes) ? layer.intentPrefixes : [],
        }))
      : profile.layers;
    return JSON.stringify(
      {
        source: profile === ark.elevenLayerProfile ? 'strictDefaultElevenLayerProfile' : 'project',
        name: profile.name,
        // File placement contract: every configured layer, including layers that do not
        // own intent prefixes (e.g. Tooling / FrameworkAdapters).
        layers: contractLayers,
        // Runtime/intent resolution profile kept explicit so consumers never have to infer
        // why a prefix-less file layer is absent from intent resolution.
        intentLayers: profile.layers,
        rules: profile.rules,
        ...(Object.keys(forbiddenGlobals).length > 0 ? { forbiddenGlobals } : {}),
        ...(Array.isArray(config.dynamicImportAllowlist)
          ? { dynamicImportAllowlist: config.dynamicImportAllowlist }
          : {}),
        ...(config.safety && typeof config.safety === 'object'
          ? { safety: config.safety }
          : {}),
        // AR09 — expose ArkRules references + catalog when configured (ADR 0014).
        ...(config.arkRules && typeof config.arkRules === 'object'
          ? { arkRules: config.arkRules }
          : {}),
        ...arkRulesCatalogForManifest(effectiveArkRulesSnapshot),
        ...(suggestions.length > 0
          ? {
              suggestedLayers: suggestions,
              suggestedLayersNote:
                'Layers from the default 11-layer profile this project has not declared. ' +
                'When creating a NEW kind of code that fits one of these, place it in a ' +
                'conventional directory and add the layer to ark.config.json instead of ' +
                'inventing an ungoverned location.',
            }
          : {}),
        ...context,
      },
      null,
      2
    );
  }

  function runIdentityTool() {
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            ok: true,
            instruction:
              'Reuse projectIdentity.projectId with project.expectedRoot on subsequent calls.',
          }),
        },
      ],
      isError: false,
    };
  }

  function runManifestTool(_params, binding) {
    return {
      content: [{ type: 'text', text: manifestText(binding) }],
      isError: false,
    };
  }

  async function runValidate(params) {
    const source = params?.arguments?.source;
    if (typeof source !== 'string') {
      return { content: [{ type: 'text', text: 'Missing required "source" argument.' }], isError: true };
    }
    const filePath = governedArgument(args.root, config, params.arguments.filePath);
    const layer = params.arguments.layer ?? inferLayer(filePath, config, args.root);
    const engine = await loadEngine();
    const { ts } = engine;
    const validateOnce = snippetValidator({
      engine,
      root: args.root,
      config,
      filePath,
      layer,
      governedFiles: () => collectGovernedFiles(args.root, config),
      arkRulesSnapshot: effectiveArkRulesSnapshot,
      surface: 'mcp',
      explicitLayer: params.arguments.layer !== undefined,
    });
    // W1: attempt mechanical-safe single-file autoPatch (import type), re-validate or discard.
    const result = validateWithAutoPatch({
      source,
      filePath,
      root: args.root,
      ts,
      validate: validateOnce,
      resolveTargetAbs: resolveImportFileAbs,
    });
    const adapterResult = createAdapterResult({
      valid: result.valid,
      completeness: result.completeness,
      completenessReasons: result.completenessReasons,
      violations: result.violations,
    });
    // lexicalValid is the one-file verdict (valid stays false: single-file evidence
    // is partial). Same field ark_prepare_write already exposes.
    const lexicalValid =
      typeof result.lexicalValid === 'boolean'
        ? result.lexicalValid
        : (result.violations ?? []).length === 0 && result.completeness !== 'unavailable';
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ...adapterResult,
              valid: adapterResult.valid,
              lexicalValid,
              violations: result.violations,
              ...(result.autoPatch ? { autoPatch: result.autoPatch } : {}),
              layer,
            },
            null,
            2
          ),
        },
      ],
      structuredContent: { ...adapterResult, lexicalValid },
      isError: !adapterResult.valid,
    };
  }

  // ark_check / ark_coverage reuse the canonical CLI engine (TS resolver, baseline,
  // Tarjan cycle detection) by shelling out to the sibling ark-check.mjs with --json —
  // no second copy of the check logic to drift. These are occasional agent queries, not
  // a hot path, so the per-call spawn cost is irrelevant.
  function runArkCheckJson(extraArgs) {
    return runArkCheckJsonFromRoot(
      args.root,
      args.config,
      extraArgs,
      args.manifest,
      args.tsconfig
    );
  }

  async function runCheckTool(params, binding) {
    const strict = params?.arguments?.strict !== false; // default true
    const baselineArg = params?.arguments?.baseline;
    const baselineExists = fs.existsSync(path.join(args.root, '.ark-baseline.json'));
    const useBaseline = baselineArg === undefined ? baselineExists : Boolean(baselineArg);
    const extra = [];
    if (strict) extra.push('--strict-config');
    if (useBaseline) extra.push('--baseline');
    const { data, raw } = await runArkCheckJson(extra);
    if (!data) {
      return { content: [{ type: 'text', text: `ark-check produced no JSON:\n${raw}` }], isError: true };
    }
    const { data: coverageData } = await runArkCheckJson(['--coverage']);
    const coverage = coverageData?.coverage;
    const coverageOk = Boolean(
      coverage &&
        coverage.emptyScope === false &&
        coverage.governed?.percent === 100 &&
        coverage.unclassified?.count === 0
    );
    let writePath;
    try {
      const { detectWritePathCapabilities } = await loadPackageModule(
        () => import('./lib/write-path-detect.mjs')
      );
      writePath = detectWritePathCapabilities(args.root, 'unknown');
    } catch {
      writePath = undefined;
    }
    const localWriteActive = writePath?.enforcementState?.localWrite?.active ?? 'unverified';
    const ciMergeActive = writePath?.enforcementState?.ciMerge?.active ?? 'unverified';
    const gatesOk = localWriteActive === true && ciMergeActive === true;
    const verdict = {
      identity: {
        status: binding.status,
        ok: binding.status === 'matched',
      },
      completeness: {
        status: data.completeness ?? 'unavailable',
        ok: data.completeness === 'complete',
      },
      graph: {
        ok: data.valid === true,
        violations: Array.isArray(data.violations) ? data.violations.length : null,
      },
      coverage: {
        ok: coverageOk,
        governedPercent: coverage?.governed?.percent ?? null,
        unclassified: coverage?.unclassified?.count ?? null,
        emptyScope: coverage?.emptyScope ?? null,
      },
      gates: {
        ok: gatesOk,
        localWriteActive,
        advisoryMcpActive: true,
        advisoryMcpRuntimeObserved: true,
        ciMergeActive,
      },
      overallOk: Boolean(
        binding.status === 'matched' &&
          data.ok === true &&
          data.completeness === 'complete' &&
          data.valid === true &&
          coverageOk &&
          gatesOk
      ),
    };
    const payload = { ...data, verdict };
    return {
      content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
      structuredContent: {
        schemaVersion: data.schemaVersion,
        mode: data.mode,
        valid: data.valid,
        completeness: data.completeness,
        completenessReasons: data.completenessReasons,
        diagnostics: data.diagnostics,
        ...(data.policyHash ? { policyHash: data.policyHash } : {}),
        ...(data.resolverIdentity ? { resolverIdentity: data.resolverIdentity } : {}),
        ...(data.factsHash ? { factsHash: data.factsHash } : {}),
        ...(data.candidateTreeHash ? { candidateTreeHash: data.candidateTreeHash } : {}),
        verdict,
      },
      isError: data.ok === false,
    };
  }

  async function runCoverageTool() {
    const { data, raw } = await runArkCheckJson(['--coverage']);
    if (!data) {
      return {
        content: [{ type: 'text', text: `ark-check --coverage produced no JSON:\n${raw}` }],
        isError: true,
      };
    }
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], isError: false };
  }

  function runPolicyDeltaTool(params) {
    const baseConfig = params?.arguments?.baseConfig;
    if (!baseConfig || typeof baseConfig !== 'object' || Array.isArray(baseConfig)) {
      return {
        content: [{ type: 'text', text: 'ark_policy_delta requires baseConfig (object).' }],
        isError: true,
      };
    }
    try {
      const acknowledgement = params?.arguments?.acknowledgement;
      const suppliedCandidate = params?.arguments?.candidateConfig;
      const candidateConfig = suppliedCandidate ?? config;
      // ArkRules are part of the policy: classify their transition too, or refuse.
      const { baseArkRules, candidateArkRules } = resolvePolicyDeltaArkRules({
        root: args.root,
        baseConfig,
        candidateConfig,
        candidateIsProjectConfig: candidateArkRulesMatchProject(suppliedCandidate, config),
        baseArkRuleFiles: params?.arguments?.baseArkRuleFiles,
        candidateArkRuleFiles: params?.arguments?.candidateArkRuleFiles,
      });
      const result = attachPolicyAdrNote(
        ark.analyzePolicyDelta({
          baseConfig,
          candidateConfig,
          acknowledgement,
          baseArkRules,
          candidateArkRules,
        }),
        { root: args.root, acknowledgement, failClosed: true }
      );
      return validityToolResult(result);
    } catch (error) {
      return toolErrorResult(error);
    }
  }

  async function runRecommendTool() {
    const { data, raw } = await runArkCheckJson(['--recommend']);
    if (!data) {
      return {
        content: [{ type: 'text', text: `ark-check --recommend produced no JSON:\n${raw}` }],
        isError: true,
      };
    }
    return {
      content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
      isError: data.ok === false,
    };
  }

  // Deterministic placement guidance (in-process; no TS resolver needed): which layer a
  // path falls in, and — from the same rules ark-check enforces (default allow, explicit
  // `allowed:false` denies) — which layers it may and must not import.
  // Q03: when present, attach optional `.ark/golden-pattern.json` (advisory for NEW code only).
  function placeResult(requestedPath, description) {
    // Input `description` is the pre-existing "what you are building" hint — not
    // layers[].description — and must not be copied onto the caption key (ADR 0035 D5).
    void description;
    const golden = loadGoldenPattern(args.root);
    const withGolden = (placement) => attachGoldenToPlacement(placement, golden);

    const filePath = governedArgument(args.root, config, requestedPath);
    if (typeof filePath !== 'string' || !filePath.trim()) {
      return {
        error:
          'ark_place requires filePath. Fail-closed: will not invent a path (never default to Presentation or components/*.tsx). ' +
          'Example: { "filePath": "src/lib/repositories/orders-repository.ts" }.',
        failClosed: true,
      };
    }
    const layerName = inferLayer(filePath, config, args.root);
    if (!layerName) {
      const noLayers = configLayers.length === 0;
      return withGolden({
        filePath,
        layer: null,
        governed: noLayers,
        message: noLayers
          ? 'This project declares no path-based layers in ark.config.json, so a ' +
            'layer cannot be inferred from the path. The gate still enforces the ' +
            'default 11-layer profile by intent-name prefix — call ark_manifest ' +
            'for the layers and validate the actual snippet with validate_code.'
          : 'No layer pattern matches this path — code here is UNGOVERNED (no import ' +
            'rules enforced). Place it under a directory a layer in ark.config.json ' +
            'matches, or add a layer. See suggestedLayers for conventional homes.',
        suggestedLayers: suggestedLayers(),
      });
    }
    const layerMeta = configLayers.find((layer) => layer.name === layerName);
    const rules = config.rules ?? DEFAULT_RULES;
    const otherNames = configLayers.map((layer) => layer.name).filter((name) => name !== layerName);
    const mustNotImport = otherNames.filter((to) =>
      rules.some((rule) => !rule.allowed && rule.from === layerName && rule.to === to)
    );
    const mayImport = otherNames.filter((name) => !mustNotImport.includes(name));
    const targetEntrypoints = Object.fromEntries(
      configLayers
        .filter(
          (layer) =>
            mayImport.includes(layer.name) &&
            Array.isArray(layer.entrypoints) &&
            layer.entrypoints.length > 0
        )
        .map((layer) => [layer.name, layer.entrypoints])
    );
    const sliceCatalog = [
      ...(effectiveArkRulesSnapshot.arkRules?.structure ?? []),
      ...(effectiveArkRulesSnapshot.arkRules?.invariants ?? []),
    ].map((row) => ({ id: row.id, childId: row.provenance?.childId }));
    const sliceRules = sliceRuleIdsForFile(filePath, rules, sliceCatalog);
    return withGolden({
      filePath,
      layer: layerName,
      governed: true,
      ...placementDescriptionFields(layerMeta),
      forbiddenGlobals: layerMeta?.forbiddenGlobals ?? [],
      ...(layerMeta?.mayImportInfrastructure ? { mayImportInfrastructure: true } : {}),
      ...(Array.isArray(layerMeta?.entrypoints) && layerMeta.entrypoints.length > 0
        ? { entrypoints: layerMeta.entrypoints }
        : {}),
      ...(Object.keys(targetEntrypoints).length > 0 ? { targetEntrypoints } : {}),
      ...(sliceRules.length > 0 ? { sliceRules } : {}),
      mayImport,
      mustNotImport,
      note:
        'mayImport = layers with no explicit deny (default is allow). Respect ' +
        'forbiddenGlobals, then verify the actual snippet with validate_code or ark_prepare_write.',
    });
  }

  function runPlace(params) {
    const placement = placeResult(params?.arguments?.filePath, params?.arguments?.description);
    if (placement.error) {
      return {
        content: [{ type: 'text', text: `ark_place: ${placement.error}` }],
        isError: true,
      };
    }
    return {
      content: [{ type: 'text', text: JSON.stringify(placement, null, 2) }],
      isError: false,
    };
  }

  /**
   * W2: place + constrain + validate + autoPatch + judgmentBrief + contentHash.
   * Composes ark_place + write-boundary gate — not a second contract.
   */
  async function runPrepareWrite(params) {
    const source = params?.arguments?.source;
    const filePath = params?.arguments?.filePath;
    const description = params?.arguments?.description;
    if (typeof source !== 'string') {
      return {
        content: [
          {
            type: 'text',
            text: 'ark_prepare_write requires "source" (string) and "filePath". Optional: description, layer.',
          },
        ],
        isError: true,
      };
    }
    const placement = placeResult(filePath, description);
    if (placement.error) {
      return {
        content: [{ type: 'text', text: `ark_prepare_write: ${placement.error}` }],
        isError: true,
      };
    }
    const layer =
      placement.layer ||
      params?.arguments?.layer ||
      inferLayer(placement.filePath, config, args.root);
    const engine = await loadEngine();
    const { ts } = engine;
    const validateOnce = snippetValidator({
      engine,
      root: args.root,
      config,
      filePath: placement.filePath,
      layer,
      governedFiles: () => collectGovernedFiles(args.root, config),
      arkRulesSnapshot: effectiveArkRulesSnapshot,
      surface: 'mcp',
      explicitLayer: params.arguments.layer !== undefined,
    });
    const result = composePrepareWrite({
      source,
      placement: { ...placement, layer },
      root: args.root,
      ts,
      validate: validateOnce,
      resolveTargetAbs: resolveImportFileAbs,
    });
    if (!result.ok) {
      return {
        content: [{ type: 'text', text: result.error || 'prepare_write failed' }],
        isError: true,
      };
    }
    const designDelta = ts && placement.governed
      ? evaluateWriteDesignDelta({
          root: args.root,
          config,
          changes: [{ path: placement.filePath, content: source }],
          ts,
        })
      : null;
    const prepared = designDelta
      ? {
          ...result,
          edgeValid: result.lexicalValid ?? result.valid,
          valid: result.valid && designDelta.valid,
          designDelta,
        }
      : result;
    return {
      content: [{ type: 'text', text: JSON.stringify(prepared, null, 2) }],
      // Align with validate_code / --hook: proposed source still invalid → isError.
      // autoPatch is additive recovery guidance in the body, never soft-success.
      isError: !prepared.valid,
    };
  }

  async function runPrepareChange(params) {
    try {
      const { ts, ingestCache } = await loadEngine();
      const result = prepareChangeFromRoot({
        root: args.root,
        config,
        configSource: configPath,
        changes: params?.arguments?.changes,
        changeMap: params?.arguments?.changeMap,
        changeMapSource: 'ark_prepare_change.changeMap',
        ts,
        tsconfig: args.tsconfig,
        manifest: projectManifest,
        ingestCache,
      });
      return validityToolResult(result);
    } catch (error) {
      return toolErrorResult(error);
    }
  }

  async function runStatusTool(_params, binding) {
    try {
      const { buildProjectStatusManifest } = await loadPackageModule(
        () => import('./lib/status-command.mjs')
      );
      const status = buildProjectStatusManifest({
        root: args.root,
        // Pass the server's own resolved contract through (a --config in a subdirectory
        // must not collapse to <root>/ark.config.json); keep upward discovery otherwise.
        config: args.configExplicit ? configPath : 'ark.config.json',
        expectedRoot: binding?.expectedRoot ?? _params?.arguments?.project?.expectedRoot,
        expectedProjectId:
          binding?.expectedProjectId ?? _params?.arguments?.project?.expectedProjectId,
        arkgateVersion: ark.version,
      });
      // Prefer MCP binding status when the tool framework already evaluated expectation.
      if (binding && typeof binding.status === 'string') {
        status.projectIdentity.binding = binding.status;
        status.projectIdentity.authoritative = binding.authoritative === true;
        if (binding.code) status.projectIdentity.code = binding.code;
        if (binding.message) status.projectIdentity.message = binding.message;
        if (binding.status === 'mismatch') {
          status.nextAction = {
            id: 'rebind-project-identity',
            summary:
              binding.message ||
              'Project expectation does not match this MCP process — re-run ark_identity with the correct root.',
          };
        }
      }
      const payload = {
        ok: binding?.status !== 'mismatch',
        status,
      };
      return {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
        isError: binding?.status === 'mismatch',
      };
    } catch (error) {
      return toolErrorResult(error);
    }
  }

  async function runRulesInventoryTool() {
    try {
      const { buildRulesInventoryPayload } = await loadPackageModule(
        () => import('./lib/rules-under-contract.mjs')
      );
      // Same helper and keys as `ark-check --rules-inventory --json` (incl. coverageEvidence).
      const { payload: inventoryPayload } = buildRulesInventoryPayload(
        args.root,
        config,
        collectGovernedFiles(args.root, config)
      );
      const payload = { ok: true, ...inventoryPayload };
      return {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      };
    } catch (error) {
      return toolErrorResult(error);
    }
  }

  function runSuggestIncludeTool() {
    try {
      const workspaces = detectWorkspaces(args.root);
      const tsPackages = detectTsPackageRoots(args.root);
      const suggestedInclude = resolveIncludeRoots(args.root);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                ok: true,
                workspaces,
                tsPackages,
                suggestedInclude:
                  suggestedInclude.length > 0
                    ? suggestedInclude
                    : tsPackages.length > 0
                      ? tsPackages
                      : ['src'],
                next: 'npx ark-check --adopt-contract --write',
              },
              null,
              2
            ),
          },
        ],
        isError: false,
      };
    } catch (error) {
      return toolErrorResult(error);
    }
  }

  const TOOL_HANDLERS = {
    ark_identity: runIdentityTool,
    ark_manifest: runManifestTool,
    validate_code: runValidate,
    ark_check: runCheckTool,
    ark_policy_delta: runPolicyDeltaTool,
    ark_coverage: runCoverageTool,
    ark_place: runPlace,
    ark_prepare_write: runPrepareWrite,
    ark_prepare_change: runPrepareChange,
    ark_recommend: runRecommendTool,
    ark_suggest_include: runSuggestIncludeTool,
    ark_rules_inventory: runRulesInventoryTool,
    ark_status: runStatusTool,
  };

  const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
  const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
  const fail = (id, code, message, binding = unverifiedBinding()) =>
    send({
      jsonrpc: '2.0',
      id,
      error: {
        code,
        message,
        data: contextFor(binding),
      },
    });

  async function handle(msg) {
    const { id, method, params } = msg;

    // Notifications carry no id and MUST never receive a response (JSON-RPC 2.0).
    // The only notification we care about is notifications/initialized (a no-op here).
    if (!('id' in msg)) return;

    switch (method) {
      case 'initialize':
        {
          const binding = bindingForExpectation(params?.project);
        reply(id, {
          protocolVersion: params?.protocolVersion ?? DEFAULT_PROTOCOL,
          capabilities: { tools: {}, resources: {} },
          serverInfo: SERVER_INFO,
          ...contextFor(binding),
        });
        }
        return;
      case 'ping':
        reply(id, {});
        return;
      case 'tools/list':
        reply(id, { tools: TOOLS, ...contextFor(unverifiedBinding()) });
        return;
      case 'tools/call': {
        const handler = TOOL_HANDLERS[params?.name];
        if (!handler) {
          fail(
            id,
            -32602,
            `Unknown tool: ${params?.name}`,
            bindingForExpectation(params?.arguments?.project)
          );
          return;
        }
        let binding = bindingForExpectation(params?.arguments?.project);
        binding = bindingForToolPaths(params?.name, params?.arguments, binding);
        if (binding.status === 'mismatch') {
          reply(id, bindingFailureResult(binding));
          return;
        }
        // Keep ark_identity available so the host can diagnose the stale process,
        // but fail every project tool closed until the MCP server restarts on the
        // version installed for this root.
        if (params?.name !== 'ark_identity' && processPackageHonesty().processStale) {
          reply(id, staleProcessFailureResult(binding));
          return;
        }
        if (params?.name !== 'ark_identity' && contractStale()) {
          reply(id, staleContractFailureResult(binding));
          return;
        }
        try {
          reply(id, withProjectContext(await handler(params, binding), binding));
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          reply(
            id,
            withProjectContext(
              {
                content: [{ type: 'text', text: message }],
                isError: true,
              },
              binding
            )
          );
        }
        return;
      }
      case 'resources/list':
        reply(id, { resources: RESOURCES, ...contextFor(unverifiedBinding()) });
        return;
      case 'resources/read':
        {
        // MCP resources/read has a standard `{ uri }` request shape. Some clients may
        // forward extension fields, but treating those as a binding would make project
        // safety host-dependent. Keep this compatibility resource non-authoritative and
        // require the project-aware ark_manifest tool for trusted contract evidence.
        const binding = unverifiedBinding();
        if (params?.uri !== 'ark://manifest') {
          fail(id, -32602, `Unknown resource: ${params?.uri}`, binding);
          return;
        }
        reply(id, {
          contents: [
            {
              uri: 'ark://manifest',
              mimeType: 'application/json',
              text: manifestText(binding),
            },
          ],
          ...contextFor(binding),
        });
        }
        return;
      default:
        fail(id, -32601, `Method not found: ${method}`);
    }
  }

  const rl = readline.createInterface({ input: process.stdin });
  rl.once('close', () => residentHookControl?.cleanup());
  const receive = async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      fail(null, -32700, 'Parse error');
      return;
    }
    try {
      await handle(msg);
    } catch (err) {
      fail(msg?.id ?? null, -32603, err instanceof Error ? err.message : String(err));
    }
  };
  // One request at a time, answered in arrival order.
  let received = Promise.resolve();
  rl.on('line', (line) => {
    received = received.then(() => receive(line));
  });
}
