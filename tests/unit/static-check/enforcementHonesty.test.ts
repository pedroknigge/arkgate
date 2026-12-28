/**
 * Product honesty helpers: weak coverage, dirty baseline, soft write hosts,
 * design-weak coaching flags, ambient idle status, graph-blind template edges.
 */
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import {
  buildBaselineHonesty,
  buildCoverageHonesty,
  buildProductHonesty,
  buildWritePathHonesty,
  computeDoctorEnforcementHonesty,
  physicalCohesionResidualRemains,
} from '../../../bin/lib/enforcement-honesty.mjs';
import {
  classifyUnresolvedDependencyArg,
  detectGraphBlindSpots,
  unresolvedDependencyArg,
} from '../../../bin/lib/graph-blind.mjs';
import {
  ambientSensorStatus,
  summarizeAmbientState,
} from '../../../bin/lib/ambient-state.mjs';
import {
  buildPostGreenNextAction,
  DESIGN_WEAK_HONESTY_FLAGS,
  POST_GREEN_PLACEMENT_COACHING,
} from '../../../bin/lib/post-green-path.mjs';
import { collectPilotCandidates, summarizePilotLoop } from '../../../bin/lib/pilot-loop.mjs';
import { buildRemediationPlan } from '../../../bin/lib/doctor-plan.mjs';
import { HOST_SUPPORT_HOSTS, HOST_SUPPORT_MATRIX } from '../../../bin/lib/host-support-matrix.mjs';

const temps: string[] = [];

function mk(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-honesty-'));
  temps.push(root);
  return root;
}

afterEach(() => {
  for (const root of temps.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('buildCoverageHonesty', () => {
  it('marks empty scope and weak coverage as worse than no gate', () => {
    expect(buildCoverageHonesty({ emptyScope: true, totalFiles: 0 })).toMatchObject({
      status: 'empty-scope',
      worseThanNoGate: true,
      greenIsNotEnforcement: true,
      totalFiles: 0,
    });
    // emptyScope wins even if caller passes a non-zero total.
    expect(buildCoverageHonesty({ emptyScope: true, totalFiles: 12, percent: 50 })).toMatchObject({
      status: 'empty-scope',
      totalFiles: 0,
      governedPercent: 0,
    });
    expect(buildCoverageHonesty({ percent: 40, totalFiles: 100 })).toMatchObject({
      status: 'weak',
      worseThanNoGate: true,
      governedPercent: 40,
    });
    expect(buildCoverageHonesty({ percent: 40, totalFiles: 100 }).message).toMatch(
      /worse than no gate/i
    );
  });

  it('boundaries: 49 weak, 50 partial, 79 partial, 80 strong (still not whole-tree)', () => {
    expect(buildCoverageHonesty({ percent: 49, totalFiles: 100 }).status).toBe('weak');
    expect(buildCoverageHonesty({ percent: 50, totalFiles: 100 })).toMatchObject({
      status: 'partial',
      greenIsNotEnforcement: true,
    });
    expect(buildCoverageHonesty({ percent: 79, totalFiles: 100 }).status).toBe('partial');
    expect(buildCoverageHonesty({ percent: 80, totalFiles: 100 })).toMatchObject({
      status: 'strong',
      greenIsNotEnforcement: true,
      wholeTreeGoverned: false,
    });
    expect(buildCoverageHonesty({ percent: 100, totalFiles: 100 })).toMatchObject({
      status: 'strong',
      greenIsNotEnforcement: false,
      wholeTreeGoverned: true,
    });
  });

  it('partial coverage is not enforcement; strong below 100 still greenIsNotEnforcement', () => {
    expect(buildCoverageHonesty({ percent: 65, totalFiles: 200 })).toMatchObject({
      status: 'partial',
      greenIsNotEnforcement: true,
      worseThanNoGate: false,
    });
    expect(buildCoverageHonesty({ percent: 90, totalFiles: 200 })).toMatchObject({
      status: 'strong',
      greenIsNotEnforcement: true,
      wholeTreeGoverned: false,
    });
  });
});

describe('buildBaselineHonesty', () => {
  it.each([
    {
      name: 'frozen >= 10 green-via-freeze',
      input: { exists: true, frozenKeys: 12, activeViolations: 0, suppressed: 12, totalViolations: 12 },
      dirty: true,
    },
    {
      name: 'frozen >= 5 with suppressions',
      input: { exists: true, frozenKeys: 5, activeViolations: 0, suppressed: 5, totalViolations: 5 },
      dirty: true,
    },
    {
      name: 'suppressShare >= 0.5 with small frozen',
      input: { exists: true, frozenKeys: 3, activeViolations: 0, suppressed: 3, totalViolations: 4 },
      dirty: true,
    },
    {
      name: 'frozen 9 no suppress not dirty',
      input: { exists: true, frozenKeys: 9, activeViolations: 0, suppressed: 0, totalViolations: 0 },
      dirty: false,
    },
    {
      name: 'frozen >= 10 but active > 0 not dirty',
      input: { exists: true, frozenKeys: 12, activeViolations: 2, suppressed: 10, totalViolations: 12 },
      dirty: false,
    },
    {
      name: 'small freeze with active violations',
      input: { exists: true, frozenKeys: 2, activeViolations: 1, suppressed: 2, totalViolations: 3 },
      dirty: false,
    },
  ])('$name', ({ input, dirty }) => {
    const result = buildBaselineHonesty(input);
    expect(result.dirtyBaselineRisk).toBe(dirty);
    if (dirty) expect(result.status).toBe('dirty-freeze');
  });

  it('absent vs missing-with-debt', () => {
    expect(buildBaselineHonesty({ exists: false, totalViolations: 0 }).status).toBe('absent');
    expect(buildBaselineHonesty({ exists: false, totalViolations: 4 }).status).toBe(
      'missing-with-debt'
    );
  });
});

describe('buildWritePathHonesty', () => {
  it('soft hosts never claim hard write; hard-capable hosts require proof', () => {
    const cursor = buildWritePathHonesty('cursor', false);
    expect(cursor.softWriteHost).toBe(false);
    expect(cursor.hardWriteSupported).toBe(true);
    expect(cursor.hardWriteActive).toBe(false);
    expect(cursor.hardWriteUnverified).toBe(true);
    expect(cursor.message).toMatch(/unverified|Write\/StrReplace|Required CI/i);
    expect(cursor.hardMergeBoundary).toMatch(/strict-merge/);

    const codex = buildWritePathHonesty('codex', true);
    expect(codex.softWriteHost).toBe(false);
    expect(codex.hardWriteSupported).toBe(true);
    expect(codex.hardWriteActive).toBe(true);

    const claude = buildWritePathHonesty('claude', false);
    expect(claude.hardWriteSupported).toBe(true);
    expect(claude.hardWriteUnverified).toBe(true);
    expect(claude.message).toMatch(/unverified|Required CI/i);
  });

  it('soft/hard classification matches HOST_SUPPORT_MATRIX hard-write flags', () => {
    for (const host of HOST_SUPPORT_HOSTS) {
      const hard = HOST_SUPPORT_MATRIX[host].capabilities['hard-write'] === true;
      const honesty = buildWritePathHonesty(host, false);
      expect(honesty.softWriteHost).toBe(!hard);
      expect(honesty.hardWriteSupported).toBe(hard);
    }
  });

  it('soft/hard classification includes nativeFailClosed policy from the matrix', () => {
    expect(HOST_SUPPORT_MATRIX.cursor.nativeFailClosed).toBe('required');
    expect(HOST_SUPPORT_MATRIX.opencode.nativeFailClosed).toBe('none');
    // Claude Code documents `onFailure`, Grok `failClosed`; the other two document no such flag.
    for (const host of ['claude', 'grok'] as const) {
      expect(HOST_SUPPORT_MATRIX[host].nativeFailClosed).toBe('optional');
      expect(buildWritePathHonesty(host, false).nativeFailClosedPolicy).toBe('optional');
    }
    for (const host of ['antigravity', 'codex'] as const) {
      expect(HOST_SUPPORT_MATRIX[host].nativeFailClosed).toBe('unsupported');
    }
  });

  it('computeDoctorEnforcementHonesty bundles all three surfaces', () => {
    const bundle = computeDoctorEnforcementHonesty({
      governedPercent: 35,
      totalFiles: 80,
      emptyScope: false,
      baselineExists: true,
      frozenKeys: 15,
      activeViolations: 0,
      suppressed: 15,
      totalViolations: 15,
      activeHost: 'opencode',
      hardWriteActive: false,
    });
    expect(bundle.coverageHonesty.worseThanNoGate).toBe(true);
    expect(bundle.baselineHonesty.dirtyBaselineRisk).toBe(true);
    expect(bundle.writePathHonesty.softWriteHost).toBe(true);
    expect(bundle.productHonesty.unfinished).toBe(true);
    expect(bundle.productHonesty.notAScore).toBe(true);
  });

  it('names a fail-open Cursor hook without claiming hard write', () => {
    const honesty = buildWritePathHonesty('cursor', false, { nativeFailClosed: false });
    expect(honesty.softWriteHost).toBe(false);
    expect(honesty.hardWriteSupported).toBe(true);
    expect(honesty.hardWriteActive).toBe(false);
    expect(honesty.nativeFailClosed).toBe(false);
    expect(honesty.nativeFailClosedPolicy).toBe('required');
    expect(honesty.message).toMatch(/fail-open/i);
    expect(honesty.message).toMatch(/failClosed: true/i);
    expect(honesty.message).toMatch(/file permission|no checker/i);
  });

  it('never claims hard write when package pin is absent', () => {
    const honesty = buildWritePathHonesty('claude', true, {
      packageInstalled: false,
      packagePinCode: 'PACKAGE_PIN_ABSENT',
    });
    expect(honesty.hardWriteActive).toBe(false);
    expect(honesty.packagePinAbsent).toBe(true);
    expect(honesty.message).toMatch(/PACKAGE_PIN_ABSENT|pin absent/i);
  });
});

describe('child wall advisory honesty', () => {
  it('keeps finished false while any child wall is advisory', () => {
    const honest = buildProductHonesty({
      coverageHonesty: { status: 'ok', wholeTreeGoverned: true, message: 'covered' },
      baselineHonesty: { status: 'ok', message: 'clean' },
      writePathHonesty: { activeHost: 'cursor', hardWriteActive: true, message: 'hard' },
      activeBlockingViolations: 0,
      childWallAdvisory: true,
    });
    expect(honest.finished).toBe(false);
    expect(honest.reasonIds).toContain('child-wall-advisory');
    const denied = buildProductHonesty({
      coverageHonesty: { status: 'ok', wholeTreeGoverned: true, message: 'covered' },
      baselineHonesty: { status: 'ok', message: 'clean' },
      writePathHonesty: { activeHost: 'cursor', hardWriteActive: true, message: 'hard' },
      activeBlockingViolations: 0,
      childWallAdvisory: false,
    });
    expect(denied.reasonIds ?? []).not.toContain('child-wall-advisory');
  });
});

describe('slice alias debt honesty', () => {
  it('keeps finished false while an alias still owes a move', () => {
    const honest = buildProductHonesty({
      coverageHonesty: { status: 'ok', wholeTreeGoverned: true, message: 'covered' },
      baselineHonesty: { status: 'ok', message: 'clean' },
      writePathHonesty: { activeHost: 'cursor', hardWriteActive: true, message: 'hard' },
      activeBlockingViolations: 0,
      sliceAliasDebt: true,
    });
    expect(honest.finished).toBe(false);
    expect(honest.reasonIds).toContain('slice-alias-debt');
    expect(honest.reasons?.find((reason) => reason.id === 'slice-alias-debt')?.message).toContain(
      'owed move'
    );
    const clear = buildProductHonesty({
      coverageHonesty: { status: 'ok', wholeTreeGoverned: true, message: 'covered' },
      baselineHonesty: { status: 'ok', message: 'clean' },
      writePathHonesty: { activeHost: 'cursor', hardWriteActive: true, message: 'hard' },
      activeBlockingViolations: 0,
      sliceAliasDebt: false,
    });
    expect(clear.reasonIds ?? []).not.toContain('slice-alias-debt');
  });
});

describe('post-validity coaching flags', () => {
  it('design-weak post-green path forbids multi-pilot auto-apply and coaches placement', () => {
    const action = buildPostGreenNextAction({ designWeak: true })!;
    expect(action.placementCoaching).toBe(POST_GREEN_PLACEMENT_COACHING);
    expect(action.multiPilotBatchForbidden).toBe(true);
    expect(action.autoApplyForbidden).toBe(true);
    expect(action.autoApplyPlanBForbidden).toBe(true);
    expect(action.healthyFinishedForbidden).toBe(true);
    expect(DESIGN_WEAK_HONESTY_FLAGS.autoApplyForbidden).toBe(true);
    expect(DESIGN_WEAK_HONESTY_FLAGS.autoApplyPlanBForbidden).toBe(true);
  });

  it('pilot loop queues remaining bets and emits both auto-apply aliases', () => {
    const loop = summarizePilotLoop(
      collectPilotCandidates({
        designWeak: true,
        patternBets: [
          {
            id: 'b1',
            smellId: 'god-module',
            neverMechanicalSafe: true,
            evidence: ['src/a.ts'],
            fix: 'extract',
          },
          {
            id: 'b2',
            smellId: 'soft-contract',
            neverMechanicalSafe: true,
            evidence: ['src/b.ts'],
            fix: 'tighten',
          },
        ],
      })
    );
    expect(loop.active).toBe(true);
    expect(loop.oneAtATime).toBe(true);
    expect(loop.multiPilotBatchForbidden).toBe(true);
    expect(loop.autoApplyForbidden).toBe(true);
    expect(loop.autoApplyPlanBForbidden).toBe(true);
    expect(loop.queuedBets).toBe(1);
    expect(loop.queueNote).toMatch(/queued/i);
    expect(loop.instruction).toMatch(/Never silent auto-apply/i);
  });

  it('plan JSON goal carries design-weak honesty flags when coverage is honest', () => {
    const plan = buildRemediationPlan('/tmp', [], 80, 100, {
      designSmells: [
        {
          id: 'mixed-pattern-cluster',
          message: 'mixed',
          outcome: 'mixed layouts',
          evidence: ['src/features/x.ts', 'src/services/y.ts'],
        },
      ],
      config: {
        include: ['src'],
        layers: [{ name: 'App', patterns: ['src/**'] }],
        rules: [],
      },
      files: [],
    });
    expect(plan.coverageHonesty).toMatchObject({
      status: 'strong',
      greenIsNotEnforcement: true,
    });
    expect(plan.goal.designWeak).toBe(true);
    expect(plan.goal.healthyFinishedForbidden).toBe(true);
    expect(plan.goal.multiPilotBatchForbidden).toBe(true);
    expect(plan.goal.autoApplyForbidden).toBe(true);
    expect(plan.goal.autoApplyPlanBForbidden).toBe(true);
  });
});

describe('ambient sensor honesty (Y07 advisory only)', () => {
  it('idle / active statuses and parked-Y07 labels never claim blocker grade', () => {
    expect(ambientSensorStatus({ active: false })).toBe('idle');
    expect(ambientSensorStatus({ active: true, findingCount: 0 })).toBe('active-clean');
    expect(ambientSensorStatus({ active: true, findingCount: 2 })).toBe('active-findings');

    const idle = summarizeAmbientState(
      { active: false, findings: [], acknowledgedCount: 0, truncated: 0, skippedFiles: 0 },
      { exists: false, acks: [] }
    );
    expect(idle.status).toBe('idle');
    expect(idle.blockerGrade).toBe(false);
    expect(idle.strictDiagnostics).toBe('parked-Y07');
    expect(idle.note).toMatch(/Idle|parked \(Y07\)/i);

    const findings = summarizeAmbientState(
      {
        active: true,
        findings: [{ file: 'a.ts', line: 1, name: 'x', kind: 'module-let' }],
        acknowledgedCount: 0,
        truncated: 0,
        skippedFiles: 0,
      },
      { exists: false, acks: [] }
    );
    expect(findings.status).toBe('active-findings');
    expect(findings.blockerGrade).toBe(false);
  });
});

describe('graph-blind template-interpolation (Y09 advisory)', () => {

  it('scans a 3300-file tree and defers only above the hard cap', () => {
    const nextApp = Array.from({ length: 3300 }, (_, i) => `/tmp/f${i}.ts`);
    const scanned = detectGraphBlindSpots(ts, '/tmp', nextApp);
    expect(scanned.deferred).toBe(false);

    const huge = Array.from({ length: 8001 }, (_, i) => `/tmp/f${i}.ts`);
    const result = detectGraphBlindSpots(ts, '/tmp', huge);
    expect(result.deferred).toBe(true);
    expect(result.count).toBe(0);
    expect(result.blockerGrade).toBe(false);
    expect(result.note).toMatch(/deferred/i);
  });
  it('classifies template expressions vs other non-literals', () => {
    const sf = ts.createSourceFile(
      't.ts',
      'import(`./x/${name}`);\nimport(name);\nimport("./ok");\n',
      ts.ScriptTarget.Latest,
      true
    );
    const collected: ts.Expression[] = [];
    const walk = (node: ts.Node) => {
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        if (node.arguments[0]) collected.push(node.arguments[0]);
      }
      ts.forEachChild(node, walk);
    };
    walk(sf);
    expect(collected).toHaveLength(3);
    expect(classifyUnresolvedDependencyArg(ts, collected[0])).toBe('template-interpolation');
    expect(classifyUnresolvedDependencyArg(ts, collected[1])).toBe('non-literal');
    expect(classifyUnresolvedDependencyArg(ts, collected[2])).toBeNull();
  });

  it('unresolvedDependencyArg reads import-equals require expression', () => {
    const sf = ts.createSourceFile(
      'eq.ts',
      'import x = require(dyn);\n',
      ts.ScriptTarget.Latest,
      true
    );
    const decl = sf.statements[0] as ts.ImportEqualsDeclaration;
    const arg = unresolvedDependencyArg(ts, decl);
    expect(arg && ts.isIdentifier(arg)).toBe(true);
    expect(classifyUnresolvedDependencyArg(ts, arg)).toBe('non-literal');
  });

  it('detectGraphBlindSpots lists template-interpolation edges as advisory only', () => {
    const root = mk();
    const file = path.join(root, 'src', 'load.ts');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      'export async function load(name: string) {\n  return import(`./adapters/${name}`);\n}\n'
    );
    const result = detectGraphBlindSpots(ts, root, [file]);
    expect(result.available).toBe(true);
    expect(result.advisory).toBe(true);
    expect(result.blockerGrade).toBe(false);
    expect(result.templateInterpolationCount).toBeGreaterThanOrEqual(1);
    expect(result.count).toBeGreaterThanOrEqual(1);
    expect(result.edges[0]).toMatchObject({ reason: 'template-interpolation', kind: 'import' });
    expect(result.note).toMatch(/advisory only|incomplete/i);
  });

  it('detects import-equals non-literal require as graph-blind', () => {
    const root = mk();
    const file = path.join(root, 'src', 'eq.ts');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'import mod = require(dyn);\nexport const m = mod;\n');
    const result = detectGraphBlindSpots(ts, root, [file]);
    expect(result.count).toBeGreaterThanOrEqual(1);
    expect(result.edges.some((e) => e.reason === 'non-literal' && e.kind === 'require')).toBe(true);
  });

  it('physical cohesion residual clears elegant and finished without touching design fitness (#296)', () => {
    const designFitness = { status: 'ok', designWeak: false, smellCount: 0 };
    const patternBets: unknown[] = [];
    const beforeFitness = JSON.stringify(designFitness);
    const beforeBets = JSON.stringify(patternBets);
    const honesty = buildProductHonesty({
      coverageHonesty: { wholeTreeGoverned: true, status: 'ok' },
      designWeak: false,
      activeBlockingViolations: 0,
      physicalCohesionResidual: true,
    });
    expect(honesty.elegant).toBe(false);
    expect(honesty.finished).toBe(false);
    expect(honesty.reasonIds).toContain('physical-cohesion-residual');
    expect(honesty.headline).toBe('Residual remaining');
    const reason = honesty.reasons.find((row) => row.id === 'physical-cohesion-residual');
    expect(reason.message).toMatch(/gate verdict and exit code are unchanged/i);
    expect(reason.message).toMatch(/one judgment, not a queue to empty/i);
    expect(JSON.stringify(designFitness)).toBe(beforeFitness);
    expect(JSON.stringify(designFitness).toLowerCase()).not.toContain('cohesion');
    expect(JSON.stringify(patternBets)).toBe(beforeBets);
    expect(JSON.stringify(patternBets).toLowerCase()).not.toContain('cohesion');
    const idle = summarizePilotLoop(
      collectPilotCandidates({ ...designFitness, patternBets, designSmells: [] }, {})
    );
    expect(idle.active).toBe(false);
    expect(idle.reason).toBe('no-pilot-candidates');
    const reshapeOnly = collectPilotCandidates(
      { ...designFitness, patternBets, designSmells: [] },
      {
        physicalCohesion: {
          reshapePilot: {
            proposed: true,
            nextPilot: {
              pilotTarget: 'timesheet @ src/lib/repositories (25 file(s))',
              move: 'Consolidate the timesheet cluster — one anchor only',
              moveSample: [{ from: 'src/lib/repositories/timesheet-a.ts', to: 'src/lib/repositories/timesheet/timesheet-a.ts' }],
              successSignal: 'cluster count drops',
              killSwitch: 'revert this move set',
            },
          },
        },
      }
    );
    expect(reshapeOnly).toHaveLength(1);
    expect(reshapeOnly[0].source).toBe('reshape');
    const loop = summarizePilotLoop(reshapeOnly);
    expect(loop.active).toBe(true);
    expect(loop.oneAtATime).toBe(true);
    expect(loop.queuedBets).toBe(0);
    expect(Array.isArray(loop.nextPilot)).toBe(false);
    expect(loop.extractionCard.move).toMatch(/one anchor only/);
    expect(loop.nextPilot).toBe(loop.extractionCard);
    expect(physicalCohesionResidualRemains({ findings: [{ concept: 'timesheet' }] })).toBe(true);
    expect(
      physicalCohesionResidualRemains({
        findings: [{ concept: 'timesheet' }],
        reshapeDecisions: { current: [{ concept: 'timesheet', suppressesPilot: true }] },
      })
    ).toBe(false);
  });

  it('unavailable when TypeScript host is missing', () => {
    const result = detectGraphBlindSpots(null, '/tmp', []);
    expect(result.available).toBe(false);
    expect(result.blockerGrade).toBe(false);
  });
});
