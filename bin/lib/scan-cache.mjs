/**
 * Shared storage for the scan caches that sit beside the per-file facts cache
 * (`source-evidence.mjs`, `scan-result-cache.mjs`).
 *
 * Same trust model and same switches as `facts-disk-cache.mjs`: one directory,
 * `--no-cache` / `ARK_NO_CACHE=1` / empty `ARK_CACHE_DIR` bypass, last project
 * written wins, and any unreadable or mismatching file is a clean miss.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { runningArkgateVersion } from './arkgate-pins.mjs';
import { resolveFactsCachePath } from './facts-disk-cache.mjs';

const MAX_CACHE_BYTES = 32 * 1024 * 1024;
const LIB_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * Cache file beside the facts cache, or null when caching is off.
 * @param {string} filename
 * @param {string} root
 * @param {{ noCache?: boolean, cacheDir?: string }} [options]
 */
export function scanCachePath(filename, root, { noCache, cacheDir } = {}) {
  if (noCache || process.env.ARK_NO_CACHE === '1') return null;
  const factsPath = resolveFactsCachePath(root, cacheDir);
  return factsPath ? path.join(path.dirname(factsPath), filename) : null;
}

function isInside(parent, target) {
  const relative = path.relative(parent, target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function nearestCheckout(directory) {
  for (let current = directory; ; current = path.dirname(current)) {
    if (fs.existsSync(path.join(current, '.git'))) return current;
    if (current === path.dirname(current)) return null;
  }
}

/**
 * Why no disk cache may be read for this project, or null when the directory is safe.
 *
 * A cache replays facts without the source, so whoever writes the directory decides
 * the verdict. Inside the checkout that is any commit: the directory is usable there
 * only when Git answers that it tracks nothing in it. No answer counts as tracked.
 * The default home directory and any other directory outside the checkout need no Git.
 * @param {string} root
 */
export function unsafeCacheDirectoryReason(root) {
  const factsPath = resolveFactsCachePath(root);
  if (!factsPath) return null;
  let directory;
  let project;
  try {
    directory = fs.realpathSync.native(path.dirname(factsPath));
    project = fs.realpathSync.native(root);
  } catch {
    return null; // One of them does not exist, so there is nothing to replay.
  }
  const checkout = nearestCheckout(directory);
  if (!isInside(project, directory) && !(checkout && isInside(checkout, project))) return null;
  // `icase`: on a case-insensitive disk, a commit to `.Ark/cache` lands in `.ark/cache`.
  const pathspec = checkout && path.relative(checkout, directory).split(path.sep).join('/');
  const tracked =
    checkout &&
    spawnSync('git', ['ls-files', '-z', '--', `:(literal,icase)${pathspec || '.'}`], {
      cwd: checkout,
      encoding: 'utf8',
    });
  if (tracked?.status === 0 && tracked.stdout === '') return null;
  const cause =
    tracked?.status === 0
      ? 'Git tracks files in it, so a commit could supply false results'
      : 'it is inside the project and Git did not confirm that no commit can write to it';
  return `Disk cache ignored (${directory}): ${cause}. Set ARK_CACHE_DIR to a directory outside the checkout.`;
}

let toolIdentity;

/**
 * Version plus the text of the shipped scripts: a rebuilt or patched checkout with an
 * unchanged version number must not reuse what the old code decided. No file times: a
 * fresh checkout of the same build in CI must keep its restored cache.
 */
export function scanToolIdentity() {
  if (toolIdentity) return toolIdentity;
  const hash = createHash('sha256').update(`${runningArkgateVersion()}\0${process.version}`);
  for (const dir of [path.dirname(LIB_DIR), LIB_DIR]) {
    for (const name of fs.readdirSync(dir).sort()) {
      if (!name.endsWith('.mjs')) continue;
      const bytes = fs.readFileSync(path.join(dir, name));
      hash.update(`\0${name}\0${bytes.length}\0`).update(bytes);
    }
  }
  toolIdentity = hash.digest('hex');
  return toolIdentity;
}

/**
 * True when `stat` cannot hide a later same-tick write: its change time is older
 * than the scan start by more than the file system's timestamp step (whole-second
 * times mean a coarse file system). An unsettled entry is never stored.
 * @param {fs.Stats} stat
 * @param {number} startedAtMs
 */
export function settledBefore(stat, startedAtMs) {
  const newest = Math.max(stat.mtimeMs, stat.ctimeMs);
  const step = stat.ctimeMs % 1000 === 0 ? 2000 : 20;
  return newest < startedAtMs - step;
}

/** Parsed cache file, or null for missing / corrupt / unreadable. */
export function readCacheFile(cachePath) {
  try {
    const parsed = JSON.parse(gunzipSync(fs.readFileSync(cachePath)).toString('utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/** Atomic write; a read-only or full disk only costs the next run its reuse. */
export function writeCacheFile(cachePath, payload) {
  const temporary = `${cachePath}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    const compressed = gzipSync(JSON.stringify(payload), { level: 1 });
    if (compressed.length > MAX_CACHE_BYTES) return;
    fs.writeFileSync(temporary, compressed);
    fs.renameSync(temporary, cachePath);
  } catch {
    try {
      fs.rmSync(temporary, { force: true });
    } catch {
      // `force` ignores only ENOENT: the cache directory itself is not usable.
    }
  }
}
