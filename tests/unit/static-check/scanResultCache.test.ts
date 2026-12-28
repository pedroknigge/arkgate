import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';

import {
  openArchitectureScanCache,
  runArchitectureScan,
} from '../../../bin/lib/architecture-scan.mjs';
import { settledBefore } from '../../../bin/lib/scan-cache.mjs';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const CLI = path.join(REPO, 'bin/ark-check.mjs');
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

type Project = {
  root: string;
  cacheDir: string;
  write: (rel: string, text: string | object) => void;
  config: () => Record<string, unknown>;
};

const CONFIG = {
  schemaVersion: '1.3',
  include: ['packages/app/src'],
  coverage: { coverageRoots: ['tests'], maxFiles: 1000 },
  layers: [
    { name: 'DomainModel', patterns: ['packages/app/src/domain/**'] },
    { name: 'ApplicationOrchestration', patterns: ['packages/app/src/application/**'] },
    { name: 'PersistenceAdapters', patterns: ['packages/app/src/infra/**'] },
  ],
  rules: [{ from: 'DomainModel', to: 'PersistenceAdapters', allowed: false }],
  arkRules: {
    DomainModel: 'arkrules/DomainModel.json',
    ApplicationOrchestration: 'arkrules/ApplicationOrchestration.json',
  },
};

const HEAVY = [
  'export function canPlaceOrder(order: { total: number }) { return order.total > 0; }',
  'export function calculateDiscount(order: { total: number }) { return order.total * 0.1; }',
  '',
].join('\n');

function project(): Project {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-scan-cache-')));
  roots.push(base);
  const root = path.join(base, 'repo');
  const write = (rel: string, text: string | object) => {
    const target = path.join(root, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof text === 'string' ? text : JSON.stringify(text));
  };
  write('package.json', { name: 'scan-cache-fixture' });
  write('tsconfig.json', { compilerOptions: { module: 'ESNext', moduleResolution: 'bundler' } });
  write('ark.config.json', CONFIG);
  write('arkrules/DomainModel.json', {
    schemaVersion: '1.0',
    layer: 'DomainModel',
    structure: [],
    invariants: [
      { id: 'ORDER-TOTAL', description: 'Total stays positive.', mode: 'enforced', coverage: { test: true } },
      {
        id: 'ORDER-DISCOUNT',
        description: 'Discount is bounded.',
        mode: 'advisory',
        coverage: { symbol: 'applyBoundedDiscount' },
      },
    ],
  });
  write('arkrules/ApplicationOrchestration.json', {
    schemaVersion: '1.0',
    layer: 'ApplicationOrchestration',
    structure: [{ id: 'orch', sensor: 'orchestration-only', mode: 'enforced' }],
    invariants: [],
  });
  write('packages/app/src/domain/order.ts', "import { missing } from './missing';\nexport const order = missing;\n");
  write('packages/app/src/domain/price.ts', 'export const price = 1;\n');
  write('packages/app/src/application/place.ts', "import { price } from '../domain/price';\nexport const place = price;\n");
  write('packages/app/src/infra/db.ts', 'export const db = {};\n');
  write('tests/order.test.ts', "it('ORDER-TOTAL stays positive', () => {});\n");
  // A whole-second mtime, so a test can restore it exactly.
  fs.utimesSync(path.join(root, 'tests/order.test.ts'), 1_700_000_000, 1_700_000_000);
  write('tests/other.test.ts', "it('unrelated', () => {});\n");
  return {
    root,
    cacheDir: path.join(base, 'cache'),
    write,
    config: () => JSON.parse(fs.readFileSync(path.join(root, 'ark.config.json'), 'utf8')),
  };
}

/** Let the clock pass the same-tick window, so the inputs may be stored. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 45));

function scan(p: Project, args: Record<string, unknown> = {}) {
  const config = p.config();
  const options = {
    root: p.root,
    config,
    manifest: undefined,
    rules: config.rules,
    files: [],
    args: { config: 'ark.config.json', cacheDir: p.cacheDir, ...args },
  };
  const scanCache = openArchitectureScanCache(options as never);
  const stored = scanCache?.load() ?? null;
  const result = stored ?? runArchitectureScan({ ...options, ts, scanCache } as never);
  return { hit: stored !== null, json: JSON.stringify(result), result };
}

/** Cached answer equals an uncached one now, and again once a complete one is stored. */
async function expectParity(p: Project) {
  await settle();
  const fresh = scan(p, { noCache: true });
  const first = scan(p);
  expect(first.hit).toBe(false);
  expect(first.json).toBe(fresh.json);
  const again = scan(p);
  expect(again.hit).toBe(fresh.result.completeness === 'complete');
  expect(again.json).toBe(fresh.json);
  return fresh;
}

const src = (rel: string) => `packages/app/src/${rel}`;

const EDITS: Array<[string, (p: Project) => void]> = [
  ['an edited source that adds a violation', (p) =>
    p.write(src('domain/price.ts'), "import { db } from '../infra/db';\nexport const price = db;\n")],
  ['an edited source that adds a structural hint', (p) => p.write(src('application/place.ts'), HEAVY)],
  ['an edited source that declares a coverage symbol', (p) =>
    p.write(src('domain/price.ts'), 'export function applyBoundedDiscount() { return 1; }\n')],
  ['an added file that resolves a missing import', (p) =>
    p.write(src('domain/missing.ts'), 'export const missing = 1;\n')],
  ['a deleted source', (p) => fs.rmSync(path.join(p.root, src('domain/price.ts')))],
  ['a renamed source', (p) =>
    fs.renameSync(path.join(p.root, src('domain/price.ts')), path.join(p.root, src('domain/cost.ts')))],
  ['an edited test that loses the invariant title', (p) =>
    p.write('tests/order.test.ts', "it('nothing', () => {});\n")],
  ['a same-size test edit with its mtime restored', (p) => {
    const file = path.join(p.root, 'tests/order.test.ts');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('ORDER-TOTAL', 'ORDER-TOTAX'));
    fs.utimesSync(file, 1_700_000_000, 1_700_000_000);
  }],
  ['an added test file', (p) => p.write('tests/deep/more.test.ts', "it('ORDER-DISCOUNT', () => {});\n")],
  ['a deleted test file', (p) => fs.rmSync(path.join(p.root, 'tests/order.test.ts'))],
  ['a changed layer contract', (p) =>
    p.write('ark.config.json', {
      ...CONFIG,
      rules: [...CONFIG.rules, { from: 'ApplicationOrchestration', to: 'DomainModel', allowed: false }],
    })],
  ['a changed ArkRules catalog', (p) =>
    p.write('arkrules/ApplicationOrchestration.json', {
      schemaVersion: '1.0',
      layer: 'ApplicationOrchestration',
      structure: [],
      invariants: [{ id: 'PLACE-ONCE', description: 'Placed once.', mode: 'enforced', coverage: { test: true } }],
    })],
  ['an unreferenced ArkRules file', (p) => p.write('arkrules/Orphan.json', {})],
  ['an unreferenced slice rule file in a parent of the include root', (p) =>
    p.write('packages/app/arkrules.DomainModel.json', {})],
  ['a changed tsconfig', (p) =>
    p.write('tsconfig.json', { compilerOptions: { moduleResolution: 'bundler', module: 'ESNext', strict: true } })],
  ['a nested tsconfig', (p) => p.write(src('domain/tsconfig.json'), { compilerOptions: { strict: true } })],
  ['a changed package name', (p) => p.write('package.json', { name: 'renamed-fixture' })],
  ['a new workspace manifest', (p) => p.write('pnpm-workspace.yaml', "packages:\n  - 'services/*'\n")],
  ['a removed coverage root', (p) => {
    fs.renameSync(path.join(p.root, 'tests'), path.join(p.root, 'test'));
  }],
];

describe('whole-scan reuse', () => {
  it.each(EDITS)('matches an uncached scan after %s', async (_name, edit) => {
    const p = project();
    const before = await expectParity(p);
    edit(p);
    const after = await expectParity(p);
    expect(after.json).not.toBe(before.json);
  });

  it('re-reads a file that starts to name an invariant at the same size and mtime', async () => {
    const p = project();
    const file = path.join(p.root, 'tests/order.test.ts');
    const named = fs.readFileSync(file, 'utf8');
    const put = (text: string) => {
      fs.writeFileSync(file, text);
      fs.utimesSync(file, 1_700_000_000, 1_700_000_000);
    };
    put(named.replace('ORDER-TOTAL', 'ORDER-TOTAX'));
    const before = await expectParity(p);
    put(named);
    expect((await expectParity(p)).json).not.toBe(before.json);
  });

  it('reuses a scan whose tsconfig extends a package file, and drops it when that file changes', async () => {
    const p = project();
    const base = 'node_modules/@cfg/base/tsconfig.json';
    p.write('node_modules/@cfg/base/package.json', { name: '@cfg/base', version: '1.0.0' });
    p.write(base, { compilerOptions: { module: 'ESNext', moduleResolution: 'bundler' } });
    p.write('tsconfig.json', { extends: '@cfg/base/tsconfig.json' });
    expect((await expectParity(p)).result.completeness).toBe('complete');
    p.write(base, { compilerOptions: { module: 'ESNext', moduleResolution: 'bundler', strict: true } });
    await expectParity(p);
    // The resolver asked for `<package>/tsconfig.json/package.json`: now it can exist.
    fs.rmSync(path.join(p.root, base));
    p.write(`${base}/package.json`, { name: 'inner' });
    await settle();
    expect(scan(p).hit).toBe(false);
  });

  it('reuses a scan that lists its own cache directory, and sees every foreign entry in it', async () => {
    const p = project();
    p.cacheDir = path.join(p.root, 'packages/app/src/domain/cache');
    p.write(src('domain/cache/keep.ts'), 'export const keep = 1;\n');
    await expectParity(p);
    p.write(src('domain/cache/bad.ts'), "import { db } from '../../infra/db';\nexport const bad = db;\n");
    const bad = await expectParity(p);
    expect(bad.json).toContain('domain/cache/bad.ts');
    // A name ArkGate uses hides nothing when it is not one of its regular files.
    p.write(src('domain/cache/scan-v1.json.gz.d/worse.ts'), "import { db } from '../../../infra/db';\nexport const x = db;\n");
    p.write(src('domain/cache/design-base-v2/worst.ts'), "import { db } from '../../../infra/db';\nexport const y = db;\n");
    const worse = await expectParity(p);
    expect(worse.json).toContain('worse.ts');
    expect(worse.json).toContain('worst.ts');
  });

  it('misses when the adoption stance appears', async () => {
    const p = project();
    expect((await expectParity(p)).result.completeness).toBe('complete');
    p.write('.ark/adoption-stance.json', { stance: 'advisory-only' });
    await expectParity(p);
  });

  it('matches an uncached scan when a symlinked source is retargeted', async () => {
    const p = project();
    p.write('vendor/one.ts', 'export const linked = 1;\n');
    p.write('vendor/two.ts', "import { x } from './nowhere';\nexport const linked = x;\n");
    const link = path.join(p.root, src('domain/linked.ts'));
    fs.symlinkSync(path.join(p.root, 'vendor/one.ts'), link);
    const before = await expectParity(p);
    fs.rmSync(link);
    fs.symlinkSync(path.join(p.root, 'vendor/two.ts'), link);
    const after = await expectParity(p);
    expect(after.json).not.toBe(before.json);
  });

  it('matches an uncached scan when the missing target of a link appears', async () => {
    const p = project();
    fs.symlinkSync(path.join(p.root, 'vendor/late.ts'), path.join(p.root, src('domain/late.ts')));
    const before = await expectParity(p);
    p.write('vendor/late.ts', "import { x } from './nowhere';\nexport const late = x;\n");
    const after = await expectParity(p);
    expect(after.json).not.toBe(before.json);
  });

  it('matches an uncached scan when a source directory becomes a symlink', async () => {
    const p = project();
    await expectParity(p);
    fs.renameSync(path.join(p.root, src('domain')), path.join(p.root, 'moved-domain'));
    fs.symlinkSync(path.join(p.root, 'moved-domain'), path.join(p.root, src('domain')));
    await expectParity(p);
  });

  it('records every path the scan asks the file system about', async () => {
    const p = project();
    fs.symlinkSync(path.join(p.root, src('domain/price.ts')), path.join(p.root, src('domain/alias.ts')));
    fs.symlinkSync(path.join(p.root, 'nowhere'), path.join(p.root, 'tests/broken.test.ts'));
    await settle();
    const probed = new Map<string, Set<string>>();
    const names = [
      'existsSync', 'statSync', 'lstatSync', 'realpathSync', 'readFileSync', 'readdirSync', 'openSync',
    ] as const;
    const originals = names.map((name) => [name, fs[name]] as const);
    const mutable = fs as unknown as Record<string, unknown>;
    for (const [name, original] of originals) {
      const wrapped = (target: unknown, ...rest: unknown[]) => {
        if (typeof target === 'string') {
          const absolute = path.resolve(target);
          // The resolver probe reads a listing only to answer single paths, and records each of
          // them on its own. A new file nobody asked about must not cost a full scan.
          const isProbeListing =
            name === 'readdirSync' && new Error().stack?.includes('resolver-disk-probe');
          const call = isProbeListing ? 'probe listing' : name;
          probed.set(absolute, (probed.get(absolute) ?? new Set()).add(call));
        }
        return (original as (...args: unknown[]) => unknown)(target, ...rest);
      };
      mutable[name] = Object.assign(wrapped, original);
    }
    try {
      expect(scan(p).hit).toBe(false);
    } finally {
      for (const [name, original] of originals) mutable[name] = original;
    }
    const stored = JSON.parse(
      gunzipSync(fs.readFileSync(path.join(p.cacheDir, 'scan-v1.json.gz'))).toString('utf8')
    );
    const recorded = new Map<string, number>(
      stored.inputs.map(([absolute, listed]: [string, number]) => [absolute, listed])
    );
    const base = path.dirname(p.root);
    const project_ = [...probed].filter(
      ([absolute]) => absolute.startsWith(base) && !absolute.startsWith(p.cacheDir)
    );
    expect(project_.length).toBeGreaterThan(30);
    expect(project_.filter(([absolute]) => !recorded.has(absolute))).toEqual([]);
    expect(
      project_
        .filter(([, calls]) => calls.has('readdirSync'))
        .filter(([absolute]) => fs.existsSync(absolute) && recorded.get(absolute) !== 1)
    ).toEqual([]);
  });

  it('keeps recording the resolver inputs when the facts come from the facts cache', async () => {
    const p = project();
    await expectParity(p);
    fs.rmSync(path.join(p.cacheDir, 'scan-v1.json.gz'));
    expect(scan(p).hit).toBe(false);
    p.write(src('domain/missing.ts'), 'export const missing = 1;\n');
    await expectParity(p);
  });

  it('does not store a result when an input moved after the scan started', async () => {
    const p = project();
    await settle();
    const config = p.config();
    const options = {
      root: p.root,
      config,
      rules: config.rules,
      files: [],
      args: { config: 'ark.config.json', cacheDir: p.cacheDir },
    };
    const scanCache = openArchitectureScanCache(options as never);
    p.write(src('domain/price.ts'), 'export const price = 2;\n');
    runArchitectureScan({ ...options, ts, scanCache } as never);
    expect(fs.existsSync(path.join(p.cacheDir, 'scan-v1.json.gz'))).toBe(false);
  });

  it('does not store an incomplete result', async () => {
    const p = project();
    p.write(src('domain/broken.ts'), 'export const = ;\n');
    await settle();
    expect(scan(p).result.completeness).toBe('partial');
    expect(fs.existsSync(path.join(p.cacheDir, 'scan-v1.json.gz'))).toBe(false);
  });

  it('treats corrupt or foreign cache files as a miss', async () => {
    const p = project();
    const fresh = await expectParity(p);
    for (const name of ['scan-v1.json.gz', 'evidence-v1.json.gz']) {
      const file = path.join(p.cacheDir, name);
      const good = fs.readFileSync(file);
      for (const bad of [Buffer.from('not gzip'), gzipSync('{"key":1}'), gzipSync('null'), good.subarray(0, 40)]) {
        fs.writeFileSync(file, bad);
        fs.rmSync(path.join(p.cacheDir, 'scan-v1.json.gz'), { force: name !== 'scan-v1.json.gz' });
        if (name === 'scan-v1.json.gz') fs.writeFileSync(file, bad);
        const run = scan(p);
        expect(run.hit).toBe(false);
        expect(run.json).toBe(fresh.json);
      }
    }
  });

  it('is off for --no-cache, a changed scope and a graph projection', () => {
    const p = project();
    const config = p.config();
    const options = {
      root: p.root,
      config,
      rules: config.rules,
      files: [] as string[],
      args: { config: 'ark.config.json', cacheDir: p.cacheDir },
    };
    const open = (over: object) => openArchitectureScanCache({ ...options, ...over } as never);
    expect(open({})).not.toBeNull();
    expect(open({ args: { ...options.args, noCache: true } })).toBeNull();
    expect(open({ args: { ...options.args, changed: true } })).toBeNull();
    expect(open({ files: ['packages/app/src/domain/price.ts'] })).toBeNull();
    expect(open({ graphProjection: true })).toBeNull();
  });

  it('refuses a time stamp inside the file system tick', () => {
    const stat = (ms: number) => ({ mtimeMs: ms, ctimeMs: ms }) as fs.Stats;
    expect(settledBefore(stat(1000.5), 2000)).toBe(true);
    expect(settledBefore(stat(1990.5), 2000)).toBe(false);
    expect(settledBefore(stat(3000.5), 2000)).toBe(false);
    expect(settledBefore(stat(1000), 2500)).toBe(false);
  });
});

describe('ark-check over a reused scan', () => {
  it('prints the same bytes cold, warm, after an edit, and without a cache', async () => {
    const p = project();
    const run = (env: Record<string, string>, ...extra: string[]) => {
      const out = spawnSync(
        process.execPath,
        [CLI, '--root', p.root, '--config', 'ark.config.json', '--strict-config', ...extra],
        { encoding: 'utf8', env: { ...process.env, ARK_CACHE_DIR: p.cacheDir, ...env } }
      );
      return { status: out.status, stdout: out.stdout, stderr: out.stderr };
    };
    await settle();
    const off = { ARK_CACHE_DIR: '' };
    const reference = run(off, '--json');
    expect(run({}, '--json')).toEqual(reference);
    expect(fs.existsSync(path.join(p.cacheDir, 'scan-v1.json.gz'))).toBe(true);
    expect(run({}, '--json')).toEqual(reference);
    expect(run({})).toEqual(run(off));
    EDITS[0]![1](p);
    await settle();
    const edited = run(off, '--json');
    expect(edited.stdout).not.toBe(reference.stdout);
    expect(run({}, '--json')).toEqual(edited);
    expect(run({}, '--json')).toEqual(edited);
  }, 60_000);
});
