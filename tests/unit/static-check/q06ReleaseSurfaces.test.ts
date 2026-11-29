/**
 * Release surface parity — version pins + historical release docs.
 * Structural checks on shipped docs + version metadata (no re-implementation).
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

/** Newest CHANGELOG block marked `**Status: released` / `**Status: published` — the npm `latest` truth. */
function changelogNewestPublished(changelog: string): string | undefined {
  const headings = [...changelog.matchAll(/^## (\d+\.\d+\.\d+) —/gm)];
  const bodies = headings.map((heading, i) =>
    changelog.slice(heading.index, i + 1 < headings.length ? headings[i + 1].index : changelog.length),
  );
  return bodies.find((body) => /^\*\*Status:\s*(?:released|published)\b/m.test(body))?.match(/^## (\d+\.\d+\.\d+) —/)?.[1];
}

function read(rel: string) {
  return fs.readFileSync(path.join(REPO, rel), 'utf8');
}

/** npm CHANGELOG (4.6.x) plus maintainer archive (pre-4.6). */
function changelogText() {
  return `${read('CHANGELOG.md')}\n${read('docs/archive/CHANGELOG-pre-4.6.md')}`;
}

/** Headings are `## X.Y.Z — …`. Bare `indexOf('## 4.8.1')` matches `## 4.8.10`. */
function changelogHeading(changelog: string, version: string): number {
  return changelog.indexOf(`## ${version} —`);
}

function changelogSection(changelog: string, from: string, until: string): string {
  return changelog.slice(changelogHeading(changelog, from), changelogHeading(changelog, until));
}

describe('CHANGELOG heading matchers do not treat 4.8.10 as 4.8.1 or 4.8.2', () => {
  it('slices 4.8.2 with an em-dash boundary while 4.8.10 notes remain', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.8\.10 —/);
    expect(changelogHeading(changelog, '4.8.10')).toBeGreaterThanOrEqual(0);
    expect(changelogHeading(changelog, '4.8.2')).toBeGreaterThan(changelogHeading(changelog, '4.8.10'));
    expect(changelogHeading(changelog, '4.8.1')).toBeGreaterThan(changelogHeading(changelog, '4.8.2'));
    const section = changelogSection(changelog, '4.8.2', '4.8.1');
    expect(section).toMatch(/^## 4\.8\.2 —/);
    expect(section).not.toMatch(/## 4\.8\.10 —/);
    expect(section).not.toMatch(/## 4\.8\.1 —/);
  });
});

describe('package budget ceilings retain 10% headroom over the recorded clean candidate', () => {
  it('retains at least 10% headroom over the recorded clean candidate', () => {
    const gate = JSON.parse(read('release/package-budgets.v1.json')).packages.gate;
    expect(gate.measuredCandidate).toEqual({
      sha: '4e9ffdc19b8e86709c4d3a79ad07dcfc29654ea9',
      ciCandidateSha: '4e9ffdc19b8e86709c4d3a79ad07dcfc29654ea9',
      ciRun: '31293903842',
      version: '4.3.0',
      packedBytes: 819295,
      unpackedBytes: 2910173,
      files: 190,
    });
    expect([gate.maxPackedBytes, gate.maxUnpackedBytes, gate.maxFiles]).toEqual([
      1651397, 5738119, 316,
    ]);
    expect(gate.maxPackedBytes).toBeGreaterThanOrEqual(
      Math.ceil(gate.measuredCandidate.packedBytes * 1.1)
    );
    expect(gate.maxUnpackedBytes).toBeGreaterThanOrEqual(
      Math.ceil(gate.measuredCandidate.unpackedBytes * 1.1)
    );
    expect(gate.maxFiles).toBeGreaterThanOrEqual(Math.ceil(gate.measuredCandidate.files * 1.1));
  });
});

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
      'a released head block without **Status:** makes the generated npm-latest label fall back to an older release',
    ).toMatch(/^\*\*Status:\s*(?:released|published)\b/m);
  });

  it('supply-chain hygiene pins are on the patched lines', () => {
    const lock = JSON.parse(read('package-lock.json'));
    const fastUri = lock.packages['node_modules/fast-uri']?.version as string;
    expect(fastUri).toBeTruthy();
    // 3.1.6+ closes GHSA-5jgf-p345-68v8 / GHSA-f65p-4m7j-42xc / GHSA-fph4-wmhf-6fwf / GHSA-jqff-g426-hqxp
    const [maj, min, pat] = fastUri.split('.').map(Number);
    expect(maj).toBeGreaterThanOrEqual(3);
    expect(min * 1000 + pat).toBeGreaterThanOrEqual(1 * 1000 + 6);

    const browserslist = lock.packages['node_modules/browserslist']?.version as string;
    expect(browserslist).toBeTruthy();
    // 4.28.7+ closes GHSA-73wf-gq98-2v4g (CVE-2026-73088) and GHSA-c83g-rgw3-j3cx
    const [bMaj, bMin, bPat] = browserslist.split('.').map(Number);
    expect(bMaj).toBeGreaterThanOrEqual(4);
    expect(bMin * 1000 + bPat).toBeGreaterThanOrEqual(28 * 1000 + 7);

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

describe('CHANGELOG + release note cover 4.2.0 workspace identity train', () => {
  it('records identity, activation, multi-repo skills, portability, and published status', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.2\.0 —/);
    expect(changelog).toMatch(/published/i);
    expect(changelog).toMatch(/ark_identity|project identity/i);
    expect(changelog).toMatch(/ark_manifest/i);
    expect(changelog).toMatch(/configured.*restart|required.*restart/is);
    expect(changelog).toMatch(/multi-repo|Same-machine skill/i);
    expect(changelog).toMatch(/Linux.*macOS.*Windows/is);

    const notes = read('docs/releases/4.2.0.md');
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).toMatch(/arkgate@4\.2\.0/);
    expect(notes).toMatch(/binding\.status.*matched/is);
    expect(notes).toMatch(/ark_manifest/i);
    expect(notes).toMatch(/ark:\/\/manifest.*unverified|unverified.*ark:\/\/manifest/is);
    expect(notes).toMatch(/4\.2\.0\+ installers/i);
    expect(notes).toMatch(/before 4\.2|pre-4\.2/i);
    expect(notes).toMatch(/No required config migration/i);
    expect(notes).toMatch(/Z09|RB-11/i);
    expect(notes).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
  });

  it('keeps the generated release truth in sync and historical release notes pinned', () => {
    const truth = releaseTruth();
    expect(truth.current).toBe(version);
    expect(JSON.parse(read('package.json')).version).toBe(truth.current);
    expect(truth.publishedLatest).toBe(changelogNewestPublished(read('CHANGELOG.md')));
    expect(read('ROADMAP.md')).toMatch(new RegExp(`npm \`latest\`: ${truth.publishedLatest.replaceAll('.', '\\.')}`));
    expect(read('ROADMAP.md')).not.toMatch(/npm `latest` is \*\*\d/);
    // The releases row carries no hand version pins: the generated block below the table is the truth.
    const releasesRow = read('AGENTS.md').split('\n').find((line) => line.startsWith('| Releases (current / last published)'));
    expect(releasesRow, 'AGENTS.md releases row').toBeTruthy();
    expect(releasesRow).not.toMatch(/4\.\d/);
    expect(read('docs/releases/4.8.9.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.8.9.md')).toMatch(/arkgate@4\.8\.9/);
    expect(read('docs/releases/4.8.9.md')).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(read('docs/releases/4.8.8.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.8.8.md')).toMatch(/arkgate@4\.8\.8/);
    expect(read('docs/releases/4.8.8.md')).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(read('docs/releases/4.8.7.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.8.7.md')).toMatch(/arkgate@4\.8\.7/);
    expect(read('docs/releases/4.8.7.md')).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(read('docs/releases/4.8.6.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.8.6.md')).toMatch(/arkgate@4\.8\.6/);
    expect(read('docs/releases/4.8.6.md')).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(read('docs/releases/4.8.5.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.8.5.md')).toMatch(/arkgate@4\.8\.5/);
    expect(read('docs/releases/4.8.5.md')).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(read('docs/README.md')).toMatch(/4\.8\.4/);
    expect(read('docs/README.md')).toMatch(/releases\/4\.8\.4\.md/);
    expect(read('docs/releases/4.8.4.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.8.4.md')).toMatch(/arkgate@4\.8\.4/);
    expect(read('docs/README.md')).toMatch(/4\.8\.3/);
    expect(read('docs/README.md')).toMatch(/releases\/4\.8\.3\.md/);
    expect(read('docs/releases/4.8.3.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.8.3.md')).toMatch(/arkgate@4\.8\.3/);
    expect(read('docs/README.md')).toMatch(/4\.8\.2/);
    expect(read('docs/README.md')).toMatch(/releases\/4\.8\.2\.md/);
    expect(read('docs/releases/4.8.2.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.8.2.md')).toMatch(/arkgate@4\.8\.2/);
    expect(read('docs/README.md')).toMatch(/4\.8\.1/);
    expect(read('docs/README.md')).toMatch(/releases\/4\.8\.1\.md/);
    expect(read('docs/releases/4.8.1.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.8.1.md')).toMatch(/arkgate@4\.8\.1/);
    expect(read('docs/README.md')).toMatch(/4\.8\.0/);
    expect(read('docs/README.md')).toMatch(/releases\/4\.8\.0\.md/);
    expect(read('docs/releases/4.8.0.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.8.0.md')).toMatch(/arkgate@4\.8\.0/);
    expect(read('docs/README.md')).toMatch(/4\.7\.6/);
    expect(read('docs/README.md')).toMatch(/releases\/4\.7\.6\.md/);
    expect(read('docs/README.md')).toMatch(/4\.7\.5/);
    expect(read('docs/README.md')).toMatch(/releases\/4\.7\.5\.md/);
    expect(read('docs/README.md')).toMatch(/4\.7\.3/);
    expect(read('docs/README.md')).toMatch(/releases\/4\.7\.3\.md/);
    expect(read('docs/README.md')).toMatch(/4\.7\.2/);
    expect(read('docs/README.md')).toMatch(/releases\/4\.7\.2\.md/);
    expect(read('docs/README.md')).toMatch(/4\.7\.1/);
    expect(read('docs/README.md')).toMatch(/releases\/4\.7\.1\.md/);
    expect(read('docs/README.md')).toMatch(/4\.7\.0/);
    expect(read('docs/README.md')).toMatch(/releases\/4\.7\.0\.md/);
    expect(read('docs/README.md')).toMatch(/4\.6\.7/);
    expect(read('docs/README.md')).toMatch(/releases\/4\.6\.7\.md/);
    expect(read('docs/README.md')).toMatch(/4\.6\.6/);
    expect(read('docs/README.md')).toMatch(/releases\/4\.6\.6\.md/);
    expect(read('CONTRIBUTING.md')).toMatch(/slim CI/i);
    expect(read('CONTRIBUTING.md')).toMatch(/annotated/i);
    expect(read('CONTRIBUTING.md')).toMatch(/already exist, do not retag/i);
    expect(read('CONTRIBUTING.md')).toMatch(/Optional \(not gates\)/);
    expect(read('CONTRIBUTING.md')).not.toMatch(/Current release candidate:/);
    expect(read('CONTRIBUTING.md')).not.toMatch(/Prior published:/);
    expect(read('docs/README.md')).toMatch(/Current release:.*4\.8\.23/s);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.8\.22/s);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.8\.21/s);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.8\.20/s);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.8\.11/s);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.8\.10/s);
    expect(read('docs/README.md')).toMatch(/Prior:.*4\.6\.2/s);
    expect(read('docs/package-surface.md')).toMatch(/current published:.*4\.8\.11/is);
    expect(read('docs/package-surface.md')).toMatch(/prior published:.*4\.8\.10/is);
    expect(read('docs/package-surface.md')).toMatch(/4\.6\.2\.md/);
    expect(read('docs/releases/4.7.5.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.7.4.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.7.3.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.7.2.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.7.1.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.7.1.md')).not.toMatch(/\*\*Status:\*\*\s*unpublished/i);
    expect(read('docs/releases/4.7.0.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.7.0.md')).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(read('docs/releases/4.6.7.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.6.7.md')).not.toMatch(/\*\*Status:\*\*\s*current/i);
    expect(read('docs/releases/4.6.6.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.6.6.md')).toMatch(/6\. \[x\].*arkgate-site 4\.6\.6/s);
    expect(read('docs/releases/4.6.5.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.6.4.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.6.4.md')).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(read('docs/releases/4.6.3.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.6.3.md')).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(read('docs/releases/4.6.2.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.6.2.md')).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(read('docs/releases/4.6.1.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.6.1.md')).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(read('docs/releases/4.6.0.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.6.0.md')).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(read('docs/releases/4.5.7.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.5.6.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.5.5.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.5.0.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.4.0.md')).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(read('docs/releases/4.3.0.md')).toMatch(/\*\*Status:\*\*\s*published/i);
  });
});

describe('CHANGELOG + release note cover 4.8.12 ArkOrder first-contact patch', () => {
  it('records the tagged release without claiming publication', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.12', '4.8.11');
    expect(section).toMatch(/Status:\s*tagged, not published/i);
    expect(section).toMatch(/Do not ship this version to npm/);
    expect(section).toMatch(/npm `latest` remains \*\*4\.8\.11\*\*/);
    expect(section).toMatch(/ArkOrder/);
    expect(section).toMatch(/doctor/);
    expect(section).toMatch(/\[ArkOrder\]/);
    expect(section).toMatch(/ark start/i);
    expect(section).toMatch(/one-minute breath/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*published/i);
    expect(section).not.toMatch(/No package version bump/);
    expect(section).not.toMatch(/Status:\s*unreleased/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.12.md'))).toBe(false);
    expect(read('ROADMAP.md')).toMatch(/\| 269 \| `AO17` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 270 \| `RL812` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.13 publish-coverage patch', () => {
  it('records the prepared release without claiming publication', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.13', '4.8.12');
    expect(section).toMatch(/Status:\s*prepared/i);
    expect(section).toMatch(/npm `latest` remains \*\*4\.8\.11\*\*/);
    expect(section).toMatch(/tag=v4\.8\.13/);
    expect(section).toMatch(/dry_run=false/);
    expect(section).toMatch(/coverage|branch/i);
    expect(section).toMatch(/ArkOrder/);
    expect(section).toMatch(/v4\.8\.12/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*published/i);
    expect(section).not.toMatch(/No package version bump/);
    expect(section).not.toMatch(/Status:\s*unreleased/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.13.md'))).toBe(false);
    expect(read('ROADMAP.md')).toMatch(/\| 270 \| `RL812` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 271 \| `RL813` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.14 main-catch-up patch', () => {
  it('records the prepared release without claiming publication', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.14', '4.8.13');
    expect(section).toMatch(/Status:\s*prepared/i);
    expect(section).toMatch(/npm `latest` remains \*\*4\.8\.13\*\*/);
    expect(section).toMatch(/tag=v4\.8\.14/);
    expect(section).toMatch(/dry_run=false/);
    expect(section).toMatch(/\/ark-order/);
    expect(section).toMatch(/#217|#216/);
    expect(section).toMatch(/--changed/);
    expect(section).toMatch(/Contener · Guiar · Ordenar/);
    expect(section).toMatch(/billing/i);
    expect(section).toMatch(/one-breath/i);
    expect(section).toMatch(/#225|leftover/i);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*published/i);
    expect(section).not.toMatch(/No package version bump/);
    expect(section).not.toMatch(/Status:\s*unreleased/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.14.md'))).toBe(false);
    expect(read('ROADMAP.md')).toMatch(/\| 271 \| `RL813` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 273 \| `RL814` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.15 pre-adoption ship bar', () => {
  it('records the prepared release without claiming publication', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.15', '4.8.14');
    expect(section).toMatch(/Status:\s*prepared/i);
    expect(section).toMatch(/npm `latest` remains \*\*4\.8\.14\*\*/);
    expect(section).toMatch(/tag=v4\.8\.15/);
    expect(section).toMatch(/dry_run=false/);
    expect(section).toMatch(/--local/);
    expect(section).toMatch(/ARK_CHECK_LOCAL/);
    expect(section).toMatch(/--strict-merge/);
    expect(section).toMatch(/#251|#252/);
    expect(section).toMatch(/#243/);
    expect(section).toMatch(/#246/);
    expect(section).toMatch(/#247/);
    expect(section).toMatch(/⚠|type-only/);
    expect(section).toMatch(/projected governed coverage/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*published/i);
    expect(section).not.toMatch(/No package version bump/);
    expect(section).not.toMatch(/Status:\s*unreleased/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.15.md'))).toBe(false);
    expect(read('ROADMAP.md')).toMatch(/\| 273 \| `RL814` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 286 \| `RL815` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.16 daily accumulate', () => {
  it('records the prepared release without claiming publication', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.16', '4.8.15');
    expect(section).toMatch(/Status:\s*prepared/i);
    expect(section).toMatch(/npm `latest` remains \*\*4\.8\.15\*\*/);
    expect(section).toMatch(/tag=v4\.8\.16/);
    expect(section).toMatch(/dry_run=false/);
    expect(section).toMatch(/#255/);
    expect(section).toMatch(/#256/);
    expect(section).toMatch(/#257/);
    expect(section).toMatch(/#259/);
    expect(section).toMatch(/#260/);
    expect(section).toMatch(/coverageRoots|coverage\.coverageRoots/);
    expect(section).toMatch(/start --apply/);
    expect(section).toMatch(/prototype|SQLite|JSON-file/i);
    expect(section).toMatch(/cite|cited|uncited/i);
    expect(section).toMatch(/tests path/i);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*published/i);
    expect(section).not.toMatch(/No package version bump/);
    expect(section).not.toMatch(/Status:\s*unreleased/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.16.md'))).toBe(false);
    expect(read('ROADMAP.md')).toMatch(/\| 286 \| `RL815` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 290 \| `RL816` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.17 daily accumulate', () => {
  it('records the published release', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.17', '4.8.16');
    expect(section).toMatch(/Status:\s*published/i);
    expect(section).toMatch(/npm `latest` is \*\*4\.8\.17\*\*/);
    expect(section).not.toMatch(/latest remains/);
    expect(section).toMatch(/#264/);
    expect(section).toMatch(/#265/);
    expect(section).toMatch(/adrPath/);
    expect(section).toMatch(/policy-delta-ack-match/);
    expect(section).toMatch(/policyDeltaAcknowledgementMatches/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(section).not.toMatch(/No package version bump/);
    expect(section).not.toMatch(/Status:\s*unreleased/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.17.md'))).toBe(false);
    expect(read('ROADMAP.md')).toMatch(/\| 290 \| `RL816` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 291 \| `RL817` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.18 daily accumulate', () => {
  it('records the published release without a waiting-room latest pin', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.18', '4.8.17');
    expect(section).toMatch(/Status:\s*published/i);
    expect(section).toMatch(/npm `latest` is \*\*4\.8\.18\*\*/);
    expect(section).toMatch(/Daily accumulate \(2026-09-18 ART\)/);
    expect(section).not.toMatch(/latest remains/);
    expect(section).toMatch(/#269/);
    expect(section).toMatch(/#270|#272/);
    expect(section).toMatch(/#273/);
    expect(section).toMatch(/#275/);
    expect(section).toMatch(/#274/);
    expect(section).toMatch(/#278/);
    expect(section).toMatch(/DomainModel|package-scoped/);
    expect(section).toMatch(/packed README|latest-truth|check:package-files/);
    expect(section).toMatch(/pstack/);
    expect(section).toMatch(/dual-match|file\+glob/);
    expect(section).toMatch(/compact start|size refuse|size lock/);
    expect(section).toMatch(/skills-only|--skills-only/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(section).not.toMatch(/No package version bump/);
    expect(section).not.toMatch(/Status:\s*unreleased/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.18.md'))).toBe(false);
    expect(read('ROADMAP.md')).toMatch(/\| 291 \| `RL817` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 292 \| `RL818` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.19 daily accumulate', () => {
  it('records the published release without a waiting-room latest pin', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.19', '4.8.18');
    expect(section).toMatch(/Status:\s*published/i);
    expect(section).toMatch(/npm `latest` is \*\*4\.8\.19\*\*/);
    expect(section).toMatch(/Daily accumulate \(2026-09-20 ART\)/);
    expect(section).not.toMatch(/latest remains/);
    expect(section).toMatch(/#280/);
    expect(section).toMatch(/#286/);
    expect(section).toMatch(/#285|#284/);
    expect(section).toMatch(/#287|#268/);
    expect(section).toMatch(/#289|#288/);
    expect(section).toMatch(/pre-hook|write-gate order|write gate/i);
    expect(section).toMatch(/playground|workspace/);
    expect(section).toMatch(/stamp-refresh|arkVersion/);
    expect(section).toMatch(/npx arkgate start|install-fail|minimumReleaseAge/);
    expect(section).toMatch(/uiHeavy|API-heavy monorepo/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(section).not.toMatch(/No package version bump/);
    expect(section).not.toMatch(/Status:\s*unreleased/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.19.md'))).toBe(false);
    expect(read('ROADMAP.md')).toMatch(/\| 292 \| `RL818` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 294 \| `RL819` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.20 daily accumulate', () => {
  it('records the published release without a waiting-room latest pin', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.20', '4.8.19');
    expect(section).toMatch(/Status:\s*published/i);
    expect(section).toMatch(/npm `latest` is \*\*4\.8\.20\*\*/);
    expect(section).toMatch(/Daily accumulate \(2026-09-25 ART\)/);
    expect(section).not.toMatch(/latest remains/);
    expect(section).toMatch(/#301|#291/);
    expect(section).toMatch(/behavior change/i);
    expect(section).toMatch(/turn red/);
    expect(section).toMatch(/symbolEvidenceFile/);
    expect(section).toMatch(/depthLimited/);
    expect(section).toMatch(/#300|#294/);
    expect(section).toMatch(/src\/lib\/features/);
    expect(section).toMatch(/regression test/);
    expect(section).toMatch(/#299|#295/);
    expect(section).toMatch(/layer and slice/);
    expect(section).toMatch(/#302|#296/);
    expect(section).toMatch(/finished or elegant/);
    expect(section).toMatch(/#303|#297/);
    expect(section).toMatch(/sharedImportsSlice|shared root/);
    expect(section).toMatch(/#293|#292/);
    expect(section).toMatch(/minimumReleaseAge|pnpm add/);
    expect(section).toMatch(/#298/);
    expect(section).toMatch(/GHSA-82fw-gwwq-j7x9/);
    expect(section).toMatch(/coverage floors/);
    expect(section).toMatch(/#304/);
    expect(section).toMatch(/22\.12/);
    expect(section).toMatch(/7 days/);
    expect(section).toMatch(/#244/);
    expect(section).toMatch(/#234/);
    expect(section).toMatch(/Behavior change/i);
    expect(section).toMatch(/migration note under Changed/i);
    expect(section).toMatch(/#307/);
    expect(section).toMatch(/function, class, or const declaration/);
    expect(section).toMatch(/symbols are currently rejected/);
    expect(section).toMatch(/literal prefix plus the directories the stars bind/);
    expect(section).toMatch(/parallel trees get different ids/);
    expect(section).toMatch(/#308/);
    expect(section).not.toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(section).not.toMatch(/No package version bump/);
    expect(section).not.toMatch(/Status:\s*unreleased/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.20.md'))).toBe(false);
    expect(read('ROADMAP.md')).toMatch(/\| 294 \| `RL819` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 295 \| `RL820` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.21 daily accumulate', () => {
  it('records the release without asserting registry state (#314)', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.21', '4.8.20');
    expect(section).toMatch(/Status:\s*released/i);
    expect(section).toMatch(/npm view arkgate@4\.8\.21 version/);
    expect(section).not.toMatch(/npm `latest` is/);
    expect(section).toMatch(/Daily accumulate \(2026-09-26 ART\)/);
    expect(section).not.toMatch(/latest remains/);
    expect(section).toMatch(/Behavior change/i);
    expect(section).toMatch(/#319|#310/);
    expect(section).toMatch(/merely\s+mentions an invariant id no longer counts as coverage/);
    expect(section).toMatch(/move the id into\s+the `it\(\)` title/);
    expect(section).toMatch(/#307/);
    expect(section).toMatch(/`type`, `interface`, and `enum`/);
    expect(section).toMatch(/#320|#311|#312/);
    expect(section).toMatch(/Exit `3` means\s+applied but red/);
    expect(section).toMatch(/compare non-zero/);
    expect(section).toMatch(/#318|#308/);
    expect(section).toMatch(/sliceIdentity/);
    expect(section).toMatch(/`stars`/);
    expect(section).toMatch(/#316|#313/);
    expect(section).toMatch(/SHARED_IMPORTS_SLICE/);
    expect(section).toMatch(/#317|#309/);
    expect(section).toMatch(/pilotLoop|pilot loop/);
    expect(section).toMatch(/#306/);
    expect(section).toMatch(/README first screen/);
    expect(section).toMatch(/#315/);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(section).not.toMatch(/Status:\s*unreleased/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.21.md'))).toBe(false);
    expect(read('ROADMAP.md')).toMatch(/\| 295 \| `RL820` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 296 \| `RL821` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.22 daily accumulate', () => {
  it('records the release without asserting registry state (#314)', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.22', '4.8.21');
    expect(section).toMatch(/Status:\s*released/i);
    expect(section).toMatch(/npm view arkgate@4\.8\.22 version/);
    expect(section).not.toMatch(/npm `latest` is/);
    expect(section).toMatch(/Daily accumulate \(2026-09-27 ART\)/);
    expect(section).not.toMatch(/latest remains/);
    expect(section).toMatch(/#323/);
    expect(section).toMatch(/other\s+quote character/);
    expect(section).toMatch(/#322/);
    expect(section).toMatch(/export const X: Type =/);
    expect(section).toMatch(/=>/);
    expect(section).toMatch(/no declaration matched/);
    expect(section).toMatch(/Known limitation/);
    expect(section).toMatch(/export \{ X \}/);
    expect(section).toMatch(/journey matrix/);
    expect(section).toMatch(/#324/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(section).not.toMatch(/Status:\s*unreleased/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.22.md'))).toBe(false);
    expect(read('ROADMAP.md')).toMatch(/\| 296 \| `RL821` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 297 \| `RL822` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.27 first-principles enforcement', () => {
  it('records the release without asserting registry state (#314)', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.27', '4.8.26');
    expect(section).toMatch(/Status:\s*released/i);
    expect(section).toMatch(/npm view arkgate@4\.8\.27 version/);
    expect(section).not.toMatch(/npm `latest` is/);
    expect(section).not.toMatch(/latest remains/);
    expect(section).toMatch(/layers\[\]\.entrypoints/);
    expect(section).toMatch(/targetEntrypoints/);
    expect(section).toMatch(/judgmentBrief\.blueprint/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.27.md'))).toBe(false);
    expect(read('docs/README.md')).toMatch(/Current release:.*4\.8\.27/s);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.8\.26/s);
    expect(read('ROADMAP.md')).toMatch(/\| 321 \| `RL826` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 322 \| `RL827` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.28 weekly ship', () => {
  it('records the release without asserting registry state (#314)', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.28', '4.8.27');
    expect(section).toMatch(/Status:\s*released/i);
    expect(section).toMatch(/npm view arkgate@4\.8\.28 version/);
    expect(section).not.toMatch(/npm `latest` is/);
    expect(section).not.toMatch(/latest remains/);
    expect(section).not.toMatch(/daily/i);
    expect(section).toMatch(/Weekly ship/);
    for (const ref of ['#363', '#361', '#364', '#358', '#362']) {
      expect(section).toContain(ref);
    }
    expect(section).toMatch(/components/);
    expect(section).toMatch(/NO_ARK_CONFIG/);
    expect(section).toMatch(/arkgate start/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.28.md'))).toBe(false);
    expect(read('docs/README.md')).toMatch(/Current release:.*4\.8\.28/s);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.8\.27/s);
    expect(read('ROADMAP.md')).toMatch(/\| 322 \| `RL827` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 323 \| `RL828` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.29 weekly ship', () => {
  it('records the release without asserting registry state (#314)', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.29', '4.8.28');
    expect(section).toMatch(/Status:\s*released/i);
    expect(section).toMatch(/npm view arkgate@4\.8\.29 version/);
    expect(section).not.toMatch(/npm `latest` is/);
    expect(section).not.toMatch(/latest remains/);
    expect(section).not.toMatch(/daily/i);
    expect(section).toMatch(/Weekly ship/);
    for (const ref of ['#369', '#366', '#370', '#367', '#371']) {
      expect(section).toContain(ref);
    }
    expect(section).toMatch(/hookResidentWarm/);
    expect(section).toMatch(/99 ms/);
    expect(section).toMatch(/devDependencies/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.29.md'))).toBe(false);
    expect(read('docs/README.md')).toMatch(/Current release:.*4\.8\.29/s);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.8\.28/s);
    expect(read('ROADMAP.md')).toMatch(/\| 323 \| `RL828` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 324 \| `RL829` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.30 weekly ship', () => {
  it('records the release without asserting registry state (#314)', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.30', '4.8.29');
    expect(section).toMatch(/Status:\s*released/i);
    expect(section).toMatch(/npm view arkgate@4\.8\.30 version/);
    expect(section).not.toMatch(/npm `latest` is/);
    expect(section).not.toMatch(/latest remains/);
    expect(section).not.toMatch(/daily/i);
    expect(section).toMatch(/Weekly ship/);
    for (const ref of ['#375', '#378', '#376']) {
      expect(section).toContain(ref);
    }
    expect(section).toMatch(/overlapping layer globs/);
    expect(section).toMatch(/Presentation roots/);
    expect(section).toMatch(/pnpm-workspace\.yaml/);
    expect(section).toMatch(/\*\.config\.\*/);
    expect(section).toMatch(/2015718/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.30.md'))).toBe(false);
    expect(read('docs/README.md')).toMatch(/Current release:.*4\.8\.30/s);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.8\.29/s);
    expect(read('ROADMAP.md')).toMatch(/\| 324 \| `RL829` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 325 \| `RL830` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.31 weekly ship', () => {
  it('records the release without asserting registry state (#314)', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.31', '4.8.30');
    expect(section).toMatch(/Status:\s*released/i);
    expect(section).toMatch(/npm view arkgate@4\.8\.31 version/);
    expect(section).not.toMatch(/npm `latest` is/);
    expect(section).not.toMatch(/latest remains/);
    expect(section).not.toMatch(/daily/i);
    expect(section).toMatch(/Weekly ship/);
    for (const ref of ['#382', '#380', '#385', '#383']) {
      expect(section).toContain(ref);
    }
    expect(section).toMatch(/pages\/api/);
    expect(section).toMatch(/utils/);
    expect(section).toMatch(/pnpm install/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.31.md'))).toBe(false);
    expect(read('docs/README.md')).toMatch(/Current release:.*4\.8\.31/s);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.8\.30/s);
    expect(read('ROADMAP.md')).toMatch(/\| 325 \| `RL830` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 326 \| `RL831` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.32 weekly ship', () => {
  it('records the release without asserting registry state (#314)', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.32', '4.8.31');
    expect(section).toMatch(/Status:\s*released/i);
    expect(section).toMatch(/npm view arkgate@4\.8\.32 version/);
    expect(section).not.toMatch(/npm `latest` is/);
    expect(section).not.toMatch(/latest remains/);
    expect(section).not.toMatch(/daily/i);
    expect(section).toMatch(/Weekly ship/);
    for (const ref of ['#393', '#391', '#394', '#390']) {
      expect(section).toContain(ref);
    }
    expect(section).toMatch(/src\/\*\*/);
    expect(section).toMatch(/skill-catalog/);
    expect(section).toMatch(/\.agents\/skills/);
    expect(section).toMatch(/--install-agent-gates --skills-only/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.32.md'))).toBe(false);
    expect(read('docs/README.md')).toMatch(/Current release:.*4\.8\.32/s);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.8\.31/s);
    expect(read('ROADMAP.md')).toMatch(/\| 326 \| `RL831` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 327 \| `RL832` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.33 weekly ship', () => {
  it('records the release without asserting registry state (#314)', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.33', '4.8.32');
    expect(section).toMatch(/Status:\s*released/i);
    expect(section).toMatch(/npm view arkgate@4\.8\.33 version/);
    expect(section).not.toMatch(/npm `latest` is/);
    expect(section).not.toMatch(/latest remains/);
    expect(section).not.toMatch(/daily/i);
    expect(section).toMatch(/Weekly ship/);
    for (const ref of ['#414', '#413', '#412', '#416', '#407', '#410']) {
      expect(section).toContain(ref);
    }
    expect(section).toMatch(/LayerClassification\.resolve/);
    expect(section).toMatch(/src\/domain\/layerMatch\.ts/);
    expect(section).toMatch(/CONFIG_CATCH_ALL_OVERLAP/);
    expect(section).toMatch(/CONFIG_WORKSPACE_OUT_OF_INCLUDE/);
    expect(section).toMatch(/workspaceExclusions/);
    expect(section).toMatch(/eslint\/vite\/tsdown\/svelte/);
    expect(section).toMatch(/Breaking behavior/);
    expect(section).toMatch(/Add it to `include`/);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.33.md'))).toBe(false);
    expect(read('docs/README.md')).toMatch(/Current release:.*4\.8\.33/s);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.8\.32/s);
    expect(read('ROADMAP.md')).toMatch(/\| 327 \| `RL832` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 328 \| `RL833` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.9.0 minor release', () => {
  it('records the release without asserting registry state (#314)', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.9.0', '4.8.33');
    expect(section).toMatch(/Status:\s*released/i);
    expect(section).toMatch(/npm view arkgate@4\.9\.0 version/);
    expect(section).not.toMatch(/npm `latest` is/);
    expect(section).not.toMatch(/latest remains/);
    expect(section).toMatch(/POLICY_WEAKENING_BLOCKED/);
    expect(section).toMatch(/wireOrderPlane/);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.9.0.md'))).toBe(false);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.9\.0/s);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.8\.33/s);
    expect(read('ROADMAP.md')).toMatch(/\| 328 \| `RL833` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 329 \| `RL900` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.9.1 patch release', () => {
  it('records the release without asserting registry state (#314)', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.9.1', '4.9.0');
    expect(section).toMatch(/Status:\s*released/i);
    expect(section).toMatch(/npm view arkgate@4\.9\.1 version/);
    expect(section).not.toMatch(/npm `latest` is/);
    expect(section).not.toMatch(/latest remains/);
    expect(section).toMatch(/collectExistingDirNames/);
    expect(section).toMatch(/bin\/lib\/check-args\.mjs/);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.9.1.md'))).toBe(false);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.9\.1/s);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.9\.0/s);
    expect(read('ROADMAP.md')).toMatch(/\| 329 \| `RL900` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 330 \| `RL901` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.9.2 patch release', () => {
  it('records the release without asserting registry state (#314)', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.9.2', '4.9.1');
    expect(section).toMatch(/Status:\s*released/i);
    expect(section).toMatch(/npm view arkgate@4\.9\.2 version/);
    expect(section).not.toMatch(/npm `latest` is/);
    expect(section).not.toMatch(/latest remains/);
    expect(section).toMatch(/domain-event-on-mutation/);
    expect(section).toMatch(/decisionTape/);
    expect(section).toMatch(/Publish npm/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.9.2.md'))).toBe(false);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.9\.2/s);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.9\.1/s);
    expect(read('ROADMAP.md')).toMatch(/\| 331 \| `RL902` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.9.3 patch release', () => {
  it('records the release without asserting registry state (#314)', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.9.3', '4.9.2');
    expect(section).toMatch(/Status:\s*released/i);
    expect(section).toMatch(/npm view arkgate@4\.9\.3 version/);
    expect(section).not.toMatch(/npm `latest` is/);
    expect(section).not.toMatch(/latest remains/);
    expect(section).toMatch(/domain-event-on-mutation/);
    expect(section).toMatch(/ensureInvariants/);
    expect(section).toMatch(/events\.push/);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.9.3.md'))).toBe(false);
    expect(read('ROADMAP.md')).toMatch(/\| 332 \| `RL903` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.9.4 audit fix batch', () => {
  it('records the release without asserting registry state (#314)', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.9.4', '4.9.3');
    expect(section).toMatch(/Status:\s*released/i);
    expect(section).toMatch(/npm view arkgate@4\.9\.4 version/);
    expect(section).not.toMatch(/npm `latest` is/);
    expect(section).not.toMatch(/latest remains/);
    expect(section).toMatch(/Grok write gate fails closed/);
    expect(section).toMatch(/WRITE_GATE_INPUT_TRUNCATED/);
    expect(section).toMatch(/Hook root walks the written file's tree/);
    expect(section).toMatch(/WRITE_GATE_STALE_GLOBAL/);
    expect(section).toMatch(/Day-one honesty/);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.9.4.md'))).toBe(false);
    expect(read('ROADMAP.md')).toMatch(/\| 333 \| `RL904` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 334 \| `RL905` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.26 root and strict config', () => {
  it('records the release without asserting registry state (#314)', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.26', '4.8.25');
    expect(section).toMatch(/Status:\s*released/i);
    expect(section).toMatch(/npm view arkgate@4\.8\.26 version/);
    expect(section).not.toMatch(/npm `latest` is/);
    expect(section).not.toMatch(/latest remains/);
    for (const ref of ['#353', '#352', '#354']) {
      expect(section).toContain(ref);
    }
    expect(section).toMatch(/--root/);
    expect(section).toMatch(/--config/);
    expect(section).toMatch(/base-ref discovery/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.26.md'))).toBe(false);
    expect(read('docs/README.md')).toMatch(/Current release:.*4\.8\.27/s);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.8\.25/s);
    expect(read('ROADMAP.md')).toMatch(/\| 320 \| `RL825` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 321 \| `RL826` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.25 weekly accumulate', () => {
  it('records the release without asserting registry state (#314)', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.25', '4.8.24');
    expect(section).toMatch(/Status:\s*released/i);
    expect(section).toMatch(/npm view arkgate@4\.8\.25 version/);
    expect(section).not.toMatch(/npm `latest` is/);
    expect(section).not.toMatch(/latest remains/);
    for (const ref of ['#342', '#344', '#345', '#346', '#347', '#348', '#349', '#350']) {
      expect(section).toContain(ref);
    }
    expect(section).toMatch(/childSlices\.arkRulesFile/);
    expect(section).toMatch(/writes-via-aggregate/);
    expect(section).toMatch(/brace-expansion/);
    expect(section).toMatch(/16\.3\.6/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.25.md'))).toBe(false);
    expect(read('docs/README.md')).toMatch(/Current release:.*4\.8\.25/s);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.8\.24/s);
    expect(read('ROADMAP.md')).toMatch(/\| 299 \| `RL824` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 320 \| `RL825` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.24 slices follow-ups, audit, memory', () => {
  it('records the release without asserting registry state (#314)', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.24', '4.8.23');
    expect(section).toMatch(/Status:\s*released/i);
    expect(section).toMatch(/npm view arkgate@4\.8\.24 version/);
    expect(section).not.toMatch(/npm `latest` is/);
    for (const ref of ['#335', '#336', '#337', '#338', '#339']) {
      expect(section).toContain(ref);
    }
    expect(section).toMatch(/stopAt/);
    expect(section).toMatch(/childSlices\.message/);
    expect(section).toMatch(/siblings\.ratchet/);
    expect(section).toMatch(/CONFIG_CHILD_SLICES_INERT/);
    expect(section).toMatch(/CONFIG_SLICE_LEGACY_STARS_ID/);
    expect(section).toMatch(/Memory and speed/);
    expect(section).toMatch(/WRITE_GATE_UNAVAILABLE/);
    expect(section).toMatch(/Minimum version 4\.8\.24/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.24.md'))).toBe(false);
    expect(read('docs/README.md')).toMatch(/Current release:.*4\.8\.24/s);
    expect(read('docs/README.md')).toMatch(/Prior published:.*4\.8\.23/s);
    expect(read('ROADMAP.md')).toMatch(/\| 298 \| `RL823` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 299 \| `RL824` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.23 hierarchical slices', () => {
  it('records the release without asserting registry state (#314)', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.23', '4.8.22');
    expect(section).toMatch(/Status:\s*released/i);
    expect(section).toMatch(/npm view arkgate@4\.8\.23 version/);
    expect(section).not.toMatch(/npm `latest` is/);
    expect(section).toMatch(/#326/);
    for (const pr of ['#327', '#328', '#329', '#330', '#331', '#332', '#333']) {
      expect(section).toContain(pr);
    }
    expect(section).toMatch(/childSlices/);
    expect(section).toMatch(/CROSS_PARENT_SLICE/);
    expect(section).toMatch(/CROSS_SIBLING_SLICE/);
    expect(section).toMatch(/deny-cross-parent/);
    expect(section).toMatch(/sliceAliases/);
    expect(section).toMatch(/flatParentPilot/);
    expect(section).toMatch(/Minimum version 4\.8\.23/);
    expect(section).toMatch(/4\.8\.22 and older reject/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).toMatch(/does \*\*not\*\* turn `arkOrder` on/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(section).not.toMatch(/Status:\s*unreleased/i);
    expect(fs.existsSync(path.join(REPO, 'docs/releases/4.8.23.md'))).toBe(false);
    expect(read('ROADMAP.md')).toMatch(/\| 297 \| `RL822` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 298 \| `RL823` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.11 nested-config Shape patch', () => {
  it('records the complete published release', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.11', '4.8.10');
    expect(section).toMatch(/Status:\s*published/i);
    expect(section).toMatch(/nested `--config`/i);
    expect(section).toMatch(/walk-up/);
    expect(section).toMatch(/adapterContract/);
    expect(section).toMatch(/agentProjection/);
    expect(section).toMatch(/doctorResidentWarm/);
    expect(section).toMatch(/browserslist/);
    expect(section).toMatch(/fast-uri/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(section).not.toMatch(/No package version bump/);
    expect(section).not.toMatch(/Status:\s*unreleased/i);

    const notes = read('docs/releases/4.8.11.md');
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).toMatch(/arkgate@4\.8\.11/);
    expect(notes).toMatch(/nested `--config`/i);
    expect(notes).toMatch(/adapterContract/);
    expect(notes).toMatch(/agentProjection/);
    expect(notes).toMatch(/doctorResidentWarm/);
    expect(notes).toMatch(/Does \*\*not\*\* close `K01` \/ `Z09`/);
    expect(notes).toMatch(/No `schemaVersion` bump/);
    expect(notes).toMatch(/1\. \[x\].*Final release gates/s);
    expect(notes).toMatch(/10\. \[x\].*RL811/s);
    expect(notes).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(read('ROADMAP.md')).toMatch(/\| 268 \| `RL811` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.10 Amarilla first-aggregate patch', () => {
  it('records the complete published release', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.10', '4.8.9');
    expect(section).toMatch(/Status:\s*published/i);
    expect(section).toMatch(/ARKRULE_HINT_BUDGET_EXHAUSTED/);
    expect(section).toMatch(/writes-via-aggregate/);
    expect(section).toMatch(/postgres/);
    expect(section).toMatch(/drizzle-orm\/postgres-js/);
    expect(section).toMatch(/ARKORDER_GENERIC_UPDATE/);
    expect(section).toMatch(/--sensors/);
    expect(section).toMatch(/validity verdict/);
    expect(section).toMatch(/arkgate report/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    expect(section).not.toMatch(/No package version bump/);
    expect(section).not.toMatch(/Status:\s*unreleased/i);

    const notes = read('docs/releases/4.8.10.md');
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).toMatch(/arkgate@4\.8\.10/);
    expect(notes).toMatch(/HINT01/);
    expect(notes).toMatch(/writes-via-aggregate/);
    expect(notes).toMatch(/postgres/);
    expect(notes).toMatch(/drizzle-orm\/postgres-js/);
    expect(notes).toMatch(/GENERIC_UPDATE/);
    expect(notes).toMatch(/--sensors/);
    expect(notes).toMatch(/validity verdict/);
    expect(notes).toMatch(/arkgate report/);
    expect(notes).toMatch(/Does \*\*not\*\* close `K01` \/ `Z09`/);
    expect(notes).toMatch(/No `schemaVersion` bump/);
    expect(notes).toMatch(/1\. \[x\].*Final release gates/s);
    expect(notes).toMatch(/10\. \[x\].*RL810/s);
    expect(notes).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(read('ROADMAP.md')).toMatch(/\| 256 \| `HINT01` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 266 \| `IN01` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 267 \| `RL810` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.9 field diagnostic patch', () => {
  it('records the complete published release', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.9', '4.8.8');
    expect(section).toMatch(/Status:\s*published/i);
    expect(section).toMatch(/os\.homedir|CLAUDE_HOME/i);
    expect(section).toMatch(/contract-dead-rule/);
    expect(section).toMatch(/peerIsolation/);
    expect(section).toMatch(/ci-not-fail-closed/);
    expect(section).toMatch(/missing-gates/);
    expect(section).toMatch(/managed-consent-required/);
    expect(section).toMatch(/afterHash/);
    expect(section).toMatch(/beforeIdentity|afterIdentity/);
    expect(section).toMatch(/LAYER_INTENT_REFERENCE_VIOLATION/);
    expect(section).toMatch(/sharedRoots/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Does not close\s*`K01`\s*\/\s*`Z09`/);
    expect(section).not.toMatch(/Status:\s*prepared/i);

    const notes = read('docs/releases/4.8.9.md');
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).toMatch(/arkgate@4\.8\.9/);
    expect(notes).toMatch(/AH01/);
    expect(notes).toMatch(/CS01/);
    expect(notes).toMatch(/CI01/);
    expect(notes).toMatch(/UP01/);
    expect(notes).toMatch(/PX01/);
    expect(notes).toMatch(/INT01/);
    expect(notes).toMatch(/ci-not-fail-closed/);
    expect(notes).toMatch(/managed-consent-required/);
    expect(notes).toMatch(/afterHash/);
    expect(notes).toMatch(/LAYER_INTENT_REFERENCE_VIOLATION/);
    expect(notes).toMatch(/Does \*\*not\*\* close `K01` \/ `Z09`/);
    expect(notes).toMatch(/1\. \[x\].*Final release gates/s);
    expect(notes).toMatch(/10\. \[x\].*RL89/s);
    expect(notes).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(read('ROADMAP.md')).toMatch(/\| 242 \| `AH01` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 243 \| `CS01` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 244 \| `CI01` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 245 \| `UP01` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 246 \| `PX01` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 247 \| `INT01` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 248 \| `RL89` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.8 dashboard and honesty patch', () => {
  it('records the complete published release', () => {
    const changelog = changelogText();
    const section = changelogSection(changelog, '4.8.8', '4.8.7');
    expect(section).toMatch(/Status:\s*published/i);
    expect(section).toMatch(/ark-dashboard.*arkgate-dashboard/is);
    expect(section).toMatch(/ark dashboard.*dispatch/is);
    expect(section).toMatch(/GET \/outbox.*GET \/workflows/is);
    expect(section).toMatch(/capped at 32/i);
    expect(section).toMatch(/InMemory.*memory-only/is);
    expect(section).toMatch(/semantic entailment/i);
    expect(section).toMatch(/four plain-English story/i);
    expect(section).not.toMatch(/Status:\s*prepared/i);

    const notes = read('docs/releases/4.8.8.md');
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).toMatch(/arkgate@4\.8\.8/);
    expect(notes).toMatch(/ark-dashboard.*arkgate-dashboard/is);
    expect(notes).toMatch(/ark dashboard.*dispatch/is);
    expect(notes).toMatch(/GET \/outbox.*GET \/workflows/is);
    expect(notes).toMatch(/capped at 32/i);
    expect(notes).toMatch(/InMemory.*memory/is);
    expect(notes).toMatch(/paid.*derived/is);
    expect(notes).toMatch(/STAR is only the writing method/i);
    expect(notes).toMatch(/Does \*\*not\*\* close `K01` \/ `Z09`/);
    expect(notes).toMatch(/1\. \[x\].*Final release gates/s);
    expect(notes).toMatch(/10\. \[x\].*RL88/s);
    expect(notes).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(read('ROADMAP.md')).toMatch(/\| 238 \| `AO09` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 239 \| `ST01` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 240 \| `ST02` \| `done`/);
    expect(read('ROADMAP.md')).toMatch(/\| 241 \| `RL88` \| `done`/);
  });
});

describe('CHANGELOG + release note cover 4.8.7 layer description projection', () => {
  it('records LD captions, published status, and does not close K01/Z09', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.8\.7 —/);
    const section = changelogSection(changelog, '4.8.7', '4.8.6');
    expect(section).toMatch(/Status:\s*published/i);
    expect(section).toMatch(/layers\[\]\.description/);
    expect(section).toMatch(/Purchase requests — from asked to received/);
    expect(section).toMatch(/app-context caption|app context/i);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/schemaVersion/);
    expect(section).toMatch(/Does not close `K01` \/ `Z09`|Does not close K01/);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    const notes = read('docs/releases/4.8.7.md');
    expect(notes).toMatch(/arkgate@4\.8\.7/);
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(notes).toMatch(/Purchase requests — from asked to received/);
    expect(notes).toMatch(/Does \*\*not\*\* close `K01`/);
    expect(notes).toMatch(/No required config migration/i);
    expect(notes).toMatch(/Z09|RB-11/i);
    expect(notes).toMatch(/schemaVersion/);
    expect(notes).toMatch(/still 13/);
    expect(read('ROADMAP.md')).toMatch(/`K01` \| `parked`/);
  });
});

describe('CHANGELOG + release note cover 4.8.3 writes-via-aggregate', () => {
  it('records the sensor, ADR 0032, published status, and does not close K01/Z09', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.8\.3 —/);
    const section = changelogSection(changelog, '4.8.3', '4.8.2');
    expect(section).toMatch(/writes-via-aggregate/);
    expect(section).toMatch(/xiKeys/);
    expect(section).toMatch(/ARKORDER_XI_FIELD_WRITE|XI_FIELD_WRITE/);
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Status:\s*published/i);
    expect(section).toMatch(/Does not close `K01` \/ `Z09`|Does not close K01/);
    const notes = read('docs/releases/4.8.3.md');
    expect(notes).toMatch(/arkgate@4\.8\.3/);
    expect(notes).toMatch(/writes-via-aggregate/);
    expect(notes).toMatch(/0032/);
    expect(notes).toMatch(/Does \*\*not\*\* close `K01`/);
    expect(notes).toMatch(/No required config migration/i);
    expect(read('docs/adr/0032-writes-via-aggregate-sensor.md')).toMatch(/writes-via-aggregate/);
    expect(read('templates/arkrules/ApplicationOrchestration.json')).toMatch(
      /writes-via-aggregate/
    );
  });
});

describe('CHANGELOG + release note cover 4.8.2 skills four-plane honesty', () => {
  it('records four-plane skills, published status, and does not close K01/Z09', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.8\.2 —/);
    expect(changelog).toMatch(/Does not close `K01` \/ `Z09`|Does not close K01/);
    const section = changelogSection(changelog, '4.8.2', '4.8.1');
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Status:\s*published/i);
    expect(section).toMatch(/four-plane|ArkOrder/i);
    expect(section).toMatch(/kernelRoots/);
    expect(section).toMatch(/arkgate\/runtime/);
    expect(section).toMatch(/adopt|place|autopilot/i);
    const notes = read('docs/releases/4.8.2.md');
    expect(notes).toMatch(/arkgate@4\.8\.2/);
    expect(notes).toMatch(/Does \*\*not\*\* close `K01`/);
    expect(notes).not.toMatch(/Closes K01/);
    expect(notes).toMatch(/No required config migration/i);
    expect(notes).toMatch(/kernelRoots/);
    expect(notes).toMatch(/arkgate\/runtime/);
    expect(notes).toMatch(/ArkOrder/);
    expect(notes).toMatch(/Z09|RB-11/i);
    expect(read('ROADMAP.md')).toMatch(/`K01` \| `parked`/);
  });
});

describe('CHANGELOG + release note cover 4.7.6 ArkRun workflow primitives', () => {
  it('records primitives, published status, and does not close K01', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.7\.6 —/);
    expect(changelog).toMatch(/Does \*\*not\*\* close `K01`|Does not close K01/);
    const section = changelogSection(changelog, '4.7.6', '4.7.5');
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Status:\s*published/i);
    expect(section).toMatch(/tx|OCC|lease|resume/i);
    const notes = read('docs/releases/4.7.6.md');
    expect(notes).toMatch(/arkgate@4\.7\.6/);
    expect(notes).toMatch(/Does \*\*not\*\* close `K01`/);
    expect(notes).not.toMatch(/Closes K01/);
    expect(notes).toMatch(/No required config migration/i);
    expect(read('ROADMAP.md')).toMatch(/`K01` \| `parked`/);
  });
});

describe('CHANGELOG + release note cover 4.7.5 Write. Check. Ship. patch', () => {
  it('records Write. Check. Ship. first-contact copy and no required migration', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.7\.5 —/);
    expect(changelog).toMatch(/Write\. Check\. Ship\./);
    expect(changelog).toMatch(/bad import/);
    expect(changelog).toMatch(/Does not close Z09/);
    const section = changelogSection(changelog, '4.7.5', '4.7.4');
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Status:\s*published/i);
    expect(section).toMatch(/README H1/);
    expect(section).toMatch(/ASCII/);
    const notes = read('docs/releases/4.7.5.md');
    expect(notes).toMatch(/arkgate@4\.7\.5/);
    expect(notes).toMatch(/mcp-publisher validate server\.json/);
    expect(notes).toMatch(/No required config migration/i);
    expect(notes).toMatch(/Z09|RB-11/i);
    expect(notes).toMatch(/K01/);
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).not.toMatch(/amarilla/i);
    expect(notes).toMatch(/not republished/i);
    expect(read('README.md')).toMatch(/Write\. Check\. Ship\./);
    expect(read('README.md')).toMatch(/When the agent writes a bad import/);
  });
});

describe('CHANGELOG + release note cover 4.7.4 companion registry', () => {
  it('records experimental companion publish and no required migration', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.7\.4 —/);
    expect(changelog).toMatch(/@arkgate\/runtime/);
    expect(changelog).toMatch(/experimental/);
    expect(changelog).toMatch(/Does not close Z09/);
    const section = changelogSection(changelog, '4.7.4', '4.7.3');
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Status:\s*published/i);
    const notes = read('docs/releases/4.7.4.md');
    expect(notes).toMatch(/arkgate@4\.7\.4/);
    expect(notes).toMatch(/@arkgate\/runtime/);
    expect(notes).toMatch(/experimental/);
    expect(notes).toMatch(/mcp-publisher validate server\.json/);
    expect(notes).toMatch(/No required config migration/i);
    expect(notes).toMatch(/Z09|RB-11/i);
    expect(notes).toMatch(/K01/);
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).not.toMatch(/amarilla/i);
  });
});

describe('CHANGELOG + release note cover 4.7.3 remaining wording patch', () => {
  it('records remaining first-contact copy and no required migration', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.7\.3 —/);
    expect(changelog).toMatch(/illegal import/);
    expect(changelog).toMatch(/API Gateway/);
    expect(changelog).toMatch(/Does not close Z09/);
    const section = changelogSection(changelog, '4.7.3', '4.7.2');
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Status:\s*published/i);
    expect(section).toMatch(/README H1/);
    const notes = read('docs/releases/4.7.3.md');
    expect(notes).toMatch(/arkgate@4\.7\.3/);
    expect(notes).toMatch(/mcp-publisher validate server\.json/);
    expect(notes).toMatch(/No required config migration/i);
    expect(notes).toMatch(/Z09|RB-11/i);
    expect(notes).toMatch(/K01/);
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).not.toMatch(/amarilla/i);
    expect(read('README.md')).toMatch(/Write\. Check\. Ship\./);
    expect(read('README.md')).toMatch(/When the agent writes a bad import/);
  });
});

describe('CHANGELOG + release note cover 4.7.2 wording patch', () => {
  it('records common-language first-contact copy and no required migration', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.7\.2 —/);
    expect(changelog).toMatch(/illegal import/);
    expect(changelog).toMatch(/API Gateway/);
    expect(changelog).toMatch(/Does not close Z09/);
    const section = changelogSection(changelog, '4.7.2', '4.7.1');
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Status:\s*published/i);
    const notes = read('docs/releases/4.7.2.md');
    expect(notes).toMatch(/arkgate@4\.7\.2/);
    expect(notes).toMatch(/mcp-publisher validate server\.json/);
    expect(notes).toMatch(/No required config migration/i);
    expect(notes).toMatch(/Z09|RB-11/i);
    expect(notes).toMatch(/K01/);
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).not.toMatch(/amarilla/i);
  });
});

describe('CHANGELOG + release note cover 4.7.1 one-catalog patch', () => {
  it('records picker stamp, canonical catalog, prune, and no new skill names', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.7\.1 —/);
    expect(changelog).toMatch(/arkgate@<version>|visible skill version|picker/i);
    expect(changelog).toMatch(/prune-home-duplicates/);
    expect(changelog).toMatch(/\.agents\/skills/);
    expect(changelog).toMatch(/Does not close Z09/);
    const section = changelogSection(changelog, '4.7.1', '4.7.0');
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Status:\s*published/i);
    expect(section).not.toMatch(/Status:\s*unpublished/i);
    const notes = read('docs/releases/4.7.1.md');
    expect(notes).toMatch(/arkgate@4\.7\.1/);
    expect(notes).toMatch(/prune-home-duplicates/);
    expect(notes).toMatch(/mcp-publisher validate server\.json/);
    expect(notes).toMatch(/No required config migration/i);
    expect(notes).toMatch(/Z09|RB-11/i);
    expect(notes).toMatch(/K01/);
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).not.toMatch(/amarilla/i);
  });
});

describe('CHANGELOG + release note cover 4.7.0 ArkRun extra', () => {
  it('records arkRun extra, skip corpus, durability honesty, and published status', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.7\.0 —/);
    expect(changelog).toMatch(/arkRun extra|ArkRun/);
    expect(changelog).toMatch(/skip corpus/);
    expect(changelog).toMatch(/notAScore/);
    expect(changelog).toMatch(/createStrictArkKernel/);
    expect(changelog).toMatch(/@arkgate\/runtime/);
    expect(changelog).toMatch(/Does not close Z09/);
    expect(changelog).toMatch(/Does not close Z09 \/ K01|Does not close K01/);
    const section = changelogSection(changelog, '4.7.0', '4.6.7');
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Status:\s*published/i);
    expect(section).not.toMatch(/Status:\s*prepared/i);
    const notes = read('docs/releases/4.7.0.md');
    expect(notes).toMatch(/arkgate@4\.7\.0/);
    expect(notes).toMatch(/arkRun/);
    expect(notes).toMatch(/skip corpus|homemade bus|EventEmitter/i);
    expect(notes).toMatch(/not a score|notAScore/i);
    expect(notes).toMatch(/createStrictArkKernel/);
    expect(notes).toMatch(/In-memory stores are not production durability|reference-only/i);
    expect(notes).toMatch(/Z09|RB-11/i);
    expect(notes).toMatch(/K01/);
    expect(notes).toMatch(/mcp-publisher validate server\.json/);
    expect(notes).toMatch(/No required config migration/i);
    expect(notes).not.toMatch(/amarilla/i);
    expect(read('docs/use.md')).toMatch(/ArkRun/);
    expect(read('docs/configuration.md')).toMatch(/arkRun/);
    expect(read('docs/package-surface.md')).toMatch(/arkRun/);
    expect(read('docs/production-hardening.md')).toMatch(/not production durability|InMemory-only/i);
  });
});

describe('CHANGELOG + release note cover 4.6.7 production-hardening patch', () => {
  it('records CODEOWNERS, eval/pack honesty, CLI extracts, timeouts, and HTML cap', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.6\.7 —/);
    expect(changelog).toMatch(/CODEOWNERS/);
    expect(changelog).toMatch(/saas-dashboard/);
    expect(changelog).toMatch(/npm pack/);
    expect(changelog).toMatch(/SPAWN_TIMEOUT_MS/);
    expect(changelog).toMatch(/HTML violation cap|HTML list cap/i);
    expect(changelog).toMatch(/Does not close Z09/);
    const section = changelogSection(changelog, '4.6.7', '4.6.6');
    expect(section).toMatch(/No required config migration/i);
    expect(section).toMatch(/Status:\s*published/i);
    expect(section).not.toMatch(/Status:\s*current/i);
    const notes = read('docs/releases/4.6.7.md');
    expect(notes).toMatch(/arkgate@4\.6\.7/);
    expect(notes).toMatch(/CODEOWNERS/);
    expect(notes).toMatch(/saas-dashboard/);
    expect(notes).toMatch(/SPAWN_TIMEOUT_MS|8s timeout/i);
    expect(notes).toMatch(/Z09/);
    expect(notes).toMatch(/mcp-publisher validate server\.json/);
    expect(notes).not.toMatch(/amarilla/i);
  });
});

describe('CHANGELOG + release note cover 4.6.6 Phase AL honesty', () => {
  it('records adopted, created-path, stewards, compact doctor, and docs surface', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.6\.6 —/);
    expect(changelog).toMatch(/adoption-stance/);
    expect(changelog).toMatch(/domain-logic-in-ui/);
    expect(changelog).toMatch(/--doctor --all/);
    expect(changelog).toMatch(/Does not close Z09/);
    const section = changelogSection(changelog, '4.6.6', '4.6.5');
    expect(section).toMatch(/No required config migration/i);
    const notes = read('docs/releases/4.6.6.md');
    expect(notes).toMatch(/arkgate@4\.6\.6/);
    expect(notes).toMatch(/adoption-stance|advisory-only/);
    expect(notes).toMatch(/--doctor --all/);
    expect(notes).toMatch(/Z09/);
    expect(notes).not.toMatch(/amarilla/i);
  });
});

describe('CHANGELOG + release note cover 4.6.5 product honesty', () => {
  it('records adopt/place/doctor/upgrade surfaces without internal repo names', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.6\.5 —/);
    expect(changelog).toMatch(/SharedKernel/);
    expect(changelog).toMatch(/golden-pattern/);
    expect(changelog).toMatch(/filePath/);
    expect(changelog).toMatch(/ci-merge-boundary/);
    expect(changelog).toMatch(/envelope:\s*"doctor"/);
    const section = changelogSection(changelog, '4.6.5', '4.6.4');
    expect(section).not.toMatch(/amarilla/i);
    const notes = read('docs/releases/4.6.5.md');
    expect(notes).toMatch(/arkgate@4\.6\.5/);
    expect(notes).toMatch(/SharedKernel/);
    expect(notes).toMatch(/CLAUDE\.md/);
    expect(notes).not.toMatch(/amarilla/i);
  });
});

describe('CHANGELOG + release note cover 4.6.4 Codex upgrade guidance', () => {
  it('records the upgrade card, exact refresh command, and published status', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.6\.4 —/);
    expect(changelog).toMatch(/codex-hard-write/);
    expect(changelog).toMatch(/install-agent-gates --tools codex --force/);
    expect(changelog).toMatch(/Status:\s*published/i);

    const notes = read('docs/releases/4.6.4.md');
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).toMatch(/codex-hard-write/);
    expect(notes).toMatch(/install-agent-gates --tools codex --force/);
    expect(notes).toMatch(/restart|trust/i);
    expect(notes).toMatch(/PROCESS_PACKAGE_STALE/);
    expect(notes).toMatch(/global.*project-local|project-local.*global/is);
    expect(notes).toMatch(/Z09|RB-11/i);
  });
});

describe('CHANGELOG + release note cover 4.6.3 Codex hard-write truth', () => {
  it('records the current payload, operation scope, and published status', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.6\.3 —/);
    expect(changelog).toMatch(/tool_input\.command/);
    expect(changelog).toMatch(/complete.*apply_patch|apply_patch.*complete/is);
    expect(changelog).toMatch(/Status:\s*published/i);
    expect(changelog).toMatch(/No required config migration/i);

    const notes = read('docs/releases/4.6.3.md');
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).toMatch(/Codex CLI.*Desktop\/App Server/is);
    expect(notes).toMatch(/tool_input\.command/);
    expect(notes).toMatch(/hard:true/);
    expect(notes).toMatch(/hosted|specialized/i);
    expect(notes).toMatch(/Z09|RB-11/i);
    expect(notes).toMatch(/mcp-publisher validate server\.json/);
  });
});

describe('CHANGELOG + release note cover 4.6.2 first-contact copy train', () => {
  it('records first-contact surfaces and published status', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.6\.2 —/);
    expect(changelog).toMatch(/First-contact|first-contact|\/ark-adopt/i);
    expect(changelog).toMatch(/blocked \{file\}|SessionStart|ark_identity/i);
    expect(changelog).toMatch(/Status:\s*published|on npm `latest`/i);
    expect(changelog).toMatch(/No required config migration/i);
    expect(changelog).toMatch(/One architecture config\. One check\. One coach\./);

    const notes = read('docs/releases/4.6.2.md');
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(notes).toMatch(/4\.6\.2/);
    expect(notes).toMatch(/\/ark-adopt|arkgate-check --doctor|blocked \{file\}/i);
    expect(notes).toMatch(/ark_identity|ark_check/i);
    expect(notes).toMatch(/No required config migration/i);
    expect(notes).toMatch(/Z09|RB-11/i);
    expect(notes).toMatch(/mcp-publisher validate server\.json/);
    expect(notes).toMatch(/One architecture config\. One check\. One coach\./);
    expect(JSON.parse(read('package.json')).description).toBe(
      'When the agent writes a bad import, the write doesn’t land. The same check fails the pull request.'
    );
  });
});

describe('CHANGELOG + release note cover 4.6.1 five-door + team parliament train', () => {
  it('records five doors, team lock, published status', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.6\.1 —/);
    expect(changelog).toMatch(/Five-door|five-door|\/ark-adopt/i);
    expect(changelog).toMatch(/Team parliament|stewards|--contract-session|--changed/i);
    expect(changelog).toMatch(/GitHub handle|noreply|user\.name/i);
    expect(changelog).toMatch(/Status:\s*published|on npm `latest`/i);
    expect(changelog).toMatch(/No required config migration/i);

    const notes = read('docs/releases/4.6.1.md');
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(notes).toMatch(/4\.6\.1/);
    expect(notes).toMatch(/five-door|\/ark-adopt|\/ark-place|\/ark-autopilot/i);
    expect(notes).toMatch(/stewards|--contract-session|--changed|--against/i);
    expect(notes).toMatch(/GitHub handle|noreply/i);
    expect(notes).toMatch(/No required config migration/i);
    expect(notes).toMatch(/Z09|RB-11/i);
    expect(notes).toMatch(/mcp-publisher validate server\.json/);
    expect(notes).toMatch(/Published-surface residual/i);
    expect(notes).toMatch(/tarball.*README|README.*tarball/is);
    expect(notes).toMatch(/still banners \*\*ArkGate 4\.6\.0\*\*|still banners 4\.6\.0/i);
    expect(notes).toMatch(/No 4\.6\.2/i);
    expect(changelog).toMatch(/tarball `README\.md` still banners 4\.6\.0/);
    expect(changelog).toMatch(/No 4\.6\.2 for that banner/);
  });
});

describe('CHANGELOG + release note cover 4.6.0 understandable Ark train', () => {
  it('records plain language, shared homes, published status', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.6\.0 —/);
    expect(changelog).toMatch(/leftover design work|plain language|Understandable Ark/i);
    expect(changelog).toMatch(/--agent-homes|--claude-home|--grok-home/);
    expect(changelog).toMatch(/ArkGate/i);
    expect(changelog).toMatch(/ArkRules/i);
    expect(changelog).toMatch(/Status:\s*published|on npm `latest`/i);
    expect(changelog).toMatch(/No required config migration/i);

    const notes = read('docs/releases/4.6.0.md');
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(notes).toMatch(/4\.6\.0/);
    expect(notes).toMatch(/leftover design work|plain language|shared/i);
    expect(notes).toMatch(/--agent-homes|--claude-home/);
    expect(notes).toMatch(/No required config migration/i);
    expect(notes).toMatch(/Z09|RB-11/i);
  });
});

describe('CHANGELOG + release note cover 4.5.7 Cursor hard-write train', () => {
  it('records Cursor hard write surfaces and published status', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.5\.7 —/);
    expect(changelog).toMatch(/Cursor hard write|\.cursor\/hooks\.json|preToolUse/i);
    expect(changelog).toMatch(/Write\|StrReplace|Write \/ StrReplace|Write\/StrReplace/i);
    expect(changelog).toMatch(/Status:\s*published|on npm `latest`/i);
    expect(changelog).toMatch(/No required config migration/i);

    const notes = read('docs/releases/4.5.7.md');
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(notes).toMatch(/4\.5\.7/);
    expect(notes).toMatch(/\.cursor\/hooks\.json|preToolUse/i);
    expect(notes).toMatch(/Write|StrReplace/i);
    expect(notes).toMatch(/reinjection/i);
    expect(notes).toMatch(/No required config migration/i);
    expect(notes).toMatch(/Z09|RB-11/i);
    expect(notes).toMatch(/Codex|OpenCode/i);
  });
});

describe('CHANGELOG + release note cover 4.5.6 field-upgrade MCP truth train', () => {
  it('records FX surfaces and published status', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.5\.6 —/);
    expect(changelog).toMatch(/Registry-aware|BEHIND_REGISTRY|reasonCode/i);
    expect(changelog).toMatch(/skillDrift|refresh-skills/i);
    expect(changelog).toMatch(/processPackage|processPackageMismatch|processStale/i);
    expect(changelog).toMatch(/postUpgradeChecks/i);
    expect(changelog).toMatch(/Status:\s*published|on npm `latest`/i);
    expect(changelog).toMatch(/No required config migration/i);

    const notes = read('docs/releases/4.5.6.md');
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(notes).toMatch(/4\.5\.6/);
    expect(notes).toMatch(/Registry-aware|skillDrift|processPackage|refresh-skills/i);
    expect(notes).toMatch(/notAScore|advisory/i);
    expect(notes).toMatch(/No required config migration/i);
    expect(notes).toMatch(/Z09|RB-11/i);
  });
});

describe('CHANGELOG + release note cover 4.5.5 deep-module coach train', () => {
  it('records deep-module coach, whatsNew, two-axis done, published status', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.5\.5 —/);
    expect(changelog).toMatch(/Deep-module coach|deepModuleCoach/i);
    expect(changelog).toMatch(/whatsNew|what.?s new|Suggested improvements/i);
    expect(changelog).toMatch(/two-axis done|Enforce green/i);
    expect(changelog).toMatch(/notAScore/);
    expect(changelog).toMatch(/No required config migration/i);
    expect(changelog).toMatch(/Status:\s*published|on npm `latest`/i);

    const notes = read('docs/releases/4.5.5.md');
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(notes).toMatch(/4\.5\.5/);
    expect(notes).toMatch(/deepModuleCoach|Deep-module coach/i);
    expect(notes).toMatch(/whatsNew|what.?s new|Suggested improvements/i);
    expect(notes).toMatch(/two-axis done|Enforce green/i);
    expect(notes).toMatch(/notAScore/);
    expect(notes).toMatch(/No required config migration/i);
    expect(notes).toMatch(/Z09|RB-11/i);
  });
});

describe('CHANGELOG + release note cover 4.5.0 session honesty train', () => {
  it('records status honesty, self-service upgrade, session recipe, and published status', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.5\.0 —/);
    expect(changelog).toMatch(/full.*subset.*unavailable|mode `full`/is);
    expect(changelog).toMatch(/Session recipe|session recipe/i);
    expect(changelog).toMatch(/selfService|self-service|Self-service/i);
    expect(changelog).toMatch(/notAScore/);
    expect(changelog).toMatch(/No required config migration/i);
    expect(changelog).toMatch(/Status:\s*published|on npm `latest`/i);

    const notes = read('docs/releases/4.5.0.md');
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(notes).toMatch(/4\.5\.0/);
    expect(notes).toMatch(/full.*subset.*unavailable|mode `full`/is);
    expect(notes).toMatch(/Session recipe|session recipe/i);
    expect(notes).toMatch(/selfService|self-service|Self-service/i);
    expect(notes).toMatch(/notAScore/);
    expect(notes).toMatch(/No required config migration/i);
    expect(notes).toMatch(/Z09|RB-11/i);
  });

  it('product docs teach session recipe without roadmap-item narrative', () => {
    const use = read('docs/use.md');
    const guide = read('docs/agent-guide.md');
    expect(use).toMatch(/## Session recipe/i);
    expect(use).toMatch(/Bind identity|bind identity/i);
    expect(use).toMatch(/ark status/i);
    expect(use).toMatch(/subset|unavailable|not full/i);
    expect(guide).toMatch(/### Session recipe/i);
    expect(guide).toMatch(/ark_identity|expectedRoot/i);
    expect(guide).toMatch(/improvementCompass\.mode|mode is not full|mode !== full/i);
    // IC06 hygiene: public lanes must not lead with DF/IC/ACS ticket codes as the story
    expect(use).not.toMatch(/\bDF0[1-6]\b/);
    expect(guide).not.toMatch(/\bDF0[1-6]\b/);
  });
});

describe('CHANGELOG + release note cover 4.4.0 improvement compass train', () => {
  it('records compass surfaces and published status', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.4\.0 —/);
    expect(changelog).toMatch(/Improvement compass|improvement compass/i);
    expect(changelog).toMatch(/notAScore/);
    expect(changelog).toMatch(/data-advisory="improvementCompass"|improvementCompass/i);
    expect(changelog).toMatch(/No required config migration/i);
    expect(changelog).toMatch(/Status:\s*published|on npm `latest`/i);

    const notes = read('docs/releases/4.4.0.md');
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(notes).toMatch(/arkgate@4\.4\.0|4\.4\.0/);
    expect(notes).toMatch(/notAScore/);
    expect(notes).toMatch(/improvement compass|Improvement compass/i);
    expect(notes).toMatch(/modularity/i);
    expect(notes).toMatch(/No required config migration/i);
    expect(notes).toMatch(/Z09|RB-11/i);
  });
});

describe('CHANGELOG + release note cover 4.3.0 agent contract surface train', () => {
  it('records ACS surfaces and published status', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.3\.0 —/);
    expect(changelog).toMatch(/Diagnostic code catalog|ACS02/i);
    expect(changelog).toMatch(/status --json|status manifest|ACS03/i);
    expect(changelog).toMatch(/agents-md|agent projection|ACS04/i);
    expect(changelog).toMatch(/Agent Skills|agent-skills|ACS05/i);
    expect(changelog).toMatch(/findingRef|finding refs|ACS06/i);
    expect(changelog).toMatch(/placement-ab|placement A\/B|ACS07/i);
    expect(changelog).toMatch(/No required config migration/i);
    expect(changelog).toMatch(/Status:\s*published|on npm `latest`/i);

    const notes = read('docs/releases/4.3.0.md');
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).toMatch(/arkgate@4\.3\.0/);
    expect(notes).toMatch(/`latest`/);
    expect(notes).toMatch(/No required config migration/i);
    expect(notes).toMatch(/ACS02|diagnostic/i);
    expect(notes).toMatch(/ACS03|status/i);
    expect(notes).toMatch(/ACS04|projection|agents-md/i);
    expect(notes).toMatch(/ACS05|Agent Skills|13/i);
    expect(notes).toMatch(/ACS06|findingRef|1\.5/i);
    expect(notes).toMatch(/ACS07|placement/i);
    expect(notes).toMatch(/Z09|RB-11/i);
    expect(notes).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
  });
});

describe('CHANGELOG + release note cover 4.2.1 Next 16.3 train', () => {
  it('records Next 16 proxy include fix and published status', () => {
    const changelog = changelogText();
    expect(changelog).toMatch(/## 4\.2\.1 —/);
    expect(changelog).toMatch(/published/i);
    expect(changelog).toMatch(/proxy\.ts|Next 16/i);
    expect(changelog).toMatch(/16\.3\.0/);

    const notes = read('docs/releases/4.2.1.md');
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(notes).toMatch(/arkgate@4\.2\.1/);
    expect(notes).toMatch(/proxy\.ts/i);
    expect(notes).toMatch(/16\.3/);
    expect(notes).toMatch(/No required config migration/i);
    expect(notes).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
  });
});

describe('CHANGELOG + release note cover 3.7.0 Phase Y', () => {
  it('CHANGELOG 3.7.0 names every shipped Y surface and both focused fixes', () => {
    const body = changelogText();
    expect(body).toMatch(/## 3\.7\.0/);
    expect(body).toMatch(/reshape-decisions\.json/);
    expect(body).toMatch(/handler-in-persistence/);
    expect(body).toMatch(/parseHealth/);
    expect(body).toMatch(/Mechanical-edit hygiene \(Y04\)/);
    expect(body).toMatch(/Cycle budgets \(Y05\)/);
    expect(body).toMatch(/node:process/);
    expect(body).toMatch(/Portable peer isolation/);
    expect(body).toMatch(/restore it/i);
    expect(body).toMatch(/No product-policy gate weakening/i);
  });

  it('docs/releases/3.7.0.md has the upgrade path and boundary honesty', () => {
    const body = read('docs/releases/3.7.0.md');
    expect(body).toMatch(/arkgate@3\.7\.0/);
    expect(body).toMatch(/npm install -D arkgate@3\.7\.0/);
    expect(body).toMatch(/reshape-decisions\.json/);
    expect(body).toMatch(/doctor\.parseHealth/);
    expect(body).toMatch(/FORBIDDEN_GLOBAL/);
    expect(body).toMatch(/branch floor is explicitly recalibrated from 85% to 84\.5%/);
    expect(body).toMatch(/mcp-publisher validate server\.json/);
    expect(body).toMatch(/mcp-publisher publish server\.json/);
    expect(body).toMatch(/advisory/i);
    expect(body).toMatch(/No breaking/i);
    expect(body).toMatch(/Y06, Y07, Y09, and Y10 remain parked/);
    expect(body).not.toMatch(/weakens the gate|gate was weakened/i);
  });

  it('public release pointers cover published 4.6.2 and retain prior notes', () => {
    expect(read('docs/README.md')).toMatch(/4\.6\.2/);
    expect(read('docs/README.md')).toMatch(/releases\/4\.6\.2\.md/);
    expect(read('docs/README.md')).toMatch(/4\.6\.1/);
    expect(read('docs/README.md')).toMatch(/releases\/4\.6\.1\.md/);
    expect(read('docs/README.md')).toMatch(/4\.6\.0/);
    expect(read('docs/README.md')).toMatch(/releases\/4\.6\.0\.md/);
    expect(read('docs/README.md')).toMatch(/4\.5\.7|4\.5\.6|4\.5\.5/);
    expect(read('README.md')).toMatch(/npm `latest`|on npm/);
    expect(read('CONTRIBUTING.md')).toMatch(/docs\/releases\//);
    expect(read('CONTRIBUTING.md')).toMatch(/Optional \(not gates\)/);
    expect(read('docs/package-surface.md')).toMatch(/4\.6\.0\.md/);
    expect(read('docs/package-surface.md')).toMatch(/4\.5\.7\.md|4\.5\.6\.md|4\.5\.0\.md|4\.4\.0\.md|4\.3\.0\.md/);
  });
});

describe('CHANGELOG + release note cover 4.1.1 Phase EH + retain 4.1.0 field train', () => {
  it('CHANGELOG 4.1.1 names EH honesty, gitignore, base-ref, provider plan, published status', () => {
    const body = changelogText();
    expect(body).toMatch(/## 4\.1\.1/);
    expect(body).toMatch(/published/i);
    expect(body).toMatch(/soft-write|environment residual|contractReadiness/i);
    expect(body).toMatch(/gitignore|\.ark\/\*/i);
    expect(body).toMatch(/first-push|base-ref|fail-on-new-smells/i);
    expect(body).toMatch(/unavailable-plan|provider-policy/i);
    expect(body).toMatch(/repair-envelope|reinjection/i);
    expect(body).toMatch(/## 4\.1\.0/);
    expect(body).toMatch(/app\/api|ApplicationOrchestration|Next API/i);
    expect(body).toMatch(/productHonesty|false-green|not finished/i);
  });

  it('docs/releases/4.1.1.md is published with upgrade path and no Z09 closed claims', () => {
    const body = read('docs/releases/4.1.1.md');
    expect(body).toMatch(/arkgate@4\.1\.1|4\.1\.1/);
    expect(body).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(body).not.toMatch(/\*\*Status:\*\*\s*prepared/i);
    expect(body).toMatch(/Z09|RB-11/i);
    expect(body).toMatch(/soft-write|Not finished|contract ready/i);
    expect(body).not.toMatch(/closes Z09|Z09 closed|RB-11 closed/i);
    // Historical publication truth stays pinned even after CURRENT advances.
    const escapedVersion = '4\\.1\\.1';
    expect(body).toMatch(
      new RegExp(
        String.raw`npm view arkgate dist-tags\.latest\`?\s*→\s*\`${escapedVersion}\``
      )
    );
  });

  it('docs/releases/4.1.0.md remains published historical notes', () => {
    const body = read('docs/releases/4.1.0.md');
    expect(body).toMatch(/arkgate@4\.1\.0/);
    expect(body).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(body).toMatch(/productHonesty/i);
  });
});

describe('CHANGELOG + release note cover 4.0.1 Fase 0 field patch', () => {
  it('CHANGELOG 4.0.1 names stale CLI guard, ArkRules HTML catalog, dual-plane honesty', () => {
    const body = changelogText();
    expect(body).toMatch(/## 4\.0\.1/);
    expect(body).toMatch(/Stale global CLI|fail closed/i);
    expect(body).toMatch(/rulesUnderContract|structure sensors/i);
    expect(body).toMatch(/Dual-plane honesty|never merge into one architecture score/i);
    expect(body).toMatch(/82\.5/);
    expect(body).toMatch(/No required config migration|Does not weaken/i);
  });

  it('docs/releases/4.0.1.md has upgrade path and published honesty', () => {
    const body = read('docs/releases/4.0.1.md');
    expect(body).toMatch(/arkgate@4\.0\.1/);
    expect(body).toMatch(/npm install -D arkgate@4\.0\.1/);
    expect(body).toMatch(/fail closed|stale global CLI/i);
    expect(body).toMatch(/rulesUnderContract|section card/i);
    expect(body).toMatch(/No required config migration/i);
    expect(body).toMatch(/\*\*Released:\*\*/);
    expect(body).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(body).toMatch(/Z09|RB-11/i);
  });
});

describe('CHANGELOG + release note cover 4.0.0 ArkRules major', () => {
  it('CHANGELOG 4.0.0 names AR04 breaking and ArkRules opt-in foundations', () => {
    const body = changelogText();
    expect(body).toMatch(/## 4\.0\.0/);
    expect(body).toMatch(/arkgate\/runtime|@arkgate\/runtime/);
    expect(body).toMatch(/arkRules|ArkRules/);
    expect(body).toMatch(/classShapes|aggregate-private-state|ARKRULE_SCOPE_EMPTY/i);
    expect(body).toMatch(/Z09|RB-11/i);
    expect(body).toMatch(/Branch floor.*84\.5%.*83\.0%|84\.5% → 83\.0%/i);
    expect(body).not.toMatch(/do not publish as 3\.9\.x/i);
  });

  it('docs/releases/4.0.0.md has upgrade path and published honesty', () => {
    const body = read('docs/releases/4.0.0.md');
    expect(body).toMatch(/arkgate@4\.0\.0/);
    expect(body).toMatch(/npm install -D arkgate@4\.0\.0/);
    expect(body).toMatch(/@arkgate\/runtime/);
    expect(body).toMatch(/Status:\*\*\s*published/i);
    expect(body).toMatch(/Z09|RB-11/i);
    expect(body).toMatch(/opt-in|arkRules/i);
    expect(body).toMatch(/84\.5%.*83\.0%|branch floor/i);
  });
});

describe('CHANGELOG + release note cover 3.9.2 enforcement honesty', () => {
  it('CHANGELOG 3.9.2 names coverage honesty, soft hosts, graph-blind, and design-weak forbids', () => {
    const body = changelogText();
    expect(body).toMatch(/## 3\.9\.2/);
    expect(body).toMatch(/coverageHonesty|enforcement-honesty|worse-than-no-gate/i);
    expect(body).toMatch(/graph-blind|graphBlindSpots|template-interpolation/i);
    expect(body).toMatch(/multiPilotBatchForbidden|autoApplyForbidden|one pilot/i);
    expect(body).toMatch(/parked-Y07|Y07|Y09/i);
    expect(body).toMatch(/No required config migration/i);
  });

  it('docs/releases/3.9.2.md has upgrade path and published honesty', () => {
    const body = read('docs/releases/3.9.2.md');
    expect(body).toMatch(/arkgate@3\.9\.2/);
    expect(body).toMatch(/npm install -D arkgate@3\.9\.2/);
    expect(body).toMatch(/coverageHonesty|writePath\.honesty|graphBlindSpots/i);
    expect(body).toMatch(/No required config migration/i);
    expect(body).toMatch(/\*\*Released:\*\*/);
    expect(body).toMatch(/\*\*Status:\*\*\s*published/i);
    expect(body).toMatch(/Y07|Y09.*parked/i);
  });
});

describe('CHANGELOG + release note cover 3.9.1 patch hygiene', () => {
  it('CHANGELOG 3.9.1 names onboarding lockfile, fast-uri, and Next fixture pins', () => {
    const body = changelogText();
    expect(body).toMatch(/## 3\.9\.1/);
    expect(body).toMatch(/o04|lockfile/i);
    expect(body).toMatch(/fast-uri/);
    expect(body).toMatch(/15\.5\.21|Next\.js/i);
    expect(body).toMatch(/No required config migration/i);
  });

  it('docs/releases/3.9.1.md has upgrade path and published honesty', () => {
    const body = read('docs/releases/3.9.1.md');
    expect(body).toMatch(/arkgate@3\.9\.1/);
    expect(body).toMatch(/npm install -D arkgate@3\.9\.1/);
    expect(body).toMatch(/fast-uri|15\.5\.21|lockfile/i);
    expect(body).toMatch(/No required config migration/i);
    expect(body).toMatch(/\*\*Released:\*\*/);
    expect(body).toMatch(/\*\*Status:\*\*\s*published/i);
  });

  it('CHANGELOG + release note still cover 3.9.0 Beautiful Path', () => {
    const body = changelogText();
    expect(body).toMatch(/## 3\.9\.0/);
    expect(body).toMatch(/product-voice|Beautiful Path/i);
    expect(body).toMatch(/progressive disclosure|compact router/i);
    const notes = read('docs/releases/3.9.0.md');
    expect(notes).toMatch(/arkgate@3\.9\.0/);
    expect(notes).toMatch(/\*\*Released:\*\*/);
    expect(notes).toMatch(/\*\*Status:\*\*\s*published/i);
  });

  it('product-voice has leftover-design honesty and required CI', () => {
    const body = read('docs/product-voice.md');
    expect(body).toMatch(/## Mission/);
    expect(body).toMatch(/leftover design work/);
    expect(body).toMatch(/required CI/i);
  });

  it('first-contact copy keeps the deny and names the Gateway trap', () => {
    const voice = read('docs/product-voice.md');
    expect(voice).toMatch(/## Mission/);
    expect(voice).toMatch(/Write\. Check\. Ship\./);
    expect(voice).toMatch(/experimental runtime/);
    expect(voice).toMatch(/Fowler Gateway|API Gateway/);
    const readme = read('README.md');
    const verbsAt = readme.indexOf('Write. Check. Ship.');
    const denyAt = readme.indexOf('When the agent writes a bad import');
    expect(verbsAt).toBeGreaterThan(0);
    expect(denyAt).toBeGreaterThan(verbsAt);
    expect(readme).toMatch(/Not an API Gateway/);
    expect(readme).toMatch(/just documentation/);
  });

  it('README first screen is the one-minute story; reference sits below the appendix', () => {
    const readme = read('README.md');
    const boundary = readme.indexOf('\n## Appendix\n');
    expect(boundary).toBeGreaterThan(0);
    const screen = readme.slice(0, boundary);
    const appendix = readme.slice(boundary);
    expect(screen).toMatch(/Write\. Check\. Ship\./);
    expect(screen.indexOf('When the agent writes a bad import')).toBeGreaterThan(
      screen.indexOf('Write. Check. Ship.')
    );
    expect(screen).toMatch(/\*\*Contener · Guiar · Ordenar\*\*/);
    expect(screen).toMatch(/npx arkgate@4\.9\.5 start/);
    expect(screen).toMatch(/✖ LAYER_IMPORT_VIOLATION  src\/domain\/order\.ts:1/);
    expect(screen).toMatch(/fail-open/);
    expect(screen).toMatch(/needs a refactor/);
    expect(screen).toMatch(/just documentation/);
    expect(screen).not.toMatch(/Not an API Gateway/);
    expect(screen).not.toMatch(/## Host enforcement support/);
    expect(screen).not.toMatch(/docs\/releases\/4\./);
    expect(appendix).toMatch(/Not an API Gateway\. Not a folder linter\./);
    expect(appendix).toContain('AI can build fast—and make a mess just as fast.');
    expect(appendix).toContain('That is **Contener · Guiar · Ordenar**.');
    expect(appendix).toMatch(/## Host enforcement support/);
    expect(appendix).toMatch(/\[CHANGELOG\.md\]\(CHANGELOG\.md\)/);
    expect(appendix).toMatch(/https:\/\/www\.arkgate\.online\/changelog\//);
  });

  it('current public openings use the locked deny and the same unlabeled four-paragraph story', () => {
    const deny = /When the agent writes a bad import/;
    const verbs = /Write\. Check\. Ship\./;
    const notThat = 'Not an API Gateway. Not a folder linter.';
    const forbiddenLead = /write checkpoint|write firewall|control plane|co-pilot|One architecture config\. One check\. One coach\.|the house stays up/i;
    const storyParagraphs = [
      'AI can build fast—and make a mess just as fast.',
      'Keep the product easy to understand, change, and trust.',
      'Contain what the AI may write, and in what shape. Guide you with proven patterns and one next step. Order leftover mess toward a clean tree, a little at a time.',
      'Safer changes, fewer surprises, and extra protection only when you choose it.',
    ];
    const story = storyParagraphs.join('\n\n');
    const forbiddenStoryJargon = /\blayers?\b|within-layer|\bruntime\b|in-memory|CI status|slow parameters|\bxi\b|\bvalve\b|architecture boundaries/i;
    const visibleStarScaffolding = /^#{1,6}.*(?:\bSTAR\b|situation.*task.*action.*result)|\*\*(?:Situation|Task|Action|Result):\*\*/im;
    const openings = [
      'docs/use.md',
      'docs/develop.md',
      'docs/README.md',
      'docs/enthusiast/README.md',
      'docs/agent-guide.md',
      'docs/ai-gates.md',
      'docs/package-surface.md',
    ];
    for (const rel of openings) {
      const head = read(rel).split(/\n/).slice(0, 40).join('\n');
      const verbsAt = head.search(verbs);
      const denyAt = head.search(deny);
      const notThatAt = head.indexOf(notThat);
      const storyAt = head.indexOf(story);
      expect(head, rel).toMatch(deny);
      expect(head, rel).toMatch(verbs);
      expect(notThatAt, rel).toBeGreaterThan(denyAt);
      expect(storyAt, rel).toBeGreaterThan(notThatAt);
      expect(denyAt, rel).toBeGreaterThan(verbsAt);
      expect(head.split('\n').filter((line) => storyParagraphs.includes(line)), rel).toEqual(storyParagraphs);
      expect(head, rel).not.toMatch(forbiddenLead);
      expect(head, rel).not.toMatch(visibleStarScaffolding);
    }
    expect(story).not.toMatch(forbiddenStoryJargon);
    for (const rel of openings) {
      const head = read(rel).split(/\n/).slice(0, 40).join('\n');
      expect(head, rel).toContain('That is **Contener · Guiar · Ordenar**.');
    }
    expect(read('bin/lib/product-copy.mjs')).toMatch(
      /contain the write, guide the next step, order leftover mess/
    );
    expect(read('bin/lib/doctor-human.mjs')).toMatch(/NORTH_STAR_ONE_LINE/);
    expect(read('bin/lib/first-run-help.mjs')).toMatch(/NORTH_STAR_ONE_LINE/);
    const readmeH1 = read('README.md').split(/\n/).find((line) => line.startsWith('# '));
    expect(readmeH1).toMatch(/Write\. Check\. Ship\./);
    expect(readmeH1).not.toMatch(/co-pilot/i);
    expect(read('README.md')).toMatch(/experimental runtime/);
    expect(read('README.md')).toMatch(/Optional ArkOrder/);
    expect(read('README.md')).toMatch(/arkgate\/order/);
    expect(read('README.md')).not.toMatch(/### Two planes/);
    expect(read('README.md')).toMatch(/Why required CI is the hard line/);
    expect(read('docs/product-voice.md')).toMatch(/\*\*Write\. Check\. Ship\.\*\*/);
    expect(read('docs/product-voice.md')).toMatch(/\*\*rules file\*\*/);
    expect(read('docs/product-voice.md')).toContain(story);
    expect(read('docs/product-voice.md')).toMatch(/STAR is an internal writing method only/);
    expect(JSON.parse(read('package.json')).description).toMatch(deny);
    expect(JSON.parse(read('package.json')).keywords).not.toContain('co-pilot');
    expect(JSON.parse(read('server.json')).description).toMatch(deny);
    expect(read('action.yml')).toMatch(/Fail the pull request when TypeScript import rules are broken/);
    expect(read('bin/lib/first-run-help.mjs')).toMatch(/write doesn.t land/);
    expect(read('bin/lib/ci-and-commands.mjs')).toMatch(/what's wrong and what to do first/);
    expect(read('bin/lib/ci-and-commands.mjs')).not.toMatch(/control plane/);
    const skillHead = read('templates/skills/ark-adopt.md').split(/\n/).slice(0, 8).join('\n');
    expect(skillHead).not.toMatch(forbiddenLead);
    // The arkgate-site tree is a separate checkout with its own tests: asserting its
    // content here made this suite fail or skip depending on sibling directories.
    // Site copy checks live in the site repo, not in this suite.
  });

  it('field kit exists and stays not-closed', () => {
    expect(fs.existsSync(path.join(REPO, 'docs/field/README.md'))).toBe(true);
    expect(fs.existsSync(path.join(REPO, 'docs/field/preregistration-template.md'))).toBe(true);
    expect(fs.existsSync(path.join(REPO, 'docs/field/cohort-retention-checklist.md'))).toBe(true);
    expect(fs.existsSync(path.join(REPO, 'docs/field/independent-reviewer-manifesto.md'))).toBe(true);
    const kit = read('docs/field/README.md');
    expect(kit).toMatch(/Status: not closed/i);
    expect(kit).not.toMatch(/Z09 is done|RB-11 closed/i);
  });
});

describe('CHANGELOG + release note cover 3.8.3 field journey', () => {
  it('CHANGELOG 3.8.3 names workspace install, start pin, and upgrade recovery', () => {
    const body = changelogText();
    expect(body).toMatch(/## 3\.8\.3/);
    expect(body).toMatch(/pnpm workspace|pnpm add.*-w/i);
    expect(body).toMatch(/start.*pin|pins `arkgate`/i);
    expect(body).toMatch(/\.mcp\.json/);
    expect(body).toMatch(/Nothing to apply|wouldWrite|unbound/i);
    expect(body).toMatch(/No required config migration/i);
  });

  it('docs/releases/3.8.3.md has the upgrade path and field journey', () => {
    const body = read('docs/releases/3.8.3.md');
    expect(body).toMatch(/arkgate@3\.8\.3/);
    expect(body).toMatch(/npm install -D arkgate@3\.8\.3/);
    expect(body).toMatch(/pnpm.*-w|workspace/i);
    expect(body).toMatch(/\.mcp\.json/);
    expect(body).toMatch(/No required config migration/i);
    expect(body).toMatch(/mcp-publisher validate server\.json/);
  });
});

describe('CHANGELOG + release note cover 3.8.2 field DX', () => {
  it('CHANGELOG 3.8.2 names skill stale, upgrade preview, Y06, and Codex legacy', () => {
    const body = changelogText();
    expect(body).toMatch(/## 3\.8\.2/);
    expect(body).toMatch(/content-identity|content identity/i);
    expect(body).toMatch(/wouldWrite|Nothing to apply/i);
    expect(body).toMatch(/pureLayerOptIn|pure-layer opt-in/i);
    expect(body).toMatch(/legacy prompts|Codex legacy/i);
    expect(body).toMatch(/No required config migration/i);
  });

  it('docs/releases/3.8.2.md has the upgrade path and field honesty', () => {
    const body = read('docs/releases/3.8.2.md');
    expect(body).toMatch(/arkgate@3\.8\.2/);
    expect(body).toMatch(/npm install -D arkgate@3\.8\.2/);
    expect(body).toMatch(/content identity/i);
    expect(body).toMatch(/Nothing to apply|wouldWrite/i);
    expect(body).toMatch(/Y06|pure/i);
    expect(body).toMatch(/No required config migration/i);
    expect(body).toMatch(/mcp-publisher validate server\.json/);
  });
});

describe('CHANGELOG + release note cover 3.8.1 pure-path patch', () => {
  it('CHANGELOG 3.8.1 names peerIsolation fail-closed and pure-IR fixes', () => {
    const body = changelogText();
    expect(body).toMatch(/## 3\.8\.1/);
    expect(body).toMatch(/peerIsolation fail-closed/);
    expect(body).toMatch(/type-only named bindings/);
    expect(body).toMatch(/Relative `require` edges/);
    expect(body).toMatch(/Plan-B god-module pilot/);
    expect(body).toMatch(/No required config migration/i);
  });

  it('docs/releases/3.8.1.md has the upgrade path and safety honesty', () => {
    const body = read('docs/releases/3.8.1.md');
    expect(body).toMatch(/arkgate@3\.8\.1/);
    expect(body).toMatch(/npm install -D arkgate@3\.8\.1/);
    expect(body).toMatch(/peerIsolation/);
    expect(body).toMatch(/fail-closed/i);
    expect(body).toMatch(/No required config migration/i);
    expect(body).toMatch(/Z09/);
    expect(body).toMatch(/mcp-publisher validate server\.json/);
  });
});

describe('CHANGELOG + release note cover 3.6.1 Codex project MCP fix', () => {
  it('CHANGELOG 3.6.1 names project scope, doctor honesty, and the home fallback', () => {
    const body = changelogText();
    expect(body).toMatch(/## 3\.6\.1/);
    expect(body).toMatch(/\.codex\/config\.toml/);
    expect(body).toMatch(/codex-home-multi-project/);
    expect(body).toMatch(/\.claude\/worktrees/);
    expect(body).toMatch(/--codex-home/);
    expect(body).toMatch(/No gate weaken/i);
  });

  it('docs/releases/3.6.1.md has the upgrade and compatibility path', () => {
    const body = read('docs/releases/3.6.1.md');
    expect(body).toMatch(/arkgate@3\.6\.1/);
    expect(body).toMatch(/npm install -D arkgate@3\.6\.1/);
    expect(body).toMatch(/\.codex\/config\.toml/);
    expect(body).toMatch(/"--root", "\."/);
    expect(body).toMatch(/--codex-home/);
    expect(body).toMatch(/unchanged/i);
  });
});

describe('CHANGELOG + release note cover 3.6.0 reshape co-pilot (Phase X close)', () => {
  it('CHANGELOG 3.6.0 section names the X04–X07 surfaces and stays advisory', () => {
    const body = changelogText();
    expect(body).toMatch(/## 3\.6\.0/);
    expect(body).toMatch(/physicalCohesion/);
    expect(body).toMatch(/reshapePilot/);
    expect(body).toMatch(/notAScore/);
    expect(body).toMatch(/Stale acknowledgments \(X05\)/);
    expect(body).toMatch(/Mid-name families \(X06\)/);
    expect(body).toMatch(/evidence overflow \(X07\)/i);
    expect(body).toMatch(/never applied|no apply path/i);
    expect(body).toMatch(/never a codemod/i);
    expect(body).toMatch(/ADR 0010/);
  });

  it('docs/releases/3.6.0.md has upgrade path and advisory honesty', () => {
    const body = read('docs/releases/3.6.0.md');
    expect(body).toMatch(/arkgate@3\.6\.0/);
    expect(body).toMatch(/npm install -D arkgate@3\.6\.0/);
    expect(body).toMatch(/physicalCohesion/);
    expect(body).toMatch(/fixedByConvention/);
    expect(body).toMatch(/proposed, never applied/i);
    expect(body).toMatch(/merge cards?/i);
    expect(body).toMatch(/ackLifecycle\.stale|staleCount/);
    expect(body).toMatch(/additive and advisory/i);
    expect(body).toMatch(/MCP registration is advisory/i);
    expect(body).not.toMatch(/weakens the gate|gate was weakened/i);
  });
});

describe('CHANGELOG + release note cover 3.5.0 field feedback (Phase X)', () => {
  it('CHANGELOG 3.5.0 section names the X01–X03 surfaces and stays advisory', () => {
    const body = changelogText();
    expect(body).toMatch(/## 3\.5\.0/);
    expect(body).toMatch(/Report parity \(X01\)/);
    expect(body).toMatch(/data-advisory/);
    expect(body).toMatch(/Acknowledgment lifecycle \(X02\)/);
    expect(body).toMatch(/reviewBy/);
    expect(body).toMatch(/ackLifecycle/);
    expect(body).toMatch(/Lateral-adapter smell \(X03\)/);
    expect(body).toMatch(/own family/i);
    expect(body).toMatch(/advisory/i);
  });

  it('docs/releases/3.5.0.md has upgrade path and advisory honesty', () => {
    const body = read('docs/releases/3.5.0.md');
    expect(body).toMatch(/arkgate@3\.5\.0/);
    expect(body).toMatch(/npm install -D arkgate@3\.5\.0/);
    expect(body).toMatch(/reviewBy/);
    expect(body).toMatch(/ack expired/);
    expect(body).toMatch(/data-advisory/);
    expect(body).toMatch(/PaymentsAdapters -> PaymentsInfra/);
    expect(body).toMatch(/additive and advisory/i);
    expect(body).toMatch(/MCP registration is advisory/i);
    expect(body).not.toMatch(/weakens the gate|gate was weakened/i);
  });
});

describe('CHANGELOG + release note cover 3.4.0 understandable execution slice 2', () => {
  it('CHANGELOG 3.4.0 section names the U04-U06 surfaces and stays opt-in', () => {
    const body = changelogText();
    expect(body).toMatch(/## 3\.4\.0/);
    expect(body).toMatch(/Capability walls \(U04\)/);
    expect(body).toMatch(/pure: true/);
    expect(body).toMatch(/CAPABILITY_VIOLATION/);
    expect(body).toMatch(/coverage\s+atoms|Coverage-atom/i);
    expect(body).toMatch(/Ambient-state sensor \(U05/);
    expect(body).toMatch(/bench:hook-path/);
    expect(body).toMatch(/never mechanical-safe/i);
    expect(body).toMatch(/opt-in/i);
  });

  it('docs/releases/3.4.0.md has upgrade path and opt-in honesty', () => {
    const body = read('docs/releases/3.4.0.md');
    expect(body).toMatch(/arkgate@3\.4\.0/);
    expect(body).toMatch(/npm install -D arkgate@3\.4\.0/);
    expect(body).toMatch(/pure.*true|"pure": true/);
    expect(body).toMatch(/never rewrites\s+code silently|never auto-patched/i);
    expect(body).toMatch(/no strict mode/i);
    expect(body).toMatch(/MCP registration is advisory/i);
    expect(body).not.toMatch(/weakens the gate|gate was weakened/i);
  });
});

describe('CHANGELOG + release note cover 3.3.0 understandable execution slice 1', () => {
  it('CHANGELOG 3.3.0 section names the U01-U03 surfaces and stays evidence-only', () => {
    const body = changelogText();
    expect(body).toMatch(/## 3\.3\.0/);
    expect(body).toMatch(/ADR 0009/);
    expect(body).toMatch(/collectCapabilityUses/);
    expect(body).toMatch(/capabilityUses/);
    expect(body).toMatch(/evidence-only/i);
    expect(body).toMatch(/zero design smells/i);
  });

  it('docs/releases/3.3.0.md has upgrade path and evidence-only honesty', () => {
    const body = read('docs/releases/3.3.0.md');
    expect(body).toMatch(/arkgate@3\.3\.0/);
    expect(body).toMatch(/npm install -D arkgate@3\.3\.0/);
    expect(body).toMatch(/evidence-only/i);
    expect(body).toMatch(/transitive inference never/i);
    expect(body).toMatch(/MCP registration is advisory/i);
    expect(body).not.toMatch(/weakens the gate|gate was weakened/i);
  });
});

describe('CHANGELOG + release note cover 3.2.0 contract health', () => {
  it('CHANGELOG 3.2.0 section names the W01–W03 surfaces and stays advisory', () => {
    const body = changelogText();
    expect(body).toMatch(/## 3\.2\.0/);
    expect(body).toMatch(/contract smells/i);
    expect(body).toMatch(/contractHealth/);
    expect(body).toMatch(/contract-smell-acks\.json/);
    expect(body).toMatch(/governance weight/i);
    expect(body).toMatch(/notAScore/);
    expect(body).toMatch(/deliberate trade-off, not a gap/i);
    expect(body).toMatch(/advisory only/i);
  });

  it('docs/releases/3.2.0.md has upgrade path and advisory honesty', () => {
    const body = read('docs/releases/3.2.0.md');
    expect(body).toMatch(/arkgate@3\.2\.0/);
    expect(body).toMatch(/npm install -D arkgate@3\.2\.0/);
    expect(body).toMatch(/contractHealth/);
    expect(body).toMatch(/governanceWeight/);
    expect(body).toMatch(/notAScore/);
    expect(body).toMatch(/advisory only/i);
    expect(body).toMatch(/MCP registration is advisory/i);
    expect(body).not.toMatch(/weakens the gate|gate was weakened/i);
  });
});

describe('CHANGELOG + release note cover 3.1.0 change integrity', () => {
  it('CHANGELOG 3.1.0 section names the T01–T05 surfaces', () => {
    const body = changelogText();
    expect(body).toMatch(/## 3\.1\.0/);
    expect(body).toMatch(/policy-transition guard/i);
    expect(body).toMatch(/atomic change preflight/i);
    expect(body).toMatch(/architecture change map/i);
    expect(body).toMatch(/structural convergence/i);
    expect(body).toMatch(/context-independent enforcement/i);
  });

  it('docs/releases/3.1.0.md has upgrade path and enforcement honesty', () => {
    const body = read('docs/releases/3.1.0.md');
    expect(body).toMatch(/arkgate@3\.1\.0/);
    expect(body).toMatch(/npm install -D arkgate@3\.1\.0/);
    expect(body).toMatch(/ark_prepare_change/);
    expect(body).toMatch(/MCP registration is advisory/i);
    expect(body).toMatch(/behavioral completion|behavior are complete/i);
    expect(body).not.toMatch(/weakens the gate|gate was weakened/i);
  });
});

describe('CHANGELOG + release note cover 3.0.5 Codex honesty', () => {
  it('CHANGELOG 3.0.5 section names Codex skill catalog fixes', () => {
    const body = changelogText();
    expect(body).toMatch(/## 3\.0\.5/);
    expect(body).toMatch(/\.agents\/skills|SKILL\.md/i);
    expect(body).toMatch(/legacy-prompts|legacy prompts/i);
    expect(body).toMatch(/fail-closed|strict-merge/i);
    expect(body).toMatch(/write-path honesty|advisory/i);
  });

  it('docs/releases/3.0.5.md has upgrade path and honesty', () => {
    const body = read('docs/releases/3.0.5.md');
    expect(body).toMatch(/arkgate@3\.0\.5/);
    expect(body).toMatch(/npm install -D arkgate@3\.0\.5/);
    expect(body).toMatch(/\.agents\/skills|codex-home/i);
    expect(body).not.toMatch(/weakens the gate|gate was weakened/i);
  });
});

describe('CHANGELOG + release note cover 3.0.4 report honesty (historical)', () => {
  it('CHANGELOG 3.0.4 section names report fixes and design strip', () => {
    const body = changelogText();
    expect(body).toMatch(/## 3\.0\.4/);
    expect(body).toMatch(/false ADAPT|coreOptionalWithFiles|CORE_LAYER_NAMES/i);
    expect(body).toMatch(/write-path-none/i);
    expect(body).toMatch(/design-depth strip|design-weak/i);
    expect(body).toMatch(/metric hints|KPI/i);
  });

  it('docs/releases/3.0.4.md has upgrade path and honesty', () => {
    const body = read('docs/releases/3.0.4.md');
    expect(body).toMatch(/arkgate@3\.0\.4/);
    expect(body).toMatch(/npm install -D arkgate@3\.0\.4/);
    expect(body).toMatch(/design-weak|design-depth/i);
    expect(body).toMatch(/write-path|CORE_LAYER|false ADAPT/i);
    expect(body).not.toMatch(/weakens the gate|gate was weakened/i);
  });
});

describe('historical Q06 CHANGELOG + release note cover Q01–Q05', () => {
  it('CHANGELOG 3.0.3 section names Phase Q surfaces', () => {
    const body = changelogText();
    expect(body).toMatch(/## 3\.0\.3/);
    expect(body).toMatch(/Post-green path \(Q01\)/i);
    expect(body).toMatch(/Smell outcomes \(Q02\)/i);
    expect(body).toMatch(/Golden pattern \(Q03\)/i);
    expect(body).toMatch(/Pilot loop \(Q04\)/i);
    expect(body).toMatch(/AI-velocity eval \(Q05\)/i);
    expect(body).toMatch(/never clears design-weak|neverMechanicalSafe|never mechanical-safe/i);
  });

  it('docs/releases/3.0.3.md has upgrade path and honesty', () => {
    const body = read('docs/releases/3.0.3.md');
    expect(body).toMatch(/arkgate@3\.0\.3/);
    expect(body).toMatch(/npm install -D arkgate@3\.0\.3/);
    expect(body).toMatch(/postGreenPath|clarify-for-ai/);
    expect(body).toMatch(/golden-pattern\.json|goldenPattern/);
    expect(body).toMatch(/pilotLoop/);
    expect(body).toMatch(/eval:ai-velocity/);
    expect(body).toMatch(/never clears design-weak|does \*\*not\*\* ENFORCE|neverMechanicalSafe/i);
    expect(body).not.toMatch(/golden clears design-weak|weakens the gate/i);
  });
});

describe('package-surface + agent-guide parity (post-green / golden / pilot)', () => {
  it('package-surface documents additive doctor/plan consumer fields', () => {
    const body = read('docs/package-surface.md');
    expect(body).toMatch(/postGreenPath|Post-green Shape door|clarify-for-ai/);
    expect(body).toMatch(/plain-language \*\*`outcome`\*\*|outcome/);
    expect(body).toMatch(/Golden pattern|goldenPattern/);
    expect(body).toMatch(/Pilot loop|pilotLoop/);
    expect(body).toMatch(/AI-velocity eval|eval:ai-velocity/);
    expect(body).toMatch(/improvementCompass|Improvement compass/);
  });

  it('agent-guide documents the same consumer path', () => {
    const body = read('docs/agent-guide.md');
    expect(body).toMatch(/postGreenPath|clarify-for-ai|Post-green/);
    expect(body).toMatch(/outcome/);
    expect(body).toMatch(/Golden pattern|golden-pattern\.json|goldenPattern/);
    expect(body).toMatch(/pilotLoop|Pilot loop/);
    expect(body).toMatch(/eval:ai-velocity|AI-velocity/);
  });
});
