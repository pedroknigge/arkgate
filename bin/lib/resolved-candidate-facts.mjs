/**
 * The single shipped TypeScript/filesystem resolver for ADR 0011 facts.
 *
 * This Tooling adapter owns discovery, nearest-tsconfig lookup, package/symlink
 * resolution, and complete in-memory source overlays. It never classifies a
 * layer or decides a rule; the generated Kernel bundle owns that verdict.
 */
import fs from 'node:fs';
import path from 'node:path';

import { globToRegExp, isScanExcludedRelative } from '../ark-shared.mjs';
import {
  AMBIENT_CAPABILITY_ENTRIES,
  collectCapabilityUses,
  collectForbiddenCapabilityUses,
  createTrustedResolvedCandidateFacts,
  deterministicHash,
  extractSemanticDependencies,
  looksLikeArkIntent,
  resolvedFactsEvidenceRequirementsHash,
  stableSerialize,
} from './analysis-engine.mjs';
import {
  isArkPublishCandidate,
  isPublishCall,
  lineOf,
  namedModuleBindings,
  objectHasProperty,
  publishHasSource,
  publishSourceLiteral,
  sourceFileExportsOnlyTypes,
  sourceFileHasTopLevelSideEffects,
  stringLiteralText,
  typeOnlyExportNames,
} from './ast-scan.mjs';
import { provePortProofInject } from './port-proof.mjs';
import { extractClassShapesFromSource } from './arkrules-sensors.mjs';
import {
  arkRunEffectiveIntentPrefixes,
  createArkRunKernelRootSpecifierMatcher,
  extractArkRunDeclarationsFromSource,
  reexportsArkRunKernelRoot,
  extractArkRunKernelCallsFromSource,
  extractArkRunManagedNewsFromSource,
} from './ark-run-facts.mjs';
import {
  extractArkOrderBudgetLeaksFromSource,
  extractArkOrderGenericUpdatesFromSource,
  extractArkOrderIngestWritesXiFromSource,
  extractArkOrderPlaneCallsFromSource,
  extractArkOrderReleaseKeyCountsFromSource,
  extractArkOrderXiFieldWritesFromSource,
  extractArkOrderXiTtlKeysFromSource,
} from './ark-order-facts.mjs';
import {
  collectGovernedFiles,
  isGovernableSourceFile,
  normalize,
} from './scan-files.mjs';
import { runningArkgateVersion } from './arkgate-pins.mjs';
import {
  loadFactsDiskCache,
  resolveFactsCachePath,
  saveFactsDiskCache,
} from './facts-disk-cache.mjs';

const RESOLVED_FACTS_RESOLVER_IDENTITY = 'arkgate-typescript-resolver@1';

const IN_MEMORY_STORES = new Set([
  'InMemoryAuditStore',
  'InMemoryOutboxStore',
  'InMemoryReadModelStore',
  'InMemoryWorkflowStore',
]);

const IN_MEMORY_DEFAULT_FACTORIES = new Map([
  ['createArkKernel', ['outbox', 'auditTrail', 'projections']],
  ['createAuditTrail', ['store']],
  ['createProjectionRegistry', ['store']],
  ['createWorkflowEngine', ['store']],
]);

function canonicalProjectPath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\0')) {
    throw new Error('Every candidate path must be a non-empty project-relative path.');
  }
  const portable = value.replace(/\\/g, '/');
  if (portable.startsWith('/') || /^[A-Za-z]:\//.test(portable)) {
    throw new Error(`Candidate path must be project-relative: ${value}`);
  }
  const normalized = path.posix.normalize(portable);
  if (
    normalized === '.' ||
    normalized === '..' ||
    normalized.startsWith('../') ||
    normalized !== portable
  ) {
    throw new Error(`Candidate path must be canonical: ${value}`);
  }
  return normalized;
}

/**
 * `path.resolve` that reuses an equal string instead of allocating a copy, so
 * one file's absolute/real path is one string across the resolver's maps.
 * `sameAs` lets a real path that equals the lexical path share that instance.
 */
function resolvedPath(value, sameAs) {
  const resolved = path.resolve(value);
  if (sameAs !== undefined && resolved === sameAs) return sameAs;
  return resolved === value ? value : resolved;
}

function isInsideRoot(root, target) {
  const relative = path.relative(root, target);
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
}

function isIncluded(relativePath, include) {
  return (include ?? []).some((entry) => {
    const includeRoot = String(entry)
      .replace(/\\/g, '/')
      .replace(/^\.\//, '')
      .replace(/\/$/, '');
    return (
      includeRoot === '.' ||
      relativePath === includeRoot ||
      relativePath.startsWith(`${includeRoot}/`)
    );
  });
}

function observeResolvedInput(observeInput, inputPath, kind) {
  if (typeof inputPath === 'string') observeInput?.(path.resolve(inputPath), kind);
}

function readPackageName(root, observeInput) {
  const packagePath = path.join(root, 'package.json');
  observeResolvedInput(observeInput, packagePath, 'package');
  try {
    const parsed = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
    return typeof parsed?.name === 'string' && parsed.name.length > 0 ? parsed.name : undefined;
  } catch {
    return undefined;
  }
}

function rememberCanonicalAlias(aliases, real, relative, absolute) {
  const current = aliases.get(real);
  if (!current || relative < current.relative) {
    aliases.set(real, { relative, absolute: resolvedPath(absolute) });
  }
}

function rememberDirectoryAlias(aliases, real, relative, absolute) {
  const current = aliases.get(real) ?? new Map();
  if (!current.has(relative)) current.set(relative, { relative, absolute: resolvedPath(absolute) });
  aliases.set(real, current);
}

function potentialRealpath(root, absolute, observeInput) {
  const suffix = [];
  let existing = path.resolve(absolute);
  while (true) {
    observeResolvedInput(observeInput, existing, 'exists');
    if (fs.existsSync(existing)) break;
    const parent = path.dirname(existing);
    if (parent === existing) return undefined;
    suffix.unshift(path.basename(existing));
    existing = parent;
  }
  observeResolvedInput(observeInput, existing, 'realpath');
  const real = path.join(fs.realpathSync(existing), ...suffix);
  if (!isInsideRoot(root, real)) {
    throw new Error(`Refusing candidate overlay through a symlink outside project root.`);
  }
  return path.resolve(real);
}

/** Lexical + potential-realpath identities for resolver inputs inside one project root. */
export function resolvedInputIdentities(root, inputs) {
  const lexicalRoot = path.resolve(root);
  const realRoot = fs.realpathSync(lexicalRoot);
  const identities = new Set();
  for (const input of inputs) {
    if (typeof input !== 'string' || input.length === 0) continue;
    const absolute = path.isAbsolute(input) ? path.resolve(input) : path.resolve(lexicalRoot, input);
    if (!isInsideRoot(lexicalRoot, absolute)) {
      throw new Error(`Resolved-analysis input is outside project root: ${input}`);
    }
    identities.add(`path:${normalize(path.relative(lexicalRoot, absolute))}`);
    const real = potentialRealpath(realRoot, absolute);
    if (real) identities.add(`real:${normalize(path.relative(realRoot, real))}`);
  }
  return identities;
}

function canonicalOverlayPath(
  root,
  requested,
  fileAliases,
  directoryAliases,
  config,
  observeInput
) {
  const absolute = path.join(root, ...requested.split('/'));
  const real = potentialRealpath(root, absolute, observeInput);
  if (!real) return requested;
  const fileAlias = fileAliases.get(real);
  if (fileAlias) return fileAlias.relative;

  const candidates = new Set();
  const rememberCandidate = (relative) => {
    if (isIncluded(relative, config.include) && !isScanExcludedRelative(relative, config)) {
      candidates.add(relative);
    }
  };
  rememberCandidate(requested);
  rememberCandidate(canonicalProjectPath(normalize(path.relative(root, real))));
  const suffix = [path.basename(real)];
  let directory = path.dirname(real);
  while (isInsideRoot(root, directory)) {
    for (const alias of directoryAliases.get(directory)?.values() ?? []) {
      rememberCandidate(canonicalProjectPath([alias.relative, ...suffix].filter(Boolean).join('/')));
    }
    if (directory === root) break;
    suffix.unshift(path.basename(directory));
    directory = path.dirname(directory);
  }
  return [...candidates].sort()[0] ?? requested;
}

function discoverScopedFiles(root, config, scopeRelatives, observeInput) {
  const discovered = [];
  const seen = new Set();
  for (const raw of scopeRelatives ?? []) {
    let relative;
    try {
      relative = canonicalProjectPath(
        String(raw || '')
          .replace(/\\/g, '/')
          .replace(/^\.\//, '')
      );
    } catch {
      continue;
    }
    if (seen.has(relative) || !isGovernableSourceFile(path.basename(relative))) continue;
    if (!isIncluded(relative, config.include) || isScanExcludedRelative(relative, config)) {
      continue;
    }
    const absolute = path.join(root, ...relative.split('/'));
    if (!fs.existsSync(absolute)) continue;
    seen.add(relative);
    observeResolvedInput(observeInput, absolute, 'realpath');
    discovered.push({
      absolute,
      real: fs.realpathSync(absolute),
      relative,
    });
  }
  return discovered.sort((left, right) =>
    left.relative < right.relative ? -1 : left.relative > right.relative ? 1 : 0
  );
}

function collectCandidateFiles(
  root,
  config,
  changes,
  observeInput,
  scopeRelatives,
  { readContents = true } = {}
) {
  const files = new Map();
  const directoryAliases = new Map();
  const expandedAliasDirectories = new Set();
  // The walk already resolved each file's real path; reuse it instead of a
  // second realpath per file.
  const walkedRealpaths = new Map();
  const discovered = Array.isArray(scopeRelatives)
    ? discoverScopedFiles(root, config, scopeRelatives, observeInput)
    : (config.include ?? [])
        .flatMap((entry) =>
          collectGovernedFiles(root, { ...config, include: [entry] }, {
            observeInput,
            onDirectory(absolute, real) {
              let relative = normalize(path.relative(root, absolute));
              if (relative === '.') relative = '';
              rememberDirectoryAlias(directoryAliases, real, relative, absolute);
            },
            onFile(absolute, real) {
              walkedRealpaths.set(absolute, real);
            },
          })
        )
        .map((absolute) => {
          observeResolvedInput(observeInput, absolute, 'realpath');
          return {
            absolute,
            real: walkedRealpaths.get(absolute) ?? fs.realpathSync(absolute),
            relative: canonicalProjectPath(normalize(path.relative(root, absolute))),
          };
        })
        .sort((left, right) =>
          left.relative < right.relative ? -1 : left.relative > right.relative ? 1 : 0
        );
  const canonicalByRealpath = new Map();
  for (const candidate of discovered) {
    if (!canonicalByRealpath.has(candidate.real)) canonicalByRealpath.set(candidate.real, candidate);
  }
  const fileAliases = new Map();
  for (const candidate of discovered) {
    const canonical = canonicalByRealpath.get(candidate.real);
    rememberCanonicalAlias(
      fileAliases,
      candidate.real,
      canonical.relative,
      canonical.absolute
    );
    let absoluteDirectory = path.dirname(candidate.absolute);
    let relativeDirectory = path.posix.dirname(candidate.relative);
    if (relativeDirectory === '.') relativeDirectory = '';
    while (isInsideRoot(root, absoluteDirectory)) {
      if (expandedAliasDirectories.has(absoluteDirectory)) break;
      expandedAliasDirectories.add(absoluteDirectory);
      observeResolvedInput(observeInput, absoluteDirectory, 'realpath');
      const realDirectory = fs.realpathSync(absoluteDirectory);
      rememberDirectoryAlias(
        directoryAliases,
        realDirectory,
        relativeDirectory,
        absoluteDirectory
      );
      if (absoluteDirectory === root) break;
      absoluteDirectory = path.dirname(absoluteDirectory);
      relativeDirectory = path.posix.dirname(relativeDirectory);
      if (relativeDirectory === '.') relativeDirectory = '';
    }
  }
  for (const { absolute, real, relative } of canonicalByRealpath.values()) {
    // Path-only callers (overlay canonicalization, tsconfig closure) never read
    // source text: do not load every file's contents for them.
    if (readContents) observeResolvedInput(observeInput, absolute, 'source');
    files.set(relative, {
      path: relative,
      absolute: resolvedPath(absolute),
      real: resolvedPath(real, absolute),
      ...(readContents ? { content: fs.readFileSync(absolute, 'utf8') } : {}),
    });
  }

  const changed = new Set();
  const canonicalChanges = [];
  for (const change of changes ?? []) {
    const requested = canonicalProjectPath(change?.path);
    const relative = canonicalOverlayPath(
      root,
      requested,
      fileAliases,
      directoryAliases,
      config,
      observeInput
    );
    if (changed.has(relative)) {
      throw new Error(`Atomic candidate overlay contains duplicate path ${relative}.`);
    }
    changed.add(relative);
    if (change?.delete === true && change.content === undefined) {
      files.delete(relative);
      canonicalChanges.push({ path: relative, requestedPath: requested, delete: true });
      continue;
    }
    if (typeof change?.content !== 'string' || change.delete !== undefined) {
      throw new Error(`Candidate overlay for ${relative} requires content or delete: true.`);
    }
    canonicalChanges.push({ path: relative, requestedPath: requested, content: change.content });
    if (!isGovernableSourceFile(path.basename(relative))) {
      continue;
    }
    if (!isIncluded(relative, config.include) || isScanExcludedRelative(relative, config)) {
      continue;
    }
    files.set(relative, {
      path: relative,
      absolute: path.join(root, ...relative.split('/')),
      content: change.content,
    });
  }

  return {
    files: [...files.values()].sort((left, right) =>
      left.path < right.path ? -1 : left.path > right.path ? 1 : 0
    ),
    changes: canonicalChanges,
  };
}

/** Canonicalize a Tooling overlay without exposing filesystem identity to Kernel. */
export function canonicalizeCandidateChanges({ root, config, changes = [] }) {
  const canonicalRoot = fs.realpathSync(root);
  return collectCandidateFiles(canonicalRoot, config, changes, undefined, undefined, {
    readContents: false,
  }).changes.map((change) =>
    change.delete === true
      ? { path: change.path, delete: true }
      : { path: change.path, content: change.content }
  );
}

function tryRealpath(value, observeInput) {
  observeResolvedInput(observeInput, value, 'realpath');
  try {
    return fs.realpathSync(value);
  } catch {
    return undefined;
  }
}

function createOverlayModuleHost(ts, root, files, changes, observeInput) {
  const sys = ts.sys;
  const byAbsolute = new Map();
  const pathByAbsolute = new Map();
  const deleted = new Set();
  const virtualDirectories = new Set([root]);

  const rememberVirtualDirectories = (absolute) => {
    let directory = path.dirname(absolute);
    while (isInsideRoot(root, directory)) {
      const resolved = path.resolve(directory);
      // Every walk records the whole chain up to root, so a known directory
      // already has all of its ancestors: stop instead of re-walking to root.
      if (virtualDirectories.has(resolved) && resolved !== root) break;
      virtualDirectories.add(resolved);
      if (resolved === root) break;
      directory = path.dirname(directory);
    }
  };
  const remember = (absolute, file) => {
    const key = resolvedPath(absolute);
    byAbsolute.set(key, file);
    pathByAbsolute.set(key, file.path);
    rememberVirtualDirectories(key);
  };
  for (const file of files) {
    remember(file.absolute, file);
    const real = file.real ?? tryRealpath(file.absolute, observeInput);
    if (real && isInsideRoot(root, real)) remember(real, file);
  }
  const candidateByPath = new Map(files.map((file) => [file.path, file]));
  for (const change of changes ?? []) {
    const aliases = new Set([change.path, change.requestedPath].filter(Boolean));
    const candidate =
      candidateByPath.get(change.path) ??
      (typeof change.content === 'string'
        ? {
            path: change.path,
            absolute: path.join(root, ...change.path.split('/')),
            content: change.content,
          }
        : undefined);
    for (const alias of aliases) {
      const absolute = path.join(root, ...canonicalProjectPath(alias).split('/'));
      if (change?.delete === true) {
        deleted.add(path.resolve(absolute));
        const real = tryRealpath(absolute, observeInput);
        if (real && isInsideRoot(root, real)) deleted.add(path.resolve(real));
      } else if (candidate) {
        remember(absolute, candidate);
      }
    }
  }

  const fileExists = (fileName) => {
    const absolute = path.resolve(fileName);
    observeResolvedInput(observeInput, absolute, 'module-file');
    if (deleted.has(absolute)) return false;
    if (byAbsolute.has(absolute)) return true;
    return sys?.fileExists ? sys.fileExists(fileName) : fs.existsSync(fileName);
  };
  const readFile = (fileName) => {
    const absolute = path.resolve(fileName);
    observeResolvedInput(observeInput, absolute, 'module-read');
    if (deleted.has(absolute)) return undefined;
    const candidate = byAbsolute.get(absolute);
    // Overlay candidates carry their proposed text. On-disk candidates are read
    // lazily (their text is not held for the whole resolution).
    if (typeof candidate?.content === 'string') return candidate.content;
    if (sys?.readFile) return sys.readFile(fileName);
    try {
      return fs.readFileSync(fileName, 'utf8');
    } catch {
      return undefined;
    }
  };
  const directoryExists = (directory) => {
    const absolute = path.resolve(directory);
    observeResolvedInput(observeInput, absolute, 'module-directory');
    if (virtualDirectories.has(absolute)) return true;
    if (sys?.directoryExists) return sys.directoryExists(directory);
    try {
      return fs.statSync(directory).isDirectory();
    } catch {
      return false;
    }
  };
  const getDirectories = (directory) => {
    const absolute = path.resolve(directory);
    observeResolvedInput(observeInput, absolute, 'module-directory');
    const names = new Set();
    if (sys?.getDirectories) {
      for (const item of sys.getDirectories(directory)) names.add(path.basename(item));
    } else {
      try {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
          if (entry.isDirectory()) names.add(entry.name);
        }
      } catch {
        // A purely virtual directory has no disk entries.
      }
    }
    for (const virtual of virtualDirectories) {
      if (path.dirname(virtual) === absolute) names.add(path.basename(virtual));
    }
    return [...names].sort();
  };
  const realpath = (fileName) => {
    const absolute = path.resolve(fileName);
    observeResolvedInput(observeInput, absolute, 'module-realpath');
    if (deleted.has(absolute)) return absolute;
    const candidate = byAbsolute.get(absolute);
    if (candidate) {
      const real = candidate.real ?? tryRealpath(candidate.absolute, observeInput);
      return real && isInsideRoot(root, real) ? real : candidate.absolute;
    }
    if (sys?.realpath) return sys.realpath(fileName);
    return tryRealpath(fileName) ?? absolute;
  };

  return {
    /** Drop the per-file lookup tables once module resolution is finished. */
    dispose() {
      byAbsolute.clear();
      pathByAbsolute.clear();
      deleted.clear();
      virtualDirectories.clear();
    },
    fileExists,
    readFile,
    directoryExists,
    getCurrentDirectory: () => root,
    getDirectories,
    realpath,
    useCaseSensitiveFileNames: sys?.useCaseSensitiveFileNames ?? true,
    candidatePath(fileName) {
      const absolute = path.resolve(fileName);
      const direct = pathByAbsolute.get(absolute);
      if (direct) return direct;
      const real = realpath(absolute);
      const candidate = pathByAbsolute.get(path.resolve(real));
      if (candidate) return candidate;
      if (!isInsideRoot(root, real)) return undefined;
      const relative = normalize(path.relative(root, real));
      if (
        relative.split('/').includes('node_modules') ||
        !/\.[cm]?[tj]sx?$/.test(relative) ||
        relative.endsWith('.d.ts')
      ) {
        return undefined;
      }
      return canonicalProjectPath(relative);
    },
  };
}

function nearestTsconfig(root, fileName, cache, observeInput) {
  const initial = path.dirname(fileName);
  if (cache.has(initial)) return cache.get(initial);
  let directory = initial;
  while (isInsideRoot(root, directory)) {
    const candidate = path.join(directory, 'tsconfig.json');
    observeResolvedInput(observeInput, candidate, 'exists');
    if (fs.existsSync(candidate)) {
      const resolved = path.resolve(candidate);
      cache.set(initial, resolved);
      return resolved;
    }
    if (directory === root) break;
    directory = path.dirname(directory);
  }
  cache.set(initial, undefined);
  return undefined;
}

function configLabel(root, configPath, externalAnchor) {
  if (isInsideRoot(root, configPath)) return normalize(path.relative(root, configPath));
  if (externalAnchor && isInsideRoot(externalAnchor, configPath)) {
    return `<external-tsconfig>/${normalize(path.relative(externalAnchor, configPath))}`;
  }
  return `<external-config>/${path.basename(configPath)}`;
}

function configReasonFile(root, configPath) {
  return isInsideRoot(root, configPath)
    ? canonicalProjectPath(normalize(path.relative(root, configPath)))
    : undefined;
}

function portableCompilerValue(root, value, externalAnchor) {
  if (typeof value === 'string') {
    if (!path.isAbsolute(value)) return value.replace(/\\/g, '/');
    const absolute = path.resolve(value);
    if (isInsideRoot(root, absolute)) {
      return `<root>/${normalize(path.relative(root, absolute))}`.replace(/\/$/, '');
    }
    if (externalAnchor && isInsideRoot(externalAnchor, absolute)) {
      return `<external-tsconfig>/${normalize(path.relative(externalAnchor, absolute))}`.replace(
        /\/$/,
        ''
      );
    }
    return `<external>/${path.basename(absolute)}`;
  }
  if (Array.isArray(value)) {
    return value.map((item) => portableCompilerValue(root, item, externalAnchor));
  }
  if (!value || typeof value !== 'object') return value;
  const portable = {};
  for (const [key, item] of Object.entries(value)) {
    if (item !== undefined && typeof item !== 'function') {
      portable[key] = portableCompilerValue(root, item, externalAnchor);
    }
  }
  return portable;
}

function packageExtendsNotInstalledMessage(ts, label, config, optionErrors) {
  const value = config?.extends;
  const list = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  const packages = list.filter(
    (item) =>
      typeof item === 'string' && item.length > 0 && !item.startsWith('.') && !path.isAbsolute(item)
  );
  if (packages.length === 0) return null;
  const missing = optionErrors.filter(
    (diagnostic) => diagnostic?.code === 6053 || diagnostic?.code === 5083
  );
  if (missing.length === 0) return null;
  const named = packages.filter((spec) =>
    missing.some((diagnostic) =>
      ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n').includes(spec)
    )
  );
  const shown = named.length > 0 ? named : packages;
  const verb = shown.length === 1 ? 'that package is not installed' : 'those packages are not installed';
  return `${label} extends ${shown.join(', ')} and ${verb}.`;
}

function compilerContext(ts, root, tsconfig, candidateFiles, observeInput) {
  const explicitPath = tsconfig
    ? path.isAbsolute(tsconfig)
      ? path.resolve(tsconfig)
      : path.resolve(root, tsconfig)
    : undefined;
  const externalAnchor =
    explicitPath && !isInsideRoot(root, explicitPath)
      ? path.dirname(explicitPath)
      : undefined;
  const configByFile = new Map();
  const nearestConfigByDirectory = new Map();
  if (explicitPath) {
    for (const file of candidateFiles) configByFile.set(resolvedPath(file.absolute), explicitPath);
  } else if (!explicitPath) {
    for (const file of candidateFiles) {
      const nearest = nearestTsconfig(
        root,
        file.absolute,
        nearestConfigByDirectory,
        observeInput
      );
      if (nearest) configByFile.set(resolvedPath(file.absolute), nearest);
    }
  }
  const configPaths = [...new Set(configByFile.values())].sort((left, right) => {
    const leftLabel = configLabel(root, left, externalAnchor);
    const rightLabel = configLabel(root, right, externalAnchor);
    return leftLabel < rightLabel ? -1 : leftLabel > rightLabel ? 1 : 0;
  });
  const optionsByPath = new Map();
  const configInputsByPath = new Map();
  const reasons = [];
  const loadConfigOptions = (configPath) => {
    if (optionsByPath.has(configPath)) return optionsByPath.get(configPath);
    const configContents = new Map();
    const readConfig = (fileName) => {
      observeResolvedInput(observeInput, fileName, 'tsconfig');
      try {
        const content = fs.readFileSync(fileName, 'utf8');
        if (/\.jsonc?$/i.test(fileName)) configContents.set(path.resolve(fileName), content);
        return content;
      } catch {
        return undefined;
      }
    };
    const read = ts.readConfigFile(configPath, readConfig);
    const label = configLabel(root, configPath, externalAnchor);
    const reasonFile = configReasonFile(root, configPath);
    if (read.error) {
      reasons.push({
        code: 'TSCONFIG_PARSE_FAILURE',
        ...(reasonFile ? { file: reasonFile } : {}),
        message: `TypeScript could not read ${label}.`,
      });
      optionsByPath.set(configPath, {});
      configInputsByPath.set(configPath, configContents);
      return {};
    }
    const parsed = ts.parseJsonConfigFileContent(
      read.config,
      {
        useCaseSensitiveFileNames: ts.sys?.useCaseSensitiveFileNames ?? true,
        readDirectory(dir) {
          observeResolvedInput(observeInput, dir, 'tsconfig-directory');
          // Options-only parse: `fileNames` are unused. Skip the include walk (#205).
          return [];
        },
        fileExists(fileName) {
          observeResolvedInput(observeInput, fileName, 'tsconfig-exists');
          return ts.sys?.fileExists ? ts.sys.fileExists(fileName) : fs.existsSync(fileName);
        },
        readFile: readConfig,
      },
      path.dirname(configPath),
      undefined,
      configPath
    );
    const optionErrors = (parsed.errors ?? []).filter(
      (diagnostic) => diagnostic?.code !== 18002 && diagnostic?.code !== 18003
    );
    if (optionErrors.length > 0) {
      reasons.push({
        code: 'TSCONFIG_PARSE_FAILURE',
        ...(reasonFile ? { file: reasonFile } : {}),
        message:
          packageExtendsNotInstalledMessage(ts, label, read.config, optionErrors) ??
          `${label} has ${optionErrors.length} TypeScript config diagnostic(s).`,
      });
    }
    optionsByPath.set(configPath, parsed.options ?? {});
    configInputsByPath.set(configPath, configContents);
    return parsed.options ?? {};
  };
  for (const configPath of configPaths) loadConfigOptions(configPath);

  const configPathFor = (fileName) => {
    const resolved = path.resolve(fileName);
    let configPath = configByFile.get(resolved);
    if (!configPath) {
      configPath = explicitPath
        ?? nearestTsconfig(root, resolved, nearestConfigByDirectory, observeInput);
      if (configPath) configByFile.set(resolved, configPath);
    }
    return configPath;
  };
  const optionsFor = (fileName) => {
    const configPath = configPathFor(fileName);
    return configPath ? loadConfigOptions(configPath) ?? {} : {};
  };
  const configs = configPaths.map((configPath) => ({
    path: configLabel(root, configPath, externalAnchor),
    options: portableCompilerValue(root, optionsByPath.get(configPath) ?? {}, externalAnchor),
  }));
  const configClosure = configPaths.map((configPath) => ({
    top: configLabel(root, configPath, externalAnchor),
    inputs: [...(configInputsByPath.get(configPath) ?? [])]
      .map(([inputPath, content]) => ({
        path: configLabel(root, inputPath, externalAnchor),
        contentHash: deterministicHash(content),
      }))
      .sort((left, right) =>
        left.path < right.path ? -1 : left.path > right.path ? 1 : 0
      ),
  }));
  const configInputPaths = [
    ...new Set(
      [...configInputsByPath.values()].flatMap((inputs) => [...inputs.keys()])
    ),
  ]
    .filter((inputPath) => isInsideRoot(root, inputPath))
    .map((inputPath) => canonicalProjectPath(normalize(path.relative(root, inputPath))))
    .sort();
  return {
    optionsFor,
    /** Options are a function of the governing tsconfig path ('' = none). */
    optionsKeyFor: (fileName) => configPathFor(fileName) ?? '',
    reasons,
    configInputPaths,
    tsconfigHash: deterministicHash(stableSerialize(configClosure)),
    compilerOptionsHash: deterministicHash(
      stableSerialize(configs.map(({ path: configPath, options }) => ({ path: configPath, options })))
    ),
  };
}

/** Project-relative TypeScript config closure read by the shipped resolver. */
export function resolvedCompilerInputPaths({
  root,
  config,
  ts,
  tsconfig,
  changes = [],
  observeInput,
}) {
  if (!ts?.readConfigFile || !ts?.parseJsonConfigFileContent) return [];
  observeResolvedInput(observeInput, root, 'realpath');
  const canonicalRoot = fs.realpathSync(root);
  const candidate = collectCandidateFiles(canonicalRoot, config, changes, observeInput, undefined, {
    readContents: false,
  });
  return compilerContext(ts, canonicalRoot, tsconfig, candidate.files, observeInput)
    .configInputPaths;
}

function resolveRelativeFallback(specifier, containingFile, host) {
  const base = path.resolve(path.dirname(containingFile), specifier);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.mts`,
    `${base}.cts`,
    `${base}.js`,
    `${base}.jsx`,
    `${base}.mjs`,
    `${base}.cjs`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
    path.join(base, 'index.mts'),
    path.join(base, 'index.cts'),
  ];
  return candidates.find((candidate) => host.fileExists(candidate));
}

function resolveDependency(ts, dependency, containingFile, options, host) {
  if (!dependency.specifier) return { resolution: 'dynamic' };
  let resolvedFile;
  let resolverFailed = false;
  try {
    resolvedFile = ts.resolveModuleName(
      dependency.specifier,
      containingFile,
      options,
      host
    ).resolvedModule?.resolvedFileName;
  } catch {
    resolverFailed = true;
    resolvedFile = undefined;
  }
  if (!resolvedFile && dependency.specifier.startsWith('.')) {
    resolvedFile = resolveRelativeFallback(dependency.specifier, containingFile, host);
  }
  if (!resolvedFile) return { resolution: 'unresolved', resolverFailed };
  const target = host.candidatePath(resolvedFile);
  const resolution = target
    ? { resolution: 'resolved-project', target }
    : { resolution: 'resolved-external' };
  return { ...resolution, resolverFailed };
}

function declaredIntent(value, config) {
  if (looksLikeArkIntent(value)) return true;
  return config.layers.some((layer) =>
    (layer.intentPrefixes ?? []).some((prefix) => {
      const normalized = prefix.endsWith('.') ? prefix : `${prefix}.`;
      return value.startsWith(normalized) && value.length > normalized.length;
    })
  );
}

/** Call names whose string arguments are declared intent-reference sites. */
const INTENT_CALL_NAMES = new Set(['publish', 'subscribe', 'defineIntent', 'registerHandler']);

function isSyntaxWrapper(ts, node) {
  return Boolean(
    node &&
      (ts.isParenthesizedExpression(node) ||
        ts.isAsExpression(node) ||
        (typeof ts.isTypeAssertionExpression === 'function' &&
          ts.isTypeAssertionExpression(node)) ||
        (typeof ts.isSatisfiesExpression === 'function' && ts.isSatisfiesExpression(node)))
  );
}

function unwrapWrappers(ts, node) {
  let current = node;
  while (current?.parent && isSyntaxWrapper(ts, current.parent)) {
    current = current.parent;
  }
  return current;
}

function callCalleeName(ts, node) {
  if (!node || !ts.isCallExpression(node)) return undefined;
  const expression = node.expression;
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return undefined;
}

function isPublishMetadataSource(ts, sourceProp) {
  const object = sourceProp.parent;
  if (!object || !ts.isObjectLiteralExpression(object)) return false;
  const objectSite = unwrapWrappers(ts, object);
  const objectParent = objectSite.parent;
  if (!objectParent) return false;
  if (ts.isCallExpression(objectParent) && callCalleeName(ts, objectParent) === 'publish') {
    const args = objectParent.arguments;
    return args[1] === objectSite || args[2] === objectSite;
  }
  if (
    ts.isPropertyAssignment(objectParent) &&
    syntaxPropertyName(ts, objectParent.name) === 'metadata'
  ) {
    const eventObject = objectParent.parent;
    if (!eventObject) return false;
    const eventSite = unwrapWrappers(ts, eventObject);
    const call = eventSite.parent;
    return Boolean(
      call && ts.isCallExpression(call) && callCalleeName(ts, call) === 'publish'
    );
  }
  return false;
}

/** Events, sagas, and publish metadata — not every string that matches a prefix. */
function isDeclaredIntentSite(ts, node) {
  const siteNode = unwrapWrappers(ts, node);
  const parent = siteNode.parent;
  if (!parent) return false;
  if (ts.isCallExpression(parent)) {
    const name = callCalleeName(ts, parent);
    if (INTENT_CALL_NAMES.has(name) && parent.arguments.some((arg) => arg === siteNode)) {
      return true;
    }
  }
  if (ts.isArrayLiteralExpression(parent)) {
    return isDeclaredIntentSite(ts, parent);
  }
  if (ts.isPropertyAssignment(parent)) {
    const name = syntaxPropertyName(ts, parent.name);
    if (name === 'intent' || name === 'onEvent' || name === 'reactsTo') return true;
    if (name === 'source' && isPublishMetadataSource(ts, parent)) return true;
  }
  return false;
}

function mayContainForbiddenCapability(ts, sourceFile, forbiddenSegments) {
  // Every symbol-aware match originates in an identifier or static string path segment.
  // Inspect decoded AST text so escaped identifiers still take the full checker path.
  let found = false;
  const visit = (node) => {
    if (!found &&
      (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) &&
      forbiddenSegments.has(node.text)
    ) {
      found = true;
    }
    if (!found) ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

function collectPolicyFacts(ts, sourceFile, relativePath, config) {
  const publishCalls = [];
  const intentReferences = [];
  const visit = (node) => {
    if (ts.isCallExpression(node) && isPublishCall(ts, node)) {
      const firstArg = node.arguments[0];
      publishCalls.push({
        file: relativePath,
        line: lineOf(sourceFile, node.getStart(sourceFile)),
        ...(stringLiteralText(ts, firstArg)
          ? { rawIntentName: stringLiteralText(ts, firstArg) }
          : {}),
        objectHasIntent: objectHasProperty(ts, firstArg, 'intent'),
        arkPublishCandidate: isArkPublishCandidate(ts, node),
        hasSource: publishHasSource(ts, node),
        ...(publishSourceLiteral(ts, node)
          ? { sourceIntent: publishSourceLiteral(ts, node) }
          : {}),
      });
    }
    if (
      ts.isStringLiteralLike(node) &&
      declaredIntent(node.text, config) &&
      isDeclaredIntentSite(ts, node)
    ) {
      intentReferences.push({
        file: relativePath,
        line: lineOf(sourceFile, node.getStart(sourceFile)),
        intent: node.text,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { publishCalls, intentReferences };
}

function syntaxPropertyName(ts, node) {
  if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) return node.text;
  return undefined;
}

function objectLiteralHasProperty(ts, object, name) {
  return Boolean(
    object?.properties?.some((property) => {
      if (ts.isShorthandPropertyAssignment(property)) return property.name.text === name;
      return property.name ? syntaxPropertyName(ts, property.name) === name : false;
    })
  );
}

/** Start offsets of `@ts-ignore` directives and `@ts-nocheck` pragmas in a parsed file. */
export function tsSuppressionPositions(sourceFile, source) {
  const positions = new Set();
  for (const directive of sourceFile.commentDirectives ?? []) {
    const start = directive.range?.pos;
    const end = directive.range?.end;
    if (Number.isInteger(start) && Number.isInteger(end)) {
      const text = source.slice(start, end);
      if (/\@ts-ignore\b/.test(text)) positions.add(start);
    }
  }
  const noCheck = sourceFile.pragmas?.get?.('ts-nocheck');
  for (const entry of Array.isArray(noCheck) ? noCheck : noCheck ? [noCheck] : []) {
    if (Number.isInteger(entry.range?.pos)) positions.add(entry.range.pos);
  }
  return [...positions];
}

const ARKGATE_RUNTIME_SPECIFIER = /^arkgate(?:\/runtime)?$/;

/**
 * Local bindings of the arkgate kernel factories whose omitted options fall back
 * to in-memory stores: named imports (local name → factory) plus namespace
 * imports of `arkgate` / `arkgate/runtime`.
 */
export function arkInMemoryFactoryBindings(ts, sourceFile) {
  const importedFactories = new Map();
  const arkNamespaces = new Set();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteralLike(statement.moduleSpecifier)) {
      continue;
    }
    if (!ARKGATE_RUNTIME_SPECIFIER.test(statement.moduleSpecifier.text)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) arkNamespaces.add(bindings.name.text);
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) {
      const imported = element.propertyName?.text ?? element.name.text;
      const requirements = IN_MEMORY_DEFAULT_FACTORIES.get(imported);
      if (requirements) importedFactories.set(element.name.text, { imported, requirements });
    }
  }
  return { importedFactories, arkNamespaces };
}

/** Named `InMemory*Store` imports of an arkgate import declaration. */
export function arkInMemoryStoreImports(ts, node) {
  const specifier = node.moduleSpecifier;
  if (!ts.isStringLiteralLike(specifier) || !ARKGATE_RUNTIME_SPECIFIER.test(specifier.text)) {
    return [];
  }
  const elements =
    node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)
      ? node.importClause.namedBindings.elements
      : [];
  const out = [];
  for (const element of elements) {
    const imported = element.propertyName?.text ?? element.name.text;
    if (IN_MEMORY_STORES.has(imported)) out.push({ element, imported });
  }
  return out;
}

/**
 * The factory a call expression invokes when that call definitely takes the
 * in-memory defaults (no options, `undefined`, or an object literal missing a
 * required store); otherwise undefined.
 */
export function inMemoryDefaultsFactoryCall(ts, node, { importedFactories, arkNamespaces }) {
  let factory;
  if (ts.isIdentifier(node.expression)) {
    factory = importedFactories.get(node.expression.text);
  } else if (
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    arkNamespaces.has(node.expression.expression.text)
  ) {
    const imported = node.expression.name.text;
    const requirements = IN_MEMORY_DEFAULT_FACTORIES.get(imported);
    if (requirements) factory = { imported, requirements };
  }
  if (!factory) return undefined;
  const options = node.arguments[0];
  const definitelyDefaults =
    !options ||
    (ts.isIdentifier(options) && options.text === 'undefined') ||
    (ts.isObjectLiteralExpression(options) &&
      factory.requirements.some((name) => !objectLiteralHasProperty(ts, options, name)));
  return definitelyDefaults ? factory : undefined;
}

function collectSafetyUses(ts, sourceFile, relativePath, source, dependencies) {
  const facts = tsSuppressionPositions(sourceFile, source).map((position) => ({
    file: relativePath,
    line: lineOf(sourceFile, position),
    kind: 'ts-suppression',
  }));
  for (const dependency of dependencies) {
    if (!dependency.unresolved) continue;
    facts.push({
      file: relativePath,
      line: dependency.line,
      kind: dependency.kind === 'require' ? 'dynamic-require' : 'dynamic-import',
    });
  }

  const factoryBindings = arkInMemoryFactoryBindings(ts, sourceFile);

  const visit = (node) => {
    if (
      (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) &&
      node.type?.kind === ts.SyntaxKind.AnyKeyword
    ) {
      facts.push({
        file: relativePath,
        line: lineOf(sourceFile, node.getStart(sourceFile)),
        kind: 'any-cast',
      });
    }

    if (ts.isImportDeclaration(node)) {
      for (const { element, imported } of arkInMemoryStoreImports(ts, node)) {
        facts.push({
          file: relativePath,
          line: lineOf(sourceFile, element.getStart(sourceFile)),
          kind: 'in-memory-store',
          symbol: imported,
        });
      }
    }

    if (ts.isCallExpression(node)) {
      const factory = inMemoryDefaultsFactoryCall(ts, node, factoryBindings);
      if (factory) {
        facts.push({
          file: relativePath,
          line: lineOf(sourceFile, node.getStart(sourceFile)),
          kind: 'in-memory-store',
          symbol: `${factory.imported} defaults`,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return facts;
}

function unavailableFacts(config, ts, reason) {
  return createTrustedResolvedCandidateFacts({
    schemaVersion: '1.0',
    completeness: 'unavailable',
    completenessReasons: [{ code: 'RESOLVER_UNAVAILABLE', message: reason }],
    resolverIdentity: RESOLVED_FACTS_RESOLVER_IDENTITY,
    compilerIdentity: `typescript@${ts?.version ?? 'unavailable'}`,
    compilerOptionsHash: deterministicHash('unavailable'),
    tsconfigHash: deterministicHash('unavailable'),
    evidenceRequirementsHash: resolvedFactsEvidenceRequirementsHash(config),
    files: [],
    dependencies: [],
    capabilityUses: [],
    ambientUses: [],
    publishCalls: [],
    intentReferences: [],
    safetyUses: [],
  });
}

const SOURCE_READ_FAILURE = Symbol('ark.sourceReadFailure');

/**
 * Share per-file parse results between resolutions of one config (a base tree
 * and its overlay candidate). Pass the same object to both calls; it is only
 * used while `config` is the identical object.
 */
export function createResolverIngestCache(config) {
  return {
    config,
    evidenceHash: config ? resolvedFactsEvidenceRequirementsHash(config) : undefined,
    records: new Map(),
  };
}

/** Overlay text when present; otherwise read the on-disk source now (not held afterwards). */
function readCandidateSource(candidate, observeInput) {
  if (typeof candidate.content === 'string') return candidate.content;
  observeResolvedInput(observeInput, candidate.absolute, 'source');
  try {
    return fs.readFileSync(candidate.absolute, 'utf8');
  } catch (error) {
    const failure = error instanceof Error ? error : new Error(String(error));
    failure[SOURCE_READ_FAILURE] = true;
    throw failure;
  }
}

function loadOneCandidateFile(root, config, relative, observeInput) {
  const discovered = discoverScopedFiles(root, config, [relative], observeInput);
  const found = discovered[0];
  if (!found) return null;
  observeResolvedInput(observeInput, found.absolute, 'source');
  return {
    path: found.relative,
    absolute: resolvedPath(found.absolute),
    real: resolvedPath(found.real, found.absolute),
    content: fs.readFileSync(found.absolute, 'utf8'),
  };
}

/** Resolve one complete candidate tree (base or virtual overlay) into versioned neutral facts. */
export function resolveCandidateFacts({
  root,
  config,
  ts,
  tsconfig,
  changes = [],
  observeInput,
  scopeFiles,
  ingestCache,
  noCache = false,
  cacheDir,
}) {
  if (!ts?.createSourceFile || !ts?.resolveModuleName) {
    return unavailableFacts(config, ts, 'No API-compatible TypeScript resolver is available.');
  }

  let canonicalRoot;
  let candidateFiles;
  let canonicalChanges;
  let compiler;
  const scoped = Array.isArray(scopeFiles);
  try {
    observeResolvedInput(observeInput, root, 'realpath');
    canonicalRoot = fs.realpathSync(root);
    // Source text is read one file at a time in `ingest` and released after it,
    // instead of holding every file's text for the whole resolution.
    const candidate = collectCandidateFiles(
      canonicalRoot,
      config,
      changes,
      observeInput,
      scoped ? scopeFiles : undefined,
      { readContents: false }
    );
    candidateFiles = candidate.files;
    canonicalChanges = candidate.changes;
    compiler = compilerContext(ts, canonicalRoot, tsconfig, candidateFiles, observeInput);
  } catch (error) {
    return unavailableFacts(
      config,
      ts,
      error instanceof Error ? error.message : String(error)
    );
  }

  const host = createOverlayModuleHost(
    ts,
    canonicalRoot,
    candidateFiles,
    canonicalChanges,
    observeInput
  );
  // TypeScript resolves a specifier from its containing directory (its own
  // module cache is keyed the same way), and this run's host never changes.
  // Resolve each (tsconfig, directory, specifier) once instead of once per
  // importing file: a shared `react` or `@/lib/x` no longer re-walks every
  // ancestor node_modules for each file. Only the small verdict is kept.
  const resolutionMemo = new Map();
  const resolveOnce = (dependency, containingFile) => {
    if (!dependency.specifier) return resolveDependency(ts, dependency, containingFile, {}, host);
    const key = `${compiler.optionsKeyFor(containingFile)}\0${path.dirname(containingFile)}\0${dependency.specifier}`;
    let resolved = resolutionMemo.get(key);
    if (!resolved) {
      resolved = resolveDependency(
        ts,
        dependency,
        containingFile,
        compiler.optionsFor(containingFile),
        host
      );
      resolutionMemo.set(key, resolved);
    }
    return resolved;
  };
  const forbiddenGlobals = [
    ...new Set([
      ...AMBIENT_CAPABILITY_ENTRIES,
      ...config.layers.flatMap((layer) => layer.forbiddenGlobals ?? []),
    ]),
  ];
  const forbiddenGlobalSegments = new Set(forbiddenGlobals.flatMap((entry) => entry.split('.')));
  const completenessReasons = [...compiler.reasons];
  const parsed = new Map();
  const files = [];
  const capabilityUses = [];
  const ambientUses = [];
  const publishCalls = [];
  const intentReferences = [];
  const safetyUses = [];
  /** ADR 0013 class-shape facts for ArkRules structure sensors. */
  const classShapes = [];
  /** ADR 0022 / RN03 — syntax evidence only; sensors emit in RN04. */
  const arkRunKernelCalls = [];
  const arkRunManagedNews = [];
  const arkRunCompositionRootHits = [];
  const arkRunDeclarations = [];
  const arkOrderPlaneCalls = [];
  const arkOrderGenericUpdates = [];
  const arkOrderRootHits = [];
  const arkOrderXiFieldWrites = [];
  const arkOrderIngestWritesXi = [];
  const arkOrderReleaseKeyCounts = [];
  const arkOrderXiTtlKeys = [];
  const arkOrderBudgetLeaks = [];
  const arkRunActive = config.arkRun != null && typeof config.arkRun === 'object';
  const arkOrderActive = config.arkOrder != null && typeof config.arkOrder === 'object';
  const arkRulesActive =
    config.arkRules != null &&
    typeof config.arkRules === 'object' &&
    Object.keys(config.arkRules).length > 0;
  const xiKeys = arkOrderActive ? [...(config.arkOrder?.xiKeys ?? [])] : [];
  const compositionRootPatterns = arkRunActive
    ? [...(config.arkRun?.compositionRoots ?? [])]
    : [];
  // Identifiers imported from a kernel root module are traced kernel receivers.
  const kernelRootPatterns = arkRunActive
    ? [...(config.arkRun?.kernelRoots ?? config.arkRun?.compositionRoots ?? [])]
    : [];
  const planeRootPatterns = arkOrderActive ? [...(config.arkOrder?.planeRoots ?? [])] : [];

  const seedPathSet = new Set(candidateFiles.map((file) => file.path));
  const ingestFresh = (candidate, fullExtract, knownContent) => {
    const content = knownContent ?? readCandidateSource(candidate, observeInput);
    // Keep the text only when a later pass re-reads it (ArkRun kernel calls, kernel-root
    // barrels and managed-new facts).
    if (arkRunActive && candidate.content === undefined) candidate.content = content;
    const sourceFile = ts.createSourceFile(
      candidate.absolute,
      content,
      ts.ScriptTarget.Latest,
      true,
      ts.getScriptKindFromFileName?.(candidate.absolute)
    );
    const parseDiagnosticCount = sourceFile.parseDiagnostics?.length ?? 0;
    const exportsOnlyTypes = sourceFileExportsOnlyTypes(ts, sourceFile);
    const typeNames = typeOnlyExportNames(ts, sourceFile);
    const hasTopLevelSideEffects = sourceFileHasTopLevelSideEffects(ts, sourceFile);
    const semanticDependencies = extractSemanticDependencies(ts, sourceFile);
    const resolvedDependencies = semanticDependencies.map(({ node, ...dependency }) => ({
      ...dependency,
      namedBindings: namedModuleBindings(ts, node),
    }));
    let portProofEligible = false;
    if (/\bimport\s*\{[^}]+\}\s*from\s*['"]\.\.?\//.test(content)) {
      try {
        portProofEligible = Boolean(
          provePortProofInject(ts, content, { filePath: candidate.absolute, sourceFile })
            .eligible
        );
      } catch {
        portProofEligible = false;
      }
    }
    parsed.set(candidate.path, {
      candidate,
      exportsOnlyTypes,
      typeOnlyExportNames: typeNames,
      hasTopLevelSideEffects,
      portProofEligible,
      dependencies: resolvedDependencies,
    });
    files.push({
      path: candidate.path,
      contentHash: deterministicHash(content),
      parseStatus: parseDiagnosticCount === 0 ? 'parsed' : 'invalid',
      parseDiagnosticCount,
      exportsOnlyTypes,
      typeOnlyExportNames: typeNames,
      hasTopLevelSideEffects,
    });
    if (parseDiagnosticCount > 0) {
      completenessReasons.push({
        code: 'PARSE_FAILURE',
        file: candidate.path,
        message: `${candidate.path} has ${parseDiagnosticCount} TypeScript parse diagnostic(s).`,
      });
    }
    if (!fullExtract) return;
    const forbiddenUses = mayContainForbiddenCapability(ts, sourceFile, forbiddenGlobalSegments)
      ? collectForbiddenCapabilityUses(ts, sourceFile, forbiddenGlobals)
      : [];
    capabilityUses.push(
      ...collectCapabilityUses(ts, sourceFile, {
        dependencies: semanticDependencies,
        ambientUses: forbiddenUses,
      }).map((use) => ({
        file: candidate.path,
        line: use.line,
        symbol: use.symbol,
        capability: use.capability,
        source: use.source,
      }))
    );
    ambientUses.push(
      ...forbiddenUses.map((use) => ({
        file: candidate.path,
        line: use.line,
        symbol: use.name,
      }))
    );
    const policy = collectPolicyFacts(ts, sourceFile, candidate.path, config);
    publishCalls.push(...policy.publishCalls);
    intentReferences.push(...policy.intentReferences);
    safetyUses.push(
      ...collectSafetyUses(ts, sourceFile, candidate.path, content, semanticDependencies)
    );
    // Class-shape extraction is text-conservative (false negatives over false positives).
    // Only TS/TSX candidates; sensors consume the same shape via facts.classShapes.
    // Extra-plane and ArkRules extractors stay silent when that plane is off (#212).
    if (/\.(tsx?|mts|cts)$/i.test(candidate.path)) {
      if (arkRulesActive || arkRunActive) {
        try {
          classShapes.push(
            ...extractClassShapesFromSource(candidate.path, content, { ts, sourceFile })
          );
        } catch {
          // Never fail the resolver for shape extraction; sensors stay silent on this file.
        }
      }
      if (arkRunActive) {
        // Kernel calls are extracted after every file is parsed, so imports of a
        // kernel root resolve through tsconfig paths and barrel re-exports.
        try {
          arkRunDeclarations.push(
            ...extractArkRunDeclarationsFromSource(candidate.path, content)
          );
        } catch {
          // Never fail the resolver for ArkRun declaration extraction.
        }
      }
      if (arkOrderActive) {
        try {
          arkOrderPlaneCalls.push(
            ...extractArkOrderPlaneCallsFromSource(candidate.path, content)
          );
        } catch {
          // Never fail the resolver for ArkOrder factory extraction.
        }
        try {
          arkOrderGenericUpdates.push(
            ...extractArkOrderGenericUpdatesFromSource(candidate.path, content, {
              planeRoots: planeRootPatterns,
            })
          );
        } catch {
          // Never fail the resolver for ArkOrder generic-update extraction.
        }
        try {
          arkOrderXiFieldWrites.push(
            ...extractArkOrderXiFieldWritesFromSource(candidate.path, content, xiKeys, {
              ts,
              sourceFile,
            })
          );
        } catch {
          // Never fail the resolver for ArkOrder xi-field-write extraction.
        }
        try {
          arkOrderIngestWritesXi.push(
            ...extractArkOrderIngestWritesXiFromSource(candidate.path, content)
          );
        } catch {
          // Never fail the resolver for ArkOrder ingest-writes-ξ extraction.
        }
        try {
          for (const fact of extractArkOrderReleaseKeyCountsFromSource(candidate.path, content, {
            planeRoots: planeRootPatterns,
            ts,
            sourceFile,
          })) {
            // Schema 1.2 requires positive integer keyCount and closed keys {file, line, keyCount}.
            if (fact.keyCount >= 1) {
              arkOrderReleaseKeyCounts.push({
                file: fact.file,
                line: fact.line,
                keyCount: fact.keyCount,
              });
            }
          }
        } catch {
          // Never fail the resolver for ArkOrder release key-count extraction.
        }
        try {
          arkOrderXiTtlKeys.push(
            ...extractArkOrderXiTtlKeysFromSource(candidate.path, content, {
              planeRoots: planeRootPatterns,
              ts,
              sourceFile,
            })
          );
        } catch {
          // Never fail the resolver for ArkOrder ξ-TTL extraction.
        }
        try {
          arkOrderBudgetLeaks.push(
            ...extractArkOrderBudgetLeaksFromSource(candidate.path, content, { ts, sourceFile })
          );
        } catch {
          // Never fail the resolver for ArkOrder information-budget extraction.
        }
      }
    }
  };

  // Per-file facts depend only on (config, path, text). A base/candidate pair
  // (atomic preflight) shares one cache: every file the overlay does not touch
  // is parsed once, not twice. Overlay files are never cached or reused.
  const accumulators = {
    completenessReasons,
    files,
    capabilityUses,
    ambientUses,
    publishCalls,
    intentReferences,
    safetyUses,
    classShapes,
    arkRunDeclarations,
    arkOrderPlaneCalls,
    arkOrderGenericUpdates,
    arkOrderXiFieldWrites,
    arkOrderIngestWritesXi,
    arkOrderReleaseKeyCounts,
    arkOrderXiTtlKeys,
    arkOrderBudgetLeaks,
  };
  const accumulatorNames = Object.keys(accumulators);
  const currentEvidenceHash = resolvedFactsEvidenceRequirementsHash(config);
  if (
    ingestCache &&
    ingestCache.config !== config &&
    ingestCache.evidenceHash !== currentEvidenceHash
  ) {
    ingestCache.records.clear();
  }
  if (ingestCache) {
    ingestCache.config = config;
    ingestCache.evidenceHash = currentEvidenceHash;
    if (ingestCache.records.size > 5000) ingestCache.records.clear();
  }
  const reusable = ingestCache?.records;
  const diskCachePath =
    !reusable &&
    !noCache &&
    process.env.ARK_NO_CACHE !== '1' &&
    changes.length === 0 &&
    !scoped
      ? resolveFactsCachePath(canonicalRoot, cacheDir)
      : null;
  const useDiskCache = Boolean(diskCachePath);
  const arkgateVersion = useDiskCache ? runningArkgateVersion() : '';
  const typescriptVersion = useDiskCache ? String(ts?.version ?? 'unknown') : '';
  const diskRecords = useDiskCache
    ? loadFactsDiskCache({
        cachePath: diskCachePath,
        arkgateVersion,
        evidenceHash: currentEvidenceHash,
        compilerOptionsHash: compiler.compilerOptionsHash,
        tsconfigHash: compiler.tsconfigHash,
        typescriptVersion,
      })
    : null;
  const nextDiskRecords = useDiskCache ? new Map() : null;
  let diskDirty = false;

  const replayCachedEntry = (candidate, cached) => {
    parsed.set(candidate.path, { ...cached.parsed, candidate });
    for (const name of accumulatorNames) {
      const slice = cached.slices[name];
      if (slice) accumulators[name].push(...slice);
    }
  };

  const buildDiskSlices = (before) => {
    const slices = {};
    accumulatorNames.forEach((name, index) => {
      if (accumulators[name].length > before[index]) {
        slices[name] = accumulators[name].slice(before[index]);
      }
    });
    return slices;
  };

  const ingest = (candidate, fullExtract) => {
    if (diskRecords && fullExtract && typeof candidate.content !== 'string') {
      let stat;
      try {
        stat = fs.statSync(candidate.absolute);
      } catch {
        stat = null;
      }
      const cached = diskRecords.get(candidate.path);
      if (
        stat &&
        cached &&
        !arkRunActive &&
        cached.mtimeMs === stat.mtimeMs &&
        cached.size === stat.size
      ) {
        replayCachedEntry(candidate, cached);
        nextDiskRecords.set(candidate.path, cached);
        return;
      }
      const content = readCandidateSource(candidate, observeInput);
      const contentHash = deterministicHash(content);
      if (cached && cached.contentHash === contentHash) {
        if (arkRunActive) candidate.content = content;
        replayCachedEntry(candidate, cached);
        const updated =
          stat && (cached.mtimeMs !== stat.mtimeMs || cached.size !== stat.size)
            ? { ...cached, mtimeMs: stat.mtimeMs, size: stat.size }
            : cached;
        if (updated !== cached) diskDirty = true;
        nextDiskRecords.set(candidate.path, updated);
        return;
      }
      const before = accumulatorNames.map((name) => accumulators[name].length);
      ingestFresh(candidate, fullExtract, content);
      const slices = buildDiskSlices(before);
      const { candidate: _candidate, ...parsedFacts } = parsed.get(candidate.path);
      nextDiskRecords.set(candidate.path, {
        mtimeMs: stat?.mtimeMs ?? 0,
        size: stat?.size ?? Buffer.byteLength(content, 'utf8'),
        contentHash,
        parsed: parsedFacts,
        slices,
      });
      diskDirty = true;
      return;
    }

    if (!reusable || !fullExtract || typeof candidate.content === 'string') {
      ingestFresh(candidate, fullExtract);
      return;
    }
    const content = readCandidateSource(candidate, observeInput);
    const contentHash = deterministicHash(content);
    const cached = reusable.get(candidate.path);
    if (cached && cached.absolute === candidate.absolute && cached.contentHash === contentHash) {
      if (arkRunActive) candidate.content = content;
      replayCachedEntry(candidate, cached);
      return;
    }
    const before = accumulatorNames.map((name) => accumulators[name].length);
    ingestFresh(candidate, fullExtract, content);
    const slices = buildDiskSlices(before);
    const { candidate: _candidate, ...parsedFacts } = parsed.get(candidate.path);
    reusable.set(candidate.path, {
      absolute: candidate.absolute,
      contentHash,
      parsed: parsedFacts,
      slices,
    });
  };

  try {
    for (const candidate of candidateFiles) ingest(candidate, true);
  } catch (error) {
    // Same outcome as the former eager read inside the discovery try-block.
    if (error?.[SOURCE_READ_FAILURE] !== true) throw error;
    return unavailableFacts(config, ts, error.message);
  }

  if (useDiskCache && nextDiskRecords && (diskDirty || nextDiskRecords.size !== diskRecords.size)) {
    saveFactsDiskCache({
      cachePath: diskCachePath,
      arkgateVersion,
      evidenceHash: currentEvidenceHash,
      compilerOptionsHash: compiler.compilerOptionsHash,
      tsconfigHash: compiler.tsconfigHash,
      typescriptVersion,
      records: nextDiskRecords,
    });
  }

  if (scoped) {
    const loaded = new Set(candidateFiles.map((file) => file.path));
    let pending = [...candidateFiles];
    while (pending.length > 0) {
      const discovered = [];
      for (const source of pending) {
        const parsedFile = parsed.get(source.path);
        if (!parsedFile) continue;
        for (const dependency of parsedFile.dependencies) {
          const resolved = resolveOnce(dependency, parsedFile.candidate.absolute);
          if (resolved.resolution !== 'resolved-project' || !resolved.target) continue;
          if (loaded.has(resolved.target)) continue;
          const extra = loadOneCandidateFile(
            canonicalRoot,
            config,
            resolved.target,
            observeInput
          );
          if (!extra) continue;
          loaded.add(extra.path);
          candidateFiles.push(extra);
          ingest(extra, false);
          discovered.push(extra);
        }
      }
      pending = discovered;
    }
  }

  const extractCandidates = scoped
    ? candidateFiles.filter((file) => seedPathSet.has(file.path))
    : candidateFiles;
  if (arkRunActive) {
    const rootMatcherFor = arkRunKernelRootMatchers({
      parsed,
      patterns: kernelRootPatterns,
      resolveTarget: (file, dependency) => resolveOnce(dependency, file.candidate.absolute),
    });
    const intentPrefixes = arkRunEffectiveIntentPrefixes(config);
    for (const candidate of extractCandidates) {
      if (!/\.(tsx?|mts|cts)$/i.test(candidate.path)) continue;
      try {
        arkRunKernelCalls.push(
          ...extractArkRunKernelCallsFromSource(candidate.path, candidate.content, {
            isKernelRootSpecifier: rootMatcherFor(candidate.path),
            intentPrefixes,
          })
        );
      } catch {
        // Never fail the resolver for ArkRun call extraction.
      }
    }
  }
  const admittedTypeNames = new Set(classShapes.map((shape) => shape.className));
  if (arkRunActive) {
    for (const candidate of extractCandidates) {
      if (!/\.(tsx?|mts|cts)$/i.test(candidate.path)) continue;
      try {
        arkRunManagedNews.push(
          ...extractArkRunManagedNewsFromSource(
            candidate.path,
            candidate.content,
            admittedTypeNames
          )
        );
      } catch {
        // Never fail the resolver for managed-new extraction.
      }
    }
  }

  if (planeRootPatterns.length > 0) {
    const factoryFiles = new Set(arkOrderPlaneCalls.map((call) => call.file));
    const compiledPlaneRoots = planeRootPatterns.flatMap((pattern) => {
      try {
        return [{ pattern, re: globToRegExp(pattern) }];
      } catch {
        return [];
      }
    });
    for (const candidate of extractCandidates) {
      for (const { pattern, re } of compiledPlaneRoots) {
        if (!re.test(candidate.path)) continue;
        arkOrderRootHits.push({
          file: candidate.path,
          matchedRoot: pattern,
          hasPlaneFactory: factoryFiles.has(candidate.path),
        });
      }
    }
  }

  if (compositionRootPatterns.length > 0) {
    const factoryFiles = new Set(
      arkRunKernelCalls.filter((call) => call.kind === 'factory').map((call) => call.file)
    );
    const compiledCompRoots = compositionRootPatterns.flatMap((pattern) => {
      try {
        return [{ pattern, re: globToRegExp(pattern) }];
      } catch {
        return [];
      }
    });
    for (const candidate of extractCandidates) {
      for (const { pattern, re } of compiledCompRoots) {
        if (!re.test(candidate.path)) continue;
        arkRunCompositionRootHits.push({
          file: candidate.path,
          matchedRoot: pattern,
          hasKernelFactory: factoryFiles.has(candidate.path),
        });
      }
    }
  }

  const dependencies = [];
  for (const source of parsed.values()) {
    for (const dependency of source.dependencies) {
      const resolved = resolveOnce(dependency, source.candidate.absolute);
      if (resolved.resolverFailed) {
        completenessReasons.push({
          code: 'MODULE_RESOLUTION_FAILURE',
          file: source.candidate.path,
          message:
            `TypeScript module resolution failed for ${JSON.stringify(dependency.specifier)}` +
            ` at line ${dependency.line}.`,
        });
      }
      const namedBindings = dependency.namedBindings;
      const target = resolved.target ? parsed.get(resolved.target) : undefined;
      const staticEdge = dependency.kind === 'import' || dependency.kind === 'export';
      const targetTypeNames = new Set(target?.typeOnlyExportNames ?? []);
      const targetTypeOnlyExports = Boolean(
        target && staticEdge && target.exportsOnlyTypes && !dependency.typeOnly
      );
      const namedBindingsTypeOnly = Boolean(
        staticEdge &&
          namedBindings?.length > 0 &&
          targetTypeNames.size > 0 &&
          !target?.hasTopLevelSideEffects &&
          namedBindings.every((name) => targetTypeNames.has(name))
      );
      const portProofEligible = Boolean(
        target &&
          dependency.kind === 'import' &&
          !dependency.typeOnly &&
          !targetTypeOnlyExports &&
          !namedBindingsTypeOnly &&
          source.portProofEligible
      );
      dependencies.push({
        from: source.candidate.path,
        ...(dependency.specifier ? { specifier: dependency.specifier } : {}),
        kind: dependency.kind,
        typeOnly: dependency.typeOnly,
        line: dependency.line,
        resolution: resolved.resolution,
        ...(resolved.target ? { target: resolved.target } : {}),
        ...(namedBindings ? { namedBindings } : {}),
        ...(targetTypeOnlyExports
          ? { targetTypeOnlyExports: true }
          : {}),
        ...(source.exportsOnlyTypes ? { sourcePureTypeModule: true } : {}),
        ...(namedBindingsTypeOnly ? { namedBindingsTypeOnly: true } : {}),
        ...(portProofEligible ? { portProofEligible: true } : {}),
      });
    }
  }

  const projectPackageName = readPackageName(canonicalRoot, observeInput);
  // Canonicalization copies every fact. Release the per-file parse records and
  // the module host (closures keep them reachable) before that copy is built.
  parsed.clear();
  resolutionMemo.clear();
  host.dispose();
  return createTrustedResolvedCandidateFacts({
    schemaVersion: '1.2',
    completeness: completenessReasons.length === 0 ? 'complete' : 'partial',
    completenessReasons,
    resolverIdentity: RESOLVED_FACTS_RESOLVER_IDENTITY,
    compilerIdentity: `typescript@${ts.version ?? 'unknown'}`,
    compilerOptionsHash: compiler.compilerOptionsHash,
    tsconfigHash: compiler.tsconfigHash,
    evidenceRequirementsHash: resolvedFactsEvidenceRequirementsHash(config),
    ...(projectPackageName ? { projectPackageName } : {}),
    files,
    dependencies,
    capabilityUses,
    ambientUses,
    publishCalls,
    intentReferences,
    safetyUses,
    classShapes,
    arkRunKernelCalls,
    arkRunManagedNews,
    arkRunCompositionRootHits,
    arkRunDeclarations,
    arkOrderPlaneCalls,
    arkOrderGenericUpdates,
    arkOrderRootHits,
    arkOrderXiFieldWrites,
    arkOrderIngestWritesXi,
    arkOrderReleaseKeyCounts,
    arkOrderXiTtlKeys,
    arkOrderBudgetLeaks,
  });
}

/**
 * Per-file predicate: does an import specifier reach an ArkRun kernel root?
 * Uses real module resolution (tsconfig `paths`, package links) plus the
 * relative-glob fallback, and treats barrels that re-export a root as roots
 * (fixpoint), so `import { ark } from '@/main'` or a re-exporting index is traced.
 */
function arkRunKernelRootMatchers({ parsed, patterns, resolveTarget }) {
  const regexes = [];
  for (const pattern of patterns) {
    try {
      regexes.push(globToRegExp(pattern));
    } catch {
      // Invalid glob: the relative fallback still applies.
    }
  }
  const roots = new Set([...parsed.keys()].filter((file) => regexes.some((re) => re.test(file))));
  const targets = new Map();
  if (patterns.length > 0) {
    for (const [file, info] of parsed) {
      const bySpecifier = new Map();
      for (const dependency of info.dependencies) {
        if (!dependency.specifier || (dependency.kind !== 'import' && dependency.kind !== 'export')) {
          continue;
        }
        if (bySpecifier.has(dependency.specifier)) continue;
        const resolved = resolveTarget(info, dependency);
        if (resolved.resolution === 'resolved-project' && resolved.target) {
          bySpecifier.set(dependency.specifier, resolved.target);
        }
      }
      targets.set(file, bySpecifier);
    }
  }
  const matcherFor = (file) => {
    const relative = createArkRunKernelRootSpecifierMatcher(file, patterns);
    const bySpecifier = targets.get(file);
    return (specifier) => {
      const target = bySpecifier?.get(specifier);
      return target !== undefined ? roots.has(target) : relative(specifier);
    };
  };
  for (let changed = patterns.length > 0; changed; ) {
    changed = false;
    for (const [file, info] of parsed) {
      if (roots.has(file)) continue;
      if (reexportsArkRunKernelRoot(info.candidate.content, matcherFor(file))) {
        roots.add(file);
        changed = true;
      }
    }
  }
  return matcherFor;
}
