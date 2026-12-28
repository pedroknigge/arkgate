/** Path identity for the write gate: which file on disk does a caller's spelling name? */
import fs from 'node:fs';
import path from 'node:path';

/**
 * Real path of the part that exists, plus the missing tail; never throws. The native call also
 * gives the letter case on disk, so `SRC/domain` and `src/domain` are one directory on a
 * case-insensitive file system. Compare only paths that both come from this function.
 */
export function canonicalPathLoose(candidate) {
  const absolute = path.resolve(candidate);
  const missing = [];
  let current = absolute;
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(current), ...missing);
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return absolute;
      missing.unshift(path.basename(current));
      current = parent;
    }
  }
}

function relativeInside(root, candidate) {
  const relative = path.relative(root, candidate);
  if (relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`)) return null;
  if (path.isAbsolute(relative)) return null;
  return relative;
}

/**
 * Project-relative path when `filePath` is inside `root` under the caller's spelling
 * or, failing that, the canonical (realpath) spelling — /tmp vs /private/tmp, a
 * symlinked checkout. Null only when the path is truly outside the root.
 */
export function relativeToHookRoot(root, filePath) {
  const absolute = path.resolve(root, filePath);
  return (
    relativeInside(path.resolve(root), absolute) ??
    relativeInside(canonicalPathLoose(root), canonicalPathLoose(absolute))
  );
}

function isSymbolicLink(file) {
  return Boolean(fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink());
}

/**
 * Project-relative spelling on disk, for a write that the host makes. A path that is a link, or
 * that leaves the root through a link, keeps the caller's spelling: a delete removes the link and
 * not its target, and the preflight refuses the escape.
 */
export function relativeOnDisk(root, filePath) {
  const absolute = path.resolve(root, filePath);
  const inside = relativeInside(
    canonicalPathLoose(root),
    isSymbolicLink(absolute)
      ? path.join(canonicalPathLoose(path.dirname(absolute)), path.basename(absolute))
      : canonicalPathLoose(absolute)
  );
  return inside ?? relativeToHookRoot(root, absolute);
}

/** Nearest directory at or above `start` that holds the config. */
export function nearestConfigRoot(start, config) {
  let directory = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(directory, config))) return directory;
    const parent = path.dirname(directory);
    if (parent === directory) return null;
    directory = parent;
  }
}

/** A checkout (repository, worktree, submodule) starts between `root` and `file`. */
export function isOtherCheckout(root, file) {
  const top = canonicalPathLoose(root);
  let directory = path.dirname(canonicalPathLoose(file));
  while (relativeInside(top, directory) !== null) {
    if (fs.existsSync(path.join(directory, '.git'))) return true;
    directory = path.dirname(directory);
  }
  return false;
}

/** `file` is below `root`, in another checkout that has its own contract. */
export function isInOtherProject(root, file, config) {
  if (path.isAbsolute(config) || !isOtherCheckout(root, file)) return false;
  const nearest = nearestConfigRoot(path.dirname(file), config);
  return nearest !== null && canonicalPathLoose(nearest) !== canonicalPathLoose(root);
}
