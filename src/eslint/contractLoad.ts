/**
 * Ark contract I/O for the ESLint adapter: config discovery, root-config parse, ArkRules
 * Effective Contract resolution (same pure resolver as CLI/MCP), and the fail-closed guard.
 *
 * An invalid contract never crashes the ESLint process. Every Ark rule is wrapped by
 * `withContractGuard`: when the contract that applies to the linted file is invalid, the
 * first Ark rule to run reports one `configInvalid` error on the file (ESLint still exits
 * non-zero — fail closed), and other rules and files keep linting.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArkConfigJson, type ArkConfig } from '../domain/configContract';
import { resolveEffectiveContract } from '../domain/effectiveContract';
import { emptyEffectiveArkRules, type EffectiveArkRules } from '../domain/arkRulesContract';
import {
  isScanExcludedRelative,
  layerForRelativePath,
  resolveSliceRulePlan,
} from '../domain/layerMatch';
import {
  lintedFilename,
  sourceCodeFor,
  type ArkRule,
  type AstNode,
  type RuleContext,
  type RuleListener,
} from './ruleSupport';
import { createNearestFileLookup, fileStamp, LOOKUP_TTL_MS } from './fileLookup';
import {
  ADVISORY_FALLBACK_MESSAGE,
  ADVISORY_FALLBACK_MESSAGE_ID,
  createChannelListeners,
  runKey,
} from './reportChannels';

const nearestConfig = createNearestFileLookup('ark.config.json');

/** Nearest `ark.config.json` at or above the linted file (memoized per directory). */
export function findConfigPath(startFile: string): string | null {
  if (!startFile || startFile === '<input>' || startFile.startsWith('stdin')) return null;
  return nearestConfig(path.dirname(path.resolve(startFile)));
}

type LoadedArkContract = {
  config: ArkConfig | null;
  arkRules: EffectiveArkRules;
  /** Validator text when the root config or a referenced ArkRules file is invalid. */
  error: string | null;
  /** sha256 over the root config and referenced ArkRules sources (cache key material). */
  fingerprint: string | null;
};

type CachedContract = {
  source: string;
  /** Cheap change stamp of the root config; a match skips re-reading its text. */
  stamp: string | null;
  /** Referenced ArkRules files; null when the root config did not parse. */
  refs: ContractRefs | null;
  refStamps: string;
  result: LoadedArkContract;
};

const contractCache = new Map<string, CachedContract>();
const CONTRACT_CACHE_CAP = 64;

/** Keep the per-path cache small in a long-lived editor process. */
function rememberContract(configPath: string, entry: CachedContract): void {
  if (!contractCache.has(configPath) && contractCache.size >= CONTRACT_CACHE_CAP) {
    const oldest = contractCache.keys().next().value;
    if (oldest !== undefined) contractCache.delete(oldest);
  }
  contractCache.set(configPath, entry);
}

const SOURCE_FILE_NAME = /\.[cm]?[tj]sx?$/;
const TEST_FILE_NAME =
  /(^test(?:[-_.]).*|\.(spec|test)(?:-d)?\.)(tsx?|jsx?|mjsx?|cjsx?|mts|cts)$/i;
const SKIPPED_SOURCE_DIRS = new Set([
  'node_modules',
  'dist',
  'coverage',
  'bench',
  'benches',
  'benchmark',
  'benchmarks',
  'docs',
  'documentation',
  'example',
  'examples',
  'fixture',
  'fixtures',
  'testdata',
  'playground',
  'scaffold',
  'scaffolds',
  '__tests__',
  '__mocks__',
  'e2e',
  'test',
  'tests',
]);

/** Tests and declaration files: the CLI walk leaves them out of the architecture surface. */
function isTestOrDeclarationName(name: string): boolean {
  return name.endsWith('.d.ts') || TEST_FILE_NAME.test(name);
}

/** Central `arkRules` values, string or array, as project-relative paths. */
function arkRulesRefs(config: ArkConfig | null): string[] {
  const refs = config?.arkRules;
  if (!refs || typeof refs !== 'object') return [];
  const paths: string[] = [];
  for (const value of Object.values(refs)) {
    if (typeof value === 'string' && value.length > 0) paths.push(value);
    else if (Array.isArray(value)) {
      for (const entry of value) {
        if (typeof entry === 'string' && entry.length > 0) paths.push(entry);
      }
    }
  }
  return paths;
}

/**
 * Governed source index for `resolveSliceRulePlan`. Same include / exclude
 * membership as the CLI walk, so the editor reads only planned slice files.
 */
function governedRelativeFiles(root: string, config: ArkConfig): string[] {
  const include = config.include && config.include.length > 0 ? config.include : ['src'];
  const files: string[] = [];
  const walk = (dir: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIPPED_SOURCE_DIRS.has(entry.name)) continue;
        walk(full);
        continue;
      }
      if (!entry.isFile() || !SOURCE_FILE_NAME.test(entry.name)) continue;
      if (isTestOrDeclarationName(entry.name)) continue;
      const rel = path.relative(root, full).split(path.sep).join('/');
      if (!rel || rel.startsWith('..') || isScanExcludedRelative(rel, config)) continue;
      files.push(rel);
    }
  };
  for (const entry of include) {
    const includeRoot = String(entry).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
    walk(path.resolve(root, includeRoot === '.' ? '' : includeRoot));
  }
  return files;
}

/** Read a referenced ArkRules file only when it stays inside the project root. */
function readReferencedFile(root: string, rel: string): string | undefined {
  const normalized = rel.replace(/\\/g, '/').replace(/^\.\//, '');
  const absolute = path.resolve(root, normalized);
  const fromRoot = path.relative(root, absolute);
  if (fromRoot.startsWith('..') || path.isAbsolute(fromRoot)) return undefined;
  try {
    return fs.readFileSync(absolute, 'utf8');
  } catch {
    return undefined;
  }
}

/** True when a child wall names slice ArkRules files, so the governed tree decides the paths. */
function readsSliceRuleFiles(config: ArkConfig): boolean {
  return (config.rules ?? []).some((rule) => typeof rule.childSlices?.arkRulesFile === 'string');
}

/** ArkRules files a valid root config refers to. */
type ContractRefs = {
  config: ArkConfig;
  paths: string[];
  /** When the governed tree was walked; null when the paths do not depend on it. */
  walkedAt: number | null;
};

function contractRefs(
  root: string,
  config: ArkConfig
): { refs: ContractRefs; governedFiles: string[] } {
  const fromTree = readsSliceRuleFiles(config);
  const governedFiles = fromTree ? governedRelativeFiles(root, config) : [];
  const planned = resolveSliceRulePlan({
    files: governedFiles,
    rules: config.rules,
    layers: config.layers.map((layer) => layer.name),
  });
  const paths = [...arkRulesRefs(config), ...planned.map((entry) => entry.path)]
    .map((rel) => rel.replace(/\\/g, '/').replace(/^\.\//, ''))
    .filter(Boolean);
  return {
    refs: { config, paths: [...new Set(paths)], walkedAt: fromTree ? Date.now() : null },
    governedFiles,
  };
}

/** The same refs, re-walked when they came from the tree more than one lookup delay ago. */
function currentRefs(root: string, refs: ContractRefs | null): ContractRefs | null {
  if (!refs || refs.walkedAt === null || Date.now() - refs.walkedAt < LOOKUP_TTL_MS) return refs;
  return contractRefs(root, refs.config).refs;
}

function refStampsFor(root: string, refs: ContractRefs | null): string {
  return (refs?.paths ?? [])
    .map((rel) => `${rel}:${fileStamp(path.resolve(root, rel)) ?? 'missing'}`)
    .join('|');
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** No usable config: `error` is the reason, or null when there is no contract at all. */
function invalidContract(error: string | null, fingerprint: string | null): LoadedArkContract {
  return { config: null, arkRules: emptyEffectiveArkRules(), error, fingerprint };
}

function resolveContract(
  configPath: string,
  source: string,
  { config, paths }: ContractRefs,
  governedFiles: string[]
): LoadedArkContract {
  const root = path.dirname(configPath);
  const hash = createHash('sha256').update(source);
  const fileContents: Record<string, string> = {};
  for (const rel of paths) {
    const content = readReferencedFile(root, rel);
    if (content === undefined) continue;
    fileContents[rel] = content;
    hash.update(`\0${rel}\0${content}`);
  }
  const fingerprint = hash.digest('hex');
  try {
    const { arkRules } = resolveEffectiveContract(
      { config, fileContents, governedFiles },
      configPath
    );
    return { config, arkRules, error: null, fingerprint };
  } catch (error) {
    return invalidContract(errorText(error), fingerprint);
  }
}

/**
 * Load the root config plus its ArkRules Effective Contract. Never throws: a broken
 * contract comes back as `error` (cached by source text and referenced-file stamps).
 */
export function loadArkContract(configPath: string): LoadedArkContract {
  const root = path.dirname(configPath);
  const stamp = fileStamp(configPath);
  const cached = contractCache.get(configPath);
  if (cached) cached.refs = currentRefs(root, cached.refs);
  const refsUnchanged = (entry: CachedContract) =>
    refStampsFor(root, entry.refs) === entry.refStamps;
  if (cached && stamp !== null && cached.stamp === stamp && refsUnchanged(cached)) {
    return cached.result;
  }
  let source: string;
  try {
    source = fs.readFileSync(configPath, 'utf8');
  } catch (error) {
    // Deleted meanwhile: no contract. Present but unreadable: fail closed like ark-check.
    const absent = (error as NodeJS.ErrnoException).code === 'ENOENT';
    return invalidContract(absent ? null : errorText(error), null);
  }
  if (cached?.source === source && refsUnchanged(cached)) {
    cached.stamp = stamp;
    return cached.result;
  }
  let refs: ContractRefs | null = null;
  let refStamps = '';
  let result: LoadedArkContract;
  try {
    const resolved = contractRefs(root, parseArkConfigJson(source, configPath).config);
    refs = resolved.refs;
    // Stamped before the files are read: an edit in between is seen on the next load.
    refStamps = refStampsFor(root, refs);
    result = resolveContract(configPath, source, refs, resolved.governedFiles);
  } catch (error) {
    result = invalidContract(errorText(error), createHash('sha256').update(source).digest('hex'));
  }
  rememberContract(configPath, { source, stamp, refs, refStamps, result });
  return result;
}

/**
 * Parse the root config (public helper; throws ArkConfigValidationError on invalid config).
 * Rules use `loadArkContract`, which never throws.
 */
export function loadArkConfig(configPath: string): ArkConfig | null {
  if (!fs.existsSync(configPath)) return null;
  const loaded = loadArkContract(configPath);
  if (loaded.config) return loaded.config;
  // Surface the validator's own error type and text for callers of this helper.
  return parseArkConfigJson(fs.readFileSync(configPath, 'utf8'), configPath).config;
}

/**
 * Same scope as the CLI scan: inside `include`, outside `exclude` and generated globs. Its
 * walk also skips tests, declaration files, and test / example / build folders below an
 * include root, so they get no verdict here either.
 */
function sourceIsInAnalysisScope(config: ArkConfig, relativePath: string): boolean {
  if (isTestOrDeclarationName(path.posix.basename(relativePath))) return false;
  const included = (config.include ?? []).some((entry) => {
    const root = String(entry).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
    if (relativePath === root) return true;
    if (root !== '.' && !relativePath.startsWith(`${root}/`)) return false;
    const below = root === '.' ? relativePath : relativePath.slice(root.length + 1);
    return !below.split('/').slice(0, -1).some((dir) => SKIPPED_SOURCE_DIRS.has(dir));
  });
  return included && !isScanExcludedRelative(relativePath, config);
}

/** One linted file and the contract that governs it, shared by every Ark rule. */
export type LintTarget = {
  /** False without a usable `ark.config.json`: no architecture policy applies. */
  hasContract: boolean;
  /** Validator text when the contract that applies to the file is invalid. */
  error: string | null;
  /** Null without a contract, and for a file outside the analysis scope. */
  file: GovernedFile | null;
};

type GovernedFile = {
  configPath: string;
  root: string;
  config: ArkConfig;
  arkRules: EffectiveArkRules;
  absFile: string;
  /** Path from the contract root, with `/` separators. */
  relFile: string;
  layer: ArkConfig['layers'][number] | undefined;
};

function resolveLintTarget(filename: string): LintTarget {
  const configPath = findConfigPath(filename);
  if (!configPath) return { hasContract: false, error: null, file: null };
  const { config, arkRules, error } = loadArkContract(configPath);
  if (!config) return { hasContract: false, error, file: null };
  const root = path.dirname(configPath);
  const absFile = path.resolve(filename);
  const relFile = path.relative(root, absFile).split(path.sep).join('/');
  if (!sourceIsInAnalysisScope(config, relFile)) return { hasContract: true, error, file: null };
  const layerName = layerForRelativePath(relFile, config.layers);
  const layer = config.layers.find((candidate) => candidate.name === layerName);
  return {
    hasContract: true,
    error,
    file: { configPath, root, config, arkRules, absFile, relFile, layer },
  };
}

const targetByRun = new WeakMap<object, LintTarget>();

/**
 * The linted file's contract, scope and layer. Looked up once per lint run of a file, so a
 * dozen rules cost one lookup and all of them judge the file by the same contract.
 */
export function lintTarget(context: RuleContext): LintTarget {
  const run = runKey(context);
  const known = run && targetByRun.get(run);
  if (known) return known;
  const target = resolveLintTarget(lintedFilename(context));
  if (run) targetByRun.set(run, target);
  return target;
}

// ── Fail-closed guard ──────────────────────────────────────────────────────

const CONFIG_INVALID_MESSAGE_ID = 'configInvalid';
const CONFIG_INVALID_MESSAGE =
  'Ark contract is invalid, so no architecture verdict is possible (fix it; ark-check fails closed the same way): {{detail}}';

const reportedSources = new WeakSet<object>();

/** Wrap an Ark rule so an invalid contract becomes one file-level error, never a crash. */
export function withContractGuard(rule: ArkRule): ArkRule {
  return {
    meta: {
      ...rule.meta,
      messages: {
        ...rule.meta.messages,
        [CONFIG_INVALID_MESSAGE_ID]: CONFIG_INVALID_MESSAGE,
        [ADVISORY_FALLBACK_MESSAGE_ID]: ADVISORY_FALLBACK_MESSAGE,
      },
    },
    create(context: RuleContext): RuleListener {
      const { error } = lintTarget(context);
      if (!error) return createChannelListeners(rule, context, 'blocking');
      return {
        Program(node: AstNode) {
          const sourceCode = sourceCodeFor(context);
          if (sourceCode && typeof sourceCode === 'object') {
            if (reportedSources.has(sourceCode)) return;
            reportedSources.add(sourceCode);
          }
          context.report({
            ...(node?.loc?.start ? { node } : { loc: { line: 1, column: 0 } }),
            messageId: CONFIG_INVALID_MESSAGE_ID,
            data: { detail: error.replace(/\s*\n\s*/g, ' ') },
          });
        },
      };
    },
  };
}

// ── Cache fingerprint (eslint --cache) ─────────────────────────────────────

/**
 * Fingerprint of the Ark contract that applies under `startDir` (default: cwd). ESLint
 * hashes `settings`, so a recommended config carrying this value invalidates `--cache`
 * results when ark.config.json or a referenced ArkRules file changes.
 */
export function contractFingerprint(startDir: string = process.cwd()): string | null {
  const configPath = nearestConfig(path.resolve(startDir));
  if (!configPath) return null;
  return loadArkContract(configPath).fingerprint;
}
