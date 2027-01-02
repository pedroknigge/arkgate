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
describe('ark-check --init', () => {
  it('detects existing layer directories and writes a config that passes strict check', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-init-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/application'), { recursive: true });
    // Empty conventional dir: must NOT become a layer (its pattern would match nothing).
    fs.mkdirSync(path.join(root, 'src/workflows'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/domain/order.ts'), 'export const a = 1;\n');
    fs.writeFileSync(path.join(root, 'src/application/place.ts'), 'export const b = 1;\n');

    const init = runInit(root);
    expect(init.status).toBe(0);

    const config = JSON.parse(fs.readFileSync(path.join(root, 'ark.config.json'), 'utf8'));
    expect(config.layers.map((l: { name: string }) => l.name)).toEqual([
      'DomainModel',
      'ApplicationOrchestration',
    ]);
    // Rules are filtered to detected layers, minus the allowed App→Domain flow.
    expect(config.rules).toEqual([
      { from: 'DomainModel', to: 'ApplicationOrchestration', allowed: false },
    ]);

    const result = runArkCheck(root, ['--strict-config']);
    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual([]);
  });

  it('refuses to overwrite an existing config unless --force is passed', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-init-force-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/domain/order.ts'), 'export const a = 1;\n');
    fs.writeFileSync(path.join(root, 'ark.config.json'), '{"custom": true}');

    const refused = runInit(root);
    expect(refused.status).toBe(2);
    expect(fs.readFileSync(path.join(root, 'ark.config.json'), 'utf8')).toBe('{"custom": true}');

    const forced = runInit(root, ['--force']);
    expect(forced.status).toBe(0);
    const config = JSON.parse(fs.readFileSync(path.join(root, 'ark.config.json'), 'utf8'));
    expect(config.layers.map((l: { name: string }) => l.name)).toEqual(['DomainModel']);
  });

  it('generates the full 11-layer starter profile when no conventional directories exist', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-init-none-'));

    const init = runInit(root);
    expect(init.status).toBe(0);
    expect(init.stdout).toContain('11-layer starter');

    const config = JSON.parse(fs.readFileSync(path.join(root, 'ark.config.json'), 'utf8'));
    expect(config.layers).toHaveLength(11);
    // Anchored at src/ (the convention a fresh project scaffolds under) even though
    // src/ doesn't exist yet.
    expect(config.include).toEqual(['src']);
    expect(config.layers[0].patterns[0]).toBe('src/domain/**');
    // Every layer is optional so the strict check passes before any directory exists.
    expect(config.layers.every((l: { optional: boolean }) => l.optional)).toBe(true);
    const result = runArkCheck(root, ['--strict-config']);
    expect(result.ok).toBe(true);

    // Files outside every conventional directory: include matched, no layer did.
    // A green here would certify nothing — same refusal as an empty analysis.
    fs.mkdirSync(path.join(root, 'src/lib'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/lib/util.ts'), 'export const a = 1;\n');
    const withStray = runArkCheck(root, ['--strict-config']);
    expect(withStray.ok).toBe(false);
    expect(withStray.error).toBe('ANALYSIS_COVERS_NO_FILES');

    // Code inside a conventional directory is governed immediately: a domain file
    // referencing a persistence intent at a declared site must fail the strict check.
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'src/domain/order.ts'),
      "defineIntent('Adapter.Persistence.Save');\n"
    );
    fs.rmSync(path.join(root, 'src/lib'), { recursive: true });
    const governed = runArkCheck(root, ['--strict-config']);
    expect(governed.ok).toBe(false);
    expect(governed.violations.length).toBeGreaterThan(0);
  });

  it('warns when greenfield init leaves existing source files outside src/ ungoverned', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-init-outside-'));
    fs.mkdirSync(path.join(root, 'lib'), { recursive: true });
    fs.writeFileSync(path.join(root, 'lib/util.ts'), 'export const a = 1;\n');

    const init = runInit(root);
    expect(init.status).toBe(0);
    expect(init.stdout).toContain('NOT governed');
    expect(init.stdout).toContain('lib/util.ts');
  });

  it('rejects --tools with a flag, an empty list, or unknown tool names', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-tools-bad-'));

    // `--tools --force` must not eat --force as a tool name.
    const flagEaten = runInstallAgentGates(root, ['--tools', '--force']);
    expect(flagEaten.status).toBe(2);
    expect(flagEaten.stderr).toContain('--tools expects');
    expect(fs.existsSync(path.join(root, 'AGENTS.md'))).toBe(false);

    const unknown = runInstallAgentGates(root, ['--tools', 'claud']);
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toContain('unknown: claud');
  });

  it('suggests the undetected 11-layer profile layers with their conventional directories', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-init-suggest-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/domain/order.ts'), 'export const a = 1;\n');

    const init = runInit(root);
    expect(init.status).toBe(0);
    expect(init.stdout).toContain('Suggested layers');
    expect(init.stdout).toContain('WorkflowSagaEngine: src/workflows, src/sagas');
    expect(init.stdout).toContain('BackgroundJobsScheduling: src/jobs, src/schedules');
    // Detected layers must not be re-suggested.
    expect(init.stdout).not.toMatch(/Suggested layers[\s\S]*DomainModel:/);
  });

  it('proposes canonical layers for ungoverned dirs and flags the unrecognized ones', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-init-propose-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/components'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/services'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/lib/repositories'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/lib/db'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/hooks'), { recursive: true });
    for (const d of ['domain', 'components', 'services', 'lib/repositories', 'lib/db', 'hooks']) {
      fs.writeFileSync(path.join(root, `src/${d}/f.ts`), 'export const x = 1;');
    }

    const init = runInit(root);
    expect(init.status).toBe(0);
    // Ungoverned code is called out (proposals and/or best-fit model).
    expect(init.stdout.length).toBeGreaterThan(100);
    expect(init.stdout).toMatch(/PresentationAdapters|components|Closest starter|Detected layers/);
    // services/ is a known Application synonym.
    expect(init.stdout).toMatch(/services/);
  });

  it('reports top-level directories left uncovered by the detected layers', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-init-uncovered-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/lib'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/domain/order.ts'), 'export const a = 1;\n');
    fs.writeFileSync(path.join(root, 'src/lib/util.ts'), 'export const b = 1;\n');

    const init = runInit(root);
    expect(init.status).toBe(0);
    expect(init.stdout).toContain('lib');
  });
});

describe('ark-check --install-agent-gates', () => {
  it('writes starter agent and CI gate templates without requiring an existing config', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-agent-gates-'));
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{}\n');
    pinArkgate(root);

    const result = runInstallAgentGates(root);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('AGENTS.md');
    expect(result.stdout).toContain('.github/workflows/ark-check.yml');

    expect(fs.existsSync(path.join(root, 'AGENTS.md'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.claude/settings.json'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.cursor/rules/ark.mdc'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.github/workflows/ark-check.yml'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.agents/hooks.json'))).toBe(true);
    for (const optional of [
      '.mcp.json',
      '.cursor/mcp.json',
      '.agents/mcp_config.json',
      'docs/ark-codex-config.toml',
    ]) {
      expect(fs.existsSync(path.join(root, optional)), optional).toBe(false);
    }

    const agents = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
    expect(agents).toContain('Read `ark.config.json`');
    expect(agents).toContain('ark://manifest');
    // The placement table teaches agents where every default layer's code belongs.
    expect(agents).toContain('Where new code belongs');
    expect(agents).toContain('| WorkflowSagaEngine | `workflows/`, `sagas/` |');
    expect(agents).toContain('ark-check --root . --config ark.config.json --strict-config');

    const workflow = fs.readFileSync(path.join(root, '.github/workflows/ark-check.yml'), 'utf8');
    expect(workflow).toContain('npx ark-check --root . --config ark.config.json --strict');
    expect(workflow).toContain('--fail-on-new-smells');
    expect(workflow).toContain('${{ github.event.pull_request.base.sha || github.event.before }}');
  });

  it('writes official Antigravity workspace MCP at .agents/mcp_config.json', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-agent-gates-agy-'));
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{}\n');

    const result = runInstallAgentGates(root, ['--tools', 'antigravity', '--with-mcp']);
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(fs.existsSync(path.join(root, '.agents/hooks.json'))).toBe(true);
    const mcpPath = path.join(root, '.agents/mcp_config.json');
    expect(fs.existsSync(mcpPath)).toBe(true);
    const mcp = JSON.parse(fs.readFileSync(mcpPath, 'utf8')) as {
      mcpServers?: { ark?: { command?: string; args?: string[] } };
    };
    expect(mcp.mcpServers?.ark?.command).toBeTruthy();
    expect(mcp.mcpServers?.ark?.args).toEqual(expect.arrayContaining(['--root', '.']));
    expect(fs.existsSync(path.join(root, '.mcp.json'))).toBe(false);
    expect(result.stdout).toMatch(/\.agents\/mcp_config\.json/);
  });

  it('skips existing files unless --force is passed', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-agent-gates-force-'));
    fs.writeFileSync(path.join(root, 'AGENTS.md'), 'custom instructions\n');

    const skipped = runInstallAgentGates(root);
    expect(skipped.status).toBe(0);
    // Non-Ark AGENTS.md is never replaced; missing Ark section is merged (issue #210).
    expect(skipped.stdout).toMatch(/kept\s+AGENTS\.md|skipped\s+AGENTS\.md|merged\s+AGENTS\.md/);
    expect(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8')).toContain('custom instructions');

    const forced = runInstallAgentGates(root, ['--force']);
    expect(forced.status).toBe(0);
    // --force still preserves non-Ark body (merge or keep); never silent overwrite.
    const after = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
    expect(after).toContain('custom instructions');
  });

  it('generates package-manager-consistent GitHub workflows', () => {
    const pnpmRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-agent-gates-pnpm-'));
    fs.writeFileSync(path.join(pnpmRoot, 'pnpm-lock.yaml'), '\n');
    pinArkgate(pnpmRoot);

    const pnpm = runInstallAgentGates(pnpmRoot);
    expect(pnpm.status).toBe(0);
    const pnpmWorkflow = fs.readFileSync(
      path.join(pnpmRoot, '.github/workflows/ark-check.yml'),
      'utf8'
    );
    expect(pnpmWorkflow).toContain('cache: pnpm');
    expect(pnpmWorkflow).toContain('corepack enable');
    expect(pnpmWorkflow).toContain('pnpm install --frozen-lockfile');
    expect(pnpmWorkflow).toContain('pnpm --config.verify-deps-before-run=false exec ark-check --root . --config ark.config.json --strict');
    expect(pnpmWorkflow).not.toContain('npm ci');

    const yarnRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-agent-gates-yarn-'));
    fs.writeFileSync(path.join(yarnRoot, 'yarn.lock'), '\n');
    pinArkgate(yarnRoot);

    const yarn = runInstallAgentGates(yarnRoot);
    expect(yarn.status).toBe(0);
    const yarnWorkflow = fs.readFileSync(
      path.join(yarnRoot, '.github/workflows/ark-check.yml'),
      'utf8'
    );
    expect(yarnWorkflow).toContain('cache: yarn');
    expect(yarnWorkflow).toContain('corepack enable');
    expect(yarnWorkflow).toContain('yarn install --frozen-lockfile');
    expect(yarnWorkflow).toContain('yarn ark-check --root . --config ark.config.json --strict');
    expect(yarnWorkflow).not.toContain('npm ci');
  });

  it('emits package-manager-aware commands in the agent gates, not just the CI workflow', () => {
    // Regression: AGENTS.md, the Claude hooks and the Cursor rule used to hardcode `npx`,
    // which a "pnpm only, never npx" repo treats as a policy violation. They must follow the
    // detected package manager like the workflow. MCP registrations need no runner at all.
    const pnpmRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-gates-pnpm-cmd-'));
    fs.writeFileSync(path.join(pnpmRoot, 'pnpm-lock.yaml'), '\n');
    pinArkgate(pnpmRoot);
    const pnpm = runInstallAgentGates(pnpmRoot, ['--tools', 'claude,cursor,codex', '--with-mcp']);
    expect(pnpm.status).toBe(0);

    const agents = fs.readFileSync(path.join(pnpmRoot, 'AGENTS.md'), 'utf8');
    expect(agents).toContain('pnpm --config.verify-deps-before-run=false exec ark-check --root . --config ark.config.json --strict-config');
    expect(agents).not.toContain('npx ark');

    const mcp = fs.readFileSync(path.join(pnpmRoot, '.mcp.json'), 'utf8');
    expect(mcp).toContain('"command": "node"');
    expect(mcp).toContain('"node_modules/arkgate/bin/ark-mcp.mjs"');

    const settings = fs.readFileSync(path.join(pnpmRoot, '.claude/settings.json'), 'utf8');
    expect(settings).toContain(
      'pnpm --config.verify-deps-before-run=false exec arkgate-mcp --session-context'
    );
    expect(settings).not.toContain('npx ark-mcp');

    const cursor = fs.readFileSync(path.join(pnpmRoot, '.cursor/rules/ark.mdc'), 'utf8');
    expect(cursor).toContain('pnpm --config.verify-deps-before-run=false exec ark-check');

    const codexToml = fs.readFileSync(path.join(pnpmRoot, 'docs/ark-codex-config.toml'), 'utf8');
    expect(codexToml).toContain('command = "node"');

    // yarn follows too; npm (default) still says npx — unchanged behavior.
    const yarnRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-gates-yarn-cmd-'));
    fs.writeFileSync(path.join(yarnRoot, 'yarn.lock'), '\n');
    pinArkgate(yarnRoot);
    expect(runInstallAgentGates(yarnRoot, ['--tools', 'claude']).status).toBe(0);
    const yarnAgents = fs.readFileSync(path.join(yarnRoot, 'AGENTS.md'), 'utf8');
    expect(yarnAgents).toContain('yarn ark-check --root . --config ark.config.json --strict-config');
    expect(yarnAgents).not.toContain('npx ark');

    const npmRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-gates-npm-cmd-'));
    fs.writeFileSync(path.join(npmRoot, 'package-lock.json'), '{}\n');
    pinArkgate(npmRoot);
    expect(runInstallAgentGates(npmRoot, ['--tools', 'claude']).status).toBe(0);
    const npmAgents = fs.readFileSync(path.join(npmRoot, 'AGENTS.md'), 'utf8');
    expect(npmAgents).toContain('npx ark-check --root . --config ark.config.json --strict-config');
  });

  it('does not let a stray pnpm-lock.yaml hijack an npm project into pnpm', () => {
    // npm project (package-lock.json) that also carries a leftover pnpm-lock.yaml.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-pm-conflict-'));
    pinArkgate(root, { name: 'x' });
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{}\n');
    fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 5.4\n');
    expect(runInstallAgentGates(root, ['--tools', 'claude']).status).toBe(0);
    const agents = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
    // package-lock.json wins the tie → npx, not `pnpm exec` (which would break `npm run`).
    expect(agents).toContain('npx ark-check');
    expect(agents).not.toContain('pnpm --config.verify-deps-before-run=false exec ark-check');
    // Generated CI must agree with the emitted commands.
    const workflow = fs.readFileSync(path.join(root, '.github/workflows/ark-check.yml'), 'utf8');
    expect(workflow).toContain('npx ark-check');
    expect(workflow).not.toContain('pnpm install --frozen-lockfile');
  });

  it('honors the packageManager field over a conflicting lockfile', () => {
    // A genuine pnpm repo that still carries a package-lock.json declares itself via the field.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-pm-field-'));
    pinArkgate(root, { name: 'x', packageManager: 'pnpm@9.1.0' });
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{}\n');
    expect(runInstallAgentGates(root, ['--tools', 'claude']).status).toBe(0);
    const agents = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
    expect(agents).toContain('pnpm --config.verify-deps-before-run=false exec ark-check');
    expect(agents).not.toContain('npx ark-check');
  });

  it('migrate-commands warns when multiple lockfiles are present', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-pm-warn-'));
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"x"}\n');
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{}\n');
    fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 5.4\n');
    const res = runInstallAgentGates(root, ['--migrate-commands']);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('multiple lockfiles present');
    expect(res.stdout).toContain('npx');
  });

  it('migrates a stale command runner in existing gate files without clobbering them', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-migrate-'));
    fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), '\n');
    pinArkgate(root);
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    // Pre-1.11 gate files carrying the stale `npx` runner + a customization to preserve.
    fs.writeFileSync(
      path.join(root, '.claude/settings.json'),
      JSON.stringify(
        {
          hooks: {
            PreToolUse: [
              {
                matcher: 'Write',
                hooks: [
                  {
                    type: 'command',
                    command: 'npx ark-mcp --hook --root "$CLAUDE_PROJECT_DIR" --config ark.config.json',
                  },
                ],
              },
            ],
          },
          _custom: 'keep me',
        },
        null,
        2
      )
    );
    fs.writeFileSync(
      path.join(root, '.mcp.json'),
      JSON.stringify(
        { mcpServers: { ark: { type: 'stdio', command: 'npx', args: ['ark-mcp', '--root', '.', '--config', 'ark.config.json'] } } },
        null,
        2
      )
    );
    fs.writeFileSync(
      path.join(root, 'AGENTS.md'),
      'After edits, run `npx ark-check --root . --config ark.config.json --strict-config`.\n'
    );

    const res = runInstallAgentGates(root, ['--migrate-commands']);
    expect(res.status).toBe(0);

    const settings = fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8');
    expect(settings).toContain(
      'pnpm --config.verify-deps-before-run=false exec arkgate-mcp --hook'
    );
    expect(settings).not.toContain('npx ark-mcp');
    expect(settings).not.toContain('npx arkgate-mcp');
    expect(JSON.parse(settings)._custom).toBe('keep me'); // customization preserved

    const mcp = JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8'));
    expect(mcp.mcpServers.ark).toEqual({
      type: 'stdio',
      command: 'node',
      args: ['node_modules/arkgate/bin/ark-mcp.mjs', '--root', '.', '--config', 'ark.config.json'],
    });

    expect(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8')).toContain(
      'pnpm --config.verify-deps-before-run=false exec arkgate-check'
    );
    expect(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8')).not.toContain('npx ark-check');
  });

  it('migrate-commands repairs double MCP bin names (ark-mcp + arkgate-mcp)', () => {
    // Field bug, upgrade 2.1→2.2: migrate only stripped ark-mcp
    // then re-prepended ark-mcp while arkgate-mcp remained → broken stdio argv.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-migrate-double-'));
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{}\n');
    pinArkgate(root);
    fs.mkdirSync(path.join(root, '.cursor'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.mcp.json'),
      JSON.stringify(
        {
          mcpServers: {
            ark: {
              type: 'stdio',
              command: 'npx',
              args: ['ark-mcp', 'arkgate-mcp', '--root', '.', '--config', 'ark.config.json'],
            },
          },
        },
        null,
        2
      )
    );
    fs.writeFileSync(
      path.join(root, '.cursor/mcp.json'),
      JSON.stringify(
        {
          mcpServers: {
            ark: {
              type: 'stdio',
              command: 'npx',
              args: ['arkgate-mcp', 'ark-mcp', '--root', '.', '--config', 'ark.config.json'],
            },
          },
        },
        null,
        2
      )
    );

    const res = runInstallAgentGates(root, ['--migrate-commands']);
    expect(res.status).toBe(0);

    for (const rel of ['.mcp.json', '.cursor/mcp.json']) {
      const mcp = JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
      expect(mcp.mcpServers.ark.command).toBe('node');
      expect(mcp.mcpServers.ark.args).toEqual([
        'node_modules/arkgate/bin/ark-mcp.mjs',
        '--root',
        '.',
        '--config',
        'ark.config.json',
      ]);
    }
  });

  it('uses the fail-closed --strict profile in the generated CI workflow command', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-agent-gates-require-'));
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{}\n');

    const result = runInstallAgentGates(root);
    expect(result.status).toBe(0);
    const workflow = fs.readFileSync(path.join(root, '.github/workflows/ark-check.yml'), 'utf8');
    expect(workflow).toContain('--strict');
  });

  it('follows the project Node pin (.nvmrc) in the generated CI workflow', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-agent-gates-node-'));
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{}\n');
    fs.writeFileSync(path.join(root, '.nvmrc'), '24\n');

    const result = runInstallAgentGates(root);
    expect(result.status).toBe(0);
    const workflow = fs.readFileSync(path.join(root, '.github/workflows/ark-check.yml'), 'utf8');
    // CI uses the project's declared Node so its npm matches the dev's and the
    // lockfile reconciles (prevents the "missing from lock file" npm ci failure).
    expect(workflow).toContain('node-version-file: .nvmrc');
    expect(workflow).not.toContain('node-version: 20');
  });

  it('uses engines.node from package.json when there is no .nvmrc', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-agent-gates-node-engines-'));
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name: 'x', engines: { node: '>=22.0.0' } })
    );
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{}\n');

    const result = runInstallAgentGates(root);
    expect(result.status).toBe(0);
    const workflow = fs.readFileSync(path.join(root, '.github/workflows/ark-check.yml'), 'utf8');
    expect(workflow).toContain("node-version: '22'");
  });

  it('inherits Node major from a sibling CI workflow when the project declares none', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-agent-gates-node-sibling-'));
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{}\n');
    fs.mkdirSync(path.join(root, '.github/workflows'), { recursive: true });
    // Project CI on 24 while a stale ark-check.yml still pins 22 — Ark must follow
    // the real CI, not re-read its own outdated template.
    fs.writeFileSync(
      path.join(root, '.github/workflows/ci.yml'),
      `name: CI
jobs:
  build:
    steps:
      - uses: actions/setup-node@v4
        with:
          node-version: '24'
`
    );
    fs.writeFileSync(
      path.join(root, '.github/workflows/ark-check.yml'),
      `name: Ark architecture gate
jobs:
  ark-check:
    steps:
      - uses: actions/setup-node@v4
        with:
          node-version: '22'
`
    );

    const result = runInstallAgentGates(root, ['--force']);
    expect(result.status).toBe(0);
    const workflow = fs.readFileSync(path.join(root, '.github/workflows/ark-check.yml'), 'utf8');
    expect(workflow).toContain("node-version: '24'");
    expect(workflow).not.toContain("node-version: '22'");
  });

  it('falls back to a current-LTS Node when the project declares none', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-agent-gates-node-default-'));
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{}\n');

    const result = runInstallAgentGates(root);
    expect(result.status).toBe(0);
    const workflow = fs.readFileSync(path.join(root, '.github/workflows/ark-check.yml'), 'utf8');
    // A current LTS, not the oldest supported — defaulting high avoids the
    // "CI npm older than the lockfile's npm" failure class.
    expect(workflow).toContain("node-version: '24'");
    expect(workflow).not.toContain('node-version: 20');
    expect(workflow).not.toContain("node-version: '22'");
  });

  it('names the CI steps so an install failure does not read as an architecture failure', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-agent-gates-steps-'));
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{}\n');
    pinArkgate(root);

    const result = runInstallAgentGates(root);
    expect(result.status).toBe(0);
    const workflow = fs.readFileSync(path.join(root, '.github/workflows/ark-check.yml'), 'utf8');
    // The failing step surfaces as "Install dependencies", not an unnamed step
    // under the "Ark architecture gate" job (which misleads about the cause).
    expect(workflow).toContain('name: Install dependencies');
    expect(workflow).toContain('name: Ark architecture check');
  });

  it('keeps --baseline in the generated CI workflow when a baseline exists', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-agent-gates-baseline-'));
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{}\n');
    fs.writeFileSync(path.join(root, '.ark-baseline.json'), '{"version":1,"violations":[]}\n');

    // Regenerating the workflow (e.g. via --force on upgrade) must not drop the
    // ratchet a baselined project relies on.
    const result = runInstallAgentGates(root, ['--force']);
    expect(result.status).toBe(0);
    const workflow = fs.readFileSync(path.join(root, '.github/workflows/ark-check.yml'), 'utf8');
    expect(workflow).toContain('--strict-merge --baseline .ark-baseline.json');
  });

  it('writes only base + selected tool templates with --tools', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-agent-gates-tools-'));

    const result = runInstallAgentGates(root, ['--tools', 'claude']);
    expect(result.status).toBe(0);
    // Base gates are always written.
    expect(fs.existsSync(path.join(root, 'AGENTS.md'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.mcp.json'))).toBe(false);
    expect(fs.existsSync(path.join(root, '.github/workflows/ark-check.yml'))).toBe(true);
    // Selected tool.
    expect(fs.existsSync(path.join(root, '.claude/settings.json'))).toBe(true);
    // Unselected tools are skipped.
    expect(fs.existsSync(path.join(root, '.cursor/mcp.json'))).toBe(false);
    expect(fs.existsSync(path.join(root, '.cursor/rules/ark.mdc'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'docs/ark-codex-config.toml'))).toBe(false);
  });

  it('installs the /ark-* skills into each detected tool command location', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-agent-gates-skills-'));

    const result = runInstallAgentGates(root, [
      '--tools',
      'claude,cursor,codex,grok,windsurf,cline,copilot',
      '--with-mcp',
    ]);
    expect(result.status).toBe(0);

    const skillNames = fs
      .readdirSync(path.resolve('templates/skills'))
      .filter((file) => file.endsWith('.md'))
      .map((file) => file.replace(/\.md$/, ''));
    expect(skillNames).toContain('ark-coverage');
    expect(skillNames.length).toBeGreaterThanOrEqual(8);

    for (const name of skillNames) {
      expect(fs.existsSync(path.join(root, `.claude/skills/${name}/SKILL.md`))).toBe(true);
      expect(fs.existsSync(path.join(root, `.cursor/commands/${name}.md`))).toBe(false);
      // One project catalog. Cursor/Codex/Antigravity read `.agents/skills`.
      expect(fs.existsSync(path.join(root, `.agents/skills/${name}/SKILL.md`))).toBe(true);
      expect(fs.existsSync(path.join(root, `.codex/prompts/${name}.md`))).toBe(false);
      expect(fs.existsSync(path.join(root, `.grok/skills/${name}/SKILL.md`))).toBe(false);
      expect(fs.existsSync(path.join(root, `.windsurf/workflows/${name}.md`))).toBe(true);
      expect(fs.existsSync(path.join(root, `.clinerules/workflows/${name}.md`))).toBe(true);
      expect(fs.existsSync(path.join(root, `.github/prompts/${name}.prompt.md`))).toBe(true);
    }

    expect(fs.existsSync(path.join(root, '.grok/config.toml'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.grok/hooks/ark-write-gate.json'))).toBe(true);
    expect(fs.readFileSync(path.join(root, '.grok/config.toml'), 'utf8')).toContain(
      '[mcp_servers.ark]'
    );

    const claudeSkill = fs.readFileSync(
      path.join(root, '.claude/skills/ark-coverage/SKILL.md'),
      'utf8'
    );
    expect(claudeSkill).toContain('name: ark-coverage');
    expect(claudeSkill).toMatch(/arkgate@\S+\. /);
    // Same canonical content for every host (adapter symlink or copy).
    expect(fs.readFileSync(path.join(root, '.agents/skills/ark-coverage/SKILL.md'), 'utf8')).toBe(
      claudeSkill
    );
  });

  it('does not install skills for unselected tools', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-agent-gates-skills-scope-'));

    const result = runInstallAgentGates(root, ['--tools', 'claude']);
    expect(result.status).toBe(0);
    expect(fs.existsSync(path.join(root, '.claude/skills/ark-place/SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.cursor/commands'))).toBe(false);
    expect(fs.existsSync(path.join(root, '.codex'))).toBe(false);
  });

  it('preserves existing skill files unless --force is passed', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-agent-gates-skills-force-'));
    const target = path.join(root, '.claude/skills/ark-coverage/SKILL.md');
    const canonical = path.join(root, '.agents/skills/ark-coverage/SKILL.md');
    fs.mkdirSync(path.dirname(canonical), { recursive: true });
    fs.writeFileSync(canonical, 'customized\n');

    const skipped = runInstallAgentGates(root, ['--tools', 'claude']);
    expect(skipped.status).toBe(0);
    expect(fs.readFileSync(canonical, 'utf8')).toBe('customized\n');

    const forced = runInstallAgentGates(root, ['--tools', 'claude', '--force']);
    expect(forced.status).toBe(0);
    expect(fs.readFileSync(canonical, 'utf8')).toContain('name: ark-coverage');
  });

  it('--skills-only refreshes just the skills, leaving gate files untouched', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-skills-only-'));
    // A customized AGENTS.md and settings that a bare --force would clobber.
    fs.writeFileSync(path.join(root, 'AGENTS.md'), 'my custom contract\n');
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude/settings.json'), '{"custom":true}\n');

    const result = runInstallAgentGates(root, ['--tools', 'claude', '--skills-only', '--force']);
    expect(result.status).toBe(0);
    // Skills written...
    expect(fs.existsSync(path.join(root, '.claude/skills/ark-coverage/SKILL.md'))).toBe(true);
    // ...but the customized gate files are left exactly as they were.
    expect(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8')).toBe('my custom contract\n');
    expect(fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8')).toBe('{"custom":true}\n');
    expect(fs.existsSync(path.join(root, '.github/workflows/ark-check.yml'))).toBe(false);
    expect(fs.existsSync(path.join(root, '.mcp.json'))).toBe(false);
  });

  it('writes no skill files for kiro (steering rule only)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-agent-gates-kiro-'));

    const result = runInstallAgentGates(root, ['--tools', 'kiro']);
    expect(result.status).toBe(0);
    // Kiro's gate is its steering rule; it has no command/skill mechanism.
    expect(fs.existsSync(path.join(root, '.kiro/steering/ark.md'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.kiro/skills'))).toBe(false);
    expect(fs.existsSync(path.join(root, '.kiro/workflows'))).toBe(false);
  });

  it('auto-detects tools from existing .cursor/ directory', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-agent-gates-detect-'));
    fs.mkdirSync(path.join(root, '.cursor'), { recursive: true });

    const result = runInstallAgentGates(root);
    expect(result.status).toBe(0);
    expect(fs.existsSync(path.join(root, '.cursor/rules/ark.mdc'))).toBe(true);
    // .claude was not present, so it is not written.
    expect(fs.existsSync(path.join(root, '.claude/settings.json'))).toBe(false);
  });

  it('keeps the agent contract in sync between AGENTS.md and the Cursor rule', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-agent-gates-sync-'));
    pinArkgate(root);

    const result = runInstallAgentGates(root, ['--tools', 'cursor']);
    expect(result.status).toBe(0);
    const agents = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
    const rule = fs.readFileSync(path.join(root, '.cursor/rules/ark.mdc'), 'utf8');
    const command = 'npx ark-check --root . --config ark.config.json --strict-config';
    // The canonical command appears in both derived files.
    expect(agents).toContain(command);
    expect(rule).toContain(command);
    // Both read the contract file and name the legacy MCP resource as compatibility-only.
    expect(agents).toContain('authoritative Ark contract');
    expect(rule).toContain('authoritative Ark contract');
    expect(agents).toContain('ark://manifest');
    expect(rule).toContain('ark://manifest');
    // MCP is optional; when it is registered, both require the identity handshake first.
    expect(agents).toContain('Only if the optional Ark MCP server is registered');
    expect(rule).toContain('Only if the optional Ark MCP server is registered');
    expect(agents).toContain('ark_identity');
    expect(rule).toContain('ark_identity');
    expect(agents).toContain('project.expectedRoot');
    expect(rule).toContain('project.expectedRoot');
  });
});

describe('ark-check --init monorepo detection', () => {
  it('auto-detects package.json workspaces and writes a cross-package profile', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-init-mono-'));
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name: 'm', workspaces: ['packages/*', 'apps/*'] })
    );
    fs.mkdirSync(path.join(root, 'packages/domain/src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'packages/domain/src/order.ts'), 'export const o = 1;');

    const init = runInit(root);
    expect(init.status).toBe(0);
    expect(init.stdout).toMatch(/Monorepo detected|Multi-package/);
    const cfg = JSON.parse(fs.readFileSync(path.join(root, 'ark.config.json'), 'utf8'));
    expect(cfg.include).toEqual(expect.arrayContaining(['packages', 'apps']));
    expect(cfg.layers.map((l: { name: string }) => l.name)).toContain('DomainModel');
    // The domain package file is actually classified as DomainModel by the **/domain/** glob.
    const cov = coverageJson(root);
    const domain = cov.coverage.layers.find((l: { name: string }) => l.name === 'DomainModel');
    expect(domain.files).toBe(1);
    expect(cov.coverage.unclassified.count).toBe(0);
  });

  it('reads pnpm-workspace.yaml packages: only, ignoring other list keys', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-init-pnpm-'));
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'm' }));
    // onlyBuiltDependencies is a real pnpm list key whose items are NOT workspace globs;
    // a key-agnostic parser would wrongly pull esbuild/@parcel/watcher into `include`.
    fs.writeFileSync(
      path.join(root, 'pnpm-workspace.yaml'),
      "packages:\n  - 'libs/*'\n  - 'services/*'\nonlyBuiltDependencies:\n  - esbuild\n  - '@parcel/watcher'\n"
    );

    const init = runInit(root);
    expect(init.status).toBe(0);
    expect(init.stdout).toMatch(/Monorepo detected|Multi-package/);
    const cfg = JSON.parse(fs.readFileSync(path.join(root, 'ark.config.json'), 'utf8'));
    expect(cfg.include).toEqual(['libs', 'services']);
  });

  it('--preset monorepo works explicitly and falls back to packages+apps+libs', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-preset-mono-'));
    const init = runInit(root, ['--preset', 'monorepo']);
    expect(init.status).toBe(0);
    const cfg = JSON.parse(fs.readFileSync(path.join(root, 'ark.config.json'), 'utf8'));
    // Turborepo apps/packages + Nx libs when no workspace roots are detected.
    expect(cfg.include).toEqual(['packages', 'apps', 'libs']);
    expect(cfg.layers.map((l: { name: string }) => l.name)).toEqual([
      'DomainModel',
      'ApplicationOrchestration',
      'PresentationAdapters',
      'PersistenceAdapters',
    ]);
  });
});
