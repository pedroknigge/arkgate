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
describe('ark-check --require-gates', () => {
  function writeGovernedFixture(root: string) {
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/domain/value.ts'), 'export const value = 1;\n');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }],
        rules: [],
      })
    );
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{}\n');
  }

  it('fails when required gate files are missing', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-require-missing-'));
    writeGovernedFixture(root);

    let status = 0;
    let stdout = '';
    try {
      stdout = execFileSync(
        'node',
        [path.resolve('bin/ark-check.mjs'), '--root', root, '--require-gates', '--json'],
        { encoding: 'utf8', stdio: 'pipe' }
      );
    } catch (error) {
      const e = error as { status: number; stdout: string };
      status = e.status;
      stdout = e.stdout ?? '';
    }

    expect(status).toBe(1);
    const payload = JSON.parse(stdout) as { ok: boolean; error: string; missing: string[] };
    expect(payload.ok).toBe(false);
    expect(payload.error).toBe('missing-gates');
    expect(payload.missing).toContain('AGENTS.md');
    expect(payload.missing.join('\n')).not.toMatch(/mcp/);
    expect(payload.missing).toContain('.github/workflows/*.yml running ark-check');
  });

  it('passes once gates are installed', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-require-present-'));
    writeGovernedFixture(root);
    const install = runInstallAgentGates(root);
    expect(install.status).toBe(0);

    // Human mode: a clear "gates present" line, exit 0.
    const human = execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--require-gates'],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    expect(human).toContain('Ark gate artifacts found on disk');

    // JSON mode: require-gates stays quiet on success so the architecture check
    // owns the single JSON payload (no colliding objects).
    const json = execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--require-gates', '--json'],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    const payload = JSON.parse(json) as { ok: boolean };
    expect(payload.ok).toBe(true);
  });

  it('implies strict config and rejects incomplete layer coverage', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-require-coverage-'));
    writeGovernedFixture(root);
    fs.mkdirSync(path.join(root, 'src/loose'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/loose/unclassified.ts'), 'export const loose = 1;\n');
    expect(runInstallAgentGates(root).status).toBe(0);

    const result = spawnSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--require-gates', '--json'],
      { encoding: 'utf8' }
    );
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(1);
    const payload = JSON.parse(result.stdout) as {
      ok: boolean;
      error?: string;
      warnings: Array<{ ruleId: string }>;
    };
    expect(payload.ok).toBe(false);
    expect(payload.error).toBeUndefined();
    expect(payload.warnings.map(({ ruleId }) => ruleId)).toContain('CONFIG_UNCLASSIFIED_FILES');
  });

  it('rejects placeholder AGENTS, MCP, and non-fail-closed workflow artifacts', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-require-semantic-'));
    writeGovernedFixture(root);
    expect(runInstallAgentGates(root, ['--with-mcp']).status).toBe(0);
    const agentsPath = path.join(root, 'AGENTS.md');
    const mcpPath = path.join(root, '.mcp.json');
    const workflowPath = path.join(root, '.github/workflows/ark-check.yml');
    const realAgents = fs.readFileSync(agentsPath, 'utf8');
    const realMcp = fs.readFileSync(mcpPath, 'utf8');
    const realWorkflow = fs.readFileSync(workflowPath, 'utf8');
    expect(missingGates(root)).toEqual([]);

    fs.writeFileSync(agentsPath, 'Ark instructions\n');
    fs.writeFileSync(mcpPath, '{"mcpServers":{"ark":{"command":"npx","args":["arkgate-mcp"]}}}\n');
    fs.writeFileSync(
      workflowPath,
      'jobs:\n  ark:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo "ark-check --strict-merge"\n'
    );
    expect(hasArkAgentsContract(root)).toBe(false);
    expect(hasArkMcpRegistration(root)).toBe(false);
    expect(hasArkWorkflow(root)).toBe(false);
    expect(missingGates(root)).toEqual([
      'AGENTS.md',
      '.mcp.json ark server bound to this project (repair it, or remove the optional entry)',
      '.github/workflows/*.yml running ark-check',
    ]);

    fs.writeFileSync(agentsPath, realAgents);
    fs.writeFileSync(
      workflowPath,
      'jobs:\n  ark:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx ark-check\n'
    );
    expect(hasArkWorkflow(root)).toBe(false);
    fs.writeFileSync(
      workflowPath,
      'jobs:\n  ark:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx ark-check --strict-merge || true\n'
    );
    expect(hasArkWorkflow(root)).toBe(false);
    fs.writeFileSync(
      workflowPath,
      'jobs:\n  ark:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx ark-check --strict-merge &\n'
    );
    expect(hasArkWorkflow(root)).toBe(false);
    fs.writeFileSync(
      workflowPath,
      [
        'jobs:',
        '  ark:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - uses: pedroknigge/arkgate@v4.2.0',
        '        with:',
        '          version: 4.2.0',
        '',
      ].join('\n')
    );
    expect(hasArkWorkflow(root)).toBe(true);
    fs.writeFileSync(
      workflowPath,
      [
        'jobs:',
        '  ark:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - uses: pedroknigge/arkgate@v4.2.0',
        '        with:',
        "          strict-config: 'false'",
        '',
      ].join('\n')
    );
    expect(hasArkWorkflow(root)).toBe(false);
    fs.writeFileSync(workflowPath, realWorkflow);
    fs.writeFileSync(
      mcpPath,
      '{"mcpServers":{"ark":{"command":"echo","args":["arkgate-mcp","--root","."]}}}\n'
    );
    expect(hasArkMcpRegistration(root)).toBe(false);
    fs.writeFileSync(
      mcpPath,
      '{"mcpServers":{"ark":{"command":"npx","args":["arkgate-mcp","ark-mcp","--root","."]}}}\n'
    );
    expect(hasArkMcpRegistration(root)).toBe(false);
    fs.writeFileSync(
      mcpPath,
      JSON.stringify({
        mcpServers: {
          ark: {
            command: 'C:\\Program Files\\nodejs\\npx.cmd',
            args: [
              'arkgate-mcp.cmd',
              '--root',
              root.replaceAll('/', '\\'),
              '--config',
              `${root.replaceAll('/', '\\')}\\ark.config.json`,
            ],
          },
        },
      })
    );
    expect(hasArkMcpRegistration(root)).toBe(true);
    fs.writeFileSync(mcpPath, realMcp);
    expect(missingGates(root)).toEqual([]);
  });

  it('rejects placeholder compact Codex registration files', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-require-compact-codex-'));
    writeGovernedFixture(root);
    expect(runInstallAgentGates(root, ['--compact', '--tools', 'codex']).status).toBe(0);
    expect(missingGates(root)).toEqual([]);

    fs.writeFileSync(path.join(root, '.codex/config.toml'), '# placeholder\n');
    fs.writeFileSync(path.join(root, '.codex/hooks.json'), '{}\n');
    expect(missingGates(root)).toContain('compact host registration (codex)');
  });

  it('requires exact project-bound contracts in both compact Codex hook groups', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-require-codex-hooks-'));
    writeGovernedFixture(root);
    expect(runInstallAgentGates(root, ['--compact', '--tools', 'codex']).status).toBe(0);
    const hooksPath = path.join(root, '.codex/hooks.json');
    const generated = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
    const sessionCommand = generated.hooks.SessionStart[0].hooks[0].command as string;
    const preToolCommand = generated.hooks.PreToolUse[0].hooks[0].command as string;
    const writeHooks = (mutate: (hooks: typeof generated) => void) => {
      const hooks = JSON.parse(JSON.stringify(generated));
      mutate(hooks);
      fs.writeFileSync(hooksPath, JSON.stringify(hooks));
    };
    const writeCommands = (session: string, preTool: string) => {
      writeHooks((hooks) => {
        hooks.hooks.SessionStart[0].hooks[0].command = session;
        hooks.hooks.PreToolUse[0].hooks[0].command = preTool;
      });
    };
    const expectCompactMissing = () =>
      expect(missingGates(root)).toContain('compact host registration (codex)');

    expect(missingGates(root)).toEqual([]);

    writeCommands(sessionCommand.replace('--root .', '--root ../other'), preToolCommand);
    expectCompactMissing();

    writeCommands(
      sessionCommand.replace(' --config ark.config.json', ''),
      preToolCommand
    );
    expectCompactMissing();

    writeCommands(
      sessionCommand.replace(' --session-context', ''),
      preToolCommand
    );
    expectCompactMissing();

    writeCommands(preToolCommand, sessionCommand);
    expectCompactMissing();

    writeCommands(
      sessionCommand.replace('CODEX_PROJECT_DIR', 'OTHER_PROJECT_DIR'),
      preToolCommand
    );
    expectCompactMissing();

    writeCommands(
      sessionCommand.replace('ark.config.json', 'other.json'),
      preToolCommand
    );
    expectCompactMissing();

    for (const extra of [
      '--manifest other.json',
      '--tsconfig other.json',
      '--root .',
      '--session-context',
    ]) {
      writeCommands(sessionCommand, `${preToolCommand} ${extra}`);
      expectCompactMissing();
    }

    writeHooks((hooks) => {
      hooks.hooks.PreToolUse[0].matcher = 'Read';
    });
    expectCompactMissing();

    writeHooks((hooks) => {
      hooks.hooks.SessionStart[0].metadata = { command: sessionCommand };
      hooks.hooks.SessionStart[0].hooks[0].command = 'echo not-an-ark-hook';
    });
    expectCompactMissing();

    writeHooks((hooks) => {
      hooks.hooks.SessionStart[0].hooks[0].type = 'prompt';
    });
    expectCompactMissing();

    const argumentsOf = (command: string) => command.slice(command.indexOf(' --') + 1);
    const writeLauncher = (launcher: string, end = '') =>
      writeCommands(`${launcher} ${argumentsOf(sessionCommand)}${end}`, `${launcher} ${argumentsOf(preToolCommand)}${end}`);
    for (const own of ['bash scripts/ark-gate.sh', 'AGENT_HOST=codex node "./tools/agent hook.mjs"', 'MODE=ci npx arkgate-mcp']) {
      writeLauncher(own);
      expect(missingGates(root), own).toEqual([]);
    }
    for (const none of ['echo', 'env A=1 true', '/bin/echo', 'true || bash scripts/ark-gate.sh', 'npx arkgate-mcp ark-mcp']) {
      writeLauncher(none);
      expectCompactMissing();
    }
    writeLauncher('bash scripts/ark-gate.sh', ' || true');
    expectCompactMissing();
    writeCommands(`bash scripts/ark-gate.sh ${argumentsOf(sessionCommand)}`, 'bash scripts/ark-gate.sh --hook --root ../other --config ark.config.json');
    expectCompactMissing();

    const windowsRoot = root.replaceAll('/', '\\');
    const windowsLauncher = '"C:\\Program Files\\nodejs\\npx.cmd" arkgate-mcp.cmd';
    writeCommands(
      `${windowsLauncher} --session-context --root "${windowsRoot}" --root-env CODEX_PROJECT_DIR --config "${windowsRoot}\\ark.config.json"`,
      `${windowsLauncher} --hook --hook-repair --fail-on-new-smells --root "${windowsRoot}" --root-env CODEX_PROJECT_DIR --config "${windowsRoot}\\ark.config.json"`
    );
    expect(missingGates(root)).toEqual([]);
  });

  it('requires MCP root and config arguments to resolve to this exact project', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-require-mcp-binding-'));
    writeGovernedFixture(root);
    const mcpPath = path.join(root, '.mcp.json');
    const writeServer = (command: string, args: string[]) =>
      fs.writeFileSync(
        mcpPath,
        JSON.stringify({
          mcpServers: { ark: { command, args } },
        })
      );
    const writeMcp = (args: string[]) => writeServer('npx', ['arkgate-mcp', ...args]);
    const binding = ['--root', '.', '--config', 'ark.config.json'];

    writeMcp(['--root', path.join(root, 'other'), '--config', 'ark.config.json']);
    expect(hasArkMcpRegistration(root)).toBe(false);

    writeMcp(['--root', '.', '--config', '../ark.config.json']);
    expect(hasArkMcpRegistration(root)).toBe(false);

    writeMcp(['--root', '.', '--config', 'other.json']);
    expect(hasArkMcpRegistration(root)).toBe(false);

    writeMcp(['--root', '.']);
    expect(hasArkMcpRegistration(root)).toBe(false);

    for (const extra of [
      ['--manifest', 'other.json'],
      ['--tsconfig', 'other.json'],
      ['--hook'],
      ['--hook-repair'],
      ['--session-context'],
      ['--root-env', 'PROJECT_ROOT'],
      ['--root', 'other'],
      ['--config', 'other.json'],
      ['unexpected'],
    ]) {
      writeMcp([...binding, ...extra]);
      expect(hasArkMcpRegistration(root)).toBe(false);
    }

    writeServer('arkgate-mcp', ['--config', 'ark.config.json', '--root', '.']);
    expect(hasArkMcpRegistration(root)).toBe(true);

    writeServer('npx', ['arkgate-mcp', ...binding]);
    expect(hasArkMcpRegistration(root)).toBe(true);

    writeServer('pnpm', [
      '--config.verify-deps-before-run=false',
      'exec',
      'arkgate-mcp',
      ...binding,
    ]);
    expect(hasArkMcpRegistration(root)).toBe(true);

    writeServer('node', [path.join('bin', 'ark-mcp.mjs'), ...binding]);
    expect(hasArkMcpRegistration(root)).toBe(true);

    writeServer('C:\\Program Files\\nodejs\\npx.cmd', [
      'arkgate-mcp.cmd',
      '--root',
      root.replaceAll('/', '\\'),
      '--config',
      `${root.replaceAll('/', '\\')}\\ark.config.json`,
    ]);
    expect(hasArkMcpRegistration(root)).toBe(true);
  });

  it('rejects masked package scripts and Ark jobs gated by a statically skipped need', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-require-workflow-binding-'));
    writeGovernedFixture(root);
    fs.mkdirSync(path.join(root, '.github/workflows'), { recursive: true });
    const workflowPath = path.join(root, '.github/workflows/ark-check.yml');
    const writeScript = (script: string) =>
      fs.writeFileSync(
        path.join(root, 'package.json'),
        JSON.stringify({ scripts: { 'check:architecture': script } })
      );

    writeScript('npx ark-check --strict; exit 0');
    fs.writeFileSync(
      workflowPath,
      'jobs:\n  ark:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm run check:architecture\n'
    );
    expect(hasArkWorkflow(root)).toBe(false);

    writeScript('npx ark-check --strict & exit /b 0');
    expect(hasArkWorkflow(root)).toBe(false);

    writeScript('npx ark-check --strict && exit 0');
    expect(hasArkWorkflow(root)).toBe(true);

    writeScript('npx ark-check --strict-merge');
    fs.writeFileSync(
      workflowPath,
      [
        'jobs:',
        '  prep:',
        '    if: ${{ false }}',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: echo skipped',
        '  ark:',
        '    needs: prep',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: npm run check:architecture',
        '',
      ].join('\n')
    );
    expect(hasArkWorkflow(root)).toBe(false);

    fs.writeFileSync(
      workflowPath,
      [
        'jobs:',
        '  prep:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: echo ready',
        '  ark:',
        '    needs: prep',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: npm run check:architecture',
        '',
      ].join('\n')
    );
    expect(hasArkWorkflow(root)).toBe(true);
  });

  it('accepts a custom CI workflow that runs the architecture check', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-require-custom-ci-'));
    writeGovernedFixture(root);
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        scripts: { 'check:architecture': 'npx ark-check --strict-merge' },
      })
    );
    expect(runInstallAgentGates(root).status).toBe(0);
    fs.writeFileSync(
      path.join(root, '.github/workflows/ark-check.yml'),
      [
        'name: CI',
        'on: [pull_request]',
        'jobs:',
        '  test:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: npm run check:architecture',
        '',
      ].join('\n')
    );

    const json = execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--require-gates', '--json'],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    const payload = JSON.parse(json) as { ok: boolean; error?: string };
    expect(payload.ok).toBe(true);
    expect(payload.error).toBeUndefined();
  });

  it('accepts a CI workflow that invokes the ArkGate Action', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-require-action-ci-'));
    writeGovernedFixture(root);
    expect(runInstallAgentGates(root).status).toBe(0);
    fs.writeFileSync(
      path.join(root, '.github/workflows/ark-check.yml'),
      [
        'name: Ark',
        'on: [pull_request]',
        'jobs:',
        '  ark:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        "      - uses: 'pedroknigge/arkgate@v4.2.0'",
        '',
      ].join('\n')
    );

    const json = execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--require-gates', '--json'],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    expect((JSON.parse(json) as { ok: boolean }).ok).toBe(true);
  });

  it('keeps the merge profile host-agnostic and requires hooks only for an explicit host', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-strict-hook-'));
    fs.mkdirSync(path.join(root, 'src', 'domain'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'domain', 'value.ts'), 'export const value = 1;\n');
    expect(
      spawnSync('node', [path.resolve('bin/ark-check.mjs'), '--root', root, '--init'], {
        encoding: 'utf8',
      }).status
    ).toBe(0);
    expect(runInstallAgentGates(root, ['--tools', 'cursor']).status).toBe(0);

    const merge = spawnSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--strict', '--json'],
      { encoding: 'utf8' }
    );
    expect(merge.status, `${merge.stdout}\n${merge.stderr}`).toBe(0);

    const result = spawnSync(
      'node',
      [
        path.resolve('bin/ark-check.mjs'),
        '--root',
        root,
        '--strict',
        '--require-write-hook',
        'claude',
        '--json',
      ],
      { encoding: 'utf8' }
    );
    expect(result.status).toBe(1);
    const payload = JSON.parse(result.stdout) as { missing: string[] };
    expect(payload.missing).toContain('claude hard-write hook');
  });
});

describe('ark init', () => {
  it('runs the explicit non-interactive setup end to end (no install lifecycle script)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-init-cli-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/domain/order.ts'), 'export const order = true;\n');

    const result = runArkInit(root, ['--yes']);
    expect(result.status).toBe(0);
    expect(fs.existsSync(path.join(root, 'ark.config.json'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'AGENTS.md'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.github/workflows/ark-check.yml'))).toBe(true);
    expect(result.stdout).toContain('Ark agent gate templates');
    expect(result.stdout).toContain('Ark check passed');
  });

  it('routes a mature repo to the adoption flow when a preset starter governs a thin slice', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-brownfield-'));
    // A mature Next.js-shaped repo: lots of files, but only a framework `kernel/domain`
    // matches the hexagonal wildcards — the exact case that yields a thin, mis-scoped starter.
    fs.mkdirSync(path.join(root, 'src/app'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/kernel/domain'), { recursive: true });
    for (let i = 0; i < 160; i += 1) {
      fs.writeFileSync(path.join(root, `src/app/p${i}.tsx`), `export const a${i} = ${i};\n`);
    }
    fs.writeFileSync(path.join(root, 'src/kernel/domain/contracts.ts'), 'export const x = 1;\n');

    const init = runInit(root, ['--preset', 'hexagonal']);
    expect(init.status).toBe(0);
    expect(init.stdout).toContain('existing codebase');
    expect(init.stdout).toContain('--recommend --write-plan');
    expect(init.stdout).toContain('/ark-adopt');
  });

  it('does NOT show the adoption notice on a small greenfield repo', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-greenfield-notice-'));
    const init = runInit(root, ['--preset', 'hexagonal']);
    expect(init.status).toBe(0);
    expect(init.stdout).not.toContain('existing codebase');
  });

  it('`ark --help` / `ark help` print usage and exit 0 (flag in the command position)', () => {
    const run = (args: string[]) => {
      try {
        const stdout = execFileSync('node', [path.resolve('bin/ark.mjs'), ...args], {
          encoding: 'utf8',
          stdio: 'pipe',
        });
        return { status: 0, stdout };
      } catch (error) {
        const e = error as { status: number; stdout: string };
        return { status: e.status, stdout: e.stdout ?? '' };
      }
    };
    for (const args of [['--help'], ['-h'], ['help']]) {
      const res = run(args);
      expect(res.status, `ark ${args.join(' ')}`).toBe(0);
      expect(res.stdout).toContain('arkgate (alias ark)');
      expect(res.stdout).toContain('arkgate-check --doctor');
      expect(res.stdout).not.toContain('Unknown command');
      expect(res.stdout).not.toMatch(/Team parliament/i);
    }
    // A genuinely unknown command still errors.
    expect(run(['bogus']).status).toBe(2);
  });

  it('`ark start --yes` guides setup end to end: shape → config → compact gates → plan', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-start-'));
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"fresh"}\n');
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    let out = '';
    let status = 0;
    try {
      out = execFileSync(
        'node',
        [path.resolve('bin/ark.mjs'), 'start', '--yes', '--apply', '--no-install', '--root', root],
        {
        encoding: 'utf8',
        stdio: 'pipe',
        }
      );
    } catch (error) {
      const e = error as { status: number; stdout: string };
      out = e.stdout ?? '';
      status = e.status;
    }
    expect(status).toBe(0);
    // Plain-language analysis and the exact preview are shown before applying.
    expect(out).toContain('Your project looks like');
    // Apply path prints "Files create/edit/delete"; preview prints "Files to create/edit/delete".
    expect(out).toMatch(/Files (to )?create\/edit\/delete/);
    expect(out).toContain('Projected governed coverage');
    expect(out).toContain('Applied');
    // It actually set things up — and left the gates active so it "stays that way"
    // (the enforcement handoff): config, compact agent router, and CI gate.
    expect(fs.existsSync(path.join(root, 'ark.config.json'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'AGENTS.md'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.github/workflows/ark-check.yml'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.ark/reports/origin.json'))).toBe(false);
    expect(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8')).toContain('## Compact router');
    expect(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8')).not.toContain('## Skill routing (expert depth');
    expect(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8')).toContain(
      'Only if the optional Ark MCP server is registered'
    );
    expect(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8')).toContain('ark://manifest');
    expect(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8')).toContain('ark_identity');
  });

  it('`ark start` adopts an established codebase (detection, not a wildcard preset)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-start-mature-'));
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"big"}\n');
    fs.mkdirSync(path.join(root, 'src/app'), { recursive: true });
    for (let i = 0; i < 160; i += 1) {
      fs.writeFileSync(path.join(root, `src/app/p${i}.tsx`), `export const a${i} = ${i};\n`);
    }
    const out = execFileSync(
      'node',
      [path.resolve('bin/ark.mjs'), 'start', '--yes', '--apply', '--no-install', '--root', root],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    expect(out).toMatch(/UI-focused repository|frontend-surface/);
    expect(out).toContain('layers populated, so no layer rule can fail yet');
    expect(out).toContain('100% of in-scope files classified');
    expect(out).not.toContain('Projected governed coverage: 100%');
  });

  it('`ark start` defaults to a complete read-only JSON preview and --apply writes its bytes', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-start-preview-'));
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"preview"}\n');
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/index.ts'), 'export const value = 1;\n');
    const before = fs.readdirSync(root, { recursive: true }).map(String).sort();
    const raw = execFileSync('node', [path.resolve('bin/ark.mjs'), 'start', '--root', root, '--no-install', '--no-strict', '--json'], { encoding: 'utf8' });
    const preview = JSON.parse(raw) as {
      readOnly: boolean;
      changes: Array<{ path: string; afterHash: string | null; afterBase64: string | null }>;
      commands: string[];
      projectedCoverage: { percent: number | null };
    };
    expect(preview.readOnly).toBe(true);
    expect(preview.changes.some((change) => change.path === 'ark.config.json')).toBe(true);
    expect(preview.commands.some((command) => command.includes('--coverage'))).toBe(true);
    expect(typeof preview.projectedCoverage.percent).toBe('number');
    expect(fs.readdirSync(root, { recursive: true }).map(String).sort()).toEqual(before);

    const appliedPreview = JSON.parse(execFileSync('node', [path.resolve('bin/ark.mjs'), 'start', '--root', root, '--no-install', '--no-strict', '--apply', '--json'], { encoding: 'utf8' })) as typeof preview;
    expect(fs.existsSync(path.join(root, 'ark.config.json'))).toBe(true);
    for (const change of appliedPreview.changes.filter((item) => item.afterBase64)) {
      const applied = fs.readFileSync(path.join(root, change.path));
      expect(`sha256:${crypto.createHash('sha256').update(applied).digest('hex')}`).toBe(change.afterHash);
    }
  });

  it('`ark upgrade --no-install` previews managed assets and `update` remains an alias', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-upgrade-'));
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"demo"}\n');
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{}\n');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [{ name: 'DomainModel', patterns: ['src/domain/**'], optional: true }],
        rules: [],
      })
    );
    const before = fs.readdirSync(root, { recursive: true }).map(String).sort();
    const report = JSON.parse(
      execFileSync(
        'node',
        [
          path.resolve('bin/ark.mjs'),
          'upgrade',
          '--no-install',
          '--no-strict',
          '--tools',
          'claude',
          '--json',
          '--root',
          root,
        ],
        { encoding: 'utf8', stdio: 'pipe' }
      )
    ) as { readOnly: boolean; applied: boolean; summary: { changed: number } };
    expect(report.readOnly).toBe(true);
    expect(report.applied).toBe(false);
    expect(report.summary.changed).toBeGreaterThan(0);
    expect(fs.readdirSync(root, { recursive: true }).map(String).sort()).toEqual(before);
    // `update` is an accepted alias for `upgrade`.
    const alias = execFileSync(
      'node',
      [
        path.resolve('bin/ark.mjs'),
        'update',
        '--tools',
        'claude',
        '--no-install',
        '--no-strict',
        '--root',
        root,
      ],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    expect(alias).toContain('Ark managed upgrade preview');
  });

  it('generated CI enables corepack before actions/setup-node so pnpm cache resolves', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-ci-order-'));
    fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), '\n');
    pinArkgate(root);
    expect(runInstallAgentGates(root, ['--tools', 'claude']).status).toBe(0);
    const workflow = fs.readFileSync(path.join(root, '.github/workflows/ark-check.yml'), 'utf8');
    expect(workflow).toContain('corepack enable');
    // corepack must be enabled BEFORE setup-node, or `cache: pnpm` fails on a fresh runner.
    expect(workflow.indexOf('corepack enable')).toBeLessThan(workflow.indexOf('actions/setup-node'));
  });
});

describe('ark-check --install-agent-gates instruction-tier tools', () => {
  const RULE_FILES: Record<string, string> = {
    windsurf: '.windsurf/rules/ark.md',
    cline: '.clinerules/ark.md',
    copilot: '.github/copilot-instructions.md',
    kiro: '.kiro/steering/ark.md',
    roo: '.roo/rules/ark.md',
    continue: '.continue/rules/ark.md',
    gemini: 'GEMINI.md',
  };

  it('writes the shared instruction rule for explicitly selected tools', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-gates-tier-'));
    pinArkgate(root);
    const result = runInstallAgentGates(root, [
      '--tools',
      'windsurf,cline,copilot,kiro,roo,continue,gemini',
    ]);
    expect(result.status).toBe(0);

    const agents = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
    for (const file of Object.values(RULE_FILES)) {
      const rule = fs.readFileSync(path.join(root, file), 'utf8');
      // Same canonical contract: check command and bound/compatibility manifest surfaces cannot drift.
      expect(rule).toContain('npx ark-check --root . --config ark.config.json --strict-config');
      expect(rule).toContain('ark://manifest');
      expect(agents).toContain('ark://manifest');
    }
    // Full-gate tools were not selected.
    expect(fs.existsSync(path.join(root, '.claude/settings.json'))).toBe(false);
    expect(fs.existsSync(path.join(root, '.cursor/rules/ark.mdc'))).toBe(false);
    // Rule-only tools get no /ark-* skill files (like kiro).
    expect(fs.existsSync(path.join(root, '.roo/rules/ark-place.md'))).toBe(false);
    expect(fs.existsSync(path.join(root, '.continue/rules/ark-place.md'))).toBe(false);
  });

  it('auto-detects instruction-tier tools from their config directories', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-gates-tier-detect-'));
    fs.mkdirSync(path.join(root, '.windsurf'), { recursive: true });
    fs.mkdirSync(path.join(root, '.clinerules'), { recursive: true });
    fs.mkdirSync(path.join(root, '.kiro'), { recursive: true });
    fs.mkdirSync(path.join(root, '.roo'), { recursive: true });
    fs.mkdirSync(path.join(root, '.continue'), { recursive: true });
    fs.mkdirSync(path.join(root, '.gemini'), { recursive: true });

    const result = runInstallAgentGates(root);
    expect(result.status).toBe(0);
    expect(fs.existsSync(path.join(root, RULE_FILES.windsurf))).toBe(true);
    expect(fs.existsSync(path.join(root, RULE_FILES.cline))).toBe(true);
    expect(fs.existsSync(path.join(root, RULE_FILES.kiro))).toBe(true);
    expect(fs.existsSync(path.join(root, RULE_FILES.roo))).toBe(true);
    expect(fs.existsSync(path.join(root, RULE_FILES.continue))).toBe(true);
    expect(fs.existsSync(path.join(root, RULE_FILES.gemini))).toBe(true);
    // copilot has no directory signal and must stay explicit-only.
    expect(fs.existsSync(path.join(root, RULE_FILES.copilot))).toBe(false);
  });
});
