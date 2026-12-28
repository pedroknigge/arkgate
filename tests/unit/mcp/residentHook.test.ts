import { createHash } from 'node:crypto';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createResidentInputLedger,
  RESIDENT_HOOK_PROTOCOL_VERSION,
  requestResidentHook,
  residentDoctorEnvironment,
  residentEnvironmentIdentity,
  residentHookEndpoint,
  startResidentHookServer,
} from '../../../bin/lib/resident-hook.mjs';
import { tryResidentDoctor } from '../../../bin/lib/resident-doctor-client.mjs';

const repo = process.cwd();
const launcher = path.join(repo, 'bin', 'ark-mcp.mjs');
const checker = path.join(repo, 'bin', 'ark-check.mjs');
const roots: string[] = [];
const children: ChildProcessWithoutNullStreams[] = [];

function writeProject(forbiddenGlobals: string[] = ['fetch']) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-resident-hook-'));
  roots.push(root);
  fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src/services'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'ark.config.json'),
    `${JSON.stringify({
      include: ['src'],
      layers: [
        { name: 'DomainModel', patterns: ['src/domain/**'], forbiddenGlobals },
        { name: 'ApplicationOrchestration', patterns: ['src/services/**'] },
      ],
      rules: [{ from: 'DomainModel', to: 'ApplicationOrchestration', allowed: false }],
    }, null, 2)}\n`
  );
  fs.writeFileSync(
    path.join(root, 'tsconfig.json'),
    `${JSON.stringify({ compilerOptions: { module: 'NodeNext', moduleResolution: 'NodeNext' }, include: ['src'] }, null, 2)}\n`
  );
  fs.writeFileSync(path.join(root, 'src/domain/current.ts'), 'export const current = 1;\n');
  fs.writeFileSync(path.join(root, 'src/services/service.ts'), 'export const service = 1;\n');
  return root;
}

function invoke(
  root: string,
  payload: unknown,
  resident: boolean,
  env: Record<string, string> = {}
) {
  return spawnSync(
    process.execPath,
    [launcher, '--hook', '--hook-repair', '--root', root, '--config', 'ark.config.json'],
    {
      input: JSON.stringify(payload),
      encoding: 'utf8',
      env: { ...process.env, ARK_RESIDENT_HOOK: resident ? '1' : '0', ...env },
    }
  );
}

function invokeDoctor(root: string, resident: boolean) {
  return spawnSync(
    process.execPath,
    [
      checker,
      '--root', root,
      '--config', 'ark.config.json',
      '--doctor', '--json', '--no-cache',
      ...(resident ? ['--resident'] : []),
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        ...(resident
          ? {
              ARK_RESIDENT_DOCTOR_REQUIRED: '1',
              ARK_RESIDENT_DOCTOR_TIMEOUT_MS: '5000',
            }
          : {}),
      },
    }
  );
}

function requestDoctor(root: string, endpoint: { socket: string }) {
  return requestResidentHook({
    socket: endpoint.socket,
    timeoutMs: 5_000,
    request: {
      protocolVersion: RESIDENT_HOOK_PROTOCOL_VERSION,
      kind: 'doctor',
      root,
      config: 'ark.config.json',
      manifest: null,
      tsconfig: null,
      environment: residentDoctorEnvironment(),
    },
  });
}

function spawnServer(root: string) {
  const child = spawn(
    process.execPath,
    [launcher, '--root', root, '--config', 'ark.config.json'],
    {
      cwd: repo,
      env: { ...process.env, ARK_RESIDENT_HOOK: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    }
  ) as ChildProcessWithoutNullStreams;
  children.push(child);
  return child;
}

async function startResident(root: string) {
  const child = spawnServer(root);
  return { child, ...(await residentAnswer(root, () => child.exitCode === null)) };
}

/** Polls until some resident server of `root` answers a clean write. */
async function residentAnswer(root: string, alive: () => boolean = () => true) {
  const endpoint = residentHookEndpoint({ root, config: 'ark.config.json', launcher });
  const payload = {
    tool_name: 'Write',
    tool_input: {
      file_path: path.join(root, 'src/domain/probe.ts'),
      content: 'export const probe = 1;\n',
    },
  };
  const request = {
    protocolVersion: RESIDENT_HOOK_PROTOCOL_VERSION,
    kind: 'hook',
    root,
    config: 'ark.config.json',
    manifest: null,
    tsconfig: null,
    hookRepair: true,
    grokHookEvent: false,
    payload,
  };
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const response = await requestResidentHook({
      socket: endpoint.socket,
      request,
      timeoutMs: 5_000,
    });
    if (response && response.fallback === false) return { endpoint, request, response };
    if (!alive()) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('resident hook server did not become ready');
}

afterEach(async () => {
  vi.restoreAllMocks();
  for (const child of children.splice(0)) {
    if (child.exitCode === null) {
      child.stdin.end();
      child.kill('SIGTERM');
    }
  }
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('Z07 resident hook transport', () => {
  it('keeps resident doctor opt-in and rejects incomplete invocation contracts', async () => {
    await expect(tryResidentDoctor({ resident: false })).resolves.toBe(false);
    await expect(tryResidentDoctor({ resident: true, doctor: false, json: true })).rejects.toThrow(
      '--resident requires --doctor --json.'
    );
    await expect(tryResidentDoctor({ resident: true, doctor: true, json: false })).rejects.toThrow(
      '--resident requires --doctor --json.'
    );
    const root = writeProject();
    const oldTimeout = process.env.ARK_RESIDENT_DOCTOR_TIMEOUT_MS;
    const oldRequired = process.env.ARK_RESIDENT_DOCTOR_REQUIRED;
    process.env.ARK_RESIDENT_DOCTOR_TIMEOUT_MS = '5';
    delete process.env.ARK_RESIDENT_DOCTOR_REQUIRED;
    try {
      await expect(tryResidentDoctor({
        resident: true,
        doctor: true,
        json: true,
        root,
        config: 'ark.config.json',
      })).resolves.toBe(false);
      process.env.ARK_RESIDENT_DOCTOR_REQUIRED = '1';
      await expect(tryResidentDoctor({
        resident: true,
        doctor: true,
        json: true,
        root,
        config: 'ark.config.json',
      })).rejects.toThrow('Resident doctor was required but unavailable.');
    } finally {
      if (oldTimeout === undefined) delete process.env.ARK_RESIDENT_DOCTOR_TIMEOUT_MS;
      else process.env.ARK_RESIDENT_DOCTOR_TIMEOUT_MS = oldTimeout;
      if (oldRequired === undefined) delete process.env.ARK_RESIDENT_DOCTOR_REQUIRED;
      else process.env.ARK_RESIDENT_DOCTOR_REQUIRED = oldRequired;
    }
  });

  it('accepts a complete cache-free resident doctor response', async () => {
    const root = writeProject();
    fs.writeFileSync(path.join(root, 'ark.manifest.json'), '{}\n');
    const endpoint = residentHookEndpoint({
      root,
      config: 'ark.config.json',
      manifest: 'ark.manifest.json',
      tsconfig: 'tsconfig.json',
      launcher,
    });
    const server = await startResidentHookServer({
      endpoint,
      handle: () => ({
        protocolVersion: RESIDENT_HOOK_PROTOCOL_VERSION,
        fallback: false,
        status: 0,
        stdout: 'resident-out',
        stderr: 'resident-err',
      }),
    });
    expect(server).not.toBeNull();
    const oldTimeout = process.env.ARK_RESIDENT_DOCTOR_TIMEOUT_MS;
    const oldExitCode = process.exitCode;
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    process.env.ARK_RESIDENT_DOCTOR_TIMEOUT_MS = 'not-a-number';
    try {
      await expect(tryResidentDoctor({
        resident: true,
        doctor: true,
        json: true,
        root,
        config: 'ark.config.json',
        manifest: 'ark.manifest.json',
        tsconfig: 'tsconfig.json',
      })).resolves.toBe(true);
      expect(stdout).toHaveBeenCalledWith('resident-out');
      expect(stderr).toHaveBeenCalledWith('resident-err');
    } finally {
      server?.cleanup();
      stdout.mockRestore();
      stderr.mockRestore();
      process.exitCode = oldExitCode;
      if (oldTimeout === undefined) delete process.env.ARK_RESIDENT_DOCTOR_TIMEOUT_MS;
      else process.env.ARK_RESIDENT_DOCTOR_TIMEOUT_MS = oldTimeout;
    }
  });

  it('binds resident doctor output to every host, home, and provider environment input', () => {
    const first = residentDoctorEnvironment({
      CODEX_THREAD_ID: 'thread',
      CLAUDE_PROJECT_DIR: '/project',
      CURSOR_TRACE_ID: 'trace',
      GROK_SESSION_ID: 'session',
      GH_TOKEN: 'token',
      HOME: '/home',
      PATH: '/bin',
    });
    const changed = residentDoctorEnvironment({ CODEX_THREAD_ID: 'other' });
    expect(first.digest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(changed.digest).not.toBe(first.digest);
    expect(JSON.stringify(first)).not.toContain('token');
  });

  it('keeps the environment identity serialization stable across every file state', () => {
    const file = path.join(process.cwd(), 'arkgate-mutation-file');
    const directory = path.join(process.cwd(), 'arkgate-mutation-directory');
    const linkedFile = path.join(process.cwd(), 'arkgate-mutation-linked-file');
    const linkedOther = path.join(process.cwd(), 'arkgate-mutation-linked-other');
    const missing = path.join(process.cwd(), 'arkgate-mutation-missing');
    const paths = [path.relative(process.cwd(), file), file, directory, linkedFile, linkedOther, missing];
    const tokens = ['zeta', 7 as unknown as string, 'alpha', 'alpha'];
    const states = new Map([
      [file, 'file'],
      [directory, 'directory'],
      [linkedFile, 'linked-file'],
      [linkedOther, 'linked-other'],
      [missing, 'missing'],
    ]);

    const stat = (kind: string) => ({
      isSymbolicLink: () => kind.startsWith('linked-'),
      isFile: () => kind === 'file',
    }) as unknown as fs.Stats;
    vi.spyOn(fs, 'lstatSync').mockImplementation(((input: fs.PathLike) => {
      const kind = states.get(path.resolve(String(input)));
      if (!kind || kind === 'missing') throw new Error('ENOENT');
      return stat(kind);
    }) as typeof fs.lstatSync);
    vi.spyOn(fs, 'statSync').mockImplementation(((input: fs.PathLike) => {
      const resolved = path.resolve(String(input));
      return stat(resolved === linkedFile ? 'file' : 'other');
    }) as typeof fs.statSync);
    vi.spyOn(fs, 'readFileSync').mockImplementation(((input: fs.PathOrFileDescriptor) =>
      Buffer.from(`bytes:${String(input)}`)) as typeof fs.readFileSync);
    vi.spyOn(fs, 'readlinkSync').mockImplementation(((input: fs.PathLike) =>
      input.toString().endsWith('linked-file') ? '../target-file' : '../target-other') as typeof fs.readlinkSync);
    vi.spyOn(fs, 'realpathSync').mockImplementation(((input: fs.PathLike) =>
      input.toString().endsWith('linked-file') ? file : '/arkgate/target-other') as typeof fs.realpathSync);

    const expected = createHash('sha256');
    for (const token of [...tokens].map(String).sort()) expected.update('token\0').update(token).update('\0');
    for (const resolved of [...new Set(paths.map((entry) => path.resolve(entry)))].sort()) {
      expected.update('path\0').update(resolved).update('\0');
      switch (states.get(resolved)) {
        case 'file':
          expected.update('file\0').update(Buffer.from(`bytes:${resolved}`));
          break;
        case 'directory':
          expected.update('other\0');
          break;
        case 'linked-file':
          expected.update('link\0').update('../target-file').update('\0');
          expected.update(file).update('\0');
          expected.update('target-file\0').update(Buffer.from(`bytes:${resolved}`));
          break;
        case 'linked-other':
          expected.update('link\0').update('../target-other').update('\0');
          expected.update('/arkgate/target-other').update('\0');
          expected.update('target-other\0');
          break;
        default:
          expected.update('missing\0');
      }
      expected.update('\0');
    }
    const digest = `sha256:${expected.digest('hex')}`;

    expect(residentEnvironmentIdentity(paths, tokens)).toBe(digest);
    expect(residentEnvironmentIdentity([...paths].reverse(), [...tokens].reverse())).toBe(digest);
  });

  it('invalidates same-size edits, missing probes, directory topology, and symlink targets', () => {
    const root = writeProject();
    const source = path.join(root, 'src/domain/current.ts');
    const missing = path.join(root, 'src/domain/missing.ts');
    const directory = path.join(root, 'src/domain');
    const original = fs.statSync(source);
    const ledger = createResidentInputLedger([source, missing, directory]);
    const mixedIdentity = residentEnvironmentIdentity(
      [source, missing, directory],
      ['phase-z']
    );
    expect(mixedIdentity).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(mixedIdentity).not.toBe(
      residentEnvironmentIdentity([source, missing, directory], ['other-token'])
    );
    expect(ledger.matches()).toBe(true);
    fs.writeFileSync(source, 'export const current = 2;\n');
    fs.utimesSync(source, original.atime, original.mtime);
    expect(ledger.matches()).toBe(false);

    const missingLedger = createResidentInputLedger([missing]);
    fs.writeFileSync(missing, 'export const appeared = true;\n');
    expect(missingLedger.matches()).toBe(false);

    // A path below a regular file is missing, not an error.
    expect(createResidentInputLedger([path.join(source, 'package.json')]).matches()).toBe(true);

    const directoryLedger = createResidentInputLedger([directory]);
    fs.writeFileSync(path.join(directory, 'added.ts'), 'export {};\n');
    expect(directoryLedger.matches()).toBe(false);

    if (process.platform !== 'win32') {
      const first = path.join(root, 'src/domain/first.ts');
      const second = path.join(root, 'src/domain/second.ts');
      const link = path.join(root, 'src/domain/linked.ts');
      fs.writeFileSync(first, 'export const value = 1;\n');
      fs.writeFileSync(second, 'export const value = 2;\n');
      fs.symlinkSync(first, link);
      const statSpy = vi.spyOn(fs, 'statSync');
      const linkLedger = createResidentInputLedger([link]);
      expect(statSpy).toHaveBeenCalledWith(link, { bigint: true });
      const linkIdentity = residentEnvironmentIdentity([link]);
      const targetStat = fs.statSync(first);
      fs.writeFileSync(first, 'export const value = 3;\n');
      fs.utimesSync(first, targetStat.atime, targetStat.mtime);
      expect(residentEnvironmentIdentity([link])).not.toBe(linkIdentity);
      expect(linkLedger.matches()).toBe(false);
      fs.unlinkSync(link);
      fs.symlinkSync(second, link);
      expect(linkLedger.matches()).toBe(false);
      const danglingLedger = createResidentInputLedger([link]);
      fs.unlinkSync(second);
      expect(danglingLedger.matches()).toBe(false);
    }
  });

  it('normalizes candidate order and binds directory entries independently of metadata', () => {
    const root = writeProject();
    const first = path.join(root, 'src/domain/current.ts');
    const second = path.join(root, 'src/services/service.ts');
    const ledger = createResidentInputLedger([first, second]);
    expect(ledger.matches([second, first])).toBe(true);
    expect(ledger.matches([first])).toBe(false);

    const virtualDirectory = path.join(root, 'virtual-directory');
    const directoryStat = {
      dev: 1n,
      ino: 2n,
      mode: 3n,
      size: 4n,
      mtimeNs: 5n,
      ctimeNs: 6n,
      isSymbolicLink: () => false,
      isDirectory: () => true,
      isFile: () => false,
    } as unknown as fs.BigIntStats;
    const entry = (name: string) => ({
      name,
      isDirectory: () => false,
      isFile: () => true,
    });
    let entries = [entry('second'), entry('first')];
    const lstatSpy = vi.spyOn(fs, 'lstatSync').mockReturnValue(directoryStat);
    const readdirSpy = vi.spyOn(fs, 'readdirSync').mockImplementation(
      () => entries as unknown as fs.Dirent[]
    );
    const directoryLedger = createResidentInputLedger([virtualDirectory]);
    entries = [entry('first'), entry('second')];
    expect(directoryLedger.matches()).toBe(true);
    entries = [entry('first'), entry('changed')];
    expect(directoryLedger.matches()).toBe(false);
    lstatSpy.mockRestore();
    readdirSpy.mockRestore();
  });

  it('uses the complete packaged runtime surface in the resident endpoint identity', () => {
    const root = writeProject();
    const bin = path.join(root, 'bin');
    const lib = path.join(bin, 'lib');
    const dist = path.join(root, 'dist');
    fs.mkdirSync(lib, { recursive: true });
    fs.mkdirSync(dist);
    const localLauncher = path.join(bin, 'ark-mcp.mjs');
    const runtime = path.join(bin, 'ark-mcp-runtime.mjs');
    const analysis = path.join(lib, 'analysis-engine.mjs');
    const publicGate = path.join(dist, 'index.js');
    fs.writeFileSync(localLauncher, 'export {};\n');
    fs.writeFileSync(runtime, 'export const runtime = 1;\n');
    fs.writeFileSync(analysis, 'export const analysis = 1;\n');
    fs.writeFileSync(publicGate, 'export const gate = 1;\n');
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"probe","version":"1.0.0"}\n');
    const before = residentHookEndpoint({ root, config: 'ark.config.json', launcher: localLauncher });
    const unresolvedRoot = residentHookEndpoint({
      root: path.join(root, 'not-created-yet'),
      config: 'ark.config.json',
      launcher: localLauncher,
    });
    fs.writeFileSync(analysis, 'export const analysis = 2;\n');
    const helperChanged = residentHookEndpoint({ root, config: 'ark.config.json', launcher: localLauncher });
    fs.writeFileSync(publicGate, 'export const gate = 2;\n');
    const distChanged = residentHookEndpoint({ root, config: 'ark.config.json', launcher: localLauncher });
    expect(helperChanged.socket).not.toBe(before.socket);
    expect(distChanged.socket).not.toBe(helperChanged.socket);
    expect(unresolvedRoot.socket).not.toBe(before.socket);
  });

  it('uses fast metadata identity inside node_modules and reserves full hash for local checkouts or strict env', () => {
    const root = writeProject();
    const installedPkg = path.join(root, 'node_modules', 'arkgate');
    const bin = path.join(installedPkg, 'bin');
    const lib = path.join(bin, 'lib');
    const dist = path.join(installedPkg, 'dist');
    fs.mkdirSync(lib, { recursive: true });
    fs.mkdirSync(dist, { recursive: true });
    const installedLauncher = path.join(bin, 'ark-mcp.mjs');
    const analysis = path.join(lib, 'analysis-engine.mjs');
    const distIndex = path.join(dist, 'index.js');
    const pkgJson = path.join(installedPkg, 'package.json');
    fs.writeFileSync(installedLauncher, 'export {};\n');
    fs.writeFileSync(analysis, 'export const analysis = 1;\n');
    fs.writeFileSync(distIndex, 'export const gate = 1;\n');
    fs.writeFileSync(pkgJson, '{"name":"arkgate","version":"4.8.32"}\n');

    const prevStrict = process.env.ARK_RESIDENT_STRICT_HASH;
    delete process.env.ARK_RESIDENT_STRICT_HASH;
    try {
      const readdirSpy = vi.spyOn(fs, 'readdirSync');
      const start = performance.now();
      const first = residentHookEndpoint({
        root,
        config: 'ark.config.json',
        launcher: installedLauncher,
      });
      const elapsedMs = performance.now() - start;
      expect(readdirSpy).not.toHaveBeenCalled();
      expect(elapsedMs).toBeLessThan(50);

      // Fast path ignores unrelated helper file edits inside node_modules without traversing bin/.
      fs.writeFileSync(analysis, 'export const analysis = 2;\n');
      const afterHelperEdit = residentHookEndpoint({
        root,
        config: 'ark.config.json',
        launcher: installedLauncher,
      });
      expect(afterHelperEdit.socket).toBe(first.socket);
      expect(readdirSpy).not.toHaveBeenCalled();

      // Changing package.json version invalidates identity even when mtime & byte length match.
      const pkgStat = fs.statSync(pkgJson);
      fs.writeFileSync(pkgJson, '{"name":"arkgate","version":"4.8.33"}\n');
      fs.utimesSync(pkgJson, pkgStat.atime, pkgStat.mtime);
      const afterVersionChange = residentHookEndpoint({
        root,
        config: 'ark.config.json',
        launcher: installedLauncher,
      });
      expect(afterVersionChange.socket).not.toBe(first.socket);

      // Changing dist/index.js size or mtime invalidates identity.
      fs.writeFileSync(distIndex, 'export const gate = 123456;\n');
      const afterDistSizeChange = residentHookEndpoint({
        root,
        config: 'ark.config.json',
        launcher: installedLauncher,
      });
      expect(afterDistSizeChange.socket).not.toBe(afterVersionChange.socket);

      const distStat = fs.statSync(distIndex);
      fs.utimesSync(distIndex, distStat.atime, new Date(distStat.mtimeMs + 2000));
      const afterDistMtimeChange = residentHookEndpoint({
        root,
        config: 'ark.config.json',
        launcher: installedLauncher,
      });
      expect(afterDistMtimeChange.socket).not.toBe(afterDistSizeChange.socket);

      // Removing dist/index.js changes identity cleanly ('missing' token) without throwing.
      fs.unlinkSync(distIndex);
      const afterDistMissing = residentHookEndpoint({
        root,
        config: 'ark.config.json',
        launcher: installedLauncher,
      });
      expect(afterDistMissing.socket).not.toBe(afterDistMtimeChange.socket);
      fs.writeFileSync(distIndex, 'export const gate = 123456;\n');

      // Malformed package.json degrades cleanly without throwing.
      fs.writeFileSync(pkgJson, '{ broken');
      const afterBrokenPkg = residentHookEndpoint({
        root,
        config: 'ark.config.json',
        launcher: installedLauncher,
      });
      expect(afterBrokenPkg.socket).toMatch(/\.sock$|arkgate-z07-/);
      fs.writeFileSync(pkgJson, '{"name":"arkgate","version":"4.8.33"}\n');

      // Strict env forces full directory traversal + SHA-256 content hashing inside node_modules.
      process.env.ARK_RESIDENT_STRICT_HASH = '1';
      readdirSpy.mockClear();
      const strictBefore = residentHookEndpoint({
        root,
        config: 'ark.config.json',
        launcher: installedLauncher,
      });
      expect(readdirSpy).toHaveBeenCalled();
      expect(strictBefore.socket).not.toBe(afterDistSizeChange.socket);
      fs.writeFileSync(analysis, 'export const analysis = 3;\n');
      const strictAfter = residentHookEndpoint({
        root,
        config: 'ark.config.json',
        launcher: installedLauncher,
      });
      expect(strictAfter.socket).not.toBe(strictBefore.socket);

      // Adversarial path: substring "node_modules" in a directory name is NOT an installed package.
      delete process.env.ARK_RESIDENT_STRICT_HASH;
      const fakeDir = path.join(root, 'my_node_modules_checkout', 'arkgate');
      fs.cpSync(installedPkg, fakeDir, { recursive: true });
      readdirSpy.mockClear();
      const fakeBefore = residentHookEndpoint({
        root,
        config: 'ark.config.json',
        launcher: path.join(fakeDir, 'bin', 'ark-mcp.mjs'),
      });
      expect(readdirSpy).toHaveBeenCalled();
      fs.writeFileSync(path.join(fakeDir, 'bin', 'lib', 'analysis-engine.mjs'), 'export const analysis = 99;\n');
      const fakeAfter = residentHookEndpoint({
        root,
        config: 'ark.config.json',
        launcher: path.join(fakeDir, 'bin', 'ark-mcp.mjs'),
      });
      expect(fakeAfter.socket).not.toBe(fakeBefore.socket);

      // Symlink in node_modules/.bin pointing to a local checkout (npm link) uses strict hash.
      if (process.platform !== 'win32') {
        const dotBin = path.join(root, 'node_modules', '.bin');
        fs.mkdirSync(dotBin, { recursive: true });
        const npmLinkBin = path.join(dotBin, 'arkgate-mcp');
        fs.symlinkSync(path.join(fakeDir, 'bin', 'ark-mcp.mjs'), npmLinkBin);
        readdirSpy.mockClear();
        const linkedEndpoint = residentHookEndpoint({
          root,
          config: 'ark.config.json',
          launcher: npmLinkBin,
        });
        expect(readdirSpy).toHaveBeenCalled();
        expect(linkedEndpoint.socket).toBe(fakeAfter.socket);
      }
    } finally {
      if (prevStrict === undefined) delete process.env.ARK_RESIDENT_STRICT_HASH;
      else process.env.ARK_RESIDENT_STRICT_HASH = prevStrict;
    }
  });

  it('keeps endpoint identity stable across symlink and junction root aliases', () => {
    const root = writeProject();
    fs.writeFileSync(path.join(root, 'ark.manifest.json'), '{}\n');
    const aliasParent = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-resident-alias-'));
    roots.push(aliasParent);
    const aliasRoot = path.join(aliasParent, 'project');
    fs.symlinkSync(root, aliasRoot, process.platform === 'win32' ? 'junction' : 'dir');
    const input = {
      config: 'ark.config.json',
      manifest: 'ark.manifest.json',
      tsconfig: 'tsconfig.json',
      launcher,
    };

    expect(residentHookEndpoint({ root: aliasRoot, ...input })).toEqual(
      residentHookEndpoint({ root: fs.realpathSync(aliasRoot), ...input })
    );
  });

  it('reuses the authoritative evaluator with exact one-shot bytes and fail-closed invalidation', async () => {
    const root = writeProject();
    const resident = await startResident(root);
    expect(resident.response).toMatchObject({
      protocolVersion: RESIDENT_HOOK_PROTOCOL_VERSION,
      fallback: false,
      mode: 'resident-warm',
      resultCache: false,
      status: 0,
    });
    expect(resident.response.environmentIdentity).toMatch(/^sha256:[a-f0-9]{64}$/);

    const cases = [
      {
        tool_name: 'Write',
        tool_input: {
          file_path: path.join(root, 'src/domain/clean.ts'),
          content: 'export const clean = 1;\n',
        },
      },
      {
        tool_name: 'Write',
        tool_input: {
          file_path: path.join(root, 'src/domain/fetch.ts'),
          content: 'export const load = () => fetch("/orders");\n',
        },
      },
      {
        tool_name: 'Write',
        tool_input: {
          file_path: path.join(root, 'src/domain/import.ts'),
          content: 'import { service } from "../services/service";\nexport { service };\n',
        },
      },
      {
        toolName: 'write',
        toolInput: {
          file_path: path.join(root, 'src/domain/parse.ts'),
          content: 'export const broken = ;\n',
        },
      },
    ];
    for (const payload of cases) {
      const cold = invoke(root, payload, false);
      const warm = invoke(root, payload, true);
      expect(
        { status: warm.status, stdout: warm.stdout, stderr: warm.stderr },
        JSON.stringify(payload)
      ).toEqual({ status: cold.status, stdout: cold.stdout, stderr: cold.stderr });
    }

    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      `${JSON.stringify({
        include: ['src'],
        layers: [
          { name: 'DomainModel', patterns: ['src/domain/**'], forbiddenGlobals: [] },
          { name: 'ApplicationOrchestration', patterns: ['src/services/**'] },
        ],
        rules: [{ from: 'DomainModel', to: 'ApplicationOrchestration', allowed: false }],
      }, null, 2)}\n`
    );
    const invalidated = await requestResidentHook({
      socket: resident.endpoint.socket,
      request: resident.request,
      timeoutMs: 5_000,
    });
    expect(invalidated).toEqual({
      protocolVersion: RESIDENT_HOOK_PROTOCOL_VERSION,
      fallback: true,
    });

    const payload = cases[1];
    const coldAfter = invoke(root, payload, false);
    const fallbackAfter = invoke(root, payload, true);
    expect({
      status: fallbackAfter.status,
      stdout: fallbackAfter.stdout,
      stderr: fallbackAfter.stderr,
    }).toEqual({
      status: coldAfter.status,
      stdout: coldAfter.stdout,
      stderr: coldAfter.stderr,
    });
    expect(fallbackAfter.status).toBe(0);
  }, 20_000);

  it('reuses canonical facts for exact doctor bytes and rebuilds after source changes', async () => {
    const root = writeProject();
    const resident = await startResident(root);
    const cold = invokeDoctor(root, false);
    const warm = invokeDoctor(root, true);
    expect({ status: warm.status, stdout: warm.stdout, stderr: warm.stderr }).toEqual({
      status: cold.status,
      stdout: cold.stdout,
      stderr: cold.stderr,
    });

    const first = await requestDoctor(root, resident.endpoint);
    expect(first).toMatchObject({
      fallback: false,
      mode: 'resident-warm',
      resultCache: false,
      snapshotReuse: true,
      status: 0,
      stdout: cold.stdout,
    });
    expect(first.analysisIdentity).toMatchObject({
      policyHash: expect.stringMatching(/^fnv1a-/),
      factsHash: expect.stringMatching(/^fnv1a-/),
      candidateTreeHash: expect.stringMatching(/^fnv1a-/),
    });

    const current = path.join(root, 'src/domain/current.ts');
    const original = fs.statSync(current);
    fs.writeFileSync(current, 'export const current = 2;\n');
    fs.utimesSync(current, original.atime, original.mtime);
    fs.unlinkSync(path.join(root, 'src/services/service.ts'));
    fs.writeFileSync(path.join(root, 'src/domain/created.ts'), 'export const created = true;\n');

    const coldAfter = invokeDoctor(root, false);
    const warmAfter = invokeDoctor(root, true);
    expect({ status: warmAfter.status, stdout: warmAfter.stdout, stderr: warmAfter.stderr }).toEqual({
      status: coldAfter.status,
      stdout: coldAfter.stdout,
      stderr: coldAfter.stderr,
    });
    const rebuilt = await requestDoctor(root, resident.endpoint);
    expect(rebuilt).toMatchObject({ fallback: false, snapshotReuse: true, stdout: coldAfter.stdout });
    expect(rebuilt.analysisIdentity.factsHash).not.toBe(first.analysisIdentity.factsHash);
  }, 30_000);

  it('judges the client environment, not the one the server was started in', async () => {
    const root = writeProject();
    await startResident(root);
    const denied = {
      tool_name: 'Write',
      tool_input: {
        file_path: path.join(root, 'src/domain/fetch.ts'),
        content: 'export const load = () => fetch("/orders");\n',
      },
    };
    const weakened = {
      tool_name: 'Edit',
      tool_input: {
        file_path: path.join(root, 'ark.config.json'),
        old_string: '"allowed": false',
        new_string: '"allowed": true',
      },
    };
    for (const [payload, env] of [
      [denied, { CURSOR_VERSION: '1' }],
      [weakened, { ARK_CONTRACT_SESSION: '1' }],
      // Only 1/true opens a contract session, resident or not.
      [weakened, { ARK_CONTRACT_SESSION: 'yes' }],
    ] as const) {
      const cold = invoke(root, payload, false, env);
      const warm = invoke(root, payload, true, env);
      expect({ status: warm.status, stdout: warm.stdout, stderr: warm.stderr }).toEqual({
        status: cold.status,
        stdout: cold.stdout,
        stderr: cold.stderr,
      });
    }
  }, 30_000);
});

const posix = process.platform !== 'win32';

describe('resident endpoint ownership', () => {
  it.skipIf(!posix)('replaces the socket a killed owner left behind', async () => {
    const root = writeProject();
    const { child, endpoint } = await startResident(root);
    child.kill('SIGKILL');
    await new Promise((resolve) => child.once('close', resolve));
    expect(fs.existsSync(endpoint.socket)).toBe(true);
    await expect(startResident(root)).resolves.toMatchObject({ response: { status: 0 } });
  }, 40_000);

  it('hands the endpoint to another live server of the project when the owner dies', async () => {
    const root = writeProject();
    const owner = await startResident(root);
    const standby = spawnServer(root);
    // A reply proves the standby finished starting, so it already watches the owner.
    const ready = new Promise((resolve) => standby.stdout.once('data', resolve));
    standby.stdin.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
    await ready;
    owner.child.kill('SIGKILL');
    await new Promise((resolve) => owner.child.once('close', resolve));
    await expect(residentAnswer(root, () => standby.exitCode === null)).resolves.toMatchObject({
      response: { status: 0 },
    });
  }, 40_000);

  it.skipIf(!posix).each(['SIGTERM', 'SIGINT', 'SIGHUP'] as const)(
    'leaves no socket after %s and still dies by that signal',
    async (signal) => {
      const root = writeProject();
      const { child, endpoint } = await startResident(root);
      child.kill(signal);
      const exit = await new Promise((resolve) =>
        child.once('exit', (code, by) => resolve({ code, by }))
      );
      expect(exit).toEqual({ code: null, by: signal });
      expect(fs.existsSync(endpoint.socket)).toBe(false);
    },
    40_000
  );

  function endpointIn(root: string) {
    return { directory: root, socket: path.join(fs.realpathSync(root), 'e.sock') };
  }
  const answer = { protocolVersion: RESIDENT_HOOK_PROTOCOL_VERSION, fallback: false, status: 0 };
  const ask = (socket: string, timeoutMs = 5_000) =>
    requestResidentHook({ socket, timeoutMs, request: {} });

  it.skipIf(!posix)('never unlinks a socket that belongs to a newer owner', async () => {
    const root = writeProject();
    const endpoint = endpointIn(root);
    const old = await startResidentHookServer({ endpoint, handle: () => answer });
    fs.unlinkSync(endpoint.socket);
    const current = await startResidentHookServer({ endpoint, handle: () => answer });
    old!.cleanup();
    await expect(ask(endpoint.socket)).resolves.toEqual(answer);
    current!.cleanup();
    expect(fs.existsSync(endpoint.socket)).toBe(false);
  });

  it.skipIf(!posix)('keeps one reachable owner when servers race for a dead socket', async () => {
    const root = writeProject();
    const endpoint = endpointIn(root);
    const orphan = spawnSync(
      process.execPath,
      [
        '-e',
        `require('net').createServer().listen(${JSON.stringify(endpoint.socket)}, () => process.kill(process.pid, 'SIGKILL'))`,
      ]
    );
    expect(orphan.signal).toBe('SIGKILL');
    expect(fs.existsSync(endpoint.socket)).toBe(true);
    const servers = await Promise.all(
      Array.from({ length: 6 }, () => startResidentHookServer({ endpoint, handle: () => answer }))
    );
    expect(servers.every(Boolean)).toBe(true);
    for (const server of servers) {
      await expect.poll(() => ask(endpoint.socket), { timeout: 5_000 }).toEqual(answer);
      server!.cleanup();
    }
    expect(fs.readdirSync(root).filter((name) => name.startsWith('e.sock'))).toEqual([]);
  }, 40_000);

  it('waits for an acknowledged answer but not for a server that stays silent', async () => {
    const root = writeProject();
    const slow = residentHookEndpoint({ root, config: 'ark.config.json', launcher });
    const server = await startResidentHookServer({
      endpoint: slow,
      handle: () => new Promise((resolve) => setTimeout(() => resolve(answer), 600)),
    });
    await expect(ask(slow.socket)).resolves.toEqual(answer);
    await expect(ask(slow.socket, 300)).resolves.toBeNull();
    // The client above left before its answer: the server must survive that and serve the next.
    await expect(ask(slow.socket)).resolves.toEqual(answer);
    server!.cleanup();

    const silentEndpoint = residentHookEndpoint({ root, config: 'other.json', launcher });
    const silent = net.createServer(() => {});
    await new Promise<void>((resolve) => silent.listen(silentEndpoint.socket, resolve));
    const started = Date.now();
    await expect(ask(silentEndpoint.socket, 30_000)).resolves.toBeNull();
    expect(Date.now() - started).toBeLessThan(5_000);
    silent.close();
  }, 40_000);
});
