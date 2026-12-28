import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const ARK = path.resolve('bin/ark.mjs');
const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

function project() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-preview-links-')));
  directories.push(base);
  const root = path.join(base, 'app');
  fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"app","private":true}\n');
  fs.writeFileSync(path.join(root, 'src/domain/a.ts'), 'export const a = 1;\n');
  return { base, root };
}

function start(root: string, ...args: string[]) {
  const run = spawnSync(process.execPath, [ARK, 'start', '--root', root, '--tools', 'claude', '--no-install', ...args], {
    encoding: 'utf8',
    env: { ...process.env, HOME: path.dirname(root) },
  });
  expect(run.status, run.stderr).toBe(0);
  return run.stdout;
}

const plan = (root: string) =>
  JSON.parse(start(root, '--json')) as { changes: Array<{ path: string }>; unresolvedDecisions: string[] };

describe('ark start and links in the project', () => {
  it.each([
    ['a relative link', () => 'CLAUDE.md'],
    ['an absolute link', (root: string) => path.join(root, 'CLAUDE.md')],
  ])('the preview does not write through %s', (_name, target) => {
    const { root } = project();
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# mine\n');
    fs.symlinkSync(target(root), path.join(root, 'AGENTS.md'));

    const { changes } = plan(root);
    expect(fs.readFileSync(path.join(root, 'CLAUDE.md'), 'utf8')).toBe('# mine\n');
    expect(changes.map((change) => change.path)).toContain('CLAUDE.md');

    start(root, '--apply');
    expect(fs.lstatSync(path.join(root, 'AGENTS.md')).isSymbolicLink()).toBe(true);
    const text = fs.readFileSync(path.join(root, 'CLAUDE.md'), 'utf8');
    expect(text).toContain('# mine');
    expect(text).toContain('ark.config.json');
  });

  it.each([
    ['a file', true],
    ['nothing', false],
  ])('leaves a link to %s outside the project alone, and names it', (_name, exists) => {
    const { base, root } = project();
    const shared = path.join(base, 'shared.md');
    if (exists) fs.writeFileSync(shared, '# shared\n');
    fs.symlinkSync('../shared.md', path.join(root, 'AGENTS.md'));

    for (const args of [[], ['--apply']]) {
      const output = start(root, ...args);
      expect(output).toContain('AGENTS.md is a link to a place outside this project');
      expect(fs.existsSync(shared) && fs.readFileSync(shared, 'utf8')).toBe(exists && '# shared\n');
    }
  });

  it('plans for source behind a link and for a link to a parent directory', () => {
    const { base, root } = project();
    fs.mkdirSync(path.join(base, 'common'));
    fs.writeFileSync(path.join(base, 'common/c.ts'), 'export const c = 1;\n');
    fs.symlinkSync('../../common', path.join(root, 'src/common'));
    fs.symlinkSync('..', path.join(root, 'up'));
    const { changes } = plan(root);
    expect(changes.map((change) => change.path)).toContain('ark.config.json');
    expect(changes.some((change) => /^(?:src\/common|up)\//.test(change.path))).toBe(false);
  });
});
