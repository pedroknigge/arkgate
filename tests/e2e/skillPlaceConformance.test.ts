/**
 * Shared skill-install contract v1 conformance — real filesystem, temp HOME.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ARK = path.join(REPO, 'bin/ark.mjs');
const SKILL = 'ark-place';

const GLOBAL_ROOTS = [
  '.claude/skills',
  '.codex/skills',
  '.grok/skills',
  '.cursor/skills',
  '.fx/skills',
  '.opencode/skills',
  '.config/opencode/skills',
  '.qwen/skills',
  '.orca/skills',
  '.gemini/skills',
  '.gemini/config/skills',
  '.gemini/antigravity-cli/skills',
  '.gemini/antigravity/skills',
];

function tempDir(prefix: string) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeSkill(dir: string, name: string, frontmatterName = name) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'SKILL.md'),
    `---\nname: ${frontmatterName}\n---\n# ${name}\n`
  );
}

function seedHarnessHome(home: string) {
  for (const rel of [
    '.claude',
    '.codex',
    '.grok',
    '.gemini/config',
    '.gemini/antigravity-cli',
    '.cursor',
    '.config/opencode',
    '.fx',
    '.qwen',
    '.orca',
  ]) {
    fs.mkdirSync(path.join(home, rel), { recursive: true });
  }
}

function runArk(args: string[], env: NodeJS.ProcessEnv, cwd = REPO) {
  return spawnSync(process.execPath, [ARK, ...args], {
    encoding: 'utf8',
    cwd,
    env: { ...env, ARK_ACTIVE_HOST: '' },
  });
}

function cleanEnv(home: string) {
  const env = { ...process.env, HOME: home };
  for (const key of [
    'CLAUDE_HOME',
    'CLAUDE_CONFIG_DIR',
    'CODEX_HOME',
    'GROK_HOME',
    'FX_HOME',
    'OPENCODE_CONFIG_DIR',
    'QWEN_HOME',
    'ANTIGRAVITY_HOME',
  ]) {
    delete env[key];
  }
  return env;
}

function listTrash(trashRoot: string) {
  if (!fs.existsSync(trashRoot)) return [];
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(full);
    }
  };
  walk(trashRoot);
  return out;
}

function assertOneRealCopy(home: string, skill = SKILL) {
  const canonical = path.join(home, '.agents', 'skills', skill);
  expect(fs.lstatSync(canonical).isSymbolicLink()).toBe(false);
  expect(fs.existsSync(path.join(canonical, 'SKILL.md'))).toBe(true);
  const adapter = path.join(home, '.claude', 'skills', skill);
  expect(fs.lstatSync(adapter).isSymbolicLink()).toBe(true);
  expect(fs.realpathSync(adapter)).toBe(fs.realpathSync(canonical));
  for (const rel of GLOBAL_ROOTS) {
    if (rel === '.claude/skills') continue;
    expect(fs.existsSync(path.join(home, rel, skill)), rel).toBe(false);
  }
  expect(fs.existsSync(path.join(home, '.fx', 'skills', skill))).toBe(false);
}

describe('skill-place contract v1 E2E', () => {
  it('1. clean global install writes one real copy and a Claude adapter', () => {
    const home = tempDir('ark-e2e-home-');
    seedHarnessHome(home);
    const env = cleanEnv(home);
    const result = runArk(['skills', 'install', '--global'], env);
    expect(result.status, result.stderr + result.stdout).toBe(0);
    assertOneRealCopy(home);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('2. upgrade from legacy moves owned copies and leaves foreign/unrelated alone', () => {
    const home = tempDir('ark-e2e-legacy-');
    seedHarnessHome(home);
    writeSkill(path.join(home, '.claude', 'skills', SKILL), SKILL);
    writeSkill(path.join(home, '.grok', 'skills', SKILL), SKILL);
    writeSkill(path.join(home, '.gemini', 'config', 'skills', SKILL), SKILL);
    writeSkill(path.join(home, '.fx', 'skills', SKILL), SKILL);
    writeSkill(path.join(home, '.codex', 'skills', SKILL), SKILL);
    writeSkill(path.join(home, '.cursor', 'skills', SKILL), 'someone-else');
    writeSkill(path.join(home, '.agents', 'skills', 'other-skill'), 'other-skill');
    const env = cleanEnv(home);
    const result = runArk(['skills', 'install', '--global'], env);
    expect(result.status, result.stderr + result.stdout).toBe(0);
    const canonical = path.join(home, '.agents', 'skills', SKILL);
    expect(fs.existsSync(path.join(canonical, 'SKILL.md'))).toBe(true);
    expect(fs.lstatSync(path.join(home, '.claude', 'skills', SKILL)).isSymbolicLink()).toBe(true);
    expect(fs.existsSync(path.join(home, '.grok', 'skills', SKILL))).toBe(false);
    expect(fs.existsSync(path.join(home, '.fx', 'skills', SKILL))).toBe(false);
    expect(fs.existsSync(path.join(home, '.cursor', 'skills', SKILL, 'SKILL.md'))).toBe(true);
    expect(fs.readFileSync(path.join(home, '.cursor', 'skills', SKILL, 'SKILL.md'), 'utf8')).toContain(
      'name: someone-else'
    );
    expect(fs.existsSync(path.join(home, '.agents', 'skills', 'other-skill', 'SKILL.md'))).toBe(true);
    const trash = listTrash(path.join(home, '.agents', '.skill-trash'));
    expect(trash.some((file) => file.endsWith('SKILL.md'))).toBe(true);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('3. doctor lists legacy paths, --fix moves them, second doctor is clean', () => {
    const home = tempDir('ark-e2e-doctor-');
    seedHarnessHome(home);
    writeSkill(path.join(home, '.agents', 'skills', SKILL), SKILL);
    writeSkill(path.join(home, '.claude', 'skills', SKILL), SKILL);
    writeSkill(path.join(home, '.grok', 'skills', SKILL), SKILL);
    writeSkill(path.join(home, '.fx', 'skills', SKILL), SKILL);
    const env = cleanEnv(home);
    const before = runArk(['skills', 'doctor', '--global'], env);
    expect(before.status).toBe(1);
    expect(before.stdout).toMatch(/legacy-copy|duplicate-copy/);
    expect(before.stdout).toContain(path.join(home, '.grok', 'skills', SKILL));
    expect(fs.existsSync(path.join(home, '.grok', 'skills', SKILL, 'SKILL.md'))).toBe(true);

    const fixed = runArk(['skills', 'doctor', '--global', '--fix'], env);
    expect(fixed.status, fixed.stderr + fixed.stdout).toBe(0);
    expect(listTrash(path.join(home, '.agents', '.skill-trash')).length).toBeGreaterThan(0);
    assertOneRealCopy(home);

    const after = runArk(['skills', 'doctor', '--global'], env);
    expect(after.status, after.stdout).toBe(0);

    const again = runArk(['skills', 'doctor', '--global', '--fix'], env);
    expect(again.status).toBe(0);
    expect(again.stdout).toMatch(/nothing moved|doctor: clean/);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('4. broken Claude adapter is listed and moved on --fix', () => {
    const home = tempDir('ark-e2e-broken-');
    seedHarnessHome(home);
    fs.mkdirSync(path.join(home, '.claude', 'skills'), { recursive: true });
    fs.symlinkSync(`../../.agents/skills/${SKILL}`, path.join(home, '.claude', 'skills', SKILL));
    const env = cleanEnv(home);
    const listed = runArk(['skills', 'doctor', '--global'], env);
    expect(listed.status).toBe(1);
    expect(listed.stdout).toContain('broken-link');
    const fixed = runArk(['skills', 'doctor', '--global', '--fix'], env);
    expect(fs.existsSync(path.join(home, '.claude', 'skills', SKILL))).toBe(false);
    expect(listTrash(path.join(home, '.agents', '.skill-trash')).length).toBeGreaterThan(0);
    void fixed;
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('5. install twice leaves an identical tree', () => {
    const home = tempDir('ark-e2e-twice-');
    seedHarnessHome(home);
    const env = cleanEnv(home);
    expect(runArk(['skills', 'install', '--global'], env).status).toBe(0);
    const snapshot = JSON.stringify(
      fs.readdirSync(path.join(home, '.agents', 'skills')).sort()
    );
    const adapter = fs.readlinkSync(path.join(home, '.claude', 'skills', SKILL));
    expect(runArk(['skills', 'install', '--global'], env).status).toBe(0);
    expect(JSON.stringify(fs.readdirSync(path.join(home, '.agents', 'skills')).sort())).toBe(snapshot);
    expect(fs.readlinkSync(path.join(home, '.claude', 'skills', SKILL))).toBe(adapter);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('6. project scope install and doctor', () => {
    const home = tempDir('ark-e2e-proj-home-');
    const project = tempDir('ark-e2e-proj-');
    seedHarnessHome(home);
    fs.mkdirSync(path.join(project, '.claude'), { recursive: true });
    const env = cleanEnv(home);
    const installed = runArk(['skills', 'install', '--project', '--root', project], env);
    expect(installed.status, installed.stderr + installed.stdout).toBe(0);
    const canonical = path.join(project, '.agents', 'skills', SKILL);
    expect(fs.existsSync(path.join(canonical, 'SKILL.md'))).toBe(true);
    expect(fs.lstatSync(path.join(project, '.claude', 'skills', SKILL)).isSymbolicLink()).toBe(true);
    expect(fs.existsSync(path.join(project, '.grok', 'skills', SKILL))).toBe(false);

    writeSkill(path.join(project, '.grok', 'skills', SKILL), SKILL);
    writeSkill(path.join(project, '.opencode', 'skills', SKILL), SKILL);
    const doctor = runArk(['skills', 'doctor', '--project', '--root', project], env);
    expect(doctor.status).toBe(1);
    expect(doctor.stdout).toContain(path.join(project, '.grok', 'skills', SKILL));
    expect(fs.existsSync(path.join(project, '.grok', 'skills', SKILL))).toBe(true);
    const fixed = runArk(['skills', 'doctor', '--project', '--root', project, '--fix'], env);
    expect(fixed.status, fixed.stdout).toBe(0);
    expect(fs.existsSync(path.join(project, '.grok', 'skills', SKILL))).toBe(false);
    const clean = runArk(['skills', 'doctor', '--project', '--root', project], env);
    expect(clean.status).toBe(0);
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(project, { recursive: true, force: true });
  });
});
