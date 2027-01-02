import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

function read(path: string): string {
  return fs.readFileSync(path, 'utf8');
}

describe('confidence gate wiring', () => {
  it('defines one executable coverage + mutation command', () => {
    const pkg = JSON.parse(read('package.json')) as {
      scripts: Record<string, string>;
    };

    expect(pkg.scripts['test:coverage']).toBe(
      'npm run build && vitest run --coverage --coverage.reporter=text-summary --coverage.reporter=json-summary'
    );
    expect(pkg.scripts['test:mutation']).toBe(
      'npm run build && stryker run && npm run check:mutation-groups'
    );
    expect(pkg.scripts['check:mutation-groups']).toBe('node scripts/check-mutation-groups.mjs');
    expect(pkg.scripts['test:confidence']).toBe(
      'npm run test:coverage && npm run test:mutation'
    );
  });

  it('keeps Stryker from copyfile-ing directory skill symlinks', () => {
    const stryker = read('stryker.config.mjs');
    expect(stryker).toContain("'.agents/skills'");
    expect(stryker).toContain("'.claude/skills'");
    expect(stryker).toContain("'.grok/skills'");
  });

  it('keeps mutation group line ranges on the named fail-closed functions', () => {
    const contract = JSON.parse(read('eval/mutation/critical-groups.v1.json')) as {
      groups: Array<{
        id: string;
        targets: Array<{ file: string; startLine: number; endLine: number }>;
      }>;
    };
    const slice = (file: string, startLine: number, endLine: number) =>
      read(file).split('\n').slice(startLine - 1, endLine).join('\n');
    const group = (id: string) => {
      const found = contract.groups.find((entry) => entry.id === id);
      expect(found, id).toBeTruthy();
      return found!.targets[0];
    };

    const peer = group('peer-isolation-fail-closed');
    expect(peer.file).toBe('src/domain/layerMatch.ts');
    const peerSlice = slice(peer.file, peer.startLine, peer.endLine);
    expect(peerSlice).toContain('export function peerIsolationDecision');
    expect(peerSlice).toContain("reason: 'unclassifiable-path'");
    expect(peerSlice).toContain("reason: 'cross-slice'");

    const ack = group('policy-delta-ack-match');
    expect(ack.file).toBe('src/domain/policyDelta.ts');
    const ackSlice = slice(ack.file, ack.startLine, ack.endLine);
    expect(ackSlice).toContain('export function policyDeltaAcknowledgementMatches');
    expect(ackSlice).toContain('acknowledgement.schemaVersion !== POLICY_DELTA_SCHEMA_VERSION');
    expect(ackSlice).toContain('acknowledgement.reason.trim().length === 0');
    expect(ackSlice).toContain('actualIds.every((id, index) => id === expectedIds[index])');
    expect(ackSlice).not.toContain('compareArkRules');
    expect(ackSlice).not.toContain('compareArkRun');
    expect(ackSlice).not.toContain('compareArkOrder');

    const facts = group('resolved-candidate-facts');
    expect(facts.file).toBe('bin/lib/resolved-candidate-facts.mjs');
    const factsSlice = slice(facts.file, facts.startLine, facts.endLine);
    expect(factsSlice).toContain('const canonicalRoot = fs.realpathSync(root)');
    expect(factsSlice).toContain("resolution: 'unresolved'");
    expect(factsSlice).not.toContain('if (!ts?.readConfigFile');

    const promote = group('invariant-promote-honesty');
    expect(promote.file).toBe('src/domain/invariantCoverage.ts');
    const promoteSlice = slice(promote.file, promote.startLine, promote.endLine);
    expect(promoteSlice).toContain('export function canPromoteInvariant');
    expect(promoteSlice).toContain('coverageRootsDeclared === false');

    const stryker = read('stryker.config.mjs');
    expect(stryker).toContain(`${ack.file}:${ack.startLine}-${ack.endLine}`);
    expect(stryker).toContain(`${facts.file}:${facts.startLine}-${facts.endLine}`);
    expect(stryker).toContain(`${promote.file}:${promote.startLine}-${promote.endLine}`);

    const messageHonesty = contract.groups.find(
      (entry) => entry.id === 'invariant-coverage-message-honesty'
    );
    expect(messageHonesty, 'invariant-coverage-message-honesty').toBeTruthy();
    const messageBlob = messageHonesty!.targets
      .map((target) => slice(target.file, target.startLine, target.endLine))
      .join('\n');
    expect(messageBlob).toContain('function formatCoverageDiscards');
    expect(messageBlob).toContain("if (!stats) return ''");
    expect(messageBlob).toContain('naming no catalogued invariant');
    expect(messageBlob).toContain('symlinked outside the project root');
    expect(messageBlob).toContain('const budgetDetail = stats');
    expect(messageBlob).toContain('coverage.maxFiles');
    expect(messageBlob).toContain("typeof stats.filesRead === 'number'");
    expect(messageBlob).not.toContain('function symbolPresent');
    expect(messageBlob).not.toContain('filesRead?: number');
    for (const target of messageHonesty!.targets) {
      expect(stryker).toContain(`${target.file}:${target.startLine}-${target.endLine}`);
    }

    const baselines = group('baselines');
    expect(baselines.file).toBe('src/domain/baselineKey.ts');
    const baselinesSlice = slice(baselines.file, baselines.startLine, baselines.endLine);
    expect(baselinesSlice).toContain('export function structureFreezeTarget');
    expect(baselinesSlice).toContain('export function isFreezableBaselineViolation');
    expect(baselinesSlice).toContain('export function baselineKey');
    expect(baselinesSlice).toContain('export function baselineOccurrenceKeys');
    expect(stryker).toContain(`${baselines.file}:${baselines.startLine}-${baselines.endLine}`);

    const empty = group('empty-analysis-refusal');
    expect(empty.file).toBe('bin/lib/analysis-completeness.mjs');
    const emptySlice = slice(empty.file, empty.startLine, empty.endLine);
    expect(emptySlice).toContain('export function emptyAnalysisRefusal');
    expect(emptySlice).toContain('if (ungoverned === 0 && !movedRoot) return null');
    expect(emptySlice).toContain('included > 0 && classified === 0');
    expect(stryker).toContain(`${empty.file}:${empty.startLine}-${empty.endLine}`);

    const loading = contract.groups.find((entry) => entry.id === 'config-loading');
    expect(loading, 'config-loading').toBeTruthy();
    const loadingBlob = loading!.targets
      .map((target) => slice(target.file, target.startLine, target.endLine))
      .join('\n');
    expect(loadingBlob).toContain("input.schemaVersion === undefined");
    expect(loadingBlob).toContain('? \'unversioned\'');
    expect(loadingBlob).toContain('defaultedConfig(working)');
    expect(loadingBlob).toContain('validateLayerOwners(candidate, issues)');
    expect(loadingBlob).toContain('JSON.parse(json)');
    expect(loadingBlob).not.toContain('function validateLayerOwners');
    expect(loadingBlob).not.toContain('Rewrite schemaVersion through');
    for (const target of loading!.targets) {
      expect(stryker).toContain(`${target.file}:${target.startLine}-${target.endLine}`);
    }
  });

  it('rejects NoCoverage even when every critical group remains above threshold', () => {
    const contract = JSON.parse(read('eval/mutation/critical-groups.v1.json')) as {
      groups: Array<{
        targets: Array<{ file: string; startLine: number }>;
      }>;
    };
    const files: Record<string, { mutants: Array<object> }> = {};
    for (const group of contract.groups) {
      for (const target of group.targets) {
        const entry = files[target.file] ??= { mutants: [] };
        entry.mutants.push({
          status: 'Killed',
          location: { start: { line: target.startLine } },
        });
      }
    }
    const target = contract.groups[0].targets[0];
    const targetMutants = files[target.file].mutants;
    for (let index = 0; index < 9; index += 1) {
      targetMutants.push({
        status: 'Killed',
        location: { start: { line: target.startLine } },
      });
    }
    targetMutants.push({
      status: 'NoCoverage',
      location: { start: { line: target.startLine } },
    });

    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-mutation-groups-'));
    const report = path.join(directory, 'mutation.json');
    try {
      fs.writeFileSync(report, JSON.stringify({ files }));
      const result = spawnSync(process.execPath, ['scripts/check-mutation-groups.mjs', report], {
        encoding: 'utf8',
      });
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('NoCoverage=1');
      expect(result.stderr).toContain('with zero NoCoverage mutants');
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('uses the same confidence gate on full-matrix CI and before every npm publish path', () => {
    const ci = read('.github/workflows/ci.yml');
    const releaseScript = read('scripts/release-npm.mjs');
    const publishWorkflow = read('.github/workflows/publish-npm.yml');

    // Sharded suite: every shard gates the required "build" job. On the full
    // matrix the shards emit blobs with coverage, and one merge job enforces the
    // floors. There is no second full suite. Mutation stays on the release path.
    expect(ci).toContain('--shard=${{ matrix.shard }}/8');
    expect(ci).toContain('--reporter=blob');
    expect(ci).toContain('--coverage');
    // The blob reporter writes here; upload, download and merge must name the same directory.
    expect(ci.match(/path: \.vitest\/blob$/gm)).toHaveLength(2);
    expect(ci).toContain('--mergeReports .vitest/blob');
    expect(ci).not.toContain('run: npm run test:coverage');
    expect(ci).toContain('needs: [ci-profile, test-suite]');
    expect(ci).toContain("needs.test-suite.result != 'success'");
    expect(ci).toContain("if: needs.ci-profile.outputs.full_matrix == 'true'");

    const localConfidence = releaseScript.indexOf("run('npm', ['run', 'test:confidence']");
    const localPublish = releaseScript.indexOf('publishPackage({ label:');
    expect(localConfidence).toBeGreaterThanOrEqual(0);
    expect(localPublish).toBeGreaterThan(localConfidence);

    expect(publishWorkflow).toContain('npm run release:npm');
    expect(publishWorkflow).not.toMatch(/npm publish --access public --provenance/);
  });

  it('law-only PRs run a contract session with a committed hash-bound ack', () => {
    const ci = read('.github/workflows/ci.yml');
    expect(ci).toContain('needs.ci-profile.outputs.law_only');
    expect(ci).toContain('docs/adr/policy-ack.json');
    expect(ci).toContain('--contract-session');
    expect(ci).toContain('--policy-ack');
  });

  it('packed matrix gates fail closed unless run_packed is explicit false', () => {
    const ci = read('.github/workflows/ci.yml');
    const action = read('.github/actions/require-scheduled/action.yml');
    // One shared action owns the fail-closed logic; every packed matrix gate uses it.
    expect(action).toContain('SCHEDULED" = "false"');
    expect(action).toContain('missing/invalid schedule flag');
    expect(action).toContain('ci-profile did not succeed');
    const gates = (ci.match(/uses: \.\/\.github\/actions\/require-scheduled/g) ?? []).length;
    expect(gates).toBeGreaterThanOrEqual(4);
  });

  it('every docs_only skip gate also requires hygiene skip (paired light tiers)', () => {
    const ci = read('.github/workflows/ci.yml');
    // Job/step if: conditions that skip on docs_only must also skip on hygiene so
    // lockfile / supply-chain PRs do not re-fire heavy matrices.
    const docsOnlySkipRe =
      /if:\s*needs\.ci-profile\.outputs\.docs_only\s*!=\s*'true'/g;
    const matches = [...ci.matchAll(docsOnlySkipRe)];
    expect(matches.length).toBeGreaterThanOrEqual(5);

    for (const match of matches) {
      const lineStart = ci.lastIndexOf('\n', match.index ?? 0) + 1;
      const lineEnd = ci.indexOf('\n', match.index ?? 0);
      const line = ci.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
      expect(
        line,
        `docs_only skip must also gate hygiene on same if: line:\n${line}`
      ).toMatch(/needs\.ci-profile\.outputs\.hygiene\s*!=\s*'true'/);
    }

    // Hygiene is a first-class profile output and appears in skip messaging.
    expect(ci).toMatch(/^\s+hygiene:\s*\$\{\{\s*steps\.decide\.outputs\.hygiene\s*\}\}/m);
    expect(ci).toContain('docs_only or hygiene');
  });

  it('can resume checksum and release assets after npm already published the tag', () => {
    const workflow = read('.github/workflows/publish-npm.yml');
    expect(workflow).toContain('id: npm-state');
    expect(workflow).toContain('published_git_head="$(npm view "$package@$version" gitHead');
    expect(workflow).toContain('tag_commit="$(git rev-list -n 1 "$RELEASE_TAG")"');
    expect(workflow).toContain("steps.npm-state.outputs.published != 'true'");

    const checksum = workflow.indexOf('- name: Upload npm tarball checksum');
    const assets = workflow.indexOf('- name: Attach release artifacts');
    expect(checksum).toBeGreaterThan(workflow.indexOf('- name: Publish to npm'));
    expect(assets).toBeGreaterThan(checksum);
    expect(workflow.slice(checksum, assets)).not.toContain('npm-state.outputs.published');
    expect(workflow.slice(assets)).not.toContain('npm-state.outputs.published');
  });
});
