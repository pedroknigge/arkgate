/**
 * Persistent content-addressed per-file fact cache for `resolveCandidateFacts` (Tooling).
 *
 * Stores the exact same `{ parsed, slices }` records as the in-memory `ingestCache`,
 * keyed globally by `(arkgateVersion, evidenceHash, compilerOptionsHash, tsconfigHash)`
 * and per-file by `(mtimeMs, size)` with `contentHash` fallback (for CI checkouts where
 * git resets mtimes). Never affects semantics or completeness; any corruption or key
 * mismatch falls back to a clean miss.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { gitignoreCoversArkState } from './ark-gitignore.mjs';

const FACTS_CACHE_SCHEMA_VERSION = 1;
const FACTS_CACHE_FILENAME = 'facts-v1.json.gz';
const MAX_CACHE_BYTES = 32 * 1024 * 1024;

/**
 * Resolve where the persistent per-file facts cache lives for `canonicalRoot`.
 * @param {string} canonicalRoot
 */
export function resolveFactsCachePath(canonicalRoot) {
  const envDir = process.env.ARK_CACHE_DIR;
  if (typeof envDir === 'string' && envDir.trim().length > 0) {
    return path.join(path.resolve(envDir.trim()), FACTS_CACHE_FILENAME);
  }
  if (fs.existsSync(path.join(canonicalRoot, '.ark'))) {
    return path.join(canonicalRoot, '.ark', 'cache', FACTS_CACHE_FILENAME);
  }
  const gitignorePath = path.join(canonicalRoot, '.gitignore');
  try {
    if (fs.existsSync(gitignorePath)) {
      const gitignoreText = fs.readFileSync(gitignorePath, 'utf8');
      if (gitignoreCoversArkState(gitignoreText)) {
        return path.join(canonicalRoot, '.ark', 'cache', FACTS_CACHE_FILENAME);
      }
    }
  } catch {
    // Fall through to OS temp cache when .gitignore is unreadable.
  }
  const rootHash = createHash('sha256').update(canonicalRoot).digest('hex').slice(0, 16);
  return path.join(os.tmpdir(), 'arkgate-cache', rootHash, FACTS_CACHE_FILENAME);
}

/**
 * Load cached per-file facts when all global invalidation keys match.
 * @param {{
 *   cachePath: string,
 *   arkgateVersion: string,
 *   evidenceHash: string,
 *   compilerOptionsHash: string,
 *   tsconfigHash: string,
 * }} opts
 * @returns {Map<string, { mtimeMs: number, size: number, contentHash: string, parsed: object, slices: object }>}
 */
export function loadFactsDiskCache({
  cachePath,
  arkgateVersion,
  evidenceHash,
  compilerOptionsHash,
  tsconfigHash,
}) {
  const empty = new Map();
  try {
    if (!fs.existsSync(cachePath)) return empty;
    const raw = gunzipSync(fs.readFileSync(cachePath)).toString('utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return empty;
    if (parsed.schemaVersion !== FACTS_CACHE_SCHEMA_VERSION) return empty;
    if (
      parsed.arkgateVersion !== arkgateVersion ||
      parsed.evidenceHash !== evidenceHash ||
      parsed.compilerOptionsHash !== compilerOptionsHash ||
      parsed.tsconfigHash !== tsconfigHash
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
 *   records: Map<string, { mtimeMs: number, size: number, contentHash: string, parsed: object, slices: object }>,
 * }} opts
 */
export function saveFactsDiskCache({
  cachePath,
  arkgateVersion,
  evidenceHash,
  compilerOptionsHash,
  tsconfigHash,
  records,
}) {
  const tmpPath = `${cachePath}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    const payload = {
      schemaVersion: FACTS_CACHE_SCHEMA_VERSION,
      arkgateVersion,
      evidenceHash,
      compilerOptionsHash,
      tsconfigHash,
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
