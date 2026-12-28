/**
 * Differential contract: for one written file, the Write hook gives the verdict that
 * ark-check gives after the write. Each project below is judged by the real hook, one
 * specifier at a time, and then once by the real ark-check with all the files on disk.
 */
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { afterAll, describe, expect, it } from 'vitest';

const MCP = path.resolve('bin/ark-mcp.mjs');
const CHECK = path.resolve('bin/ark-check.mjs');
const temps: string[] = [];

type Link = { link: string };
type Files = Record<string, string | object | Link>;
type Verdict = 'deny' | 'allow';
type Project = {
  files: Files;
  /** Folder of the importing file. */
  from?: string;
  extension?: string;
  tsconfig?: string;
  specifiers: Record<string, Verdict>;
};

afterAll(() => {
  for (const root of temps) fs.rmSync(root, { recursive: true, force: true });
});

const FLAT = {
  include: ['src'],
  layers: [
    { name: 'Domain', patterns: ['src/domain/**'] },
    { name: 'App', patterns: ['src/app/**'] },
    { name: 'Infra', patterns: ['src/infra/**'] },
  ],
  rules: [
    { from: 'Domain', to: 'App', allowed: false },
    { from: 'Domain', to: 'Infra', allowed: false },
  ],
};
const WORKSPACE = {
  include: ['packages'],
  layers: [
    { name: 'Domain', patterns: ['packages/core/src/**'] },
    { name: 'App', patterns: ['packages/api/src/**'] },
    { name: 'Store', patterns: ['packages/db/src/**'] },
  ],
  rules: [
    { from: 'Domain', to: 'App', allowed: false },
    { from: 'Domain', to: 'Store', allowed: true },
  ],
};
const V = 'export const v = 1;\n';
const options = (compilerOptions: object) => ({
  compilerOptions: { module: 'esnext', moduleResolution: 'bundler', ...compilerOptions },
});
const flat = (files: Files): Files => ({
  'ark.config.json': FLAT,
  'package.json': { name: 'shop', type: 'module' },
  'src/domain/ok.ts': V,
  'src/app/u.ts': V,
  'src/app/index.ts': V,
  'src/infra/index.ts': V,
  ...files,
});
const workspace = (files: Files): Files => ({
  'ark.config.json': WORKSPACE,
  'package.json': { name: 'mono', private: true, workspaces: ['packages/*'] },
  'packages/core/package.json': { name: '@acme/core', main: 'src/ok.ts' },
  'packages/core/src/ok.ts': V,
  'packages/api/package.json': { name: '@acme/api', main: 'src/index.ts' },
  'packages/api/src/index.ts': V,
  'packages/api/src/deep.ts': V,
  'packages/db/package.json': { name: '@acme/db', main: 'src/index.ts' },
  'packages/db/src/index.ts': V,
  'node_modules/@acme/api': { link: '../../packages/api' },
  'node_modules/@acme/db': { link: '../../packages/db' },
  ...files,
});

const PROJECTS: Record<string, Project> = {
  'relative paths, emitted names and directories': {
    files: flat({
      'src/app/svc.service.ts': V,
      'src/app/view.tsx': V,
      'src/app/esm.mts': V,
      'src/domain/sub/index.ts': V,
    }),
    specifiers: {
      '../app/u': 'deny',
      '../app/u.js': 'deny',
      '../app': 'deny',
      '../app/': 'deny',
      '../app/view': 'deny',
      '../app/view.jsx': 'deny',
      '../app/esm.mjs': 'deny',
      '../app/svc.service': 'deny',
      './ok': 'allow',
      './ok.js': 'allow',
      './sub': 'allow',
    },
  },
  'the bare parent directory': {
    files: flat({
      'ark.config.json': {
        ...FLAT,
        layers: [
          { name: 'Domain', patterns: ['src/domain/**'] },
          { name: 'App', patterns: ['src/*.ts', 'src/app/**', 'src/infra/**'] },
        ],
        rules: [{ from: 'Domain', to: 'App', allowed: false }],
      },
      'src/index.ts': V,
      'src/domain/index.ts': V,
    }),
    specifiers: { '..': 'deny', '../': 'deny', '.': 'allow' },
  },
  'assets, declarations and JavaScript with a declaration': {
    files: flat({
      'tsconfig.json': options({ resolveJsonModule: true, paths: { '@/*': ['./src/*'] } }),
      'src/app/data.json': '{}\n',
      'src/app/a.css': 'a{}\n',
      'src/app/i.svg': '<svg/>\n',
      'src/app/v.vue': '<template/>\n',
      'src/app/types.d.ts': 'export declare const v: number;\n',
      'src/infra/data.json': '{}\n',
      'src/infra/types.d.ts': 'export declare const v: number;\n',
      'src/infra/leg.js': V,
      'src/infra/leg.d.ts': 'export declare const v: number;\n',
      'src/infra/plain.js': V,
    }),
    specifiers: {
      '../app/data.json': 'allow',
      '../app/a.css': 'allow',
      '../app/i.svg': 'allow',
      '../app/i.svg?url': 'allow',
      '../app/v.vue': 'allow',
      '../app/types': 'allow',
      '../app/u?raw': 'allow',
      '../infra/data.json': 'allow',
      '../infra/types': 'allow',
      '@/infra/data.json': 'allow',
      '@/app/a.css': 'allow',
      '../infra/leg': 'deny',
      '../infra/leg.js': 'deny',
      '@/infra/leg': 'deny',
      '../infra/plain': 'deny',
      '../infra/plain.js': 'deny',
    },
  },
  'path aliases with one target, more targets and a star in the middle': {
    files: flat({
      'tsconfig.json': options({
        paths: {
          '@/*': ['./gen/*', './src/*'],
          '@m/*': ['./src/*/index'],
          '@x/*': ['./src/*/index.ts'],
          '#h/*': ['./src/*'],
          '@ui': ['./src/app/index.ts'],
          '@ok/*': ['./src/domain/*'],
        },
      }),
      'node_modules/@ui-kit/x/package.json': { name: '@ui-kit/x', types: 'index.d.ts' },
      'node_modules/@ui-kit/x/index.d.ts': 'export declare const v: number;\n',
    }),
    specifiers: {
      '@/app/u': 'deny',
      '@/app': 'deny',
      '@/domain/ok': 'allow',
      '@m/app': 'deny',
      '@x/app': 'deny',
      '#h/app/u': 'deny',
      '@ui': 'deny',
      '@ui-kit/x': 'allow',
      '@ui-kit/not-installed': 'allow',
      '@ok/ok': 'allow',
    },
  },
  'a catch-all alias': {
    files: flat({ 'tsconfig.json': options({ paths: { '*': ['./src/*'] } }) }),
    specifiers: { 'app/u': 'deny', 'domain/ok': 'allow', 'left-pad': 'allow' },
  },
  baseUrl: {
    files: flat({ 'tsconfig.json': options({ baseUrl: './src' }) }),
    specifiers: { 'app/u': 'deny', app: 'deny', 'domain/ok': 'allow', 'left-pad': 'allow' },
  },
  'rootDirs and a file link': {
    files: flat({
      'tsconfig.json': options({ rootDirs: ['./src/domain', './src/app'] }),
      'src/domain/l.ts': { link: '../app/u.ts' },
    }),
    specifiers: { './u': 'deny', './l': 'deny', './ok': 'allow' },
  },
  'extends, with the paths of a base in another folder': {
    files: flat({
      'config/base.json': { compilerOptions: { paths: { '@/*': ['../src/*'] } } },
      'tsconfig.json': { extends: './config/base.json', ...options({}) },
    }),
    specifiers: { '@/app/u': 'deny', '@/domain/ok': 'allow' },
  },
  'extends, with the paths of a base in a package': {
    files: flat({
      'node_modules/@acme/base/package.json': { name: '@acme/base' },
      'node_modules/@acme/base/tsconfig.json': {
        compilerOptions: { paths: { '@/*': ['../../../src/*'] } },
      },
      'tsconfig.json': { extends: '@acme/base/tsconfig.json', ...options({}) },
    }),
    specifiers: { '@/app/u': 'deny', '@/domain/ok': 'allow' },
  },
  'an explicit --tsconfig': {
    tsconfig: 'tsconfig.app.json',
    files: flat({
      'tsconfig.json': options({}),
      'tsconfig.app.json': options({ paths: { '@/*': ['./src/*'] } }),
    }),
    specifiers: { '@/app/u': 'deny', '@/domain/ok': 'allow' },
  },
  'the tsconfig nearest to the importer': {
    from: 'packages/core/src',
    files: workspace({
      'tsconfig.base.json': options({ paths: { '@base/*': ['./packages/api/src/*'] } }),
      'tsconfig.json': options({ paths: { '@/*': ['./packages/api/src/*'] } }),
      'packages/core/tsconfig.json': {
        extends: '../../tsconfig.base.json',
        compilerOptions: { paths: { '@/*': ['./src/*'], '@api/*': ['../api/src/*'] } },
      },
      'packages/core/src/deep.ts': V,
    }),
    specifiers: { '@/deep': 'allow', '@api/deep': 'deny', '@base/deep': 'allow' },
  },
  'workspace links, package exports, package imports and the own name': {
    from: 'packages/core/src',
    files: workspace({
      'packages/core/package.json': {
        name: '@acme/core',
        type: 'module',
        imports: { '#api/*': '../api/src/*.ts', '#own': './src/ok.ts', '#up': '@acme/api' },
        exports: { '.': './src/ok.ts', './pub/*': './src/*.ts' },
      },
      'packages/api/package.json': {
        name: '@acme/api',
        type: 'module',
        exports: { '.': './src/index.ts', './deep': './src/deep.ts', './style.css': './style.css' },
      },
      'packages/api/style.css': 'a{}\n',
      'packages/store/package.json': {
        name: '@acme/store-adapter',
        main: 'dist/index.js',
        types: 'dist/index.d.ts',
      },
      'packages/store/dist/index.d.ts': 'export declare const v: number;\n',
      'node_modules/@acme/store-adapter': { link: '../../packages/store' },
    }),
    specifiers: {
      '@acme/api': 'deny',
      '@acme/api/deep': 'deny',
      '#up': 'deny',
      '#own': 'allow',
      '@acme/core/pub/ok': 'allow',
      '@acme/db': 'allow',
      '@acme/store-adapter': 'allow',
    },
  },
  'workspace packages that nobody built yet': {
    from: 'packages/core/src',
    files: workspace({
      'ark.config.json': {
        include: ['packages'],
        layers: [
          { name: 'Domain', patterns: ['packages/core/**'] },
          { name: 'App', patterns: ['packages/api/**', 'packages/web/**'] },
          { name: 'Store', patterns: ['packages/db/src/**'] },
        ],
        rules: [
          { from: 'Domain', to: 'App', allowed: false },
          { from: 'Domain', to: 'Store', allowed: false },
        ],
      },
      'packages/api/package.json': {
        name: '@acme/api',
        exports: {
          '.': { types: './dist/index.d.ts', import: './dist/index.js' },
          './order.service': './dist/order.service.js',
          './style.css': './dist/style.css',
        },
      },
      'packages/api/src/order.service.ts': V,
      'packages/web/package.json': { name: '@acme/web', main: 'dist/index.js' },
      'packages/web/src/index.ts': V,
      'node_modules/@acme/web': { link: '../../packages/web' },
      // No layer owns its `dist`: the source of the build decides.
      'packages/db/package.json': { name: '@acme/db', main: 'dist/index.js' },
    }),
    specifiers: {
      '@acme/api': 'deny',
      '@acme/api/order.service': 'deny',
      '@acme/api/style.css': 'allow',
      '@acme/web': 'deny',
      '@acme/web/theme.css': 'allow',
      '@acme/web/logo.svg?url': 'allow',
      '@acme/db': 'deny',
      '@acme/not-installed': 'allow',
      'left-pad': 'allow',
    },
  },
  'the own name of a package that holds two layers': {
    files: flat({
      'package.json': {
        name: 'shop',
        type: 'module',
        imports: { '#app/*': './src/app/*.ts' },
        exports: { './app': './src/app/index.ts', './ok': './src/domain/ok.ts' },
      },
    }),
    specifiers: { 'shop/app': 'deny', '#app/u': 'deny', 'shop/ok': 'allow' },
  },
  'no tsconfig, JavaScript importer': {
    extension: 'js',
    files: flat({ 'src/app/j.js': V }),
    specifiers: { '../app/j.js': 'deny', '../app/u': 'deny', './ok': 'allow' },
  },
};

function writeTree(files: Files): string {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-parity-')));
  temps.push(root);
  for (const [file, content] of Object.entries(files)) write(root, file, content);
  return root;
}

function write(root: string, file: string, content: string | object): void {
  const absolute = path.join(root, file);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  if (typeof content === 'string') fs.writeFileSync(absolute, content);
  else if ('link' in content) fs.symlinkSync((content as Link).link, absolute);
  else fs.writeFileSync(absolute, JSON.stringify(content));
}

function run(args: string[], input = ''): Promise<{ status: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = execFile(process.execPath, args, { encoding: 'utf8' }, (error, stdout, stderr) =>
      resolve({ status: typeof error?.code === 'number' ? error.code : 0, stdout, stderr })
    );
    child.stdin?.end(input);
  });
}

async function hook(root: string, file: string, content: string, extra: string[] = []) {
  const result = await run(
    [MCP, '--hook', '--root', root, '--config', 'ark.config.json', ...extra],
    JSON.stringify({
      tool_name: 'Write',
      tool_input: { file_path: path.join(root, file), content },
      cwd: root,
    })
  );
  expect([0, 2], result.stderr).toContain(result.status);
  return { verdict: (result.status === 2 ? 'deny' : 'allow') as Verdict, text: result.stderr };
}

async function deniedFiles(root: string, extra: string[] = []): Promise<Set<string>> {
  const { stdout, stderr } = await run([
    CHECK, '--root', root, '--config', 'ark.config.json', '--strict-config', '--no-cache', '--json', ...extra,
  ]);
  expect(stdout, stderr).not.toBe('');
  const report = JSON.parse(stdout) as {
    violations: Array<{ ruleId: string; file: string; target?: string; failsStrict?: boolean }>;
  };
  const files = new Set<string>();
  for (const violation of report.violations) {
    if (violation.failsStrict === false) continue;
    if (violation.ruleId === 'LAYER_IMPORT_VIOLATION') files.add(violation.file);
    if (violation.ruleId === 'CIRCULAR_DEPENDENCY') {
      for (const member of (violation.target ?? '').split(' → ')) files.add(member);
    }
  }
  return files;
}

async function inBatches<T>(items: T[], size: number, work: (item: T) => Promise<void>) {
  for (let at = 0; at < items.length; at += size) {
    await Promise.all(items.slice(at, at + size).map(work));
  }
}

const importOf = (specifier: string) =>
  `import * as target from ${JSON.stringify(specifier)};\nexport const z = target;\n`;

describe('the Write hook and ark-check judge a specifier alike', () => {
  for (const [name, project] of Object.entries(PROJECTS)) {
    it(
      name,
      async () => {
        const root = writeTree(project.files);
        const extra = project.tsconfig ? ['--tsconfig', project.tsconfig] : [];
        const cases = Object.entries(project.specifiers).map(([specifier, expected], index) => ({
          specifier,
          expected,
          file: `${project.from ?? 'src/domain'}/case${index}.${project.extension ?? 'ts'}`,
        }));
        const observed: Record<string, { hook: Verdict; check: Verdict }> = {};
        await inBatches(cases, 4, async ({ specifier, file }) => {
          const { verdict, text } = await hook(root, file, importOf(specifier), extra);
          if (verdict === 'deny') expect(text).toMatch(/LAYER_IMPORT_VIOLATION|CIRCULAR_DEPENDENCY/);
          observed[specifier] = { hook: verdict, check: 'allow' };
        });
        for (const { specifier, file } of cases) write(root, file, importOf(specifier));
        const denied = await deniedFiles(root, extra);
        for (const { specifier, file } of cases) {
          if (denied.has(file)) observed[specifier]!.check = 'deny';
        }
        expect(observed).toEqual(
          Object.fromEntries(
            cases.map(({ specifier, expected }) => [specifier, { hook: expected, check: expected }])
          )
        );
      },
      180_000
    );
  }

  it('judges a target that is written later by its path', async () => {
    const root = writeTree(
      workspace({
        'tsconfig.json': options({
          paths: {
            '@api/*': ['./gen/*', './packages/api/src/*'],
            '@panel': ['./packages/api/src/panel.ts'],
          },
        }),
        'packages/core/package.json': {
          name: '@acme/core',
          imports: { '#own/*': './src/*.ts' },
        },
        'packages/api/package.json': { name: '@acme/api', exports: { './*': './src/*.ts' } },
      })
    );
    const later: Record<string, { target: string; expected: Verdict }> = {
      '../../api/src/new1': { target: 'packages/api/src/new1.ts', expected: 'deny' },
      '../../api/src/new2.js': { target: 'packages/api/src/new2.ts', expected: 'deny' },
      '../../api/src/new.service': { target: 'packages/api/src/new.service.ts', expected: 'deny' },
      '../../api/src/dir': { target: 'packages/api/src/dir/index.ts', expected: 'deny' },
      '@api/new3': { target: 'packages/api/src/new3.ts', expected: 'deny' },
      '@panel': { target: 'packages/api/src/panel.ts', expected: 'deny' },
      '@acme/api/new4': { target: 'packages/api/src/new4.ts', expected: 'deny' },
      '#own/new5': { target: 'packages/core/src/new5.ts', expected: 'allow' },
      './new6': { target: 'packages/core/src/new6.ts', expected: 'allow' },
    };
    const cases = Object.entries(later).map(([specifier, row], index) => ({
      specifier,
      ...row,
      file: `packages/core/src/case${index}.ts`,
    }));
    const observed: Record<string, Verdict> = {};
    await inBatches(cases, 4, async ({ specifier, file }) => {
      observed[specifier] = (await hook(root, file, importOf(specifier))).verdict;
    });
    for (const { specifier, file, target } of cases) {
      write(root, file, importOf(specifier));
      write(root, target, V);
    }
    const denied = await deniedFiles(root);
    for (const { specifier, file, expected } of cases) {
      expect({ specifier, hook: observed[specifier], check: denied.has(file) }).toEqual({
        specifier,
        hook: expected,
        check: expected === 'deny',
      });
    }
  }, 180_000);

  it('denies a path from the root that only a bundler knows', async () => {
    const root = writeTree(flat({}));
    expect((await hook(root, 'src/domain/x.ts', importOf('src/app/u'))).verdict).toBe('deny');
    expect((await hook(root, 'src/domain/x.ts', importOf('src/domain/ok'))).verdict).toBe('allow');
  }, 180_000);

  it('keeps the name heuristic for real packages and says when a tsconfig hides an alias', async () => {
    const root = writeTree(
      flat({
        'tsconfig.json': { extends: '@acme/not-installed' },
        'types/typeorm.d.ts': 'export declare const v: number;\n',
        'tsconfig.shim.json': options({ paths: { '*': ['./types/*'] } }),
      })
    );
    const file = 'src/domain/x.ts';
    expect(await hook(root, file, importOf('typeorm'))).toMatchObject({ verdict: 'deny' });
    expect(
      (await hook(root, file, importOf('typeorm'), ['--tsconfig', 'tsconfig.shim.json'])).verdict
    ).toBe('deny');
    const hidden = await hook(root, file, importOf('@/app/u'));
    expect(hidden.verdict).toBe('allow');
    expect(hidden.text).toContain('"@/app/u" was not judged');
    expect(hidden.text).toContain('@acme/not-installed');
    expect((await hook(root, file, importOf('./ok'))).text).toBe('');
  }, 180_000);
});

describe('the Write hook finds an immediate cycle without any extra plane', () => {
  const back = (specifier: string) => `import { x } from '${specifier}';\nexport const b = x;\n`;
  const X = "import { b } from './b';\nexport const x = b;\n";

  async function verdicts(files: Files, source = X) {
    const root = writeTree(flat({ 'src/app/index.ts': V, ...files }));
    const { verdict, text } = await hook(root, 'src/domain/x.ts', source);
    write(root, 'src/domain/x.ts', source);
    const check: Verdict = (await deniedFiles(root)).has('src/domain/x.ts') ? 'deny' : 'allow';
    return { hook: verdict, check, text };
  }

  it('denies the write that closes it, for a new and an existing file', async () => {
    for (const files of [
      { 'src/domain/b.ts': back('./x') },
      { 'src/domain/b.ts': back('./x.js') },
      { 'src/domain/b.ts': back('./x'), 'src/domain/x.ts': 'export const x = 1;\n' },
      {
        'src/domain/b.ts': back('@/domain/x'),
        'tsconfig.json': options({ paths: { '@/*': ['./gen/*', './src/*'] } }),
      },
    ]) {
      const result = await verdicts(files);
      expect(result, JSON.stringify(files)).toMatchObject({ hook: 'deny', check: 'deny' });
      expect(result.text).toContain('CIRCULAR_DEPENDENCY');
    }
  }, 180_000);

  it('allows a loop through a file that ark-check does not scan', async () => {
    const generated = {
      'src/domain/b.gen.ts': back('./x'),
    };
    const source = X.replace('./b', './b.gen');
    expect(await verdicts(generated, source)).toMatchObject({ hook: 'allow', check: 'allow' });
    expect(
      await verdicts(
        { ...generated, 'ark.config.json': { ...FLAT, arkRun: { mode: 'advisory' } } },
        source
      )
    ).toMatchObject({ hook: 'allow', check: 'allow' });
    expect(
      await verdicts({
        'src/domain/gen/b.ts': back('../x'),
        'ark.config.json': { ...FLAT, exclude: ['src/domain/gen/**'] },
      }, X.replace('./b', './gen/b'))
    ).toMatchObject({ hook: 'allow', check: 'allow' });
    for (const skipped of ['__mocks__/b', 'b.test']) {
      expect(
        await verdicts(
          { [`src/domain/${skipped}.ts`]: back(skipped.includes('/') ? '../x' : './x') },
          X.replace('./b', `./${skipped}`)
        ),
        skipped
      ).toMatchObject({ hook: 'allow', check: 'allow' });
    }
  }, 180_000);

  it('keeps a file editable when the cycle is already on disk', async () => {
    const root = writeTree(flat({ 'src/domain/b.ts': back('./x'), 'src/domain/x.ts': X }));
    expect((await hook(root, 'src/domain/x.ts', `${X}export const y = 2;\n`)).verdict).toBe('allow');
  }, 180_000);
});

describe('the MCP tools use the same resolution', () => {
  it('validate_code and ark_prepare_write follow a nested tsconfig that changes', async () => {
    const root = writeTree(
      workspace({
        'packages/core/tsconfig.json': options({ paths: { '@/*': ['./src/*'] } }),
        'packages/core/src/deep.ts': V,
        'packages/core/src/b.ts': "import { x } from './x';\nexport const b = x;\n",
      })
    );
    const server = spawn(process.execPath, [MCP, '--root', root, '--config', 'ark.config.json']);
    const lines = readline.createInterface({ input: server.stdout })[Symbol.asyncIterator]();
    let id = 0;
    const request = async (method: string, params: object) => {
      server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: (id += 1), method, params })}\n`);
      for (;;) {
        const line = await lines.next();
        const message = JSON.parse(line.value as string) as {
          id?: number;
          result: { content: Array<{ text: string }> };
        };
        if (message.id === id) return message.result;
      }
    };
    const rules = async (tool: string, source: string) => {
      const result = await request('tools/call', {
        name: tool,
        arguments: { source, filePath: 'packages/core/src/x.ts' },
      });
      const body = JSON.parse(result.content[0]!.text) as {
        lexicalValid: boolean;
        violations: Array<{ ruleId: string }>;
      };
      expect(body.lexicalValid).toBe(body.violations.length === 0);
      return body.violations.map((violation) => violation.ruleId);
    };
    try {
      await request('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'test', version: '0' },
      });
      for (const tool of ['validate_code', 'ark_prepare_write']) {
        write(root, 'packages/core/tsconfig.json', options({ paths: { '@/*': ['./src/*'] } }));
        expect(await rules(tool, importOf('@/deep')), tool).toEqual([]);
        write(root, 'packages/core/tsconfig.json', options({ paths: { '@/*': ['../api/src/*'] } }));
        expect(await rules(tool, importOf('@/deep')), tool).toEqual(['LAYER_IMPORT_VIOLATION']);
        expect(await rules(tool, importOf('@acme/api')), tool).toEqual(['LAYER_IMPORT_VIOLATION']);
        expect(
          await rules(tool, "import { b } from './b';\nexport const x = b;\n"),
          tool
        ).toEqual(['CIRCULAR_DEPENDENCY']);
      }
    } finally {
      server.kill();
    }
  }, 180_000);
});
