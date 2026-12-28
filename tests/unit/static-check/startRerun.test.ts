/** A second `ark start`, a removed host, and the setup commands on the supported Node versions. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { withCompactHost } from '../../../bin/lib/compact-router.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ARK = path.join(REPO, 'bin/ark.mjs');
const ARK_CHECK = path.join(REPO, 'bin/ark-check.mjs');
const VERSION = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).version as string;
const NOTES = '\n## Team notes\n\n- Never touch the billing tables by hand.\n';

// Each case starts several CLI processes.
vi.setConfig({ testTimeout: 180_000 });

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function temp(prefix: string): string {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  roots.push(root);
  return root;
}

function project(files: Record<string, string> = {}): string {
  const root = temp('ark-rerun-');
  const all = {
    'package.json': `${JSON.stringify({ name: 'fx' }, null, 2)}\n`,
    'package-lock.json': '{"lockfileVersion":3}\n',
    'src/domain/a.ts': 'export const a = 1;\n',
    ...files,
  };
  for (const [rel, body] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  }
  return root;
}

/** No agent host in the environment, and a home of its own. */
function env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const home = temp('ark-rerun-home-');
  return { PATH: process.env.PATH, HOME: home, CODEX_HOME: path.join(home, '.codex'), ...extra };
}

const run = (bin: string, cwd: string, args: string[], extra: Record<string, string> = {}) => {
  const result = spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8', env: env(extra) });
  return { status: result.status, text: `${result.stdout}${result.stderr}` };
};
function start(root: string, ...args: string[]): string {
  const { status, text } = run(ARK, root, ['start', '--apply', '--yes', '--no-install', '--preset', 'hexagonal', ...args]);
  expect(status, text).toBe(0);
  return text;
}
const read = (root: string, rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('a second start --apply', () => {
  it('keeps the text that the user added to AGENTS.md', () => {
    const root = project();
    start(root, '--tools', 'claude');
    const generated = read(root, 'AGENTS.md');
    fs.appendFileSync(path.join(root, 'AGENTS.md'), NOTES);

    expect(start(root, '--tools', 'claude')).toContain('nothing to change');
    expect(read(root, 'AGENTS.md')).toBe(generated + NOTES);

    // Another host changes only the lines that name the host.
    start(root, '--tools', 'cursor');
    const cursor = read(root, 'AGENTS.md');
    expect(cursor).toContain(NOTES);
    expect(cursor).toContain('compact-router host=cursor');
    expect(cursor).toContain('The selected host is `cursor`.');
    expect(cursor).toContain('--skills-only --tools cursor`');
    expect(cursor.replaceAll('cursor', 'claude')).toBe(generated + NOTES);
  });

  it('writes the whole router again when nobody edited it', () => {
    const root = project();
    start(root, '--tools', 'claude');
    start(root, '--tools', 'cursor');
    const cursor = read(root, 'AGENTS.md');
    const fresh = project();
    start(fresh, '--tools', 'cursor');
    expect(cursor).toBe(read(fresh, 'AGENTS.md'));
    // Without the record there is no proof of the version, but the text is the current template.
    fs.rmSync(path.join(root, 'ark.managed.json'));
    start(root, '--tools', 'claude');
    expect(read(root, 'AGENTS.md')).toContain('compact-router host=claude');
  });

  it('keeps the host of AGENTS.md when no host is named or detected', () => {
    const root = project();
    start(root, '--tools', 'claude');
    const before = read(root, 'AGENTS.md');
    const workflow = path.join(root, '.github/workflows/ark-check.yml');
    fs.rmSync(workflow);
    start(root);
    expect(fs.existsSync(workflow)).toBe(true);
    expect(read(root, 'AGENTS.md')).toBe(before);

    // A removed host is not selected again.
    start(root, '--remove-host', 'claude');
    start(root);
    expect(read(root, 'AGENTS.md')).toContain('compact-router host=none');
    expect(fs.existsSync(path.join(root, '.claude/settings.json'))).toBe(false);
  });

  it('a router behind a link does not stop the run', () => {
    const root = project();
    start(root, '--tools', 'claude');
    const text = read(root, 'AGENTS.md');
    fs.renameSync(path.join(root, 'AGENTS.md'), path.join(root, 'CLAUDE.md'));
    fs.symlinkSync('CLAUDE.md', path.join(root, 'AGENTS.md'));
    start(root, '--tools', 'claude');
    expect(read(root, 'CLAUDE.md')).toBe(text);
  });
});

it('withCompactHost adds, changes, and removes a host', () => {
  const root = project();
  start(root);
  const none = `${read(root, 'AGENTS.md')}${NOTES}`;
  const claude = withCompactHost(none, root, 'none', 'claude');
  expect(claude).toContain('--skills-only --tools claude`');
  expect(withCompactHost(claude!, root, 'claude', 'none')).toBe(none);
  expect(withCompactHost(none, root, 'claude', 'cursor')).toBeNull();
});

it.each(['gemini', 'windsurf', 'cline', 'claude', 'cursor'])(
  'start --remove-host %s removes the MCP registration that --with-mcp wrote for it',
  (host) => {
    const root = project();
    start(root, '--tools', host, '--with-mcp');
    const file = host === 'cursor' ? '.cursor/mcp.json' : '.mcp.json';
    expect(read(root, file)).toContain('"ark"');
    expect(start(root, '--remove-host', host)).toContain(file);
    expect(fs.existsSync(path.join(root, file))).toBe(false);
  }
);

describe('the next command after start --apply', () => {
  const pinned = `npx -y -p arkgate@${VERSION} ark-check`;

  it('names the project when the user is in another directory', () => {
    const root = path.join(project(), 'r x');
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/domain/a.ts'), 'export const a = 1;\n');
    const text = start(path.dirname(root), '--root', 'r x', '--tools', 'claude');
    expect(text).toContain(`Next: ${pinned} --root '${root}' --doctor`);
  });

  it('stays short in the project itself', () => {
    const root = project({ 'package.json': `{"devDependencies":{"arkgate":"^${VERSION}"}}\n` });
    expect(start(root, '--tools', 'claude')).toContain('Next: npx ark-check --doctor');
  });
});

it('one apply on Bun writes the Bun runner in each file', () => {
  const root = project({ 'bun.lock': '{}\n' });
  fs.rmSync(path.join(root, 'package-lock.json'));
  const bin = temp('ark-bun-');
  fs.writeFileSync(path.join(bin, 'bun'), '#!/bin/sh\necho "$@" > bun-args\n', { mode: 0o755 });
  const { status, text } = run(
    ARK,
    root,
    ['start', '--apply', '--yes', '--preset', 'hexagonal', '--tools', 'claude'],
    { PATH: `${bin}:${process.env.PATH}` }
  );
  expect(status, text).toBe(0);
  expect(read(root, 'bun-args')).toBe(`add -d arkgate@^${VERSION}\n`);
  for (const rel of ['package.json', '.claude/settings.json', 'AGENTS.md', '.github/workflows/ark-check.yml']) {
    expect([rel, read(root, rel).includes('npx -y -p')]).toEqual([rel, false]);
  }
  const check = run(ARK_CHECK, root, ['--root', root, '--config', 'ark.config.json', '--strict-merge']);
  expect(check.text).not.toContain("doesn't match this repo's package manager");
});

describe('Node 18: a CommonJS require cannot load an ES module', () => {
  it('no shipped module requires a file of this package', () => {
    const files = fs
      .readdirSync(path.join(REPO, 'bin'), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.mjs'));
    expect(files.length).toBeGreaterThan(100);
    const found = files.filter((file) => /\brequire\w*\(\s*['"]\.[^'"]*\.mjs['"]/.test(read(REPO, `bin/${file}`)));
    expect(found).toEqual([]);
  });

  const flag = '--no-experimental-require-module';
  it.runIf(process.allowedNodeEnvironmentFlags.has(flag))('start and --install-agent-gates run', () => {
    const root = project();
    const extra = { NODE_OPTIONS: flag };
    const started = run(ARK, root, ['start', '--apply', '--yes', '--no-install', '--tools', 'claude', '--preset', 'hexagonal'], extra);
    expect(started.status, started.text).toBe(0);
    const installed = run(ARK_CHECK, root, ['--root', root, '--install-agent-gates', '--tools', 'claude'], extra);
    expect(installed.status, installed.text).toBe(0);
  });
});
