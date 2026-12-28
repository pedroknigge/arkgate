/**
 * Which commit a change is compared with (`--changed`, `--against`, `--contract-diff`, `--persona`).
 */
import { listChangedPaths, runGit, safeGitRef } from './git-change-scope.mjs';

/** Refs tried, in order, when neither a flag nor the CI job names a base. */
export const TEAM_BASE_CANDIDATES = Object.freeze([
  'origin/dev',
  'origin/main',
  'origin/master',
  'dev',
  'main',
  'master',
]);

/** Empty for the all-zero SHA that GitHub sends as `before` of a first push. */
export function normalizePolicyBaseRef(value) {
  const ref = typeof value === 'string' ? value.trim() : '';
  return /^0{40,64}$/.test(ref) ? '' : ref;
}

/** The base that the CI job names: ARK_POLICY_BASE_REF, else the target branch of the pull request. */
export function policyBaseRefFromEnv(env = process.env) {
  const named = normalizePolicyBaseRef(env.ARK_POLICY_BASE_REF);
  if (named) return named;
  const target = typeof env.GITHUB_BASE_REF === 'string' ? env.GITHUB_BASE_REF.trim() : '';
  return target ? `origin/${target}` : '';
}

/**
 * The base of the change: a flag, then the base that the CI job names, then a well-known branch.
 * A CI base that Git cannot resolve, or that is not a safe ref, is returned as it is, so the check fails and says so: a
 * well-known branch can be HEAD itself, and an empty diff would pass.
 */
export function discoverTeamBaseRef(root, preferred, env = process.env) {
  if (safeGitRef(preferred)) return preferred;
  const named = policyBaseRefFromEnv(env);
  if (named && runGit(root, ['rev-parse', '--git-dir']).status === 0) return named;
  for (const candidate of TEAM_BASE_CANDIDATES) {
    const exists = runGit(root, ['rev-parse', '--verify', `${candidate}^{commit}`]);
    if (exists.status === 0) return candidate;
  }
  return null;
}

/**
 * After a push to main, `origin/main` is HEAD: the diff is empty whatever the push contains, and
 * an empty diff passes. A dirty tree still has changes to check. Locally an empty diff is the truth.
 */
export function ciDiffIsBlind(root, baseRef, env) {
  if (/^(?:0|false|no|off)?$/i.test(String(env.CI || env.GITHUB_ACTIONS || ''))) return false;
  if (!safeGitRef(baseRef)) return false;
  if (runGit(root, ['merge-base', '--is-ancestor', 'HEAD', baseRef]).status !== 0) return false;
  const listed = listChangedPaths(root, baseRef);
  return listed.ok && listed.paths.length === 0;
}
