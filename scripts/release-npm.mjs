#!/usr/bin/env node
/**
 * scripts/release-npm.mjs
 *
 * One-command npm release for the single `arkgate` package: verify
 * (typecheck + coverage/mutation confidence + security audit + architecture
 * gate) → publish `arkgate` (latest). The retired `@arkgate/runtime` companion
 * is no longer built or published; `arkgate/runtime` ships in this tarball.
 *
 * This script runs the gate build itself before publishing, so `npm publish` at
 * root always ships a fresh dist. There is deliberately no `prepack`/`prepare`:
 * a build lifecycle script makes a pnpm git install of this package fail closed
 * (ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED). `prepublishOnly` — which pnpm does not
 * run when it prepares a git dependency — backstops a bare `npm publish`.
 *
 * Real releases run through .github/workflows/publish-npm.yml so npm receives
 * GitHub Actions provenance. Local real publish is an explicit emergency path.
 *
 * Usage:
 *   npm run release:npm -- --dry             # verify + npm publish dry-run
 *   npm run release:npm                      # real publish in GitHub Actions
 *   npm run release:npm -- --allow-local     # emergency local publish, no provenance
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
const dry = process.argv.includes('--dry');
const allowLocalPublish = process.argv.includes('--allow-local');
const runningInGitHubActions = process.env.GITHUB_ACTIONS === 'true';

if (!dry && !runningInGitHubActions && !allowLocalPublish) {
  console.error(
    '[release-npm] real releases must run from GitHub Actions for npm provenance. ' +
      'Use "--dry" locally, or "--allow-local" only for an explicit emergency publish.'
  );
  process.exit(1);
}

function run(file, args, cwd = root) {
  const where = cwd === root ? '' : `(${path.relative(root, cwd)}) `;
  console.log(`[release-npm] ${where}${[file, ...args].join(' ')}`);
  execFileSync(file, args, { cwd, stdio: 'inherit' });
}

function alreadyPublished(name, version) {
  try {
    execFileSync('npm', ['view', `${name}@${version}`, 'version'], {
      cwd: root,
      stdio: 'pipe',
      encoding: 'utf8',
    });
    return true;
  } catch (error) {
    const stderr = error.stderr?.toString() ?? '';
    if (!stderr.includes('E404') && !stderr.includes('404')) throw error;
    return false;
  }
}

function publishPackage({ label }) {
  const args = ['publish'];
  if (dry) args.push('--dry-run');
  else if (runningInGitHubActions) args.push('--provenance');
  args.push('--access', 'public');
  console.log(`[release-npm] ${label}`);
  run('npm', args, root);
}

if (!dry && !runningInGitHubActions) {
  try {
    execFileSync('npm', ['whoami'], { cwd: root, stdio: 'pipe' });
  } catch {
    console.error('[release-npm] not logged in to npm. Run "npm login" first.');
    process.exit(1);
  }
}

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const gatePublished = alreadyPublished(pkg.name, pkg.version);

if (!dry && gatePublished) {
  console.error(`[release-npm] ${pkg.name}@${pkg.version} is already published. Bump the version first.`);
  process.exit(1);
}

run('npm', ['run', 'typecheck']);
run('npm', ['run', 'test:confidence']);
run('npm', ['run', 'security:audit']);
run('npm', ['run', 'security:audit:all']);
run('npm', ['run', 'check:architecture']);
const releaseArtifacts = fs.mkdtempSync(path.join(os.tmpdir(), 'arkgate-release-'));
try {
  console.log('[release-npm] npm run check:release-artifacts');
  execFileSync(
    'npm',
    ['run', 'check:release-artifacts', '--', '--out', path.join(releaseArtifacts, 'artifacts')],
    { cwd: root, stdio: 'inherit' }
  );
} finally {
  fs.rmSync(releaseArtifacts, { recursive: true, force: true });
}

// The tarball is built here, explicitly. There is no `prepack`: any build
// lifecycle script on this package makes `pnpm add git+https://…` fail closed
// with ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED (see docs/package-surface.md).
// `prepublishOnly` still guards a bare `npm publish`; this line guards the rest.
run('npm', ['run', 'build']);

if (!dry && allowLocalPublish) {
  console.warn('[release-npm] local publish is not provenance-backed.');
}

publishPackage({ label: `${pkg.name}@${pkg.version}` });

console.log(dry ? '[release-npm] dry run complete.' : `[release-npm] published ${pkg.name}@${pkg.version}`);
