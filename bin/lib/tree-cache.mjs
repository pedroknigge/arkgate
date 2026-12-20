/**
 * Opt-in "one check per git tree" cache for self-hosted / steward-owned runners (#447).
 *
 * Key: `git rev-parse HEAD^{tree}` + check name. Mark only on success, never for draft PRs.
 * Safe only when the cache directory is outside the repo and a PR cannot write it.
 * Hosted or shared runners must not trust this cache.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const TREE_CACHE_SECURITY_NOTE =
  'Safe only on runners owned by contract stewards: the cache directory must sit outside the repo so a PR cannot write it. Do not trust --tree-cache on hosted or shared runners.';

/**
 * @param {NodeJS.ProcessEnv} [env]
 */
export function isDraftPullRequest(env = process.env) {
  if (/^(1|true|yes)$/i.test(String(env.ARK_PR_DRAFT ?? '').trim())) return true;
  const eventPath = typeof env.GITHUB_EVENT_PATH === 'string' ? env.GITHUB_EVENT_PATH.trim() : '';
  if (!eventPath || !fs.existsSync(eventPath)) return false;
  try {
    const event = JSON.parse(fs.readFileSync(eventPath, 'utf8'));
    return event?.pull_request?.draft === true;
  } catch {
    return false;
  }
}

/**
 * Stable check name for the tree-cache key (flags that change the merge contract).
 * @param {{ strictMerge?: boolean, failOnNewSmells?: boolean, requireGates?: boolean }} args
 */
export function treeCacheCheckName(args = {}) {
  const parts = ['ark-check'];
  if (args.strictMerge) parts.push('strict-merge');
  else if (args.requireGates) parts.push('require-gates');
  if (args.failOnNewSmells) parts.push('fail-on-new-smells');
  return parts.join('+');
}

/**
 * @param {string} root
 * @returns {string | null}
 */
export function readHeadTreeSha(root) {
  const result = spawnSync('git', ['rev-parse', 'HEAD^{tree}'], {
    cwd: root,
    encoding: 'utf8',
    env: process.env,
  });
  if (result.status !== 0) return null;
  const sha = String(result.stdout ?? '').trim();
  return /^[0-9a-f]{40,64}$/i.test(sha) ? sha.toLowerCase() : null;
}

/**
 * @param {string} cacheDir
 * @param {string} treeSha
 * @param {string} checkName
 */
export function treeCacheMarkerPath(cacheDir, treeSha, checkName) {
  const safeName = String(checkName).replace(/[^A-Za-z0-9._+-]+/g, '_');
  return path.join(path.resolve(cacheDir), `${treeSha}-${safeName}.ok`);
}

/**
 * @param {{
 *   root: string,
 *   cacheDir: string,
 *   checkName: string,
 *   env?: NodeJS.ProcessEnv,
 * }} opts
 * @returns {{ hit: boolean, message?: string, treeSha?: string, markerPath?: string }}
 */
export function maybeTreeCacheHit({ root, cacheDir, checkName, env = process.env }) {
  if (!cacheDir || typeof cacheDir !== 'string' || !cacheDir.trim()) {
    return { hit: false };
  }
  if (isDraftPullRequest(env)) {
    return { hit: false };
  }
  const treeSha = readHeadTreeSha(root);
  if (!treeSha) return { hit: false };
  const markerPath = treeCacheMarkerPath(cacheDir.trim(), treeSha, checkName);
  if (!fs.existsSync(markerPath)) {
    return { hit: false, treeSha, markerPath };
  }
  return {
    hit: true,
    treeSha,
    markerPath,
    message: `ark-check: tree-cache hit for ${treeSha} (${checkName}) — skipping (same git tree already passed).`,
  };
}

/**
 * Record a successful check for this tree. No-op for drafts or missing git.
 * @param {{
 *   root: string,
 *   cacheDir: string,
 *   checkName: string,
 *   env?: NodeJS.ProcessEnv,
 * }} opts
 * @returns {string | null} marker path written, or null
 */
export function recordTreeCacheSuccess({ root, cacheDir, checkName, env = process.env }) {
  if (!cacheDir || typeof cacheDir !== 'string' || !cacheDir.trim()) return null;
  if (isDraftPullRequest(env)) return null;
  const treeSha = readHeadTreeSha(root);
  if (!treeSha) return null;
  const markerPath = treeCacheMarkerPath(cacheDir.trim(), treeSha, checkName);
  try {
    fs.mkdirSync(path.dirname(markerPath), { recursive: true });
    fs.writeFileSync(
      markerPath,
      `${JSON.stringify({ treeSha, checkName, recordedAt: new Date().toISOString() })}\n`
    );
    return markerPath;
  } catch {
    return null;
  }
}
