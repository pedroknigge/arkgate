/** `agents-md --write` is advised after each upgrade; host removal must still work after it. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { withoutCompactHost } from '../../../bin/lib/compact-router.mjs';
import { annotateApplyHonesty } from '../../../bin/lib/start-preview.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ARK = path.join(REPO, 'bin/ark.mjs');
const ARK_CHECK = path.join(REPO, 'bin/ark-check.mjs');
const VERSION = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).version as string;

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

function project(withManifest = true): string {
  const root = temp('ark-host-');
  fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src/domain/a.ts'), 'export const a = 1;\n');
  if (withManifest) {
    const pkg = { name: 'fx', devDependencies: { arkgate: `^${VERSION}` } };
    fs.writeFileSync(path.join(root, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{"lockfileVersion":3}\n');
  }
  return root;
}

const run = (bin: string, root: string, ...args: string[]) =>
  spawnSync(process.execPath, [bin, ...args], { cwd: root, encoding: 'utf8' });
const startClaude = (root: string) => {
  const result = run(ARK, root, 'start', '--apply', '--yes', '--no-install', '--preset', 'hexagonal', '--tools', 'claude');
  expect(result.status, result.stdout + result.stderr).toBe(0);
};
const read = (root: string, rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('start --remove-host after agents-md --write', () => {
  it('removes the host, keeps the text of the user, and leaves a green strict check', () => {
    const root = project();
    startClaude(root);
    fs.appendFileSync(path.join(root, 'AGENTS.md'), '\n## Our rules\n\nMine.\n');
    const refreshed = run(ARK, root, 'agents-md', '--write');
    expect(refreshed.status, refreshed.stderr).toBe(0);
    expect(refreshed.stdout).toContain('AGENTS.md');
    expect(refreshed.stdout).toContain('CLAUDE.md');

    const removed = run(ARK, root, 'start', '--apply', '--yes', '--no-install', '--remove-host', 'claude');
    expect(removed.status, removed.stdout + removed.stderr).toBe(0);
    expect(removed.stdout).not.toContain('left untouched');
    const agents = read(root, 'AGENTS.md');
    expect(agents).not.toContain('selected host is `claude`');
    expect(agents).toContain('## Our rules\n\nMine.\n');
    expect(fs.existsSync(path.join(root, '.claude/settings.json'))).toBe(false);

    const strict = run(ARK_CHECK, root, '--root', root, '--config', 'ark.config.json', '--strict-merge');
    expect(strict.stdout + strict.stderr).not.toContain('Missing');
    expect(strict.status, strict.stdout + strict.stderr).toBe(0);
  });

  it('removes a hook file that another version wrote, and keeps an edited one', () => {
    for (const edited of [false, true]) {
      // No package.json: the hook has the pinned one-shot runner.
      const root = project(false);
      startClaude(root);
      const hook = path.join(root, '.claude/settings.json');
      if (edited) fs.writeFileSync(hook, read(root, '.claude/settings.json').replace('--fail-on-new-smells', '--mine'));
      // Now the runner of the project is the local one.
      const pkg = { name: 'fx', devDependencies: { arkgate: `^${VERSION}` } };
      fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify(pkg));
      fs.writeFileSync(path.join(root, 'package-lock.json'), '{"lockfileVersion":3}\n');
      const removed = run(ARK, root, 'start', '--apply', '--yes', '--no-install', '--remove-host', 'claude');
      expect(removed.status, removed.stdout + removed.stderr).toBe(0);
      expect(fs.existsSync(hook)).toBe(edited);
    }
  });

  it('edits only the host lines, also with CRLF, and refuses another host', () => {
    const root = project();
    startClaude(root);
    const lf = `${read(root, 'AGENTS.md')}\nMine for \`claude\`.\n`;
    const next = withoutCompactHost(lf, root, 'claude');
    expect(next).toContain('Mine for `claude`.');
    expect(next).not.toContain('selected host is `claude`');
    const crlf = withoutCompactHost(lf.replace(/\n/g, '\r\n'), root, 'claude');
    expect(crlf?.replace(/\r\n/g, '\n')).toBe(next);
    expect(withoutCompactHost(lf, root, 'codex')).toBeNull();
    expect(withoutCompactHost('# Ours\n', root, 'claude')).toBeNull();
  });
});

describe('printed start command', () => {
  it.each([true, false])('names a runner that exists (package.json: %s) and gives the same plan', (withManifest) => {
    const root = project(withManifest);
    const args = ['start', '--root', root, '--tools', 'codex', '--preset', 'hexagonal', '--no-install'];
    const json = run(ARK, root, ...args, '--json');
    expect(json.status, json.stderr).toBe(0);
    const preview = JSON.parse(json.stdout) as { applyCommand: string; changes: Array<{ path: string }> };
    expect(preview.applyCommand).toMatch(new RegExp(`^npx -y -p arkgate@${VERSION.replaceAll('.', '\\.')} arkgate start `));

    // A fake npx that runs this checkout: the command must work with no global arkgate.
    const bin = temp('ark-npx-');
    fs.writeFileSync(
      path.join(bin, 'npx'),
      `#!/bin/sh\n[ "$1 $2 $3 $4" = "-y -p arkgate@${VERSION} arkgate" ] || exit 97\nshift 4\nexec "${process.execPath}" "${ARK}" "$@"\n`,
      { mode: 0o755 }
    );
    const applied = spawnSync('/bin/sh', ['-c', `${preview.applyCommand} --yes`], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:/usr/bin:/bin` },
    });
    expect(applied.status, applied.stdout + applied.stderr).toBe(0);
    for (const change of preview.changes) {
      expect([change.path, fs.existsSync(path.join(root, change.path))]).toEqual([change.path, true]);
    }
  });
});

describe('annotateApplyHonesty', () => {
  const decisions = (check: object) => annotateApplyHonesty({}, check).unresolvedDecisions.join('\n');

  it('names a root tool config only when there is one', () => {
    expect(decisions({ ok: false, arkCreated: [], violationCount: 3 })).toMatch(/would fail with 3 finding/);
    expect(decisions({ ok: false, violationCount: 3 })).not.toContain('root tool config');
    const placed = { ok: false, arkCreated: [{ file: 'vite.config.ts', ruleId: 'X' }], violationCount: 1 };
    expect(decisions(placed)).toContain('would fail on vite.config.ts (X). A root tool config');
    expect(decisions({ ok: true, arkCreated: [] })).toBe('');
  });
});
