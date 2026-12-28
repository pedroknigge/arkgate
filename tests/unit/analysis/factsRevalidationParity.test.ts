import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { resolveCandidateFacts } from '../../../bin/lib/resolved-candidate-facts.mjs';

const CONFIG = {
  schemaVersion: '1.3',
  include: ['src'],
  exclude: [],
  layers: [
    { name: 'DomainModel', patterns: ['src/domain/**'], forbiddenGlobals: ['Date.now', 'fetch'] },
    { name: 'ApplicationOrchestration', patterns: ['src/app/**', 'src/pkg/**'] },
  ],
  rules: [{ from: 'DomainModel', to: 'ApplicationOrchestration', allowed: false }],
};

let root: string;
let cacheDir: string;

function write(relative: string, content: string): void {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function writeJson(relative: string, value: unknown): void {
  write(relative, JSON.stringify(value));
}

function facts(extra: Record<string, unknown>) {
  return resolveCandidateFacts({ root, config: CONFIG, ts, ...extra });
}

/** What TypeScript answers for one import with no cache, no listing, and no sharing. */
function plainResolution(from: string, specifier: string): string | undefined {
  const containing = path.join(root, from);
  const configPath = ts.findConfigFile(path.dirname(containing), ts.sys.fileExists)!;
  const { options } = ts.parseJsonConfigFileContent(
    ts.readConfigFile(configPath, ts.sys.readFile).config,
    ts.sys,
    path.dirname(configPath)
  );
  return ts.resolveModuleName(specifier, containing, options, ts.sys).resolvedModule
    ?.resolvedFileName;
}

/** Warm facts, uncached facts, and plain TypeScript resolution must all agree. */
function expectParity() {
  const warm = facts({ cacheDir });
  const fresh = facts({ noCache: true });
  expect(warm).toEqual(fresh);
  for (const dependency of fresh.dependencies) {
    const resolved = plainResolution(dependency.from, dependency.specifier!);
    const inProject =
      resolved !== undefined &&
      resolved.startsWith(`${root}/`) &&
      !resolved.includes('/node_modules/') &&
      !resolved.endsWith('.d.ts');
    expect(
      { resolution: dependency.resolution, target: dependency.target },
      `${dependency.from} -> ${dependency.specifier}`
    ).toEqual(
      inProject
        ? { resolution: 'resolved-project', target: path.relative(root, resolved) }
        : { resolution: resolved ? 'resolved-external' : 'unresolved', target: undefined }
    );
  }
  return fresh;
}

function targetOf(result: ReturnType<typeof facts>, from: string, specifier: string) {
  const found = result.dependencies.find(
    (dependency) => dependency.from === from && dependency.specifier === specifier
  );
  return found?.target ?? found?.resolution;
}

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-facts-parity-')));
  cacheDir = path.join(root, '.ark', 'cache');
  const compilerOptions = {
    target: 'ES2022',
    module: 'ESNext',
    moduleResolution: 'Bundler',
    paths: { '@/*': ['./src/*'] },
  };
  writeJson('package.json', { name: 'root-app', type: 'module' });
  writeJson('tsconfig.json', { compilerOptions });
  writeJson('node_modules/lib/package.json', { name: 'lib', exports: { '.': './index.js' } });
  write('node_modules/lib/index.js', 'export const lib = 1;\n');
  write('node_modules/lib/index.d.ts', 'export declare const lib: number;\n');
  write('node_modules/lib/extra.d.ts', 'export declare const extra: number;\n');
  write('node_modules/lib/extra.js', 'export const extra = 1;\n');

  // A nested package that exports itself, and one nested deeper that must not see that name.
  writeJson('src/pkg/package.json', { name: 'inner', exports: { '.': './index.ts' } });
  write('src/pkg/index.ts', "export const inner = 1;\nexport { lib } from 'lib';\n");
  write('src/pkg/use/self.ts', "import { inner } from 'inner';\nexport const self = inner;\n");
  writeJson('src/pkg/nested/package.json', { name: 'nested' });
  write('src/pkg/nested/use.ts', "import { inner } from 'inner';\nexport const other = inner;\n");

  write('src/domain/rule.ts', 'export const rule = 1;\nexport type Rule = { at: Date };\n');
  write('src/domain/clock.ts', 'export const now = () => Date.now();\n');
  write(
    'src/app/useCase.ts',
    [
      "import { rule } from '../domain/rule';",
      "import { rule as aliased } from '@/domain/rule';",
      "import { lib } from 'lib';",
      "import { extra } from 'lib/extra';",
      "import { gone } from './missing';",
      "import { other } from './later/added';",
      'export const out = rule + aliased + lib + extra + gone + other;',
    ].join('\n')
  );
  const nearUser = "import { near } from 'near';\nexport const n = near;\n";
  write('src/app/deep/er/user.ts', nearUser);
  write('src/app/shallow.ts', nearUser);
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('facts parity: cold, warm, and partial invalidation', () => {
  it('keeps nested self-name imports scoped to their own package', () => {
    const result = expectParity();
    expect(targetOf(result, 'src/pkg/use/self.ts', 'inner')).toBe('src/pkg/index.ts');
    expect(targetOf(result, 'src/pkg/nested/use.ts', 'inner')).toBe('unresolved');
  });

  it('follows edit, add, rename, and delete', () => {
    expectParity();

    write('src/domain/rule.ts', "import { lib } from 'lib';\nexport const rule = lib + fetch.length;\n");
    expect(expectParity().ambientUses).toContainEqual(
      expect.objectContaining({ file: 'src/domain/rule.ts', symbol: 'fetch' })
    );

    write('src/app/later/added.ts', 'export const other = 1;\n');
    expect(targetOf(expectParity(), 'src/app/useCase.ts', './later/added')).toBe(
      'src/app/later/added.ts'
    );

    fs.renameSync(path.join(root, 'src/app/later'), path.join(root, 'src/app/moved'));
    expect(targetOf(expectParity(), 'src/app/useCase.ts', './later/added')).toBe('unresolved');

    fs.rmSync(path.join(root, 'src/domain/rule.ts'));
    expect(targetOf(expectParity(), 'src/app/useCase.ts', '@/domain/rule')).toBe('unresolved');
  });

  it('follows tsconfig and package.json changes that touch no source file', () => {
    expect(targetOf(expectParity(), 'src/app/useCase.ts', 'lib/extra')).toBe('unresolved');

    writeJson('node_modules/lib/package.json', {
      name: 'lib',
      exports: { '.': './index.js', './extra': './extra.js' },
    });
    expect(targetOf(expectParity(), 'src/app/useCase.ts', 'lib/extra')).toBe('resolved-external');

    writeJson('tsconfig.json', {
      compilerOptions: {
        module: 'ESNext',
        moduleResolution: 'Bundler',
        paths: { '@/domain/*': ['./src/app/*'] },
      },
    });
    expect(targetOf(expectParity(), 'src/app/useCase.ts', '@/domain/rule')).toBe('unresolved');

    // A nested node_modules only serves the directories below it.
    writeJson('src/app/deep/node_modules/near/package.json', { name: 'near', main: './near.js' });
    write('src/app/deep/node_modules/near/near.js', 'export const near = 1;\n');
    const nested = expectParity();
    expect(targetOf(nested, 'src/app/deep/er/user.ts', 'near')).toBe('resolved-external');
    expect(targetOf(nested, 'src/app/shallow.ts', 'near')).toBe('unresolved');
  });

  it('follows a retargeted symlink', () => {
    write('src/domain/v1/api.ts', 'export const api = 1;\n');
    write('src/domain/v2/api.ts', 'export const api = 2;\n');
    write('src/app/linked.ts', "import { api } from '../domain/current/api';\nexport const a = api;\n");
    const link = path.join(root, 'src/domain/current');
    fs.symlinkSync('v1', link);
    const linkedTarget = () => {
      const fresh = facts({ noCache: true });
      expect(facts({ cacheDir })).toEqual(fresh);
      return targetOf(fresh, 'src/app/linked.ts', '../domain/current/api');
    };
    const first = linkedTarget();
    fs.unlinkSync(link);
    fs.symlinkSync('v2', link);
    const second = linkedTarget();
    // A governed real path is the canonical path of a linked file.
    expect([first, second]).toEqual(['src/domain/v1/api.ts', 'src/domain/v2/api.ts']);
    fs.unlinkSync(link);
    expect(linkedTarget()).toBe('unresolved');
  });

  it('re-reads a same-size edit whose mtime was restored', () => {
    const file = path.join(root, 'src/domain/clock.ts');
    const { atime, mtime } = fs.statSync(file);
    const before = expectParity();
    fs.writeFileSync(file, 'export const now = () => Date.xyz();\n');
    fs.utimesSync(file, atime, mtime);
    expect(expectParity().factsHash).not.toBe(before.factsHash);
  });
});

/** The real compiler, counting the calls that cost the most. */
function countingTs() {
  let parses = 0;
  const resolved: string[] = [];
  return {
    ts: new Proxy(ts, {
      get(target, property, receiver) {
        if (property === 'createSourceFile') {
          return (...args: Parameters<typeof ts.createSourceFile>) => {
            parses += 1;
            return ts.createSourceFile(...args);
          };
        }
        if (property === 'resolveModuleName') {
          return (...args: Parameters<typeof ts.resolveModuleName>) => {
            resolved.push(args[0]);
            return ts.resolveModuleName(...args);
          };
        }
        return Reflect.get(target, property, receiver);
      },
    }),
    parses: () => parses,
    resolved,
  };
}

describe('per-file work', () => {
  it('finds every spelling of a forbidden global and no type-only mention', () => {
    const spellings = [
      'Date.now();',
      'globalThis.Date.now();',
      "globalThis['Date']['now']();",
      "globalThis['Date.now']();",
      'const { now } = Date; now();',
      'const { now: tick } = Date; tick();',
      'const Clock = Date; Clock.now();',
      'const g = globalThis; g.Date.now();',
      'D\\u0061te.now();',
    ];
    spellings.forEach((text, index) => write(`src/domain/spelled/s${index}.ts`, `${text}\n`));
    write('src/domain/spelled/types.ts', 'export type At = { now: Date };\n');
    write('src/domain/spelled/local.ts', 'export const at = (Date: { now(): 1 }) => Date.now();\n');

    const flagged = facts({ noCache: true })
      .ambientUses.filter(({ file, symbol }) => file.includes('/spelled/') && symbol === 'Date.now')
      .map(({ file }) => file);
    expect([...new Set(flagged)].sort()).toEqual(
      spellings.map((_, index) => `src/domain/spelled/s${index}.ts`)
    );
  });

  it('resolves a package once per package scope, not once per importing directory', () => {
    for (const directory of ['one', 'two', 'three/deep']) {
      write(`src/app/${directory}/a.ts`, "import { lib } from 'lib';\nexport const l = lib;\n");
    }
    const counted = countingTs();
    facts({ noCache: true, ts: counted.ts });
    // One for the root package, one for the nested package that also imports it.
    expect(counted.resolved.filter((specifier) => specifier === 'lib')).toHaveLength(2);
  });
});

describe('facts cache files', () => {
  const contract = (index: number) => ({ ...CONFIG, dynamicImportAllowlist: [`src/${index}/**`] });

  it('keeps one contract warm while another one uses the same directory', () => {
    facts({ cacheDir });
    facts({ cacheDir, config: contract(1) });
    const counted = countingTs();
    facts({ cacheDir, ts: counted.ts });
    facts({ cacheDir, config: contract(1), ts: counted.ts });
    expect(counted.parses()).toBe(0);
  });

  it('drops the least recently used contract past the limit', () => {
    for (let index = 0; index < 10; index += 1) {
      facts({ cacheDir, config: contract(index) });
    }
    expect(fs.readdirSync(cacheDir)).toHaveLength(8);
    const counted = countingTs();
    facts({ cacheDir, config: contract(9), ts: counted.ts });
    expect(counted.parses()).toBe(0);
    facts({ cacheDir, config: contract(0), ts: counted.ts });
    expect(counted.parses()).toBeGreaterThan(0);
  });
});
