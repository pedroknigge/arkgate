import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { prepareRelease } from '../../../scripts/prepare-release.mjs';

let root: string;

function seed(version = '1.2.3') {
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'package.json'),
    `${JSON.stringify({ name: 'fixture', version }, null, 2)}\n`
  );
  fs.writeFileSync(
    path.join(root, 'package-lock.json'),
    `${JSON.stringify({ name: 'fixture', version, lockfileVersion: 3, packages: { '': { version } } }, null, 2)}\n`
  );
  fs.writeFileSync(
    path.join(root, 'server.json'),
    `${JSON.stringify({ version, packages: [{ version }] }, null, 2)}\n`
  );
  fs.writeFileSync(path.join(root, 'src/version.ts'), `export const version = '${version}';\n`);
  fs.writeFileSync(
    path.join(root, 'docs/ai-gates.md'),
    `- uses: pedroknigge/arkgate@v${version} # same version\n`
  );
  fs.writeFileSync(
    path.join(root, 'CHANGELOG.md'),
    `# Changelog\n\n## ${version} — 2026-01-01\n\n**Status: released.**\n`
  );
}

function read(relative: string) {
  return fs.readFileSync(path.join(root, relative), 'utf8');
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-release-prepare-'));
  seed();
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('release:prepare', () => {
  it('bumps every version surface after the CHANGELOG block exists', () => {
    fs.appendFileSync(
      path.join(root, 'CHANGELOG.md'),
      `\n## 1.3.0 — 2026-02-01\n\n**Status: prepared.**\n`
    );
    const result = prepareRelease({ root, version: '1.3.0', generate: false });
    expect(result.files).toEqual([
      'package.json',
      'package-lock.json',
      'server.json',
      'src/version.ts',
      'docs/ai-gates.md',
    ]);
    for (const relative of result.files) {
      expect(read(relative)).toContain('1.3.0');
      expect(read(relative)).not.toContain('1.2.3');
    }
  });

  it('does not write in dry-run mode', () => {
    fs.appendFileSync(
      path.join(root, 'CHANGELOG.md'),
      `\n## 1.3.0 — 2026-02-01\n\n**Status: prepared.**\n`
    );
    const before = read('package.json');
    const result = prepareRelease({ root, version: '1.3.0', dryRun: true, generate: false });
    expect(result.dryRun).toBe(true);
    expect(read('package.json')).toBe(before);
  });

  it('refuses a version with no CHANGELOG block or Status line', () => {
    expect(() => prepareRelease({ root, version: '1.3.0', generate: false })).toThrow(
      /no "## 1.3.0/
    );
    fs.appendFileSync(path.join(root, 'CHANGELOG.md'), `\n## 1.3.0 — 2026-02-01\n\nNo status.\n`);
    expect(() => prepareRelease({ root, version: '1.3.0', generate: false })).toThrow(
      /no "\*\*Status:/
    );
  });

  it('refuses the same or an older version', () => {
    expect(() => prepareRelease({ root, version: '1.2.3', generate: false })).toThrow(/already/);
    expect(() => prepareRelease({ root, version: '1.2.2', generate: false })).toThrow(
      /greater than/
    );
  });

  it('refuses a surface whose version count drifted', () => {
    fs.writeFileSync(
      path.join(root, 'server.json'),
      `${JSON.stringify({ version: '1.2.3', packages: [{ version: '1.2.3' }, { version: '1.2.3' }] })}\n`
    );
    fs.appendFileSync(
      path.join(root, 'CHANGELOG.md'),
      `\n## 1.3.0 — 2026-02-01\n\n**Status: prepared.**\n`
    );
    expect(() => prepareRelease({ root, version: '1.3.0', generate: false })).toThrow(
      /server\.json: expected 2 occurrence/
    );
  });
});
