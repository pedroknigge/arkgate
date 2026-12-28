import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { staleGlobalArkgateWarning } from '../../../bin/lib/package-manager.mjs';

const { version } = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
const [major, minor, patch] = version.split('.').map(Number);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-stale-global-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

function denied(spec: string) {
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({ devDependencies: { arkgate: spec } })
  );
  return staleGlobalArkgateWarning(root) !== null;
}

describe('a workspace package without its own arkgate install', () => {
  it.each([
    `${version}`,
    `=${version}`,
    `^${major}.0.0`,
    `~${version}`,
    `>=${major}.0.0`,
    `>= ${major}.0.0 < ${major + 1}`,
    `>${major - 1}.0.0 <=${version}`,
    `^${major - 1}.0.0 || ^${major}.0.0`,
    `workspace:${version}`,
  ])('accepts a running version that %s allows', (spec) => {
    expect(denied(spec)).toBe(false);
  });

  it.each([
    `${major}.${minor}.${patch + 1}`,
    `^${major}.${minor}.${patch + 1}`,
    `~${major}.${minor + 1}.0`,
    `>=${major + 1}.0.0`,
    `>=${major - 1}.0.0 <${major}.0.0`,
    `>${version}`,
    `<${version}`,
    `>${major} >=${major}.0.0`,
    `^${major - 1}.0.0 || ^${major + 1}.0.0`,
    `>=${major}.0.0 latest`,
    `workspace:^${major - 1}.0.0`,
  ])('denies a running version that %s does not allow or that it cannot compare', (spec) => {
    expect(denied(spec)).toBe(true);
  });
});
