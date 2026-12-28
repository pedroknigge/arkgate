/**
 * One edit, one verdict: Write, apply_patch and `ark-check` agree on the tree that the edit
 * gives, however the patch is written and whatever debt the tree already has.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { withDistLock } from '../../helpers/distLock';
import { ensureBuiltDist } from '../../helpers/ensureDist';
import { prepareMcpRuntimeCopy } from '../../helpers/mcpRuntime';

let runtime: string;
const temporary: string[] = [];

const CONFIG = {
  schemaVersion: '1.3',
  include: ['src'],
  layers: [
    { name: 'Domain', patterns: ['src/domain/**'] },
    { name: 'App', patterns: ['src/app/**'] },
  ],
  rules: [{ from: 'Domain', to: 'App', allowed: false }],
};
const FORBIDDEN = "import { u } from '../app/u';\nexport const x = u;\n";
const DENIED = /Domain must not import App|Layer "Domain" must not import "App"/;
const posix = process.platform !== 'win32';

function write(root: string, files: Record<string, string>) {
  for (const [relative, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    fs.writeFileSync(path.join(root, relative), content);
  }
}

function project(config: object = CONFIG, files: Record<string, string> = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-hook-parity-')));
  temporary.push(root);
  write(root, {
    'package.json': '{"name":"hook-parity","private":true,"type":"module"}',
    'tsconfig.json':
      '{"compilerOptions":{"module":"esnext","moduleResolution":"bundler","paths":{"@/*":["./src/*"]}}}',
    'ark.config.json': JSON.stringify(config),
    'src/domain/a.ts': 'export const a = 1;\n',
    'src/app/u.ts': 'export const u = 1;\nexport type T = number;\n',
    'src/app/v.ts': 'export const v = 1;\n',
    ...files,
  });
  return root;
}

function hook(root: string, payload: object, env: Record<string, string> = {}) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [path.join(runtime, 'bin/ark-mcp.mjs'), '--hook', '--root', root, '--config', 'ark.config.json'],
    {
      cwd: root,
      input: JSON.stringify({ cwd: root, ...payload }),
      encoding: 'utf8',
      env: { ...process.env, ARK_RESIDENT_HOOK: '', ARK_CONTRACT_SESSION: '', ...env },
    }
  );
  return { status, stdout, stderr };
}

function check(root: string, ...args: string[]) {
  const run = spawnSync(
    process.execPath,
    [
      path.join(runtime, 'bin/ark-check.mjs'),
      ...['--root', root, '--config', 'ark.config.json', '--strict-config', '--no-cache', ...args],
    ],
    { cwd: root, encoding: 'utf8' }
  );
  return { status: run.status, text: run.stdout + run.stderr };
}

const writes = (root: string, file: string, content: string) => ({
  tool_name: 'Write',
  tool_input: { file_path: path.join(root, file), content },
});
const patches = (...lines: string[]) => ({
  tool_name: 'apply_patch',
  tool_input: { command: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n') },
});
const added = (content: string) => content.trimEnd().split('\n').map((line) => `+${line}`);
const adds = (file: string, content: string) => [`*** Add File: ${file}`, ...added(content)];
const replaces = (file: string, from: string, to: string) => [
  `*** Update File: ${file}`,
  '@@',
  ...from.trimEnd().split('\n').map((line) => `-${line}`),
  ...added(to),
];

function expectRun(run: { status: number | null; stderr: string }, status: number, text?: RegExp) {
  expect(run.status, run.stderr).toBe(status);
  if (text) expect(run.stderr).toMatch(text);
}

beforeAll(() => {
  ensureBuiltDist();
  runtime = withDistLock(() => prepareMcpRuntimeCopy(process.cwd()));
}, 180_000);
afterAll(() => fs.rmSync(runtime, { recursive: true, force: true }));
afterEach(() => {
  for (const directory of temporary.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

describe('a directive that Ark did not know does not turn the gate off', () => {
  it('denies the governed file next to it', () => {
    const root = project();
    const forbidden = adds('src/domain/x.ts', FORBIDDEN);
    for (const lines of [
      ['*** Add File: .gitkeep', ...forbidden],
      ['*** Environment ID: main', ...forbidden],
      [' *** Add File: src/domain/x.ts', ...added(FORBIDDEN)],
      ['*** Delete File: src/domain/a.ts', ...adds('src/domain/a.ts', FORBIDDEN)],
      [...replaces('src/domain/a.ts', 'export const a = 1;', 'export const a = 2;'), ...forbidden],
      [...adds('src/domain/x.ts', 'export {};'), ...forbidden],
    ]) {
      expectRun(hook(root, patches(...lines)), 2, DENIED);
    }
  }, 120_000);

  it('judges the readable files of a patch it cannot follow, and names the rest', () => {
    const root = project();
    const lost = replaces('src/domain/a.ts', 'not there', 'export {};');
    expectRun(hook(root, patches(...lost, ...adds('src/domain/x.ts', FORBIDDEN))), 2, DENIED);
    const allowed = hook(root, patches(...lost, ...adds('src/domain/x.ts', 'export {};')));
    expectRun(allowed, 0, /could not be fully reconstructed, so src\/domain\/a\.ts was not judged/);
  }, 60_000);

  it('denies a patch section for the contract that it cannot read', () => {
    const root = project();
    const lost = replaces('ark.config.json', 'not there', '{}');
    expectRun(hook(root, patches(...lost)), 2, /ark\.config\.json.*[\s\S]*POLICY_WEAKENING_BLOCKED/);
    expect(hook(root, patches(...lost), { ARK_CONTRACT_SESSION: '1' }).status).toBe(0);
    const weaker = JSON.stringify({ ...CONFIG, rules: [] });
    const hidden = ['*** Add File: .gitkeep', '*** Delete File: ark.config.json', ...adds('ark.config.json', weaker)];
    expectRun(hook(root, patches(...hidden)), 2, /POLICY_WEAKENING_BLOCKED/);
  }, 60_000);

  it('reads a patch that the host sends as text', () => {
    const root = project();
    const { command } = patches(...adds('src/domain/x.ts', FORBIDDEN)).tool_input;
    expectRun(hook(root, { tool_name: 'ApplyPatch', tool_input: command }), 2, DENIED);
  }, 60_000);
});

describe('each file answers to the contract that governs it', () => {
  it('denies a second contract inside the scope of the first, and is not switched off by one', () => {
    const root = project();
    const nested = JSON.stringify({ ...CONFIG, include: ['.'], rules: [] });
    for (const payload of [
      writes(root, 'src/domain/ark.config.json', nested),
      patches(...adds('src/domain/ark.config.json', nested)),
    ]) {
      expectRun(hook(root, payload), 2, /second contract[\s\S]*POLICY_WEAKENING_BLOCKED/);
    }
    write(root, { 'src/domain/ark.config.json': nested });
    expectRun(hook(root, writes(root, 'src/domain/x.ts', FORBIDDEN)), 2, DENIED);
    expectRun(hook(root, patches(...adds('src/domain/x.ts', FORBIDDEN))), 2, DENIED);
  }, 60_000);

  it('lets a project outside the scope have its own contract, and judges by it', () => {
    const own = JSON.stringify(CONFIG);
    const root = project();
    expect(hook(root, writes(root, 'examples/e/ark.config.json', own)).status).toBe(0);
    write(root, {
      'examples/e/ark.config.json': own,
      'examples/e/src/app/u.ts': 'export const u = 1;\n',
      'examples/e/src/domain/a.ts': 'export const a = 1;\n',
    });
    expectRun(hook(root, writes(root, 'examples/e/src/domain/x.ts', FORBIDDEN)), 2, DENIED);
    const mixed = patches(...adds('src/domain/y.ts', 'export {};'), ...adds('examples/e/src/domain/x.ts', FORBIDDEN));
    expectRun(hook(root, mixed), 2, DENIED);
  }, 60_000);
});

describe('files that the scan skips get no verdict', () => {
  it('agrees with ark-check on test files, skipped folders and include entries', () => {
    const config = { ...CONFIG, include: ['./src', 'src/domain/tests'] };
    for (const [file, denied] of [
      ['src/domain/x.test.ts', false],
      ['src/domain/__tests__/x.ts', false],
      ['src/domain/dist/x.ts', false],
      ['lib/domain/x.ts', false],
      ['src/domain/generated/x.ts', true],
      ['src/domain/tests/x.ts', true],
    ] as const) {
      const root = project({
        ...config,
        layers: [{ name: 'Domain', patterns: ['src/domain/**', 'lib/**'] }, CONFIG.layers[1]],
      });
      const up = path.posix.relative(path.posix.dirname(file), 'src/app/u');
      const source = `import { u } from '${up}';\nexport const x = u;\n`;
      const status = denied ? 2 : 0;
      expect(hook(root, writes(root, file, source)).status, `Write ${file}`).toBe(status);
      expect(hook(root, patches(...adds(file, source))).status, `patch ${file}`).toBe(status);
      write(root, { [file]: source });
      expect(check(root).status, `ark-check ${file}`).toBe(denied ? 1 : 0);
    }
  }, 180_000);

  it('does not charge a layers[].exclude folder to the edit, and ark-check still reports it', () => {
    const [domain, app] = CONFIG.layers;
    const root = project({
      ...CONFIG,
      layers: [{ ...domain, exclude: ['src/domain/legacy/**'] }, app],
    });
    const source = 'export const z = 1;\n';
    expect(hook(root, writes(root, 'src/domain/legacy/x.ts', source)).status).toBe(0);
    expect(hook(root, patches(...adds('src/domain/legacy/x.ts', source))).status).toBe(0);
    for (const payload of [writes(root, 'src/none/x.ts', source), patches(...adds('src/none/x.ts', source))]) {
      expect(hook(root, payload).status).toBe(2);
    }
    write(root, { 'src/domain/legacy/x.ts': source });
    expect(check(root)).toMatchObject({ status: 1, text: expect.stringMatching(/not mapped|unclassified/i) });
  }, 120_000);
});

describe('the spelling of a path does not change the verdict', () => {
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-case-'));
  const caseInsensitive = fs.existsSync(probe.toUpperCase());
  fs.rmSync(probe, { recursive: true });

  it.skipIf(!caseInsensitive)('uses the letter case on disk', () => {
    const root = project();
    const weaker = JSON.stringify({ ...CONFIG, rules: [] });
    for (const payload of [
      writes(root, 'SRC/domain/x.ts', FORBIDDEN),
      patches(...adds('SRC/domain/x.ts', FORBIDDEN)),
      writes(root, 'src/domain/x.ts', FORBIDDEN.replace('../app/u', '../App/u')),
      writes(root.toUpperCase(), 'src/domain/x.ts', FORBIDDEN),
    ]) {
      expectRun(hook(root, payload), 2, DENIED);
    }
    expectRun(hook(root, writes(root, 'ARK.config.json', weaker)), 2, /POLICY_WEAKENING_BLOCKED/);
    expectRun(hook(root, patches('*** Delete File: Ark.config.json')), 2, /ark\.config\.json/);
    expect(hook(root, writes(root, 'SRC/domain/x.ts', 'export {};\n')).status).toBe(0);
  }, 120_000);

  it.skipIf(!posix)('judges a file of a linked folder one time, by its real path', () => {
    const root = project();
    fs.symlinkSync('src/domain', path.join(root, 'link'));
    expectRun(hook(root, patches(...adds('link/x.ts', FORBIDDEN))), 2, DENIED);
  }, 60_000);
});

describe('a layer that forbids globalThis', () => {
  it('forbids each read through it, whatever another layer lists', () => {
    for (const appEntries of [[], ['process', 'console', 'Date.now']]) {
      const root = project({
        ...CONFIG,
        layers: [
          { ...CONFIG.layers[0], forbiddenGlobals: ['globalThis'] },
          { ...CONFIG.layers[1], forbiddenGlobals: appEntries },
        ],
      });
      for (const source of [
        'export const e = globalThis.process.env.NODE_ENV;\n',
        'export const now = () => globalThis.Date.now();\n',
        'export const log = () => globalThis.console.log(1);\n',
      ]) {
        expectRun(hook(root, writes(root, 'src/domain/x.ts', source)), 2, /"globalThis"/);
        expectRun(hook(root, patches(...adds('src/domain/x.ts', source))), 2, /"globalThis"/);
        write(root, { 'src/domain/x.ts': source });
        const after = check(root);
        expect(after.status, source + after.text).toBe(1);
        fs.rmSync(path.join(root, 'src/domain/x.ts'));
      }
      expectRun(hook(root, writes(root, 'src/domain/x.ts', 'export const e = process.env.A;\n')), 0);
    }
  }, 180_000);
});

describe('only new findings block', () => {
  const OLD = "import { u } from '../app/u';\nexport const old = u;\n";
  const config = {
    ...CONFIG,
    layers: [{ ...CONFIG.layers[0], forbiddenGlobals: ['process', 'Date.now'] }, CONFIG.layers[1]],
  };
  const debt = {
    'src/domain/old.ts': OLD,
    'src/domain/env.ts': 'export const e = process.env.A;\n',
    'src/app/c1.ts': "import { c2 } from './c2';\nexport const c1 = () => c2;\n",
    'src/app/c2.ts': "import { c1 } from './c1';\nexport const c2 = () => c1;\n",
    'src/domain/types.ts': "import type { T } from '../app/u';\nexport type Z = T;\n",
  };
  function frozen() {
    const root = project(config, debt);
    const freeze = spawnSync(
      process.execPath,
      [
        path.join(runtime, 'bin/ark-check.mjs'),
        ...['--root', root, '--config', 'ark.config.json', '--update-baseline', '--contract-session'],
      ],
      { cwd: root, encoding: 'utf8' }
    );
    expect(freeze.status, freeze.stdout + freeze.stderr).toBe(0);
    expect(check(root, '--baseline').status).toBe(0);
    return root;
  }

  it('apply_patch allows an unrelated file, and an edit of each file with debt', () => {
    const root = frozen();
    for (const lines of [
      adds('src/domain/n.ts', 'export const n = 1;'),
      replaces('src/domain/old.ts', 'export const old = u;', 'export const old = u + 1;'),
      replaces('src/domain/env.ts', debt['src/domain/env.ts'], 'export const e = [process.env.A];'),
      replaces('src/app/c1.ts', 'export const c1 = () => c2;', 'export const c1 = () => [c2];'),
    ]) {
      expectRun(hook(root, patches(...lines)), 0);
    }
  }, 120_000);

  it('apply_patch denies each kind of new finding, with its file and line', () => {
    const root = frozen();
    const old = 'export const old = u;';
    for (const [lines, text] of [
      [replaces('src/domain/old.ts', old, "export * as again from '../app/u';\nexport const old = u;"), /src\/domain\/old\.ts:\d: /],
      [replaces('src/domain/types.ts', debt['src/domain/types.ts'], FORBIDDEN), /src\/domain\/types\.ts:1: /],
      [replaces('src/domain/env.ts', debt['src/domain/env.ts'], 'export const e = process.cwd();'), /src\/domain\/env\.ts:1: /],
      [
        [
          ...replaces('src/app/c2.ts', "import { c1 } from './c1';", "import { c1 } from './c3';"),
          ...adds('src/app/c3.ts', "export { c1 } from './c1';"),
        ],
        /CIRCULAR_DEPENDENCY/,
      ],
      [adds('src/domain/n.ts', 'export const n = (globalThis as any).n;'), /ANY_CAST_THRESHOLD_EXCEEDED/],
    ] as const) {
      expectRun(hook(root, patches(...lines)), 2, text);
    }
  }, 120_000);

  it('the repair envelope has what blocks, and no warning about files that the patch does not touch', () => {
    const root = frozen();
    const denied = spawnSync(
      process.execPath,
      [path.join(runtime, 'bin/ark-mcp.mjs'), '--hook', '--hook-repair', '--root', root, '--config', 'ark.config.json'],
      {
        cwd: root,
        input: JSON.stringify({ cwd: root, ...patches(...adds('src/domain/n.ts', ...FORBIDDEN.trimEnd().split('\n'))) }),
        encoding: 'utf8',
      }
    );
    expect(denied.status, denied.stderr).toBe(2);
    const line = denied.stderr.split('\n').find((text) => text.startsWith('ARK_REPAIR_JSON:'))!;
    const { diagnostics, warnings } = JSON.parse(line.slice('ARK_REPAIR_JSON:'.length));
    expect(warnings).toEqual([]);
    expect(diagnostics.map((one: { location: { file: string } }) => one.location.file)).toEqual(['src/domain/n.ts']);
  }, 120_000);

  it('the repair envelope keeps a blocking warning whose file the patch does not touch', () => {
    const root = project(
      { ...CONFIG, safety: { maxAnyCasts: 1 } },
      { 'src/app/w.ts': 'export const w = (1 as any);\n' }
    );
    const denied = spawnSync(
      process.execPath,
      [path.join(runtime, 'bin/ark-mcp.mjs'), '--hook', '--hook-repair', '--root', root, '--config', 'ark.config.json'],
      {
        cwd: root,
        input: JSON.stringify({ cwd: root, ...patches(...adds('src/domain/n.ts', 'export const n = (1 as any);')) }),
        encoding: 'utf8',
      }
    );
    expect(denied.status, denied.stderr).toBe(2);
    const line = denied.stderr.split('\n').find((text) => text.startsWith('ARK_REPAIR_JSON:'))!;
    const { diagnostics, warnings } = JSON.parse(line.slice('ARK_REPAIR_JSON:'.length));
    for (const list of [diagnostics, warnings]) {
      expect(list.map((one: { ruleId: string }) => one.ruleId)).toEqual(['ANY_CAST_THRESHOLD_EXCEEDED']);
    }
  }, 120_000);

  it('Write follows a frozen cycle: the same members pass, other members do not', () => {
    const root = project(CONFIG, {
      'src/app/a.ts': "import { b } from './b';\nexport const a = () => b;\n",
      'src/app/b.ts': "import { c } from './c';\nexport const b = () => c;\n",
      'src/app/c.ts': "import { a } from './a';\nexport const c = () => a;\n",
      'src/app/d.ts': "import { a } from './a';\nexport const d = () => a;\n",
    });
    const freeze = check(root, '--update-baseline', '--contract-session');
    expect(freeze.status, freeze.text).toBe(0);
    for (const [names, status] of [
      [['b', 'c'], 0],
      [['c'], 2],
      [['b', 'd'], 2],
    ] as const) {
      const imports = names.map((name) => `import { ${name} } from './${name}';\n`).join('');
      const source = `${imports}export const a = () => [${names.join(', ')}];\n`;
      expectRun(hook(root, writes(root, 'src/app/a.ts', source)), status);
      const before = fs.readFileSync(path.join(root, 'src/app/a.ts'), 'utf8');
      write(root, { 'src/app/a.ts': source });
      expect(check(root, '--baseline').status, source).toBe(status === 0 ? 0 : 1);
      write(root, { 'src/app/a.ts': before });
    }
  }, 120_000);

  it('Write counts a finding as ark-check --baseline does', () => {
    const root = frozen();
    for (const [file, content, status] of [
      ['src/domain/old.ts', OLD.replace('../app/u', '../app/u.js'), 0],
      ['src/domain/old.ts', OLD.replace('../app/u', '@/app/u'), 0],
      ['src/domain/old.ts', `${OLD}export * as again from '../app/u';\n`, 2],
      ['src/domain/old.ts', "import { v } from '../app/v';\nexport const old = v;\n", 2],
      ['src/domain/types.ts', FORBIDDEN, 2],
      ['src/domain/env.ts', 'export const e = process.cwd();\n', 2],
    ] as const) {
      const before = fs.readFileSync(path.join(root, file), 'utf8');
      expect(hook(root, writes(root, file, content)).status, content).toBe(status);
      if (file === 'src/domain/types.ts') continue;
      write(root, { [file]: content });
      expect(check(root, '--baseline').status, content).toBe(status === 0 ? 0 : 1);
      write(root, { [file]: before });
    }
  }, 180_000);
});

describe('a file that cannot be judged blocks only the change that makes it so', () => {
  const CONFLICT =
    'export const limit =\n<<<<<<< HEAD\n  10;\n=======\n  20;\n>>>>>>> feature\n';
  const repair = replaces('src/app/limit.ts', CONFLICT, 'export const limit = 10;');

  it('lets a patch repair, delete or ignore a file with conflict markers', () => {
    const root = project(CONFIG, { 'src/app/limit.ts': CONFLICT });
    expect(check(root).status).toBe(0);
    expectRun(hook(root, patches(...repair)), 0);
    expectRun(hook(root, patches('*** Delete File: src/app/limit.ts')), 0);
    const other = hook(root, patches(...adds('src/app/n.ts', 'export const n = 1;')));
    expectRun(other, 0, /not judged in full.*src\/app\/limit\.ts/);
    const still = hook(root, patches(...replaces('src/app/limit.ts', '  20;', '  21;')));
    expectRun(still, 2, /src\/app\/limit\.ts[\s\S]*Next: Resolve PARSE_FAILURE[\s\S]*\[PARSE_FAILURE\]/);
    expectRun(hook(root, patches(...adds('src/domain/x.ts', FORBIDDEN))), 2, DENIED);
    expectRun(
      hook(root, patches(...adds('src/app/q.ts', 'export const q = ;'))),
      2,
      /src\/app\/q\.ts[\s\S]*\[PARSE_FAILURE\]/
    );
  }, 120_000);

  it('does the same for a tsconfig with a missing base, also in the preflight command', () => {
    const root = project(
      {
        ...CONFIG,
        include: ['src', 'packages'],
        layers: [...CONFIG.layers, { name: 'Web', patterns: ['packages/*/src/**'], allowEmpty: true }],
      },
      {
        'packages/web/tsconfig.json': '{"extends":"./.generated/tsconfig.json"}',
        'packages/web/src/m.ts': 'export const m = 1;\n',
      }
    );
    const patch = patches(...adds('src/app/n.ts', 'export const n = 1;'));
    expectRun(hook(root, patch), 0, /not judged in full.*packages\/web\/tsconfig\.json/);
    write(root, { 'changes.json': '[{"path":"src/app/n.ts","content":"export const n = 1;\\n"}]' });
    const preflight = () => {
      const { status, stdout, stderr } = spawnSync(
        process.execPath,
        [path.join(runtime, 'bin/ark.mjs'), 'preflight', '--root', root, '--changes', 'changes.json'],
        { cwd: root, encoding: 'utf8' }
      );
      return { status, stderr: stdout + stderr };
    };
    expectRun(preflight(), 0, /passed for 1 change[\s\S]*not judged in full.*packages\/web/);
    write(root, { 'changes.json': '[{"path":"packages/web/src/n.ts","content":"export const n = 1;\\n"}]' });
    fs.rmSync(path.join(root, 'packages/web/src/m.ts'));
    expectRun(preflight(), 1, /rejected 1 finding[\s\S]*TSCONFIG_PARSE_FAILURE packages\/web\/tsconfig\.json/);
  }, 120_000);
});

describe('session context', () => {
  function context(root: string, config: string) {
    const run = spawnSync(
      process.execPath,
      [path.join(runtime, 'bin/ark-mcp.mjs'), '--session-context', '--root', root, '--config', config],
      { cwd: root, encoding: 'utf8' }
    );
    expect(run.status, run.stderr).toBe(0);
    const command = /After edits run: .*?ark-check (.*)/.exec(run.stdout)?.[1] ?? '';
    return { text: run.stdout, args: command.match(/"[^"]+"|\S+/g)!.map((arg) => arg.replaceAll('"', '')) };
  }

  it('prints a check command that passes on the frozen tree, with the config of the run', () => {
    const root = project(CONFIG, { 'src/domain/old.ts': FORBIDDEN });
    expect(context(root, 'ark.config.json').args).not.toContain('--baseline');
    write(root, {
      'my gate.json': JSON.stringify(CONFIG),
      '.ark-baseline.json': JSON.stringify({ violations: ['LAYER_IMPORT_VIOLATION|src/domain/old.ts|Domain|App|src/app/u.ts'] }),
    });
    const { args, text } = context(root, path.join(root, 'my gate.json'));
    expect(text).not.toContain('ark.config.json');
    expect(args.slice(0, 4)).toEqual(['--root', '.', '--config', 'my gate.json']);
    const run = spawnSync(process.execPath, [path.join(runtime, 'bin/ark-check.mjs'), ...args], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(run.status, run.stdout + run.stderr).toBe(0);
  }, 60_000);
});

describe('extra planes see the same facts as ark-check', () => {
  const config = {
    schemaVersion: '1.3',
    include: ['src'],
    layers: [
      { name: 'Domain', patterns: ['src/domain/**'], intentPrefixes: ['Domain.'] },
      { name: 'Services', patterns: ['src/services/**'] },
      { name: 'Root', patterns: ['src/root/**'] },
    ],
    rules: [],
    arkRun: { mode: 'enforced', compositionRoots: ['src/root/main.ts'], managedLayers: ['Services'] },
    arkOrder: {
      mode: 'enforced',
      planeRoots: ['src/root/plane.ts'],
      xiKeys: ['mode'],
      managedLayers: ['Services'],
    },
  };
  const files = {
    'src/services/billing.ts': 'export class BillingService { run() { return 1; } }\n',
    'src/services/index.ts': "export * from './billing';\n",
    'src/root/main.ts':
      "import { createArkKernel } from 'arkgate/runtime';\nexport const kernel = createArkKernel({} as never);\n",
    'src/root/plane.ts':
      "import { createOrderPlane } from 'arkgate/order';\nexport const plane = createOrderPlane({} as never);\n",
  };

  it('gives one verdict for each import form', () => {
    const root = project(config, {
      ...files,
      'src/services/ns.ts': "export * as billing from './billing';\n",
      'src/services/default.ts': "export { BillingService as default } from './billing';\n",
      'src/services/models.ts':
        "import { BillingService } from './billing';\nexport const models = { BillingService };\n",
      'src/services/lib.ts': "export * as pg from 'pg';\n",
      'node_modules/pg/package.json': '{ "name": "pg", "types": "index.d.ts" }\n',
      'node_modules/pg/index.d.ts': 'export declare class Pool {}\nexport declare class BillingService {}\n',
    });
    fs.rmSync(path.join(root, 'src/app'), { recursive: true });
    const clean = check(root);
    expect(clean.status, clean.text).toBe(0);
    for (const [file, source, denied] of [
      ['src/services/x.ts', "import { type EventEmitter } from 'node:events';\nexport type E = EventEmitter;\n", false],
      ['src/domain/x.ts', "export let x: import('arkgate/runtime').ArkKernel;\n", false],
      ['src/services/x.ts', "import { Pool } from 'pg';\nexport const x = new Pool();\n", false],
      // The class name of the project, for another class.
      ['src/services/x.ts', "import { BillingService } from 'pg';\nexport const x = new BillingService();\n", false],
      ['src/services/x.ts', "import * as pg from 'pg';\nexport const x = new pg.BillingService();\n", false],
      ['src/services/x.ts', 'class BillingService {}\nexport const x = new BillingService();\n', false],
      ['src/services/x.ts', 'export const x = (BillingService: any) => new BillingService();\n', false],
      ['src/services/x.ts', "import { BillingService as Pg } from 'pg';\nexport const x = new Pg();\n", false],
      ['src/services/x.ts', "import * as pg from 'pg';\nconst { BillingService } = pg;\nexport const x = new BillingService();\n", false],
      ['src/services/x.ts', "import { pg } from './lib';\nexport const x = new pg.Pool();\n", false],
      // Each name that a module of the project gives to its class.
      ['src/services/x.ts', "import { billing } from './ns';\nexport const x = new billing.BillingService();\n", true],
      ['src/services/x.ts', "import * as all from './ns';\nexport const x = new all.billing.BillingService();\n", true],
      ['src/services/x.ts', "import BillingService from './default';\nexport const x = new BillingService();\n", true],
      ['src/services/x.ts', "import { models } from './models';\nexport const x = new models.BillingService();\n", true],
      ['src/services/x.ts', "import * as all from './index';\nconst { BillingService } = all;\nexport const x = new BillingService();\n", true],
      ['src/services/x.ts', "import { BillingService as B } from './index';\nexport const x = new B();\n", true],
      ['src/services/x.ts', "import 'events';\nexport const x = 1;\n", true],
      ['src/services/x.ts', "import * as s from './billing';\nexport const x = new s.BillingService();\n", true],
      ['src/services/x.ts', "import { BillingService } from './billing';\nexport const x = new BillingService();\n", true],
      ['src/domain/x.ts', 'export const x = async () => await import(`arkgate/order`);\n', true],
    ] as const) {
      const run = hook(root, writes(root, file, source));
      expect(run.status, `${source}${run.stderr}`).toBe(denied ? 2 : 0);
      const patched = hook(root, patches(...adds(file, source)));
      expect(patched.status, `${source}${patched.stderr}`).toBe(denied ? 2 : 0);
      write(root, { [file]: source });
      const after = check(root);
      fs.rmSync(path.join(root, file));
      expect(after.status, `${source}${after.text}`).toBe(denied ? 1 : 0);
    }
  }, 180_000);

  it('ark-check follows the re-exports of a module that a file loads at run time', () => {
    const root = project(config, files);
    fs.rmSync(path.join(root, 'src/app'), { recursive: true });
    write(root, {
      'src/services/x.ts':
        "export const x = async () => {\n  const { BillingService } = await import('./index');\n  return new BillingService();\n};\n",
    });
    expect(check(root).text).toMatch(/ARKRUN_DIRECT_NEW/);
  }, 60_000);

  it('denies a class of a workspace package that nobody built yet', () => {
    const root = project(
      {
        ...config,
        include: ['packages'],
        layers: [
          { name: 'Domain', patterns: ['packages/domain/**'] },
          { name: 'Services', patterns: ['packages/app/**'] },
        ],
        arkRun: { mode: 'enforced', compositionRoots: ['packages/app/main.ts'], managedLayers: ['Services'] },
        arkOrder: undefined,
      },
      {
        'packages/app/main.ts': files['src/root/main.ts'],
        'packages/domain/package.json': '{ "name": "@acme/domain", "main": "dist/index.js" }\n',
        'packages/domain/src/order.ts': 'export class Order { run() { return 1; } }\n',
      }
    );
    fs.mkdirSync(path.join(root, 'node_modules/@acme'), { recursive: true });
    fs.symlinkSync('../../packages/domain', path.join(root, 'node_modules/@acme/domain'));
    const source = "import { Order } from '@acme/domain';\nexport const x = new Order();\n";
    expect(check(root).status).toBe(0);
    expect(hook(root, writes(root, 'packages/app/x.ts', source)).status).toBe(2);
    expect(hook(root, patches(...adds('packages/app/x.ts', source))).status).toBe(2);
    write(root, { 'packages/app/x.ts': source });
    expect(check(root).text).toMatch(/ARKRUN_DIRECT_NEW/);
  }, 60_000);

  it('counts the new file in the classification floor', () => {
    const arkRules = {
      ...CONFIG,
      schemaVersion: '1.3',
      arkRules: { Domain: 'arkrules/domain.rules.json' },
    };
    const rules = JSON.stringify({
      schemaVersion: '1.0',
      layer: 'Domain',
      structure: [{ id: 'D-1', sensor: 'aggregate-private-state', mode: 'enforced' }],
      invariants: [],
    });
    const source = 'export class Order { public total = 0; add(n: number) { this.total += n; } }\n';
    const root = project(arkRules, { 'arkrules/domain.rules.json': rules });
    for (const orphans of [0, 2]) {
      fs.rmSync(path.join(root, 'src'), { recursive: true });
      for (let index = 0; index < orphans; index += 1) {
        write(root, { [`src/none/o${index}.ts`]: 'export {};\n', 'src/domain/a.ts': 'export {};\n' });
      }
      expectRun(hook(root, writes(root, 'src/domain/b.ts', source)), 2, /ARKRULE_STRUCTURE/);
      write(root, { 'src/domain/b.ts': source });
      expect(check(root).text).toMatch(/ARKRULE_STRUCTURE/);
    }
  }, 120_000);
});
