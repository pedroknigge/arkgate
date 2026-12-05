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
describe('ark-check include accepts single files', () => {
  const FILE_INCLUDE_LAYERS = [
    { name: 'PresentationAdapters', patterns: ['middleware.ts'], intentPrefixes: ['Presentation.'] },
    { name: 'PersistenceAdapters', patterns: ['lib/**'], intentPrefixes: ['Adapter.Persistence.'] },
  ];
  const FILE_INCLUDE_RULES = [
    { from: 'PresentationAdapters', to: 'PersistenceAdapters', allowed: false },
  ];

  function seed(root: string, include: string[]) {
    fs.mkdirSync(path.join(root, 'lib'), { recursive: true });
    fs.writeFileSync(path.join(root, 'lib/svc.ts'), 'export const a = 1;\n');
    // A root-level file (like Next.js middleware.ts) that imports a denied layer.
    fs.writeFileSync(
      path.join(root, 'middleware.ts'),
      "import { a } from './lib/svc';\nexport const ref = a;\n"
    );
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({ include, layers: FILE_INCLUDE_LAYERS, rules: FILE_INCLUDE_RULES })
    );
  }

  it('governs a root-level file listed in include (no ENOTDIR crash)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-include-file-'));
    seed(root, ['lib', 'middleware.ts']);

    const result = runArkCheck(root, ['--strict-config']) as {
      ok: boolean;
      violations: Array<{ ruleId: string; file?: string }>;
    };
    // The file was scanned: its cross-layer reference is caught (previously the
    // bare file path threw "ENOTDIR: not a directory, scandir .../middleware.ts").
    expect(result.violations.some((v) => v.file?.includes('middleware.ts'))).toBe(true);
  });

  it('does not scan the root file when it is not in include', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-include-file-off-'));
    seed(root, ['lib']);

    const result = runArkCheck(root, ['--strict-config']) as {
      violations: Array<{ file?: string }>;
    };
    expect(result.violations.some((v) => v.file?.includes('middleware.ts'))).toBe(false);
  });
});

describe('ark-check skill-gap advisory', () => {
  function runRaw(root: string) {
    let output = '';
    try {
      output = execFileSync(
        'node',
        [path.resolve('bin/ark-check.mjs'), '--root', root, '--json'],
        { encoding: 'utf8', stdio: 'pipe' }
      );
    } catch (error) {
      output = (error as { stdout: string }).stdout;
    }
    return JSON.parse(output) as {
      skillGaps?: Array<{ tool: string; missing: number; stale: number }>;
    };
  }

  function seedProject(root: string) {
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/domain/order.ts'), 'export const a = 1;\n');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({ include: ['src'], layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }], rules: [] })
    );
  }

  function installSkills(root: string) {
    execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--install-agent-gates', '--root', root, '--tools', 'claude'],
      { encoding: 'utf8', stdio: 'pipe' }
    );
  }

  it('reports missing /ark-* skills for a gated project that lacks them', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-skillgap-'));
    seedProject(root);
    fs.writeFileSync(path.join(root, 'AGENTS.md'), 'ark contract\n'); // adopted gates
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true }); // tool detected, no skills

    const result = runRaw(root);
    expect(result.skillGaps?.some((g) => g.tool === 'claude' && g.missing > 0)).toBe(true);
  });

  it('stays silent once the skills are installed', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-skillgap-ok-'));
    seedProject(root);
    installSkills(root);
    const result = runRaw(root);
    expect(result.skillGaps).toBeUndefined();
  });

  it('stamps installed skills with the package version', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-skill-stamp-'));
    seedProject(root);
    installSkills(root);
    const version = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')).version;
    const skill = fs.readFileSync(path.join(root, '.claude/skills/ark-coverage/SKILL.md'), 'utf8');
    expect(skill).toContain(`arkVersion: ${version}`);
  });

  it('does not flag skills whose body matches the package template when only the stamp lags', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-skill-stale-'));
    seedProject(root);
    installSkills(root);
    // Version header alone lags — content identity still matches package template.
    const skillPath = path.join(root, '.claude/skills/ark-coverage/SKILL.md');
    const downgraded = fs
      .readFileSync(skillPath, 'utf8')
      .replace(/^arkVersion:.*$/m, 'arkVersion: 1.0.0');
    fs.writeFileSync(skillPath, downgraded);

    const result = runRaw(root);
    const claude = result.skillGaps?.find((g) => g.tool === 'claude');
    expect(claude?.stale ?? 0).toBe(0);
    expect(claude?.missing ?? 0).toBe(0);
  });

  it('does not flag unstamped skills whose body still matches the package template', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-skill-unstamped-'));
    seedProject(root);
    installSkills(root);
    const skillPath = path.join(root, '.claude/skills/ark-coverage/SKILL.md');
    const unstamped = fs.readFileSync(skillPath, 'utf8').replace(/^arkVersion:.*\n/m, '');
    fs.writeFileSync(skillPath, unstamped);

    const result = runRaw(root);
    expect(result.skillGaps?.find((g) => g.tool === 'claude')?.stale ?? 0).toBe(0);
  });

  it('flags skills whose body diverged from the package template with an old stamp', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-skill-body-stale-'));
    seedProject(root);
    installSkills(root);
    const skillPath = path.join(root, '.claude/skills/ark-coverage/SKILL.md');
    const bodyChanged = fs
      .readFileSync(skillPath, 'utf8')
      .replace(/^arkVersion:.*$/m, 'arkVersion: 1.0.0')
      .replace(/\n$/, '\n\n# local drift\n');
    fs.writeFileSync(skillPath, bodyChanged);

    const result = runRaw(root);
    const claude = result.skillGaps?.find((g) => g.tool === 'claude');
    expect(claude?.stale).toBeGreaterThanOrEqual(1);
    expect(claude?.missing).toBe(0);
  });

  it('does not nag a project that never adopted agent gates (no AGENTS.md)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-skillgap-none-'));
    seedProject(root);
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    const result = runRaw(root);
    expect(result.skillGaps).toBeUndefined();
  });
});

describe('ark-check CLI', () => {
  it('prints a starter 11-layer config', () => {
    const output = execFileSync('node', [
      path.resolve('bin/ark-check.mjs'),
      '--print-config',
      'eleven-layer',
    ], { encoding: 'utf8', stdio: 'pipe' });

    const config = JSON.parse(output);
    expect(config.include).toEqual(['src']);
    expect(config.layers).toHaveLength(11);
    expect(config.layers[0]).toMatchObject({
      name: 'DomainModel',
      patterns: ['src/domain/**'],
      intentPrefixes: ['Domain.'],
      optional: true,
    });
    expect(config.rules.length).toBeGreaterThan(100);
  });

  it('does not warn when generated optional layer patterns are unused', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-generated-config-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/domain/order.ts'), 'export const ok = true;\n');
    const config = JSON.parse(execFileSync('node', [
      path.resolve('bin/ark-check.mjs'),
      '--print-config',
      'eleven-layer',
    ], { encoding: 'utf8', stdio: 'pipe' }));
    fs.writeFileSync(path.join(root, 'ark.config.json'), JSON.stringify(config));

    const result = runArkCheck(root);
    expect(result.ok).toBe(true);
    expect(result.warnings.map((w) => w.ruleId)).not.toContain(
      'CONFIG_LAYER_PATTERN_NO_MATCHES'
    );
  });

  it('detects layer import violations using TypeScript AST', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-test-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/infra'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/infra/db.ts'), 'export const db = {};');
    fs.writeFileSync(
      path.join(root, 'src/domain/order.ts'),
      "import { db } from '../infra/db';\nexport const value = 'Domain.Order.Placed';\n"
    );
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [
          { name: 'DomainModel', patterns: ['src/domain/**'], intentPrefixes: ['Domain.'] },
          { name: 'PersistenceAdapters', patterns: ['src/infra/**'], intentPrefixes: ['Adapter.Persistence.'] },
        ],
        rules: [
          { from: 'DomainModel', to: 'PersistenceAdapters', allowed: false },
        ],
      })
    );

    let output = '';
    try {
      execFileSync('node', [
        path.resolve('bin/ark-check.mjs'),
        '--root',
        root,
        '--json',
      ], { encoding: 'utf8', stdio: 'pipe' });
    } catch (error) {
      output = (error as { stdout: string }).stdout;
    }

    const result = JSON.parse(output);
    expect(result.ok).toBe(false);
    expect(result.violations[0].ruleId).toBe('LAYER_IMPORT_VIOLATION');
  });

  it('resolves tsconfig path-alias imports across layers (not just relative)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-alias-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/infra'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/infra/db.ts'), 'export const db = {};');
    // Import via a path alias — the old relative-only resolver could never see this.
    fs.writeFileSync(
      path.join(root, 'src/domain/order.ts'),
      "import { db } from '@infra/db';\nexport const value = 'Domain.Order.Placed';\n"
    );
    fs.writeFileSync(
      path.join(root, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          baseUrl: '.',
          paths: { '@infra/*': ['src/infra/*'] },
        },
      })
    );
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [
          { name: 'DomainModel', patterns: ['src/domain/**'], intentPrefixes: ['Domain.'] },
          { name: 'PersistenceAdapters', patterns: ['src/infra/**'], intentPrefixes: ['Adapter.Persistence.'] },
        ],
        rules: [{ from: 'DomainModel', to: 'PersistenceAdapters', allowed: false }],
      })
    );

    let output = '';
    try {
      execFileSync('node', [path.resolve('bin/ark-check.mjs'), '--root', root, '--json'], {
        encoding: 'utf8',
      });
    } catch (error) {
      output = (error as { stdout: string }).stdout;
    }

    const result = JSON.parse(output);
    expect(result.ok).toBe(false);
    expect(result.violations.some((v: { ruleId: string }) => v.ruleId === 'LAYER_IMPORT_VIOLATION')).toBe(
      true
    );
  });

  it('catches a cross-layer import from a NESTED subdirectory (** must match across /)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-nested-'));
    fs.mkdirSync(path.join(root, 'src/domain/order/sub'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/infra'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/infra/db.ts'), 'export const db = {};');
    fs.writeFileSync(
      path.join(root, 'src/domain/order/sub/order.ts'),
      "import { db } from '../../../infra/db';\nexport const v = db;\n"
    );
    fs.writeFileSync(path.join(root, 'ark.config.json'), TWO_LAYER_CONFIG);

    const result = runArkCheck(root);
    expect(result.ok).toBe(false);
    expect(result.violations.some((v) => v.ruleId === 'LAYER_IMPORT_VIOLATION')).toBe(true);
  });

  it('still enforces when the project root lives under a node_modules segment', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-nm-'));
    const root = path.join(base, 'node_modules', 'myproj');
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/infra'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/infra/db.ts'), 'export const db = {};');
    fs.writeFileSync(
      path.join(root, 'src/domain/order.ts'),
      "import { db } from '../infra/db';\nexport const v = db;\n"
    );
    fs.writeFileSync(path.join(root, 'ark.config.json'), TWO_LAYER_CONFIG);

    const result = runArkCheck(root);
    expect(result.ok).toBe(false);
    expect(result.violations.some((v) => v.ruleId === 'LAYER_IMPORT_VIOLATION')).toBe(true);
  });

  it('matches brace-expansion glob patterns like **/*.{ts,tsx}', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-brace-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/infra'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/infra/db.ts'), 'export const db = {};');
    fs.writeFileSync(
      path.join(root, 'src/domain/order.ts'),
      "import { db } from '../infra/db';\nexport const v = db;\n"
    );
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [
          { name: 'DomainModel', patterns: ['src/domain/**/*.{ts,tsx}'], intentPrefixes: ['Domain.'] },
          { name: 'PersistenceAdapters', patterns: ['src/infra/**'], intentPrefixes: ['Adapter.Persistence.'] },
        ],
        rules: [{ from: 'DomainModel', to: 'PersistenceAdapters', allowed: false }],
      })
    );

    const result = runArkCheck(root);
    expect(result.ok).toBe(false);
    expect(result.violations.some((v) => v.ruleId === 'LAYER_IMPORT_VIOLATION')).toBe(true);
  });

  it('does NOT false-positive on a third-party (node_modules) import under a catch-all pattern', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-vendor-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'node_modules/lodashy'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'node_modules/lodashy/package.json'),
      JSON.stringify({ name: 'lodashy', version: '1.0.0', main: 'index.js' })
    );
    fs.writeFileSync(path.join(root, 'node_modules/lodashy/index.js'), 'module.exports = {};');
    fs.writeFileSync(
      path.join(root, 'src/domain/order.ts'),
      "import x from 'lodashy';\nexport const v = x;\n"
    );
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [
          { name: 'DomainModel', patterns: ['src/domain/**'], intentPrefixes: ['Domain.'] },
          { name: 'Vendor', patterns: ['**'], intentPrefixes: [] },
        ],
        rules: [{ from: 'DomainModel', to: 'Vendor', allowed: false }],
      })
    );

    const result = runArkCheck(root);
    // A node_modules dependency must never be classified into a governed layer.
    expect(result.ok).toBe(true);
  });

  it('does NOT flag imports that resolve outside the project root', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-oor-'));
    const root = path.join(base, 'proj');
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(base, 'outside'), { recursive: true });
    fs.writeFileSync(path.join(base, 'outside/helper.ts'), 'export const h = {};');
    fs.writeFileSync(
      path.join(root, 'src/domain/order.ts'),
      "import { h } from '../../../outside/helper';\nexport const v = h;\n"
    );
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [
          { name: 'DomainModel', patterns: ['src/domain/**'], intentPrefixes: ['Domain.'] },
          { name: 'Anything', patterns: ['**'], intentPrefixes: [] },
        ],
        rules: [{ from: 'DomainModel', to: 'Anything', allowed: false }],
      })
    );

    const result = runArkCheck(root);
    // A target above --root is not part of this project and must not be classified.
    expect(result.ok).toBe(true);
  });

  it('classifies intent references via DEFAULT prefixes/rules when the config declares none', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-defpref-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'src/domain/order.ts'),
      "defineIntent('Adapter.Persistence.Save');\n"
    );
    // Layer has a file pattern but no intentPrefixes and the config has no rules — both
    // must fall back to the built-in defaults (previously the fallback silently no-op'd).
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }],
      })
    );

    const result = runArkCheck(root);
    expect(result.ok).toBe(false);
    expect(result.violations.some((v) => v.ruleId === 'LAYER_INTENT_REFERENCE_VIOLATION')).toBe(
      true
    );
  });

  it('resolves extensionless relative imports whose target is a .mts file', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-mts-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/infra'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/infra/db.mts'), 'export const db = {};');
    fs.writeFileSync(
      path.join(root, 'src/domain/order.ts'),
      "import { db } from '../infra/db';\nexport const v = db;\n"
    );
    fs.writeFileSync(path.join(root, 'ark.config.json'), TWO_LAYER_CONFIG);

    const result = runArkCheck(root);
    expect(result.ok).toBe(false);
    expect(result.violations.some((v) => v.ruleId === 'LAYER_IMPORT_VIOLATION')).toBe(true);
  });

  it('can use manifest architecture rules and prefixes when provided', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-manifest-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/infra'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/infra/db.ts'), 'export const db = {};');
    fs.writeFileSync(
      path.join(root, 'src/domain/order.ts'),
      "import { db } from '../infra/db';\ndefineIntent('Adapter.Persistence.Save');\n"
    );
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [
          { name: 'DomainModel', patterns: ['src/domain/**'] },
          { name: 'PersistenceAdapters', patterns: ['src/infra/**'] },
        ],
        rules: [],
      })
    );
    fs.writeFileSync(
      path.join(root, 'ark.manifest.json'),
      JSON.stringify({
        architecture: {
          layers: [
            { name: 'DomainModel', prefixes: ['Domain.'] },
            { name: 'PersistenceAdapters', prefixes: ['Adapter.Persistence.'] },
          ],
          rules: [
            { from: 'DomainModel', to: 'PersistenceAdapters', allowed: false },
          ],
        },
      })
    );

    const result = runArkCheck(root, ['--manifest', 'ark.manifest.json']);
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.ruleId)).toContain('LAYER_IMPORT_VIOLATION');
    expect(result.violations.map((v) => v.ruleId)).toContain('LAYER_INTENT_REFERENCE_VIOLATION');
  });

  it('detects dynamic import and require cross-layer violations', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-dynamic-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/infra'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/infra/db.ts'), 'export const db = {};');
    fs.writeFileSync(
      path.join(root, 'src/domain/order.ts'),
      [
        "const dynamicDb = await import('../infra/db');",
        "const requiredDb = require('../infra/db');",
        'export const refs = [dynamicDb, requiredDb];',
      ].join('\n')
    );
    fs.writeFileSync(path.join(root, 'ark.config.json'), TWO_LAYER_CONFIG);

    const result = runArkCheck(root);
    const layerViolations = result.violations.filter(
      (v) => v.ruleId === 'LAYER_IMPORT_VIOLATION'
    );
    expect(result.ok).toBe(false);
    expect(layerViolations).toHaveLength(2);
  });

  it('flags raw publishes and publish calls without metadata.source', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-publish-'));
    fs.mkdirSync(path.join(root, 'src/app'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'src/app/placeOrder.ts'),
      [
        "bus.publish('Domain.Order.Placed', {});",
        "bus.publish({ intent: 'Domain.Order.Placed', payload: {}, metadata: { occurredAt: 'now' } });",
        'bus.publish(OrderPlaced, { id: "o1" });',
      ].join('\n')
    );
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [
          { name: 'ApplicationOrchestration', patterns: ['src/app/**'], intentPrefixes: ['Application.'] },
          { name: 'DomainModel', patterns: ['src/domain/**'], intentPrefixes: ['Domain.'] },
        ],
        rules: [],
      })
    );

    const result = runArkCheck(root);
    expect(result.ok).toBe(false);
    expect(result.violations.filter((v) => v.ruleId === 'RAW_EVENT_PUBLISH')).toHaveLength(2);
    expect(result.violations.filter((v) => v.ruleId === 'PUBLISH_MISSING_SOURCE')).toHaveLength(3);
  });

  it('does not require Ark metadata on unrelated publish APIs', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-publish-fp-'));
    fs.mkdirSync(path.join(root, 'src/app'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'src/app/notifications.ts'),
      "pubsub.publish(topicName, { id: 'm1' });\n"
    );
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [
          { name: 'ApplicationOrchestration', patterns: ['src/app/**'], intentPrefixes: ['Application.'] },
        ],
        rules: [],
      })
    );

    const result = runArkCheck(root);
    expect(result.ok).toBe(true);
    expect(result.violations).toHaveLength(0);
  });

  it('flags publish source literals that do not match the publishing file layer', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-source-layer-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'src/domain/order.ts'),
      "bus.publish(OrderPlaced, { id: 'o1' }, { source: 'Application.PlaceOrder' });\n"
    );
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [
          { name: 'DomainModel', patterns: ['src/domain/**'], intentPrefixes: ['Domain.'] },
          { name: 'ApplicationOrchestration', patterns: ['src/app/**'], intentPrefixes: ['Application.'] },
        ],
        rules: [],
      })
    );

    const result = runArkCheck(root);
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.ruleId)).toContain('PUBLISH_SOURCE_LAYER_MISMATCH');
  });

  it('reports config warnings without failing architecture checks by default', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-config-warn-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/unmapped'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/domain/order.ts'), 'export const ok = true;\n');
    fs.writeFileSync(path.join(root, 'src/unmapped/helper.ts'), 'export const helper = true;\n');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [
          { name: 'DomainModel', patterns: ['src/domain/**'], intentPrefixes: ['Domain.'] },
        ],
        rules: [{ from: 'DomainModel', to: 'MissingLayer', allowed: false }],
      })
    );

    const result = runArkCheck(root);
    expect(result.ok).toBe(true);
    expect(result.violations).toHaveLength(0);
    expect(result.warnings.map((w) => w.ruleId)).toContain('CONFIG_UNCLASSIFIED_FILES');
    expect(result.warnings.map((w) => w.ruleId)).toContain('CONFIG_RULE_UNKNOWN_TO_LAYER');
  });

  it('can make config warnings fail with --strict-config', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-strict-config-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/domain/order.ts'), 'export const ok = true;\n');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [],
        rules: [],
      })
    );

    const result = runArkCheck(root, ['--strict-config']);
    expect(result.ok).toBe(false);
    expect(result.violations).toHaveLength(0);
    expect(result.warnings.map((w) => w.ruleId)).toContain('CONFIG_NO_LAYERS');
  });

  it('fails closed on unknown arguments instead of silently disabling strict checks', () => {
    const result = spawnSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--strcit-config', '--json'],
      { encoding: 'utf8' }
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Unknown argument: --strcit-config');
  });

  it('fails with usage guidance when a required flag value is missing', () => {
    const result = spawnSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root'],
      { encoding: 'utf8' }
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Missing value for --root');
    expect(result.stderr).not.toContain('TypeError');
  });

  it('prints an explicit failure message for strict config warnings in human output', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-strict-human-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/domain/order.ts'), 'export const ok = true;\n');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [],
        rules: [],
      })
    );

    let stderr = '';
    try {
      execFileSync('node', [
        path.resolve('bin/ark-check.mjs'),
        '--root',
        root,
        '--strict-config',
      ], { encoding: 'utf8', stdio: 'pipe' });
      expect.fail('strict config warning should fail');
    } catch (error) {
      stderr = (error as { stderr: string }).stderr;
    }

    expect(stderr).toContain('Ark check failed with');
    expect(stderr).toContain('CONFIG_NO_LAYERS');
    expect(stderr).toContain(
      'not a file — this is about the project rules, not a line you just edited'
    );
  });
});

describe('ark-check --baseline', () => {
  function violatingProject() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-baseline-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/infra'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/infra/db.ts'), 'export const db = 1;\n');
    fs.writeFileSync(
      path.join(root, 'src/domain/order.ts'),
      "import { db } from '../infra/db';\nexport const order = db;\n"
    );
    fs.writeFileSync(path.join(root, 'ark.config.json'), TWO_LAYER_CONFIG);
    return root;
  }

  it('freezes existing violations and only fails on new ones', () => {
    const root = violatingProject();

    // Without baseline: fails.
    expect(runArkCheck(root).ok).toBe(false);

    // Freeze.
    const update = execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--update-baseline', '--contract-session'],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    expect(update).toContain('frozen violation key');
    const baseline = JSON.parse(fs.readFileSync(path.join(root, '.ark-baseline.json'), 'utf8'));
    expect(baseline.violations.length).toBeGreaterThan(0);

    // With baseline: passes, violation suppressed.
    const suppressedRun = runArkCheck(root, ['--baseline']) as unknown as {
      ok: boolean;
      violations: unknown[];
      suppressedViolations: number;
    };
    expect(suppressedRun.ok).toBe(true);
    expect(suppressedRun.violations).toEqual([]);
    expect(suppressedRun.suppressedViolations).toBeGreaterThan(0);

    // A NEW violation still fails.
    fs.writeFileSync(
      path.join(root, 'src/domain/customer.ts'),
      "import { db } from '../infra/db';\nexport const customer = db;\n"
    );
    const newRun = runArkCheck(root, ['--baseline']);
    expect(newRun.ok).toBe(false);
    expect(newRun.violations.length).toBeGreaterThan(0);
  });

  it('warns when the baseline file does not exist', () => {
    const root = violatingProject();
    const result = runArkCheck(root, ['--baseline']);
    expect(result.ok).toBe(false);
    expect(result.warnings.some((w) => w.ruleId === 'BASELINE_NOT_FOUND')).toBe(true);
  });

  it('reports stale baseline entries after violations are fixed', () => {
    const root = violatingProject();
    execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--update-baseline', '--contract-session'],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    // Fix the frozen violation.
    fs.writeFileSync(path.join(root, 'src/domain/order.ts'), 'export const order = 1;\n');
    const result = runArkCheck(root, ['--baseline']) as unknown as {
      ok: boolean;
      staleBaselineKeys: number;
    };
    expect(result.ok).toBe(true);
    expect(result.staleBaselineKeys).toBeGreaterThan(0);
  });

  it('treats an added duplicate occurrence as new debt', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-baseline-duplicate-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [
          {
            name: 'DomainModel',
            patterns: ['src/domain/**'],
            forbiddenGlobals: ['Date.now'],
          },
        ],
        rules: [],
      })
    );
    const file = path.join(root, 'src/domain/order.ts');
    fs.writeFileSync(file, 'export const first = Date.now();\n');
    execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--update-baseline', '--contract-session'],
      { encoding: 'utf8', stdio: 'pipe' }
    );

    fs.writeFileSync(
      file,
      'export const first = Date.now();\nexport const second = Date.now();\n'
    );
    const result = runArkCheck(root, ['--baseline']) as unknown as {
      ok: boolean;
      violations: Array<{ target?: string }>;
      suppressedViolations: number;
    };
    expect(result.ok).toBe(false);
    expect(result.suppressedViolations).toBe(1);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0].target).toBe('Date.now');
  });
});

describe('ark-check forbiddenGlobals', () => {
  const CONFIG = JSON.stringify({
    include: ['src'],
    layers: [
      {
        name: 'DomainModel',
        patterns: ['src/domain/**'],
        intentPrefixes: ['Domain.'],
        forbiddenGlobals: ['fetch', 'Date.now', 'console'],
      },
      { name: 'PersistenceAdapters', patterns: ['src/infra/**'], intentPrefixes: ['Adapter.Persistence.'] },
    ],
    rules: [],
  });

  function project(domainSource: string) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-fg-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/infra'), { recursive: true });
    fs.writeFileSync(path.join(root, 'ark.config.json'), CONFIG);
    fs.writeFileSync(path.join(root, 'src/domain/order.ts'), domainSource);
    fs.writeFileSync(path.join(root, 'src/infra/repo.ts'), 'export const t = Date.now();\n');
    return root;
  }

  it('flags dotted and bare forbidden globals in the configured layer only', () => {
    const root = project(
      [
        'export function place() {',
        '  console.log(Date.now());',
        '  return fetch("/api");',
        '}',
        'const decoy = { now: () => 1 };',
        'export const ok = decoy.now(); // not the global',
      ].join('\n')
    );
    const result = runArkCheck(root) as unknown as {
      ok: boolean;
      violations: Array<{ ruleId: string; target?: string; file: string }>;
    };
    expect(result.ok).toBe(false);
    const globals = result.violations.filter((v) => v.ruleId === 'FORBIDDEN_GLOBAL');
    expect(globals.map((v) => v.target).sort()).toEqual(['Date.now', 'console', 'fetch']);
    // src/infra uses Date.now too, but its layer declares no forbiddenGlobals.
    expect(globals.every((v) => v.file === 'src/domain/order.ts')).toBe(true);
  });

  it('passes clean domain code and rejects a malformed forbiddenGlobals value', () => {
    const root = project('export const order = 1;\n');
    expect(runArkCheck(root).ok).toBe(true);

    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      CONFIG.replace(JSON.stringify(['fetch', 'Date.now', 'console']), '"fetch"')
    );
    const result = spawnSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--json'],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('$.layers[0].forbiddenGlobals');
  });

  it('supports baselining FORBIDDEN_GLOBAL violations', () => {
    const root = project('export const at = Date.now();\n');
    execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--update-baseline', '--contract-session'],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    expect(runArkCheck(root, ['--baseline']).ok).toBe(true);
  });
});

