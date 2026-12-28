/**
 * Governed source file walk / collection for ark-check.
 * Extracted from ark-check entry (R3).
 */
import fs from 'node:fs';
import path from 'node:path';
import { isScanExcludedRelative, isSkippedSourceDir } from '../ark-shared.mjs';

export { isSkippedSourceDir };

const SOURCE_FILE_NAME = /\.[cm]?[tj]sx?$/;

/** Unit/e2e test files are not architecture surface — agents and Nest put them next
 *  to production code (*.spec.ts). Counting them as ungoverned forces false
 *  CONFIG_UNCLASSIFIED_FILES under --strict-config on every starter. */
const TEST_FILE_NAME =
  /(^test(?:[-_.]).*|\.(spec|test)(?:-d)?\.)(tsx?|jsx?|mjsx?|cjsx?|mts|cts)$/i;

export function isGovernableSourceFile(name) {
  return SOURCE_FILE_NAME.test(name) && !name.endsWith('.d.ts') && !TEST_FILE_NAME.test(name);
}

function isInsideRoot(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel));
}

/**
 * Return `value` flattened. V8 keeps path.join / concatenation results as rope
 * strings (a tree of segment objects); the per-file syscalls of the generic walk
 * branch flattened them as a side effect. Without it, every retained path kept its
 * rope alive and a 20k-file walk peaked ~70 MB higher. ToNumber flattens in place.
 */
function flatString(value) {
  void Number(value);
  return value;
}

/**
 * Walk source files while treating symlinks explicitly.
 *
 * When `root` is provided, every resolved file/directory must stay inside it.
 * Internal symlinks are followed once (TypeScript follows them too) and last, so code
 * that is reachable by its real path keeps that path and its layer. Escaping links
 * fail closed instead of reading arbitrary filesystem paths.
 */
export function walk(dir, files = [], options = {}) {
  return walkRealPathsFirst([dir], files, options);
}

function walkRealPathsFirst(entries, files, options) {
  if (options.root) options.observeInput?.(path.resolve(options.root), 'realpath');
  const state = {
    lexicalRoot: options.root,
    root: options.root ? fs.realpathSync(options.root) : undefined,
    visitedDirectories: new Set(),
    visitedFiles: new Set(),
    droppedFiles: [],
    deferredLinks: [],
    keeps: options.keeps,
    onDirectory: options.onDirectory,
    onFile: options.onFile,
    observeInput: options.observeInput,
  };
  for (const entry of entries) walkEntry(entry, files, state);
  const links = state.deferredLinks;
  state.deferredLinks = undefined;
  for (const link of links) {
    reopenDroppedDirectories(state);
    walkEntry(link, files, state);
  }
  return files;
}

/**
 * A file that one path excludes can still be governed by another path. Between two links only:
 * within one link the visited directories are the protection against a cycle.
 */
function reopenDroppedDirectories(state) {
  for (const real of state.droppedFiles.splice(0)) {
    let directory = path.dirname(real);
    while (state.visitedDirectories.delete(directory)) directory = path.dirname(directory);
  }
}

/** A file belongs to the first path that governs it. */
function claimFile(file, real, files, state) {
  if (state.visitedFiles.has(real)) return;
  if (state.keeps && !state.keeps(file)) {
    state.droppedFiles.push(real);
    return;
  }
  state.visitedFiles.add(real);
  state.onFile?.(file, real);
  files.push(file);
}

function walkEntry(dir, files, state) {
  state.observeInput?.(path.resolve(dir), 'lstat');
  const lstat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!lstat) return;
  state.observeInput?.(path.resolve(dir), 'realpath');
  let resolved;
  try {
    resolved = fs.realpathSync(dir);
  } catch (error) {
    // A link to nothing holds no source: an editor's lock file, or a target not created yet.
    if (error.code === 'ENOENT' && lstat.isSymbolicLink()) return;
    throw error;
  }
  if (state.root && !isInsideRoot(state.root, resolved)) {
    throw new Error(
      `Refusing to scan symlink outside project root: ${dir} -> ${resolved}`
    );
  }
  if (state.deferredLinks && !isRealSpelling(dir, resolved, lstat, state)) {
    state.deferredLinks.push(dir);
    return;
  }
  if (lstat.isSymbolicLink()) state.observeInput?.(path.resolve(dir), 'stat');
  const stat = lstat.isSymbolicLink()
    ? fs.statSync(dir, { throwIfNoEntry: false })
    : lstat;
  if (!stat) return;
  // An `include` entry may be a single file (e.g. a root-level "middleware.ts"),
  // not just a directory — govern it directly instead of trying to scandir it
  // (which threw ENOTDIR). The extension filter still applies.
  if (stat.isFile()) {
    if (isGovernableSourceFile(path.basename(dir))) claimFile(dir, resolved, files, state);
    return;
  }
  if (stat.isDirectory()) walkDirectory(dir, resolved, files, state);
}

/** False for a link and for an include entry below a linked directory. */
function isRealSpelling(entry, resolved, lstat, state) {
  if (lstat.isSymbolicLink()) return false;
  if (!state.root) return true;
  return resolved === path.join(state.root, path.relative(state.lexicalRoot, entry));
}

/**
 * Real path of a non-link entry inside an already-resolved directory: that
 * directory's real path plus the entry name (which has no separator). Same result
 * as an lstat + realpath of the entry, without the syscalls.
 */
function entryRealpath(resolvedDirectory, name) {
  return flatString(
    resolvedDirectory.endsWith(path.sep)
      ? `${resolvedDirectory}${name}`
      : `${resolvedDirectory}${path.sep}${name}`
  );
}

function walkDirectory(dir, resolved, files, state) {
  state.onDirectory?.(dir, resolved);
  if (state.visitedDirectories.has(resolved)) return;
  state.visitedDirectories.add(resolved);
  state.observeInput?.(path.resolve(dir), 'directory');
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (isSkippedSourceDir(entry.name)) continue;
      state.observeInput?.(path.resolve(full), 'lstat');
      state.observeInput?.(path.resolve(full), 'realpath');
      walkDirectory(full, entryRealpath(resolved, entry.name), files, state);
    } else if (entry.isSymbolicLink()) {
      if (isSkippedSourceDir(entry.name)) continue;
      if (state.deferredLinks) state.deferredLinks.push(full);
      else walkEntry(full, files, state);
    } else if (entry.isFile()) {
      if (!isGovernableSourceFile(entry.name)) continue;
      state.observeInput?.(path.resolve(full), 'lstat');
      state.observeInput?.(path.resolve(full), 'realpath');
      claimFile(flatString(full), entryRealpath(resolved, entry.name), files, state);
    } else if (isGovernableSourceFile(entry.name)) {
      walkEntry(full, files, state);
    }
  }
}

/**
 * Path-only form of the include walk: an include entry reaches the path, and no folder below that
 * entry is one the walk skips. An entry that itself names a skipped folder opts into it.
 */
export function isReachedByInclude(relativePath, include) {
  return (include ?? []).some((entry) => {
    const includeRoot = path.posix.normalize(String(entry).replace(/\\/g, '/')).replace(/\/$/, '');
    if (relativePath === includeRoot) return true;
    if (includeRoot !== '.' && !relativePath.startsWith(`${includeRoot}/`)) return false;
    const below = includeRoot === '.' ? relativePath : relativePath.slice(includeRoot.length + 1);
    return !below.split('/').slice(0, -1).some(isSkippedSourceDir);
  });
}

function portableRelative(relativePath) {
  return normalize(String(relativePath || ''))
    .replace(/^\.\//, '')
    .replace(/\\/g, '/');
}

/** True when the contract would govern a file at this path; the file need not exist. */
export function isGovernedLocation(relativePath, config) {
  const rel = portableRelative(relativePath);
  if (!rel || !isGovernableSourceFile(path.basename(rel))) return false;
  return isReachedByInclude(rel, config?.include) && !isScanExcludedRelative(rel, config);
}

/** Path-only governed check — no tree walk. Matches `collectGovernedFiles` membership. */
export function isGovernedSourcePath(root, relativePath, config) {
  if (!isGovernedLocation(relativePath, config)) return false;
  return fs.existsSync(path.join(root, ...portableRelative(relativePath).split('/')));
}

/** Map diff paths to absolute governed files without walking the include tree. */
export function governedFilesFromRelativePaths(root, relativePaths, config) {
  const out = [];
  const seen = new Set();
  for (const raw of relativePaths ?? []) {
    const rel = portableRelative(raw);
    if (!rel || seen.has(rel) || !isGovernedSourcePath(root, rel, config)) continue;
    seen.add(rel);
    out.push(path.resolve(root, ...rel.split('/')));
  }
  return out;
}

/** Walk include roots without codegen / config.exclude files (universal scan filter). */
export function collectGovernedFiles(root, config, options = {}) {
  return walkRealPathsFirst(
    (config.include ?? []).map((entry) => path.join(root, entry)),
    [],
    {
      ...options,
      root,
      keeps: (file) => !isScanExcludedRelative(normalize(path.relative(root, file)), config),
    }
  );
}

/**
 * True when the include walk can meet a link: an include entry below one, or a link to a folder or
 * to a source file. It lists folders only, so a tree without links costs much less than a walk.
 */
export function governedTreeHasLinks(root, config) {
  const realRoot = fs.realpathSync(root);
  const pending = [];
  for (const entry of config.include ?? []) {
    const absolute = path.join(realRoot, entry);
    const stat = fs.statSync(absolute, { throwIfNoEntry: false });
    if (stat && fs.realpathSync(absolute) !== path.resolve(absolute)) return true;
    if (stat?.isDirectory()) pending.push(absolute);
  }
  while (pending.length > 0) {
    const directory = pending.pop();
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (isSkippedSourceDir(entry.name)) continue;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) pending.push(full);
      else if (
        entry.isSymbolicLink() &&
        (isGovernableSourceFile(entry.name) ||
          fs.statSync(full, { throwIfNoEntry: false })?.isDirectory())
      ) {
        return true;
      }
    }
  }
  return false;
}

export function normalize(value) {
  return value.split(path.sep).join('/');
}

/**
 * Default ceiling for `countUngovernedSourceFiles`. The caller needs "does this tree
 * hold source at all", not a census, so stopping early keeps the probe off the hot path.
 */
export const UNGOVERNED_PROBE_CAP = 200;

/** Tooling configs (vite.config.ts, eslint.config.js …) are not the product source a contract governs. */
const TOOLING_CONFIG_FILE_NAME = /\.config\.[cm]?[jt]sx?$/i;

/**
 * Count governable source files under `root` that the contract's own scope cannot hide.
 *
 * Deliberately NOT `collectGovernedFiles(root, { ...config, include: ['.'] })`. That
 * variant keeps `config.exclude`, so `exclude: ["**"]` makes the tree look empty — the
 * contract under suspicion would get to answer the question about itself, and a green
 * over zero governed files comes back through the side door.
 *
 * Also deliberately narrow, so the count is evidence and not noise:
 * - dot-directories are skipped (`.git` fan-out is not source, and walking it is expensive);
 * - `isSkippedSourceDir` names are skipped, matching the governed walk;
 * - symlinks are never followed — a link is not proof this tree holds source, and following
 *   one can escape the root and turn a diagnostic into a crash;
 * - `*.config.*` files are skipped: a polyglot or TS-less repo whose only TS/JS is
 *   `vite.config.ts` has no product source here, and must not be told otherwise;
 * - unreadable directories are skipped rather than thrown: this is a probe, not a gate.
 *
 * @param {string} root
 * @param {number} [cap]
 * @returns {number} source files found, capped at `cap`
 */
export function countUngovernedSourceFiles(root, cap = UNGOVERNED_PROBE_CAP) {
  let count = 0;
  const stack = [root];
  while (stack.length > 0 && count < cap) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (count >= cap) break;
      if (entry.name.startsWith('.')) continue;
      if (entry.isDirectory()) {
        if (!isSkippedSourceDir(entry.name)) stack.push(path.join(dir, entry.name));
      } else if (entry.isFile() && isGovernableSourceFile(entry.name)) {
        if (!TOOLING_CONFIG_FILE_NAME.test(entry.name)) count += 1;
      }
    }
  }
  return count;
}
