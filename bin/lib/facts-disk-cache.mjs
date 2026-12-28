/**
 * Persistent content-addressed per-file fact cache for `resolveCandidateFacts` (Tooling).
 *
 * Default directory: `$XDG_CACHE_HOME/ark-facts` or `~/.cache/ark-facts` when neither
 * `cacheDir` nor `ARK_CACHE_DIR` is set (#447). Explicit empty `ARK_CACHE_DIR=` disables.
 * Override with `ARK_CACHE_DIR` or `cacheDir`. `--no-cache` / `ARK_NO_CACHE=1` bypass.
 *
 * Stores `{ parsed, slices }` records in one `facts-v1-<key>.json.gz` per
 * `(arkgateVersion, evidenceHash, compilerOptionsHash, tsconfigHash, typescriptVersion)`,
 * so projects and branches with different contracts do not evict each other.
 * `arkgateVersion` identifies the build, not only the release: two builds of one version
 * may extract different facts. Records are keyed per file by `(mtimeMs, ctimeMs, size, ino)`
 * with a `textHash` (SHA-256) fallback for CI checkouts where git resets mtimes. The
 * public `contentHash` is 32 bits, so it never decides a replay.
 * Never affects semantics or completeness; any corruption or key mismatch falls back to a
 * clean miss.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

const FACTS_CACHE_SCHEMA_VERSION = 2;
const FACTS_CACHE_FILENAME = 'facts-v1.json.gz';
const FACTS_CACHE_FILE = /^facts-v1(?:-[0-9a-f]+)?\.json\.gz$/;
const MAX_CACHE_BYTES = 32 * 1024 * 1024;
/** Contracts kept per cache directory; the least recently used file goes first. */
const MAX_CACHE_FILES = 8;

/**
 * Default on-disk facts cache directory (XDG or ~/.cache/ark-facts).
 * @param {NodeJS.ProcessEnv} [env]
 * @param {() => string} [homedir]
 */
export function defaultFactsCacheDir(env = process.env, homedir = os.homedir) {
  const xdg =
    typeof env.XDG_CACHE_HOME === 'string' && env.XDG_CACHE_HOME.trim().length > 0
      ? env.XDG_CACHE_HOME.trim()
      : path.join(homedir(), '.cache');
  return path.join(xdg, 'ark-facts');
}

/**
 * Resolve where the persistent per-file facts cache lives. The returned file name is the
 * family; each contract adds its own key to it (`facts-v1-<key>.json.gz`).
 * - Explicit `cacheDir` wins.
 * - `ARK_CACHE_DIR` set to a non-empty path uses that directory.
 * - `ARK_CACHE_DIR` set to empty / whitespace disables the disk cache.
 * - Unset `ARK_CACHE_DIR` defaults to `defaultFactsCacheDir()` (local/self-hosted warm runs).
 * @param {string} _canonicalRoot
 * @param {string} [cacheDir]
 * @param {NodeJS.ProcessEnv} [env]
 */
export function resolveFactsCachePath(_canonicalRoot, cacheDir, env = process.env) {
  if (typeof cacheDir === 'string' && cacheDir.trim().length > 0) {
    return path.join(path.resolve(cacheDir.trim()), FACTS_CACHE_FILENAME);
  }
  if (Object.prototype.hasOwnProperty.call(env, 'ARK_CACHE_DIR')) {
    const raw = env.ARK_CACHE_DIR;
    if (typeof raw !== 'string' || raw.trim().length === 0) return null;
    return path.join(path.resolve(raw.trim()), FACTS_CACHE_FILENAME);
  }
  return path.join(defaultFactsCacheDir(env), FACTS_CACHE_FILENAME);
}

/** The file under `cachePath`'s directory that belongs to one set of invalidation keys. */
function contractCachePath(cachePath, keys) {
  const key = createHash('sha256').update(JSON.stringify(keys)).digest('hex').slice(0, 16);
  return path.join(path.dirname(cachePath), FACTS_CACHE_FILENAME.replace('.', `-${key}.`));
}

/** Pruning is by last use, and a warm run may never rewrite its file. */
function markUsed(file) {
  try {
    const now = new Date();
    fs.utimesSync(file, now, now);
  } catch {
    // Read-only cache: it still serves hits.
  }
}

function pruneFactsCache(directory) {
  const files = fs
    .readdirSync(directory)
    .filter((name) => FACTS_CACHE_FILE.test(name))
    .map((name) => {
      const file = path.join(directory, name);
      return { file, usedAt: fs.statSync(file).mtimeMs };
    })
    .sort((left, right) => right.usedAt - left.usedAt);
  for (const { file } of files.slice(MAX_CACHE_FILES)) fs.unlinkSync(file);
}

/**
 * Load cached per-file facts when all global invalidation keys match.
 * @param {{
 *   cachePath: string,
 *   arkgateVersion: string,
 *   evidenceHash: string,
 *   compilerOptionsHash: string,
 *   tsconfigHash: string,
 *   typescriptVersion?: string,
 * }} opts
 * @returns {Map<string, { mtimeMs: number, ctimeMs: number, size: number, ino: number, textHash: string, parsed: object, slices: object }>}
 */
export function loadFactsDiskCache({
  cachePath,
  arkgateVersion,
  evidenceHash,
  compilerOptionsHash,
  tsconfigHash,
  typescriptVersion = '',
}) {
  const empty = new Map();
  try {
    if (!cachePath) return empty;
    const file = contractCachePath(cachePath, {
      arkgateVersion,
      evidenceHash,
      compilerOptionsHash,
      tsconfigHash,
      typescriptVersion,
    });
    if (!fs.existsSync(file)) return empty;
    const raw = gunzipSync(fs.readFileSync(file)).toString('utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return empty;
    if (parsed.schemaVersion !== FACTS_CACHE_SCHEMA_VERSION) return empty;
    if (
      parsed.arkgateVersion !== arkgateVersion ||
      parsed.evidenceHash !== evidenceHash ||
      parsed.compilerOptionsHash !== compilerOptionsHash ||
      parsed.tsconfigHash !== tsconfigHash ||
      String(parsed.typescriptVersion ?? '') !== String(typescriptVersion ?? '')
    ) {
      return empty;
    }
    if (!parsed.entries || typeof parsed.entries !== 'object' || Array.isArray(parsed.entries)) {
      return empty;
    }
    const out = new Map();
    for (const [relPath, entry] of Object.entries(parsed.entries)) {
      if (
        entry &&
        typeof entry === 'object' &&
        typeof entry.mtimeMs === 'number' &&
        typeof entry.size === 'number' &&
        typeof entry.textHash === 'string' &&
        entry.parsed &&
        typeof entry.parsed === 'object' &&
        entry.slices &&
        typeof entry.slices === 'object'
      ) {
        out.set(relPath, entry);
      }
    }
    markUsed(file);
    return out;
  } catch {
    return empty;
  }
}

/**
 * Atomically persist per-file facts cache. Swallows I/O errors (e.g., read-only FS).
 * @param {{
 *   cachePath: string,
 *   arkgateVersion: string,
 *   evidenceHash: string,
 *   compilerOptionsHash: string,
 *   tsconfigHash: string,
 *   typescriptVersion?: string,
 *   records: Map<string, { mtimeMs: number, ctimeMs: number, size: number, ino: number, textHash: string, parsed: object, slices: object }>,
 * }} opts
 */
export function saveFactsDiskCache({
  cachePath,
  arkgateVersion,
  evidenceHash,
  compilerOptionsHash,
  tsconfigHash,
  typescriptVersion = '',
  records,
}) {
  if (!cachePath) return;
  const file = contractCachePath(cachePath, {
    arkgateVersion,
    evidenceHash,
    compilerOptionsHash,
    tsconfigHash,
    typescriptVersion,
  });
  const tmpPath = `${file}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const payload = {
      schemaVersion: FACTS_CACHE_SCHEMA_VERSION,
      arkgateVersion,
      evidenceHash,
      compilerOptionsHash,
      tsconfigHash,
      typescriptVersion: String(typescriptVersion ?? ''),
      entries: Object.fromEntries(records),
    };
    const compressed = gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'), { level: 1 });
    if (compressed.length > MAX_CACHE_BYTES) return;
    fs.writeFileSync(tmpPath, compressed);
    fs.renameSync(tmpPath, file);
    pruneFactsCache(path.dirname(file));
  } catch {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure.
    }
  }
}
