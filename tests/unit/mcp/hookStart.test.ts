/** The hook commands that the installer writes, started the way each host starts them. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { addMissingArkHooks, arkHookModesInFile, hasProjectLauncher, removeAntigravityArkHook } from '../../../bin/lib/hook-merge.mjs';
import {
  antigravityHooks,
  claudeSettings,
  codexHooks,
  cursorHooks,
  grokHooks,
} from '../../../bin/lib/hook-templates.mjs';
import { viaHookRunner } from '../../../bin/lib/package-manager.mjs';
import { pinDependentGateFiles } from '../../../bin/lib/pin-dependent-gates.mjs';
import { detectWritePathCapabilities } from '../../../bin/lib/write-path-detect.mjs';
import { FORBIDDEN, HOSTS, hookProject, removeHookProjects, type Host, type HookProject } from '../../helpers/hookProject';

afterEach(removeHookProjects);

const REPO = process.cwd();
const TEMPLATES = { claude: claudeSettings, codex: codexHooks, cursor: cursorHooks, grok: grokHooks, antigravity: antigravityHooks };
const FILES: Record<Host, string> = {
  claude: '.claude/settings.json',
  codex: '.codex/hooks.json',
  cursor: '.cursor/hooks.json',
  grok: '.grok/hooks/ark-write-gate.json',
  antigravity: '.agents/hooks.json',
};
const ROOT_VARIABLE: Partial<Record<Host, string>> = {
  claude: 'CLAUDE_PROJECT_DIR',
  cursor: 'CURSOR_PROJECT_DIR',
  grok: 'GROK_WORKSPACE_ROOT',
};
const HOST_VARIABLES = /^(?:CLAUDE|CODEX|CURSOR|GROK|ANTIGRAVITY|NODE_PATH)/;

/** Mode → command of a generated hook file. */
function commandsOf(text: string): Record<string, string> {
  const found: Record<string, string> = {};
  const visit = (value: any) => {
    if (!value || typeof value !== 'object') return;
    if (typeof value.command === 'string') found[value.command.match(/ --(hook|stop-hook|shell-hook|session-context) /)![1]] = value.command;
    Object.values(value).forEach(visit);
  };
  visit(JSON.parse(text));
  return found;
}

function withPackage(project: HookProject, extra: object = {}) {
  project.write('package.json', JSON.stringify({ name: 'x', private: true, devDependencies: { arkgate: '^4.0.0' }, ...extra }));
}

/** This checkout, installed the way pnpm and `npm link` install it. */
function installArk(project: HookProject) {
  fs.mkdirSync(path.join(project.root, 'node_modules'), { recursive: true });
  fs.symlinkSync(REPO, path.join(project.root, 'node_modules/arkgate'), 'dir');
}

/** A PATH with `node` and a package runner that leaves a mark when it runs. */
function shims(project: HookProject, exitCode = 7) {
  const directory = path.join(project.tmp, 'shims');
  const log = path.join(project.tmp, 'runner.log');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'npx'), `#!/bin/sh\necho "$@" >> '${log}'\ncat >> '${log}'\nexit ${exitCode}\n`, { mode: 0o755 });
  fs.rmSync(path.join(directory, 'node'), { force: true });
  fs.symlinkSync(process.execPath, path.join(directory, 'node'));
  return { path: `${directory}:/usr/bin:/bin`, log: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '') };
}

function start(project: HookProject, host: Host, command: string, payload: unknown, PATH: string, cwd = project.root) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !HOST_VARIABLES.test(name)));
  const variable = ROOT_VARIABLE[host];
  const result = spawnSync('/bin/sh', ['-c', command], {
    cwd,
    encoding: 'utf8',
    input: JSON.stringify(payload),
    env: { ...clean, HOME: path.join(project.root, '../home'), TMPDIR: project.tmp, PATH, ...(variable ? { [variable]: project.root } : {}) },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function writePayload(host: Host, root: string, content: string) {
  const file = path.join(root, 'src/domain/new.ts');
  switch (host) {
    case 'antigravity':
      return {
        toolCall: { id: 't1', name: 'write_file', args: { Path: file, Content: content, Overwrite: true } },
        stepIdx: 1,
        hookEventName: 'PreToolUse',
        cwd: root,
        workspacePaths: [root],
      };
    case 'codex':
      return {
        hook_event_name: 'PreToolUse',
        cwd: root,
        tool_name: 'apply_patch',
        tool_input: { command: `*** Begin Patch\n*** Add File: src/domain/new.ts\n${content.trimEnd().split('\n').map((line) => `+${line}`).join('\n')}\n*** End Patch` },
      };
    case 'grok':
      return { hookEventName: 'PreToolUse', cwd: root, workspaceRoot: root, toolName: 'write', toolInput: { file_path: file, content } };
    case 'cursor':
      return { hook_event_name: 'preToolUse', cwd: root, workspace_roots: [root], tool_name: 'Write', tool_input: { file_path: file, contents: content } };
    default:
      return { hook_event_name: 'PreToolUse', cwd: root, tool_name: 'Write', tool_input: { file_path: file, content } };
  }
}

const isDenied = (host: Host, { status, stdout }: { status: number | null; stdout: string }) =>
  host === 'antigravity' ? status === 0 && JSON.parse(stdout).decision === 'deny' : status === 2;

describe('direct start of the generated hooks', () => {
  it.each(HOSTS)('%s: starts the installed launcher without the package runner, from a subfolder too', (host) => {
    const project = hookProject();
    withPackage(project);
    installArk(project);
    const commands = commandsOf(TEMPLATES[host](project.root));
    const { path: PATH, log } = shims(project);
    // Antigravity documents the directory of hooks.json, Cursor the project root.
    const cwd = { antigravity: '.agents', cursor: '.' }[host as string] ?? 'src/domain';
    fs.mkdirSync(path.join(project.root, cwd), { recursive: true });
    for (const [mode, command] of Object.entries(commands)) {
      if (host === 'codex' && mode === 'hook') {
        // A changed text loses its trust, and an untrusted hook does not run.
        expect(command).toMatch(/^npx arkgate-mcp --hook /);
        continue;
      }
      expect(command).toMatch(/^node -e "[^"$%`]+" arkgate-mcp --/);
      const payload = mode === 'hook' ? writePayload(host, project.root, FORBIDDEN) : { session_id: 's', cwd: project.root, tool_input: { command: 'ls' } };
      const answer = start(project, host, command, payload, PATH, path.join(project.root, cwd));
      if (mode === 'hook') expect(isDenied(host, answer), JSON.stringify(answer)).toBe(true);
      else expect(answer.status, answer.stderr).toBe(0);
      if (mode === 'session-context') expect(answer.stdout).toContain('Domain');
    }
    expect(log()).toBe('');
  }, 60_000);

  it('a contract that is given as `--flag=value` is the contract that judges', () => {
    const project = hookProject();
    // The contract of the start directory allows the write. Only the named one denies it.
    fs.renameSync(path.join(project.root, 'ark.config.json'), path.join(project.root, 'law.config.json'));
    project.write('ark.config.json', '{"include":["src"],"layers":[],"rules":[]}\n');
    const gate = `node '${REPO}/bin/ark-mcp.mjs' --hook`;
    const PATH = `${path.dirname(process.execPath)}:/usr/bin:/bin`;
    for (const flags of ['--root . --config law.config.json', '--root=. --config=law.config.json', `--root="${project.root}" --config=./law.config.json`]) {
      const denied = start(project, 'claude', `${gate} ${flags}`, writePayload('claude', project.root, FORBIDDEN), PATH);
      expect(denied.status, `${flags}: ${denied.stderr}`).toBe(2);
      expect(denied.stderr, flags).toContain('LAYER_IMPORT_VIOLATION');
    }
  });

  it('gives the work to the package runner when the launcher is not there, with the payload and the exit code', () => {
    const project = hookProject();
    withPackage(project);
    installArk(project);
    const text = claudeSettings(project.root);
    fs.rmSync(path.join(project.root, 'node_modules'), { recursive: true });
    for (const code of [0, 2, 7]) {
      const { path: PATH, log } = shims(project, code);
      const answer = start(project, 'claude', commandsOf(text).hook, { marker: `payload-${code}` }, PATH);
      expect(answer).toEqual({ status: code, stdout: '', stderr: '' });
      expect(log()).toContain('arkgate-mcp --hook --hook-repair --fail-on-new-smells --root . --root-env CLAUDE_PROJECT_DIR --config ark.config.json');
      expect(log()).toContain(`payload-${code}`);
    }
  });

  it.each([
    ['no local install', {}, {}, false],
    ["Yarn Plug'n'Play", { '.pnp.cjs': '' }, {}, true],
    ['Bun', { 'bun.lock': '' }, {}, true],
    ['a Node.js version of pnpm', { 'pnpm-lock.yaml': '', '.npmrc': 'use-node-version=22.0.0\n' }, {}, true],
    ['a Node.js runtime of pnpm', { 'pnpm-lock.yaml': '' }, { devEngines: { runtime: { name: 'node', version: '22' } } }, true],
  ])('keeps the package runner with %s', (_name, files, extra, installed) => {
    const project = hookProject({ git: false });
    withPackage(project, extra);
    for (const [name, content] of Object.entries(files)) project.write(name, content as string);
    if (installed) installArk(project);
    for (const host of HOSTS) expect(TEMPLATES[host](project.root)).not.toContain('node -e');
  });

  it('`ark start` sees the installed launcher although it plans in a copy without packages', () => {
    const project = hookProject();
    withPackage(project);
    installArk(project);
    const result = spawnSync(
      process.execPath,
      ['bin/ark.mjs', 'start', '--root', project.root, '--tools', 'claude', '--apply', '--yes', '--no-install', '--json'],
      { encoding: 'utf8', env: { ...process.env, HOME: path.join(project.tmp, 'home') } }
    );
    expect(result.status, result.stderr || result.stdout).toBe(0);
    const settings = JSON.parse(fs.readFileSync(path.join(project.root, FILES.claude), 'utf8'));
    expect(settings).toEqual(JSON.parse(claudeSettings(project.root)));
    expect(commandsOf(JSON.stringify(settings)).hook).toMatch(/^node -e /);
  });

  it('names the runner of the project in the direct start', () => {
    const project = hookProject({ git: false });
    withPackage(project);
    project.write('pnpm-lock.yaml', '');
    installArk(project);
    const { hook } = commandsOf(cursorHooks(project.root));
    expect(viaHookRunner(hook)).toBe(
      'pnpm --config.verify-deps-before-run=false exec arkgate-mcp --hook --hook-repair --fail-on-new-smells --root . --root-env CURSOR_PROJECT_DIR --config ark.config.json'
    );
    const own = "node -e \"console.log('x')\" arkgate-mcp --hook --root .";
    expect(viaHookRunner(own)).toBe(own);
  });

  it('is the same hook for the doctor, for an upgrade, and for a removal', () => {
    const project = hookProject({ git: false });
    withPackage(project);
    const older = Object.fromEntries(HOSTS.map((host) => [host, TEMPLATES[host](project.root)]));
    installArk(project);
    for (const host of HOSTS) {
      const current = TEMPLATES[host](project.root);
      project.write(FILES[host], current);
      expect([...arkHookModesInFile(current)].sort()).toEqual(['hook', 'session-context', 'shell-hook', 'stop-hook']);
      expect(detectWritePathCapabilities(project.root, host).capabilities['hard-write'], host).toBe(true);
      expect(addMissingArkHooks(FILES[host], older[host], current), host).toBe(current);
      expect(hasProjectLauncher(current), host).toBe(false);
      // An edited command starts the new way too, and the edit stays.
      const editOf = (text: string) => text.replaceAll(' --config ark.config.json', ' --config other.json');
      expect(addMissingArkHooks(FILES[host], editOf(older[host]), current), host).toBe(editOf(current));
      // A launcher of the project stays, and its gate gets the current tools and options.
      const ownOf = (text: string) => text.replace(/"command": "(?:[^"\\]|\\.)*? (?=--[a-z])/g, '"command": "node tools/hook.mjs ');
      const retired = ownOf(older[host])
        .replace('write_file|edit_file|write_to_file', 'write_to_file')
        .replace(/("timeout": 30,)\n\s*"failClosed": true,(\n\s*"command")/, '$1$2');
      expect(retired === ownOf(current), host).toBe(!['grok', 'antigravity'].includes(host));
      expect(JSON.parse(addMissingArkHooks(FILES[host], retired, current)!), host).toEqual(JSON.parse(ownOf(current)));
    }
    expect(pinDependentGateFiles(project.root).sort()).toEqual(Object.values(FILES).sort());
  });
});

describe('Antigravity write gate', () => {
  const run = (project: HookProject, name: string, args: object) => {
    const answer = project.hook('--hook', 'antigravity', {
      toolCall: { id: 't1', name, args },
      stepIdx: 19,
      hookEventName: 'PreToolUse',
      cwd: project.root,
      conversationId: 'c1',
      workspacePaths: [project.root],
    });
    expect(answer.status, answer.stderr).toBe(0);
    return JSON.parse(answer.stdout);
  };

  it('judges write_file and edit_file with their documented arguments', () => {
    const project = hookProject();
    const file = path.join(project.root, 'src/domain/a.ts');
    const denied = { decision: 'deny', reason: expect.stringContaining('LAYER_IMPORT_VIOLATION') };
    expect(run(project, 'write_file', { Path: file, Content: FORBIDDEN, Overwrite: true })).toEqual(denied);
    expect(run(project, 'write_file', { Path: 'src/domain/a.ts', Content: FORBIDDEN })).toEqual(denied);
    expect(run(project, 'write_file', { Path: file, Content: `\n${FORBIDDEN}`, Append: true })).toEqual(denied);
    expect(run(project, 'edit_file', { Path: file, Target: 'export const a = 1;', Replacement: FORBIDDEN })).toEqual(denied);
    const allowed = { decision: 'allow' };
    expect(run(project, 'write_file', { Path: file, Content: 'export const a = 2;\n' })).toEqual(allowed);
    expect(run(project, 'write_file', { Path: file, Content: 'export const b = a;\n', Append: true })).toEqual(allowed);
    expect(run(project, 'edit_file', { Path: file, Target: '1', Replacement: '2' })).toEqual(allowed);
    expect(run(project, 'read_file', { Path: file })).toEqual(allowed);
  }, 60_000);

  it('denies with a decision when the gate cannot run', () => {
    const project = hookProject();
    project.write('ark.config.json', '{ nope');
    expect(run(project, 'write_file', { Path: path.join(project.root, 'src/domain/a.ts'), Content: 'x' })).toEqual({
      decision: 'deny',
      reason: expect.stringContaining('WRITE_GATE_UNAVAILABLE'),
    });
  });

  it('a matcher with the retired names only is no evidence, and an upgrade completes it', () => {
    const project = hookProject({ git: false });
    withPackage(project);
    const current = antigravityHooks(project.root);
    const old = JSON.parse(current);
    old['ark-write-gate'].PreToolUse[0].matcher = 'write_to_file|replace_file_content|multi_replace_file_content';
    const file = `${JSON.stringify({ mine: { Stop: [{ command: './x.sh' }] }, ...old }, null, 2)}\n`;
    project.write(FILES.antigravity, file);
    expect(detectWritePathCapabilities(project.root, 'antigravity').capabilities['hard-write']).toBe(false);
    expect(removeAntigravityArkHook(file, current).status).toBe('removed');
    const upgraded = addMissingArkHooks(FILES.antigravity, file, current)!;
    expect(JSON.parse(upgraded)).toEqual({ mine: { Stop: [{ command: './x.sh' }] }, ...JSON.parse(current) });
    project.write(FILES.antigravity, upgraded);
    expect(detectWritePathCapabilities(project.root, 'antigravity').capabilities['hard-write']).toBe(true);
  });
});
