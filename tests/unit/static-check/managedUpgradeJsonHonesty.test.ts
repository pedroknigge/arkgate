/**
 * UP01 — blocked apply JSON honesty + public content-identity fields.
 * `--apply --json` must not be dumber than the human path; afterHash stays raw bytes.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyManagedUpgrade,
  managedContentIdentity,
  managedUpgradeJson,
  planManagedUpgrade,
} from '../../../bin/lib/managed-upgrade.mjs';
import { pasteArk } from '../../helpers/pasteArk';

const ARK = path.resolve('bin/ark.mjs');
const ARK_CHECK = path.resolve('bin/ark-check.mjs');
const LEGACY_UPGRADE_SKILL = fs.readFileSync(
  path.resolve('tests/fixtures/managed-upgrade/ark-upgrade-3.7.0.md'),
  'utf8'
);

const temps: string[] = [];

type PublicAsset = {
  path: string;
  state: string;
  willApply: boolean;
  reason?: string;
  blocked?: boolean;
  beforeHash: string | null;
  afterHash: string | null;
  beforeIdentity?: string | null;
  afterIdentity?: string | null;
};

function run(file: string, args: string[]) {
  return spawnSync(process.execPath, [file, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function write(root: string, relativePath: string, content: string) {
  const file = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function sha256(content: string | Buffer) {
  return `sha256:${createHash('sha256').update(content).digest('hex')}`;
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-up01-json-'));
  temps.push(root);
  write(root, 'package.json', '{"name":"up01-consumer","private":true}\n');
  write(root, 'package-lock.json', '{}\n');
  write(root, 'tsconfig.json', '{"compilerOptions":{"strict":true}}\n');
  write(root, 'src/domain/value.ts', 'export const value = 1;\n');
  write(
    root,
    'ark.config.json',
    `${JSON.stringify({
      include: ['src'],
      layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }],
      rules: [],
    })}\n`
  );
  const installed = run(ARK_CHECK, [
    '--root',
    root,
    '--install-agent-gates',
    '--tools',
    'claude',
  ]);
  expect(installed.status, installed.stderr || installed.stdout).toBe(0);
  return root;
}

function adopt(root: string) {
  const plan = planManagedUpgrade(root, { tools: 'claude' });
  const applied = applyManagedUpgrade(root, plan, plan.planDigest);
  expect(applied.applied).toBe(true);
  return applied;
}

function recordSkillAsStale(root: string, relativePath: string, content: string) {
  const file = path.join(root, relativePath);
  fs.writeFileSync(file, content);
  const manifestFile = path.join(root, 'ark.managed.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as {
    assets: Array<{ path: string; baseHash: string; contentIdentity: string }>;
  };
  const entry = manifest.assets.find((asset) => asset.path === relativePath);
  expect(entry).toBeTruthy();
  entry!.baseHash = sha256(content);
  entry!.contentIdentity = managedContentIdentity(content, 'skill');
  fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
}

afterEach(() => {
  for (const root of temps.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('UP-001 blocked apply JSON', () => {
  const DELETED = '.github/workflows/ark-check.yml';
  const SKILL = '.agents/skills/ark-upgrade/SKILL.md';
  const FLAGS = (root: string) => ['upgrade', '--root', root, '--tools', 'claude', '--no-install', '--no-strict', '--json'];
  type Report = {
    planDigest: string;
    blocked: boolean;
    applied: boolean;
    outcome?: string;
    reasonCode?: string;
    nextCommand?: string;
    summary: { blocked: number; wouldWrite: number };
    assets: PublicAsset[];
  };

  /** A deleted file waits for consent; a stale skill does not. */
  function deletedFileAndStaleSkill() {
    const root = fixture();
    adopt(root);
    const current = fs.readFileSync(path.join(root, SKILL), 'utf8');
    recordSkillAsStale(root, SKILL, LEGACY_UPGRADE_SKILL);
    fs.rmSync(path.join(root, DELETED));
    return { root, current };
  }

  it('writes the files that need no consent, and prints a command that shows and restores the deleted one', () => {
    const { root, current } = deletedFileAndStaleSkill();
    const preview = run(ARK, FLAGS(root));
    expect(preview.status, preview.stderr || preview.stdout).toBe(0);
    const previewReport = JSON.parse(preview.stdout) as Report;
    expect(previewReport.summary).toMatchObject({ blocked: 1, wouldWrite: 1 });
    expect(previewReport.assets).toContainEqual(
      expect.objectContaining({ path: DELETED, state: 'missing', blocked: true, willApply: false })
    );
    expect(previewReport.assets).toContainEqual(
      expect.objectContaining({ path: SKILL, state: 'stale', willApply: true })
    );

    const applied = pasteArk(root, previewReport.nextCommand ?? '');
    expect(applied.status).toBe(2);
    const report = JSON.parse(applied.stdout) as Report;
    expect(report).toMatchObject({ applied: true, outcome: 'applied-partial' });
    expect(fs.existsSync(path.join(root, DELETED))).toBe(false);
    expect(fs.readFileSync(path.join(root, SKILL), 'utf8')).toBe(current);

    // Nothing else is left: the next apply is refused, and its command is a preview.
    const digest = (JSON.parse(run(ARK, FLAGS(root)).stdout) as Report).planDigest;
    const refused = run(ARK, [...FLAGS(root), '--apply', '--plan-digest', digest]);
    expect(refused.status).toBe(2);
    const refusal = JSON.parse(refused.stdout) as Report;
    expect(refusal).toMatchObject({ applied: false, blocked: true, reasonCode: 'managed-consent-required' });
    expect(refusal.nextCommand).toContain(`--accept-path ${DELETED}`);

    const shown = pasteArk(root, report.nextCommand ?? '');
    expect(shown.status, shown.stderr).toBe(0);
    expect(fs.existsSync(path.join(root, DELETED))).toBe(false);
    const restored = pasteArk(root, /^Next: .*? with: (.*)$/m.exec(shown.stdout)?.[1] ?? '');
    expect(restored.status, restored.stderr).toBe(0);
    expect(fs.existsSync(path.join(root, DELETED))).toBe(true);
  });

  it('programmatic apply without a digest refuses a plan that waits for consent and writes nothing', () => {
    const { root } = deletedFileAndStaleSkill();
    const plan = planManagedUpgrade(root, { tools: 'claude' });
    const refused = applyManagedUpgrade(root, plan);
    expect(refused).toMatchObject({ blocked: true, applied: false, reasonCode: 'managed-consent-required' });
    expect(fs.existsSync(path.join(root, DELETED))).toBe(false);
    expect(fs.readFileSync(path.join(root, SKILL), 'utf8')).toBe(LEGACY_UPGRADE_SKILL);
  });
});

describe('UP-002 public content identity', () => {
  it('exposes before/after identities; stamp-only arkVersion is current with matching identities', () => {
    const root = fixture();
    const skillPath = '.agents/skills/ark-upgrade/SKILL.md';
    const skillFile = path.join(root, skillPath);
    const original = fs.readFileSync(skillFile, 'utf8');
    const stamped = original.replace(/^arkVersion:.*$/m, 'arkVersion: 0.0.0-old');
    expect(stamped).not.toBe(original);
    fs.writeFileSync(skillFile, stamped);

    const preview = run(ARK, [
      'upgrade',
      '--root',
      root,
      '--tools',
      'claude',
      '--no-install',
      '--no-strict',
      '--json',
    ]);
    expect(preview.status, preview.stderr || preview.stdout).toBe(0);
    const report = JSON.parse(preview.stdout) as {
      assets: PublicAsset[];
      summary: { wouldWrite: number; metadataRefresh: number };
    };
    const skill = report.assets.find((asset) => asset.path === skillPath);
    expect(skill).toBeTruthy();
    expect(skill).toMatchObject({
      state: 'current',
      willApply: true,
      reason: 'stamp-refresh',
    });
    expect(skill!.beforeIdentity).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(skill!.afterIdentity).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(skill!.beforeIdentity).toBe(skill!.afterIdentity);
    expect(skill!.beforeHash).toBe(sha256(stamped));
    expect(skill!.afterHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(skill!.beforeHash).not.toBe(skill!.afterHash);
    expect(skill!.beforeHash).not.toBe(skill!.beforeIdentity);
    expect(skill!.beforeIdentity).toBe(managedContentIdentity(stamped, 'skill'));
    expect(report.summary.metadataRefresh).toBeGreaterThan(0);
    expect(report.summary.wouldWrite).toBeGreaterThan(0);
  });

  it('managedUpgradeJson surfaces identities without changing current semantics', () => {
    const root = fixture();
    const skillPath = '.agents/skills/ark-upgrade/SKILL.md';
    const skillFile = path.join(root, skillPath);
    const stamped = fs
      .readFileSync(skillFile, 'utf8')
      .replace(/^arkVersion:.*$/m, 'arkVersion: 0.0.0-old');
    fs.writeFileSync(skillFile, stamped);

    const plan = planManagedUpgrade(root, { tools: 'claude' });
    const publicJson = JSON.parse(managedUpgradeJson(plan)) as { assets: PublicAsset[] };
    const skill = publicJson.assets.find((asset) => asset.path === skillPath);
    expect(skill?.state).toBe('current');
    expect(skill?.willApply).toBe(true);
    expect(skill?.reason).toBe('stamp-refresh');
    expect(skill?.beforeIdentity).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(skill?.afterIdentity).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(skill?.beforeIdentity).toBe(skill?.afterIdentity);
    expect(skill?.beforeHash).not.toBe(skill?.afterHash);
    expect(skill).not.toHaveProperty('containerBeforeHash');
  });
});
