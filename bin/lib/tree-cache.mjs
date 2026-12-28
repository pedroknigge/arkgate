/**
 * Opt-in "one check per git tree" cache for self-hosted / steward-owned runners (#447).
 *
 * Key: `git rev-parse HEAD^{tree}` + check name + a digest of the command line, the base
 * commits, the project path inside the repository, the arkgate build, and what the
 * environment adds to the check: scope, author, and contract session. Mark only on success,
 * never for draft PRs, and never for a work tree that differs from HEAD. The marker keeps the
 * state of the inputs that Git does not track (`tree-cache-inputs.mjs`).
 * Safe only when the cache directory is outside the repo and a PR cannot write it.
 * Hosted or shared runners must not trust this cache.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { resolveDesignDeltaBaseRef } from './check-args.mjs';
import { readCacheFile, scanToolIdentity, writeCacheFile } from './scan-cache.mjs';
import { isGovernableSourceFile } from './scan-files.mjs';
import { contractSessionFrom, discoverTeamBaseRef, resolveTeamAuthor } from './team-parliament-io.mjs';
import { recordUncoveredInputs, sameUncoveredInputs } from './tree-cache-inputs.mjs';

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

function gitOutput(root, args) {
  const result = spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return result.status === 0 ? String(result.stdout) : null;
}

const BASE_REF_FLAGS = new Set(['--base-ref', '--policy-base-ref', '--base', '--against']);

/** Arguments that shape the check. A base ref counts as its commit: a branch name can move. */
function checkArguments(root, argv) {
  return argv
    .map((token, index) => (BASE_REF_FLAGS.has(argv[index - 1]) ? commitOf(root, token) : token))
    .filter(
      (token, index) => token !== '--json' && token !== '--tree-cache' && argv[index - 1] !== '--tree-cache'
    );
}

function commitOf(root, ref) {
  return ref ? (gitOutput(root, ['rev-parse', '--verify', `${ref}^{commit}`])?.trim() ?? ref) : null;
}

/**
 * Stable check name for the tree-cache key. The digest covers every argument: a check with
 * another config, baseline, base commit, project directory, scope, or author never reuses
 * this marker. Call it once, on the parsed arguments: the check changes them while it runs.
 * @param {{ root?: string, strictMerge?: boolean, failOnNewSmells?: boolean, requireGates?: boolean }} args
 * @param {string[]} [argv]
 */
export function treeCacheCheckName(args = {}, argv = process.argv.slice(2)) {
  const parts = ['ark-check'];
  if (args.strictMerge) parts.push('strict-merge');
  else if (args.requireGates) parts.push('require-gates');
  if (args.failOnNewSmells) parts.push('fail-on-new-smells');
  const root = args.root ?? process.cwd();
  const identity = JSON.stringify([
    scanToolIdentity(),
    gitOutput(root, ['rev-parse', '--show-prefix']),
    commitOf(root, resolveDesignDeltaBaseRef(root)),
    commitOf(root, discoverTeamBaseRef(root, args.base || args.against || args.policyBaseRef || args.baseRef)),
    args.local === true,
    args.changed === true,
    contractSessionFrom(args),
    resolveTeamAuthor(args),
    checkArguments(root, argv),
  ]);
  parts.push(createHash('sha256').update(identity).digest('hex').slice(0, 16));
  return parts.join('+');
}

const BUILD_OUTPUT_PATH = /(?:^|\/)(?:node_modules|dist|coverage)\//;

/** The scan can read this ignored entry. A trailing slash is a nested repository, listed as one entry. */
function isCheckedSource(relativePath) {
  if (BUILD_OUTPUT_PATH.test(relativePath)) return false;
  return relativePath.endsWith('/') || isGovernableSourceFile(path.posix.basename(relativePath));
}

/**
 * The tree SHA of HEAD, or null when the work tree is not that tree: the check reads files
 * from disk, so a dirty tree has no SHA to vouch for it. An ignored source file counts as
 * dirty: the check reads it, and `git status` does not show it.
 * @param {string} root
 * @returns {string | null}
 */
function readHeadTreeSha(root) {
  if (gitOutput(root, ['status', '--porcelain', '--untracked-files=all']) !== '') return null;
  const ignored = gitOutput(root, [
    'ls-files', '--others', '--ignored', '--exclude-standard', '-z', '--',
    '.', ':(exclude,glob)**/node_modules/**',
  ]);
  if (ignored === null || ignored.split('\0').some(isCheckedSource)) return null;
  const sha = String(gitOutput(root, ['rev-parse', 'HEAD^{tree}'])).trim();
  return /^[0-9a-f]{40,64}$/i.test(sha) ? sha.toLowerCase() : null;
}

const checkoutOf = (root) => gitOutput(root, ['rev-parse', '--show-toplevel'])?.trim();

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
 * `treeSha` of a miss goes to `recordTreeCacheSuccess`: only that tree was checked.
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
  const marker = readCacheFile(markerPath);
  if (!marker || !sameUncoveredInputs(checkoutOf(root), marker.inputs)) {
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
 * Record a successful check of the tree that the lookup saw. No-op for drafts, missing git,
 * and a tree or an input that moved since then: the check may have read either state.
 * @param {{
 *   args: { root: string },
 *   cacheDir: string,
 *   checkName: string,
 *   treeSha?: string,
 *   startedAtMs: number,
 *   observed?: Iterable<string>,
 *   env?: NodeJS.ProcessEnv,
 * }} opts `treeSha` is the one `maybeTreeCacheHit` returned. `observed` holds the absolute
 *   paths the scan read; without it nothing is known about the check, and nothing is recorded.
 * @returns {string | null} marker path written, or null
 */
export function recordTreeCacheSuccess({
  args,
  cacheDir,
  checkName,
  treeSha,
  startedAtMs,
  observed,
  env = process.env,
}) {
  const { root } = args;
  if (!cacheDir || typeof cacheDir !== 'string' || !cacheDir.trim()) return null;
  if (isDraftPullRequest(env)) return null;
  if (!treeSha || !observed || readHeadTreeSha(root) !== treeSha) return null;
  const inputs = recordUncoveredInputs(args, checkoutOf(root), observed, startedAtMs);
  if (!inputs) return null;
  const markerPath = treeCacheMarkerPath(cacheDir.trim(), treeSha, checkName);
  writeCacheFile(markerPath, { treeSha, checkName, recordedAt: new Date().toISOString(), inputs });
  return fs.existsSync(markerPath) ? markerPath : null;
}
