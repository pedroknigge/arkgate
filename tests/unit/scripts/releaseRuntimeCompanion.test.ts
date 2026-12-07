/**
 * RN17 follow-up — the `@arkgate/runtime` companion is retired. Existing npm
 * versions stay installable; the repository no longer builds or publishes it.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';

function read(rel: string): string {
  return fs.readFileSync(rel, 'utf8');
}

describe('retired @arkgate/runtime companion', () => {
  it('has no companion package, publish workflow, or release path', () => {
    expect(fs.existsSync('packages/runtime')).toBe(false);
    expect(fs.existsSync('.github/workflows/publish-runtime.yml')).toBe(false);
    const release = read('scripts/release-npm.mjs');
    expect(release).not.toContain('--runtime-only');
    expect(release).not.toContain('build:runtime');
    expect(read('package.json')).not.toContain('build:runtime');
    expect(read('.github/workflows/publish-npm.yml')).not.toContain('packages/runtime');
  });

  it('points users at the in-package arkgate/runtime subpath', () => {
    expect(read('docs/package-surface.md')).toContain('arkgate/runtime');
    expect(read('docs/package-surface.md')).toMatch(/retired|deprecated/i);
    expect(read('CONTRIBUTING.md')).toContain('arkgate/runtime');
  });
});
