/**
 * Persistent content-addressed per-file fact cache for `resolveCandidateFacts` (Tooling).
 *
 * Default directory: `$XDG_CACHE_HOME/ark-facts` or `~/.cache/ark-facts` when neither
 * `cacheDir` nor `ARK_CACHE_DIR` is set (#447). Explicit empty `ARK_CACHE_DIR=` disables.
 * Override with `ARK_CACHE_DIR` or `cacheDir`. `--no-cache` / `ARK_NO_CACHE=1` bypass.
 *
 * Stores `{ parsed, slices }` records in `facts-v1.json.gz`, keyed globally by
 * `(arkgateVersion, evidenceHash, compilerOptionsHash, tsconfigHash)` and per-file by
 * `(mtimeMs, size)` with `contentHash` fallback (for CI checkouts where git resets mtimes).
 * Never affects semantics or completeness; any corruption or key mismatch falls back to a
 * clean miss.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

const FACTS_CACHE_SCHEMA_VERSION = 1;
const FACTS_CACHE_FILENAME = 'facts-v1.json.gz';
const MAX_CACHE_BYTES = 32 * 1024 * 1024;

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
 * Resolve where the persistent per-file facts cache lives.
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
 * @returns {Map<string, { mtimeMs: number, size: number, contentHash: string, parsed: object, slices: object }>}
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
    if (!cachePath || !fs.existsSync(cachePath)) return empty;
    const raw = gunzipSync(fs.readFileSync(cachePath)).toString('utf8');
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
        typeof entry.contentHash === 'string' &&
        entry.parsed &&
        typeof entry.parsed === 'object' &&
        entry.slices &&
        typeof entry.slices === 'object'
      ) {
        out.set(relPath, entry);
      }
    }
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
 *   records: Map<string, { mtimeMs: number, size: number, contentHash: string, parsed: object, slices: object }>,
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
  const tmpPath = `${cachePath}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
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
    fs.renameSync(tmpPath, cachePath);
  } catch {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure.
    }
  }
}
