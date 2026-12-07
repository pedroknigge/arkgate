import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import {
  analysisIncompleteStatement,
  completenessFromParseHealth,
  incompleteAnalysisNextAction,
  normalizeAnalysisCompleteness,
  partialAnalysisCause,
} from '../../../bin/lib/analysis-completeness.mjs';
import { preferredDoctorPrimaryNextAction } from '../../../bin/lib/doctor-next-actions.mjs';
import { validateSnippetAnalysis } from '../../../bin/lib/snippet-analysis.mjs';
import { writeSemanticGateArtifacts } from '../../helpers/semanticGateArtifacts';

const REPO = path.resolve('.');
const CHECK = path.join(REPO, 'bin/ark-check.mjs');
const roots: string[] = [];

const CONFIG = {
  $schema: 'https://unpkg.com/arkgate@2/schemas/ark.config.schema.json',
  schemaVersion: '1.0',
  include: ['src'],
  layers: [
    { name: 'DomainModel', patterns: ['src/domain/**'] },
    { name: 'PersistenceAdapters', patterns: ['src/infra/**'] },
  ],
  rules: [{ from: 'DomainModel', to: 'PersistenceAdapters', allowed: false }],
};

function temporaryRoot(prefix: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  roots.push(root);
  return root;
}

function writeProject(root: string, source: string): void {
  fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src/infra'), { recursive: true });
  fs.writeFileSync(path.join(root, 'ark.config.json'), `${JSON.stringify(CONFIG, null, 2)}\n`);
  writeSemanticGateArtifacts(root);
  fs.writeFileSync(path.join(root, 'src/domain/order.ts'), source);
  fs.writeFileSync(path.join(root, 'src/infra/repository.ts'), 'export const repository = 1;\n');
}

function runCheck(check: string, root: string, args: string[], json = true) {
  const result = spawnSync(
    process.execPath,
    [check, '--root', root, '--config', 'ark.config.json', ...args, ...(json ? ['--json'] : []), '--no-cache'],
    { cwd: REPO, encoding: 'utf8' }
  );
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('Z02 analysis completeness', () => {
  it('normalizes every completeness boundary and its stable explanation', () => {
    expect(normalizeAnalysisCompleteness('complete')).toBe('complete');
    expect(normalizeAnalysisCompleteness('partial')).toBe('partial');
    expect(normalizeAnalysisCompleteness('unavailable')).toBe('unavailable');
    expect(normalizeAnalysisCompleteness('unknown')).toBe('unavailable');
    expect(completenessFromParseHealth(undefined)).toBe('unavailable');
    expect(completenessFromParseHealth({ available: false, affectedFiles: 0 })).toBe('unavailable');
    expect(completenessFromParseHealth({ available: true, affectedFiles: 1 })).toBe('partial');
    expect(completenessFromParseHealth({ available: true, affectedFiles: 0 })).toBe('complete');
    expect(analysisIncompleteStatement('partial')).toContain('Analysis incomplete');
    expect(analysisIncompleteStatement('unavailable')).toContain('Analysis unavailable');
    const reasons = [
      {
        code: 'TSCONFIG_PARSE_FAILURE',
        message: 'apps/web/tsconfig.json extends @repo/tsconfig/base.json and that package is not installed.',
      },
      {
        code: 'TSCONFIG_PARSE_FAILURE',
        message: 'packages/db/tsconfig.json extends @repo/tsconfig/base.json and that package is not installed.',
      },
    ];
    expect(partialAnalysisCause(reasons, { packageManager: 'pnpm' })).toBe(
      "2 tsconfig files extend packages that aren't installed; run `pnpm install` first"
    );
    expect(analysisIncompleteStatement('partial', [reasons[0]], undefined)).toBe(
      "Analysis incomplete: 1 tsconfig file extends a package that isn't installed; run `npm install` first."
    );
    expect(incompleteAnalysisNextAction(undefined, undefined)).toBe(
      'Analysis is incomplete — install dependencies and re-run arkgate-check before a merge check'
    );
    expect(incompleteAnalysisNextAction(undefined, undefined)).not.toMatch(/strict-merge/i);
  });

  it('names the root lockfile in the check and doctor sentences, and npm when that root is empty', () => {
    const reason = {
      code: 'TSCONFIG_PARSE_FAILURE',
      message: 'apps/web/tsconfig.json extends @repo/tsconfig/base.json and that package is not installed.',
    };
    const pnpmRoot = temporaryRoot('ark-z02-pm-');
    fs.writeFileSync(path.join(pnpmRoot, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n");
    const pnpmSentence = "1 tsconfig file extends a package that isn't installed; run `pnpm install` first";
    const npmSentence = "1 tsconfig file extends a package that isn't installed; run `npm install` first";

    expect(analysisIncompleteStatement('partial', [reason], pnpmRoot)).toBe(`Analysis incomplete: ${pnpmSentence}.`);
    expect(incompleteAnalysisNextAction([reason], pnpmRoot)).toBe(pnpmSentence);
    expect(
      preferredDoctorPrimaryNextAction({
        analysisComplete: false,
        completenessReasons: [reason],
        root: pnpmRoot,
      })
    ).toBe(pnpmSentence);

    // An empty root is not the working directory. Mutation workers cannot chdir,
    // so the working directory's package.json is what an empty root would read.
    const originalRead = fs.readFileSync;
    fs.readFileSync = ((...args: Parameters<typeof originalRead>) => {
      if (args[0] === 'package.json') return JSON.stringify({ packageManager: 'pnpm@9.0.0' });
      return originalRead(...args);
    }) as typeof fs.readFileSync;
    try {
      expect(analysisIncompleteStatement('partial', [reason], '')).toBe(`Analysis incomplete: ${npmSentence}.`);
      expect(incompleteAnalysisNextAction([reason], '')).toBe(npmSentence);
      expect(
        preferredDoctorPrimaryNextAction({
          analysisComplete: false,
          completenessReasons: [reason],
          root: '',
        })
      ).toBe(npmSentence);
    } finally {
      fs.readFileSync = originalRead;
    }
  });

  it('names an uninstalled tsconfig extend on check and doctor (#367)', () => {
    const root = temporaryRoot('ark-z02-extends-');
    fs.mkdirSync(path.join(root, 'apps/web/src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n");
    fs.writeFileSync(
      path.join(root, 'package.json'),
      `${JSON.stringify({ name: 'extends-missing', private: true })}\n`
    );
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      `${JSON.stringify(
        {
          schemaVersion: '1.0',
          include: ['apps/web/src'],
          layers: [{ name: 'ApplicationOrchestration', patterns: ['apps/web/src/**'] }],
          rules: [],
        },
        null,
        2
      )}\n`
    );
    fs.writeFileSync(
      path.join(root, 'apps/web/tsconfig.json'),
      `${JSON.stringify({ extends: '@repo/tsconfig/base.json', compilerOptions: { noEmit: true }, include: ['src'] })}\n`
    );
    fs.writeFileSync(path.join(root, 'apps/web/src/page.ts'), 'export const page = 1;\n');

    const check = runCheck(CHECK, root, [], false);
    expect(check.stderr).toContain('the violation count is partial, not the full tree');
    expect(check.stderr).toContain(
      "1 tsconfig file extends a package that isn't installed; run `pnpm install` first."
    );

    const doctor = runCheck(CHECK, root, ['--doctor']);
    const parsed = JSON.parse(doctor.stdout);
    expect(parsed.doctor.completeness).toBe('partial');
    expect(parsed.doctor.primaryNextAction).toBe(
      "1 tsconfig file extends a package that isn't installed; run `pnpm install` first"
    );
    expect(parsed.doctor.primaryNextAction).not.toMatch(/strict-merge/i);

    const human = runCheck(CHECK, root, ['--doctor'], false);
    const text = `${human.stdout}\n${human.stderr}`.replace(/\u001b\[[0-9;]*m/g, '');
    expect(human.status, text).toBe(0);
    expect(text).toContain('the violation count is partial, not the full tree');
    expect(text).toContain("1 tsconfig file extends a package that isn't installed; run `pnpm install` first.");
  });

  it('fails closed when snippet parsing is partial or unavailable', () => {
    const gate = { validate: () => ({ valid: true, violations: [] }) };
    expect(
      validateSnippetAnalysis({
        gate,
        ts,
        source: 'export const broken = ;\n',
        context: { filePath: 'src/domain/broken.ts' },
      })
    ).toMatchObject({
      valid: false,
      completeness: 'partial',
      violations: [{ ruleId: 'ANALYSIS_PARSE_INCOMPLETE' }],
    });
    expect(
      validateSnippetAnalysis({
        gate,
        ts: undefined,
        source: 'export const clean = 1;\n',
        context: { filePath: 'src/domain/clean.ts' },
      })
    ).toMatchObject({
      valid: false,
      completeness: 'unavailable',
      violations: [{ ruleId: 'ANALYSIS_HOST_UNAVAILABLE' }],
    });
  });

  it('does not satisfy a plan when no API-compatible TypeScript host is available', () => {
    const sandbox = temporaryRoot('ark-z02-missing-host-');
    const toolRoot = path.join(sandbox, 'tool');
    const projectRoot = path.join(sandbox, 'project');
    fs.cpSync(path.join(REPO, 'bin'), path.join(toolRoot, 'bin'), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(toolRoot, 'package.json'),
      `${JSON.stringify({ name: 'arkgate-detached-test', version: '0.0.0', type: 'module' })}\n`
    );
    writeProject(projectRoot, 'export const order = 1;\n');

    const result = runCheck(path.join(toolRoot, 'bin/ark-check.mjs'), projectRoot, ['--plan']);
    expect(result.status).toBe(2);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: false,
      plan: { completeness: 'unavailable', goal: { met: false } },
    });

    const full = runCheck(path.join(toolRoot, 'bin/ark-check.mjs'), projectRoot, []);
    expect(full.status).toBe(2);
    expect(JSON.parse(full.stdout)).toMatchObject({
      schemaVersion: '1.5',
      completeness: 'unavailable',
      valid: false,
      ok: false,
      diagnostics: [{ ruleId: 'ANALYSIS_HOST_UNAVAILABLE' }],
    });
    expect(JSON.parse(full.stdout).diagnostics[0].nextAction).toContain(
      'typescript-ark-host@6.0.3'
    );

    const doctor = runCheck(path.join(toolRoot, 'bin/ark-check.mjs'), projectRoot, ['--doctor']);
    expect(doctor.status).toBe(2);
    expect(JSON.parse(doctor.stdout)).toMatchObject({
      ok: false,
      doctor: {
        completeness: 'unavailable',
        designFitness: { status: 'analysis-incomplete' },
        baseline: { stale: null },
      },
    });
    expect(JSON.parse(doctor.stdout).doctor.operatingMode).not.toBe('enforce');

    const humanDoctor = runCheck(path.join(toolRoot, 'bin/ark-check.mjs'), projectRoot, ['--doctor'], false);
    expect(humanDoctor.status).toBe(2);
    expect(humanDoctor.stdout).toContain('Analysis unavailable');
    expect(humanDoctor.stdout).toContain('contract compliance is not verified');
    expect(humanDoctor.stdout).not.toContain('ENFORCE');
    expect(humanDoctor.stdout).not.toContain('None — the code matches the contract');
    expect(humanDoctor.stdout).not.toContain('Healthy — nothing to do');
  });

  it('marks a fully parsed clean project complete', () => {
    const root = temporaryRoot('ark-z02-complete-');
    writeProject(root, 'export const order = 1;\n');

    const result = runCheck(CHECK, root, []);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      schemaVersion: '1.5',
      completeness: 'complete',
      valid: true,
      ok: true,
    });
  });

  it('marks a parse-incomplete plan partial instead of satisfied', () => {
    const root = temporaryRoot('ark-z02-parse-plan-');
    writeProject(root, 'export const broken = ;\n');

    const result = runCheck(CHECK, root, ['--plan']);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: false,
      plan: { completeness: 'partial', goal: { met: false } },
    });

    const doctor = runCheck(CHECK, root, ['--doctor']);
    expect(doctor.status).toBe(0);
    expect(JSON.parse(doctor.stdout)).toMatchObject({
      ok: false,
      doctor: {
        completeness: 'partial',
        designFitness: { status: 'analysis-incomplete' },
        baseline: { stale: null },
      },
    });
    expect(JSON.parse(doctor.stdout).doctor.operatingMode).not.toBe('enforce');

    const humanDoctor = runCheck(CHECK, root, ['--doctor'], false);
    expect(humanDoctor.status).toBe(0);
    expect(humanDoctor.stdout).toContain('Analysis incomplete');
    expect(humanDoctor.stdout).toContain('contract compliance is not verified');
    expect(humanDoctor.stdout).not.toContain('ENFORCE');
    expect(humanDoctor.stdout).not.toContain('None — the code matches the contract');
    expect(humanDoctor.stdout).not.toContain('Healthy — nothing to do');
  });

  it('returns a failing exit for a strict parse-incomplete plan', () => {
    const root = temporaryRoot('ark-z02-parse-plan-strict-');
    writeProject(root, 'export const broken = ;\n');

    const result = runCheck(CHECK, root, ['--plan', '--strict-merge']);
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: false,
      plan: { completeness: 'partial', goal: { met: false } },
    });
  });

  it('fails a strict-merge verdict when governed parsing is incomplete', () => {
    const root = temporaryRoot('ark-z02-parse-strict-');
    writeProject(root, 'export const broken = ;\n');

    const result = runCheck(CHECK, root, ['--strict-merge']);
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      completeness: 'partial',
      ok: false,
    });
  });

  it('exposes one stable CI gate for the complete packed matrix', () => {
    const workflow = fs.readFileSync(path.join(REPO, '.github/workflows/ci.yml'), 'utf8');
    const action = fs.readFileSync(
      path.join(REPO, '.github/actions/require-scheduled/action.yml'),
      'utf8'
    );
    expect(workflow).toContain('ts-compat-gate:');
    expect(workflow).toContain('name: TypeScript compatibility gate');
    expect(workflow).toContain('ts-compat');
    expect(workflow).toContain('matrix_result: ${{ needs.ts-compat.result }}');
    expect(workflow).toContain('scheduled: ${{ needs.ci-profile.outputs.run_packed }}');
    // Gate still requires success when the packed matrix is scheduled; intentional
    // docs-only skips use explicit scheduled=false only (empty fails closed).
    expect(action).toContain('test "$MATRIX_RESULT" = success');
    expect(action).toContain('SCHEDULED" = "false"');
    expect(action).toContain('missing/invalid schedule flag');
    expect(action).toContain('ci-profile did not succeed');
  });

  it('exposes one stable CI gate for the Node, portability, and onboarding matrices', () => {
    const workflow = fs.readFileSync(path.join(REPO, '.github/workflows/ci.yml'), 'utf8');
    const start = workflow.indexOf('  test-matrix-gate:');
    expect(start).toBeGreaterThan(0);
    const next = workflow.slice(start + 1).search(/\n {2}[a-z][a-z0-9-]*:\n/);
    const job = workflow.slice(start, next < 0 ? undefined : start + 1 + next);
    expect(job).toContain('name: Test matrix gate');
    expect(job).toContain('if: ${{ always() }}');
    expect(job).toContain(
      'needs: [ci-profile, node-compat, workspace-portability, onboarding-matrix]'
    );
    for (const needed of ['node-compat', 'workspace-portability', 'onboarding-matrix']) {
      expect(job).toContain(`\${{ needs.${needed}.result }}`);
    }
    // Failed/cancelled cells always fail; only explicit false profile outputs are
    // intentional skips (empty/unset fails closed).
    expect(job).toContain('failure | cancelled)');
    expect(job).toContain('false/false) RUN_CODE_MATRICES=true');
    expect(job).toContain('docs_only/hygiene missing/invalid');
    expect(job).toContain('run_onboarding missing/invalid');
    expect(job).toContain('ci-profile did not succeed');
    // The header lists the required status checks, including the new gate.
    expect(workflow.slice(0, workflow.indexOf('\non:'))).toContain('Test matrix gate');
  });
});
