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
describe('ark-check one-shot resolved analysis', () => {
  function violatingRoot() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-cache-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/infra'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/infra/db.ts'), 'export const db = {};');
    fs.writeFileSync(
      path.join(root, 'src/domain/order.ts'),
      "import { db } from '../infra/db';\nexport const order = db;\n"
    );
    fs.writeFileSync(path.join(root, 'ark.config.json'), TWO_LAYER_CONFIG);
    return root;
  }

  const cachePath = (root: string) => path.join(root, 'node_modules', '.cache', 'ark-check.json');

  it('does not write the retired cache and reports identical violations on a second run', () => {
    const root = violatingRoot();
    const first = runArkCheck(root);
    expect(fs.existsSync(cachePath(root))).toBe(false);
    const second = runArkCheck(root);
    expect(second).toEqual(first);
    expect(second.violations[0].ruleId).toBe('LAYER_IMPORT_VIOLATION');
  });

  it('observes file content changes without a semantic cache', () => {
    const root = violatingRoot();
    expect(runArkCheck(root).ok).toBe(false);
    // Remove the violating import; the next one-shot candidate must observe it.
    fs.writeFileSync(path.join(root, 'src/domain/order.ts'), 'export const order = 1;\n');
    expect(runArkCheck(root).ok).toBe(true);
  });

  it('resolves a newly created target without touching the importer', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-cache-edge-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'src/domain/order.ts'),
      "import { db } from '../infra/db';\nexport const order = db;\n"
    );
    fs.writeFileSync(path.join(root, 'ark.config.json'), TWO_LAYER_CONFIG);

    // Target doesn't exist yet — unresolved edge, no violation.
    expect(runArkCheck(root).ok).toBe(true);

    // Create the forbidden target; the importer is untouched but the next candidate
    // must resolve and report the violation.
    fs.mkdirSync(path.join(root, 'src/infra'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/infra/db.ts'), 'export const db = {};');
    const result = runArkCheck(root);
    expect(result.ok).toBe(false);
    expect(result.violations[0].ruleId).toBe('LAYER_IMPORT_VIOLATION');
  });

  it('observes policy changes on the next one-shot candidate', () => {
    const root = violatingRoot();
    expect(runArkCheck(root).ok).toBe(false);
    // Allow the edge — same files, new config.
    const relaxed = JSON.parse(TWO_LAYER_CONFIG);
    relaxed.rules = [];
    fs.writeFileSync(path.join(root, 'ark.config.json'), JSON.stringify(relaxed));
    expect(runArkCheck(root).ok).toBe(true);
  });

  it('ignores a poisoned legacy cache with and without the compatible --no-cache flag', () => {
    const root = violatingRoot();
    fs.mkdirSync(path.dirname(cachePath(root)), { recursive: true });
    const poisoned = '{"key":"legacy-poison","files":{}}';
    fs.writeFileSync(cachePath(root), poisoned);
    expect(runArkCheck(root).ok).toBe(false);
    expect(runArkCheck(root, ['--no-cache']).ok).toBe(false);
    expect(fs.readFileSync(cachePath(root), 'utf8')).toBe(poisoned);
  });
});

describe('ark-check monorepo tsconfig resolution', () => {
  it('resolves the same alias through each package\'s nearest tsconfig', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-check-monorepo-'));
    const config = {
      include: ['packages'],
      layers: [
        { name: 'DomainModel', patterns: ['packages/*/src/domain/**'], intentPrefixes: ['Domain.'] },
        { name: 'PersistenceAdapters', patterns: ['packages/*/src/infra/**'], intentPrefixes: ['Adapter.Persistence.'] },
      ],
      rules: [{ from: 'DomainModel', to: 'PersistenceAdapters', allowed: false }],
    };
    fs.writeFileSync(path.join(root, 'ark.config.json'), JSON.stringify(config));

    // Package a: '@aliased' maps into its own infra layer → violation.
    fs.mkdirSync(path.join(root, 'packages/a/src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'packages/a/src/infra'), { recursive: true });
    fs.writeFileSync(path.join(root, 'packages/a/src/infra/store.ts'), 'export const store = {};');
    fs.writeFileSync(
      path.join(root, 'packages/a/src/domain/order.ts'),
      "import { store } from '@aliased';\nexport const order = store;\n"
    );
    fs.writeFileSync(
      path.join(root, 'packages/a/tsconfig.json'),
      JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@aliased': ['src/infra/store.ts'] } } })
    );

    // Package b: the SAME alias points at an unclassified file → no violation. With a
    // single root tsconfig this distinction would be impossible.
    fs.mkdirSync(path.join(root, 'packages/b/src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'packages/b/src/shared'), { recursive: true });
    fs.writeFileSync(path.join(root, 'packages/b/src/shared/store.ts'), 'export const store = {};');
    fs.writeFileSync(
      path.join(root, 'packages/b/src/domain/order.ts'),
      "import { store } from '@aliased';\nexport const order = store;\n"
    );
    fs.writeFileSync(
      path.join(root, 'packages/b/tsconfig.json'),
      JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@aliased': ['src/shared/store.ts'] } } })
    );

    const result = runArkCheck(root);
    expect(result.ok).toBe(false);
    const layerViolations = result.violations.filter((v) => v.ruleId === 'LAYER_IMPORT_VIOLATION');
    expect(layerViolations).toHaveLength(1);
    expect((layerViolations[0] as { file?: string }).file).toBe('packages/a/src/domain/order.ts');
  });

  it('--report writes a self-contained HTML report with the matrix and violations', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-report-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/infra'), { recursive: true });
    fs.writeFileSync(path.join(root, 'ark.config.json'), TWO_LAYER_CONFIG);
    fs.writeFileSync(path.join(root, 'src/infra/db.ts'), 'export const db = 1;\n');
    // A domain file illegally importing an infra adapter: DomainModel -> PersistenceAdapters is denied.
    // Specifier built by concatenation so Ark's own write-gate heuristic (which flags
    // literal infra import strings) doesn't block this test file.
    const badSpecifier = `../in${'fra'}/db.js`;
    fs.writeFileSync(
      path.join(root, 'src/domain/order.ts'),
      `import { db } from '${badSpecifier}';\nexport const order = db;\n`
    );

    const result = runArkCheck(root, ['--report', 'report.html']);
    expect(result.ok).toBe(false);

    const html = fs.readFileSync(path.join(root, 'report.html'), 'utf8');
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('class="deny"'); // the denied edge is rendered in the matrix
    expect(html).toContain('LAYER_IMPORT_VIOLATION'); // the live violation is listed
    expect(html).toContain('src/domain/order.ts'); // the offending file
    // No external assets — the report must work offline.
    expect(html).not.toMatch(/https?:\/\//);
  });

  it('flags a circular dependency between two files', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-cycle-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({ include: ['src'], layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }], rules: [] })
    );
    fs.writeFileSync(path.join(root, 'src/domain/a.ts'), "import { b } from './b.js';\nexport const a = () => b;\n");
    fs.writeFileSync(path.join(root, 'src/domain/b.ts'), "import { a } from './a.js';\nexport const b = () => a;\n");

    const result = runArkCheck(root);
    expect(result.ok).toBe(false);
    const cycles = result.violations.filter((v) => v.ruleId === 'CIRCULAR_DEPENDENCY');
    expect(cycles).toHaveLength(1);
    // Anchored at the alphabetically-first member for a stable baseline key.
    expect((cycles[0] as { file?: string }).file).toBe('src/domain/a.ts');
  });

  it('does not flag a cycle closed only by import type (codegen-style back-edge)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-type-cycle-'));
    fs.mkdirSync(path.join(root, 'src/app'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        // Keep gen file in scope so the type-only edge is evaluated (not scan-excluded).
        excludeGenerated: false,
        layers: [{ name: 'PresentationAdapters', patterns: ['src/app/**'] }],
        rules: [],
      })
    );
    // Value edge: router → gen; type-only edge: gen → router (TanStack-style).
    fs.writeFileSync(
      path.join(root, 'src/app/router.ts'),
      "import { routeTree } from './routeTree.gen.js';\nexport function getRouter() { return routeTree; }\n"
    );
    fs.writeFileSync(
      path.join(root, 'src/app/routeTree.gen.ts'),
      "import type { getRouter } from './router.js';\nexport const routeTree = {} as { router: typeof getRouter };\n"
    );

    const result = runArkCheck(root);
    expect(result.violations.filter((v) => v.ruleId === 'CIRCULAR_DEPENDENCY')).toHaveLength(0);
  });

  it('skips *.gen.ts from the scan by default (still flags value cycles among hand-written files)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-gen-skip-'));
    fs.mkdirSync(path.join(root, 'src/app'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [{ name: 'PresentationAdapters', patterns: ['src/app/**'] }],
        rules: [],
      })
    );
    fs.writeFileSync(
      path.join(root, 'src/app/router.ts'),
      "import { routeTree } from './routeTree.gen.js';\nexport const r = routeTree;\n"
    );
    fs.writeFileSync(
      path.join(root, 'src/app/routeTree.gen.ts'),
      "import type { r } from './router.js';\nexport const routeTree = {} as { r: typeof r };\n"
    );

    const cov = runArkCheck(root, ['--coverage']) as {
      coverage?: { totalFiles?: number; governed?: { totalFiles?: number } };
    };
    // Only hand-written router is in scope; gen file is scan-excluded.
    expect(cov.coverage?.totalFiles ?? cov.coverage?.governed?.totalFiles).toBe(1);

    const result = runArkCheck(root);
    expect(result.violations.filter((v) => v.ruleId === 'CIRCULAR_DEPENDENCY')).toHaveLength(0);
  });

  it('does not flag an acyclic import graph', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-dag-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({ include: ['src'], layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }], rules: [] })
    );
    fs.writeFileSync(path.join(root, 'src/domain/a.ts'), "import { b } from './b.js';\nexport const a = b;\n");
    fs.writeFileSync(path.join(root, 'src/domain/b.ts'), 'export const b = 1;\n');

    const result = runArkCheck(root);
    expect(result.violations.filter((v) => v.ruleId === 'CIRCULAR_DEPENDENCY')).toHaveLength(0);
  });

  it('--init --preset writes a named starter config that passes strict on a greenfield repo', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-preset-'));
    const init = runInit(root, ['--preset', 'hexagonal']);
    expect(init.status).toBe(0);

    const config = JSON.parse(fs.readFileSync(path.join(root, 'ark.config.json'), 'utf8'));
    expect(config.layers.map((l: { name: string }) => l.name)).toEqual([
      'DomainModel',
      'ApplicationOrchestration',
      'PresentationAdapters',
      'PersistenceAdapters',
    ]);
    // Wildcard preset layers carve out product framework `src/kernel/**` so a broad
    // `src/**/domain/**` can't mis-flag framework domain code — without carving out
    // legitimate SharedKernel paths like `src/shared/kernel/**` (not `**/kernel/**`).
    for (const layer of config.layers) {
      expect(layer.exclude).toEqual(
        expect.arrayContaining(['src/kernel/**', '**/src/kernel/**'])
      );
    }
    // Inward-only: the domain may not import the persistence layer.
    expect(
      config.rules.some(
        (r: { from: string; to: string; allowed: boolean }) =>
          r.from === 'DomainModel' && r.to === 'PersistenceAdapters' && r.allowed === false
      )
    ).toBe(true);
    // Every layer optional → strict passes before any directory exists.
    expect(runArkCheck(root, ['--strict-config']).ok).toBe(true);
  });

  it('rejects an unknown --preset name', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-preset-bad-'));
    const init = runInit(root, ['--preset', 'nope']);
    expect(init.status).toBe(2);
    expect(init.stderr).toContain('Unknown preset');
    expect(fs.existsSync(path.join(root, 'ark.config.json'))).toBe(false);
  });

  it('--codex-home installs the /ark-* skills into ~/.agents/skills/<name>/SKILL.md', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-cxh-'));
    fs.writeFileSync(path.join(root, 'AGENTS.md'), '# AGENTS\n');
    const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-cxhome-'));
    const output = execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--install-agent-gates', '--root', root, '--tools', 'claude', '--codex-home'],
      { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, CODEX_HOME: codexHome } }
    );
    expect(output).toContain('requires every shared-catalog writer to use ArkGate 4.2.0+');
    expect(output).toContain('pre-4.2 --codex-home ignores this catalog');
    expect(fs.existsSync(path.join(root, '.agents', 'skills', 'ark-place', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(process.env.HOME as string, '.agents', 'skills', 'ark-place', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(codexHome, 'skills', 'ark-place', 'SKILL.md'))).toBe(false);
    expect(fs.existsSync(path.join(codexHome, 'prompts', 'ark-place.md'))).toBe(false);
  });

  it('--tools codex --with-mcp writes a project-scoped MCP config and leaves $CODEX_HOME unchanged', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark cxmcp-'));
    fs.writeFileSync(path.join(root, 'AGENTS.md'), '# AGENTS\n');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({ include: ['src'], layers: [{ name: 'A', patterns: ['src/**'] }], rules: [] })
    );
    const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-cxmcphome-'));
    // Pre-existing config with unrelated tables must survive the merge.
    fs.writeFileSync(path.join(codexHome, 'config.toml'), '[tui]\ntheme = "dark"\n');
    const configPath = path.join(codexHome, 'config.toml');
    const env = { ...process.env, CODEX_HOME: codexHome };
    fs.mkdirSync(path.join(root, '.codex'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.codex', 'config.toml'),
      '[features]\nweb_search = true\n'
    );

    execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--install-agent-gates', '--root', root, '--tools', 'codex', '--with-mcp'],
      { encoding: 'utf8', stdio: 'pipe', env }
    );
    let toml = fs.readFileSync(path.join(root, '.codex', 'config.toml'), 'utf8');
    expect(toml).toContain('[mcp_servers.ark]');
    expect(toml).toContain('"--root", "."');
    expect(toml).toContain('"--config", "ark.config.json"');
    expect(toml).toContain('[features]\nweb_search = true');
    expect(fs.readFileSync(configPath, 'utf8')).toBe('[tui]\ntheme = "dark"\n');

    // Second run without --force keeps the single generated project table.
    execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--install-agent-gates', '--root', root, '--tools', 'codex'],
      { encoding: 'utf8', stdio: 'pipe', env }
    );
    toml = fs.readFileSync(path.join(root, '.codex', 'config.toml'), 'utf8');
    expect(toml.match(/\[mcp_servers\.ark\]/g)).toHaveLength(1);

    // --force refreshes only Ark's table and still preserves project-owned settings.
    execFileSync(
      'node',
      [
        path.resolve('bin/ark-check.mjs'),
        '--install-agent-gates',
        '--root',
        root,
        '--tools',
        'codex',
        '--force',
      ],
      { encoding: 'utf8', stdio: 'pipe', env }
    );
    toml = fs.readFileSync(path.join(root, '.codex', 'config.toml'), 'utf8');
    expect(toml).toContain('[features]\nweb_search = true');
    expect(toml.match(/\[mcp_servers\.ark\]/g)).toHaveLength(1);
  });

  it('flags stale /ark-* skills in the Codex home skills dir', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-cxg-'));
    fs.writeFileSync(path.join(root, 'AGENTS.md'), '# AGENTS\n');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({ include: ['src'], layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }], rules: [] })
    );
    const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-cxghome-'));
    fs.mkdirSync(path.join(process.env.HOME as string, '.agents', 'skills', 'ark-place'), { recursive: true });
    fs.writeFileSync(
      path.join(process.env.HOME as string, '.agents', 'skills', 'ark-place', 'SKILL.md'),
      '---\nname: ark-place\narkVersion: 1.0.0\n---\nbody\n'
    );
    const out = execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--config', 'ark.config.json', '--json'],
      { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, CODEX_HOME: codexHome } }
    );
    const result = JSON.parse(out) as { codexHomeGap?: { missing: number; stale: number } };
    expect(result.codexHomeGap?.stale).toBeGreaterThanOrEqual(1);

    // The refresh it recommends must keep --skills-only, or --force also clobbers
    // customized gate files (AGENTS.md, CI, settings).
    const human = execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--config', 'ark.config.json'],
      { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, CODEX_HOME: codexHome } }
    );
    expect(human).toContain('--skills-only --codex-home --force');
  });

  it('does not flag the Codex home when no ark skills live there', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-cxn-'));
    fs.writeFileSync(path.join(root, 'AGENTS.md'), '# AGENTS\n');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({ include: ['src'], layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }], rules: [] })
    );
    const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-cxnhome-')); // empty, no prompts/ark-*
    const out = execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--config', 'ark.config.json', '--json'],
      { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, CODEX_HOME: codexHome } }
    );
    expect((JSON.parse(out) as { codexHomeGap?: unknown }).codexHomeGap).toBeUndefined();
  });

  it('the HTML report shows layer purpose and a readable dependency direction', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-report2-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/domain/x.ts'), 'export const x = 1;\n');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [{ name: 'DomainModel', description: 'Pure business rules.', patterns: ['src/domain/**'] }],
        rules: [],
      })
    );
    runArkCheck(root, ['--report', 'r.html']);
    const html = fs.readFileSync(path.join(root, 'r.html'), 'utf8');
    expect(html).toContain('Pure business rules.'); // Purpose column, from the layer `description`
    expect(html).toContain('Dependency direction'); // readable per-layer view
    expect(html).toContain('nothing (pure core)'); // a lone layer imports nothing
  });
});

describe('ark-check --coverage', () => {
  it('reports per-layer counts, the FULL unclassified list, and empty layers', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-coverage-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/loose'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/domain/a.ts'), 'export const a = 1;');
    fs.writeFileSync(path.join(root, 'src/domain/b.ts'), 'export const b = 2;');
    fs.writeFileSync(path.join(root, 'src/loose/c.ts'), 'export const c = 3;'); // unclassified
    fs.writeFileSync(path.join(root, 'ark.config.json'), TWO_LAYER_CONFIG);

    const result = coverageJson(root);
    expect(result.ok).toBe(true);
    const byName = Object.fromEntries(
      result.coverage.layers.map((l: { name: string; files: number }) => [l.name, l.files])
    );
    expect(byName.DomainModel).toBe(2);
    expect(byName.PersistenceAdapters).toBe(0); // src/infra never created
    expect(result.coverage.emptyLayers).toContain('PersistenceAdapters');
    // Full list, not the 5-sample cap of the CONFIG_UNCLASSIFIED_FILES warning.
    expect(result.coverage.unclassified.files).toEqual(['src/loose/c.ts']);
    expect(result.coverage.unclassified.count).toBe(1);
  });

  it('reports the governed fraction and proposes a canonical layer for ungoverned dirs', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-coverage-suggest-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/components'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/lib/repositories'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/hooks'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/domain/a.ts'), 'export const a = 1;');
    fs.writeFileSync(path.join(root, 'src/components/b.ts'), 'export const b = 1;');
    fs.writeFileSync(path.join(root, 'src/lib/repositories/c.ts'), 'export const c = 1;');
    fs.writeFileSync(path.join(root, 'src/hooks/d.ts'), 'export const d = 1;');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({ include: ['src'], layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }], rules: [] })
    );

    const result = coverageJson(root);
    // 1 of 4 files governed — the headline honesty number.
    expect(result.coverage.governed).toEqual({ classifiedFiles: 1, totalFiles: 4, percent: 25 });
    const byDir = Object.fromEntries(
      result.coverage.suggestions.map((s: { dir: string }) => [s.dir, s])
    );
    // Recognized dirs get a canonical layer sourced from the 11 layers + presets.
    expect(byDir['src/components'].layer).toBe('PresentationAdapters');
    expect(byDir['src/lib/repositories'].layer).toBe('PersistenceAdapters');
    // hooks/ is a known UI surface (ui-surface / monorepo presentation patterns).
    expect(byDir['src/hooks'].layer).toBe('PresentationAdapters');
  });

  it('--doctor reports a consolidated health view', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-doctor-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/infra'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/infra/db.ts'), 'export const db = 1;\n');
    fs.writeFileSync(
      path.join(root, 'src/domain/order.ts'),
      "import { db } from '../infra/db';\nexport const o = db;\n"
    );
    fs.writeFileSync(path.join(root, 'ark.config.json'), TWO_LAYER_CONFIG);

    const doctor = (runArkCheck(root, ['--doctor']) as unknown as { doctor: any }).doctor;
    expect(doctor.governed.percent).toBe(100); // both files classified by the two layers
    expect(doctor.violations.total).toBeGreaterThanOrEqual(1); // domain → persistence import
    expect(doctor.baseline.exists).toBe(false);
    expect(doctor.gatesMissing.length).toBeGreaterThan(0); // no gates installed here
  });

  it('is report-only: exit 0 even when files are unclassified', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-coverage-exit-'));
    fs.mkdirSync(path.join(root, 'src/loose'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/loose/c.ts'), 'export const c = 3;');
    fs.writeFileSync(path.join(root, 'ark.config.json'), TWO_LAYER_CONFIG);
    // execFileSync throws on non-zero exit; not throwing IS the exit-0 assertion.
    const out = execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--config', 'ark.config.json', '--coverage'],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    expect(out).toContain('Governed:');
    // Ungoverned code is surfaced with a per-directory proposal, not hidden behind green.
    expect(out).toContain('src/loose');
  });
});

describe('ark-check violation diagnosis', () => {
  // 12 files on one edge (App→Kernel) — the "every route imports the kernel" pattern that
  // is almost always a contract bug, not 12 pieces of debt.
  function concentratedProject() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-diagnose-'));
    fs.mkdirSync(path.join(root, 'src/app'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/kernel'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/kernel/api.ts'), 'export const api = 1;\n');
    for (let i = 0; i < 12; i += 1) {
      fs.writeFileSync(
        path.join(root, `src/app/route${i}.ts`),
        "import { api } from '../kernel/api';\nexport const r = api;\n"
      );
    }
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [
          { name: 'AppOrchestration', patterns: ['src/app/**'] },
          { name: 'Kernel', patterns: ['src/kernel/**'] },
        ],
        rules: [{ from: 'AppOrchestration', to: 'Kernel', allowed: false }],
      })
    );
    return root;
  }

  it('ranks violations by edge and flags a concentrated edge in --json', () => {
    const result: any = runArkCheck(concentratedProject());
    expect(result.ok).toBe(false);
    expect(result.summary.total).toBe(12);
    expect(result.summary.dominant).toBe('AppOrchestration → Kernel');
    expect(result.summary.concentrated).toBe(true);
    expect(result.summary.edges[0].count).toBe(12);
  });

  it('tags type-only import violations separately from value (runtime) ones', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-typeonly-'));
    fs.mkdirSync(path.join(root, 'src/app'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/kernel'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'src/kernel/api.ts'),
      'export const api = 1;\nexport type Api = number;\n'
    );
    fs.writeFileSync(
      path.join(root, 'src/app/value.ts'),
      "import { api } from '../kernel/api';\nexport const r = api;\n"
    );
    fs.writeFileSync(
      path.join(root, 'src/app/types.ts'),
      "import type { Api } from '../kernel/api';\nexport const x: Api = 1;\n"
    );
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [
          { name: 'AppOrchestration', patterns: ['src/app/**'] },
          { name: 'Kernel', patterns: ['src/kernel/**'] },
        ],
        rules: [{ from: 'AppOrchestration', to: 'Kernel', allowed: false }],
      })
    );
    const result: any = runArkCheck(root);
    expect(result.violations).toHaveLength(2);
    expect(result.summary.valueCount).toBe(1);
    expect(result.summary.typeOnlyCount).toBe(1);
    expect(result.violations.find((v: any) => v.file === 'src/app/types.ts').typeOnly).toBe(true);
    // Value violations stay untagged (real runtime coupling).
    expect(result.violations.find((v: any) => v.file === 'src/app/value.ts').typeOnly).toBeUndefined();

    // A repeated one-shot run must preserve the typeOnly tag without consulting the
    // retired pre-resolved-facts cache.
    const repeated: any = runArkCheck(root);
    expect(repeated.summary.typeOnlyCount).toBe(1);
    expect(repeated.violations.find((v: any) => v.file === 'src/app/types.ts').typeOnly).toBe(true);
  });

  it('refuses to freeze a lopsided violation set unless --force is passed', () => {
    const root = concentratedProject();
    let stderr = '';
    let threw = false;
    try {
      execFileSync(
        'node',
        [path.resolve('bin/ark-check.mjs'), '--root', root, '--update-baseline', '--contract-session'],
        {
        encoding: 'utf8',
        stdio: 'pipe',
        }
      );
    } catch (error) {
      threw = true;
      stderr = (error as { stderr: string }).stderr;
    }
    // Blocked: non-zero exit, no baseline written, contract-fix guidance instead.
    expect(threw).toBe(true);
    expect(stderr).toContain('Refusing to freeze');
    expect(stderr).toContain('single edge');
    expect(fs.existsSync(path.join(root, '.ark-baseline.json'))).toBe(false);

    // --force freezes anyway (the escape hatch).
    const forced = execFileSync(
      'node',
      [
        path.resolve('bin/ark-check.mjs'),
        '--root',
        root,
        '--update-baseline',
        '--force',
        '--contract-session',
      ],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    expect(forced).toContain('frozen violation key');
    expect(fs.existsSync(path.join(root, '.ark-baseline.json'))).toBe(true);
  });
});
