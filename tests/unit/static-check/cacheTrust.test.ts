/** A cache may cost time. It never changes a verdict, an exit code, or the output contract. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';

import { unsafeCacheDirectoryReason } from '../../../bin/lib/scan-cache.mjs';
import {
  maybeTreeCacheHit,
  recordTreeCacheSuccess,
  treeCacheCheckName,
} from '../../../bin/lib/tree-cache.mjs';

const CLI = path.resolve('bin/ark-check.mjs');
const ARK = path.resolve('bin/ark.mjs');
const MCP = path.resolve('bin/ark-mcp.mjs');
const temps: string[] = [];

afterEach(() => {
  for (const directory of temps.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function tempDir(name: string) {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `ark-cache-trust-${name}-`)));
  temps.push(directory);
  return directory;
}

function write(root: string, relativePath: string, content: string | object) {
  const target = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, typeof content === 'string' ? content : JSON.stringify(content));
}

function git(root: string, ...args: string[]) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
}

function commit(root: string, message: string) {
  git(root, 'add', '-A', '-f');
  git(root, 'commit', '-qm', message, '--allow-empty');
}

const BAD = 'import { db } from "../infra/db.js";\nexport const total = db;\n';

function project({ stewards }: { stewards?: string[] } = {}) {
  const root = tempDir('repo');
  write(root, 'package.json', { name: 'fixture', type: 'module' });
  write(root, 'tsconfig.json', { compilerOptions: { module: 'NodeNext', moduleResolution: 'NodeNext' } });
  write(root, 'ark.config.json', {
    schemaVersion: '1.3',
    include: ['src'],
    layers: [
      { name: 'Domain', patterns: ['src/domain/**'] },
      { name: 'Infra', patterns: ['src/infra/**'] },
    ],
    rules: [{ from: 'Domain', to: 'Infra', allowed: false }],
    ...(stewards ? { stewards } : {}),
  });
  write(root, 'src/domain/a.ts', 'export const total = 1;\n');
  write(root, 'src/infra/db.ts', 'export const db = 1;\n');
  git(root, 'init', '-q', '--initial-branch=main');
  git(root, 'config', 'user.email', 'arkgate@example.invalid');
  git(root, 'config', 'user.name', 'ArkGate Test');
  commit(root, 'base');
  return root;
}

type Env = Record<string, string | undefined>;

function run(root: string, command: string[], env: Env = {}, input?: string) {
  const childEnv: NodeJS.ProcessEnv = { ...process.env, ARK_CACHE_DIR: '' };
  const fromJob = ['CI', 'GITHUB_ACTIONS', 'GITHUB_ACTOR', 'GITHUB_BASE_REF', 'GITHUB_EVENT_PATH'];
  for (const name of [...fromJob, 'ARK_STEWARD', 'ARK_POLICY_BASE_REF']) {
    delete childEnv[name];
  }
  const result = spawnSync(process.execPath, command, {
    cwd: root,
    encoding: 'utf8',
    env: { ...childEnv, ...env },
    input,
  });
  return { status: result.status, stdout: result.stdout, output: result.stdout + result.stderr };
}

const check = (root: string, args: string[], env: Env = {}) => run(root, [CLI, '--root', root, ...args], env);

/** The two write surfaces that read the same facts: `ark preflight` and the apply_patch hook. */
function writeSurfaces(root: string, env: Env) {
  // The patch closes a cycle: a verdict needs the real imports of src/domain/a.ts.
  const content = "import { total } from './a';\nexport const harmless = total;";
  const changes = path.join(tempDir('changes'), 'changes.json');
  fs.writeFileSync(changes, JSON.stringify([{ path: 'src/domain/c.ts', content }]));
  const command = ['*** Begin Patch', '*** Add File: src/domain/c.ts', content.replace(/^/gm, '+'), '*** End Patch'].join('\n');
  return [
    run(root, [ARK, 'preflight', '--root', root, '--changes', changes], env),
    run(
      root,
      [MCP, '--hook', '--root', root, '--config', 'ark.config.json'],
      { ...env, ARK_RESIDENT_HOOK: '' },
      JSON.stringify({ tool_name: 'apply_patch', tool_input: { command } })
    ),
  ];
}

describe('disk cache inside the checkout', () => {
  /** Commit a violation together with facts that say the file has no import. */
  function forge(root: string, cacheDir: string, source = BAD) {
    write(root, 'src/domain/a.ts', source);
    expect(check(root, [], { ARK_CACHE_DIR: cacheDir }).status).toBe(1);
    const directory = path.join(root, cacheDir);
    for (const name of fs.readdirSync(directory)) {
      const file = path.join(directory, name);
      if (!name.startsWith('facts-')) {
        fs.rmSync(file, { recursive: true });
        continue;
      }
      const facts = JSON.parse(gunzipSync(fs.readFileSync(file)).toString('utf8'));
      facts.entries['src/domain/a.ts'].parsed.dependencies = [];
      fs.writeFileSync(file, gzipSync(JSON.stringify(facts)));
    }
    commit(root, 'forged');
    const clone = path.join(tempDir('clone'), 'repo');
    git(root, 'clone', '-q', root, clone);
    return clone;
  }

  it('does not read a cache that a commit supplies', () => {
    const clone = forge(project(), '.ark/cache');
    const run = check(clone, [], { ARK_CACHE_DIR: '.ark/cache' });
    expect(run.output).toContain('LAYER_IMPORT_VIOLATION');
    expect(run.output).toContain('Git tracks files in it');
    expect(run.status).toBe(1);

    // The JSON document stays alone on stdout.
    const json = check(clone, ['--json'], { ARK_CACHE_DIR: '.ark/cache' });
    expect(JSON.parse(json.stdout).ok).toBe(false);
  });

  it('gives the write surfaces the verdict of ark-check over a cache that a commit supplies', () => {
    const root = project();
    const config = JSON.parse(fs.readFileSync(path.join(root, 'ark.config.json'), 'utf8'));
    write(root, 'ark.config.json', { ...config, arkRules: { Domain: 'arkrules/Domain.json' } });
    write(root, 'arkrules/Domain.json', {
      schemaVersion: '1.0',
      layer: 'Domain',
      invariants: [{ id: 'TOTAL-1', description: 'Total.', mode: 'advisory', coverage: { test: true } }],
    });
    const clone = forge(root, '.ark/cache', `${BAD}export { harmless } from './c';\n`);
    for (const surface of writeSurfaces(clone, { ARK_CACHE_DIR: '.ark/cache' })) {
      expect(surface.output).toContain('CIRCULAR_DEPENDENCY');
      expect(surface.status).not.toBe(0);
    }
    // Neither the facts nor the evidence of that directory was written, so neither was opened.
    expect(git(clone, 'status', '--porcelain')).toBe('');
  });

  it('refuses a tracked directory behind a link, in another case, or above the project root', () => {
    const root = project();
    const reason = (project: string, directory: string) => {
      const before = process.env.ARK_CACHE_DIR;
      process.env.ARK_CACHE_DIR = directory;
      try {
        return unsafeCacheDirectoryReason(project);
      } finally {
        process.env.ARK_CACHE_DIR = before;
      }
    };
    write(root, 'data/facts-v1.json.gz', 'x');
    fs.symlinkSync('data', path.join(root, 'linked'));
    commit(root, 'cache files');
    expect(reason(root, path.join(root, 'linked'))).toMatch(/Git tracks files/);
    expect(reason(path.join(root, 'src'), path.join(root, 'data'))).toMatch(/Git tracks files/);
    git(root, 'mv', 'data/facts-v1.json.gz', 'src/x');
    write(root, 'data/facts-v1.json.gz', 'x');
    git(root, 'update-index', '--add', '--cacheinfo', `100644,${git(root, 'hash-object', 'src/x')},DATA/facts-v1.json.gz`);
    expect(reason(root, path.join(root, 'data'))).toMatch(/Git tracks files/);

    write(root, 'untracked/facts-v1.json.gz', 'x');
    expect(reason(root, path.join(root, 'untracked'))).toBeNull();
    expect(reason(root, path.join(root, 'absent'))).toBeNull();
    expect(reason(root, tempDir('outside'))).toBeNull();
    expect(reason(path.join(root, 'no-project'), path.join(root, 'data'))).toBeNull();
    fs.writeFileSync(path.join(root, '.git/index'), 'broken');
    expect(reason(root, path.join(root, 'untracked'))).toMatch(/Git did not confirm/);
  });

  it('keeps an untracked .ark/cache warm for a workflow that already exists', () => {
    const root = project();
    const cacheDir = path.join(root, '.ark/cache');
    expect(check(root, [], { ARK_CACHE_DIR: '.ark/cache' }).output).not.toContain('Disk cache ignored');
    const [facts] = fs.readdirSync(cacheDir).filter((name) => name.startsWith('facts-'));
    const { ino } = fs.statSync(path.join(cacheDir, facts!));
    const second = check(root, [], { ARK_CACHE_DIR: '.ark/cache' });
    expect(second.output).not.toContain('Disk cache ignored');
    expect(second.status).toBe(0);
    expect(fs.statSync(path.join(cacheDir, facts!)).ino).toBe(ino);
  });
});

describe('unusable cache directory', () => {
  it('costs only the reuse', () => {
    const root = project();
    const file = path.join(tempDir('file'), 'not-a-directory');
    fs.writeFileSync(file, '');
    const locked = tempDir('locked');
    fs.chmodSync(locked, 0o000);
    try {
      for (const cacheDir of [file, path.join(file, 'below'), locked]) {
        const run = check(root, [], { ARK_CACHE_DIR: cacheDir });
        expect(run.output).toContain('Ark check passed');
        expect(run.status).toBe(0);
      }
    } finally {
      fs.chmodSync(locked, 0o700);
    }
  });
});

describe('--tree-cache', () => {
  const HIT = 'tree-cache hit';

  it('never lets a changed-files pass answer for the full check', () => {
    const root = project();
    write(root, 'src/domain/a.ts', BAD);
    commit(root, 'violation already in the base');
    git(root, 'checkout', '-qb', 'work');
    write(root, 'src/domain/b.ts', 'export const b = 1;\n');
    commit(root, 'clean change');
    const args = ['--base', 'main', '--tree-cache', tempDir('tree')];
    expect(check(root, args, { ARK_CHECK_LOCAL: '1' }).status).toBe(0);
    expect(check(root, args, { ARK_CHECK_LOCAL: '1' }).output).toContain(HIT);
    const full = check(root, args);
    expect(full.output).not.toContain(HIT);
    expect(full.status).toBe(1);
  });

  it('never lets a steward pass answer for another author or without the session', () => {
    const root = project({ stewards: ['alice'] });
    git(root, 'checkout', '-qb', 'law');
    write(root, '.ark-baseline.json', { schemaVersion: '1.0', violations: ['frozen'], keys: ['frozen'] });
    commit(root, 'grow the baseline');
    const args = ['--contract-diff', '--baseline', '.ark-baseline.json', '--base', 'main', '--tree-cache', tempDir('tree')];
    const asAlice = { GITHUB_ACTOR: 'alice', ARK_CONTRACT_SESSION: '1' };
    expect(check(root, args, asAlice).output).toContain('Ark check passed');
    expect(check(root, args, asAlice).output).toContain(HIT);
    for (const env of [{ ...asAlice, GITHUB_ACTOR: 'mallory' }, { GITHUB_ACTOR: 'mallory' }, { GITHUB_ACTOR: 'alice' }]) {
      const run = check(root, args, env);
      expect(run.output).not.toContain(HIT);
      expect(run.status).toBe(1);
    }
  });

  it('misses when the discovered team base moves', () => {
    const root = project();
    write(root, 'src/domain/a.ts', BAD);
    commit(root, 'violation');
    write(root, 'src/domain/b.ts', 'export const b = 1;\n');
    commit(root, 'clean change');
    git(root, 'checkout', '-qb', 'work');
    git(root, 'branch', '-f', 'main', 'work~1');
    const args = ['--changed', '--tree-cache', tempDir('tree')];
    expect(check(root, args).status).toBe(0);
    expect(check(root, args).output).toContain(HIT);
    git(root, 'branch', '-f', 'main', 'work~2');
    const moved = check(root, args);
    expect(moved.output).not.toContain(HIT);
    expect(moved.status).toBe(1);
  });

  it('records and finds the same name with --persona', () => {
    const root = project();
    git(root, 'checkout', '-qb', 'work');
    write(root, 'src/domain/b.ts', 'export const b = 1;\n');
    commit(root, 'clean change');
    const args = ['--persona', 'contributor', '--tree-cache', tempDir('tree')];
    expect(check(root, args).status).toBe(0);
    expect(check(root, args).output).toContain(HIT);
  });

  it('never vouches for a source file that Git does not report', () => {
    const root = project();
    write(root, '.gitignore', 'client.ts\nnode_modules\ndist\nnested\n');
    commit(root, 'ignore generated code');
    const args = ['--tree-cache', tempDir('tree')];
    expect(check(root, args).status).toBe(0);
    write(root, 'node_modules/pkg/index.js', 'module.exports = 1;\n');
    write(root, 'dist/domain/a.js', 'export {};\n');
    expect(check(root, args).output).toContain(HIT);

    const denied = () => {
      const run = check(root, args);
      expect(run.output).not.toContain(HIT);
      expect(run.output).toContain('LAYER_IMPORT_VIOLATION');
      expect(run.status).toBe(1);
    };
    write(root, 'src/domain/client.ts', BAD);
    denied();
    fs.rmSync(path.join(root, 'src/domain/client.ts'));

    git(root, 'config', 'status.showUntrackedFiles', 'no');
    write(root, 'src/domain/y.ts', BAD);
    denied();
    fs.rmSync(path.join(root, 'src/domain/y.ts'));

    write(root, 'src/domain/nested/z.ts', BAD.replace('../infra', '../../infra'));
    git(path.join(root, 'src/domain/nested'), 'init', '-q');
    denied();
  });

  /** Passes, hits, then misses and finds the violation once `edit` changed an input. */
  function missesAfter(root: string, flags: string[], edit: () => void, env: Env = {}) {
    const args = [...flags, '--tree-cache', tempDir('tree')];
    settle();
    const first = check(root, args, env);
    expect(first.output).toContain('Ark check passed');
    expect(check(root, args, env).output).toContain(HIT);
    edit();
    settle();
    const after = check(root, args, env);
    expect(after.output).not.toContain(HIT);
    expect(after.output).toContain('LAYER_IMPORT_VIOLATION');
    expect(after.status).toBe(1);
  }
  const settle = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 45);
  const PATHS = { compilerOptions: { paths: { '#db': ['../src/infra/db.ts'] } } };
  const IMPORTS_ALIAS = 'import { db } from "#db";\nexport const total = db;\n';

  it('misses when an ignored tsconfig that the project extends changes', () => {
    const root = project();
    write(root, '.gitignore', '.generated\n');
    write(root, 'tsconfig.json', { extends: './.generated/tsconfig.json' });
    write(root, '.generated/tsconfig.json', {});
    write(root, 'src/domain/u.ts', IMPORTS_ALIAS);
    git(root, 'add', '.');
    git(root, 'commit', '-qm', 'generated config');
    missesAfter(root, [], () => write(root, '.generated/tsconfig.json', PATHS));
  });

  it('misses when a --tsconfig outside the repository changes', () => {
    const root = project();
    const outside = path.join(tempDir('config'), 'tsconfig.json');
    write(path.dirname(outside), 'tsconfig.json', {});
    write(root, 'src/domain/u.ts', IMPORTS_ALIAS);
    commit(root, 'alias');
    missesAfter(root, ['--tsconfig', outside], () =>
      fs.writeFileSync(
        outside,
        JSON.stringify({ compilerOptions: { paths: { '#db': [path.join(root, 'src/infra/db.ts')] } } })
      )
    );
  });

  it('misses when an ignored baseline is gone', () => {
    const root = project();
    write(root, '.gitignore', '.ark-baseline.json\n');
    write(root, 'src/domain/a.ts', BAD);
    git(root, 'add', '.');
    git(root, 'commit', '-qm', 'known debt');
    expect(check(root, ['--update-baseline', '--contract-session']).status).toBe(0);
    missesAfter(root, ['--baseline'], () => fs.rmSync(path.join(root, '.ark-baseline.json')));
  });

  it.each([['with the disk cache', {}], ['with --no-cache', { ARK_NO_CACHE: '1' }]])(
    'misses when an install links a workspace package (%s)',
    (_name, env) => {
      const root = project();
      write(root, '.gitignore', 'node_modules\n');
      write(root, 'package.json', { name: 'fixture', type: 'module', workspaces: ['src/infra'] });
      write(root, 'src/infra/package.json', { name: '@x/infra', type: 'module', exports: { './db': './db.ts' } });
      write(root, 'src/domain/u.ts', "import { db } from '@x/infra/db';\nexport const total = db;\n");
      commit(root, 'workspace package');
      missesAfter(
        root,
        [],
        () => {
          fs.mkdirSync(path.join(root, 'node_modules/@x'), { recursive: true });
          fs.symlinkSync('../../src/infra', path.join(root, 'node_modules/@x/infra'));
        },
        { ARK_CACHE_DIR: tempDir('facts'), ...env }
      );
    }
  );

  it('hits again after a new checkout and install of the same versions', () => {
    const root = project();
    write(root, '.gitignore', 'node_modules\n');
    write(root, 'src/domain/u.ts', "import { p } from 'pkg';\nexport const total = p;\n");
    commit(root, 'package');
    const install = () => {
      fs.rmSync(path.join(root, 'node_modules'), { recursive: true, force: true });
      write(root, 'node_modules/pkg/package.json', { name: 'pkg', main: 'index.js' });
      write(root, 'node_modules/pkg/index.js', 'exports.p = 1;\n');
      settle();
    };
    const args = ['--tree-cache', tempDir('tree')];
    install();
    expect(check(root, args).status).toBe(0);
    install();
    expect(check(root, args).output).toContain(HIT);
  });

  it('records no pass for the tree of another commit or for another build', () => {
    const root = project();
    const cacheDir = tempDir('tree');
    const checkName = treeCacheCheckName({ root }, []);
    const { treeSha } = maybeTreeCacheHit({ root, cacheDir, checkName });
    write(root, 'src/domain/a.ts', BAD);
    commit(root, 'violation while the check runs');
    const run = { args: { root }, cacheDir, checkName, startedAtMs: Date.now(), observed: [] };
    expect(recordTreeCacheSuccess({ ...run, treeSha })).toBeNull();
    expect(fs.readdirSync(cacheDir)).toEqual([]);

    const now = maybeTreeCacheHit({ root, cacheDir, checkName }).treeSha;
    // An untracked input that is newer than the check may have been read before the change.
    write(root, '.git/late.json', {});
    const observed = [path.join(root, '.git/late.json')];
    expect(recordTreeCacheSuccess({ ...run, treeSha: now, startedAtMs: 0, observed })).toBeNull();
    expect(recordTreeCacheSuccess({ ...run, treeSha: now, observed: undefined })).toBeNull();
    expect(recordTreeCacheSuccess({ ...run, treeSha: now })).not.toBeNull();

    const tool = tempDir('tool');
    fs.cpSync(path.resolve('bin'), path.join(tool, 'bin'), { recursive: true });
    fs.copyFileSync(path.resolve('package.json'), path.join(tool, 'package.json'));
    fs.appendFileSync(path.join(tool, 'bin/lib/analysis-engine.mjs'), '\n// patched\n');
    const program = `
      import { treeCacheCheckName } from ${JSON.stringify(pathToFileURL(path.join(tool, 'bin/lib/tree-cache.mjs')))};
      process.stdout.write(treeCacheCheckName({ root: ${JSON.stringify(root)} }, []));
    `;
    const patched = spawnSync(process.execPath, ['--input-type=module', '-e', program], { encoding: 'utf8' });
    expect(patched.stderr).toBe('');
    expect(patched.stdout).toMatch(/^ark-check\+[0-9a-f]{16}$/);
    expect(patched.stdout).not.toBe(checkName);
  });

  it('keeps the --json, --json-out, and --report contracts on a hit', () => {
    const root = project();
    const cache = ['--tree-cache', tempDir('tree')];
    expect(check(root, ['--json', ...cache]).status).toBe(0);
    const json = check(root, ['--json', ...cache]);
    expect(JSON.parse(json.stdout)).toMatchObject({ ok: true, treeCacheHit: true });

    const out = path.join(tempDir('out'), 'result.json');
    check(root, ['--json-out', out, ...cache]);
    fs.rmSync(out);
    expect(check(root, ['--json-out', out, ...cache]).status).toBe(0);
    expect(JSON.parse(fs.readFileSync(out, 'utf8'))).toMatchObject({ ok: true, treeCacheHit: true });

    const report = path.join(tempDir('report'), 'report.html');
    const reportArgs = ['--report', report, '--no-open', ...cache];
    check(root, reportArgs);
    expect(fs.existsSync(report)).toBe(true);
    expect(check(root, ['--report', report, '--no-open', '--tree-cache', tempDir('tree')]).status).toBe(0);
    fs.rmSync(report);
    check(root, reportArgs);
    expect(fs.existsSync(report)).toBe(true);
  });
});

describe('--json-out when the team gate ends the run', () => {
  it('writes the file for a pass without governed changes and for new ungoverned source', () => {
    const root = project();
    const out = path.join(tempDir('out'), 'result.json');
    const cheap = check(root, ['--changed', '--base', 'HEAD', '--json-out', out]);
    expect(cheap.stdout).toBe('');
    expect(JSON.parse(fs.readFileSync(out, 'utf8'))).toMatchObject({ ok: true, cheap: true });

    write(root, 'tools/new.ts', 'export {};\n');
    const dumped = check(root, ['--persona', 'agent', '--base', 'HEAD', '--json-out', out]);
    expect(dumped.stdout).toBe('');
    expect(JSON.parse(fs.readFileSync(out, 'utf8'))).toMatchObject({ ok: false });
  });
});
