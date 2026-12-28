/** A small git project and a real host-hook process for it. */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runShellHook } from '../../bin/lib/shell-hook.mjs';
import { runStopHook } from '../../bin/lib/stop-hook.mjs';

export const HOSTS = ['claude', 'codex', 'cursor', 'grok', 'antigravity'] as const;
export type Host = (typeof HOSTS)[number];

const MCP = path.join(process.cwd(), 'bin', 'ark-mcp.mjs');

export const FORBIDDEN = "import { db } from '../infra/db';\nexport const bad = db;\n";

export interface HookProject {
  root: string;
  /** TMPDIR of the hook processes: their session memory stays inside the test. */
  tmp: string;
  write(relative: string, content: string): void;
  sh(script: string): void;
  git(...args: string[]): void;
  hook(mode: string, format: string, payload: unknown, options?: { cwd?: string; env?: Record<string, string> }): HookResult;
  /** The same check inside this process, without the launcher. */
  hookInProcess(mode: '--stop-hook' | '--shell-hook', format: string, payload: unknown): Promise<HookResult>;
}

export interface HookResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

const roots: string[] = [];

export function removeHookProjects() {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
}

export function hookProject({ git = true, commit = true } = {}): HookProject {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-host-hook-')));
  roots.push(base);
  const root = path.join(base, 'project');
  const tmp = path.join(base, 'tmp');
  const home = path.join(base, 'home');
  for (const directory of [root, tmp, home]) fs.mkdirSync(directory);
  const env = {
    ...process.env,
    HOME: home,
    TMPDIR: tmp,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@example.com',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@example.com',
  };
  const project: HookProject = {
    root,
    tmp,
    write(relative, content) {
      const file = path.join(root, relative);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    },
    sh: (script) => void execFileSync('/bin/sh', ['-c', script], { cwd: root, env, stdio: 'pipe' }),
    git: (...args) =>
      void execFileSync('git', args, { cwd: root, env, stdio: 'pipe' }),
    hook(mode, format, payload, { cwd = root, env: extra = {} } = {}) {
      const result = spawnSync(
        process.execPath,
        [MCP, mode, '--format', format, '--root', '.', '--config', 'ark.config.json'],
        { cwd, env: { ...env, ...extra }, input: JSON.stringify(payload), encoding: 'utf8' }
      );
      return { status: result.status, stdout: result.stdout, stderr: result.stderr };
    },
    async hookInProcess(mode, format, payload) {
      const run = mode === '--stop-hook' ? runStopHook : runShellHook;
      const argv = ['node', MCP, mode, '--format', format, '--root', '.', '--config', 'ark.config.json'];
      const before = { cwd: process.cwd(), env: { ...process.env } };
      Object.assign(process.env, env);
      process.chdir(root);
      try {
        return await run({ argv, hookInput: JSON.stringify(payload), format });
      } finally {
        process.chdir(before.cwd);
        for (const name of Object.keys(env)) {
          if (before.env[name] === undefined) delete process.env[name];
          else process.env[name] = before.env[name];
        }
      }
    },
  };
  project.write(
    'ark.config.json',
    `${JSON.stringify(
      {
        schemaVersion: '1.0',
        include: ['src', 'packages'],
        layers: [
          { name: 'Domain', patterns: ['src/domain/**'] },
          { name: 'Infra', patterns: ['src/infra/**'] },
        ],
        rules: [{ from: 'Domain', to: 'Infra', allowed: false }],
      },
      null,
      2
    )}\n`
  );
  project.write('src/domain/a.ts', 'export const a = 1;\n');
  project.write('src/infra/db.ts', 'export const db = 1;\n');
  if (git) project.git('init', '-q');
  if (git && commit) {
    project.git('add', '-A');
    project.git('commit', '-qm', 'start');
  }
  return project;
}
