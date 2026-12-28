import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  defaultFactsCacheDir,
  resolveFactsCachePath,
} from '../../../bin/lib/facts-disk-cache.mjs';
import { emitJson, wantsJson } from '../../../bin/lib/json-emit.mjs';
import { parseArgs } from '../../../bin/lib/check-args.mjs';
import {
  TREE_CACHE_SECURITY_NOTE,
  isDraftPullRequest,
  maybeTreeCacheHit,
  recordTreeCacheSuccess,
  treeCacheCheckName,
  treeCacheMarkerPath,
} from '../../../bin/lib/tree-cache.mjs';
import { checkUsageAll } from '../../../bin/lib/first-run-help.mjs';
import { githubWorkflow } from '../../../bin/lib/ci-and-commands.mjs';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('#447 facts cache default', () => {
  it('defaults to XDG_CACHE_HOME/ark-facts or ~/.cache/ark-facts when ARK_CACHE_DIR is unset', () => {
    const home = makeTempDir('ark-home-');
    const xdg = path.join(home, 'xdg-cache');
    expect(defaultFactsCacheDir({ XDG_CACHE_HOME: xdg }, () => home)).toBe(
      path.join(xdg, 'ark-facts')
    );
    expect(defaultFactsCacheDir({}, () => home)).toBe(path.join(home, '.cache', 'ark-facts'));

    const resolved = resolveFactsCachePath('/proj', undefined, {});
    expect(resolved).toBe(path.join(defaultFactsCacheDir({}), 'facts-v1.json.gz'));
  });

  it('explicit empty ARK_CACHE_DIR disables; non-empty overrides; cacheDir wins', () => {
    expect(resolveFactsCachePath('/proj', undefined, { ARK_CACHE_DIR: '' })).toBeNull();
    expect(resolveFactsCachePath('/proj', undefined, { ARK_CACHE_DIR: '   ' })).toBeNull();
    const custom = resolveFactsCachePath('/proj', undefined, { ARK_CACHE_DIR: '/tmp/ark-ci' });
    expect(custom).toBe(path.join(path.resolve('/tmp/ark-ci'), 'facts-v1.json.gz'));
    const explicit = resolveFactsCachePath('/proj', '/explicit/cache', { ARK_CACHE_DIR: '/ignored' });
    expect(explicit).toBe(path.join(path.resolve('/explicit/cache'), 'facts-v1.json.gz'));
  });
});

describe('#447 --json-out', () => {
  it('parseArgs sets json mode and wantsJson/emitJson write a file without requiring stdout', () => {
    const out = path.join(makeTempDir('ark-json-out-'), 'result.json');
    const args = parseArgs(['node', 'ark-check', '--json-out', out], {});
    expect(args.json).toBe(true);
    expect(args.jsonOut).toBe(out);
    expect(wantsJson(args)).toBe(true);
    emitJson(args, { ok: true, n: 1 });
    expect(JSON.parse(fs.readFileSync(out, 'utf8'))).toEqual({ ok: true, n: 1 });
  });
});

describe('#447 --tree-cache', () => {
  it('names the check from merge flags and detects draft PRs', () => {
    expect(treeCacheCheckName({ strictMerge: true, failOnNewSmells: true })).toMatch(
      /^ark-check\+strict-merge\+fail-on-new-smells\+[0-9a-f]{16}$/
    );
    expect(isDraftPullRequest({ ARK_PR_DRAFT: '1' })).toBe(true);
    expect(isDraftPullRequest({})).toBe(false);

    const eventDir = makeTempDir('ark-gh-event-');
    const eventPath = path.join(eventDir, 'event.json');
    fs.writeFileSync(eventPath, JSON.stringify({ pull_request: { draft: true } }));
    expect(isDraftPullRequest({ GITHUB_EVENT_PATH: eventPath })).toBe(true);
  });

  it('records a success marker and hits on the same tree; drafts never hit or record', () => {
    const root = makeTempDir('ark-tree-root-');
    const cacheDir = makeTempDir('ark-tree-cache-');
    // Minimal git repo so HEAD^{tree} resolves.
    spawnSync('git', ['init'], { cwd: root, encoding: 'utf8' });
    spawnSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root });
    spawnSync('git', ['config', 'user.name', 'Test'], { cwd: root });
    fs.writeFileSync(path.join(root, 'a.txt'), 'a\n');
    spawnSync('git', ['add', 'a.txt'], { cwd: root });
    spawnSync('git', ['commit', '-m', 'init'], { cwd: root });

    const checkName = treeCacheCheckName({ strictMerge: true });
    const lookup = maybeTreeCacheHit({ root, cacheDir, checkName });
    expect(lookup.hit).toBe(false);
    const run = { args: { root }, checkName, treeSha: lookup.treeSha, startedAtMs: Date.now(), observed: [] };
    const marker = recordTreeCacheSuccess({ ...run, cacheDir });
    expect(marker).toBeTruthy();
    expect(fs.existsSync(marker!)).toBe(true);
    expect(maybeTreeCacheHit({ root, cacheDir, checkName }).hit).toBe(true);

    expect(
      recordTreeCacheSuccess({
        ...run,
        cacheDir: path.join(cacheDir, 'draft'),
        env: { ARK_PR_DRAFT: 'true' },
      })
    ).toBeNull();
    expect(
      maybeTreeCacheHit({
        root,
        cacheDir,
        checkName,
        env: { ARK_PR_DRAFT: '1' },
      }).hit
    ).toBe(false);

    const sha = maybeTreeCacheHit({ root, cacheDir, checkName }).treeSha!;
    expect(treeCacheMarkerPath(cacheDir, sha, checkName)).toBe(marker);
  });

  it('never reuses a marker for another check, project directory, base commit, or a dirty tree', () => {
    const top = makeTempDir('ark-tree-key-');
    const git = (...args: string[]) => spawnSync('git', args, { cwd: top, encoding: 'utf8' });
    git('init', '-q', '--initial-branch=work');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    for (const name of ['a', 'b']) {
      fs.mkdirSync(path.join(top, name));
      fs.writeFileSync(path.join(top, name, 'x.ts'), 'export {};\n');
    }
    git('add', '.');
    git('commit', '-qm', 'one');
    git('branch', 'base');
    const root = path.join(top, 'a');
    const argv = ['--strict-merge', '--base-ref', 'base'];
    const name = treeCacheCheckName({ root, strictMerge: true }, argv);
    expect(treeCacheCheckName({ root, strictMerge: true }, [...argv, '--json', '--tree-cache', '/x'])).toBe(name);
    expect(treeCacheCheckName({ root: path.join(top, 'b'), strictMerge: true }, argv)).not.toBe(name);
    expect(treeCacheCheckName({ root, strictMerge: true }, [...argv, '--config', 'other.json'])).not.toBe(name);

    const cacheDir = makeTempDir('ark-tree-key-cache-');
    const { treeSha } = maybeTreeCacheHit({ root, cacheDir, checkName: name });
    const record = (seen?: string) =>
      recordTreeCacheSuccess({
        args: { root },
        cacheDir,
        checkName: name,
        treeSha: seen,
        startedAtMs: Date.now(),
        observed: [],
      });
    expect(record(treeSha)).toBeTruthy();
    expect(maybeTreeCacheHit({ root, cacheDir, checkName: name }).hit).toBe(true);
    fs.writeFileSync(path.join(root, 'untracked.ts'), 'export {};\n');
    expect(maybeTreeCacheHit({ root, cacheDir, checkName: name }).hit).toBe(false);
    expect(record(treeSha)).toBeNull();
    // Dirty at the lookup, clean at the end: nobody knows which text the check read.
    const dirty = maybeTreeCacheHit({ root, cacheDir, checkName: name });
    fs.rmSync(path.join(root, 'untracked.ts'));
    expect(record(dirty.treeSha)).toBeNull();

    git('commit', '-qm', 'same tree', '--allow-empty');
    git('branch', '-f', 'base', 'HEAD');
    expect(treeCacheCheckName({ root, strictMerge: true }, argv)).not.toBe(name);
  });

  it('parseArgs requires a non-empty --tree-cache directory', () => {
    expect(() => parseArgs(['node', 'ark-check', '--tree-cache', '--json'], {})).toThrow(
      /Missing value for --tree-cache/
    );
  });

  it('surfaces the steward-owned tree-cache security note in --help --all', () => {
    expect(TREE_CACHE_SECURITY_NOTE).toMatch(/stewards/i);
    expect(checkUsageAll()).toContain(TREE_CACHE_SECURITY_NOTE);
  });
});

describe('#447 generated workflow field notes', () => {
  it('includes draft skip, PR fail-closed fetch, runner-map comment, and cache env', () => {
    const yml = githubWorkflow(
      { cache: 'npm', setup: [], install: 'npm ci', run: 'npx ark-check --strict-merge' },
      { kind: 'version', value: '22' }
    );
    // Outside the checkout, so a pull request cannot commit cache files.
    expect(yml).toContain('path: ${{ runner.temp }}/arkgate-cache');
    expect(yml).toContain('ARK_CACHE_DIR: ${{ runner.temp }}/arkgate-cache');
    expect(yml).not.toContain('.ark/cache');
    const action = fs.readFileSync(path.resolve('action.yml'), 'utf8');
    expect(action).toContain('path: ${{ runner.temp }}/arkgate-cache');
    expect(action).toContain("format('{0}/arkgate-cache', runner.temp)");
    expect(action).not.toContain('.ark/cache');
    expect(yml).toContain('draft PR');
    expect(yml).toContain('fail closed');
    expect(yml).toContain('fromJSON');
    expect(yml).toContain('self-hosted');
    expect(yml).toContain('ARK_POLICY_BASE_BRANCH');
  });
});
