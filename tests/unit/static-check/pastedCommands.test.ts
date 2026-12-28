/** Commands that Ark prints for the user to paste: each one must do what its text says. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reportPartialInstall } from '../../../bin/lib/install-activation.mjs';
import { shellQuote } from '../../../bin/lib/start-install-recovery.mjs';

const ARK = path.resolve('bin/ark.mjs');
const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8')) as { version: string };
/** The fixture has no local arkgate, so a paste needs the exact version. */
const RUNNER = `npx -y -p arkgate@${version} arkgate start`;
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function fixture(name = 'app') {
  const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-pasted-')));
  roots.push(parent);
  const root = path.join(parent, name);
  fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), '{ "name": "app", "private": true }\n');
  fs.writeFileSync(path.join(root, 'src/domain/order.ts'), 'export const order = 1;\n');
  return root;
}

function start(cwd: string, args: string[]) {
  const result = spawnSync(process.execPath, [ARK, 'start', ...args], { cwd, encoding: 'utf8' });
  expect(result.status, result.stderr || result.stdout).toBe(0);
  return result.stdout;
}

/** Runs a printed `… arkgate start` line through a shell, as a paste does. */
function paste(cwd: string, command: string) {
  expect(command.startsWith(RUNNER), command).toBe(true);
  const args = command.slice(RUNNER.length - 'start'.length);
  const result = spawnSync('sh', ['-c', `"${process.execPath}" "${ARK}" ${args}`], { cwd, encoding: 'utf8' });
  expect(result.status, result.stderr || result.stdout).toBe(0);
  return result.stdout;
}

const applyLine = (output: string) => output.match(/^Apply this plan with: (.*)$/m)?.[1] ?? '';

describe('ark start', () => {
  it('the apply command keeps the host, the MCP choice, the shape, and the project', () => {
    const root = fixture('my app');
    const flags = ['--tools', 'codex', '--with-mcp', '--preset', 'layered', '--no-install'];
    const inside = applyLine(start(root, flags));
    expect(inside).toBe(`${RUNNER} --apply --tools codex --preset layered --with-mcp --no-install`);

    const outside = applyLine(start(path.dirname(root), ['--root', root, ...flags]));
    expect(outside).toBe(inside.replace('--apply', `--root '${root}' --apply`));
    paste(path.dirname(root), outside);
    expect(fs.existsSync(path.join(root, '.codex/hooks.json'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.codex/config.toml'))).toBe(true);
  }, 180_000);

  it('host removal claims no MCP server and restores what it removed', () => {
    const root = fixture('my app');
    const files = ['.codex/hooks.json', '.codex/config.toml'];
    const present = () => files.filter((file) => fs.existsSync(path.join(root, file)));
    start(root, ['--tools', 'codex', '--with-mcp', '--preset', 'layered', '--no-install', '--apply']);
    expect(present()).toEqual(files);

    const plan = JSON.parse(start(root, ['--remove-host', 'codex', '--no-install', '--json']));
    expect(plan.commands).toEqual([`${RUNNER} --tools codex --with-mcp --apply`]);
    const apply = applyLine(start(root, ['--remove-host', 'codex', '--no-install']));
    expect(apply).toBe(`${RUNNER} --apply --remove-host codex --no-install`);
    const removed = paste(root, apply);
    expect(removed).toContain('delete .codex/config.toml');
    expect(removed).not.toContain('MCP server is configured');
    expect(present()).toEqual([]);

    paste(root, `${plan.commands[0]} --no-install`);
    expect(present()).toEqual(files);
    fs.rmSync(path.join(root, '.codex/config.toml'));
    const withoutMcp = JSON.parse(start(root, ['--remove-host', 'codex', '--no-install', '--json']));
    expect(withoutMcp.commands[0]).not.toContain('--with-mcp');
  }, 180_000);
});

it('the recovery command after a partial install repeats the opt-in flags', () => {
  const lines: string[] = [];
  const error = vi.spyOn(console, 'error').mockImplementation((line = '') => void lines.push(String(line)));
  const report = (extra: object) => {
    lines.length = 0;
    reportPartialInstall({
      root: fixture(),
      tools: new Set(['claude']),
      results: [{ relativePath: '.mcp.json', status: 'failed' }],
      homeResults: [],
      earlyWritten: [],
      codexMcp: null,
      runtimeActivation: null,
      ...extra,
    });
    return lines.find((line) => line.includes('re-run')) ?? '';
  };
  try {
    expect(report({ withMcp: true, codexHome: true })).toMatch(
      /--install-agent-gates --tools claude --with-mcp --codex-home\.$/
    );
    expect(report({})).toMatch(/--install-agent-gates --tools claude\.$/);
  } finally {
    error.mockRestore();
  }
});

it('shellQuote leaves a simple path or list bare and quotes the rest', () => {
  expect(['/opt/app', 'codex,claude'].map(shellQuote)).toEqual(['/opt/app', 'codex,claude']);
  expect(shellQuote("/a b/it's")).toBe(`'/a b/it'"'"'s'`);
});
