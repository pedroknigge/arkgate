import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';

import {
  analyzeDesignFindings,
  createDesignDeltaCheck,
  designDeltaDoctorLines,
  evaluateGitDesignDelta,
  evaluateWriteDesignDelta,
  formatDesignDeltaBlock,
  gitBlobs,
} from '../../../bin/lib/design-delta.mjs';
import { writeSemanticGateArtifacts } from '../../helpers/semanticGateArtifacts';

const ARK_CHECK = path.resolve('bin/ark-check.mjs');

function fixtureEnv(): NodeJS.ProcessEnv {
  return { ...process.env, ARK_POLICY_BASE_REF: '', GITHUB_BASE_REF: '' };
}

const config = {
  schemaVersion: '1.0',
  include: ['apps', 'packages'],
  layers: [
    { name: 'DomainModel', patterns: ['packages/shared/src/rules/**'] },
    { name: 'PresentationAdapters', patterns: ['apps/web/src/product/**'] },
  ],
  rules: [
    { from: 'DomainModel', to: 'PresentationAdapters', allowed: false },
  ],
};

function write(root: string, relativePath: string, content: string) {
  const absolutePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, content);
}

function git(root: string, args: string[]) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  expect(result.status, result.stderr || result.stdout).toBe(0);
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-z10-design-delta-'));
  write(root, 'package.json', '{"name":"propia-shaped-fixture","private":true}\n');
  write(root, 'ark.config.json', `${JSON.stringify(config, null, 2)}\n`);
  writeSemanticGateArtifacts(root);
  write(
    root,
    'apps/web/src/product/legacy-policy.ts',
    'export function canDeleteListing(listing: { ownerId: string }, userId: string) {\n' +
      '  return listing.ownerId === userId;\n' +
      '}\n'
  );
  write(root, 'apps/web/src/product/page.tsx', 'export const Page = () => <main>Listings</main>;\n');
  write(root, 'packages/shared/src/rules/listing.ts', 'export const listingKind = "listing";\n');
  // Keep the missing-base test deterministic across machines whose Git default
  // branch is `main` (team-base discovery intentionally probes that name).
  git(root, ['init', '-q', '--initial-branch=fixture']);
  git(root, ['config', 'user.email', 'arkgate@example.invalid']);
  git(root, ['config', 'user.name', 'ArkGate Test']);
  git(root, ['add', '.']);
  git(root, ['commit', '-qm', 'base']);
  return root;
}

function doctor(root: string, baseRef = 'HEAD') {
  const result = spawnSync(
    process.execPath,
    [
      ARK_CHECK,
      '--root', root,
      '--config', 'ark.config.json',
      '--doctor',
      '--fail-on-new-smells',
      '--base-ref', baseRef,
      '--json',
      '--no-cache',
    ],
    { cwd: root, encoding: 'utf8', env: fixtureEnv() }
  );
  return { result, json: JSON.parse(result.stdout) };
}

function strictMerge(
  root: string,
  extraArgs: string[] = [],
  env: NodeJS.ProcessEnv = fixtureEnv()
) {
  const result = spawnSync(
    process.execPath,
    [
      ARK_CHECK,
      '--root', root,
      '--config', 'ark.config.json',
      '--strict-merge',
      '--json',
      '--no-cache',
      ...extraArgs,
    ],
    { cwd: root, encoding: 'utf8', env }
  );
  return { result, json: JSON.parse(result.stdout) };
}

const PROPIA_NEW_FILE =
  'export function canManageListing(\n' +
  '  listing: { ownerId: string },\n' +
  '  actor: { id: string; role: string },\n' +
  ') {\n' +
  '  return listing.ownerId === actor.id || actor.role === "admin";\n' +
  '}\n' +
  'export const calculateListingFee = (price: number) => price * 0.03;\n' +
  'export const listingPolicy = (role: string) => role === "admin";\n';

describe('Z10 base-relative design delta', () => {
  it('recognizes semantic function-expression and method rules while excluding UI effects', () => {
    const findings = analyzeDesignFindings({
      root: process.cwd(),
      config,
      ts,
      records: [
        {
          path: 'apps/web/src/product/rules.tsx',
          content:
            'export const canArchive = function (roles: string[]) {\n' +
            '  return roles.includes("admin");\n' +
            '};\n' +
            'export const listingPolicy = {\n' +
            '  canPublish(grants: Set<string>) { return grants.has("publish"); },\n' +
            '};\n' +
            'export const computeTotal = (price: number, fee: number) => price + fee;\n' +
            'export const canOpenDialog = (allowed: boolean) => allowed === true;\n' +
            'export const canRenderCard = (allowed: boolean) => {\n' +
            '  show();\n' +
            '  return allowed === true;\n' +
            '};\n' +
            'export const canReturnMarkup = () => <main />;\n',
        },
      ],
    });

    expect(findings.map((finding) => finding.evidence.symbol)).toEqual([
      'canArchive',
      'canPublish',
      'computeTotal',
    ]);
    expect(findings).toEqual(expect.arrayContaining([
      expect.objectContaining({
        evidence: expect.objectContaining({
          kind: 'authorization-policy-rule',
          detail: expect.stringContaining('predicates:1'),
        }),
      }),
      expect.objectContaining({
        evidence: expect.objectContaining({ kind: 'calculation-rule' }),
      }),
    ]));
  });

  it('keeps formatting, doctor, and edge composition honest for every verdict', () => {
    expect(() => analyzeDesignFindings({
      root: process.cwd(),
      config,
      records: [],
      ts: undefined,
    })).toThrow('TypeScript parser is required');

    expect(formatDesignDeltaBlock({ complete: false, error: '' } as any)).toBe(
      'Design delta unavailable: unknown error'
    );
    expect(formatDesignDeltaBlock({ complete: true, valid: true, touchedPaths: ['page.tsx'] } as any)).toBe(
      'Design delta passed: 0 new/worsened supported smells across 1 touched path(s).'
    );

    const blocked = {
      complete: true,
      valid: false,
      changes: Array.from({ length: 6 }, (_, index) => ({
        smellId: 'domain-logic-in-ui',
        classification: 'new',
        repairHint: `move rule ${index}`,
        evidence: { path: `page-${index}.tsx` },
      })),
    } as any;
    expect(formatDesignDeltaBlock(blocked)).toContain('page-0.tsx:1  (new)');
    expect(designDeltaDoctorLines(undefined)).toEqual([]);
    expect(designDeltaDoctorLines({ complete: false } as any)).toEqual([
      { level: 'bad', text: 'Unavailable — base/candidate evidence incomplete' },
    ]);
    expect(designDeltaDoctorLines({ complete: true, valid: true, touchedPaths: [] } as any)).toEqual([
      { level: 'ok', text: '0 new/worsened supported smells across 0 touched path(s)' },
    ]);
    expect(designDeltaDoctorLines(blocked)).toHaveLength(11);

    const disabled = createDesignDeltaCheck({ enabled: false } as any);
    expect(disabled.result).toBeNull();
    expect(disabled.combineEdges({
      activeViolationCount: 0,
      strictConfig: false,
      strictWarningCount: 1,
      policyValid: true,
    })).toEqual({ edgeValid: true, observedOk: true });
    expect(disabled.combineEdges({
      activeViolationCount: 0,
      strictConfig: true,
      strictWarningCount: 1,
      policyValid: true,
    })).toEqual({ edgeValid: false, observedOk: false });
    expect(disabled.exitCode(7)).toBe(7);
    expect(disabled.failureText()).toBeNull();

    const unavailable = createDesignDeltaCheck({
      enabled: true,
      root: process.cwd(),
      config,
      ts,
    } as any);
    expect(unavailable.exitCode(1)).toBe(2);
    expect(unavailable.failureText()).toContain('--base-ref');

    const skipped = createDesignDeltaCheck({
      enabled: true,
      createdPathsOnly: true,
      missingBase: 'skip',
      root: process.cwd(),
      config,
      ts,
    } as any);
    expect(skipped.result).toBeNull();
    expect(skipped.exitCode(7)).toBe(7);
    expect(skipped.failureText()).toBeNull();
  });

  it('blocks a new Propia-shaped authorization helper while retaining stable identity evidence', () => {
    const root = fixture();
    write(root, 'apps/web/src/product/listing-permissions.ts', PROPIA_NEW_FILE);

    const { result, json } = doctor(root);
    expect(result.status, result.stderr || result.stdout).toBe(1);
    expect(json.ok).toBe(false);
    expect(json.doctor.designDelta).toMatchObject({
      schemaVersion: '1.0',
      mode: 'git-base',
      complete: true,
      valid: false,
      enforcementScope: 'touched-new-or-worsened',
      supportedSmellIds: ['domain-logic-in-ui'],
    });
    expect(json.doctor.designDelta.changes).toHaveLength(3);
    expect(json.doctor.designDelta.changes.map((change: any) => change.evidence.symbol).sort()).toEqual([
      'calculateListingFee',
      'canManageListing',
      'listingPolicy',
    ]);
    for (const change of json.doctor.designDelta.changes) {
      expect(change).toEqual(expect.objectContaining({
        smellId: 'domain-logic-in-ui',
        classification: 'new',
        fingerprint: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
        evidence: expect.objectContaining({ path: 'apps/web/src/product/listing-permissions.ts' }),
      }));
    }
  });

  it('keeps pre-existing residual and an unrelated or presentation-only change green', () => {
    const root = fixture();
    write(root, 'apps/web/src/product/page.tsx', 'export const Page = () => <main>Homes</main>;\n');
    write(
      root,
      'apps/web/src/product/navigation.ts',
      'export const canNavigateRoute = (route: { label: string }, current: { label: string }) =>\n' +
        '  route.label === current.label;\n' +
        'export const calculateLabelWidth = (label: string) => label.length * 8;\n' +
        'export const shouldShowMenu = (expanded: boolean) => expanded === true;\n'
    );

    const { result, json } = doctor(root);
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(json.doctor.designDelta).toMatchObject({
      complete: true,
      valid: true,
      baseFindingCount: 1,
      candidateFindingCount: 1,
      historicalResidualCount: 1,
      changes: [],
    });
  });

  it('classifies a stronger rule in the same helper as worsened', () => {
    const root = fixture();
    write(
      root,
      'apps/web/src/product/legacy-policy.ts',
      'export function canDeleteListing(\n' +
        '  listing: { ownerId: string },\n' +
        '  actor: { id: string; role: string },\n' +
        ') {\n' +
        '  return listing.ownerId === actor.id || actor.role === "admin";\n' +
        '}\n'
    );

    const delta = evaluateGitDesignDelta({
      root,
      config,
      configPath: 'ark.config.json',
      baseRef: 'HEAD',
      ts,
    });
    expect(delta.valid).toBe(false);
    expect(delta.changes).toEqual([
      expect.objectContaining({
        classification: 'worsened',
        baseMagnitude: 1,
        candidateMagnitude: 3,
        evidence: expect.objectContaining({ symbol: 'canDeleteListing' }),
      }),
    ]);
  });

  it('does not turn a path-only move of historical residual into new debt', () => {
    const root = fixture();
    fs.renameSync(
      path.join(root, 'apps/web/src/product/legacy-policy.ts'),
      path.join(root, 'apps/web/src/product/legacy-permissions.ts')
    );
    const delta = evaluateGitDesignDelta({
      root,
      config,
      configPath: path.join(root, 'ark.config.json'),
      baseRef: 'HEAD',
      ts,
    });
    expect(delta).toMatchObject({
      complete: true,
      valid: true,
      changes: [],
      historicalResidualCount: 1,
    });
  });

  const RULE =
    'export function canDeleteListing(listing: { ownerId: string }, userId: string) {\n' +
    '  return listing.ownerId === userId;\n' +
    '}\n';

  it('does not let a base file that the scan never reads hide a new rule', () => {
    const hidden = {
      test: 'apps/web/src/product/page.test.ts',
      excluded: 'apps/web/src/product/old/policy.ts',
      'outside include': 'web/product/policy.ts',
    };
    const scoped = {
      ...config,
      exclude: ['apps/web/src/product/old/**'],
      layers: [{ name: 'PresentationAdapters', patterns: ['apps/web/src/product/**', 'web/product/**'] }],
      rules: [],
    };
    for (const [label, unscanned] of Object.entries(hidden)) {
      const root = fixture();
      fs.rmSync(path.join(root, 'apps/web/src/product/legacy-policy.ts'));
      write(root, 'ark.config.json', JSON.stringify(scoped));
      write(root, unscanned, RULE);
      git(root, ['add', '-A']);
      git(root, ['commit', '-qm', 'unscanned rule']);
      write(root, 'apps/web/src/product/listing.ts', RULE);
      const delta = evaluateGitDesignDelta({ root, config: scoped, baseRef: 'HEAD', ts });
      expect(delta, label).toMatchObject({
        complete: true,
        valid: false,
        baseFindingCount: 0,
        changes: [{ classification: 'new', evidence: { path: 'apps/web/src/product/listing.ts' } }],
      });
    }
  });

  it('keeps the rules of a directory that the branch adds to include as old rules', () => {
    const root = fixture();
    write(root, 'ark.config.json', JSON.stringify({ ...config, include: ['packages'] }));
    git(root, ['add', '-A']);
    git(root, ['commit', '-qm', 'narrow include']);
    write(root, 'apps/web/src/product/legacy-policy.ts', `${RULE}\nexport const LABEL = 'listing';\n`);
    const delta = evaluateGitDesignDelta({ root, config, baseRef: 'HEAD', ts });
    expect(delta).toMatchObject({ complete: true, valid: true, changes: [], historicalResidualCount: 1 });
  });

  it('fails closed when the requested base is missing or unresolvable', () => {
    const root = fixture();
    const missing = spawnSync(
      process.execPath,
      [ARK_CHECK, '--root', root, '--doctor', '--fail-on-new-smells', '--json', '--no-cache'],
      { cwd: root, encoding: 'utf8', env: fixtureEnv() }
    );
    expect(missing.status).toBe(2);
    expect(JSON.parse(missing.stdout).doctor.designDelta).toMatchObject({
      complete: false,
      valid: false,
      error: expect.stringContaining('--base-ref'),
    });

    const missingMerge = spawnSync(
      process.execPath,
      [ARK_CHECK, '--root', root, '--strict-merge', '--fail-on-new-smells', '--json', '--no-cache'],
      { cwd: root, encoding: 'utf8', env: fixtureEnv() }
    );
    expect(missingMerge.status).toBe(2);
    expect(JSON.parse(missingMerge.stdout).designDelta).toMatchObject({
      complete: false,
      valid: false,
    });

    const unresolved = doctor(root, 'refs/heads/does-not-exist');
    expect(unresolved.result.status).toBe(2);
    expect(unresolved.json.doctor.designDelta).toMatchObject({ complete: false, valid: false });
  });

  it('has nothing to compare when the base commit has no contract, and says so', () => {
    const full = (root: string, baseRef: string, extra: string[] = []) => strictMerge(root, ['--fail-on-new-smells', '--base-ref', baseRef, ...extra]);
    const root = fixture();
    const contract = fs.readFileSync(path.join(root, 'ark.config.json'), 'utf8');
    git(root, ['rm', '-q', '--cached', 'ark.config.json']);
    git(root, ['commit', '-qm', 'before adoption']);
    const adoption = full(root, 'HEAD');
    expect(adoption.result.status, adoption.result.stderr).toBe(0);
    expect(adoption.json.designDelta).toBeUndefined();
    expect(adoption.result.stderr).toContain('the base commit has no ark.config.json');
    expect(doctor(root).result.status).toBe(0);
    expect(full(root, 'refs/heads/gone').result.status).toBe(2);

    // The next change is compared again.
    git(root, ['add', 'ark.config.json']);
    git(root, ['commit', '-qm', 'adoption']);
    write(root, 'apps/web/src/product/listing-permissions.ts', PROPIA_NEW_FILE);
    expect(full(root, 'HEAD').result.status).toBe(1);

    // A contract that only moved has a predecessor.
    write(root, 'rules/ark.json', contract);
    const moved = evaluateGitDesignDelta({ root, config, configPath: 'rules/ark.json', baseRef: 'HEAD', ts } as any);
    expect(moved).toMatchObject({ complete: false, error: expect.stringContaining('base file unavailable') });
    expect(moved).not.toHaveProperty('adoption');
  });

  it('accepts a package that is new in the repository together with its contract', () => {
    const top = fixture();
    const root = path.join(top, 'services/billing');
    write(root, 'ark.config.json', JSON.stringify(config));
    write(root, 'packages/shared/src/rules/bill.ts', 'export const bill = 1;\n');
    const check = createDesignDeltaCheck({ enabled: true, root, config, configPath: 'ark.config.json', baseRef: 'HEAD', ts } as any);
    expect(check.result).toBeNull();
    expect(check.exitCode(0)).toBe(0);
    expect(check.notice).toContain('the base commit has no ark.config.json');
  });

  it('blocks a Propia-shaped created file on bare --strict-merge', () => {
    const root = fixture();
    write(root, 'apps/web/src/product/listing-permissions.ts', PROPIA_NEW_FILE);

    const { result, json } = strictMerge(root, [], { ...fixtureEnv(), ARK_POLICY_BASE_REF: 'HEAD' });
    expect(result.status, result.stderr || result.stdout).toBe(1);
    expect(json.ok).toBe(false);
    expect(json.designDelta).toMatchObject({
      schemaVersion: '1.0',
      mode: 'git-base',
      complete: true,
      valid: false,
      enforcementScope: 'created-paths',
      supportedSmellIds: ['domain-logic-in-ui'],
    });
    expect(json.designDelta.changes).toHaveLength(3);
    expect(json.designDelta.changes.map((change: any) => change.evidence.symbol).sort()).toEqual([
      'calculateListingFee',
      'canManageListing',
      'listingPolicy',
    ]);
    for (const change of json.designDelta.changes) {
      expect(change).toEqual(expect.objectContaining({
        smellId: 'domain-logic-in-ui',
        classification: 'new',
        fingerprint: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
        evidence: expect.objectContaining({ path: 'apps/web/src/product/listing-permissions.ts' }),
      }));
    }
    const schema = JSON.parse(
      fs.readFileSync(path.resolve('schemas/ark.design-delta.schema.json'), 'utf8')
    );
    const validate = new Ajv2020({ strict: false }).compile(schema);
    expect(validate(json.designDelta), JSON.stringify(validate.errors)).toBe(true);
  });

  it('keeps unrelated brownfield and presentation-only names green on --strict-merge', () => {
    const root = fixture();
    write(root, 'apps/web/src/product/page.tsx', 'export const Page = () => <main>Homes</main>;\n');
    write(
      root,
      'apps/web/src/product/navigation.ts',
      'export const canNavigateRoute = (route: { label: string }, current: { label: string }) =>\n' +
        '  route.label === current.label;\n'
    );

    const { result, json } = strictMerge(root, ['--base-ref', 'HEAD']);
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(json.ok).toBe(true);
    expect(json.designDelta).toMatchObject({
      complete: true,
      valid: true,
      enforcementScope: 'created-paths',
      historicalResidualCount: 1,
      changes: [],
    });
    expect(json.designDelta.changes.map((change: any) => change.evidence?.path)).not.toContain(
      'apps/web/src/product/legacy-policy.ts'
    );
  });

  it('does not fail a worsened existing helper on --strict-merge while Z10 still does', () => {
    const root = fixture();
    write(
      root,
      'apps/web/src/product/legacy-policy.ts',
      'export function canDeleteListing(\n' +
        '  listing: { ownerId: string },\n' +
        '  actor: { id: string; role: string },\n' +
        ') {\n' +
        '  return listing.ownerId === actor.id || actor.role === "admin";\n' +
        '}\n'
    );

    const merge = strictMerge(root, ['--base-ref', 'HEAD']);
    expect(merge.result.status, merge.result.stderr || merge.result.stdout).toBe(0);
    expect(merge.json.ok).toBe(true);
    expect(merge.json.designDelta).toMatchObject({
      complete: true,
      valid: true,
      enforcementScope: 'created-paths',
      changes: [],
    });

    const ratchet = doctor(root);
    expect(ratchet.result.status).toBe(1);
    expect(ratchet.json.doctor.designDelta).toMatchObject({
      complete: true,
      valid: false,
      enforcementScope: 'touched-new-or-worsened',
    });
    expect(ratchet.json.doctor.designDelta.changes).toEqual([
      expect.objectContaining({
        classification: 'worsened',
        evidence: expect.objectContaining({ symbol: 'canDeleteListing' }),
      }),
    ]);
  });

  it('does not turn a path-only move into a --strict-merge created-path failure', () => {
    const root = fixture();
    fs.renameSync(
      path.join(root, 'apps/web/src/product/legacy-policy.ts'),
      path.join(root, 'apps/web/src/product/legacy-permissions.ts')
    );
    const { result, json } = strictMerge(root, ['--base-ref', 'HEAD']);
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(json.ok).toBe(true);
    expect(json.designDelta).toMatchObject({
      complete: true,
      valid: true,
      enforcementScope: 'created-paths',
      changes: [],
      historicalResidualCount: 1,
    });
  });

  it('skips created-path delta on --strict-merge when the base is missing (no exit 2)', () => {
    const root = fixture();
    write(root, 'apps/web/src/product/listing-permissions.ts', PROPIA_NEW_FILE);
    const { result, json } = strictMerge(root);
    expect(result.status, result.stderr || result.stdout).not.toBe(2);
    if (json.designDelta) {
      expect(json.designDelta.complete).toBe(true);
    } else {
      expect(json.ok).toBe(true);
    }
  });

  it('lets --strict consume ARK_POLICY_BASE_REF without extra Action flags', () => {
    const action = fs.readFileSync(path.resolve('action.yml'), 'utf8');
    expect(action).toContain('ARK_POLICY_BASE_REF:');
    expect(action).toMatch(/ARGS\+=\(--strict\)/);
    expect(action).not.toContain('--fail-on-new-smells');
  });

  it('uses the same smell fingerprint and verdict for an in-memory write candidate', () => {
    const root = fixture();
    write(
      root,
      '.ark/golden-pattern.json',
      JSON.stringify({ name: 'shared-rules', norm: 'pure rules outside UI', newCodeHome: 'packages/shared/src/rules/' })
    );
    const delta = evaluateWriteDesignDelta({
      root,
      config,
      ts,
      changes: [
        {
          path: 'apps/web/src/product/listing-permissions.ts',
          content:
            'export const canManageListing = (ownerId: string, actorId: string) => ' +
            'ownerId === actorId;\n',
        },
      ],
    });
    expect(delta).toMatchObject({ mode: 'write-candidate', complete: true, valid: false });
    expect(delta.changes[0]).toMatchObject({
      smellId: 'domain-logic-in-ui',
      classification: 'new',
      evidence: expect.objectContaining({ symbol: 'canManageListing' }),
      repairHint: expect.stringContaining('packages/shared/src/rules/'),
    });
    const schema = JSON.parse(
      fs.readFileSync(path.resolve('schemas/ark.design-delta.schema.json'), 'utf8')
    );
    const validate = new Ajv2020({ strict: false }).compile(schema);
    expect(validate(delta), JSON.stringify(validate.errors)).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
    expect(manifest.exports['./schema/design-delta']).toBe(
      './schemas/ark.design-delta.schema.json'
    );
  });

  it('reads many base blobs with one git cat-file --batch (not one show per file)', () => {
    const root = fixture();
    const commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim();
    const paths = [
      'apps/web/src/product/legacy-policy.ts',
      'apps/web/src/product/page.tsx',
      'packages/shared/src/rules/listing.ts',
    ];
    const source = fs.readFileSync(path.resolve('bin/lib/design-delta.source.mjs'), 'utf8');
    expect(source).toContain("['cat-file', '--batch']");
    expect(source).toMatch(/gitBlobs\(root, commit, uiPaths\)/);
    expect(source).not.toMatch(
      /\.map\(\(relativePath\) => \(\{\s*path: relativePath,\s*content: gitBlob/
    );
    const generated = fs.readFileSync(path.resolve('bin/lib/design-delta.mjs'), 'utf8');
    expect(generated).toContain('["cat-file","--batch"]');
    expect(generated.match(/cat-file/g)?.length).toBeGreaterThanOrEqual(1);

    const blobs = gitBlobs(root, commit, paths);
    expect(blobs.size).toBe(3);
    for (const relativePath of paths) {
      const shown = spawnSync('git', ['show', `${commit}:./${relativePath}`], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(shown.status).toBe(0);
      expect(blobs.get(relativePath)).toBe(shown.stdout);
    }
  });

  it('fails closed when a batched base path is missing', () => {
    const root = fixture();
    const commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim();
    expect(() => gitBlobs(root, commit, ['apps/web/src/product/does-not-exist.ts'])).toThrow(
      /base file unavailable \(apps\/web\/src\/product\/does-not-exist\.ts\): missing/
    );
  });

  it('matches git show for multi-byte content and files without a trailing newline', () => {
    const root = fixture();
    write(root, 'apps/web/src/product/señal.ts', 'export const café = "ñ";'); // no trailing newline
    write(root, 'packages/shared/src/rules/unicode.ts', 'export const tip = "✓";\n');
    git(root, ['add', '.']);
    git(root, ['commit', '-qm', 'unicode']);
    const commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim();
    const paths = ['apps/web/src/product/señal.ts', 'packages/shared/src/rules/unicode.ts'];
    const blobs = gitBlobs(root, commit, paths);
    for (const relativePath of paths) {
      const shown = spawnSync('git', ['show', `${commit}:./${relativePath}`], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(shown.status).toBe(0);
      expect(blobs.get(relativePath)).toBe(shown.stdout);
      expect(blobs.get(relativePath)?.endsWith('\n')).toBe(relativePath.endsWith('unicode.ts'));
    }
  });
});
