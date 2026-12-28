/**
 * Drift guard for R4 pure CLI generators — drives the real script.
 *
 * It works in a copy: a drifted source in the shared tree breaks every test file that loads it
 * at that moment, and a new file time makes `dist/` look stale.
 */
import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
let root = '';

function runGenerate(args: string[] = []) {
  return spawnSync(process.execPath, [path.join(root, 'scripts/generate-cli-pure.mjs'), ...args], {
    cwd: root,
    encoding: 'utf8',
  });
}

/** Append `text` to a file of the copy, run `--check`, and put the file back. */
function checkWith(relative: string, text: string) {
  const file = path.join(root, relative);
  const original = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, original + text, 'utf8');
  try {
    return runGenerate(['--check']);
  } finally {
    fs.writeFileSync(file, original, 'utf8');
  }
}

describe('generate-cli-pure drift guard (real script)', () => {
  beforeAll(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-cli-pure-')));
    for (const entry of ['package.json', 'tsconfig.json', 'scripts', 'src', 'bin', 'schemas']) {
      fs.cpSync(path.join(repository, entry), path.join(root, entry), { recursive: true });
    }
    fs.symlinkSync(path.join(repository, 'node_modules'), path.join(root, 'node_modules'), 'junction');
  });

  afterAll(() => {
    fs.unlinkSync(path.join(root, 'node_modules'));
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('--check exits 0 when derived pure modules match domain sources', () => {
    const result = runGenerate(['--check']);
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(result.stdout).toMatch(/up to date/i);
  });

  it('--check exits non-zero when a derived file is drifted', () => {
    const result = checkWith('bin/lib/remediation.mjs', '\n// deliberate-drift\n');
    expect(result.status).not.toBe(0);
    expect(result.stderr + result.stdout).toMatch(/out of date|regenerate/i);
  });

  it('--check exits non-zero when a schema-only artifact is drifted', () => {
    const result = checkWith('schemas/ark.resolved-candidate-facts.schema.json', '\n');
    expect(result.status).not.toBe(0);
    expect(result.stderr + result.stdout).toMatch(/resolved-candidate-facts.*out of date/i);
  });

  it('fails closed on a relative Domain import with no generated sibling', () => {
    // The former ark-order-invariants.mjs once shipped `from './stableHash'` (no bin/lib sibling,
    // ERR_MODULE_NOT_FOUND on load) while --check reported parity.
    const result = checkWith(
      'src/domain/arkOrderTypes.ts',
      "\nexport { probe as __unmappedProbe } from './notAGeneratedModule';\n"
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr + result.stdout).toMatch(/unmapped relative import '\.\/notAGeneratedModule'/);
  });
});
