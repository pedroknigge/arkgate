import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';
import { openSpecifierResolver, resolveCandidateFacts } from '../../../bin/lib/resolved-candidate-facts.mjs';

/** A workspace package that `npm ci` linked and nobody built. */
const roots: string[] = [];
const APP = 'packages/app/src/a.ts';

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function workspace(manifest: object, files: Record<string, string> = {}): string {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-unbuilt-')));
  roots.push(root);
  const all: Record<string, string> = {
    'tsconfig.json': JSON.stringify({ compilerOptions: { module: 'esnext', moduleResolution: 'bundler' } }),
    'packages/lib/package.json': JSON.stringify({ name: '@x/lib', ...manifest }),
    'packages/lib/src/index.ts': 'export class Order {}\n',
    [APP]: 'export {};\n',
    ...files,
  };
  for (const [name, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  fs.mkdirSync(path.join(root, 'node_modules/@x'), { recursive: true });
  fs.symlinkSync(path.join(root, 'packages/lib'), path.join(root, 'node_modules/@x/lib'), 'dir');
  return root;
}

const resolve = (root: string, specifier: string, layers: object[] = []) =>
  openSpecifierResolver({ root, ts, layers }).resolve(specifier, path.join(root, APP));

describe('a workspace package that is not built', () => {
  it.each<[name: string, manifest: object, specifier: string, source: string]>([
    ['types and import', { exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } } }, '@x/lib', 'src/index.ts'],
    ['one string', { exports: './dist/index.js' }, '@x/lib', 'src/index.ts'],
    ['mjs', { exports: { '.': { types: './dist/index.d.mts', import: './dist/index.mjs' } } }, '@x/lib', 'src/index.ts'],
    ['cjs', { exports: { '.': { types: './dist/index.d.cts', default: './dist/index.cjs' } } }, '@x/lib', 'src/index.ts'],
    ['one folder for each module format', { exports: './dist/esm/index.js' }, '@x/lib', 'src/index.ts'],
    ['a source beside the build', { exports: './build/main.js' }, '@x/lib', 'main.ts'],
    ['a source folder with the name of a module format', { exports: './dist/types/index.js' }, '@x/lib', 'src/types/index.ts'],
    ['a build in a deeper folder', { exports: './dist/lib/order.js' }, '@x/lib', 'src/lib/order.ts'],
    ['a subpath', { exports: { './*': './dist/*.js' } }, '@x/lib/order', 'src/order.tsx'],
    ['a subpath with a dot', { exports: { './*': './dist/*.js' } }, '@x/lib/order.service', 'src/order.service.ts'],
  ])('%s: names the source of the build, before and after it', (_name, manifest, specifier, source) => {
    const root = workspace(manifest, { [`packages/lib/${source}`]: 'export class Order {}\n' });
    const target = `packages/lib/${source}`;
    expect(resolve(root, specifier)).toMatchObject({ target, external: false });
    const text = JSON.stringify(manifest);
    for (const [output] of text.matchAll(/(?:dist|build)\/[^"]+/g)) {
      const built = path.join(root, 'packages/lib', output.replaceAll('*', specifier.slice('@x/lib/'.length)));
      fs.mkdirSync(path.dirname(built), { recursive: true });
      fs.writeFileSync(built, 'export {};\n');
    }
    expect(resolve(root, specifier)).toMatchObject({ target, external: false });
  });

  it('a build output that no source names is judged when it is there', () => {
    const root = workspace({ exports: './dist/bundle.js' });
    expect(resolve(root, '@x/lib')).toEqual({ external: false, unbuilt: true });
    fs.mkdirSync(path.join(root, 'packages/lib/dist'));
    fs.writeFileSync(path.join(root, 'packages/lib/dist/bundle.js'), 'export {};\n');
    expect(resolve(root, '@x/lib').target).toBe('packages/lib/dist/bundle.js');
  });

  it('a build that is old or half done names the source all the same', () => {
    const root = workspace(
      { exports: { './*': './dist/*.js' } },
      { 'packages/lib/dist/index.js': '', 'packages/lib/src/order.ts': 'export class Order {}\n' }
    );
    expect(resolve(root, '@x/lib/order').target).toBe('packages/lib/src/order.ts');
  });

  it.each(['lib', 'build', 'src/build'])('JavaScript by hand in `%s` is judged as itself when a layer owns it', (folder) => {
    const own = `packages/lib/${folder}/db.js`;
    const root = workspace(
      { exports: { './*': `./${folder}/*.js` } },
      { [own]: '', 'packages/lib/src/db.js': '', ...(folder === 'src/build' ? { 'packages/lib/src/db.ts': '' } : {}) }
    );
    expect(resolve(root, '@x/lib/db', [{ name: 'Tools', patterns: [`packages/lib/${folder}/**`] }]).target).toBe(own);
    expect(resolve(root, '@x/lib/db', [{ name: 'Lib', patterns: ['packages/lib/src/*'] }]).target).toBe(
      folder === 'src/build' ? own : 'packages/lib/src/db.js'
    );
  });

  it.each<[name: string, manifest: object]>([
    ['in the build', { exports: { '.': { types: './dist/types/index.d.ts', import: './dist/index.js' } } }],
    ['in the build, with a module format', { exports: { '.': { types: './dist/types/index.d.ts', import: './dist/esm/index.js' } } }],
    ['by the old fields', { types: './dist/types/index.d.ts', main: './dist/index.js' }],
    ['beside the build', { exports: { '.': { types: './dist-types/index.d.ts', import: './dist/index.js' } } }],
    ['with a bundle', { exports: { '.': { types: './dist/types/index.d.ts', import: './dist/bundle.js' } } }],
  ])('declarations in a folder of their own %s: the JavaScript names the source', (_name, manifest) => {
    const root = workspace(manifest, { 'packages/lib/src/types/index.ts': 'export type T = 1;\n' });
    const dist = [{ name: 'Dist', patterns: ['packages/lib/dist/**'] }];
    expect(resolve(root, '@x/lib').target).toBe('packages/lib/src/index.ts');
    for (const [output] of JSON.stringify(manifest).matchAll(/dist[^"]+/g)) {
      const built = path.join(root, 'packages/lib', output);
      fs.mkdirSync(path.dirname(built), { recursive: true });
      fs.writeFileSync(built, 'export {};\n');
    }
    expect(resolve(root, '@x/lib', dist).target).toBe('packages/lib/src/index.ts');
  });

  it('a file outside the folder of the package is judged as itself', () => {
    const paths = { '@x/lib': ['./packages/dist/db.js'] };
    const root = workspace(
      {},
      {
        'tsconfig.json': JSON.stringify({ compilerOptions: { module: 'esnext', moduleResolution: 'bundler', paths } }),
        'packages/dist/db.js': '',
        'packages/src/db.ts': '',
      }
    );
    expect(resolve(root, '@x/lib')).toMatchObject({ target: 'packages/dist/db.js', throughPackage: false });
  });

  it('a subpath with only types names the source folder `types`', () => {
    const exports = { '.': { types: './dist/types/index.d.ts' }, './types': { types: './dist/types/index.d.ts' } };
    const root = workspace({ exports }, { 'packages/lib/src/types/index.ts': '' });
    expect(resolve(root, '@x/lib').target).toBe('packages/lib/src/index.ts');
    expect(resolve(root, '@x/lib/types').target).toBe('packages/lib/src/types/index.ts');
  });

  it('a bundle with declarations and a name that no source has gives no edge', () => {
    const files = { 'packages/lib/dist/bundle.js': '', 'packages/lib/dist/bundle.d.ts': 'export {};\n' };
    const root = workspace({ exports: { types: './dist/bundle.d.ts', default: './dist/bundle.js' } }, files);
    expect(resolve(root, '@x/lib')).toMatchObject({ external: false, target: undefined });
  });

  it('a declaration that a layer owns stays when no layer has the source', () => {
    const files = { 'packages/lib/dist/index.mjs': '', 'packages/lib/dist/index.d.mts': 'export {};\n' };
    const root = workspace({ exports: { types: './dist/index.d.mts', default: './dist/index.mjs' } }, files);
    const dist = { name: 'Dist', patterns: ['packages/lib/dist/**'] };
    expect(resolve(root, '@x/lib', [dist]).target).toBe('packages/lib/dist/index.d.mts');
    const source = { name: 'Lib', patterns: ['packages/lib/src/**'] };
    expect(resolve(root, '@x/lib', [dist, source]).target).toBe('packages/lib/src/index.ts');
  });

  it('a package of the project that pnpm copied is not external', () => {
    const copy = 'node_modules/.pnpm/@x+svc@file+packages+svc/node_modules/@x/svc';
    const root = workspace({}, { [`${copy}/package.json`]: '{"name":"@x/svc","main":"index.js"}', [`${copy}/index.js`]: '' });
    fs.symlinkSync(path.join(root, copy), path.join(root, 'node_modules/@x/svc'), 'dir');
    expect(resolve(root, '@x/svc').external).toBe(false);
  });

  it('reads a large declaration once, however many folders import it', () => {
    const importers = Array.from({ length: 30 }, (_, i) => `packages/app/src/m${i}/a.ts`);
    const root = workspace(
      {},
      {
        'packages/app/src/client.js': 'export {};\n',
        'packages/app/src/client.d.ts': 'export interface Row { a: 1 }\nexport declare const db: Row;\n',
        ...Object.fromEntries(importers.map((file) => [file, "import { Row } from '../client';\nexport type R = Row;\n"])),
      }
    );
    let parsed = 0;
    const counting = {
      ...ts,
      createSourceFile: (...args: Parameters<typeof ts.createSourceFile>) => {
        if (args[0].endsWith('client.d.ts')) parsed += 1;
        return ts.createSourceFile(...args);
      },
    };
    const config = { include: ['packages'], layers: [{ name: 'All', patterns: ['packages/**'] }], rules: [] };
    const { dependencies } = resolveCandidateFacts({ root, config, ts: counting });
    expect(dependencies.filter((one: { namedBindingsTypeOnly?: boolean }) => one.namedBindingsTypeOnly)).toHaveLength(30);
    expect(parsed).toBeLessThanOrEqual(2);
  });

  it('a target that is a folder names its index file', () => {
    const root = workspace({ main: 'dist' }, { 'packages/lib/src/items/index.ts': 'export {};\n' });
    expect(resolve(root, '@x/lib').target).toBe('packages/lib/src/index.ts');
    expect(resolve(root, '@x/lib/dist/items').target).toBe('packages/lib/src/items/index.ts');
  });

  it('a package in a folder named `lib` or `build` is not a build output', () => {
    for (const folder of ['lib', 'build']) {
      const root = workspace(
        {},
        {
          [`${folder}/domain/package.json`]: '{"name":"@x/domain","exports":"./index.js"}',
          [`${folder}/domain/index.js`]: 'export {};\n',
          'src/domain/index.ts': 'export {};\n',
        }
      );
      fs.symlinkSync(path.join(root, folder, 'domain'), path.join(root, 'node_modules/@x/domain'), 'dir');
      expect(resolve(root, '@x/domain').target).toBe(`${folder}/domain/index.js`);
    }
  });

  it.each<[name: string, specifier: string, asset: string]>([
    ['a style', '@x/lib/theme.css', 'packages/lib/theme.css'],
    ['an image', '@x/lib/icon.svg', 'packages/lib/icon.svg'],
    ['a file with another extension that is there', '@x/lib/model.onnx', 'packages/lib/model.onnx'],
    ['a query', '@x/lib/code?raw', 'packages/lib/code?raw'],
  ])('%s is no module', (_name, specifier, asset) => {
    const root = workspace({ name: '@x/lib' }, { 'packages/lib/model.onnx': '' });
    expect(resolve(root, specifier)).toEqual({ external: false, asset });
  });

  it.each<[name: string, manifest: object, specifier: string, files?: Record<string, string>]>([
    ['the folder is there and no source has the name', { exports: './dist/bundle.js' }, '@x/lib', { 'packages/lib/dist/other.js': '' }],
    ['the exports do not have the subpath', { exports: { '.': './dist/index.js' } }, '@x/lib/internal'],
    ['no package has the name', { exports: './dist/index.js' }, '@x/missing'],
    ['only the scope is written', { exports: './dist/index.js' }, '@x'],
    ['a private name of the package', { exports: './dist/index.js' }, '#internal'],
  ])('no target: %s', (_name, manifest, specifier, files) => {
    expect(resolve(workspace(manifest, files), specifier)).toEqual({ external: false, asset: undefined });
  });

  it('gives the edge in the facts, and tells a class of the package from an external one', () => {
    const uses = [
      ["import { Order } from '@x/lib';", 'packages/app/src/lib.ts'],
      ["import { Order } from 'not-installed';", 'packages/app/src/not-installed.ts'],
      ["import { Order } from 'installed';", 'packages/app/src/installed.ts'],
      ["import { Order } from 'typed';", 'packages/app/src/typed.ts'],
      ["import { Order } from 'node:events';", 'packages/app/src/builtin.ts'],
      ["import { Order } from 'https://esm.sh/x';", 'packages/app/src/url.ts'],
    ] as const;
    const root = workspace(
      { exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } } },
      {
        'node_modules/installed/package.json': '{"name":"installed","main":"./lib/index.js"}',
        'node_modules/typed/package.json': '{"name":"typed","types":"./index.d.ts"}',
        'node_modules/typed/index.d.ts': 'export class Order {}\n',
        ...Object.fromEntries(uses.map(([line, file]) => [file, `${line}\nexport const o = () => new Order();\n`])),
      }
    );
    const config = {
      include: ['packages'],
      layers: [
        { name: 'App', patterns: ['packages/app/**'] },
        { name: 'Lib', patterns: ['packages/lib/**'] },
      ],
      rules: [],
      arkRun: { mode: 'enforced', compositionRoots: ['packages/app/src/main.ts'], managedLayers: ['App', 'Lib'] },
    };
    const facts = resolveCandidateFacts({ root, config, ts });
    expect(facts.dependencies.find(({ specifier }: { specifier?: string }) => specifier === '@x/lib')).toMatchObject({
      resolution: 'resolved-project',
      target: 'packages/lib/src/index.ts',
    });
    const news = facts.arkRunManagedNews.map(({ file }: { file: string }) => file);
    const seen = uses.map(([, file]) => [file, news.includes(file)]);
    expect(seen).toEqual([
      ['packages/app/src/lib.ts', true],
      ['packages/app/src/not-installed.ts', true],
      ['packages/app/src/installed.ts', false],
      ['packages/app/src/typed.ts', false],
      ['packages/app/src/builtin.ts', false],
      ['packages/app/src/url.ts', false],
    ]);
  });

  it('an import of a type without the word `type` stays an edge that does not block', () => {
    const root = workspace(
      { exports: './dist/index.js' },
      {
        'packages/lib/src/index.ts': 'export interface Props { a: 1 }\nexport const u = 1;\n',
        [APP]: "import { Props } from '@x/lib';\nexport type P = Props;\n",
      }
    );
    const config = { include: ['packages'], layers: [{ name: 'All', patterns: ['packages/**'] }], rules: [] };
    const { dependencies } = resolveCandidateFacts({ root, config, ts });
    expect(dependencies).toEqual([expect.objectContaining({ target: 'packages/lib/src/index.ts', namedBindingsTypeOnly: true })]);
  });
});
