/**
 * Architecture check pipeline: content scan → import graph → layer edges → cycles.
 * Extracted from ark-check entry (R3). Entry remains orchestration + presentation.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { summarizeParseHealth } from './parse-health.mjs';
import {
  analyzeTrustedResolvedProject,
  configVersionFloors,
  loadContract,
} from './analysis-engine.mjs';
import { pathUnderSharedRoot, sharedImportsSliceMode } from '../ark-layer-match.mjs';
import { collectArkgatePins, runningArkgateVersion } from './arkgate-pins.mjs';
import { effectiveAnalysisConfig } from './analysis-policy.mjs';
import { resolveCandidateFacts } from './resolved-candidate-facts.mjs';
import {
  arkRulesDriftWarnings,
  arkRulesLoadFailed,
  loadEffectiveArkRulesFromDisk,
} from './effective-contract-load.mjs';
import {
  coverageOptionsFromConfig,
  invariantIdsFromCatalog,
  loadInvariantCoverageInputs,
} from './invariant-coverage-io.mjs';
import { catalogHasEnforcedInvariant } from './invariant-coverage.mjs';
import {
  declaredCoverageRootsPresent,
  declaredInvariantTestsPathPresent,
  scanDemandsInvariantTestsPath,
} from './invariant-tests-path.mjs';
import { loadArkRuleFileHints, needsArkRuleFileHints } from './arkrule-file-hints.mjs';
import { scanCachePath } from './scan-cache.mjs';
import { SCAN_RESULT_FILENAME, openScanResultCache } from './scan-result-cache.mjs';
import { SOURCE_EVIDENCE_FILENAME, openSourceEvidence } from './source-evidence.mjs';
import { collectGovernedFiles } from './scan-files.mjs';
import { detectDeclaredWorkspaces } from '../ark-shared.mjs';
import { projectImporterIndex } from './import-graph-projection.mjs';
import { typescriptHostCandidates } from './typescript-host.mjs';

const HINT_CACHE_CAP = 16;
/** Process-local hint map keyed by scoped path + content hash. Not a second engine. */
const hintCache = new Map();

function normalizeScanRelPath(root, filePath) {
  if (typeof filePath !== 'string' || filePath.length === 0) return null;
  const resolvedRoot = path.resolve(root);
  const absolute = path.isAbsolute(filePath)
    ? path.resolve(filePath)
    : path.resolve(resolvedRoot, filePath);
  const relative = path.relative(resolvedRoot, absolute).replace(/\\/g, '/');
  if (
    !relative ||
    relative === '..' ||
    relative.startsWith('../') ||
    path.isAbsolute(relative)
  ) {
    return null;
  }
  return relative;
}

/**
 * Empty / missing `files` stays unbounded (full governed set).
 * A complete governed list is also unbounded — doctor and check always pass
 * that list, and treating it as `--changed` paid import-closure + a second
 * `resolveModuleName` pass on every full-tree run (#212).
 */
function fileLocalScope(root, files, config, { changed = false } = {}) {
  if (!Array.isArray(files) || files.length === 0) return null;
  const scoped = new Set();
  for (const file of files) {
    const rel = normalizeScanRelPath(root, file);
    if (rel) scoped.add(rel);
  }
  if (scoped.size === 0) return null;
  // `--changed` is already a bounded envelope — do not re-walk the include tree (#205).
  if (!changed && config && coversGovernedSet(root, scoped, config)) return null;
  return scoped;
}

/**
 * `--changed` resolves the touched files plus their forward import closure.
 * The deny-cross-parent pass attributes a finding to the slice file that
 * imports a shared root, so an edit to a shared file alone can complete a new
 * cross-universe path whose importer is outside that closure. When a touched
 * file sits under such a rule's sharedRoots, the graph runs full-tree.
 */
function changedSharedRootNeedsFullGraph(scoped, rules) {
  if (!scoped) return false;
  const walls = (rules ?? []).filter(
    (rule) =>
      rule?.allowed === false &&
      rule.peerIsolation === true &&
      sharedImportsSliceMode(rule.sharedImportsSlice) === 'deny-cross-parent'
  );
  if (walls.length === 0) return false;
  for (const file of scoped) {
    if (walls.some((rule) => pathUnderSharedRoot(file, rule.sharedRoots))) return true;
  }
  return false;
}

function coversGovernedSet(root, scoped, config) {
  const governed = collectGovernedFiles(root, config);
  if (governed.length === 0) return false;
  if (scoped.size < governed.length) return false;
  for (const absolute of governed) {
    const rel = normalizeScanRelPath(root, absolute);
    if (rel && !scoped.has(rel)) return false;
  }
  return true;
}

function filterHintPreload(fileContents, scoped) {
  if (!scoped || !fileContents) return fileContents;
  const out = {};
  for (const [rel, content] of Object.entries(fileContents)) {
    const key = String(rel || '')
      .replace(/\\/g, '/')
      .replace(/^\.\//, '');
    if (scoped.has(key)) out[rel] = content;
  }
  return out;
}

function hintCacheKey(root, scopedFiles, arkRules) {
  const filesPart = (scopedFiles ?? [])
    .map((file) => `${file.path}\0${file.contentHash ?? ''}`)
    .sort()
    .join('\n');
  const rulesPart = (arkRules?.structure ?? [])
    .map(
      (rule) =>
        `${rule.sensor ?? ''}\0${rule.mode ?? ''}\0${(rule.appliesTo ?? []).join(',')}`
    )
    .join('\n');
  // A full-tree key lists every governed file; retaining up to HINT_CACHE_CAP of
  // those raw strings in a long-lived MCP process held megabytes per entry.
  return createHash('sha256')
    .update(`${path.resolve(root)}\0${filesPart}\0${rulesPart}`)
    .digest('hex');
}

function rememberHintCache(key, value) {
  if (hintCache.has(key)) hintCache.delete(key);
  hintCache.set(key, value);
  while (hintCache.size > HINT_CACHE_CAP) {
    const oldest = hintCache.keys().next().value;
    hintCache.delete(oldest);
  }
}

function loadHintsForScope(root, facts, arkRules, preloadedContents, scoped, hintFor) {
  const hintFacts = scoped
    ? { files: (facts.files ?? []).filter((file) => scoped.has(file.path)) }
    : facts;
  const key = hintCacheKey(root, hintFacts.files, arkRules);
  if (hintCache.has(key)) return hintCache.get(key);
  const hints = loadArkRuleFileHints(root, hintFacts, arkRules, preloadedContents, { hintFor });
  rememberHintCache(key, hints);
  return hints;
}

/** Paths the scan reads outside the resolver, pin and coverage loaders. */
function observeContractInputs(root, config, governedFiles, observeInput) {
  if (!observeInput) return;
  observeInput(root, 'realpath');
  for (const hostFile of typescriptHostCandidates(root)) {
    if (hostFile) observeInput(hostFile, 'typescript-host');
  }
  for (const name of [
    'package.json',
    'pnpm-workspace.yaml',
    'rush.json',
    'lerna.json',
    '.ark/adoption-stance.json',
  ]) {
    observeInput(path.join(root, name), 'workspace');
  }
  for (const ref of Object.values(config.arkRules ?? {}).flat()) {
    if (typeof ref === 'string') observeInput(path.resolve(root, ref), 'arkrules');
  }
  observeInput(path.join(root, 'arkrules'), 'directory');
  // Slice rule files may sit beside a governed file or in any of its parents.
  const directories = new Set();
  for (const file of governedFiles) {
    let directory = path.posix.dirname(file.path);
    while (directory !== '.' && !directories.has(directory)) {
      directories.add(directory);
      observeInput(path.join(root, directory), 'directory');
      directory = path.posix.dirname(directory);
    }
  }
}

/** Resolve canonical facts and optionally retain filesystem probes for resident invalidation. */
export function resolveArchitectureSnapshot({
  root,
  config,
  manifest,
  rules,
  files,
  ts,
  args,
  captureInputs = true,
  governedFiles,
  onInput,
}) {
  const observedInputs = captureInputs ? new Map() : undefined;
  const observeInput = observedInputs
    ? (inputPath, kind) => {
        const absolute = path.resolve(inputPath);
        const kinds = observedInputs.get(absolute) ?? new Set();
        kinds.add(kind);
        observedInputs.set(absolute, kinds);
      }
    : onInput;
  const configPath = args?.config
    ? path.resolve(root, args.config)
    : path.join(root, 'ark.config.json');
  observeInput?.(configPath, 'ark-config');
  if (args?.manifest) observeInput?.(path.resolve(root, args.manifest), 'manifest');
  const effectiveConfig = effectiveAnalysisConfig(
    { ...config, rules: rules ?? config.rules },
    manifest
  );
  const scoped = fileLocalScope(root, files, effectiveConfig, {
    changed: args?.changed === true,
  });
  // File-local sensors stay on `scoped`; only the graph widens (see helper).
  const graphScope = changedSharedRootNeedsFullGraph(scoped, effectiveConfig.rules) ? null : scoped;
  const facts = resolveCandidateFacts({
    root,
    config: effectiveConfig,
    ts,
    ...(args?.tsconfig ? { tsconfig: args.tsconfig } : {}),
    ...(args?.noCache ? { noCache: true } : {}),
    ...(typeof args?.cacheDir === 'string' && args.cacheDir.trim()
      ? { cacheDir: args.cacheDir.trim() }
      : {}),
    observeInput,
    ...(graphScope
      ? { scopeFiles: [...graphScope] }
      : args?.changed && !scoped
        ? { scopeFiles: [] }
        : {}),
  });
  observeContractInputs(root, effectiveConfig, facts.files, observeInput);
  const arkRulesLoad = loadEffectiveArkRulesFromDisk(root, effectiveConfig, {
    observeInput,
    // The caller's `collectGovernedFiles` list, so the loader does not walk the tree again.
    ...(governedFiles?.length > 0
      ? { files: governedFiles.map((file) => normalizeScanRelPath(root, file)).filter(Boolean) }
      : {}),
  });
  if (arkRulesLoad.errors.length > 0) {
    throw arkRulesLoadFailed(configPath, arkRulesLoad.errors);
  }
  const loadedContract = loadContract(effectiveConfig, configPath, {
    arkRules: arkRulesLoad.arkRules,
  });
  const analysisContract = scoped
    ? {
        ...loadedContract,
        classShapes: (facts.classShapes ?? []).filter((shape) => scoped.has(shape.file)),
      }
    : loadedContract;
  const hasInvariants = (arkRulesLoad.arkRules?.invariants?.length ?? 0) > 0;
  const invariantIds = invariantIdsFromCatalog(arkRulesLoad.arkRules);
  const evidence = hasInvariants
    ? openSourceEvidence({
        root,
        arkRules: arkRulesLoad.arkRules,
        invariantIds,
        withHints: needsArkRuleFileHints(arkRulesLoad.arkRules),
        cachePath: graphScope || args?.changed ? null : scanCachePath(SOURCE_EVIDENCE_FILENAME, root, args),
      })
    : undefined;
  const coverageInputs = hasInvariants
    ? loadInvariantCoverageInputs(root, facts, {
        invariantIds,
        ...coverageOptionsFromConfig(effectiveConfig),
        evidence,
        observeInput,
      })
    : undefined;
  evidence?.save();
  // File-local sensors honor the touched set. Facts (and graph) use that set plus
  // its import closure — not the whole include tree. Unbounded `files` stays full-tree.
  const fileHints = loadHintsForScope(
    root,
    facts,
    arkRulesLoad.arkRules,
    filterHintPreload(coverageInputs?.fileContents, scoped),
    scoped,
    evidence?.hint
  );
  const adopted = scanDemandsInvariantTestsPath(root, args);
  const pathPresent = adopted
    ? declaredInvariantTestsPathPresent(root, effectiveConfig.coverage, observeInput)
    : true;
  // Silent when nothing is enforced — do not probe coverageRoots on that path.
  const rootsPresent = catalogHasEnforcedInvariant(arkRulesLoad.arkRules?.invariants)
    ? declaredCoverageRootsPresent(root, effectiveConfig.coverage, observeInput)
    : true;
  // Version floor evidence (#338): zero extra I/O unless a floored key is in use.
  const pinEvidence = configVersionFloors(effectiveConfig.rules)
    ? {
        arkgatePins: collectArkgatePins(root, { observeInput }),
        runningArkgateVersion: runningArkgateVersion(),
      }
    : {};
  const analyzed = analyzeTrustedResolvedProject({
    contract: analysisContract,
    facts,
    declaredWorkspaces: detectDeclaredWorkspaces(root),
    ...pinEvidence,
    ...(adopted ? { adopted: true } : {}),
    ...(adopted && pathPresent === false ? { invariantTestsPathPresent: false } : {}),
    ...(rootsPresent === false ? { coverageRootsPresent: false } : {}),
    ...(coverageInputs ? { coverageInputs } : {}),
    ...(fileHints ? { fileHints } : {}),
  });
  const parseHealth = summarizeParseHealth(
    facts.files.map((file) => ({
      relFile: file.path,
      entry: { parseDiagnosticCount: file.parseDiagnosticCount },
    }))
  );
  const result = {
    violations: analyzed.ir.violations,
    // ADR 0012 D2: an unreferenced arkrules/*.json is advisory drift, never a failure.
    warnings: [...analyzed.ir.warnings, ...arkRulesDriftWarnings(arkRulesLoad.warnings)],
    safety: analyzed.safety,
    parseHealth,
    completeness: analyzed.completeness,
    completenessReasons: analyzed.completenessReasons,
    valid: analyzed.valid,
    strictValid: analyzed.strictValid,
    mode: analyzed.mode,
    policyHash: analyzed.policyHash,
    resolverIdentity: analyzed.resolverIdentity,
    factsHash: analyzed.factsHash,
    candidateTreeHash: analyzed.candidateTreeHash,
  };
  const inputs = observedInputs
    ? [...observedInputs]
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([inputPath, kinds]) => ({ path: inputPath, kinds: [...kinds].sort() }))
    : [];
  return { facts, result, inputs };
}

/**
 * Stored result of an unbounded scan (`scan-result-cache.mjs`), or null when this
 * run must not reuse one: a `--changed` scope, a graph projection, or caching off.
 * `startedAtMs` is when the caller first looked at the tree (default: now).
 */
export function openArchitectureScanCache({
  root,
  config,
  manifest,
  rules,
  files,
  args,
  graphProjection,
  startedAtMs,
}) {
  if (graphProjection === true || args?.changed || (files ?? []).length > 0) return null;
  const cachePath = scanCachePath(SCAN_RESULT_FILENAME, root, args);
  if (!cachePath) return null;
  return openScanResultCache({
    cachePath,
    startedAtMs,
    keyParts: {
      root: path.resolve(root),
      config,
      rules,
      manifest: manifest?.architecture,
      configPath: args?.config,
      manifestPath: args?.manifest,
      tsconfig: args?.tsconfig,
      requireGates: args?.requireGates === true,
      typescript: typescriptHostCandidates(root),
    },
  });
}

/**
 * Full architecture scan for governed files.
 *
 * `graphProjection: true` (doctor / report) also returns `importGraph`, a compact
 * importer index projected from the resolved facts before they are released
 * (ADR 0037 D1). The verdict fields are the same object either way.
 *
 * `scanCache` (from `openArchitectureScanCache`) records every input of this scan
 * and stores its result; the caller decides whether a stored one replaces it.
 * `onInput` also receives each path the scan asks the file system about.
 * @returns {{ violations: object[], warnings: object[], importGraph?: object }}
 */
export function runArchitectureScan({ scanCache, onInput, ...options }) {
  const snapshot = resolveArchitectureSnapshot({
    ...options,
    captureInputs: false,
    onInput:
      scanCache && onInput
        ? (inputPath, kind) => {
            scanCache.observeInput(inputPath, kind);
            onInput(inputPath);
          }
        : (onInput ?? scanCache?.observeInput),
  });
  scanCache?.save(snapshot.result);
  if (options.graphProjection !== true) return snapshot.result;
  return { ...snapshot.result, importGraph: projectImporterIndex(snapshot.facts) };
}
