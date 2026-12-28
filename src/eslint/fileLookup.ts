/**
 * File probes shared by the Ark contract (`ark.config.json`) and `tsconfig.json` readers.
 */
import fs from 'node:fs';
import path from 'node:path';

/**
 * How long a result taken from the directory tree is reused. Inside one ESLint run the tree
 * does not move; in an editor a file created or removed meanwhile is seen after this delay.
 */
export const LOOKUP_TTL_MS = 2000;
/** Directories remembered per lookup in a long-lived editor process. */
const LOOKUP_CACHE_CAP = 4096;

/** Stats of a regular file, or null. A missing path does not pay for a thrown error. */
function regularFileStat(file: string): fs.Stats | null {
  try {
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    return stat?.isFile() ? stat : null;
  } catch {
    return null;
  }
}

export function isFile(file: string): boolean {
  return regularFileStat(file) !== null;
}

/**
 * Cheap change stamp for a small config file, null when it is missing. Every rule asks for
 * the contract of every linted file; a stat is enough to know the text is unchanged.
 */
export function fileStamp(file: string): string | null {
  const stat = regularFileStat(file);
  return stat && `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
}

type Lookup = { found: string | null; at: number };

/** Finder for the nearest `fileName` at or above a directory, memoized per directory. */
export function createNearestFileLookup(fileName: string): (dir: string) => string | null {
  const cache = new Map<string, Lookup>();
  const lookup = (dir: string): Lookup => {
    const cached = cache.get(dir);
    if (
      cached &&
      Date.now() - cached.at < LOOKUP_TTL_MS &&
      (cached.found === null || isFile(cached.found))
    ) {
      return cached;
    }
    const candidate = path.join(dir, fileName);
    const parent = path.dirname(dir);
    let result: Lookup;
    if (isFile(candidate)) result = { found: candidate, at: Date.now() };
    else if (parent === dir) result = { found: null, at: Date.now() };
    // A directory shares its parent's entry, so the delay does not add up per level.
    else result = lookup(parent);
    if (cache.size >= LOOKUP_CACHE_CAP) cache.clear();
    cache.set(dir, result);
    return result;
  };
  return (dir) => lookup(dir).found;
}
