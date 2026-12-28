/**
 * What the write gate judges must be what the host writes: the same file, the same text,
 * the same import targets, however the payload spells them and however long the server runs.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  requestResidentHook,
  RESIDENT_HOOK_PROTOCOL_VERSION,
  residentHookEndpoint,
} from '../../../bin/lib/resident-hook.mjs';
import { withDistLock } from '../../helpers/distLock';
import { ensureBuiltDist } from '../../helpers/ensureDist';
import { prepareMcpRuntimeCopy } from '../../helpers/mcpRuntime';

const repo = process.cwd();
let runtime: string;
let mcpBin: string;
let checkBin: string;
const posix = process.platform !== 'win32';
const temporary: string[] = [];
const children: ChildProcess[] = [];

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

function write(root: string, files: Record<string, string>) {
  for (const [relative, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    fs.writeFileSync(path.join(root, relative), content);
  }
}

function temporaryDirectory() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-gate-inputs-'));
  temporary.push(directory);
  return directory;
}

function project(config: object = CONFIG, files: Record<string, string> = {}) {
  const root = temporaryDirectory();
  write(root, {
    'package.json': '{"name":"gate-inputs","private":true}',
    'ark.config.json': JSON.stringify(config),
    'src/domain/a.ts': 'export const a = 1;\n',
    'src/app/u.ts': 'export const u = 1;\n',
    ...files,
  });
  return root;
}

function hook(root: string, payload: object, { cwd = root, env = {} as Record<string, string> } = {}) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [mcpBin, '--hook', '--root', root, '--config', 'ark.config.json'],
    { cwd, input: JSON.stringify(payload), encoding: 'utf8', env: { ...process.env, ...env } }
  );
  return { status, stdout, stderr };
}

const writePayload = (file: string, content: string, extra = {}) => ({
  ...extra,
  tool_name: 'Write',
  tool_input: { file_path: file, content },
});
const patchPayload = (lines: string[], extra = {}) => ({
  ...extra,
  tool_name: 'apply_patch',
  tool_input: { command: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n') },
});
const added = (content: string) => content.trimEnd().split('\n').map((line) => `+${line}`);

function server(root: string, env: Record<string, string> = {}) {
  const child = spawn(process.execPath, [mcpBin, '--root', root, '--config', 'ark.config.json'], {
    env: { ...process.env, ARK_RESIDENT_HOOK: '', ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  children.push(child);
  let stderr = '';
  child.stderr!.on('data', (chunk) => (stderr += chunk));
  const lines = readline.createInterface({ input: child.stdout! })[Symbol.asyncIterator]();
  let id = 0;
  const send = (method: string, params: object = {}) =>
    child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: (id += 1), method, params })}\n`);
  return {
    child,
    send,
    stderr: () => stderr,
    exit: new Promise<{ code: number | null; signal: string | null }>((resolve) =>
      child.once('exit', (code, signal) => resolve({ code, signal }))
    ),
    async call(name: string, args: object) {
      send('tools/call', { name, arguments: args });
      return JSON.parse((await lines.next()).value).result;
    },
  };
}

// A copy: another test file may build dist/ again while these servers run.
beforeAll(() => {
  ensureBuiltDist();
  runtime = withDistLock(() => prepareMcpRuntimeCopy(repo));
  mcpBin = path.join(runtime, 'bin', 'ark-mcp.mjs');
  checkBin = path.join(runtime, 'bin', 'ark-check.mjs');
}, 180_000);
afterAll(() => fs.rmSync(runtime, { recursive: true, force: true }));
afterEach(() => {
  for (const child of children.splice(0)) child.kill('SIGKILL');
  for (const directory of temporary.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

describe('relative targets belong to the session directory', () => {
  it('denies the forbidden edge from a subdirectory session and from another process directory', () => {
    const root = project(CONFIG, { 'src/app/v.ts': 'export {};\n' });
    const cwd = path.join(root, 'src');
    const elsewhere = temporaryDirectory();
    for (const run of [
      hook(root, writePayload('domain/x.ts', FORBIDDEN, { cwd })),
      hook(root, writePayload('src/domain/x.ts', FORBIDDEN, { cwd: root }), { cwd: elsewhere }),
      hook(root, patchPayload(['*** Add File: domain/x.ts', ...added(FORBIDDEN)], { cwd })),
      // No `cwd` in the payload: the directory of the hook, if that is in the project.
      hook(root, patchPayload(['*** Add File: domain/x.ts', ...added(FORBIDDEN)]), { cwd }),
      hook(root, patchPayload(['*** Add File: src/domain/x.ts', ...added(FORBIDDEN)]), { cwd: elsewhere }),
      hook(root, writePayload('src/domain/x.ts', FORBIDDEN), { cwd: elsewhere }),
      hook(
        root,
        patchPayload(
          ['*** Update File: app/u.ts', '*** Move to: domain/u.ts', '@@', "+import '../app/v';", ' export const u = 1;'],
          { cwd }
        )
      ),
    ]) {
      expect(run.status, run.stderr).toBe(2);
      expect(run.stderr).toMatch(DENIED);
    }
    expect(hook(root, writePayload('domain/x.ts', 'export const x = 1;\n', { cwd })).status).toBe(0);
  }, 120_000);

  it('edits the file of the session directory, and guards the law file from there', () => {
    const root = project();
    const cwd = path.join(root, 'src/domain');
    const edit = (file: string, oldString: string, newString: string) => ({
      cwd,
      tool_name: 'Edit',
      tool_input: { file_path: file, old_string: oldString, new_string: newString },
    });
    const denied = hook(root, edit('a.ts', 'export const a = 1;', "export { u } from '../app/u';"));
    expect(denied.status, denied.stderr).toBe(2);
    const law = hook(root, edit('../../ark.config.json', '"allowed":false', '"allowed":true'));
    expect(law.stderr).toMatch(/POLICY_WEAKENING_BLOCKED/);
  }, 120_000);

  it('fails closed for a relative source write when the gate cannot run', () => {
    const root = project();
    fs.writeFileSync(path.join(root, 'ark.config.json'), '{ broken');
    const cwd = path.join(root, 'src');
    const denied = hook(root, writePayload('../src/domain/x.ts', FORBIDDEN, { cwd }));
    expect(denied.status).toBe(2);
    expect(denied.stderr).toMatch(/src\/domain\/x\.ts.*could not run/);
  }, 60_000);
});

describe('an edit is judged as the host applies it', () => {
  const CRLF = 'export const a = 1;\r\nexport const b = 2;\r\n';
  const from = 'export const a = 1;\nexport const b = 2;';

  it('denies a multi-line edit of a CRLF file', () => {
    const root = project(CONFIG, { 'src/domain/crlf.ts': CRLF });
    const file_path = path.join(root, 'src/domain/crlf.ts');
    const to = `${FORBIDDEN}${from}`;
    for (const payload of [
      { tool_name: 'Edit', tool_input: { file_path, old_string: from, new_string: to } },
      {
        tool_name: 'MultiEdit',
        tool_input: {
          file_path,
          edits: [
            { old_string: 'a = 1;\r\nexport', new_string: 'a = 3;\r\nexport' },
            { old_string: 'a = 3;\nexport', new_string: "a = 3;\nimport { u } from '../app/u';\nexport" },
          ],
        },
      },
    ]) {
      const run = hook(root, payload);
      expect(run.status, run.stderr).toBe(2);
      expect(run.stderr).toMatch(DENIED);
    }
  }, 60_000);

  it('says that it did not judge an edit whose old_string is missing', () => {
    const root = project();
    const run = hook(root, {
      tool_name: 'Edit',
      tool_input: {
        file_path: path.join(root, 'src/domain/a.ts'),
        old_string: 'not there',
        new_string: FORBIDDEN,
      },
    });
    expect(run.status).toBe(0);
    expect(run.stderr).toMatch(/old_string is not in the current file.*was not judged here/);
  }, 60_000);
});

describe('one file does not turn the gate off for the rest of a patch', () => {
  it('judges the governed writes next to a file outside the root and over an existing file', () => {
    const root = project();
    const outside = path.join(temporaryDirectory(), 'note.md');
    const forbidden = ['*** Add File: src/domain/x.ts', ...added(FORBIDDEN)];
    for (const lines of [
      [`*** Add File: ${outside}`, '+hello', ...forbidden],
      ['*** Add File: src/domain/a.ts', ...added(FORBIDDEN)],
    ]) {
      const run = hook(root, patchPayload(lines));
      expect(run.status, run.stderr).toBe(2);
      expect(run.stderr).toMatch(DENIED);
    }
    const clean = hook(root, patchPayload([`*** Add File: ${outside}`, '+hello']));
    expect(clean).toMatchObject({ status: 0, stderr: '' });
  }, 60_000);

  it('judges a file of another Ark project by the contract of that project', () => {
    const other = path.join(project(), 'src/domain/x.ts');
    const run = hook(project(), patchPayload(['*** Add File: src/domain/y.ts', '+export {};']));
    expect(run).toMatchObject({ status: 0, stderr: '' });
    const root = project();
    const mixed = hook(
      root,
      patchPayload([
        `*** Add File: ${path.join(root, 'src/domain/y.ts')}`,
        '+export {};',
        `*** Add File: ${other}`,
        ...added(FORBIDDEN),
      ])
    );
    expect(mixed.status, mixed.stderr).toBe(2);
    expect(mixed.stderr).toMatch(DENIED);
    // Without a payload `cwd`, the path starts in the hook directory, not in the nested root.
    write(root, {
      'packages/w/ark.config.json': JSON.stringify(CONFIG),
      'packages/w/src/app/u.ts': 'export const u = 1;\n',
    });
    const nested = ['*** Add File: packages/w/src/domain/x.ts', ...added(FORBIDDEN)];
    expect(hook(root, patchPayload(nested)).stderr).toMatch(DENIED);
  }, 60_000);
});

describe('stdin that is not ready or not plain', () => {
  it('accepts a payload that starts with a byte order mark', () => {
    const root = project();
    const input = `\uFEFF${JSON.stringify(writePayload(path.join(root, 'src/domain/x.ts'), FORBIDDEN))}`;
    const run = spawnSync(process.execPath, [mcpBin, '--hook', '--root', root], {
      input,
      encoding: 'utf8',
    });
    expect(run.status, run.stderr).toBe(2);
    expect(run.stderr).toMatch(DENIED);
  }, 60_000);

  it.skipIf(!posix)('waits for a payload that arrives in parts on a non-blocking pipe', async () => {
    const root = project();
    const args = [mcpBin, '--hook', '--root', root];
    // Opening process.stdin sets O_NONBLOCK on the pipe that the hook shares with this parent.
    const parent = spawn(
      process.execPath,
      [
        '-e',
        `const c = require('child_process').spawn(process.execPath, ${JSON.stringify(args)}, { stdio: 'inherit' });
         process.stdin; c.on('exit', (code) => process.exit(code));`,
      ],
      { stdio: ['pipe', 'ignore', 'pipe'] }
    );
    children.push(parent);
    let stderr = '';
    parent.stderr.on('data', (chunk) => (stderr += chunk));
    const exit = new Promise((resolve) => parent.once('exit', resolve));
    // A two-byte character split between the parts must survive.
    const content = `${FORBIDDEN}// ${'é'.repeat(3000)}\n`;
    const payload = Buffer.from(
      JSON.stringify(writePayload(path.join(root, 'src/domain/x.ts'), content))
    );
    const half = payload.indexOf('é') + 1;
    await new Promise((resolve) => setTimeout(resolve, 1500));
    parent.stdin.write(payload.subarray(0, half));
    await new Promise((resolve) => setTimeout(resolve, 1000));
    parent.stdin.end(payload.subarray(half));
    expect(await exit, stderr).toBe(2);
    expect(stderr).toMatch(DENIED);
  }, 60_000);
});

describe('NodeNext specifiers name the emitted file', () => {
  const layers = [
    { name: 'Domain', patterns: ['src/**/*.entity.ts'] },
    { name: 'Ui', patterns: ['src/**/*.view.ts'] },
    { name: 'Secret', patterns: ['src/shared/secret.ts'] },
    { name: 'Bag', patterns: ['src/bag/**'] },
    { name: 'Allowed', patterns: ['src/bag/ok.ts'] },
  ];
  const config = {
    ...CONFIG,
    layers,
    rules: ['Ui', 'Secret', 'Bag'].map((to) => ({ from: 'Domain', to, allowed: false })),
  };

  it('gives the verdict of ark-check for `.js` specifiers', () => {
    const root = project(config, {
      'tsconfig.json': '{"compilerOptions":{"module":"NodeNext","moduleResolution":"NodeNext"}}',
      'src/user/user.view.ts': 'export const v = 1;\n',
      'src/shared/secret.ts': 'export const v = 1;\n',
      'src/bag/ok.ts': 'export const v = 1;\n',
    });
    fs.rmSync(path.join(root, 'src/domain'), { recursive: true });
    fs.rmSync(path.join(root, 'src/app'), { recursive: true });
    const file = path.join(root, 'src/user/user.entity.ts');
    for (const [specifier, denied] of [
      ['./user.view.js', true],
      ['../shared/secret.js', true],
      ['../bag/ok.js', false],
    ] as const) {
      const source = `import { v } from '${specifier}';\nexport const x = v;\n`;
      fs.rmSync(file, { force: true });
      const run = hook(root, writePayload(file, source));
      expect(run.status, `${specifier}: ${run.stderr}`).toBe(denied ? 2 : 0);
      fs.writeFileSync(file, source);
      const check = spawnSync(
        process.execPath,
        [checkBin, '--root', root, '--config', 'ark.config.json', '--no-cache'],
        { encoding: 'utf8' }
      );
      expect(check.status, `${specifier}: ${check.stdout}`).toBe(denied ? 1 : 0);
    }
  }, 120_000);
});

describe.skipIf(!posix)('a link does not move code to another layer', () => {
  it('judges a write through a link by the layer of the real path', () => {
    const root = project(CONFIG, { 'src/domain/pricing/p.ts': 'export const p = 1;\n' });
    fs.symlinkSync('../domain/pricing', path.join(root, 'src/app/pricing'));
    const run = hook(
      root,
      writePayload(path.join(root, 'src/app/pricing/x.ts'), "export { u } from '../../app/u';\n")
    );
    expect(run.status, run.stderr).toBe(2);
    expect(run.stderr).toMatch(DENIED);
  }, 60_000);
});

describe.skipIf(!posix)('a file that the contract governs only through a link', () => {
  const linked = () => {
    const root = project(
      {
        ...CONFIG,
        layers: [CONFIG.layers[1], { name: 'Shared', patterns: ['src/shared/**'] }],
        rules: [{ from: 'Shared', to: 'App', allowed: false }],
      },
      {
        'common/ok.ts': 'export const ok = 1;\n',
        'tools/t.ts': 'export const t = 1;\n',
        'tsconfig.json': '{"compilerOptions":{"paths":{"@app/*":["./src/app/*"]}}}',
      }
    );
    fs.rmSync(path.join(root, 'src/domain'), { recursive: true });
    fs.symlinkSync('../common', path.join(root, 'src/shared'));
    return root;
  };
  const source = "import { u } from '@app/u';\nexport const x = u;\n";
  const denied = /src\/shared\/(x|ok)\.ts[\s\S]*LAYER_IMPORT_VIOLATION/;

  it('has one verdict for the real path and the path of the link', async () => {
    const root = linked();
    for (const payload of [
      writePayload(path.join(root, 'common/x.ts'), source),
      writePayload(path.join(root, 'common/ok.ts'), source),
      patchPayload(['*** Add File: common/x.ts', ...added(source)], { cwd: root }),
    ]) {
      const run = hook(root, payload);
      expect(run.status, run.stderr).toBe(2);
      expect(run.stderr).toMatch(denied);
    }
    for (const file of ['common/x.test.ts', 'tools/x.ts']) {
      expect(hook(root, writePayload(path.join(root, file), source)).status, file).toBe(0);
    }
    const { call } = server(root);
    const answer = await call('validate_code', { filePath: 'common/x.ts', source });
    expect(answer.structuredContent.lexicalValid).toBe(false);
  }, 120_000);

  it('does not stop a write outside the scope when another link leaves the project', () => {
    const root = linked();
    fs.symlinkSync(temporaryDirectory(), path.join(root, 'src/app/outside'));
    expect(hook(root, writePayload(path.join(root, 'tools/x.ts'), source)).status).toBe(0);
  }, 60_000);
});

describe('a long-lived server follows the project', () => {
  const ALIASED = "import { u } from '@app/u';\nexport const x = u;\n";
  const TSCONFIG = '{"compilerOptions":{"baseUrl":".","paths":{"@app/*":["src/app/*"]}}}';

  it('resolves new tsconfig aliases in validate_code and ark_prepare_write', async () => {
    const root = project();
    const { call } = server(root);
    const args = { filePath: 'src/domain/x.ts', source: ALIASED };
    expect((await call('validate_code', args)).structuredContent.lexicalValid).toBe(true);
    write(root, { 'tsconfig.json': TSCONFIG });
    expect((await call('validate_code', args)).structuredContent).toMatchObject({
      lexicalValid: false,
      diagnostics: [{ ruleId: 'LAYER_IMPORT_VIOLATION' }],
    });
    expect((await call('ark_prepare_write', args)).isError).toBe(true);
    write(root, { 'tsconfig.json': '{"extends":"./base.json"}' });
    expect((await call('validate_code', args)).structuredContent.lexicalValid).toBe(true);
    write(root, { 'base.json': TSCONFIG });
    expect((await call('validate_code', args)).structuredContent.lexicalValid).toBe(false);
  }, 60_000);

  it.skipIf(!posix)('judges one file under each absolute spelling of the root', async () => {
    const root = project();
    const link = path.join(temporaryDirectory(), 'checkout');
    fs.symlinkSync(root, link);
    for (const served of [root, link]) {
      const { call } = server(served);
      for (const base of [root, fs.realpathSync(root), link]) {
        const args = { filePath: path.join(base, 'src/domain/x.ts'), source: FORBIDDEN };
        expect((await call('validate_code', args)).structuredContent.lexicalValid, base).toBe(false);
        expect((await call('ark_prepare_write', args)).isError, base).toBe(true);
        const place = JSON.parse((await call('ark_place', args)).content[0].text);
        expect(place).toMatchObject({ filePath: 'src/domain/x.ts', layer: 'Domain' });
      }
    }
  }, 60_000);

  it('gives no finding, and no clean proof, for a file that the scan skips', async () => {
    const { call } = server(project());
    const args = { filePath: 'src/domain/x.test.ts', source: FORBIDDEN };
    expect((await call('validate_code', args)).structuredContent).toMatchObject({
      valid: false,
      lexicalValid: true,
      completenessReasons: [{ code: 'FILE_OUT_OF_SCOPE' }],
      diagnostics: [],
    });
    expect(JSON.parse((await call('ark_prepare_write', args)).content[0].text)).toMatchObject({
      lexicalValid: true,
      violations: [],
    });
    const asked = await call('validate_code', { ...args, layer: 'Domain' });
    expect(asked.structuredContent.lexicalValid).toBe(false);
  }, 60_000);

  function resident(root: string, ...extra: string[]) {
    const child = spawn(process.execPath, [mcpBin, '--root', root, ...extra], {
      env: { ...process.env, ARK_RESIDENT_HOOK: '1' },
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    children.push(child);
    const tsconfig = extra[1];
    const { socket } = residentHookEndpoint({
      root,
      config: 'ark.config.json',
      tsconfig,
      launcher: mcpBin,
    });
    return async (payload: object) => {
      for (let attempt = 0; ; attempt += 1) {
        const answer = await requestResidentHook({
          socket,
          timeoutMs: 30_000,
          request: {
            protocolVersion: RESIDENT_HOOK_PROTOCOL_VERSION,
            kind: 'hook',
            root,
            config: 'ark.config.json',
            manifest: null,
            tsconfig: tsconfig ?? null,
            payload,
          },
        });
        if (answer || attempt === 300) return answer;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    };
  }

  it('stays warm, with the one-shot verdict, after a tsconfig or package.json change', async () => {
    const root = project();
    const ask = resident(root);
    const payload = writePayload(path.join(root, 'src/domain/x.ts'), ALIASED);
    expect(await ask(payload)).toMatchObject({ fallback: false, status: 0 });
    write(root, { 'tsconfig.json': TSCONFIG });
    expect(await ask(payload)).toMatchObject({ fallback: false, status: 2 });
    write(root, { 'package.json': '{"name":"renamed","private":true}' });
    expect(await ask(payload)).toMatchObject({ fallback: false, status: 2 });
  }, 60_000);

  it('follows the explicit tsconfig, not the default one next to it', async () => {
    const root = project(CONFIG, { 'other.json': '{}', 'tsconfig.json': '{}' });
    const ask = resident(root, '--tsconfig', 'other.json');
    const payload = writePayload(path.join(root, 'src/domain/x.ts'), ALIASED);
    expect(await ask(payload)).toMatchObject({ fallback: false, status: 0 });
    write(root, { 'tsconfig.json': TSCONFIG });
    expect(await ask(payload)).toMatchObject({ fallback: false, status: 0 });
    write(root, { 'other.json': TSCONFIG });
    expect(await ask(payload)).toMatchObject({ fallback: false, status: 2 });
  }, 60_000);

  it('gives the endpoint to a current server when its contract is stale', async () => {
    const root = project();
    const payload = writePayload(path.join(root, 'src/domain/x.ts'), FORBIDDEN);
    const ask = resident(root);
    expect(await ask(payload)).toMatchObject({ fallback: false, status: 2 });
    write(root, { 'ark.config.json': JSON.stringify({ ...CONFIG, rules: [] }) });
    const standby = server(root, { ARK_RESIDENT_HOOK: '1' });
    await standby.call('ark_manifest', {});
    expect(await ask(payload)).toMatchObject({ fallback: true });
    await expect
      .poll(() => ask(payload), { timeout: 30_000 })
      .toMatchObject({ fallback: false, status: 0 });
  }, 60_000);

  it.skipIf(!posix)('matches the allowlist and relative targets like the one-shot hook', async () => {
    const config = { ...CONFIG, dynamicImportAllowlist: ['src/app/plug.ts'] };
    const real = project(config);
    const link = path.join(temporaryDirectory(), 'checkout');
    fs.symlinkSync(real, link);
    const ask = resident(link);
    const dynamic = 'export const load = (name: string) => import(name);\n';
    const env = { ARK_RESIDENT_HOOK: '1' };
    for (const [payload, status] of [
      [writePayload(path.join(link, 'src/app/plug.ts'), dynamic), 0],
      [writePayload(path.join(link, 'src/app/other.ts'), dynamic), 2],
      [writePayload('src/domain/x.ts', FORBIDDEN), 2],
    ] as const) {
      await ask(payload);
      const cold = hook(link, payload);
      expect(cold.status, cold.stderr).toBe(status);
      expect(hook(link, payload, { env })).toEqual(cold);
    }
  }, 120_000);
});

describe.skipIf(!posix)('ark-check children of a server that ends', () => {
  /** A project whose TypeScript records the scan process and then keeps it busy. */
  function slowProject(busyMs: number) {
    const root = project();
    const pidFile = path.join(root, 'scan-pid');
    write(root, {
      'node_modules/typescript/package.json': '{"name":"typescript","version":"0.0.0","main":"i.js"}',
      'node_modules/typescript/i.js': `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${busyMs});`,
    });
    const scan = async () => {
      await expect.poll(() => fs.existsSync(pidFile), { timeout: 30_000 }).toBe(true);
      return Number(fs.readFileSync(pidFile, 'utf8'));
    };
    return { root, scan };
  }
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  it('stop with it on a signal', async () => {
    const { root, scan } = slowProject(50_000);
    const { child, send, exit } = server(root);
    send('tools/call', { name: 'ark_check', arguments: {} });
    const pid = await scan();
    child.kill('SIGTERM');
    expect(await exit).toEqual({ code: null, signal: 'SIGTERM' });
    await expect.poll(() => alive(pid), { timeout: 5_000 }).toBe(false);
  }, 60_000);

  it('ends without a stack trace when nobody reads the answer', async () => {
    const { root, scan } = slowProject(500);
    const { child, send, exit, stderr } = server(root);
    send('tools/call', { name: 'ark_check', arguments: {} });
    await scan();
    child.stdin!.end();
    child.stdout!.destroy();
    expect(await exit).toEqual({ code: 0, signal: null });
    expect(stderr()).not.toMatch(/EPIPE/);
  }, 60_000);

  it('still answers a client that closed stdin', async () => {
    const { root } = slowProject(500);
    const { child, call } = server(root);
    const answer = call('ark_check', {});
    child.stdin!.end();
    expect((await answer).structuredContent.verdict).toBeDefined();
  }, 60_000);
});
