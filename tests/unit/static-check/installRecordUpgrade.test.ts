/**
 * An install that the user did not edit must upgrade cleanly, and a file that the user edited must
 * stay. The proof is `ark.managed.json`, or the known templates of 4.8.24 to 4.10.2, which wrote no
 * record.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { planProjectionUpgrade } from '../../../bin/lib/agent-projection-command.mjs';
import { buildManagedAssetCatalog } from '../../../bin/lib/install-migrate.mjs';
import { isUnmodifiedLegacyGate } from '../../../bin/lib/legacy-gate-identity.mjs';
import { applyManagedUpgrade, planManagedUpgrade } from '../../../bin/lib/managed-upgrade.mjs';
import { KNOWN_TOOLS } from '../../../bin/lib/skill-install.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ARK = path.join(REPO, 'bin/ark.mjs');
const ARK_CHECK = path.join(REPO, 'bin/ark-check.mjs');
const PUBLISHED = JSON.parse(
  fs.readFileSync(path.join(REPO, 'tests/fixtures/managed-upgrade/install-4.10.2.json'), 'utf8')
) as Record<'full' | 'compact', Record<string, string>>;
const OLDER = JSON.parse(
  fs.readFileSync(path.join(REPO, 'tests/fixtures/managed-upgrade/install-older.json'), 'utf8')
) as Record<string, Record<string, string>>;
const HOOK_FILE = /(settings|hooks|ark-write-gate)\.json$/;
const RECORD = 'ark.managed.json';
const VERSION = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).version as string;

// Each case starts several CLI processes.
vi.setConfig({ testTimeout: 180_000 });

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function project(files: Record<string, string>): string {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-record-')));
  roots.push(root);
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  }
  return root;
}

const SOURCES = {
  'package.json': `${JSON.stringify({ name: 'fx', devDependencies: { arkgate: '^4.10.2' } }, null, 2)}\n`,
  'package-lock.json': '{"lockfileVersion":3}\n',
  'src/domain/a.ts': 'export const a = 1;\n',
  'src/infrastructure/b.ts': 'import { a } from "../domain/a";\nexport const b = a;\n',
};

function run(bin: string, root: string, args: string[]) {
  const home = path.join(root, '.home');
  return spawnSync(process.execPath, [bin, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, '.codex') },
  });
}

const read = (root: string, rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const readRecord = (root: string) =>
  JSON.parse(read(root, RECORD)) as {
    origin?: string;
    hosts: string[];
    assets: Array<{ path: string; templateId: string; contentIdentity: string; baseHash: string }>;
  };
const identity = (text: string) => `sha256:${createHash('sha256').update(text).digest('hex')}`;

/** Make a file look like the untouched output of another Ark version. */
function asWrittenByAnotherVersion(root: string, rel: string, text: string) {
  fs.writeFileSync(path.join(root, rel), text);
  const record = readRecord(root);
  const entry = record.assets.find((asset) => asset.path === rel);
  if (!entry) throw new Error(`${rel} has no record`);
  entry.contentIdentity = identity(text);
  entry.baseHash = identity(text);
  fs.writeFileSync(path.join(root, RECORD), `${JSON.stringify(record, null, 2)}\n`);
}

/** State of each complete file. The Ark block in an instruction file is an asset of its own. */
const statesOf = (root: string, options = {}) =>
  new Map(
    planManagedUpgrade(root, options)
      .assets.filter((asset) => asset.kind !== 'projection')
      .map((asset) => [asset.path, asset.state])
  );

function start(root: string, ...args: string[]) {
  const result = run(ARK, root, [
    'start', '--root', root, '--apply', '--yes', '--no-install', '--preset', 'hexagonal', ...args,
  ]);
  expect(result.status, result.stdout + result.stderr).toBe(0);
}

function upgrade(root: string, ...args: string[]) {
  const preview = run(ARK, root, ['upgrade', '--no-install', '--json', ...args]);
  expect(preview.status, preview.stdout + preview.stderr).toBe(0);
  const digest = (JSON.parse(preview.stdout) as { planDigest: string }).planDigest;
  return run(ARK, root, ['upgrade', '--no-install', '--apply', '--plan-digest', digest, ...args]);
}

/** With the package on disk, Ark generates the hook commands that a real install gets. */
function installPackage(root: string) {
  fs.mkdirSync(path.join(root, 'node_modules/.bin'), { recursive: true });
  fs.symlinkSync(REPO, path.join(root, 'node_modules/arkgate'), 'dir');
  fs.symlinkSync('../arkgate/bin/ark-mcp.mjs', path.join(root, 'node_modules/.bin/arkgate-mcp'));
}

function expectGreenGate(root: string) {
  for (const flag of ['--strict-merge', '--require-gates']) {
    const checked = run(ARK_CHECK, root, ['--root', root, flag]);
    expect(checked.status, `${flag}\n${checked.stdout}${checked.stderr}`).toBe(0);
  }
}

describe('the merge gate accepts what this release generates', () => {
  const GREEN = { ...SOURCES, 'src/infrastructure/b.ts': 'export const b = 1;\n' };

  it.each(KNOWN_TOOLS)('start --apply --tools %s', (host) => {
    const root = project(GREEN);
    installPackage(root);
    start(root, '--tools', host);
    expectGreenGate(root);
  });

  it.each(['claude', 'codex'])('an upgrade of a compact 4.10.2 install for %s', (host) => {
    const { '.claude/settings.json': settings, ...compact } = PUBLISHED.compact;
    const codex = Object.fromEntries(Object.entries(PUBLISHED.full).filter(([rel]) => rel.startsWith('.codex/')));
    const root = project({
      ...GREEN,
      ...compact,
      ...(host === 'codex' ? codex : { '.claude/settings.json': settings }),
      'AGENTS.md': compact['AGENTS.md'].replace('compact-router host=claude', `compact-router host=${host}`),
    });
    installPackage(root);
    expectGreenGate(root);
    const applied = upgrade(root);
    expect(applied.status, applied.stdout + applied.stderr).toBe(0);
    expect(read(root, host === 'codex' ? '.codex/hooks.json' : '.claude/settings.json')).toContain("import(require('url')");
    expectGreenGate(root);
  });
});

describe.skipIf(process.platform === 'win32')('instruction files and host folders that are links', () => {
  const link = (root: string, name: string, target: string) => fs.symlinkSync(target, path.join(root, name));
  const kept = (text: string) => text.slice(text.indexOf('These files stay as they are:'));
  /** As the published release wrote it, for a check that the upgrade writes the other files. */
  const staleWorkflow = (root: string) =>
    asWrittenByAnotherVersion(root, '.github/workflows/ark-check.yml', 'name: older template\n');

  it('CLAUDE.md that is a link to AGENTS.md is one file with one block', () => {
    const root = project(SOURCES);
    start(root, '--tools', 'claude');
    link(root, 'CLAUDE.md', 'AGENTS.md');
    const before = read(root, 'AGENTS.md');
    const preview = run(ARK, root, ['upgrade', '--no-install']);
    expect(preview.stdout).not.toContain('CLAUDE.md');
    expect(preview.stdout).not.toContain('These files stay');

    const written = run(ARK, root, ['agents-md', '--write', '--root', root]);
    expect(written.stdout).toContain('(same-file) → CLAUDE.md');
    expect(read(root, 'AGENTS.md')).toBe(before);

    // The next release updates the file, because it still has no edit.
    asWrittenByAnotherVersion(root, 'AGENTS.md', before.replaceAll(VERSION, '4.0.0'));
    const applied = upgrade(root);
    expect(applied.status, applied.stdout + applied.stderr).not.toBe(2);
    expect(read(root, 'AGENTS.md')).toBe(before);
  });

  it('AGENTS.md that is a link to CLAUDE.md stays, and the Ark block in CLAUDE.md is updated', () => {
    const root = project(SOURCES);
    start(root, '--tools', 'claude');
    staleWorkflow(root);
    const before = read(root, 'AGENTS.md');
    fs.renameSync(path.join(root, 'AGENTS.md'), path.join(root, 'CLAUDE.md'));
    link(root, 'AGENTS.md', 'CLAUDE.md');
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), before.replaceAll(VERSION, '4.0.0'));

    const applied = upgrade(root);
    expect(kept(applied.stdout)).toContain('AGENTS.md — `AGENTS.md` is a link');
    expect(kept(applied.stdout)).not.toContain('--accept-path');
    expect(fs.lstatSync(path.join(root, 'AGENTS.md')).isSymbolicLink()).toBe(true);
    expect(read(root, 'CLAUDE.md')).toContain(`arkgateVersion=${VERSION} `);
    expect(read(root, 'CLAUDE.md')).toContain('- **profile:** `compact` · **host:** `claude`');
    expect(read(root, '.github/workflows/ark-check.yml')).toContain('jobs:');
    const named = run(ARK, root, ['upgrade', '--no-install', '--accept-path', 'AGENTS.md']);
    expect(named.status).not.toBe(0);
    expect(named.stderr).toContain('`AGENTS.md` is a link');
  });

  it.each(['shared/claude', '../ark-outside-claude'])('.claude that is a link to %s stays, and the other files are written', (target) => {
    const root = project(SOURCES);
    start(root, '--tools', 'claude');
    staleWorkflow(root);
    const folder = path.join(root, target);
    if (target.startsWith('..')) roots.push(folder);
    fs.mkdirSync(path.dirname(folder), { recursive: true });
    fs.renameSync(path.join(root, '.claude'), folder);
    link(root, '.claude', target);
    const settings = path.join(folder, 'settings.json');
    fs.writeFileSync(settings, read(root, '.claude/settings.json').replace('"timeout": 30', '"timeout": 31'));
    const before = fs.readFileSync(settings, 'utf8');

    const applied = upgrade(root);
    expect(kept(applied.stdout)).toContain('.claude/settings.json — `.claude` is a link');
    expect(fs.readFileSync(settings, 'utf8')).toBe(before);
    expect(read(root, '.github/workflows/ark-check.yml')).toContain('jobs:');
  });

  it('no command writes the Ark block through a link that leaves the project', () => {
    const root = project(SOURCES);
    start(root, '--tools', 'claude');
    const outside = project({ 'rules.md': read(root, 'AGENTS.md').replaceAll(VERSION, '4.0.0') });
    const before = read(outside, 'rules.md');
    fs.rmSync(path.join(root, 'AGENTS.md'));
    link(root, 'AGENTS.md', path.join(outside, 'rules.md'));

    expect(kept(upgrade(root).stdout)).not.toContain('agents-md --write');
    const written = run(ARK, root, ['agents-md', '--write', '--root', root]);
    expect(written.stdout).toContain('(link-outside-project) → AGENTS.md');
    expect(read(outside, 'rules.md')).toBe(before);
  });
});

describe('install record', () => {
  it('start records the files that it wrote; upgrade updates them and keeps an edited one', () => {
    const root = project(SOURCES);
    start(root, '--tools', 'claude');
    const record = readRecord(root);
    expect(record.origin).toBe('install');
    expect(record.assets.map((asset) => asset.path)).toEqual(
      expect.arrayContaining(['AGENTS.md', '.claude/settings.json', '.github/workflows/ark-check.yml'])
    );
    expect([...statesOf(root).values()].filter((state) => state !== 'current' && state !== 'missing')).toEqual([]);

    asWrittenByAnotherVersion(root, '.github/workflows/ark-check.yml', 'name: older template\n');
    fs.appendFileSync(path.join(root, 'AGENTS.md'), '\nMine.\n');
    const states = statesOf(root);
    expect(states.get('.github/workflows/ark-check.yml')).toBe('stale');
    expect(states.get('AGENTS.md')).toBe('customized');

    const applied = upgrade(root);
    expect(applied.stdout + applied.stderr).toContain('Applied');
    expect(read(root, '.github/workflows/ark-check.yml')).toContain('ark-check');
    expect(read(root, 'AGENTS.md')).toContain('\nMine.\n');
    expect(readRecord(root).origin).toBeUndefined();
  });

  it('Ark commands that rewrite a generated file keep its proof', () => {
    const root = project(SOURCES);
    start(root, '--tools', 'claude');
    const text = read(root, 'AGENTS.md').replaceAll(VERSION, '4.0.0');
    asWrittenByAnotherVersion(root, 'AGENTS.md', text);
    const written = run(ARK, root, ['agents-md', '--write', '--root', root]);
    expect(written.status, written.stderr).toBe(0);
    expect(read(root, 'AGENTS.md')).not.toBe(text);
    const entry = readRecord(root).assets.find((asset) => asset.path === 'AGENTS.md');
    expect(entry?.contentIdentity).toBe(identity(read(root, 'AGENTS.md')));
  });

  it('--install-agent-gates --force names the manifest and prints a remedy that works', () => {
    const root = project(SOURCES);
    start(root, '--tools', 'claude');
    expect(upgrade(root).stdout).toContain('Applied');
    fs.appendFileSync(path.join(root, '.github/workflows/ark-check.yml'), '# mine\n');
    fs.appendFileSync(path.join(root, 'AGENTS.md'), '\nMine.\n');

    const forced = run(ARK_CHECK, root, ['--install-agent-gates', '--compact', '--force', '--tools', 'claude']);
    const text = forced.stdout + forced.stderr;
    expect(text).not.toContain('undefined');
    expect(text).toContain(RECORD);

    const command = /--accept-path '?([^'\s]+)'?/.exec(text);
    expect(command?.[1].split(',')).toContain('.github/workflows/ark-check.yml');
    const applied = upgrade(root, '--accept-path', '.github/workflows/ark-check.yml');
    expect(applied.stdout).toContain('Applied');
    expect(read(root, '.github/workflows/ark-check.yml')).not.toContain('# mine');
    expect(read(root, 'AGENTS.md')).toContain('Mine.');
  });
});

describe('install record: what a release changes and what the user changes', () => {
  /** AGENTS.md as another version wrote it: only the version and the Ark block are different. */
  function upgradedWithOwnLine() {
    const root = project(SOURCES);
    start(root, '--tools', 'claude');
    asWrittenByAnotherVersion(root, '.github/workflows/ark-check.yml', 'name: older template\n');
    expect(upgrade(root).stdout).toContain('Applied');
    const { assets } = readRecord(root);
    const entry = assets.find((asset) => asset.path === 'AGENTS.md') as (typeof assets)[number] & { outsideIdentity?: string };
    expect(entry.outsideIdentity).toMatch(/^sha256:/);
    const older = read(root, 'AGENTS.md').replaceAll(VERSION, '4.0.0');
    asWrittenByAnotherVersion(root, 'AGENTS.md', older);
    fs.writeFileSync(path.join(root, 'AGENTS.md'), older.replace(/^# .*$/m, '$&\n\nOur own line.'));
    return root;
  }

  it('a new version is no conflict for an own line in the generated AGENTS.md', () => {
    const root = upgradedWithOwnLine();
    const plan = planManagedUpgrade(root);
    const file = plan.assets.find((asset) => asset.path === 'AGENTS.md' && asset.kind !== 'projection');
    expect(file).toMatchObject({ state: 'customized', blocked: false });

    expect(upgrade(root).status).toBe(0);
    expect(read(root, 'AGENTS.md')).toContain('\n\nOur own line.');
    expect(read(root, 'AGENTS.md')).toContain(`arkgateVersion=${VERSION} `);
    // The record names the new template, so the next upgrade has nothing to say.
    expect(planManagedUpgrade(root).summary).toMatchObject({ wouldWrite: 0, blocked: 0 });
  });

  it('a change of the template outside the block still needs a decision', () => {
    const root = upgradedWithOwnLine();
    const record = JSON.parse(read(root, RECORD));
    record.assets.find((asset: { path: string }) => asset.path === 'AGENTS.md').outsideIdentity = identity('other');
    fs.writeFileSync(path.join(root, RECORD), JSON.stringify(record));
    expect(statesOf(root).get('AGENTS.md')).toBe('conflicted');
  });

  it('a file that the user deleted after the install is not created again without consent', () => {
    const root = project(SOURCES);
    start(root, '--tools', 'claude');
    const workflow = '.github/workflows/ark-check.yml';
    fs.rmSync(path.join(root, workflow));
    const asset = planManagedUpgrade(root).assets.find((item) => item.path === workflow);
    expect(asset).toMatchObject({ state: 'missing', blocked: true, willApply: false });
    const applied = run(ARK, root, ['upgrade', '--no-install', '--no-strict', '--json']);
    const { planDigest } = JSON.parse(applied.stdout) as { planDigest: string };
    const result = run(ARK, root, ['upgrade', '--no-install', '--no-strict', '--apply', '--plan-digest', planDigest]);
    expect(result.status, result.stdout + result.stderr).toBe(2);
    expect(fs.existsSync(path.join(root, workflow))).toBe(false);
    upgrade(root, '--accept-path', workflow);
    expect(fs.existsSync(path.join(root, workflow))).toBe(true);
  });

  it('counts each file that stays, and does not call an unproven file edited', () => {
    const root = project(SOURCES);
    start(root, '--tools', 'claude');
    fs.appendFileSync(path.join(root, 'AGENTS.md'), '\nMine.\n');
    fs.appendFileSync(path.join(root, '.github/workflows/ark-check.yml'), '# mine\n');
    asWrittenByAnotherVersion(root, '.claude/settings.json', '{}\n');
    const preview = () => run(ARK, root, ['upgrade', '--no-install']).stdout;
    const countIn = (text: string) => Number(/files that stay: (\d+)/.exec(text)?.[1]);
    const listed = (text: string) => text.split('\n').filter((line) => /^ {2}\S+ — /.test(line));
    expect(preview()).toContain('  AGENTS.md — Your edits stay.');
    expect(countIn(preview())).toBe(listed(preview()).length);
    expect(listed(preview()).length).toBeGreaterThanOrEqual(2);

    fs.rmSync(path.join(root, RECORD));
    expect(preview()).toContain('  AGENTS.md — It stays: there is no install record for it, so Ark cannot prove that it has no edits.');
    expect(preview()).not.toContain('Your edits stay.');
  });
});

describe('--accept-path', () => {
  it('refuses a path that is not a generated file and an AGENTS.md of the project', () => {
    const root = project({ ...SOURCES, 'AGENTS.md': '# Our team\n\nOur own rules.\n' });
    expect(() => planManagedUpgrade(root, { tools: 'claude', acceptPaths: 'src/domain/a.ts' })).toThrow(
      /names no generated file/
    );
    expect(() => planManagedUpgrade(root, { tools: 'claude', acceptPaths: 'AGENTS.md' })).toThrow(
      /agents-md --write/
    );
  });

  it('keeps the other content of a host hook file', () => {
    const root = project(SOURCES);
    start(root, '--tools', 'claude');
    const settings = JSON.parse(read(root, '.claude/settings.json'));
    settings.permissions = { allow: ['Bash(ls)'] };
    settings.hooks.PreToolUse[0].hooks[0].timeout = 1;
    fs.writeFileSync(path.join(root, '.claude/settings.json'), JSON.stringify(settings, null, 2));
    upgrade(root, '--accept-path', '.claude/settings.json');
    expect(JSON.parse(read(root, '.claude/settings.json')).permissions).toEqual({ allow: ['Bash(ls)'] });
  });
});

describe('install of 4.8.24 to 4.10.2, which wrote no record', () => {
  it.each(Object.keys(OLDER))('%s: an unedited file is known, an edited one is not', (release) => {
    const root = project(OLDER[release]);
    const generated = Object.keys(OLDER[release]).filter((file) => /^(?:\.|AGENTS)/.test(file));
    const options = { tools: HOSTS, compact: release.includes('compact') };
    const states = statesOf(root, options);
    for (const file of generated) expect(['stale', 'current'], `${file}: ${states.get(file)}`).toContain(states.get(file));
    for (const file of generated.filter((name) => !HOOK_FILE.test(name))) {
      fs.writeFileSync(path.join(root, file), OLDER[release][file].replace(/ark/, 'my ark'));
      expect(statesOf(root, options).get(file), file).toBe('customized');
    }
  });

  const HOSTS = 'antigravity,claude,codex,cursor,grok';
  const published = (kind: 'full' | 'compact') => ({ ...SOURCES, ...PUBLISHED[kind] });

  it.each([
    ['full', { tools: HOSTS }],
    ['compact', { tools: 'claude', compact: true }],
  ] as const)('%s: no unedited file is customized or needs consent', (kind, options) => {
    const root = project(published(kind));
    const plan = planManagedUpgrade(root, options);
    const onDisk = plan.assets.filter((asset) => asset.kind !== 'mcp' && asset.path in PUBLISHED[kind]);
    expect(onDisk.length).toBeGreaterThanOrEqual(kind === 'full' ? 11 : 3);
    expect(onDisk.filter((asset) => !['stale', 'current'].includes(asset.state))).toEqual([]);
    expect(plan.summary.blocked).toBe(0);
  });

  it('one changed word in any file keeps that file, and only that file', () => {
    const base = project(published('full'));
    const plan = planManagedUpgrade(base, { tools: HOSTS });
    const paths = plan.assets
      .filter((asset) => asset.kind !== 'mcp' && asset.state === 'stale')
      .map((asset) => asset.path);
    expect(paths.length).toBeGreaterThan(0);
    const targets = new Map(
      buildManagedAssetCatalog({ root: base, tools: HOSTS.split(',') }).assets.map((asset) => [
        asset.relativePath,
        asset.content,
      ])
    );
    const shipped = (root: string, relativePath: string) =>
      isUnmodifiedLegacyGate({
        root,
        relativePath,
        currentContent: read(root, relativePath),
        targetContent: targets.get(relativePath) ?? '',
      });
    for (const rel of paths) {
      const original = read(base, rel);
      const at = original.search(/architecture|ark/i);
      fs.writeFileSync(path.join(base, rel), `${original.slice(0, at)}my ${original.slice(at)}`);
      const states = statesOf(base, { tools: HOSTS });
      // A hook file with other content keeps it; only a missing Ark group is added.
      const kept = HOOK_FILE.test(rel) ? ['customized', 'stale'] : ['customized'];
      expect(kept, rel).toContain(states.get(rel));
      expect(shipped(base, rel), rel).toBe(false);
      fs.writeFileSync(path.join(base, rel), original);
    }
  });

  it('its workflow is replaced when it runs a script that the root package does not have', () => {
    const rel = '.github/workflows/ark-check.yml';
    const step = '      - name: Typecheck\n        run: npm run typecheck\n';
    const workflow = (steps: string) =>
      PUBLISHED.full[rel].replace('      - name: Restore ArkGate facts cache\n', (line) => `${steps}${line}`);
    const packageJson = JSON.stringify({ name: 'fx', devDependencies: { arkgate: '^4.10.2' }, scripts: { 'type-check': 'tsc' } });
    const root = project({ ...published('full'), 'package.json': packageJson, [rel]: workflow(step) });
    const plan = planManagedUpgrade(root, { tools: HOSTS });
    expect(plan.assets.find((asset) => asset.path === rel)?.state).toBe('stale');
    expect(applyManagedUpgrade(root, plan, plan.planDigest).applied).toBe(true);
    expect(read(root, rel)).toContain('run: npm run type-check\n');

    for (const own of ['', step.replace('typecheck', 'types'), `${step}      - run: npm test\n`]) {
      const edited = project({ ...published('full'), 'package.json': packageJson, [rel]: workflow(own) });
      expect(statesOf(edited, { tools: HOSTS }).get(rel), own).toBe('customized');
    }
  });

  it('an edit inside the project part of AGENTS.md is an edit', () => {
    const root = project(published('full'));
    const text = read(root, 'AGENTS.md');
    const at = text.indexOf('## Where new code belongs\n') + '## Where new code belongs\n'.length;
    fs.writeFileSync(path.join(root, 'AGENTS.md'), `${text.slice(0, at)}\nOur own row.\n${text.slice(at)}`);
    expect(statesOf(root, { tools: HOSTS }).get('AGENTS.md')).toBe('customized');

    // Only the Ark block is brought up to date. Each byte outside it stays.
    const plan = planManagedUpgrade(root, { tools: HOSTS });
    expect(applyManagedUpgrade(root, plan, plan.planDigest).applied).toBe(true);
    const outside = (source: string) => source.replace(/<!-- arkgate:agent-projection:begin[\s\S]*:end -->/, '');
    expect(outside(read(root, 'AGENTS.md'))).toBe(outside(`${text.slice(0, at)}\nOur own row.\n${text.slice(at)}`));
    expect(read(root, 'AGENTS.md')).toContain(`arkgateVersion=${VERSION} `);
    expect(planProjectionUpgrade(root)).toEqual([]);
  });

  it.each(['full', 'compact'] as const)('%s: an unedited Ark block of that release is recognized, an edited one is not', (kind) => {
    const root = project(published(kind));
    const text = read(root, 'AGENTS.md');
    const block = () => planProjectionUpgrade(root).find((plan) => plan.relativePath === 'AGENTS.md');
    expect(block()).toMatchObject({ edited: false });
    for (const own of ['Our own line.', '| Ours | `src/ours/**` | — |']) {
      const at = own.startsWith('|') ? text.indexOf('\n', text.indexOf('|---', text.indexOf(':begin'))) : text.indexOf('\n<!-- arkgate:agent-projection:end');
      fs.writeFileSync(path.join(root, 'AGENTS.md'), `${text.slice(0, at)}\n${own}${text.slice(at)}`);
      expect(block(), own).toMatchObject({ edited: true });
    }
  });
});
