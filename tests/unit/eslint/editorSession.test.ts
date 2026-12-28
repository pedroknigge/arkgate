/**
 * Resolution, scope and long-lived-process behaviour of the ESLint adapter: what it resolves
 * must be what ark-check resolves, files ark-check does not scan get no verdict, and one
 * linted file must not cost a walk of the governed tree.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import plugin, { contractFingerprint, findConfigPath } from '../../../src/eslint/index';
import { loadArkContract } from '../../../src/eslint/contractLoad';
import { resolveImportSpecifier } from '../../../src/eslint/tsconfigAliases';
import { lintText, type LintMessage } from './eslintHarness';

const CHECK = path.resolve('bin/ark-check.mjs');
const temps: string[] = [];

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function write(root: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
}

function project(config: unknown, files: Record<string, string>): string {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-eslint-session-')));
  temps.push(root);
  write(root, { ...(config ? { 'ark.config.json': JSON.stringify(config) } : {}), ...files });
  return root;
}

function lint(root: string, rel: string): LintMessage[] {
  const abs = path.join(root, rel);
  return lintText(plugin, abs, fs.readFileSync(abs, 'utf8'));
}

/** `file:line ruleId` of every blocking ark-check finding. */
function arkCheckLines(root: string, ruleId: string): string[] {
  const result = spawnSync(
    process.execPath,
    [CHECK, '--root', root, '--config', 'ark.config.json', '--json', '--no-cache'],
    { encoding: 'utf8' }
  );
  const { diagnostics } = JSON.parse(result.stdout) as {
    diagnostics: Array<{ ruleId: string; location: { file: string; line: number } }>;
  };
  return diagnostics
    .filter((d) => d.ruleId === ruleId)
    .map((d) => `${d.location.file}:${d.location.line}`)
    .sort();
}

const config = {
  include: ['src'],
  layers: [
    {
      name: 'DomainModel',
      patterns: ['src/domain/**'],
      forbiddenGlobals: ['process', 'Date.now'],
      capabilities: { deny: ['network'] },
    },
    { name: 'Infra', patterns: ['src/infra/**'] },
  ],
  rules: [{ from: 'DomainModel', to: 'Infra', allowed: false }],
};

describe('layer edges resolve the same targets as ark-check', () => {
  it('agrees line by line on emitted extensions, module kinds, baseUrl, directories and non-source files', () => {
    const imports = [
      "import '../infra/db.js';", // names db.ts
      "import '@/infra/db.js';",
      "import '../infra/view.jsx';", // names view.tsx
      "import '../infra/m.mjs';", // names m.mts
      "import '../infra/m';",
      "import '../infra/kind';", // kind/index.mts
      "import '../infra/old';", // old.js
      "import '../infra/legacy';", // legacy/index.jsx
      "import 'infra/db';", // baseUrl
      "import '..';", // src/index.ts, not in a layer
      "import '../infra/';", // directory, never the sibling src/infra.ts
      "import '../infra/typed';", // declaration only
      "import '../infra/style.css';",
      "import '../infra/data.json';",
      "import 'react';",
      "import '../infra/missing.js';",
    ];
    const root = project(config, {
      'tsconfig.json': JSON.stringify({
        compilerOptions: {
          module: 'ESNext',
          moduleResolution: 'Bundler',
          resolveJsonModule: true,
          baseUrl: 'src',
          paths: { '@/*': ['./*'] },
        },
      }),
      'src/index.ts': 'export const root = 1;\n',
      'src/infra.ts': 'export const sibling = 1;\n',
      'src/infra/index.ts': 'export const index = 1;\n',
      'src/infra/db.ts': 'export const db = 1;\n',
      'src/infra/view.tsx': 'export const view = 1;\n',
      'src/infra/m.mts': 'export const m = 1;\n',
      'src/infra/kind/index.mts': 'export const kind = 1;\n',
      'src/infra/old.js': 'export const old = 1;\n',
      'src/infra/legacy/index.jsx': 'export const legacy = 1;\n',
      'src/infra/typed.d.ts': 'export type Typed = 1;\n',
      'src/infra/style.css': 'a {}\n',
      'src/infra/data.json': '{}\n',
      'src/domain/a.ts': `${imports.join('\n')}\n`,
    });
    const cli = arkCheckLines(root, 'LAYER_IMPORT_VIOLATION');
    expect(cli).toHaveLength(10);
    const editor = lint(root, 'src/domain/a.ts')
      .filter((m) => m.ruleId === 'ark/no-domain-infra-imports')
      .map((m) => `src/domain/a.ts:${m.line}`);
    expect(editor.sort()).toEqual(cli);
  });

  it('a declaration does not hide the JavaScript that it describes', () => {
    const imports = [
      "import { y } from '../infra/leg';",
      "import { y as named } from '../infra/leg.js';",
      "export { y } from '../infra/leg';",
      "import '../infra/view';",
      "import '../infra/m.mjs';",
      "import '../infra/c.cjs';",
      "import '../infra/loose';", // `.mjs` found only by ark-check's own fallback
      "import '../infra/folder';", // folder.d.ts next to folder/index.js
      "import '@/infra/leg';",
      "import '../infra/alone';", // declaration only
    ];
    const root = project(config, {
      'tsconfig.json': JSON.stringify({
        compilerOptions: { module: 'ESNext', moduleResolution: 'Bundler', paths: { '@/*': ['./src/*'] } },
      }),
      'src/infra/leg.js': 'export const y = 1;\n',
      'src/infra/leg.d.ts': 'export declare const y: number;\n',
      'src/infra/view.jsx': 'export const view = 1;\n',
      'src/infra/view.d.ts': 'export {};\n',
      'src/infra/m.mjs': 'export const m = 1;\n',
      'src/infra/m.d.mts': 'export {};\n',
      'src/infra/c.cjs': 'exports.c = 1;\n',
      'src/infra/c.d.cts': 'export {};\n',
      'src/infra/loose.mjs': 'export const loose = 1;\n',
      'src/infra/loose.d.ts': 'export {};\n',
      'src/infra/folder/index.js': 'export const folder = 1;\n',
      'src/infra/folder.d.ts': 'export {};\n',
      'src/infra/alone.d.ts': 'export type Alone = 1;\n',
      'src/domain/a.ts': `${imports.join('\n')}\n`,
    });
    const cli = arkCheckLines(root, 'LAYER_IMPORT_VIOLATION');
    expect(cli).toHaveLength(9);
    const editor = lint(root, 'src/domain/a.ts').filter((m) => m.ruleId === 'ark/no-domain-infra-imports');
    expect(editor.map((m) => `src/domain/a.ts:${m.line}`).sort()).toEqual(cli);
    expect(new Set(editor.map((m) => m.diagnostic?.evidence?.target ?? m.diagnostic?.target))).toEqual(
      new Set(['leg.js', 'view.jsx', 'm.mjs', 'c.cjs', 'loose.mjs', 'folder/index.js'].map((name) => `src/infra/${name}`))
    );
  });

  it('an alias into an installed package is not a project edge', () => {
    const root = project(
      { ...config, layers: [config.layers[0], { name: 'Infra', patterns: ['**/infra/**'] }] },
      {
        'tsconfig.json': '{"compilerOptions":{"paths":{"#kit/*":["./node_modules/kit/infra/*"]}}}',
        'node_modules/kit/infra/db.ts': 'export const db = 1;\n',
        'src/domain/a.ts': "import '#kit/db';\n",
      }
    );
    expect(arkCheckLines(root, 'LAYER_IMPORT_VIOLATION')).toEqual([]);
    expect(lint(root, 'src/domain/a.ts')).toEqual([]);
  });

  it('a shared base reached through two parents still applies for the last one', () => {
    const root = project(null, {
      'base.json': '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}',
      'one.json': '{"extends":"./base.json","compilerOptions":{"paths":{"@/*":["./nowhere/*"]}}}',
      'two.json': '{"extends":"./base.json"}',
      'tsconfig.json': '{"extends":["./one.json","./two.json"]}',
      'src/x.ts': 'export {};\n',
    });
    expect(resolveImportSpecifier(path.join(root, 'src/a.ts'), '@/x')).toBe(
      path.join(root, 'src/x.ts')
    );
  });
});

describe('scope and file-local forms follow ark-check', () => {
  it('gives no verdict on tests, declaration files and folders the CLI walk skips', () => {
    const source = "import '../infra/db';\nexport const now = Date.now();\n";
    const nested = source.replaceAll('../', '../../');
    const root = project(config, {
      'src/infra/db.ts': 'export const db = 1;\n',
      'src/domain/a.ts': source,
      'src/domain/a.test.ts': source,
      'src/domain/a.spec.ts': source,
      'src/domain/a.d.ts': source,
      'src/domain/__tests__/b.ts': nested,
      'src/domain/fixtures/c.ts': nested,
    });
    expect(arkCheckLines(root, 'FORBIDDEN_GLOBAL')).toEqual(['src/domain/a.ts:2']);
    expect(lint(root, 'src/domain/a.ts')).toHaveLength(2);
    for (const rel of ['a.test.ts', 'a.spec.ts', 'a.d.ts', '__tests__/b.ts', 'fixtures/c.ts']) {
      expect(lint(root, `src/domain/${rel}`), rel).toEqual([]);
    }
  });

  it('an include root named like a skipped folder is still governed', () => {
    const root = project(
      { ...config, include: ['tests'], layers: [{ ...config.layers[0], patterns: ['tests/**'] }], rules: [] },
      { 'tests/support/a.ts': 'export const now = Date.now();\n' }
    );
    expect(lint(root, 'tests/support/a.ts')).toHaveLength(1);
  });

  it('sees a module named by a template literal without substitutions', () => {
    const root = project(config, {
      'src/domain/a.ts':
        'export const a = import(`node:http`);\nexport const b = require(`node:http`);\nexport const c = import(`node:${a}`);\n',
    });
    const cli = arkCheckLines(root, 'CAPABILITY_VIOLATION');
    expect(cli).toEqual(['src/domain/a.ts:1', 'src/domain/a.ts:2']);
    expect(lint(root, 'src/domain/a.ts').map((m) => `src/domain/a.ts:${m.line}`)).toEqual(cli);
  });

  it('`import x = require()` of the order plane is a Domain finding', () => {
    const root = project(
      { ...config, arkOrder: { mode: 'enforced', planeRoots: ['src/main.ts'], managedLayers: ['Infra'] } },
      { 'src/domain/a.ts': "import order = require('arkgate/order');\nexport const o = order;\n" }
    );
    expect(arkCheckLines(root, 'ARKORDER_KERNEL_IN_DOMAIN')).toEqual(['src/domain/a.ts:1']);
    const reports: unknown[] = [];
    plugin.rules['no-arkorder-kernel-in-domain']!
      .create({ filename: path.join(root, 'src/domain/a.ts'), report: (d) => reports.push(d) })
      .TSImportEqualsDeclaration!({
      moduleReference: { expression: { value: 'arkgate/order' } },
    } as never);
    expect(reports).toHaveLength(1);
  });

  it('a type query is not a use of the global, and unlisted members cost no scope lookup', () => {
    const root = project(config, { 'src/domain/a.ts': 'export type Env = typeof process.env;\n' });
    expect(arkCheckLines(root, 'FORBIDDEN_GLOBAL')).toEqual([]);
    const identifier: Record<string, unknown> = { type: 'Identifier', name: 'process' };
    identifier.parent = {
      type: 'TSQualifiedName',
      left: identifier,
      parent: { type: 'TSTypeQuery' },
    };
    // typescript-eslint records a type query as a value reference.
    const getScope = vi.fn(() => ({
      set: new Map(),
      references: [{ identifier, resolved: null, isValueReference: true }],
      upper: null,
    }));
    const reports: unknown[] = [];
    const listener = plugin.rules['no-forbidden-globals']!.create({
      filename: path.join(root, 'src/domain/a.ts'),
      sourceCode: { getScope },
      report: (d) => reports.push(d),
    });
    listener.Identifier!(identifier as never);
    listener.MemberExpression!({
      type: 'MemberExpression',
      object: { type: 'Identifier', name: 'order' },
      property: { type: 'Identifier', name: 'total' },
    });
    expect(reports).toEqual([]);
    expect(getScope).not.toHaveBeenCalled();
  });
});

describe('contract load in a long-lived process', () => {
  const layers = config.layers;
  const wall = {
    from: 'DomainModel',
    to: 'DomainModel',
    allowed: false,
    peerIsolation: true,
    sliceFolders: ['domain'],
    childSlices: { sliceFolders: ['domain/*/*'], sliceIdentity: 'stars', arkRulesFile: 'arkrules.<Layer>.json' },
  };
  const rulesFile = (id: string) =>
    JSON.stringify({
      schemaVersion: '1.0',
      layer: 'DomainModel',
      structure: [{ id, sensor: 'aggregate-private-state', mode: 'enforced' }],
      invariants: [],
    });
  const walks = (root: string, spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.filter(([dir]) => dir === path.join(root, 'src')).length;

  it('does not walk the governed tree when no wall names slice ArkRules files', () => {
    const root = project(config, { 'src/domain/a.ts': 'export const a = 1;\n' });
    const readdir = vi.spyOn(fs, 'readdirSync');
    for (let i = 0; i < 5; i += 1) expect(lint(root, 'src/domain/a.ts')).toEqual([]);
    expect(readdir).not.toHaveBeenCalled();
  });

  it('walks once for slice ArkRules files, sees their edits at once and new slices after the delay', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const root = project({ include: ['src'], layers, rules: [wall] }, {
      'src/domain/sales/quote/quote.ts': 'export const a = 1;\n',
    });
    const configPath = path.join(root, 'ark.config.json');
    const ids = () => loadArkContract(configPath).arkRules.structure.map((rule) => rule.id);
    const readdir = vi.spyOn(fs, 'readdirSync');
    for (let i = 0; i < 20; i += 1) expect(ids()).toEqual([]);
    expect(walks(root, readdir)).toBe(1);

    write(root, { 'src/domain/sales/quote/arkrules.DomainModel.json': rulesFile('quote-state') });
    expect(ids()).toEqual(['domain/sales/quote#quote-state']);

    write(root, {
      'src/domain/sales/order/order.ts': 'export const b = 1;\n',
      'src/domain/sales/order/arkrules.DomainModel.json': rulesFile('order-state'),
    });
    vi.advanceTimersByTime(2001);
    expect(ids().sort()).toEqual(['domain/sales/order#order-state', 'domain/sales/quote#quote-state']);
  });

  it('a slice ArkRules file that breaks and then disappears does not leave the same cache key', () => {
    const slice = 'src/domain/sales/quote/arkrules.DomainModel.json';
    const root = project({ include: ['src'], layers, rules: [wall] }, {
      'src/domain/sales/quote/quote.ts': 'export const a = 1;\n',
      [slice]: '{ broken',
    });
    expect(loadArkContract(path.join(root, 'ark.config.json')).error).toContain('not valid JSON');
    const broken = contractFingerprint(root);
    fs.rmSync(path.join(root, slice));
    expect(loadArkContract(path.join(root, 'ark.config.json')).error).toBeNull();
    expect(contractFingerprint(root)).not.toBe(broken);
  });

  it('notices a nearer ark.config.json or tsconfig.json created after the first lookup', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const root = project(config, {
      'tsconfig.json': '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}',
      'src/x.ts': 'export {};\n',
      'packages/web/src/x.ts': 'export {};\n',
    });
    const file = path.join(root, 'packages/web/src/a.ts');
    expect(findConfigPath(file)).toBe(path.join(root, 'ark.config.json'));
    expect(resolveImportSpecifier(file, '@/x')).toBe(path.join(root, 'src/x.ts'));
    write(root, {
      'packages/web/ark.config.json': JSON.stringify(config),
      'packages/web/tsconfig.json': '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}',
    });
    vi.advanceTimersByTime(2001);
    expect(findConfigPath(file)).toBe(path.join(root, 'packages/web/ark.config.json'));
    expect(resolveImportSpecifier(file, '@/x')).toBe(path.join(root, 'packages/web/src/x.ts'));
  });

  it('an unreadable contract fails closed instead of turning every rule off', () => {
    const root = project(config, { 'src/domain/a.ts': 'export const now = Date.now();\n' });
    const read = fs.readFileSync;
    vi.spyOn(fs, 'readFileSync').mockImplementation(((file: string, ...rest: never[]) => {
      if (file === path.join(root, 'ark.config.json')) {
        throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
      }
      return read(file, ...rest);
    }) as typeof fs.readFileSync);
    const messages = lintText(plugin, path.join(root, 'src/domain/a.ts'), 'export const a = 1;\n');
    expect(messages.map((m) => m.messageId)).toEqual(['configInvalid']);
  });
});

describe('ArkRun direct-new reads import targets only when a type is constructed', () => {
  it('reads each unchanged target once across linted files', () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-eslint-session-')));
    temps.push(root);
    fs.cpSync(path.resolve('tests/fixtures/arkrun-sensors/direct-new'), root, { recursive: true });
    const target = path.join(root, 'src/domain/order-service.ts');
    const file = path.join(root, 'src/application/next.ts');
    const directNew = (text: string) =>
      lintText(plugin, file, text).filter((m) => m.ruleId === 'ark/no-arkrun-direct-new').length;
    const spy = vi.spyOn(fs, 'readFileSync');
    const reads = () => spy.mock.calls.filter(([name]) => name === target).length;
    const importLine = "import { OrderService } from '../domain/order-service';\n";

    expect(directNew(`${importLine}export const a = OrderService;\n`)).toBe(0);
    expect(reads()).toBe(0);
    for (let i = 0; i < 3; i += 1) {
      expect(directNew(`${importLine}export const a = new OrderService();\n`)).toBe(1);
    }
    expect(reads()).toBe(1);

    fs.writeFileSync(target, 'export const OrderService = Object;\n');
    expect(directNew(`${importLine}export const a = new OrderService();\n`)).toBe(0);
  });

  it('a factory file listed in `kernelRoots` may construct, as with the `compositionRoots` alias', () => {
    const root = project(
      {
        schemaVersion: '1.2',
        include: ['src'],
        layers: [{ name: 'App', patterns: ['src/**'] }],
        rules: [],
        arkRun: { mode: 'enforced', kernelRoots: ['src/main/**'], managedLayers: ['App'] },
      },
      { 'src/service.ts': 'export class OrderService {}\n' }
    );
    const code = [
      "import { createArkKernel } from 'arkgate/runtime';",
      "import { OrderService } from '../service';",
      'export const ark = createArkKernel();',
      'export const service = new OrderService();',
    ].join('\n');
    const directNew = (rel: string) =>
      lintText(plugin, path.join(root, rel), code).filter(
        (m) => m.ruleId === 'ark/no-arkrun-direct-new'
      ).length;
    expect(directNew('src/main/ark.ts')).toBe(0);
    expect(directNew('src/other/ark.ts')).toBe(1);
  });
});
