/**
 * Release surface parity — version pins, head status, supply-chain pins, and
 * historical release-note links. Structural checks only: per-release prose
 * assertions belong to the release that wrote them, not to every later run.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { version } from '../../../src/version.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** Generated release truth stamped by scripts/generate-release-truth.mjs (AGENTS.md block). */
function releaseTruth() {
  const agents = read('AGENTS.md');
  const begin = agents.indexOf('<!-- BEGIN GENERATED: release-truth');
  const end = agents.indexOf('<!-- END GENERATED: release-truth');
  if (begin === -1 || end === -1) throw new Error('AGENTS.md missing the generated release-truth block');
  const block = agents.slice(begin, end);
  const current = block.match(/current release \(tree\): (\d+\.\d+\.\d+)/)?.[1];
  const publishedLatest = block.match(/last published \(npm `latest`\): (\d+\.\d+\.\d+)/)?.[1];
  if (!current || !publishedLatest) throw new Error('AGENTS.md generated release-truth block missing versions');
  return { current, publishedLatest };
}

function read(rel: string) {
  return fs.readFileSync(path.join(REPO, rel), 'utf8');
}

/** Headings are `## X.Y.Z — …`. Bare `indexOf('## 4.8.1')` matches `## 4.8.10`. */
function changelogHeading(changelog: string, target: string): number {
  return changelog.indexOf(`## ${target} —`);
}

describe('version bump (generated release truth)', () => {
  it('package metadata matches src/version and the generated truth', () => {
    const truth = releaseTruth();
    expect(version).toBe(truth.current);
    const pkg = JSON.parse(read('package.json'));
    const lock = JSON.parse(read('package-lock.json'));
    const server = JSON.parse(read('server.json'));
    expect(pkg.version).toBe(truth.current);
    expect(lock.version).toBe(truth.current);
    expect(lock.packages[''].version).toBe(truth.current);
    expect(server.version).toBe(truth.current);
    expect(server.packages[0].version).toBe(truth.current);
  });

  it('head CHANGELOG block carries a Status line so generated truth cannot fall behind npm latest', () => {
    const changelog = read('CHANGELOG.md');
    const heading = changelogHeading(changelog, version);
    expect(heading, 'head CHANGELOG block must exist for the package version').toBeGreaterThanOrEqual(0);
    const next = changelog.slice(heading + 1).indexOf('\n## ');
    const block = next === -1 ? changelog.slice(heading) : changelog.slice(heading, heading + 1 + next);
    expect(
      block,
      'a head block without **Status:** makes the generated npm-latest label fall back to an older release',
    ).toMatch(/^\*\*Status:\s*(?:prepared|released|published)\b/m);
  });
});

describe('supply-chain hygiene pins are on the patched lines', () => {
  it('keeps the audited transitive versions at or above their patched release', () => {
    const lock = JSON.parse(read('package-lock.json')) as {
      packages: Record<string, { version?: string }>;
    };
    const floors: Array<[name: string, major: number, minor: number, patch: number]> = [
      // GHSA-5jgf-p345-68v8 / GHSA-f65p-4m7j-42xc / GHSA-fph4-wmhf-6fwf / GHSA-jqff-g426-hqxp
      ['fast-uri', 3, 1, 6],
      // GHSA-73wf-gq98-2v4g (CVE-2026-73088) and GHSA-c83g-rgw3-j3cx
      ['browserslist', 4, 28, 7],
      // The escape, cache-memory, and proto-cache advisories.
      ['minimatch', 11, 0, 10],
      // The Windows command/argument injection advisories.
      ['cross-spawn', 7, 1, 2],
    ];
    for (const [name, major, minor, patch] of floors) {
      // Every installed copy: npm may nest one below the package that needs it.
      const installed = Object.entries(lock.packages).filter(([key]) =>
        key.endsWith(`node_modules/${name}`)
      );
      expect(installed.length, name).toBeGreaterThan(0);
      for (const [key, entry] of installed) {
        const [maj, min, pat] = entry.version!.split('.').map(Number);
        expect((maj * 1000 + min) * 1000 + pat, key).toBeGreaterThanOrEqual(
          (major * 1000 + minor) * 1000 + patch
        );
      }
    }

    for (const rel of [
      'eval/cases/next-core-imports-db/package.json',
      'eval/cases/monorepo-frontend-core/frontend/package.json',
    ]) {
      const j = JSON.parse(read(rel));
      const next = (j.dependencies?.next || j.devDependencies?.next) as string;
      // Prefer current Next LTS line used in field (16.3.x); still accept patched 15.5.21+ fixtures.
      expect(next, rel).toMatch(/^(16\.\d+\.\d+|15\.5\.(2[1-9]|[3-9]\d))/);
      // 16.3.3+ closes the Image Optimization / Windows-host RCE advisories (Dependabot, 2026-09).
      if (next.startsWith('16.3.')) expect(Number(next.split('.')[2]), rel).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('historical release notes stay linked and present', () => {
  it('every docs/releases file named by the published CHANGELOG exists', () => {
    const refs = [...read('CHANGELOG.md').matchAll(/docs\/releases\/([A-Za-z0-9._-]+\.md)/g)].map(
      (match) => match[1],
    );
    expect(refs.length).toBeGreaterThan(0);
    const missing = [...new Set(refs)].filter(
      (name) => !fs.existsSync(path.join(REPO, 'docs/releases', name)),
    );
    expect(missing, `Missing release notes: ${missing.join(', ')}`).toEqual([]);
  });
});
