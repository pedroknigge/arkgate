import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  hasArkAgentsContract,
  hasArkMcpRegistration,
  hasArkWorkflow,
  missingGates,
} from '../../../bin/lib/gate-files.mjs';
import {
  coverageJson,
  pinArkgate,
  runArkCheck,
  runArkInit,
  runInit,
  runInstallAgentGates,
  TWO_LAYER_CONFIG,
} from '../../helpers/arkCheckCli';
describe('ark-check --plan (co-pilot Phase F — work classifier)', () => {
  function mixedViolationProject() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-plan-'));
    fs.mkdirSync(path.join(root, 'src/ui'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/data'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [
          { name: 'UI', patterns: ['src/ui/**'] },
          { name: 'Data', patterns: ['src/data/**'] },
          { name: 'DomainModel', patterns: ['src/domain/**'], forbiddenGlobals: ['process'] },
        ],
        rules: [{ from: 'UI', to: 'Data', allowed: false }],
      })
    );
    fs.writeFileSync(path.join(root, 'src/data/x.ts'), 'export const q = 1;\nexport type Row = { id: string };\n');
    fs.writeFileSync(path.join(root, 'src/ui/a.ts'), "import type { Row } from '../data/x';\nexport type R = Row;\n");
    fs.writeFileSync(path.join(root, 'src/ui/b.ts'), "import { q } from '../data/x';\nexport const z = q;\n");
    fs.writeFileSync(path.join(root, 'src/domain/d.ts'), 'export const p = process.env.X;\n');
    return root;
  }

  function runPlanJson(root: string) {
    const raw = execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--config', 'ark.config.json', '--plan', '--json'],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    return JSON.parse(raw) as {
      plan: {
        goal: { met: boolean; activeViolations: number; autoApplicable: number; needsDecision: number };
        counts: { mechanicalSafe: number; judgment: number; deferred: number };
        steps: Array<{ class: string; ruleId: string; confidence: number; rationale: string }>;
      };
    };
  }

  it('classifies a type-only import as mechanical-safe and value/global as judgment', () => {
    const { plan } = runPlanJson(mixedViolationProject());
    expect(plan.goal.activeViolations).toBe(3);
    expect(plan.goal.met).toBe(false);
    expect(plan.counts.mechanicalSafe).toBe(1);
    expect(plan.counts.judgment).toBe(2);
    // The one auto-applicable step is the type-only import move.
    const auto = plan.steps.filter((s) => s.class === 'mechanical-safe');
    expect(auto).toHaveLength(1);
    expect(auto[0].ruleId).toBe('LAYER_IMPORT_VIOLATION');
    // Every step carries a confidence and a rationale.
    expect(plan.steps.every((s) => s.confidence > 0 && s.rationale.length > 0)).toBe(true);
    // Order: value edges first (runtime coupling), then type-only placement debt;
    // within each bucket mechanical-safe → judgment → deferred.
    expect(plan.steps.find((s) => s.typeOnly)?.class).toBe('mechanical-safe');
    expect(plan.steps.filter((s) => !s.typeOnly).every((s) => s.class === 'judgment')).toBe(true);
  });

  it('is report-only (exit 0) and changes no files', () => {
    const root = mixedViolationProject();
    const before = fs.readFileSync(path.join(root, 'src/ui/a.ts'), 'utf8');
    let status = 0;
    let out = '';
    try {
      out = execFileSync(
        'node',
        [path.resolve('bin/ark-check.mjs'), '--root', root, '--config', 'ark.config.json', '--plan'],
        { encoding: 'utf8', stdio: 'pipe' }
      );
    } catch (error) {
      const e = error as { status: number; stdout: string };
      status = e.status;
      out = e.stdout ?? '';
    }
    expect(status).toBe(0);
    expect(out).toContain('safe to auto-apply');
    expect(out).toContain('Plan only — no files changed');
    expect(fs.readFileSync(path.join(root, 'src/ui/a.ts'), 'utf8')).toBe(before);
  });

  it('classifier precision: a labeled corpus classifies correctly with zero false mechanical-safe', () => {
    // Phase J + P0 + R6: labeled corpus. Classifier must (a) match every label and
    // (b) NEVER mark judgment cases mechanical-safe. Safe surface:
    //   - type-only import/export edges
    //   - value-syntax import of a module that exports only types (targetTypeOnlyExports)
    //   - value-syntax named import of type-only exports from a mixed module (namedBindingsTypeOnly)
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-precision-'));
    fs.mkdirSync(path.join(root, 'src/ui'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/data'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [
          { name: 'UI', patterns: ['src/ui/**'] },
          { name: 'Data', patterns: ['src/data/**'] },
          { name: 'DomainModel', patterns: ['src/domain/**'], forbiddenGlobals: ['process'] },
        ],
        rules: [{ from: 'UI', to: 'Data', allowed: false }],
      })
    );
    // Mixed value+type module — value import of `q` must stay judgment.
    fs.writeFileSync(
      path.join(root, 'src/data/x.ts'),
      'export const q = 1;\nexport type Row = { id: string };\n'
    );
    // Pure type module — value-syntax import is still mechanical-safe (targetTypeOnlyExports).
    fs.writeFileSync(
      path.join(root, 'src/data/types-only.ts'),
      'export type Id = string;\nexport interface Item { n: number }\n'
    );
    // mechanical-safe (1): type-only import across a denied edge
    fs.writeFileSync(
      path.join(root, 'src/ui/type.ts'),
      "import type { Row } from '../data/x';\nexport type R = Row;\n"
    );
    // mechanical-safe (2): value-syntax import of pure-type module
    fs.writeFileSync(
      path.join(root, 'src/ui/type-target.ts'),
      "import { Id } from '../data/types-only';\nexport type T = Id;\n"
    );
    // mechanical-safe (3 / R6): value-syntax named import of a type-only export from mixed module
    fs.writeFileSync(
      path.join(root, 'src/ui/mixed-type-name.ts'),
      "import { Row } from '../data/x';\nexport function label(row: Row): string {\n  return row.id;\n}\n"
    );
    // judgment: type name from a module with top-level side effects — import type would skip boot
    fs.writeFileSync(
      path.join(root, 'src/data/types-with-side-effect.ts'),
      "console.log('boot');\nexport type Side = string;\n"
    );
    fs.writeFileSync(
      path.join(root, 'src/ui/side-effect-target.ts'),
      "import { Side } from '../data/types-with-side-effect';\nexport type S = Side;\n"
    );
    // judgment: impure value-export initializer (not just expression statements)
    fs.writeFileSync(
      path.join(root, 'src/data/with-init-effect.ts'),
      "export const db = console.log('connect');\nexport type Row = { id: string };\n"
    );
    fs.writeFileSync(
      path.join(root, 'src/ui/init-effect-target.ts'),
      "import { Row } from '../data/with-init-effect';\nexport function f(r: Row) {\n  return r.id;\n}\n"
    );
    // judgment: non-exported impure initializer still runs on module load
    fs.writeFileSync(
      path.join(root, 'src/data/with-local-init-effect.ts'),
      "const boot = console.log('boot');\nexport type LocalRow = { id: string };\nexport const k = 1;\n"
    );
    fs.writeFileSync(
      path.join(root, 'src/ui/local-init-effect-target.ts'),
      "import { LocalRow } from '../data/with-local-init-effect';\nexport function g(r: LocalRow) {\n  return r.id;\n}\n"
    );
    // judgment: require() of pure-type module (runtime load — never auto)
    fs.writeFileSync(
      path.join(root, 'src/ui/require-type.ts'),
      "const m = require('../data/types-only');\nexport type Rq = typeof m;\n"
    );
    // judgment: dynamic import() of pure-type module
    fs.writeFileSync(
      path.join(root, 'src/ui/dynamic-type.ts'),
      "export async function load() {\n  const m = await import('../data/types-only');\n  return m;\n}\n"
    );
    // judgment: value import of a value export across a denied edge
    fs.writeFileSync(path.join(root, 'src/ui/value.ts'), "import { q } from '../data/x';\nexport const z = q;\n");
    // judgment: mixed import that includes a value binding (must NOT be auto even if types present)
    fs.writeFileSync(
      path.join(root, 'src/ui/mixed-value.ts'),
      "import { Row, q } from '../data/x';\nexport const z = q;\nexport type R = Row;\n"
    );
    // judgment (R6 dual-space): export type Foo + export const Foo — import { Foo } used as value
    // must NEVER be mechanical-safe (converting to import type would drop the runtime binding).
    fs.writeFileSync(
      path.join(root, 'src/data/dual-space.ts'),
      "export type Foo = string;\nexport const Foo = 'runtime';\n"
    );
    fs.writeFileSync(
      path.join(root, 'src/ui/dual-space-value.ts'),
      "import { Foo } from '../data/dual-space';\nexport const v = Foo;\n"
    );
    // judgment: forbidden ambient global in a pure layer
    fs.writeFileSync(path.join(root, 'src/domain/global.ts'), 'export const p = process.env.X;\n');
    // judgment: circular dependency
    fs.writeFileSync(path.join(root, 'src/domain/a.ts'), "import { b } from './b';\nexport const a = b;\n");
    fs.writeFileSync(path.join(root, 'src/domain/b.ts'), "import { a } from './a';\nexport const b = a;\n");

    const { plan } = runPlanJson(root);
    // Invariant: every mechanical-safe step is a type-surface LAYER_IMPORT_VIOLATION only.
    for (const step of plan.steps.filter((s) => s.class === 'mechanical-safe')) {
      expect(step.ruleId).toBe('LAYER_IMPORT_VIOLATION');
      const s = step as {
        typeOnly?: boolean;
        targetTypeOnlyExports?: boolean;
        namedBindingsTypeOnly?: boolean;
        edgeKind?: string;
      };
      expect(Boolean(s.typeOnly || s.targetTypeOnlyExports || s.namedBindingsTypeOnly)).toBe(true);
      // never auto-class runtime module loads
      expect(s.edgeKind === 'require' || s.edgeKind === 'dynamic-import').toBe(false);
    }
    // Value, mixed value+type, dual-space, side-effect targets, require, dynamic, global, cycle — never auto.
    const judgmentFiles = plan.steps
      .filter((s) => s.class === 'judgment')
      .map((s) => (s as { file?: string }).file);
    expect(judgmentFiles).toContain('src/ui/value.ts');
    expect(judgmentFiles).toContain('src/ui/mixed-value.ts');
    expect(judgmentFiles).toContain('src/ui/dual-space-value.ts');
    expect(judgmentFiles).toContain('src/ui/side-effect-target.ts');
    expect(judgmentFiles).toContain('src/ui/init-effect-target.ts');
    expect(judgmentFiles).toContain('src/ui/local-init-effect-target.ts');
    expect(judgmentFiles).toContain('src/ui/require-type.ts');
    expect(judgmentFiles).toContain('src/ui/dynamic-type.ts');
    expect(judgmentFiles).toContain('src/domain/global.ts');
    const judgmentRules = plan.steps.filter((s) => s.class === 'judgment').map((s) => s.ruleId);
    expect(judgmentRules).toContain('FORBIDDEN_GLOBAL');
    expect(judgmentRules).toContain('CIRCULAR_DEPENDENCY');
    expect(judgmentRules).toContain('LAYER_IMPORT_VIOLATION');
    // Three auto-applicable steps (import type file, pure-type target, mixed type name).
    expect(plan.counts.mechanicalSafe).toBe(3);
    const autoFiles = plan.steps
      .filter((s) => s.class === 'mechanical-safe')
      .map((s) => (s as { file?: string }).file)
      .sort();
    expect(autoFiles).toEqual(
      ['src/ui/mixed-type-name.ts', 'src/ui/type-target.ts', 'src/ui/type.ts'].sort()
    );
    const pureFileStep = plan.steps.find(
      (s) => (s as { file?: string }).file === 'src/ui/type.ts' && s.class === 'mechanical-safe'
    ) as { remediationKind?: string; sourcePureTypeModule?: boolean };
    expect(pureFileStep?.sourcePureTypeModule).toBe(true);
    expect(pureFileStep?.remediationKind).toBe('pure-type-file-relocate');
    const typeTarget = plan.steps.find(
      (s) => (s as { file?: string }).file === 'src/ui/type-target.ts'
    ) as { remediationKind?: string };
    expect(typeTarget?.remediationKind).toBe('import-type-from-pure-type-module');
    const mixedType = plan.steps.find(
      (s) => (s as { file?: string }).file === 'src/ui/mixed-type-name.ts'
    ) as { remediationKind?: string; namedBindingsTypeOnly?: boolean };
    expect(mixedType?.namedBindingsTypeOnly).toBe(true);
    expect(mixedType?.remediationKind).toBe('import-type-of-type-exports');
  });

  it('classifyRemediation pure unit: only type-surface layer imports are mechanical-safe', async () => {
    const { classifyRemediation } = await import('../../../bin/ark-shared.mjs');
    expect(classifyRemediation({ ruleId: 'LAYER_IMPORT_VIOLATION', typeOnly: true }).class).toBe(
      'mechanical-safe'
    );
    const pureFile = classifyRemediation({
      ruleId: 'LAYER_IMPORT_VIOLATION',
      typeOnly: true,
      sourcePureTypeModule: true,
    });
    expect(pureFile.class).toBe('mechanical-safe');
    expect(pureFile.remediationKind).toBe('pure-type-file-relocate');
    expect(
      classifyRemediation({ ruleId: 'LAYER_IMPORT_VIOLATION', targetTypeOnlyExports: true }).class
    ).toBe('mechanical-safe');
    // Defense-in-depth: even if flag leaked, require/dynamic stay judgment
    expect(
      classifyRemediation({
        ruleId: 'LAYER_IMPORT_VIOLATION',
        targetTypeOnlyExports: true,
        edgeKind: 'require',
      }).class
    ).toBe('judgment');
    expect(
      classifyRemediation({
        ruleId: 'LAYER_IMPORT_VIOLATION',
        targetTypeOnlyExports: true,
        edgeKind: 'dynamic-import',
      }).class
    ).toBe('judgment');
    expect(classifyRemediation({ ruleId: 'LAYER_IMPORT_VIOLATION' }).class).toBe('judgment');
    expect(classifyRemediation({ ruleId: 'FORBIDDEN_GLOBAL' }).class).toBe('judgment');
    expect(classifyRemediation({ ruleId: 'CIRCULAR_DEPENDENCY' }).class).toBe('judgment');
    expect(classifyRemediation({ ruleId: 'UNKNOWN_RULE' }).class).toBe('judgment');
    expect(classifyRemediation({}).class).toBe('deferred');
  });

  it('reports a clean goal when there are no violations', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-plan-clean-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({ include: ['src'], layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }], rules: [] })
    );
    fs.writeFileSync(path.join(root, 'src/domain/d.ts'), 'export const ok = 1;\n');
    const { plan } = runPlanJson(root);
    expect(plan.goal.activeViolations).toBe(0);
    expect(plan.goal.met).toBe(true);
    expect(plan.steps).toHaveLength(0);
  });

  it('does not mark goal.met when include matches zero source files (empty-scope false green)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-plan-empty-'));
    fs.mkdirSync(path.join(root, 'apps/web/src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'apps/web/src/page.ts'), 'export const p = 1;\n');
    // Contract looks only at src/ — monorepo code lives under apps/ → 0 files in scope.
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [{ name: 'DomainModel', patterns: ['src/**'] }],
        rules: [],
      })
    );
    const parsed = runPlanJson(root);
    expect(parsed.plan.goal.totalFiles).toBe(0);
    expect(parsed.plan.goal.emptyScope).toBe(true);
    expect(parsed.plan.goal.met).toBe(false);
    expect(parsed.ok).toBe(false);
    expect(parsed.plan.goal.statement).toMatch(/No source files matched|checks nothing/i);
  });

  it('does not mark goal.met when zero violations but governed coverage is low (false-green)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-plan-lowgov-'));
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    // Contract only matches domain/**, but files live flat under src/ → 0% governed.
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }],
        rules: [],
      })
    );
    fs.writeFileSync(path.join(root, 'src/app.service.ts'), 'export const x = 1;\n');
    const parsed = runPlanJson(root);
    expect(parsed.plan.goal.activeViolations).toBe(0);
    expect(parsed.plan.goal.governedPercent).toBe(0);
    expect(parsed.plan.goal.met).toBe(false);
    expect(parsed.ok).toBe(false);
    expect(parsed.plan.goal.statement).toMatch(/governs only 0%/i);
  });
});

describe('framework layout overlays (Nest / Next)', () => {
  it('Nest flat starter: hexagonal preset + overlay governs controller/service/module/main', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-nest-overlay-'));
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        name: 'nest-app',
        dependencies: { '@nestjs/common': '^11', '@nestjs/core': '^11' },
      })
    );
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/app.controller.ts'), 'export class AppController {}\n');
    fs.writeFileSync(path.join(root, 'src/app.service.ts'), 'export class AppService {}\n');
    fs.writeFileSync(path.join(root, 'src/app.module.ts'), 'export class AppModule {}\n');
    fs.writeFileSync(path.join(root, 'src/main.ts'), 'export async function bootstrap() {}\n');

    execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--init', '--preset', 'hexagonal', '--force'],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    const config = JSON.parse(fs.readFileSync(path.join(root, 'ark.config.json'), 'utf8'));
    expect(config.frameworkOverlay).toMatch(/nestjs/);
    const cov = JSON.parse(
      execFileSync(
        'node',
        [path.resolve('bin/ark-check.mjs'), '--root', root, '--config', 'ark.config.json', '--coverage', '--json'],
        { encoding: 'utf8' }
      )
    );
    expect(cov.coverage.governed.percent).toBeGreaterThanOrEqual(75);
  });

  it('Next app router files are classified under presentation after layered init', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-next-overlay-'));
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name: 'next-app', dependencies: { next: '14.0.0', react: '18.0.0' } })
    );
    fs.mkdirSync(path.join(root, 'src/app'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/components'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/app/page.tsx'), 'export default function Page() { return null }\n');
    fs.writeFileSync(path.join(root, 'src/components/Button.tsx'), 'export const Button = () => null\n');

    execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--init', '--preset', 'layered', '--force'],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    const cov = JSON.parse(
      execFileSync(
        'node',
        [path.resolve('bin/ark-check.mjs'), '--root', root, '--config', 'ark.config.json', '--coverage', '--json'],
        { encoding: 'utf8' }
      )
    );
    expect(cov.coverage.governed.percent).toBeGreaterThanOrEqual(50);
  });

  it('Next src/core application bag is governed (not left unclassified)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-next-core-'));
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name: 'next-core-app', dependencies: { next: '15.0.0', react: '19.0.0' } })
    );
    fs.mkdirSync(path.join(root, 'src/app'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/core/api'), { recursive: true });
    fs.mkdirSync(path.join(root, 'public/demo'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/app/page.tsx'), 'export default function Page() { return null }\n');
    fs.writeFileSync(path.join(root, 'src/core/api/client.ts'), 'export const api = {}\n');
    fs.writeFileSync(path.join(root, 'public/demo/script.js'), 'console.log(1)\n');
    fs.writeFileSync(path.join(root, 'next.config.js'), 'module.exports = {}\n');

    execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--init', '--preset', 'layered', '--force'],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    const config = JSON.parse(fs.readFileSync(path.join(root, 'ark.config.json'), 'utf8'));
    expect(config.frameworkOverlay).toMatch(/next/);
    const appLayer = config.layers.find((l: { name: string }) => l.name === 'ApplicationOrchestration');
    expect(appLayer?.patterns?.some((p: string) => p.includes('core'))).toBe(true);
    const cov = JSON.parse(
      execFileSync(
        'node',
        [path.resolve('bin/ark-check.mjs'), '--root', root, '--config', 'ark.config.json', '--coverage', '--json'],
        { encoding: 'utf8' }
      )
    );
    // page + core/api governed; public demo + next.config excluded from scope noise
    expect(cov.coverage.governed.percent).toBeGreaterThanOrEqual(90);
    const appFiles = cov.coverage.layers.find((l: { name: string }) => l.name === 'ApplicationOrchestration')?.files ?? 0;
    expect(appFiles).toBeGreaterThanOrEqual(1);
  });

  it('frontend monorepo: frontend/src/core + types.ts is Application not Domain', () => {
    // Real host shape: root package is arkgate-only (no next); Next lives under frontend/.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-df-mono-'));
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name: 'frontend-monorepo-like', private: true, dependencies: {} })
    );
    fs.mkdirSync(path.join(root, 'frontend/src/app'), { recursive: true });
    fs.mkdirSync(path.join(root, 'frontend/src/core/threads'), { recursive: true });
    fs.mkdirSync(path.join(root, 'frontend/src/components'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'frontend/package.json'),
      JSON.stringify({ name: 'frontend', dependencies: { next: '15.0.0', react: '19.0.0' } })
    );
    fs.writeFileSync(path.join(root, 'frontend/src/app/page.tsx'), 'export default function Page() { return null }\n');
    fs.writeFileSync(
      path.join(root, 'frontend/src/core/threads/types.ts'),
      'export type Goal = { objective: string };\n'
    );
    fs.writeFileSync(path.join(root, 'frontend/src/core/threads/api.ts'), 'export const list = () => [];\n');
    fs.writeFileSync(path.join(root, 'frontend/src/components/Box.tsx'), 'export const Box = () => null;\n');

    execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--init', '--preset', 'monorepo', '--force'],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    const config = JSON.parse(fs.readFileSync(path.join(root, 'ark.config.json'), 'utf8'));
    // Next overlay must fire from frontend/package.json next, not root deps
    expect(config.frameworkOverlay).toMatch(/next/);
    const appLayer = config.layers.find((l: { name: string }) => l.name === 'ApplicationOrchestration');
    expect(appLayer?.patterns?.some((p: string) => p.includes('core'))).toBe(true);
    const domain = config.layers.find((l: { name: string }) => l.name === 'DomainModel');
    expect(domain?.patterns?.some((p: string) => p === '**/types.ts')).toBeFalsy();

    const cov = JSON.parse(
      execFileSync(
        'node',
        [path.resolve('bin/ark-check.mjs'), '--root', root, '--config', 'ark.config.json', '--coverage', '--json'],
        { encoding: 'utf8' }
      )
    );
    expect(cov.coverage.governed.percent).toBeGreaterThanOrEqual(80);
    // core/threads/{types,api}.ts must be Application (core bag), not ungoverned / Domain
    const domainFiles = cov.coverage.layers.find((l: { name: string }) => l.name === 'DomainModel')?.files ?? 0;
    const appFiles = cov.coverage.layers.find((l: { name: string }) => l.name === 'ApplicationOrchestration')?.files ?? 0;
    expect(appFiles).toBeGreaterThanOrEqual(2);
    expect(domainFiles).toBe(0);
    expect(cov.coverage.unclassified?.count ?? 0).toBe(0);

    // Non-optional layer with a dead glob (monorepo presets ship many of these once optional is cleared):
    // must not fail --strict-config solely on CONFIG_LAYER_PATTERN_NO_MATCHES.
    config.layers = config.layers.map((l: { name: string; optional?: boolean; patterns?: string[] }) => {
      if (l.name === 'PresentationAdapters') {
        return {
          ...l,
          optional: false,
          patterns: [...(l.patterns || []), 'src/unused-layouts/**', 'unused-app/**'],
        };
      }
      if (l.name === 'ApplicationOrchestration' || l.name === 'DomainModel') {
        return { ...l, optional: false };
      }
      return l;
    });
    fs.writeFileSync(path.join(root, 'ark.config.json'), JSON.stringify(config, null, 2));

    const strict = execFileSync(
      'node',
      [
        path.resolve('bin/ark-check.mjs'),
        '--root',
        root,
        '--config',
        'ark.config.json',
        '--strict-config',
        '--json',
      ],
      { encoding: 'utf8' }
    );
    const strictJson = JSON.parse(strict);
    expect(strictJson.ok).toBe(true);
    const patternNoise = (strictJson.warnings || []).filter(
      (w: { ruleId?: string; failsStrict?: boolean }) => w.ruleId === 'CONFIG_LAYER_PATTERN_NO_MATCHES'
    );
    expect(patternNoise.length).toBeGreaterThan(0);
    expect(patternNoise.every((w: { failsStrict?: boolean }) => w.failsStrict === false)).toBe(true);
  });

  it('update-baseline with zero violations removes empty baseline file', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-baseline-empty-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/domain/a.ts'), 'export const a = 1;\n');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [{ name: 'DomainModel', patterns: ['src/domain/**'], optional: false }],
        rules: [],
      })
    );
    fs.writeFileSync(path.join(root, '.ark-baseline.json'), JSON.stringify({ version: 1, keys: [] }));
    execFileSync(
      'node',
      [
        path.resolve('bin/ark-check.mjs'),
        '--root',
        root,
        '--config',
        'ark.config.json',
        '--update-baseline',
        '--contract-session',
      ],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    expect(fs.existsSync(path.join(root, '.ark-baseline.json'))).toBe(false);
  });
});

describe('ark-check layer exclude', () => {
  // A broad domain glob that also carves out framework internals via `exclude`.
  const CONFIG = JSON.stringify({
    include: ['src'],
    layers: [
      {
        name: 'DomainModel',
        patterns: ['src/**/domain/**'],
        exclude: ['**/kernel/**'],
        intentPrefixes: ['Domain.'],
        forbiddenGlobals: ['process'],
      },
    ],
    rules: [],
  });

  function project() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-exclude-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/kernel/domain'), { recursive: true });
    fs.writeFileSync(path.join(root, 'ark.config.json'), CONFIG);
    // Real app domain code reaching for `process` is a genuine violation.
    fs.writeFileSync(path.join(root, 'src/domain/order.ts'), 'export const x = process.env.A;\n');
    // Framework internals under kernel/domain also touch `process`, but are excluded.
    fs.writeFileSync(
      path.join(root, 'src/kernel/domain/wiring.ts'),
      'export const p = process.env.B;\n'
    );
    return root;
  }

  it('excludes a carved-out subtree from the layer, its rules, and forbiddenGlobals', () => {
    const root = project();
    const result = runArkCheck(root) as unknown as {
      ok: boolean;
      violations: Array<{ ruleId: string; file: string }>;
    };
    const globals = result.violations.filter((v) => v.ruleId === 'FORBIDDEN_GLOBAL');
    // Only the genuine app-domain file is flagged; the excluded kernel file is not.
    expect(globals.map((v) => v.file)).toEqual(['src/domain/order.ts']);
  });

  it('reports the excluded file as ungoverned in coverage (not classified into the layer)', () => {
    const root = project();
    const raw = execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--coverage', '--json'],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    const { coverage } = JSON.parse(raw) as {
      coverage: {
        unclassified: { files: string[] };
        layers: Array<{ name: string; files: number }>;
      };
    };
    expect(coverage.unclassified.files).toContain('src/kernel/domain/wiring.ts');
    expect(coverage.layers.find((l) => l.name === 'DomainModel')?.files).toBe(1);
  });
});

describe('ark-check overlapping-glob layer resolution', () => {
  it('classifies a file by the most specific pattern regardless of layer order', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-facade-'));
    fs.mkdirSync(path.join(root, 'src/app'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/kernel/app'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/kernel/internal'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/kernel/app/surface.ts'), 'export const s = 1;');
    fs.writeFileSync(path.join(root, 'src/kernel/internal/guts.ts'), 'export const g = 1;');
    // Catch-all KernelInternal declared BEFORE the specific KernelApi — the facade must
    // still win: a facade split can't depend on the author ordering layers correctly.
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [
          { name: 'AppOrchestration', patterns: ['src/app/**'] },
          { name: 'KernelInternal', patterns: ['src/kernel/**'] },
          { name: 'KernelApi', patterns: ['src/kernel/app/**'] },
        ],
        rules: [{ from: 'AppOrchestration', to: 'KernelInternal', allowed: false }],
      })
    );
    fs.writeFileSync(
      path.join(root, 'src/app/uses-surface.ts'),
      "import { s } from '../kernel/app/surface';\nexport const r = s;\n"
    );
    fs.writeFileSync(
      path.join(root, 'src/app/uses-guts.ts'),
      "import { g } from '../kernel/internal/guts';\nexport const r2 = g;\n"
    );
    const result = runArkCheck(root);
    // Only the internals reach-around violates; importing the surface is allowed even
    // though KernelApi is declared last.
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0].file).toBe('src/app/uses-guts.ts');
    const cov: any = coverageJson(root);
    const byName = Object.fromEntries(cov.coverage.layers.map((l: any) => [l.name, l.files]));
    expect(byName.KernelApi).toBe(1);
    expect(byName.KernelInternal).toBe(1);
  });

  it('warns when two layers match a file at equal specificity (ambiguous order-dependence)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-ambig-'));
    fs.mkdirSync(path.join(root, 'src/shared'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/shared/x.ts'), 'export const x = 1;');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [
          { name: 'A', patterns: ['src/shared/**'] },
          { name: 'B', patterns: ['src/shared/**'] },
        ],
        rules: [],
      })
    );
    const result = runArkCheck(root);
    expect(result.warnings.map((w: { ruleId: string }) => w.ruleId)).toContain(
      'CONFIG_AMBIGUOUS_LAYERS'
    );
  });
});

