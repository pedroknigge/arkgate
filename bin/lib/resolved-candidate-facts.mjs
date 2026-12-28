/**
 * The single shipped TypeScript/filesystem resolver for ADR 0011 facts.
 *
 * This Tooling adapter owns discovery, nearest-tsconfig lookup, package/symlink
 * resolution, and complete in-memory source overlays. It never classifies a
 * layer or decides a rule; the generated Kernel bundle owns that verdict.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';

import { layerForRelativePath } from '../ark-layer-match.mjs';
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
  exportedLocalTypes,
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
  isReachedByInclude,
  normalize,
} from './scan-files.mjs';
import {
  loadFactsDiskCache,
  resolveFactsCachePath,
  saveFactsDiskCache,
} from './facts-disk-cache.mjs';
import { createDiskProbe } from './resolver-disk-probe.mjs';
import { createPackageAwareCaches, createResolutionScopes } from './resolver-lookup.mjs';
import { scanToolIdentity, settledBefore } from './scan-cache.mjs';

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

const isLink = (absolute) =>
  fs.lstatSync(absolute, { throwIfNoEntry: false })?.isSymbolicLink() === true;

/** A delete removes the link itself, so only the links of its directory are resolved. */
function potentialDeletePath(root, absolute, observeInput) {
  if (!isLink(absolute)) return potentialRealpath(root, absolute, observeInput);
  const directory = potentialRealpath(root, path.dirname(absolute), observeInput);
  return directory && path.join(directory, path.basename(absolute));
}

function canonicalOverlayPath(
  root,
  requested,
  fileAliases,
  directoryAliases,
  config,
  observeInput,
  deletes
) {
  const absolute = path.join(root, ...requested.split('/'));
  const real = (deletes ? potentialDeletePath : potentialRealpath)(root, absolute, observeInput);
  if (!real) return requested;
  const fileAlias = fileAliases.get(real);
  if (fileAlias) return fileAlias.relative;

  const candidates = new Set();
  const rememberCandidate = (relative) => {
    if (isReachedByInclude(relative, config.include) && !isScanExcludedRelative(relative, config)) {
      candidates.add(relative);
    }
  };
  rememberCandidate(requested);
  const realRelative = canonicalProjectPath(normalize(path.relative(root, real)));
  rememberCandidate(realRelative);
  if (candidates.has(realRelative)) return realRelative;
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
    if (!isReachedByInclude(relative, config.include) || isScanExcludedRelative(relative, config)) {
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

/** The governed files on disk and the aliases (links) that reach them. No source text. */
function discoverTree(root, config, observeInput, scopeRelatives) {
  const files = new Map();
  const directoryAliases = new Map();
  const expandedAliasDirectories = new Set();
  // The walk already resolved each file's and directory's real path; reuse it
  // instead of a second realpath.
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
              walkedRealpaths.set(absolute, real);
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
  // A file belongs to the layer of its real path; a link path stands in only when no include
  // entry reaches the real one.
  const canonicalByRealpath = new Map();
  for (const candidate of discovered) {
    if (
      !canonicalByRealpath.has(candidate.real) ||
      candidate.relative === normalize(path.relative(root, candidate.real))
    ) {
      canonicalByRealpath.set(candidate.real, candidate);
    }
  }
  const fileAliases = new Map();
  for (const candidate of discovered) {
    fileAliases.set(candidate.real, canonicalByRealpath.get(candidate.real));
    let absoluteDirectory = path.dirname(candidate.absolute);
    let relativeDirectory = path.posix.dirname(candidate.relative);
    if (relativeDirectory === '.') relativeDirectory = '';
    while (isInsideRoot(root, absoluteDirectory)) {
      if (expandedAliasDirectories.has(absoluteDirectory)) break;
      expandedAliasDirectories.add(absoluteDirectory);
      observeResolvedInput(observeInput, absoluteDirectory, 'realpath');
      const realDirectory =
        walkedRealpaths.get(absoluteDirectory) ?? fs.realpathSync(absoluteDirectory);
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
    files.set(relative, {
      path: relative,
      absolute: resolvedPath(absolute),
      real: resolvedPath(real, absolute),
    });
  }
  return { files, fileAliases, directoryAliases };
}

/**
 * One look at the governed tree, shared by every resolution of one preflight (canonical
 * paths, base, candidate). Never keep it longer than that call: it does not see later writes.
 */
export function openCandidateTree({ root, config }) {
  const canonicalRoot = fs.realpathSync(root);
  return {
    ...discoverTree(canonicalRoot, config),
    /** Module resolution of the base files, for the overlay resolution that follows it. */
    baseResolution: undefined,
  };
}

/** The tree with an in-memory overlay on it. */
function collectCandidateFiles(root, config, changes, observeInput, scopeRelatives, tree) {
  const { files: diskFiles, fileAliases, directoryAliases } =
    tree ?? discoverTree(root, config, observeInput, scopeRelatives);
  // Copies: resolution may attach source text to a candidate.
  const files = new Map([...diskFiles].map(([relative, file]) => [relative, { ...file }]));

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
      observeInput,
      change?.delete === true
    );
    if (changed.has(relative)) {
      throw new Error(`Atomic candidate overlay contains duplicate path ${relative}.`);
    }
    changed.add(relative);
    if (change?.delete === true && change.content === undefined) {
      files.delete(relative);
      canonicalChanges.push({
        path: relative,
        requestedPath: requested,
        delete: true,
        ...(isLink(path.join(root, ...requested.split('/'))) ? { link: true } : {}),
      });
      continue;
    }
    if (typeof change?.content !== 'string' || change.delete !== undefined) {
      throw new Error(`Candidate overlay for ${relative} requires content or delete: true.`);
    }
    canonicalChanges.push({ path: relative, requestedPath: requested, content: change.content });
    if (!isGovernableSourceFile(path.basename(relative))) {
      continue;
    }
    if (!isReachedByInclude(relative, config.include) || isScanExcludedRelative(relative, config)) {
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
export function canonicalizeCandidateChanges({ root, config, changes = [], tree }) {
  const canonicalRoot = fs.realpathSync(root);
  return collectCandidateFiles(
    canonicalRoot,
    config,
    changes,
    undefined,
    undefined,
    tree
  ).changes.map((change) =>
    change.delete === true
      ? { path: change.path, delete: true, ...(change.link ? { link: true } : {}) }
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

function createOverlayModuleHost(ts, root, files, changes, layers, observeInput) {
  const sys = ts.sys;
  const disk = createDiskProbe(root);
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
        const real = disk.throughLinkedParent(absolute);
        if (isInsideRoot(root, real)) deleted.add(real);
      } else if (candidate) {
        remember(absolute, candidate);
      }
    }
  }

  const inOverlay = (absolute) =>
    byAbsolute.has(absolute) || deleted.has(absolute) || virtualDirectories.has(absolute);
  // New text in an existing file changes no answer; a create or a delete does, and disk
  // cannot show it below a link (`node_modules/@x/pkg` -> `packages/pkg`).
  const changesFileSet = (changes ?? []).some(
    (change) =>
      change.delete === true ||
      !disk.fileExists(path.join(root, ...change.path.split('/')))
  );
  /** The overlay's name for a path that reaches it through a linked directory. */
  const overlayPath = (absolute) => {
    if (!changesFileSet || inOverlay(absolute)) return absolute;
    const linked = disk.throughLinkedParent(absolute);
    return inOverlay(linked) ? linked : absolute;
  };

  const fileExists = (fileName) => {
    const absolute = overlayPath(path.resolve(fileName));
    observeResolvedInput(observeInput, absolute, 'module-file');
    if (deleted.has(absolute)) return false;
    if (byAbsolute.has(absolute)) return true;
    return disk.fileExists(absolute);
  };
  const readFile = (fileName) => {
    const absolute = overlayPath(path.resolve(fileName));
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
    const absolute = overlayPath(path.resolve(directory));
    observeResolvedInput(observeInput, absolute, 'module-directory');
    if (virtualDirectories.has(absolute)) return true;
    return disk.directoryExists(absolute);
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
    const absolute = overlayPath(path.resolve(fileName));
    observeResolvedInput(observeInput, absolute, 'module-realpath');
    if (deleted.has(absolute)) return absolute;
    const candidate = byAbsolute.get(absolute);
    if (candidate) {
      const real = candidate.real ?? tryRealpath(candidate.absolute, observeInput);
      return real && isInsideRoot(root, real) ? real : candidate.absolute;
    }
    return disk.realpath(absolute, () =>
      sys?.realpath ? sys.realpath(fileName) : (tryRealpath(fileName) ?? absolute)
    );
  };

  const inProjectSource = (absolute) =>
    isInsideRoot(root, absolute) &&
    !path.relative(root, absolute).split(path.sep).includes('node_modules');

  /** Folder in the nearest `node_modules` that has the package, as TypeScript finds it. */
  const packageFolder = (name, containingFile) => {
    for (let directory = path.dirname(containingFile); ; directory = path.dirname(directory)) {
      const folder = path.join(directory, 'node_modules', name);
      if (directoryExists(folder)) return folder;
      if (path.dirname(directory) === directory) return undefined;
    }
  };

  return {
    packageFolder,
    declaredTypes: new Map(),
    /** A package manager can copy a package of the project, and not link it (`injected` in pnpm). */
    isExternal: (fileName) =>
      !inProjectSource(path.resolve(realpath(fileName))) && !/\/\.pnpm\/[^/]+@file[+:]/.test(normalize(realpath(fileName))),
    hasLayer: (relative) => relative !== undefined && layerForRelativePath(relative, layers) !== undefined,
    isProjectSource: (fileName) => inProjectSource(path.resolve(realpath(fileName))),
    /** Drop the per-file lookup tables once module resolution is finished. */
    dispose() {
      byAbsolute.clear();
      pathByAbsolute.clear();
      deleted.clear();
      virtualDirectories.clear();
      disk.dispose();
    },
    fileExists,
    readFile,
    directoryExists,
    getCurrentDirectory: () => root,
    getDirectories,
    realpath,
    useCaseSensitiveFileNames: sys?.useCaseSensitiveFileNames ?? true,
    isProjectDeclaration: (fileName) =>
      DECLARATION_FILE.test(fileName) && inProjectSource(path.resolve(realpath(fileName))),
    candidatePath(fileName) {
      const absolute = path.resolve(fileName);
      const direct = pathByAbsolute.get(absolute);
      if (direct) return direct;
      const real = realpath(absolute);
      const candidate = pathByAbsolute.get(path.resolve(real));
      if (candidate) return candidate;
      if (!inProjectSource(real)) return undefined;
      const relative = normalize(path.relative(root, real));
      if (
        !/\.[cm]?[tj]sx?$/.test(relative) ||
        relative.endsWith('.d.ts')
      ) {
        return undefined;
      }
      return canonicalProjectPath(relative);
    },
  };
}

function nearestTsconfig(root, fileName, cache, observeInput, exists) {
  // Every directory on the way up gets the same answer, so siblings stop there.
  const unanswered = [];
  let nearest;
  let directory = path.dirname(fileName);
  while (isInsideRoot(root, directory)) {
    if (cache.has(directory)) {
      nearest = cache.get(directory);
      break;
    }
    unanswered.push(directory);
    const candidate = path.join(directory, 'tsconfig.json');
    observeResolvedInput(observeInput, candidate, 'exists');
    if (exists(candidate)) {
      nearest = path.resolve(candidate);
      break;
    }
    if (directory === root) break;
    directory = path.dirname(directory);
  }
  for (const visited of unanswered) cache.set(visited, nearest);
  return nearest;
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

function compilerContext(ts, root, tsconfig, candidateFiles, observeInput, resolutionInputs = []) {
  const overlay = new Map(resolutionInputs.map((input) => [path.join(root, input.path), input]));
  const exists = (fileName) => {
    const input = overlay.get(path.resolve(fileName));
    return input ? input.delete !== true : fs.existsSync(fileName);
  };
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
        observeInput,
        exists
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
        const input = overlay.get(path.resolve(fileName));
        if (input?.delete) return undefined;
        const content = input?.content ?? fs.readFileSync(fileName, 'utf8');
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
          if (overlay.has(path.resolve(fileName))) return exists(fileName);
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
        ?? nearestTsconfig(root, resolved, nearestConfigByDirectory, observeInput, exists);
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
  const candidate = collectCandidateFiles(canonicalRoot, config, changes, observeInput);
  return compilerContext(ts, canonicalRoot, tsconfig, candidate.files, observeInput)
    .configInputPaths;
}

/** `bun:test`, `npm:x`, `https://esm.sh/x`: the runtime or the bundler gives it. */
const URL_SPECIFIER = /^[a-z][\w+.-]+:/i;
const PACKAGE_NAME = /^(?:@[^/]+\/)?[^./@#][^/]*/;
/** The declaration TypeScript looks for next to `style.css`. */
export const ASSET_DECLARATION = /\.d(\.[^./\\]+)\.ts$/i;
/** `order.service` is a module; these are not, also when the build did not write them yet. */
const ASSET_FILE =
  /\.(?:css|s[ac]ss|less|styl|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|json|html|md|txt|wasm|graphql|gql|vue|svelte)$/i;

/** What a build writes; `x.ts` is a source. */
const OUTPUT_EXT = /(?:\.d\.[cm]?ts|\.[cm]?jsx?)$/;
const TS_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts'];
const JS_EXTENSIONS = ['.js', '.jsx', '.mjs', '.cjs'];
const BUILD_FOLDER = /^(?:dist|build|out|lib)$/;
const MODULE_FORMAT = /^(?:esm|cjs|es|module|commonjs|types)$/;

/**
 * The source file that a build output of the package in `folder` comes from: `src/domain/index.ts`
 * for `dist/domain/index.js`. Undefined when no source has the name: a bundler can rename its output.
 */
function sourceOfBuilt(output, folder, subpath, host) {
  const segments = normalize(path.relative(folder, output)).split('/');
  const at = segments.findIndex((segment) => segment === 'src' || BUILD_FOLDER.test(segment));
  if (segments[0] === '..' || !BUILD_FOLDER.test(segments[at])) return undefined;
  const base = path.join(folder, ...segments.slice(0, at));
  const inBuild = segments.slice(at + 1);
  const names = [inBuild, ...(MODULE_FORMAT.test(inBuild[0]) ? [inBuild.slice(1)] : [])];
  // A build puts its declarations in a folder `types`; for `@x/lib/types` the folder is a module.
  if (DECLARATION_FILE.test(output) && subpath !== inBuild[0]) names.reverse();
  return names
    .map((name) => path.join(...name).replace(OUTPUT_EXT, ''))
    .flatMap((stem) => [
      ...[...TS_EXTENSIONS, ...JS_EXTENSIONS].map((extension) => path.join(base, 'src', stem + extension)),
      ...TS_EXTENSIONS.map((extension) => path.join(base, stem + extension)),
    ])
    .find(host.fileExists);
}

/**
 * The source behind what a specifier gives from the workspace package in `folder`. The JavaScript
 * that runs names it first: declarations often are in a folder of their own (`dist/types`).
 */
function sourceBehind([ts, specifier, containingFile, options, host, newCache], folder, others) {
  const real = host.realpath(folder);
  const subpath = specifier.replace(PACKAGE_NAME, '').split('/')[1];
  const runtime = resolveModuleFile(
    ts, specifier, containingFile, { ...options, noDtsResolution: true }, host, newCache
  );
  for (const output of [...(runtime.file ? [runtime.file] : runtime.lookups), ...others]) {
    const relative = path.relative(folder, output);
    const source = sourceOfBuilt(relative.startsWith('..') ? output : path.join(real, relative), real, subpath, host);
    if (source) return source;
  }
  return undefined;
}

/** The folder in `node_modules` of the workspace package that a bare specifier names. */
function workspaceFolder(specifier, containingFile, host) {
  const [name] = PACKAGE_NAME.exec(specifier) ?? [];
  const folder = name && host.packageFolder(name, containingFile);
  return folder && host.isProjectSource(folder) ? folder : undefined;
}

/**
 * A bare specifier without a file. A package folder in `node_modules` that is a link into the
 * project is a workspace package. When it names a file that the build did not write yet, `source` is
 * the file it is built from. `unbuilt` is true when no source has its name and the folder does not
 * exist (`dist`); in a folder that exists, the file is only missing, as for a relative import. An
 * asset (`@x/ui/style.css`, `?raw`) is no module, built or not.
 */
function resolveMissingPackage(lookup, lookups) {
  const [, specifier, containingFile, , host] = lookup;
  const [name] = PACKAGE_NAME.exec(specifier) ?? [];
  const folder = name && host.packageFolder(name, containingFile);
  if (!folder || !host.isProjectSource(folder)) {
    return { external: Boolean(folder) || isBuiltin(specifier) || URL_SPECIFIER.test(specifier) };
  }
  const inFolder = `${normalize(folder)}/`;
  const tried = lookups
    .map(normalize)
    .filter((lookup) => lookup.startsWith(inFolder))
    .map((lookup) => lookup.slice(inFolder.length));
  const isAsset = tried.some((file) => {
    const named = file.replace(ASSET_DECLARATION, '$1');
    return named !== file && (ASSET_FILE.test(named) || host.fileExists(path.join(folder, named)));
  });
  const real = host.realpath(folder);
  if (isAsset || specifier.includes('?')) {
    const asset = path.join(real, specifier.slice(name.length));
    return { external: false, asset: normalize(path.relative(host.getCurrentDirectory(), asset)) };
  }
  const file = tried.find((candidate) => /\.[cm]?js$/.test(candidate));
  if (!file) return { external: false };
  const source = sourceBehind(lookup, folder, tried.map((candidate) => path.join(folder, candidate)));
  if (source) return { external: false, source };
  const unbuilt = !host.directoryExists(path.join(real, path.dirname(file)));
  return { external: false, ...(unbuilt ? { unbuilt } : {}) };
}

/** What ark-check still looks for after TypeScript found nothing for a relative specifier. */
export function relativeFallbackCandidates(specifier, containingFile) {
  const base = path.resolve(path.dirname(containingFile), specifier);
  return [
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
}

const DECLARATION_FILE = /\.d\.[cm]?ts$/;

function resolveRelativeFallback(specifier, containingFile, host) {
  if (!specifier.startsWith('.')) return undefined;
  return relativeFallbackCandidates(specifier, containingFile).find((candidate) =>
    host.fileExists(candidate)
  );
}

/** The file on disk (or in the overlay) that a specifier names, before it is mapped to the project. */
function resolveModuleFile(ts, specifier, containingFile, options, host, newCache) {
  let result;
  let resolverFailed = false;
  try {
    result = ts.resolveModuleName(
      specifier,
      containingFile,
      options,
      host,
      newCache?.()
    );
  } catch {
    resolverFailed = true;
  }
  const resolvedModule = result?.resolvedModule;
  return {
    /** Every path that TypeScript tried, in its order. */
    lookups: result?.failedLookupLocations ?? [],
    file:
      resolvedModule?.resolvedFileName ?? resolveRelativeFallback(specifier, containingFile, host),
    throughPackage: resolvedModule?.isExternalLibraryImport === true,
    resolverFailed,
  };
}

/**
 * TypeScript stops at `leg.d.ts`; the program runs the `leg.js` beside it, or what `main`
 * names. That module is found by asking again without declaration files.
 */
function resolveDescribedModule(ts, specifier, containingFile, options, host, newCache) {
  const runtimeHost = {
    ...host,
    fileExists: (fileName) => !DECLARATION_FILE.test(fileName) && host.fileExists(fileName),
  };
  const { file } = resolveModuleFile(ts, specifier, containingFile, options, runtimeHost, newCache);
  return file && host.candidatePath(file);
}

/**
 * Names that only the declaration exports are types: the module it describes has no such value. One
 * parse for each file: a generated client can have megabytes of declarations and many importers.
 */
function declaredTypeNames(ts, declaration, host) {
  let names = host.declaredTypes.get(declaration);
  if (!names) {
    const text = String(host.readFile(declaration));
    const sourceFile = ts.createSourceFile(declaration, text, ts.ScriptTarget.Latest);
    names = new Set([...typeOnlyExportNames(ts, sourceFile), ...exportedLocalTypes(ts, sourceFile)]);
    host.declaredTypes.set(declaration, names);
  }
  return names;
}

/**
 * The project path of the module behind `file`: for the build output of a workspace package, its
 * source. JavaScript without a declaration in a folder that a layer owns can be written by hand: it
 * is judged as itself. A bundle with declarations and a name that no source has gives no edge.
 */
function projectModule(lookup, file, host) {
  const [, specifier, containingFile] = lookup;
  const declaration = host.isProjectDeclaration(file);
  const named = host.candidatePath(file);
  const own = (declaration && resolveDescribedModule(...lookup)) || named;
  const folder = workspaceFolder(specifier, containingFile, host);
  if (!folder || (!declaration && host.hasLayer(own))) return own;
  const behind = sourceBehind(lookup, folder, declaration ? [file] : []);
  const source = behind && host.candidatePath(behind);
  if (source) return host.hasLayer(source) || !host.hasLayer(named) ? source : named;
  const inPackage = path.relative(host.realpath(folder), host.realpath(file)).split(path.sep);
  return declaration && inPackage.some((segment) => BUILD_FOLDER.test(segment)) ? named : own;
}

function resolveDependency(ts, dependency, containingFile, options, host, newCache) {
  if (!dependency.specifier) return { resolution: 'dynamic' };
  const lookup = [ts, dependency.specifier, containingFile, options, host, newCache];
  const { file, lookups, resolverFailed } = resolveModuleFile(...lookup);
  if (!file) {
    const { external, source } = resolveMissingPackage(lookup, lookups);
    const target = source && host.candidatePath(source);
    const resolution = target ? { resolution: 'resolved-project', target } : { resolution: 'unresolved', external };
    return { ...resolution, resolverFailed };
  }
  const declaration = host.isProjectDeclaration(file);
  const target = projectModule(lookup, file, host);
  if (!target) {
    return { resolution: 'resolved-external', external: host.isExternal(file), resolverFailed };
  }
  return {
    resolution: 'resolved-project',
    target,
    ...(declaration ? { declaredTypes: declaredTypeNames(ts, file, host) } : {}),
    resolverFailed,
  };
}

/**
 * The module resolution of `resolveCandidateFacts` for single specifiers, without a look at
 * the governed tree. `present` files count as written. It sees no later change on disk:
 * open one per verdict or per pass.
 */
export function openSpecifierResolver({ root, ts, tsconfig, present = [], layers = [] }) {
  const canonicalRoot = fs.realpathSync.native(root);
  const compiler = compilerContext(ts, canonicalRoot, tsconfig, []);
  const host = createOverlayModuleHost(
    ts,
    canonicalRoot,
    [],
    present.map((relative) => ({ path: relative, content: '' })),
    layers
  );
  const lookupCache = createPackageAwareCaches(ts, host);
  const resolutionScope = createResolutionScopes(ts, canonicalRoot, host);
  const memo = new Map();
  return {
    root: canonicalRoot,
    /** Why the compiler options may be incomplete (a tsconfig that cannot be read). */
    reasons: compiler.reasons,
    optionsFor: compiler.optionsFor,
    fileExists: host.fileExists,
    directoryExists: host.directoryExists,
    /**
     * `target` is the project path of the edge; `file` is what the specifier names. `asset` is a
     * file of a workspace package that is no module, `external` true for no code of the project,
     * `unbuilt` true for a file that only a build of a workspace package writes.
     */
    resolve(specifier, containingFile) {
      const options = compiler.optionsFor(containingFile);
      const scope = resolutionScope(specifier, path.dirname(containingFile), options);
      const key = `${compiler.optionsKeyFor(containingFile)}\0${scope}\0${specifier}`;
      let resolved = memo.get(key);
      if (!resolved) {
        const lookup = [ts, specifier, containingFile, options, host, lookupCache];
        const found = resolveModuleFile(...lookup);
        const missing = found.file
          ? { external: host.isExternal(found.file) }
          : resolveMissingPackage(lookup, found.lookups);
        const file = found.file ?? missing.source;
        const throughPackage = found.throughPackage || missing.source !== undefined;
        resolved = {
          external: missing.external,
          asset: missing.asset,
          ...(missing.unbuilt ? { unbuilt: true } : {}),
          ...(file && {
            file,
            throughPackage,
            target: found.file ? projectModule(lookup, file, host) : host.candidatePath(file),
            real: host.realpath(file),
          }),
        };
        memo.set(key, resolved);
      }
      return resolved;
    },
    /** Every path TypeScript tried for a specifier it did not find, in its order. */
    lookups(specifier, containingFile) {
      try {
        return (
          ts.resolveModuleName(specifier, containingFile, compiler.optionsFor(containingFile), host)
            .failedLookupLocations ?? []
        );
      } catch {
        return [];
      }
    },
  };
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

/**
 * Forbidden entries whose every path segment is written somewhere in the file.
 *
 * Any symbol-aware match spells the whole entry with identifiers or static string
 * keys, through `globalThis`, an alias, or a destructuring pattern alike. A type
 * reference (`x: Date`) is never one of them. An empty result therefore proves the
 * per-file checker would find nothing; a non-empty one only says it must run.
 */
function createForbiddenNameScan(ts, forbiddenEntries) {
  const missing = forbiddenEntries.map((entry) => new Set(entry.split('.')));
  // One static key may spell several segments: `globalThis['Date.now']`.
  const fragments = new Map();
  for (const entry of forbiddenEntries) {
    const segments = entry.split('.');
    for (let start = 0; start < segments.length; start += 1) {
      for (let end = start + 1; end <= segments.length; end += 1) {
        const spelled = segments.slice(start, end);
        fragments.set(spelled.join('.'), spelled);
      }
    }
  }
  let possible = false;
  return {
    note(node) {
      const spelled = possible ? undefined : fragments.get(node.text);
      if (!spelled || ts.isTypeReferenceNode(node.parent)) return;
      fragments.delete(node.text);
      for (const entry of missing) {
        for (const segment of spelled) entry.delete(segment);
        if (entry.size === 0) possible = true;
      }
    },
    mayMatch: () => possible,
  };
}

/**
 * Every per-file fact read off plain syntax, from one walk of the parsed file. The walk also
 * sets each `parent`, so the parser does not walk the tree a second time for them: a look at
 * the parent of a node is good for the visited node and what is above it, not for what is below.
 */
function collectSyntaxFacts(ts, sourceFile, relativePath, source, config, forbiddenGlobals) {
  const publishCalls = [];
  const intentReferences = [];
  const syntaxSafetyUses = [];
  const moduleNodes = [];
  const forbiddenNames = createForbiddenNameScan(ts, forbiddenGlobals);
  const factoryBindings = arkInMemoryFactoryBindings(ts, sourceFile);
  const lineAt = (node) => lineOf(sourceFile, node.getStart(sourceFile));

  const visitCall = (node) => {
    moduleNodes.push(node);
    if (isPublishCall(ts, node)) {
      const firstArg = node.arguments[0];
      publishCalls.push({
        file: relativePath,
        line: lineAt(node),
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
    const factory = inMemoryDefaultsFactoryCall(ts, node, factoryBindings);
    if (factory) {
      syntaxSafetyUses.push({
        file: relativePath,
        line: lineAt(node),
        kind: 'in-memory-store',
        symbol: `${factory.imported} defaults`,
      });
    }
  };

  // An explicit stack: a generated file can hold thousands of nested `a + b + …` nodes.
  const pending = [sourceFile];
  const children = [];
  const visit = (node) => {
    if (ts.isIdentifier(node)) {
      forbiddenNames.note(node);
      return;
    }
    if (ts.isStringLiteralLike(node)) {
      forbiddenNames.note(node);
      if (declaredIntent(node.text, config) && isDeclaredIntentSite(ts, node)) {
        intentReferences.push({ file: relativePath, line: lineAt(node), intent: node.text });
      }
      return;
    }
    if (ts.isCallExpression(node)) {
      visitCall(node);
    } else if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
      if (node.type?.kind === ts.SyntaxKind.AnyKeyword) {
        syntaxSafetyUses.push({ file: relativePath, line: lineAt(node), kind: 'any-cast' });
      }
    } else if (ts.isImportDeclaration(node)) {
      moduleNodes.push(node);
      for (const { element, imported } of arkInMemoryStoreImports(ts, node)) {
        syntaxSafetyUses.push({
          file: relativePath,
          line: lineAt(element),
          kind: 'in-memory-store',
          symbol: imported,
        });
      }
    } else if (ts.isExportDeclaration(node) || ts.isImportEqualsDeclaration(node)) {
      moduleNodes.push(node);
    }
    ts.forEachChild(node, (child) => {
      child.parent = node;
      children.push(child);
    });
    while (children.length > 0) pending.push(children.pop());
  };
  while (pending.length > 0) visit(pending.pop());

  const semanticDependencies = extractSemanticDependencies(ts, sourceFile, moduleNodes);
  return {
    semanticDependencies,
    mayUseForbiddenGlobal: forbiddenNames.mayMatch(),
    publishCalls,
    intentReferences,
    safetyUses: [
      ...tsSuppressionPositions(sourceFile, source).map((position) => ({
        file: relativePath,
        line: lineOf(sourceFile, position),
        kind: 'ts-suppression',
      })),
      ...semanticDependencies
        .filter((dependency) => dependency.unresolved)
        .map((dependency) => ({
          file: relativePath,
          line: dependency.line,
          kind: dependency.kind === 'require' ? 'dynamic-require' : 'dynamic-import',
        })),
      ...syntaxSafetyUses,
    ],
  };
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

/** A host may kill a write hook during a cold parse; saved progress lets the next one finish. */
const SAVE_PROGRESS_MS = 8000;

const SOURCE_READ_FAILURE = Symbol('ark.sourceReadFailure');

/**
 * Share per-file parse results between resolutions of one config (a base tree and its
 * overlay candidate). Pass the same object to both calls; its records are dropped when
 * the policy asks for other evidence. The base call reads and writes the disk cache.
 */
export function createResolverIngestCache(config) {
  return {
    evidenceHash: config ? resolvedFactsEvidenceRequirementsHash(config) : undefined,
    records: new Map(),
  };
}

/** Identity of a source text. The public `contentHash` is 32 bits, so a rewrite can match it. */
function sourceIdentity(content) {
  return createHash('sha256').update(content).digest('hex').slice(0, 32);
}

/** Zero times match no file: a source written during this run is read again by the next one. */
function sourceTimes(absolute, startedAtMs) {
  try {
    const stat = fs.statSync(absolute);
    const settled = settledBefore(stat, startedAtMs);
    return {
      mtimeMs: settled ? stat.mtimeMs : 0,
      ctimeMs: settled ? stat.ctimeMs : 0,
      size: stat.size,
      ino: stat.ino,
    };
  } catch {
    return { mtimeMs: 0, ctimeMs: 0, size: 0, ino: 0 };
  }
}

/**
 * Base answers an overlay may reuse. Module resolution asks which files exist, never what
 * a source says, so new text in existing sources changes no answer. Any create or delete
 * can change one, and resolves the whole candidate again.
 */
function overlayResolution(tree, compiler, changes) {
  const base = tree?.baseResolution;
  if (!base || base.tsconfigHash !== compiler.tsconfigHash) return undefined;
  return changes.every((change) => change.delete !== true && tree.files.has(change.path))
    ? base.answers
    : undefined;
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
  tree,
  /** tsconfig / package.json texts to resolve with, in the shape of `changes`. */
  resolutionInputs = [],
  noCache = false,
  cacheDir,
}) {
  if (!ts?.createSourceFile || !ts?.resolveModuleName) {
    return unavailableFacts(config, ts, 'No API-compatible TypeScript resolver is available.');
  }

  const startedAtMs = Date.now();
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
      tree
    );
    candidateFiles = candidate.files;
    canonicalChanges = candidate.changes;
    compiler = compilerContext(ts, canonicalRoot, tsconfig, candidateFiles, observeInput, resolutionInputs);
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
    [...canonicalChanges, ...resolutionInputs],
    config.layers,
    observeInput
  );
  // This run's host never changes, so each (tsconfig, scope, specifier) resolves
  // once instead of once per importing file. Only the small verdict is kept.
  const resolutionMemo =
    (resolutionInputs.length === 0 ? overlayResolution(tree, compiler, canonicalChanges) : undefined) ?? new Map();
  const lookupCache = createPackageAwareCaches(ts, host);
  const resolutionScope = createResolutionScopes(ts, canonicalRoot, host);
  const importers = new Map();
  const importerContext = (containingFile) => {
    let context = importers.get(containingFile);
    if (!context) {
      context = {
        directory: path.dirname(containingFile),
        options: compiler.optionsFor(containingFile),
        optionsKey: compiler.optionsKeyFor(containingFile),
      };
      importers.set(containingFile, context);
    }
    return context;
  };
  const resolveOnce = (dependency, containingFile) => {
    if (!dependency.specifier) return resolveDependency(ts, dependency, containingFile, {}, host);
    const { directory, options, optionsKey } = importerContext(containingFile);
    const scope = resolutionScope(dependency.specifier, directory, options);
    const key = `${optionsKey}\0${scope}\0${dependency.specifier}`;
    let resolved = resolutionMemo.get(key);
    if (!resolved) {
      resolved = resolveDependency(
        ts,
        dependency,
        containingFile,
        options,
        host,
        lookupCache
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

  // No fact comes from a JSDoc comment. A new extractor that reads one must change this:
  // with `ParseNone` a `@type` or `@import` tag is not in the tree. Older hosts have no option.
  const sourceFileOptions = ts.JSDocParsingMode
    ? {
        languageVersion: ts.ScriptTarget.Latest,
        jsDocParsingMode: ts.JSDocParsingMode.ParseNone,
      }
    : ts.ScriptTarget.Latest;
  const seedPathSet = new Set(candidateFiles.map((file) => file.path));
  const ingestFresh = (candidate, fullExtract, content) => {
    const contentHash = deterministicHash(content);
    // Keep the text only when a later pass re-reads it (ArkRun kernel calls, kernel-root
    // barrels and managed-new facts).
    if (arkRunActive && candidate.content === undefined) candidate.content = content;
    const sourceFile = ts.createSourceFile(
      candidate.absolute,
      content,
      sourceFileOptions,
      !fullExtract,
      ts.getScriptKindFromFileName?.(candidate.absolute)
    );
    const parseDiagnosticCount = sourceFile.parseDiagnostics?.length ?? 0;
    const exportsOnlyTypes = sourceFileExportsOnlyTypes(ts, sourceFile);
    const typeNames = typeOnlyExportNames(ts, sourceFile);
    const hasTopLevelSideEffects = sourceFileHasTopLevelSideEffects(ts, sourceFile);
    const syntax = fullExtract
      ? collectSyntaxFacts(ts, sourceFile, candidate.path, content, config, forbiddenGlobals)
      : { semanticDependencies: extractSemanticDependencies(ts, sourceFile) };
    const { semanticDependencies } = syntax;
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
      contentHash,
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
    const forbiddenUses = syntax.mayUseForbiddenGlobal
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
        symbol: use.throughGlobalThis ? `globalThis.${use.name}` : use.name,
      }))
    );
    publishCalls.push(...syntax.publishCalls);
    intentReferences.push(...syntax.intentReferences);
    safetyUses.push(...syntax.safetyUses);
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
            ...extractArkRunDeclarationsFromSource(candidate.path, content, { ts, sourceFile })
          );
        } catch {
          // Never fail the resolver for ArkRun declaration extraction.
        }
      }
      if (arkOrderActive) {
        try {
          arkOrderPlaneCalls.push(
            ...extractArkOrderPlaneCallsFromSource(candidate.path, content, { ts, sourceFile })
          );
        } catch {
          // Never fail the resolver for ArkOrder factory extraction.
        }
        try {
          arkOrderGenericUpdates.push(
            ...extractArkOrderGenericUpdatesFromSource(candidate.path, content, {
              planeRoots: planeRootPatterns,
              ts,
              sourceFile,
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
            ...extractArkOrderIngestWritesXiFromSource(candidate.path, content, { ts, sourceFile })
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
  const evidenceHash = resolvedFactsEvidenceRequirementsHash(config);
  if (ingestCache) {
    if (ingestCache.evidenceHash !== evidenceHash) ingestCache.records.clear();
    ingestCache.evidenceHash = evidenceHash;
  }
  const isBase = changes.length === 0 && resolutionInputs.length === 0 && !scoped;
  const diskCachePath =
    isBase && !noCache && process.env.ARK_NO_CACHE !== '1'
      ? resolveFactsCachePath(canonicalRoot, cacheDir)
      : null;
  const diskCache = diskCachePath
    ? {
        cachePath: diskCachePath,
        arkgateVersion: scanToolIdentity(),
        evidenceHash,
        compilerOptionsHash: compiler.compilerOptionsHash,
        tsconfigHash: compiler.tsconfigHash,
        typescriptVersion: String(ts?.version ?? 'unknown'),
      }
    : null;
  let records = ingestCache?.records;
  if (diskCache && !records?.size) {
    const stored = loadFactsDiskCache(diskCache);
    if (ingestCache) ingestCache.records = stored;
    records = stored;
  }
  let updatedRecords = 0;
  // A rewrite costs as much as some hundred parses: let a few edits wait for more.
  const isWorthSaving = () => updatedRecords > 0 && updatedRecords * 200 >= records.size;

  const replay = (candidate, cached) => {
    parsed.set(candidate.path, { ...cached.parsed, candidate });
    for (const name of accumulatorNames) {
      const slice = cached.slices[name];
      if (slice) accumulators[name].push(...slice);
    }
  };

  const ingest = (candidate, fullExtract) => {
    if (!records || !fullExtract || typeof candidate.content === 'string') {
      ingestFresh(candidate, fullExtract, readCandidateSource(candidate, observeInput));
      return;
    }
    const cached = records.get(candidate.path);
    const times = sourceTimes(candidate.absolute, startedAtMs);
    const sameTimes =
      cached !== undefined &&
      cached.mtimeMs === times.mtimeMs &&
      cached.ctimeMs === times.ctimeMs &&
      cached.size === times.size &&
      cached.ino === times.ino;
    if (sameTimes && times.mtimeMs !== 0 && !arkRunActive) {
      replay(candidate, cached);
      return;
    }
    const content = readCandidateSource(candidate, observeInput);
    const textHash = sourceIdentity(content);
    if (cached?.textHash === textHash) {
      if (arkRunActive) candidate.content = content;
      replay(candidate, cached);
      if (!sameTimes) {
        records.set(candidate.path, { ...cached, ...times });
        updatedRecords += 1;
      }
      return;
    }
    const before = accumulatorNames.map((name) => accumulators[name].length);
    ingestFresh(candidate, fullExtract, content);
    const slices = {};
    accumulatorNames.forEach((name, index) => {
      if (accumulators[name].length > before[index]) {
        slices[name] = accumulators[name].slice(before[index]);
      }
    });
    const { candidate: _candidate, ...parsedFacts } = parsed.get(candidate.path);
    records.set(candidate.path, { ...times, textHash, parsed: parsedFacts, slices });
    updatedRecords += 1;
  };

  try {
    let savedAtMs = startedAtMs;
    for (const candidate of candidateFiles) {
      ingest(candidate, true);
      if (!diskCache || !isWorthSaving()) continue;
      if (Date.now() - savedAtMs < SAVE_PROGRESS_MS) continue;
      saveFactsDiskCache({ ...diskCache, records });
      savedAtMs = Date.now();
    }
  } catch (error) {
    // Same outcome as the former eager read inside the discovery try-block.
    if (error?.[SOURCE_READ_FAILURE] !== true) throw error;
    return unavailableFacts(config, ts, error.message);
  }

  if (diskCache) {
    for (const file of records.keys()) {
      if (parsed.has(file)) continue;
      records.delete(file);
      updatedRecords += 1;
    }
    if (isWorthSaving()) saveFactsDiskCache({ ...diskCache, records });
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
      ts,
      parsed,
      patterns: kernelRootPatterns,
      resolveTarget: (file, dependency) => resolveOnce(dependency, file.candidate.absolute),
    });
    const intentPrefixes = arkRunEffectiveIntentPrefixes(config);
    // `new X()` counts for each class name of the project, unless the file proves another class.
    const ownTypes = new Set(classShapes.map(({ file, className }) => `${file}\0${className}`));
    const projectTypeNames = new Set(classShapes.map(({ className }) => className));
    for (const candidate of extractCandidates) {
      if (!/\.(tsx?|mts|cts)$/i.test(candidate.path)) continue;
      try {
        arkRunKernelCalls.push(
          ...extractArkRunKernelCallsFromSource(candidate.path, candidate.content, {
            isKernelRootSpecifier: rootMatcherFor(candidate.path),
            intentPrefixes,
            ts,
          })
        );
      } catch {
        // Never fail the resolver for ArkRun call extraction.
      }
      if (!/\bnew\b/.test(candidate.content)) continue;
      try {
        arkRunManagedNews.push(
          ...extractArkRunManagedNewsFromSource(
            candidate.path,
            candidate.content,
            projectTypeNames,
            {
              ts,
              scope: {
                isOwnType: (name) => ownTypes.has(`${candidate.path}\0${name}`),
                isExternalModule: (specifier) =>
                  resolveOnce({ specifier }, candidate.absolute).external === true,
              },
            }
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
      // TypeScript erases an import of a declared type, so what the JavaScript does does not count.
      const isErased = !/\.[cm]?jsx?$/.test(source.candidate.path);
      const isTypeOfTarget = (name) =>
        (isErased && resolved.declaredTypes?.has(name)) ||
        (!target?.hasTopLevelSideEffects && target?.typeOnlyExportNames.includes(name));
      const targetTypeOnlyExports = Boolean(
        target && staticEdge && target.exportsOnlyTypes && !dependency.typeOnly
      );
      const namedBindingsTypeOnly = Boolean(
        staticEdge &&
          namedBindings?.length > 0 &&
          namedBindings.every(isTypeOfTarget)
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
  if (tree && isBase) {
    tree.baseResolution = { tsconfigHash: compiler.tsconfigHash, answers: resolutionMemo };
  } else resolutionMemo.clear();
  importers.clear();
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
function arkRunKernelRootMatchers({ ts, parsed, patterns, resolveTarget }) {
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
      const isRoot = matcherFor(file);
      const namesRoot = info.dependencies.some(({ specifier }) => specifier && isRoot(specifier));
      if (!namesRoot) continue;
      if (reexportsArkRunKernelRoot(info.candidate.content, isRoot, { ts, file })) {
        roots.add(file);
        changed = true;
      }
    }
  }
  return matcherFor;
}
