/**
 * Whole-result reuse for a full-tree scan whose every input is unchanged.
 *
 * The scan verdict is a function of (tool, TypeScript host, contract, options)
 * and of what it asked the file system. The first part is the key. The second is
 * recorded path by path, before each path is used, as a signature that decides
 * every answer the scan could have received:
 *
 * - a missing path must still be missing;
 * - a file keeps size, inode, mtime and ctime (ctime moves on any write, rename
 *   or chmod and cannot be set back by a tool that restores mtime);
 * - a listed directory keeps mtime and ctime, which move when an entry is added,
 *   removed or renamed;
 * - a symlink keeps its resolved target and the target's signature;
 * - every parent directory is still a plain directory, so no path resolves
 *   somewhere else.
 *
 * The cache directory itself can sit in the scanned tree. Its times move when
 * ArkGate writes there, so it is signed by its entries, without ArkGate's files.
 *
 * One mismatch discards the stored result: there is no partial reuse, so an
 * input can only cost time, never change a verdict.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readCacheFile, scanToolIdentity, settledBefore, writeCacheFile } from './scan-cache.mjs';

export const SCAN_RESULT_FILENAME = 'scan-v1.json.gz';

/** Observation kinds that read the entries of a directory, not only its presence. */
const LISTING_KINDS = new Set(['directory', 'coverage-directory', 'arkgate-pin']);

/** Regular files ArkGate writes beside this cache. None can be a source file. */
const OWN_CACHE_FILE = /^(?:facts|scan|evidence)-v\d+(?:-[0-9a-f]+)?\.json\.gz(?:\.tmp\.\d+\.\d+)?$/;

const MISSING = 'missing';
const DIRECTORY = 'directory';
const FILE = 'file';

function statSignature(stat) {
  const type = stat.isDirectory() ? DIRECTORY : stat.isFile() ? FILE : 'other';
  return [type, stat.mtimeMs, stat.ctimeMs, stat.size, stat.ino];
}

/** Null for a missing path. ENOTDIR is one too: a parent is a file, and `observe` signs it. */
function lstatOrNull(absolute) {
  try {
    return fs.lstatSync(absolute, { throwIfNoEntry: false }) ?? null;
  } catch (error) {
    if (error.code === 'ENOTDIR') return null;
    throw error;
  }
}

/** Same shape as `statSignature`, with the foreign entries in place of times that always move. */
function cacheDirectorySignature(directory) {
  const entries = fs
    .readdirSync(directory, { withFileTypes: true })
    .filter((entry) => !(entry.isFile() && OWN_CACHE_FILE.test(entry.name)))
    .map((entry) => `${entry.isDirectory() ? 'd' : entry.isFile() ? 'f' : 'o'}:${entry.name}`)
    .sort();
  return [DIRECTORY, 0, 0, entries.join('\0')];
}

/** `[type, mtimeMs, ctimeMs, size, ino, realpath?]`, or `[missing]`. */
function pathSignature(absolute, cacheDirectory) {
  const lstat = lstatOrNull(absolute);
  if (!lstat) return [MISSING];
  if (absolute === cacheDirectory && lstat.isDirectory()) return cacheDirectorySignature(absolute);
  if (!lstat.isSymbolicLink()) return statSignature(lstat);
  const target = fs.statSync(absolute, { throwIfNoEntry: false });
  if (!target) return ['broken-link', fs.readlinkSync(absolute)];
  return [...statSignature(target), fs.realpathSync.native(absolute)];
}

function sameSignature(stored, current, listed) {
  if (!Array.isArray(stored) || stored[0] !== current[0] || stored[5] !== current[5]) return false;
  if (current[0] === MISSING) return true;
  if (current[0] === DIRECTORY && !listed) return true;
  return stored.every((value, index) => value === current[index]);
}

function isSettled(signature, listed, startedAtMs) {
  if (signature[0] !== FILE && !(signature[0] === DIRECTORY && listed)) return true;
  return settledBefore({ mtimeMs: signature[1], ctimeMs: signature[2] }, startedAtMs);
}

/**
 * @param {{ cachePath: string, keyParts: unknown, startedAtMs?: number }} options
 *   `keyParts`: every non-file input of the scan, JSON-serializable. `startedAtMs`:
 *   when the caller first read the tree; anything newer is never stored.
 */
export function openScanResultCache({ cachePath, keyParts, startedAtMs = Date.now() }) {
  const key = createHash('sha256')
    .update(JSON.stringify([scanToolIdentity(), process.platform, keyParts]))
    .digest('hex');
  const cacheDirectory = path.dirname(path.resolve(cachePath));
  const signatures = new Map();
  // Signatures `load` already took. They predate the scan, so they are as good as new ones.
  const taken = new Map();
  const listed = new Set();
  let observable = true;
  let storedInputs = null;

  const observe = (absolute) => {
    let current = absolute;
    while (!signatures.has(current)) {
      signatures.set(current, taken.get(current) ?? pathSignature(current, cacheDirectory));
      current = path.dirname(current);
    }
  };

  return {
    /** Stored result when every recorded input still has its signature, else null. */
    load() {
      const stored = readCacheFile(cachePath);
      if (stored?.key !== key || !Array.isArray(stored.inputs) || !stored.result) return null;
      try {
        for (const [absolute, listedFlag, signature] of stored.inputs) {
          const current = pathSignature(absolute, cacheDirectory);
          taken.set(absolute, current);
          if (!sameSignature(signature, current, listedFlag === 1)) return null;
        }
      } catch {
        return null;
      }
      storedInputs = stored.inputs;
      return stored.result;
    },
    /** Paths behind the result `load` returned, or null when it returned none. */
    storedPaths: () => storedInputs && storedInputs.map(([absolute]) => absolute),
    /** Sign a path the scan is about to use. The first signature is the one kept. */
    observeInput(inputPath, kind) {
      const isListing = LISTING_KINDS.has(kind);
      if (!isListing && signatures.has(inputPath)) return;
      const absolute = path.resolve(inputPath);
      if (isListing) listed.add(absolute);
      if (!observable || signatures.has(absolute)) return;
      try {
        observe(absolute);
      } catch {
        observable = false;
      }
    },
    /** Store the result unless an input could have moved unseen during the scan. */
    save(result) {
      if (!observable || result.completeness !== 'complete') return;
      const inputs = [];
      for (const [absolute, signature] of signatures) {
        const isListed = listed.has(absolute);
        if (!isSettled(signature, isListed, startedAtMs)) return;
        inputs.push([absolute, isListed ? 1 : 0, signature]);
      }
      writeCacheFile(cachePath, { key, inputs, result });
    },
  };
}
