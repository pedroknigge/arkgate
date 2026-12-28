/**
 * The write hook, the session context and the MCP server load and read only what the
 * request in front of them needs, with unchanged verdicts.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadEffectiveArkRulesFromDisk } from '../../../bin/lib/effective-contract-load.mjs';
import { ensureBuiltDist } from '../../helpers/ensureDist';
import { prepareMcpRuntimeCopy } from '../../helpers/mcpRuntime';

const repo = process.cwd();
const mcpBin = path.join(repo, 'bin', 'ark-mcp.mjs');
const checkBin = path.join(repo, 'bin', 'ark-check.mjs');
const temporary: string[] = [];

const CONFIG = {
  schemaVersion: '1.3',
  include: ['src'],
  layers: [
    { name: 'DomainModel', patterns: ['src/domain/**'], forbiddenGlobals: ['fetch'] },
    { name: 'Infrastructure', patterns: ['src/infra/**'] },
  ],
  rules: [{ from: 'DomainModel', to: 'Infrastructure', allowed: false }],
};
const STRUCTURE_RULE = JSON.stringify({
  schemaVersion: '1.0',
  layer: 'DomainModel',
  structure: [{ id: 'DM-PRIV-1', sensor: 'aggregate-private-state', mode: 'enforced' }],
  invariants: [],
});
const PUBLIC_STATE = 'export class Order { public total = 0; add(n: number) { this.total += n; } }\n';

function temporaryDirectory(prefix: string) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temporary.push(directory);
  return directory;
}

function writeFiles(root: string, files: Record<string, string>) {
  for (const [relative, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    fs.writeFileSync(path.join(root, relative), content);
  }
}

/** A project whose own `typescript` records that something loaded it. */
function project(config: object = CONFIG, files: Record<string, string> = {}) {
  const root = temporaryDirectory('ark-lazy-');
  const marker = path.join(root, 'typescript-loaded');
  writeFiles(root, {
    'package.json': '{"name":"lazy","private":true}',
    'ark.config.json': JSON.stringify(config),
    'src/domain/a.ts': 'export const a = 1;\n',
    'src/infra/b.ts': 'export const b = 1;\n',
    'node_modules/typescript/package.json': '{"name":"typescript","version":"0.0.0","main":"i.js"}',
    'node_modules/typescript/i.js': `require('fs').writeFileSync(${JSON.stringify(marker)}, '');`,
    ...files,
  });
  return { root, loadedTypeScript: () => fs.existsSync(marker) };
}

function run(bin: string, args: string[], input = '', env: Record<string, string | undefined> = {}) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [bin, ...args], {
    input,
    encoding: 'utf8',
    env: { ...process.env, ARK_CONTRACT_SESSION: '', ...env },
  });
  return { status, stdout, stderr };
}

function hook(root: string, file: string, content: string, env = {}) {
  const payload = { tool_name: 'Write', tool_input: { file_path: path.join(root, file), content } };
  return run(
    mcpBin,
    ['--hook', '--root', root, '--config', 'ark.config.json'],
    JSON.stringify(payload),
    env
  );
}

const sessionContext = (root: string) =>
  run(mcpBin, ['--session-context', '--root', root, '--config', 'ark.config.json']);

/** Starts the server, sends the requests one by one, and returns their results. */
async function serve(
  root: string,
  requests: { method: string; params?: object }[],
  between = () => {},
  bin = mcpBin
) {
  const child = spawn(process.execPath, [bin, '--root', root, '--config', 'ark.config.json'], {
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const results = [];
  for (const [id, request] of requests.entries()) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, ...request })}\n`);
    results.push(JSON.parse((await lines.next()).value).result);
    if (id === 0) between();
  }
  child.stdin.end();
  await new Promise((resolve) => child.once('exit', resolve));
  return results;
}

beforeAll(() => ensureBuiltDist(), 180_000);
afterEach(() => {
  vi.restoreAllMocks();
  for (const directory of temporary.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

describe('TypeScript loads for source only', () => {
  it('stays out of non-source writes, law files and the session context', () => {
    const { root, loadedTypeScript } = project();
    expect(hook(root, 'README.md', '# hi').status).toBe(0);
    expect(hook(root, 'ark.config.json', '{ broken').status).toBe(2);
    expect(hook(root, 'src/other/x.ts', 'export {};').stderr).toMatch(/CONFIG_UNCLASSIFIED_FILES/);
    expect(sessionContext(root).stdout).toContain('1 denied layer edge(s)');
    expect(loadedTypeScript()).toBe(false);

    expect(hook(root, 'src/domain/a.ts', 'export const a = fetch("x");\n').status).toBe(2);
    expect(loadedTypeScript()).toBe(true);
  }, 60_000);

  it('stays out of an MCP session until a tool judges source', async () => {
    const { root, loadedTypeScript } = project();
    const call = (name: string, args = {}) => ({
      method: 'tools/call',
      params: { name, arguments: args },
    });
    const idle = await serve(root, [
      { method: 'initialize', params: {} },
      { method: 'tools/list' },
      call('ark_manifest'),
      call('ark_place', { filePath: 'src/domain/new.ts' }),
    ]);
    expect(idle[1].tools.length).toBeGreaterThan(5);
    expect(idle[3].isError).toBe(false);
    expect(loadedTypeScript()).toBe(false);

    const [, validated] = await serve(root, [
      { method: 'ping' },
      call('validate_code', { filePath: 'src/domain/a.ts', source: 'export const a = fetch("x");\n' }),
    ]);
    expect(validated.structuredContent.lexicalValid).toBe(false);
    expect(loadedTypeScript()).toBe(true);
  }, 60_000);
});

describe('the governed tree is walked only for an answer that depends on it', () => {
  const walls = { ...CONFIG, arkRules: { DomainModel: 'arkrules/DomainModel.json' } };

  it('loads ArkRules without the tree, and lists drift when asked', () => {
    const { root } = project(walls, {
      'arkrules/DomainModel.json': STRUCTURE_RULE,
      'src/domain/arkrules.DomainModel.json': '{}',
    });
    const readdir = vi.spyOn(fs, 'readdirSync');
    const loaded = loadEffectiveArkRulesFromDisk(root, walls);
    expect(loaded.errors).toEqual([]);
    expect(loaded.arkRules.structure).toHaveLength(1);
    expect(readdir).not.toHaveBeenCalled();
    expect(loaded.warnings.map((warning) => warning.path)).toEqual([
      'src/domain/arkrules.DomainModel.json',
    ]);
  });

  it('still demotes extra-plane findings below the classification floor', () => {
    const unclassified = Object.fromEntries(
      Array.from({ length: 8 }, (_, index) => [`src/other/f${index}.ts`, 'export {};\n'])
    );
    const rules = { 'arkrules/DomainModel.json': STRUCTURE_RULE };
    const classified = project(walls, rules).root;
    const denied = hook(classified, 'src/domain/order.ts', PUBLIC_STATE);
    expect(denied.status).toBe(2);
    expect(denied.stderr).toMatch(/ARKRULE_STRUCTURE/);
    const belowFloor = project(walls, { ...rules, ...unclassified }).root;
    expect(hook(belowFloor, 'src/domain/order.ts', PUBLIC_STATE).status).toBe(0);
  }, 60_000);

  it.skipIf(process.platform === 'win32')('never judges a write that leaves the root through a link', () => {
    const { root } = project(walls, { 'arkrules/DomainModel.json': STRUCTURE_RULE });
    fs.symlinkSync(temporaryDirectory('ark-lazy-outside-'), path.join(root, 'src/domain/link'));
    const through = hook(root, 'src/domain/link/x.ts', 'export const x = 1;\n');
    expect(through.status).toBe(2);
    expect(through.stderr).toMatch(/symlink outside project root/);
    // The floor cannot be measured on this tree, so a finding that needs it stays a deny.
    expect(hook(root, 'src/domain/order.ts', PUBLIC_STATE).status).toBe(2);
    // CI still refuses the tree as a whole.
    const ci = run(checkBin, ['--root', root, '--config', 'ark.config.json', '--json', '--no-cache']);
    expect(ci.status).not.toBe(0);
    expect(ci.stderr).toMatch(/Refusing to scan symlink outside project root/);
  }, 60_000);
});

describe('session context nudge', () => {
  const nudge = 'New to Ark? /ark-adopt or: arkgate-check --doctor';
  const partial = Object.fromEntries(
    Array.from({ length: 9 }, (_, index) => [`src/other/f${index}.ts`, 'export {};\n'])
  );

  it('follows governed coverage until start has finished', () => {
    const low = project(CONFIG, partial).root;
    expect(sessionContext(low).stdout).toContain(nudge);
    fs.writeFileSync(path.join(low, 'AGENTS.md'), '# agents\n');
    expect(sessionContext(low).stdout).not.toContain(nudge);
    expect(sessionContext(project().root).stdout).not.toContain(nudge);
  }, 60_000);
});

describe('MCP contract identity', () => {
  const slices = {
    ...CONFIG,
    rules: [
      {
        from: 'DomainModel',
        to: 'DomainModel',
        allowed: false,
        peerIsolation: true,
        sliceFolders: ['domain'],
        childSlices: {
          sliceFolders: ['domain/*/*'],
          sliceIdentity: 'stars',
          siblings: 'deny',
          arkRulesFile: 'arkrules.<Layer>.json',
        },
      },
    ],
  };
  const sliceRules = 'src/domain/sales/orders/arkrules.DomainModel.json';

  it('goes stale when a discovered slice rule file changes', async () => {
    const { root } = project(slices, {
      'src/domain/sales/orders/order.ts': 'export const order = 1;\n',
      [sliceRules]: STRUCTURE_RULE,
    });
    const place = {
      method: 'tools/call',
      params: { name: 'ark_place', arguments: { filePath: 'src/domain/a.ts' } },
    };
    const [fresh, stale] = await serve(root, [place, place], () =>
      fs.writeFileSync(path.join(root, sliceRules), STRUCTURE_RULE.replace('enforced', 'advisory'))
    );
    expect(fresh.isError).toBe(false);
    expect(stale.structuredContent.error.code).toBe('CONTRACT_STALE');
  }, 60_000);

  it('does not count an unreferenced rule file as contract, and still lists it', async () => {
    const { root } = project();
    const manifest = [{ method: 'tools/call', params: { name: 'ark_manifest', arguments: {} } }];
    const [before] = await serve(root, manifest);
    writeFiles(root, { 'arkrules/Loose.json': '{}' });
    const [after] = await serve(root, manifest);
    expect(after.projectIdentity.contractHash).toBe(before.projectIdentity.contractHash);
    expect(JSON.parse(after.content[0].text).arkRulesCatalog.unreferencedFiles).toEqual([
      'arkrules/Loose.json',
    ]);
  }, 60_000);
});

describe('a package replaced under a running server', () => {
  it('is never half loaded: a tool that still needs code asks for a restart', async () => {
    const copy = prepareMcpRuntimeCopy(repo);
    temporary.push(copy);
    const { root } = project();
    const status = { method: 'tools/call', params: { name: 'ark_status', arguments: {} } };
    const [, replaced] = await serve(
      root,
      [{ method: 'ping' }, status],
      () => fs.appendFileSync(path.join(copy, 'dist', 'index.js'), '\n'),
      path.join(copy, 'bin', 'ark-mcp.mjs')
    );
    expect(replaced.isError).toBe(true);
    expect(replaced.content[0].text).toMatch(/replaced on disk.*Restart the MCP server/);
  }, 60_000);
});

describe('compile cache', () => {
  const supported = typeof (process.getBuiltinModule?.('node:module') as { enableCompileCache?: unknown })
    ?.enableCompileCache === 'function';
  const clean = 'export const a = 2;\n';

  function compiled(temp: string) {
    const owned = fs.readdirSync(temp).find((name) => name.startsWith('arkgate-'));
    return owned !== undefined && fs.existsSync(path.join(temp, owned, 'compile-cache'));
  }
  // Vitest turns the compile cache off while it measures coverage.
  const tempEnv = (directory: string) => ({ TMPDIR: directory, TEMP: directory, TMP: directory, NODE_DISABLE_COMPILE_CACHE: undefined });

  it.skipIf(!supported)('is kept in the private directory of this user, unless Node opts out', () => {
    const { root } = project();
    const optedOut = temporaryDirectory('ark-lazy-tmp-');
    expect(
      hook(root, 'src/domain/a.ts', clean, { ...tempEnv(optedOut), NODE_DISABLE_COMPILE_CACHE: '1' }).status
    ).toBe(0);
    expect(compiled(optedOut)).toBe(false);
    const temp = temporaryDirectory('ark-lazy-tmp-');
    expect(hook(root, 'src/domain/a.ts', clean, tempEnv(temp)).status).toBe(0);
    expect(compiled(temp)).toBe(true);
  }, 60_000);

  it.skipIf(process.platform === 'win32')('never decides a verdict: no usable temp directory is fine', () => {
    const { root } = project();
    const readOnly = temporaryDirectory('ark-lazy-ro-');
    fs.chmodSync(readOnly, 0o500);
    for (const directory of [readOnly, path.join(readOnly, 'missing')]) {
      expect(hook(root, 'src/domain/a.ts', clean, tempEnv(directory))).toEqual({
        status: 0,
        stdout: '',
        stderr: '',
      });
      expect(
        hook(root, 'src/domain/a.ts', 'export const a = fetch("x");\n', tempEnv(directory)).status
      ).toBe(2);
    }
  }, 60_000);
});
