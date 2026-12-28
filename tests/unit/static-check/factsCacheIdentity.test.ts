import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createResolverIngestCache,
  resolveCandidateFacts,
} from '../../../bin/lib/resolved-candidate-facts.mjs';
import { openSourceEvidence, SOURCE_EVIDENCE_FILENAME } from '../../../bin/lib/source-evidence.mjs';
import { deterministicHash } from '../../../src/domain/stableHash';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const CONFIG = {
  schemaVersion: '1.3',
  include: ['src'],
  layers: [
    { name: 'Domain', patterns: ['src/domain/**'] },
    { name: 'Infra', patterns: ['src/infra/**'] },
  ],
  rules: [{ from: 'Domain', to: 'Infra', allowed: false }],
};

const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function temporary(prefix: string) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  roots.push(root);
  return root;
}

function project(files: Record<string, string>) {
  const base = temporary('ark-facts-identity-');
  const root = path.join(base, 'repo');
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return { root, cacheDir: path.join(base, 'cache') };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 45));
const targets = (facts: { dependencies: ReadonlyArray<{ target?: string }> }) =>
  facts.dependencies.map((dependency) => dependency.target);

describe('a stored fact belongs to one source text', () => {
  // Equal length and equal 32-bit hash; only the second one imports Infra.
  const CLEAN =
    'export const total = 1; // The total of an order never goes below zero, see the order rules.\n' +
    '//0000000000000000000000000000000000000000\n';
  const COLLIDING =
    'import { db } from "../infra/db"; export const total = db; // a comment\n' +
    '//o33eaaaaaaaaaaaaaaaaaaaaaaaaaam0caaaaaaaaaaaaaaaaaaaaaaaaaaaa\n';

  it('the fixture collides on every value that the old key had', () => {
    expect(COLLIDING.length).toBe(CLEAN.length);
    expect(deterministicHash(COLLIDING)).toBe(deterministicHash(CLEAN));
  });

  it('a rewrite with an equal content hash is parsed again (disk cache)', () => {
    const { root, cacheDir } = project({
      'src/domain/total.ts': CLEAN,
      'src/infra/db.ts': 'export const db = 1;\n',
    });
    const run = () => resolveCandidateFacts({ root, config: CONFIG, ts, cacheDir } as never);
    expect(targets(run())).toEqual([]);
    fs.writeFileSync(path.join(root, 'src/domain/total.ts'), COLLIDING);
    expect(targets(run())).toEqual(['src/infra/db.ts']);
  });

  it('a rewrite with an equal content hash is parsed again (resident process)', () => {
    const { root } = project({
      'src/domain/total.ts': CLEAN,
      'src/infra/db.ts': 'export const db = 1;\n',
    });
    const ingestCache = createResolverIngestCache(CONFIG as never);
    const run = () => resolveCandidateFacts({ root, config: CONFIG, ts, ingestCache } as never);
    expect(targets(run())).toEqual([]);
    fs.writeFileSync(path.join(root, 'src/domain/total.ts'), COLLIDING);
    expect(targets(run())).toEqual(['src/infra/db.ts']);
  });
});

describe('a stored fact belongs to one file on disk', () => {
  const HIDDEN = "import { db } from '../infra/db';\nexport const total = db;\n";

  /** Rewrites the stored JSON so that it claims another file with the same size and times. */
  function forge(file: string, edit: (stored: { entries: Record<string, any> }) => void) {
    const stored = JSON.parse(gunzipSync(fs.readFileSync(file)).toString('utf8'));
    edit(stored);
    fs.writeFileSync(file, gzipSync(JSON.stringify(stored)));
  }

  it('a file with equal size and times but another inode is read again', async () => {
    const { root, cacheDir } = project({
      'src/domain/total.ts': HIDDEN,
      'src/infra/db.ts': 'export const db = 1;\n',
    });
    await settle();
    const run = () => resolveCandidateFacts({ root, config: CONFIG, ts, cacheDir } as never);
    expect(targets(run())).toEqual(['src/infra/db.ts']);
    const [name] = fs.readdirSync(cacheDir);
    forge(path.join(cacheDir, name!), ({ entries }) => {
      const entry = entries['src/domain/total.ts'];
      entry.parsed.dependencies = [];
      entry.textHash = 'text of the other file';
      entry.ino += 1;
    });
    expect(targets(run())).toEqual(['src/infra/db.ts']);
  });

  it('the same holds for the evidence of a file', async () => {
    const { root, cacheDir } = project({ 'src/domain/total.ts': '// ORDER-TOTAL\n' });
    await settle();
    const file = path.join(root, 'src/domain/total.ts');
    const cachePath = path.join(cacheDir, SOURCE_EVIDENCE_FILENAME);
    const read = () => {
      const evidence = openSourceEvidence({
        root,
        arkRules: {},
        invariantIds: ['ORDER-TOTAL'],
        withHints: false,
        cachePath,
      });
      const text = evidence.read('src/domain/total.ts', file, fs.statSync(file), true);
      evidence.save();
      return text;
    };
    expect(read()).toContain('ORDER-TOTAL');
    forge(cachePath, ({ entries }) => {
      entries['src/domain/total.ts'][3] = 0;
    });
    expect(read()).toBe('');
    forge(cachePath, ({ entries }) => {
      entries['src/domain/total.ts'][4] += 1;
    });
    expect(read()).toContain('ORDER-TOTAL');
  });
});

describe('a warm run reads only what changed', () => {
  it('opens no unchanged source, in the disk cache or in an overlay of the same tree', async () => {
    const { root, cacheDir } = project({
      'src/domain/a.ts': 'export const a = 1;\n',
      'src/domain/b.ts': "import { a } from './a';\nexport const b = a;\n",
    });
    await settle();
    const reads: string[] = [];
    const observeInput = (file: string, kind: string) => {
      if (kind === 'source') reads.push(path.relative(root, file));
    };
    const run = (options: object = {}) =>
      resolveCandidateFacts({ root, config: CONFIG, ts, cacheDir, observeInput, ...options } as never);
    run();
    expect(reads.splice(0).sort()).toEqual(['src/domain/a.ts', 'src/domain/b.ts']);
    const ingestCache = createResolverIngestCache(CONFIG as never);
    run({ ingestCache });
    run({ ingestCache, changes: [{ path: 'src/domain/a.ts', content: 'export const a = 2;\n' }] });
    expect(reads).toEqual([]);
    fs.writeFileSync(path.join(root, 'src/domain/a.ts'), 'export const a = 3;\n');
    run();
    expect(reads).toEqual(['src/domain/a.ts']);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'keeps the progress of a cold run that does not finish',
    () => {
      const { root, cacheDir } = project({
        'src/domain/a.ts': 'export const a = 1;\n',
        'src/domain/b.ts': 'export const b = 1;\n',
      });
      const last = path.join(root, 'src/domain/b.ts');
      fs.chmodSync(last, 0o000);
      let now = Date.now();
      vi.spyOn(Date, 'now').mockImplementation(() => (now += 60_000));
      const facts = resolveCandidateFacts({ root, config: CONFIG, ts, cacheDir } as never);
      expect(facts.completeness).toBe('unavailable');
      expect(fs.readdirSync(cacheDir)).toEqual([expect.stringMatching(/^facts-v1-/)]);
      fs.chmodSync(last, 0o600);
      expect(resolveCandidateFacts({ root, config: CONFIG, ts, cacheDir } as never).files).toHaveLength(2);
    }
  );
});

describe('a slow warm run', () => {
  it('does not rewrite a large cache for one edit', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 201 }, (_, index) => [`src/domain/m${index}.ts`, `export const m = ${index};\n`])
    );
    const { root, cacheDir } = project(files);
    await settle();
    const run = () => resolveCandidateFacts({ root, config: CONFIG, ts, cacheDir } as never);
    run();
    const [name] = fs.readdirSync(cacheDir);
    const written = () => fs.statSync(path.join(cacheDir, name!)).ino;
    const before = written();
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => (now += 60_000));
    fs.writeFileSync(path.join(root, 'src/domain/m0.ts'), 'export const m = 1000;\n');
    run();
    expect(written()).toBe(before);
    fs.writeFileSync(path.join(root, 'src/domain/m1.ts'), 'export const m = 1001;\n');
    run();
    expect(written()).not.toBe(before);
  });
});

describe('a stored fact belongs to one build of the tool', () => {
  function build() {
    const tool = temporary('ark-tool-build-');
    fs.cpSync(path.join(REPO, 'bin'), path.join(tool, 'bin'), { recursive: true });
    fs.copyFileSync(path.join(REPO, 'package.json'), path.join(tool, 'package.json'));
    return tool;
  }

  function runWith(tool: string, root: string, cacheDir: string) {
    const module = (name: string) => JSON.stringify(pathToFileURL(path.join(tool, 'bin/lib', name)));
    const program = `
      import ts from ${JSON.stringify(pathToFileURL(path.join(REPO, 'node_modules/typescript/lib/typescript.js')))};
      import { scanToolIdentity } from ${module('scan-cache.mjs')};
      import { resolveCandidateFacts } from ${module('resolved-candidate-facts.mjs')};
      resolveCandidateFacts({ root: ${JSON.stringify(root)}, config: ${JSON.stringify(CONFIG)}, ts, cacheDir: ${JSON.stringify(cacheDir)} });
      process.stdout.write(scanToolIdentity());
    `;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', program], { encoding: 'utf8' });
    expect(child.stderr).toBe('');
    return child.stdout;
  }

  it('two builds of one version never share facts; a new checkout of one build does', () => {
    const { root, cacheDir } = project({ 'src/domain/a.ts': 'export const a = 1;\n' });
    const tool = build();
    const first = runWith(tool, root, cacheDir);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    // Another checkout of the same bytes: other directory, other file times.
    const checkout = build();
    const engine = path.join(checkout, 'bin/lib/analysis-engine.mjs');
    fs.utimesSync(engine, new Date(0), new Date(0));
    expect(runWith(checkout, root, cacheDir)).toBe(first);
    expect(fs.readdirSync(cacheDir)).toHaveLength(1);
    // Same version, other text.
    fs.appendFileSync(engine, '\n// patched\n');
    expect(runWith(checkout, root, cacheDir)).not.toBe(first);
    expect(fs.readdirSync(cacheDir)).toHaveLength(2);
  });
});
