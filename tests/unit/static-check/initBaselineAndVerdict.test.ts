/** `init --baseline`, the printed baseline remedy, and one verdict in check, status, and report. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { lastCheckVerdictFacts } from '../../../bin/lib/upstream-report.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ARK = path.join(REPO, 'bin/ark.mjs');
const ARK_CHECK = path.join(REPO, 'bin/ark-check.mjs');

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const PORT = 'export const save = () => 1;\nexport type Row = { id: string };\n';
const VALUE_EDGE = 'import { save } from "../infrastructure/b";\nexport const a = save();\n';
const TYPE_EDGE = 'import type { Row } from "../infrastructure/b";\nexport const a = (row: Row) => row.id;\n';

function project(domain: string): string {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-init-baseline-')));
  roots.push(root);
  write(root, 'package.json', `${JSON.stringify({ name: 'fx' }, null, 2)}\n`);
  write(root, 'package-lock.json', '{"lockfileVersion":3}\n');
  write(root, 'src/domain/a.ts', domain);
  write(root, 'src/infrastructure/b.ts', PORT);
  return root;
}

function write(root: string, rel: string, body: string) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), body);
}

const run = (bin: string, root: string, ...args: string[]) =>
  spawnSync(process.execPath, [bin, ...args], { cwd: root, encoding: 'utf8' });
const initLayers = (root: string) => {
  const result = run(ARK_CHECK, root, '--root', root, '--init', '--preset', 'hexagonal');
  expect(result.status, result.stderr).toBe(0);
};
const init = (root: string) =>
  run(ARK, root, 'init', '--root', root, '--baseline', '--yes', '--tools', 'claude', '--preset', 'hexagonal', '--no-install');

describe('ark init --baseline', () => {
  it('freezes the debt, passes, and a new violation is still denied', () => {
    const root = project(VALUE_EDGE);
    const result = init(root);
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(fs.existsSync(path.join(root, '.ark-baseline.json'))).toBe(true);

    write(root, 'src/domain/new.ts', VALUE_EDGE);
    const check = run(ARK_CHECK, root, '--root', root, '--strict-merge', '--baseline', '.ark-baseline.json');
    expect(check.status).toBe(1);
    expect(check.stdout + check.stderr).toContain('src/domain/new.ts');
  });

  it('gives the agent files the check that passes, and keeps the text of the user', () => {
    const root = project(VALUE_EDGE);
    write(root, 'AGENTS.md', '# Our team\n\nMine: `ark-check --root . --config ark.config.json --strict-merge`.\n');
    expect(init(root).status).toBe(0);
    const agents = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
    expect(agents).toContain('--config ark.config.json --strict-merge`.\n');
    const commands = agents.match(/ark-check --root \. .*?--strict-config[^`\n]*/g) ?? [];
    expect(commands.length).toBeGreaterThan(1);
    for (const command of commands) expect(command).toMatch(/--strict-config --baseline \.ark-baseline\.json\b/);
    expect(run(ARK, root, 'agents-md', '--check').status).toBe(0);

    const plain = project(VALUE_EDGE);
    expect(init(plain).status).toBe(0);
    const upgrade = JSON.parse(run(ARK, plain, 'upgrade', '--no-install', '--json').stdout);
    const states = new Map(upgrade.assets.map((asset: { path: string; state: string }) => [asset.path, asset.state]));
    expect(states.get('AGENTS.md')).toBe('current');
    // A second write finds nothing to change.
    const again = run(ARK_CHECK, plain, '--root', plain, '--update-baseline', '--contract-session');
    expect(again.stdout).toContain('No existing check scripts');
  });

  it('takes the flag out again when the last debt is gone', () => {
    const root = project(VALUE_EDGE);
    expect(init(root).status).toBe(0);
    const files = ['AGENTS.md', 'package.json', '.github/workflows/ark-check.yml'];
    const named = () => files.map((file) => fs.readFileSync(path.join(root, file), 'utf8').includes('--baseline'));
    expect(named()).toEqual([true, true, true]);
    write(root, 'src/domain/a.ts', 'export const a = 1;\n');
    const freeze = run(ARK_CHECK, root, '--root', root, '--update-baseline', '--contract-session');
    expect(freeze.status, freeze.stderr).toBe(0);
    expect(freeze.stdout).toContain('Removed --baseline from: AGENTS.md, package.json');
    expect(named()).toEqual([false, false, false]);
    const upgrade = JSON.parse(run(ARK, root, 'upgrade', '--no-install', '--json').stdout);
    const states = new Map(upgrade.assets.map((asset: { path: string; state: string }) => [asset.path, asset.state]));
    expect(files.filter((file) => file !== 'package.json').map((file) => states.get(file))).toEqual(['current', 'current']);
  });

  it('adopts on a branch with product commits and with uncommitted edits', () => {
    const git = (root: string, ...args: string[]) =>
      expect(spawnSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args]).status).toBe(0);
    for (const committed of [true, false]) {
      const root = project('export const a = 1;\n');
      git(root, 'init', '-q', '-b', 'main');
      git(root, 'add', '.');
      git(root, 'commit', '-qm', 'product');
      if (committed) git(root, 'checkout', '-qb', 'feat');
      write(root, 'src/domain/a.ts', VALUE_EDGE);
      if (committed) git(root, 'commit', '-qam', 'feature');
      const result = init(root);
      expect(result.status, result.stdout + result.stderr).toBe(0);
      expect(fs.existsSync(path.join(root, '.ark-baseline.json'))).toBe(true);

      // The contract is in the base now, so a mixed change is denied again.
      git(root, 'add', '.');
      git(root, 'commit', '-qm', 'adopt');
      git(root, 'branch', '-f', committed ? 'main' : 'other');
      write(root, 'src/domain/new.ts', VALUE_EDGE);
      const grow = run(ARK_CHECK, root, '--root', root, '--update-baseline', '--contract-session');
      expect(grow.status).toBe(0);
      const mixed = run(ARK_CHECK, root, '--root', root, '--update-baseline', '--contract-session');
      expect(mixed.status, mixed.stdout + mixed.stderr).toBe(1);
      expect(mixed.stderr).toContain('mixes the constitution');
    }
  });

  it('passes on a tree with no debt', () => {
    const root = project('export const a = 1;\n');
    const result = init(root);
    expect(result.status, result.stdout + result.stderr).toBe(0);
  });
});

describe('missing baseline', () => {
  it('prints a command that writes it', () => {
    const root = project(VALUE_EDGE);
    initLayers(root);
    const check = run(ARK_CHECK, root, '--root', root, '--baseline', 'debt.json');
    const text = check.stdout + check.stderr;
    const command = /Generate it with: .*?ark-check (--update-baseline.*)/.exec(text);
    expect(command, text).not.toBeNull();
    const args = command![1].replace(/[.)]*$/, '').split(/\s+/);
    const fixed = run(ARK_CHECK, root, ...args);
    expect(fixed.status, fixed.stdout + fixed.stderr).toBe(0);
    expect(run(ARK_CHECK, root, '--root', root, '--strict-config', '--baseline', 'debt.json').status).toBe(0);
  });
});

describe('verdict of the last check', () => {
  function verdicts(domain: string) {
    const root = project(domain);
    initLayers(root);
    run(ARK_CHECK, root, '--root', root, '--report', '.ark/reports/latest.html', '--no-open');
    const status = JSON.parse(run(ARK, root, 'status', '--root', root, '--json').stdout);
    return { check: run(ARK_CHECK, root, '--root', root, '--strict-config').status, status };
  }

  it('type-only debt is a pass with 0 blocking findings', () => {
    const { check, status } = verdicts(TYPE_EDGE);
    expect(check).toBe(0);
    expect(status.lastCheck).toMatchObject({ verdict: 'pass', activeViolations: 0, nonBlockingDebt: 1 });
    expect(JSON.stringify(status)).not.toContain('fix-active-violations');
  });

  it('a value import is a fail with 1 blocking finding', () => {
    const { check, status } = verdicts(VALUE_EDGE);
    expect(check).toBe(1);
    expect(status.lastCheck).toMatchObject({ verdict: 'fail', activeViolations: 1 });
    expect(JSON.stringify(status)).toContain('fix-active-violations');
  });

  it('reads a report of an older version', () => {
    expect(lastCheckVerdictFacts({ ok: true, activeViolations: 1 })).toMatchObject({ verdict: 'pass' });
    expect(lastCheckVerdictFacts({ ok: false, activeViolations: 3 })).toMatchObject({ verdict: 'fail', active: 3 });
  });
});
