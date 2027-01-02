import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach } from 'vitest';

const TEST_USER_HOME_ENV = 'ARK_VITEST_USER_HOME';
let isolatedUserHome = process.env[TEST_USER_HOME_ENV];
if (!isolatedUserHome) {
  isolatedUserHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-vitest-user-home-'));
  process.env[TEST_USER_HOME_ENV] = isolatedUserHome;
  process.once('exit', () => fs.rmSync(isolatedUserHome, { recursive: true, force: true }));
}
process.env.HOME = isolatedUserHome;
beforeEach(() => {
  fs.rmSync(path.join(isolatedUserHome, '.agents'), { recursive: true, force: true });
  fs.rmSync(path.join(isolatedUserHome, '.claude', 'skills'), { recursive: true, force: true });
});

const TEST_HOME_ENV = 'ARK_VITEST_CODEX_HOME';
let isolatedHome = process.env[TEST_HOME_ENV];

if (!isolatedHome) {
  isolatedHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-vitest-codex-home-'));
  process.env[TEST_HOME_ENV] = isolatedHome;
  process.once('exit', () => fs.rmSync(isolatedHome, { recursive: true, force: true }));
}

// Reset before every test file because focused tests may temporarily override CODEX_HOME.
process.env.CODEX_HOME = isolatedHome;

const TEST_CLAUDE_HOME_ENV = 'ARK_VITEST_CLAUDE_HOME';
let isolatedClaude = process.env[TEST_CLAUDE_HOME_ENV];
if (!isolatedClaude) {
  isolatedClaude = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-vitest-claude-home-'));
  process.env[TEST_CLAUDE_HOME_ENV] = isolatedClaude;
  process.once('exit', () => fs.rmSync(isolatedClaude, { recursive: true, force: true }));
}
process.env.CLAUDE_HOME = isolatedClaude;

const TEST_GROK_HOME_ENV = 'ARK_VITEST_GROK_HOME';
let isolatedGrok = process.env[TEST_GROK_HOME_ENV];
if (!isolatedGrok) {
  isolatedGrok = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-vitest-grok-home-'));
  process.env[TEST_GROK_HOME_ENV] = isolatedGrok;
  process.once('exit', () => fs.rmSync(isolatedGrok, { recursive: true, force: true }));
}
process.env.GROK_HOME = isolatedGrok;

const TEST_ANTIGRAVITY_HOME_ENV = 'ARK_VITEST_ANTIGRAVITY_HOME';
let isolatedAntigravity = process.env[TEST_ANTIGRAVITY_HOME_ENV];
if (!isolatedAntigravity) {
  isolatedAntigravity = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-vitest-antigravity-home-'));
  process.env[TEST_ANTIGRAVITY_HOME_ENV] = isolatedAntigravity;
  process.once('exit', () => fs.rmSync(isolatedAntigravity, { recursive: true, force: true }));
}
process.env.ANTIGRAVITY_HOME = isolatedAntigravity;

const TEST_FX_HOME_ENV = 'ARK_VITEST_FX_HOME';
let isolatedFx = process.env[TEST_FX_HOME_ENV];
if (!isolatedFx) {
  isolatedFx = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-vitest-fx-home-'));
  process.env[TEST_FX_HOME_ENV] = isolatedFx;
  process.once('exit', () => fs.rmSync(isolatedFx, { recursive: true, force: true }));
}
process.env.FX_HOME = isolatedFx;

// #447 defaults the facts disk cache to ~/.cache/ark-facts when ARK_CACHE_DIR is unset.
// Vitest fixtures reuse relative paths across temp roots; a shared home cache would
// warm-hit across cases and make createSourceFile / parse counts non-deterministic.
// Empty ARK_CACHE_DIR disables the disk cache for the suite (tests that need a cache
// pass an explicit cacheDir). Resolve-path unit tests pass their own env object.
if (!Object.prototype.hasOwnProperty.call(process.env, 'ARK_VITEST_FACTS_CACHE_ISOLATED')) {
  process.env.ARK_VITEST_FACTS_CACHE_ISOLATED = '1';
  process.env.ARK_CACHE_DIR = '';
}

// A test project is not the repository of the CI job: its base branch, its event and the JSON
// output that CI gets do not apply. A test that needs them passes its own env. The fuzz reports
// name GITHUB_SHA.
for (const name of Object.keys(process.env)) {
  if (name !== 'GITHUB_SHA' && /^(?:CI|GITHUB_.*|ARK_POLICY_BASE_REF)$/.test(name)) delete process.env[name];
}
