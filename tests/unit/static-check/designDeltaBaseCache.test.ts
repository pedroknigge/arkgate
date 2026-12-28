/** #450 — the base side of design delta is analyzed once for each base tree. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { evaluateGitDesignDelta, evaluateWriteDesignDelta } from '../../../bin/lib/design-delta.mjs';

const ARK_CHECK = path.resolve('bin/ark-check.mjs');
const LEGACY = 'apps/web/src/product/legacy-policy.ts';
const temps: string[] = [];
let cacheDir: string;

const config = {
  schemaVersion: '1.0',
  include: ['apps'],
  layers: [{ name: 'PresentationAdapters', patterns: ['apps/web/src/product/**'] }],
  rules: [],
};

function tempDir(name: string) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), `ark-design-cache-${name}-`));
  temps.push(directory);
  return directory;
}

function write(root: string, relativePath: string, content: string) {
  const absolutePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, content);
}

function git(root: string, args: string[]) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  expect(result.status, result.stderr || result.stdout).toBe(0);
  return result.stdout.trim();
}

function commit(root: string, message: string) {
  git(root, ['add', '.']);
  git(root, ['commit', '-qm', message]);
}

function fixture(projectDirectory = '') {
  const top = tempDir('repo');
  const root = path.join(top, projectDirectory);
  write(root, 'ark.config.json', `${JSON.stringify(config, null, 2)}\n`);
  write(
    root,
    LEGACY,
    'export function canDeleteListing(ownerId: string, userId: string) {\n  return ownerId === userId;\n}\n'
  );
  write(root, 'apps/web/src/product/page.tsx', 'export const Page = () => <main>Listings</main>;\n');
  git(top, ['init', '-q', '--initial-branch=fixture']);
  git(top, ['config', 'user.email', 'arkgate@example.invalid']);
  git(top, ['config', 'user.name', 'ArkGate Test']);
  commit(top, 'base');
  return root;
}

/** One evaluation, with the parsed paths and the git object reads it needed. */
function evaluate(root: string, options: Record<string, unknown> = {}) {
  const parsed: string[] = [];
  const spyTs = new Proxy(ts, {
    get: (target, key) =>
      key === 'createSourceFile'
        ? (fileName: string, ...rest: [string, ts.ScriptTarget]) => {
            parsed.push(fileName);
            return ts.createSourceFile(fileName, ...rest);
          }
        : key === 'version' && options.typescriptVersion
          ? options.typescriptVersion
          : Reflect.get(target, key),
  });
  const trace = path.join(tempDir('trace'), 'git.log');
  vi.stubEnv('GIT_TRACE', trace);
  const delta = evaluateGitDesignDelta({
    root,
    config,
    configPath: 'ark.config.json',
    baseRef: 'HEAD',
    ts: spyTs,
    cache: true,
    ...options,
  } as any);
  vi.stubEnv('GIT_TRACE', '0');
  // The base config is one read; the base sources are the second.
  const blobReads = fs.readFileSync(trace, 'utf8').match(/built-in: git cat-file --batch/g)?.length ?? 0;
  return { delta, parsed, readsBaseSources: blobReads > 1 };
}

const entries = () => {
  const directory = path.join(cacheDir, 'design-base-v2');
  return fs.existsSync(directory) ? fs.readdirSync(directory).map((name) => path.join(directory, name)) : [];
};

beforeEach(() => {
  cacheDir = tempDir('cache');
  vi.stubEnv('ARK_CACHE_DIR', cacheDir);
  vi.stubEnv('ARK_NO_CACHE', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
  for (const directory of temps.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

describe('design-delta base cache', () => {
  it('does not read base blobs or analyze the base again for the same base tree', () => {
    const root = fixture();
    write(root, 'apps/web/src/product/new-policy.ts', 'export const canEdit = (a: string, b: string) => a === b;\n');
    const first = evaluate(root);
    expect(first.readsBaseSources).toBe(true);
    expect(first.parsed.sort()).toEqual([LEGACY, 'apps/web/src/product/new-policy.ts']);
    expect(entries()).toHaveLength(1);

    const second = evaluate(root);
    expect(second.readsBaseSources).toBe(false);
    expect(second.parsed).toEqual(['apps/web/src/product/new-policy.ts']);
    expect(second.delta).toEqual(first.delta);
    expect(second.delta).toMatchObject({ complete: true, valid: false, baseFindingCount: 1, candidateFindingCount: 2 });
    expect(evaluate(root, { cache: false }).delta).toEqual(first.delta);
  });

  it('shares one result between commits and directories that have the same project tree', () => {
    const root = fixture('packages/web');
    const top = path.resolve(root, '../..');
    evaluate(root);
    write(top, 'other/readme.md', 'outside the project\n');
    commit(top, 'outside');
    const next = evaluate(root);
    expect(next.readsBaseSources).toBe(false);
    expect(next.delta).toMatchObject({ complete: true, valid: true, baseFindingCount: 1 });
    expect(next.delta.base.commit).toBe(git(root, ['rev-parse', 'HEAD']));
  });

  it('misses when any key input changes', () => {
    const root = fixture();
    evaluate(root);
    expect(evaluate(root).readsBaseSources).toBe(false);

    expect(evaluate(root, { typescriptVersion: '0.0.0-other' }).readsBaseSources).toBe(true);

    write(root, '.ark/golden-pattern.json', JSON.stringify({ name: 'g', norm: 'n', newCodeHome: 'packages/rules/' }));
    const golden = evaluate(root);
    expect(golden.readsBaseSources).toBe(true);

    write(root, 'alt.config.json', JSON.stringify({ ...config, layers: [] }));
    commit(root, 'other config in the base');
    const otherTree = evaluate(root);
    expect(otherTree.readsBaseSources).toBe(true);
    expect(evaluate(root, { configPath: 'alt.config.json' }).delta.baseFindingCount).toBe(0);
    expect(evaluate(root).readsBaseSources).toBe(false);
    expect(entries()).toHaveLength(5);
  });

  it('ignores a corrupt, partial, or foreign entry and never turns red into green', () => {
    const root = fixture();
    write(root, 'apps/web/src/product/copied.ts', 'export const canPublish = (a: string) => a === "x";\n');
    const expected = evaluate(root).delta;
    expect(expected.valid).toBe(false);
    const [entry] = entries();
    const healthy = fs.readFileSync(entry);
    const stored = JSON.parse(gunzipSync(healthy).toString('utf8'));
    const forged = {
      ...stored,
      findings: [
        ...stored.findings,
        {
          ...stored.findings[0],
          identity: 'domain-logic-in-ui|apps/web/src/product/copied.ts|canPublish|authorization-policy-rule',
        },
      ],
    };
    const damaged = [
      Buffer.alloc(0),
      healthy.subarray(0, healthy.length / 2),
      Buffer.from('not gzip'),
      gzipSync('{}'),
      gzipSync('null'),
      gzipSync(JSON.stringify(forged)),
      gzipSync(JSON.stringify({ ...stored, findings: undefined })),
      gzipSync(JSON.stringify({ ...stored, key: 'other' })),
    ];
    for (const bytes of damaged) {
      fs.writeFileSync(entry, bytes);
      const run = evaluate(root);
      expect(run.readsBaseSources).toBe(true);
      expect(run.delta).toEqual(expected);
      expect(evaluate(root).readsBaseSources).toBe(false);
    }
  });

  it('is off by default and bypassed by ARK_NO_CACHE=1 and an empty ARK_CACHE_DIR', () => {
    const root = fixture();
    evaluate(root, { cache: false });
    vi.stubEnv('ARK_NO_CACHE', '1');
    evaluate(root);
    vi.stubEnv('ARK_NO_CACHE', '');
    vi.stubEnv('ARK_CACHE_DIR', '');
    evaluate(root);
    vi.stubEnv('ARK_CACHE_DIR', cacheDir);
    expect(entries()).toEqual([]);

    evaluate(root);
    vi.stubEnv('ARK_NO_CACHE', '1');
    expect(evaluate(root).readsBaseSources).toBe(true);
  });

  it('--no-cache neither reads nor writes the base cache', () => {
    const root = fixture();
    const run = spawnSync(
      process.execPath,
      [ARK_CHECK, '--root', root, '--fail-on-new-smells', '--base-ref', 'HEAD', '--json', '--no-cache'],
      { cwd: root, encoding: 'utf8', env: { ...process.env, ARK_CACHE_DIR: cacheDir } }
    );
    expect(JSON.parse(run.stdout).designDelta).toMatchObject({ complete: true, valid: true });
    expect(entries()).toEqual([]);
  });

  it('ark-check fills the base cache on one run and answers the same from it on the next', () => {
    const root = fixture();
    const check = () => {
      const run = spawnSync(
        process.execPath,
        [ARK_CHECK, '--root', root, '--fail-on-new-smells', '--base-ref', 'HEAD', '--json'],
        { cwd: root, encoding: 'utf8', env: { ...process.env, ARK_CACHE_DIR: cacheDir } }
      );
      return { status: run.status, designDelta: JSON.parse(run.stdout).designDelta };
    };
    const first = check();
    expect(first.designDelta).toMatchObject({ complete: true, valid: true });
    expect(entries()).toHaveLength(1);
    // A changed file makes the second run a real scan that only the base cache can shorten.
    write(root, 'apps/web/src/product/extra.ts', 'export const extra = 1;\n');
    const second = check();
    expect(second.status).toBe(first.status);
    expect(second.designDelta).toMatchObject({ complete: true, valid: true });
    expect(entries()).toHaveLength(1);
  });

  it('writes atomically, keeps the newest entries, and survives an unwritable directory', () => {
    const root = fixture();
    const directory = path.join(cacheDir, 'design-base-v2');
    fs.mkdirSync(directory);
    for (let index = 0; index < 12; index += 1) {
      const old = path.join(directory, `old-${index}.json.gz`);
      fs.writeFileSync(old, 'x');
      fs.utimesSync(old, 1000 + index, 1000 + index);
    }
    evaluate(root);
    const kept = entries().map((file) => path.basename(file));
    expect(kept).toHaveLength(8);
    expect(kept).toContain('old-11.json.gz');
    expect(kept).not.toContain('old-4.json.gz');
    expect(kept.some((name) => name.includes('.tmp.'))).toBe(false);
    expect(evaluate(root).readsBaseSources).toBe(false);

    const blocked = path.join(cacheDir, 'file');
    fs.writeFileSync(blocked, '');
    vi.stubEnv('ARK_CACHE_DIR', blocked);
    expect(evaluate(root).delta).toMatchObject({ complete: true, valid: true });
  });
});

describe('design-delta candidate cost and move matching', () => {
  it('parses only files that can hold a rule name', () => {
    const root = fixture();
    write(root, 'apps/web/src/product/escaped.ts', 'export const \\u0063anSee = (a: string) => a === "x";\n');
    write(root, 'apps/web/src/product/plain.ts', 'export const title = "Listings";\n');
    const run = evaluate(root, { cache: false });
    expect(run.parsed.sort()).toEqual(['apps/web/src/product/escaped.ts', LEGACY]);
    expect(run.delta.changes.map((change: any) => change.evidence.symbol)).toEqual(['canSee']);
  });

  it('uses the governed file list of the caller instead of a second tree walk', () => {
    const root = fixture();
    const files = [LEGACY, 'apps/web/src/product/page.tsx'].map((file) => path.join(root, file));
    const walked = evaluate(root).delta;
    const readdir = vi.spyOn(fs, 'readdirSync');
    expect(evaluate(root, { governedFiles: files }).delta).toEqual(walked);
    expect(readdir).not.toHaveBeenCalled();
    readdir.mockRestore();
  });

  it.each(['a-copy.ts', 'z-copy.ts'])('blocks a copy of a rule that still exists (%s)', (name) => {
    const root = fixture();
    const content = fs.readFileSync(path.join(root, LEGACY), 'utf8');
    const relativePath = `apps/web/src/product/${name}`;
    const written = evaluateWriteDesignDelta({ root, config, ts, changes: [{ path: relativePath, content }] });
    expect(written.valid).toBe(false);
    write(root, relativePath, content);
    expect(evaluate(root).delta).toMatchObject({
      valid: false,
      changes: [{ classification: 'new', evidence: { path: relativePath } }],
    });
  });

  it('judges a write from the touched files and reads the tree only for the whole-tree evidence', () => {
    const root = fixture();
    const read = vi.spyOn(fs, 'readFileSync');
    const page = path.join(root, 'apps/web/src/product/page.tsx');
    const delta = evaluateWriteDesignDelta({
      root,
      config,
      ts,
      changes: [
        { path: LEGACY, delete: true },
        { path: 'apps/web/src/product/moved.ts', content: fs.readFileSync(path.join(root, LEGACY), 'utf8') },
      ],
    });
    expect(delta).toMatchObject({ valid: true, changes: [] });
    expect(read.mock.calls.map(([file]) => file)).not.toContain(page);
    expect(JSON.parse(JSON.stringify(delta))).toMatchObject({
      base: { kind: 'candidate-tree', value: expect.stringMatching(/^sha256:/) },
      baseFindingCount: 1,
      candidateFindingCount: 1,
      historicalResidualCount: 1,
    });
    expect(read.mock.calls.map(([file]) => file)).toContain(page);
    read.mockRestore();
  });

  it('names a git call that did not finish, not its partial output', () => {
    const root = fixture();
    vi.stubEnv('PATH', tempDir('no-git'));
    const delta = evaluateGitDesignDelta({ root, config, baseRef: 'HEAD', ts } as any);
    expect(delta).toMatchObject({ complete: false, valid: false, error: 'base ref is unresolvable: ENOENT' });
  });
});

describe('design-delta base scope', () => {
  const RULE = 'export function canEdit(a: string, b: string) {\n  return a === b;\n}\n';
  const scoped = { ...config, include: ['src'], exclude: ['src/ui/excluded/**'], layers: [] };

  /** `base` files in the base commit, then `change` on the working tree. */
  function delta(base: string[], change: (root: string) => void) {
    const root = tempDir('scope');
    write(root, 'ark.config.json', JSON.stringify(scoped));
    for (const file of base) write(root, file, RULE);
    git(root, ['init', '-q', '--initial-branch=fixture']);
    git(root, ['config', 'user.email', 'arkgate@example.invalid']);
    git(root, ['config', 'user.name', 'ArkGate Test']);
    commit(root, 'base');
    change(root);
    return evaluateGitDesignDelta({ root, config: scoped, baseRef: 'HEAD', ts } as any);
  }

  it('does not report an old rule as new in an included UI file without a layer', () => {
    const result = delta(['src/ui/V.ts'], (root) => write(root, 'src/ui/V.ts', `${RULE}// note\n`));
    expect(result).toMatchObject({ complete: true, valid: true, baseFindingCount: 1, candidateFindingCount: 1 });
  });

  it('accepts a moved rule of an included UI file without a layer', () => {
    const result = delta(['src/ui/V.ts'], (root) => {
      fs.rmSync(path.join(root, 'src/ui/V.ts'));
      write(root, 'src/ui/W.ts', RULE);
    });
    expect(result).toMatchObject({ complete: true, valid: true });
  });

  it.each(['legacy/ui/Old.ts', 'src/ui/excluded/Old.ts', 'src/fixtures/ui/Old.ts', 'src/ui/Old.test.ts'])(
    'blocks a new rule when %s, which the scan never reads, has the same one',
    (outside) => {
      const result = delta([outside], (root) => write(root, 'src/ui/New.ts', RULE));
      expect(result).toMatchObject({ complete: true, valid: false, baseFindingCount: 0 });
      expect(result.changes).toMatchObject([{ classification: 'new', evidence: { path: 'src/ui/New.ts' } }]);
    }
  );
});
