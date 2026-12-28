/**
 * `--changed` in CI compares with the base that the job names. It never passes a push or a pull
 * request because the base it guessed is already HEAD.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ciDiffIsBlind, discoverTeamBaseRef } from '../../../bin/lib/team-base-ref.mjs';
import { treeCacheCheckName } from '../../../bin/lib/tree-cache.mjs';

const REPO = path.resolve('.');
const temps: string[] = [];

afterEach(() => {
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function temp(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-ci-base-')));
  temps.push(dir);
  return dir;
}

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

function write(root: string, rel: string, text: string) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
}

const CONFIG = {
  schemaVersion: '1.3',
  include: ['src'],
  layers: [
    { name: 'Domain', patterns: ['src/domain/**'], optional: true },
    { name: 'Infra', patterns: ['src/infra/**'], optional: true },
  ],
  rules: [{ from: 'Domain', to: 'Infra', allowed: false }],
};
const LOOSE = { ...CONFIG, rules: [{ from: 'Domain', to: 'Infra', allowed: true }] };
const BAD = "import { db } from '../infra/db';\nexport const x = db;\n";

/** A clone of a clean project. */
function clone() {
  const origin = temp();
  git(origin, 'init', '-q', '--initial-branch=main');
  git(origin, 'config', 'receive.denyCurrentBranch', 'ignore');
  write(origin, 'package.json', '{"name":"app","private":true}');
  write(origin, 'ark.config.json', JSON.stringify(CONFIG));
  write(origin, 'src/infra/db.ts', 'export const db = 1;\n');
  write(origin, 'src/domain/ok.ts', 'export const ok = 1;\n');
  git(origin, 'add', '.');
  git(origin, 'commit', '-qm', 'base');
  const root = temp();
  git(root, 'clone', '-q', origin, '.');
  return { origin, root, base: git(root, 'rev-parse', 'HEAD') };
}

function commit(root: string, rel: string, text: string) {
  write(root, rel, text);
  git(root, 'add', '.');
  git(root, 'commit', '-qm', rel);
}

const CLEAN_ENV = { CI: '', GITHUB_ACTIONS: '', GITHUB_BASE_REF: '', ARK_POLICY_BASE_REF: '' };

function check(root: string, args: string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [path.join(REPO, 'bin/ark-check.mjs'), ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, ...CLEAN_ENV, ARK_CACHE_DIR: '', ...env },
  });
}

/** The `run:` script of the composite Action, without its `npm ci`. */
function runAction(root: string, env: Record<string, string>) {
  const action = fs.readFileSync(path.join(REPO, 'action.yml'), 'utf8');
  const body = action.match(/id: ark\n[\s\S]*?\n {6}run: \|\n([\s\S]*?)\n\n {4}- name:/)![1]
    .replace(/^ {8}/gm, '')
    .replace(/^.*npm ci --omit=dev.*$/m, '');
  const out = temp();
  return spawnSync('bash', ['-c', body], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      ...CLEAN_ENV,
      CI: 'true',
      GITHUB_ACTIONS: 'true',
      INPUT_ROOT: '.',
      INPUT_CONFIG: 'ark.config.json',
      INPUT_STRICT: 'false',
      INPUT_BASELINE: '',
      INPUT_VERSION: '',
      INPUT_CACHE: 'false',
      ACTION_PATH: REPO,
      GITHUB_STEP_SUMMARY: path.join(out, 'summary'),
      GITHUB_OUTPUT: path.join(out, 'output'),
      ...env,
    },
  });
}

describe('the Action with changed: true', () => {
  it('refuses a pushed violation, and checks only the change of a clean push', () => {
    const { root, base } = clone();
    commit(root, 'src/domain/bad.ts', BAD);
    git(root, 'push', '-q', 'origin', 'main');
    for (const changed of ['true', 'false']) {
      const result = runAction(root, { INPUT_CHANGED: changed, ARK_POLICY_BASE_REF: base });
      expect(result.status, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).toContain('1 violation');
    }
    const next = git(root, 'rev-parse', 'HEAD');
    commit(root, 'src/domain/fine.ts', 'export const fine = 1;\n');
    git(root, 'push', '-q', 'origin', 'main');
    // The older violation is not in this push: the scope is the change.
    expect(runAction(root, { INPUT_CHANGED: 'true', ARK_POLICY_BASE_REF: next }).status).toBe(0);
  });

  it('refuses a push that only loosens the contract', () => {
    const { root, base } = clone();
    commit(root, 'ark.config.json', JSON.stringify(LOOSE));
    git(root, 'push', '-q', 'origin', 'main');
    const result = runAction(root, { INPUT_CHANGED: 'true', ARK_POLICY_BASE_REF: base });
    expect(result.status, result.stdout).toBe(1);
    expect(result.stdout).toContain('--contract-session');
  });

  it.each([
    ['an all-zero SHA', () => '0'.repeat(40)],
    ['a SHA that no fetch finds', () => 'a'.repeat(40)],
    ['HEAD itself', (root: string) => git(root, 'rev-parse', 'HEAD')],
  ])('checks the whole tree when the base is %s', (_name, base) => {
    const { root } = clone();
    commit(root, 'src/domain/bad.ts', BAD);
    git(root, 'push', '-q', 'origin', 'main');
    const result = runAction(root, { INPUT_CHANGED: 'true', ARK_POLICY_BASE_REF: base(root) });
    expect(result.status, result.stdout).toBe(1);
    expect(result.stdout).toContain('Checking the whole tree');
  });
});

describe('--changed in a workflow of the user', () => {
  it('compares a pull request from dev with its target branch, not with dev', () => {
    const { root } = clone();
    git(root, 'checkout', '-qb', 'dev');
    commit(root, 'src/domain/bad.ts', BAD);
    git(root, 'push', '-q', 'origin', 'dev');
    for (const env of [{ GITHUB_BASE_REF: 'main' }, { ARK_POLICY_BASE_REF: 'origin/main' }]) {
      const result = check(root, ['--changed'], env);
      expect(result.status, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain('1 violation');
    }
  });

  it('checks the whole tree in CI when HEAD is already in the base', () => {
    const { root } = clone();
    commit(root, 'src/domain/bad.ts', BAD);
    git(root, 'push', '-q', 'origin', 'main');
    const ci = check(root, ['--changed'], { CI: 'true' });
    expect(ci.status).toBe(1);
    expect(ci.stderr).toContain('Checking the whole tree');
    // On a developer machine an empty diff is the truth.
    expect(check(root, ['--changed']).status).toBe(0);
    // A dirty tree in CI still has a change to check.
    write(root, 'src/domain/extra.ts', 'export const extra = 1;\n');
    expect(ciDiffIsBlind(root, 'origin/main', { CI: 'true' })).toBe(false);
  });

  it('fails closed when Git cannot resolve the base that the job names', () => {
    const { root } = clone();
    commit(root, 'src/domain/bad.ts', BAD);
    git(root, 'push', '-q', 'origin', 'main');
    const result = check(root, ['--changed'], { ARK_POLICY_BASE_REF: 'a'.repeat(40) });
    expect(result.status).toBe(2);
    expect(result.stdout + result.stderr).not.toContain('passed');
  });

  it('a flag wins over the job, and the tree cache follows the same base', () => {
    const { root, base } = clone();
    commit(root, 'src/domain/fine.ts', 'export const fine = 1;\n');
    expect(discoverTeamBaseRef(root, 'main', { ARK_POLICY_BASE_REF: base })).toBe('main');
    expect(discoverTeamBaseRef(root, undefined, { ARK_POLICY_BASE_REF: base })).toBe(base);
    expect(discoverTeamBaseRef(root, undefined, { ARK_POLICY_BASE_REF: '0'.repeat(40) })).toBe('origin/main');
    const before = process.env.ARK_POLICY_BASE_REF;
    try {
      delete process.env.ARK_POLICY_BASE_REF;
      const name = treeCacheCheckName({ root, changed: true }, ['--changed']);
      process.env.ARK_POLICY_BASE_REF = git(root, 'rev-parse', 'HEAD');
      expect(treeCacheCheckName({ root, changed: true }, ['--changed'])).not.toBe(name);
    } finally {
      if (before === undefined) delete process.env.ARK_POLICY_BASE_REF;
      else process.env.ARK_POLICY_BASE_REF = before;
    }
  });
});
