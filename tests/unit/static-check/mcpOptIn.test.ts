import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assessCodexHomeMcp,
  codexHomeHasOwnOrBrokenArk,
  codexProjectSlug,
  wireCodexMcp,
} from '../../../bin/lib/codex-home.mjs';
import { missingGates } from '../../../bin/lib/gate-files.mjs';
import { runMigrateCommands } from '../../../bin/lib/install-migrate.mjs';
import { applyManagedUpgrade, planManagedUpgrade } from '../../../bin/lib/managed-upgrade.mjs';
import {
  MCP_REGISTRATION_FILES,
  arkMcpRegistrationState,
  mcpRegistrationFilesFor,
  refreshArkMcpRegistration,
  registerArkMcp,
  removeArkMcpRegistration,
} from '../../../bin/lib/mcp-registration.mjs';
import { arkMcpCommandParts } from '../../../bin/lib/package-manager.mjs';
import { pinDependentGateFiles } from '../../../bin/lib/pin-dependent-gates.mjs';
import { tomlKeys } from '../../../bin/lib/toml-keys.mjs';
import { detectWritePathCapabilities } from '../../../bin/lib/write-path-detect.mjs';

const ARK_CHECK = path.resolve('bin/ark-check.mjs');
const LAUNCHER = 'node_modules/arkgate/bin/ark-mcp.mjs';
const FLAGS = ['--root', '.', '--config', 'ark.config.json'];
const HOST_FILE = {
  claude: '.mcp.json',
  cursor: '.cursor/mcp.json',
  codex: '.codex/config.toml',
  grok: '.grok/config.toml',
  antigravity: '.agents/mcp_config.json',
  opencode: 'opencode.json',
  fx: '.mcp.json',
} as const;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function write(root: string, relativePath: string, content: string | object) {
  const file = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`);
}

function read(root: string, relativePath: string) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

function project(pkg: object = { devDependencies: { arkgate: '4.10.2' } }) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-mcp-opt-in-')));
  roots.push(root);
  write(root, 'package.json', { name: 'app', version: '1.0.0', ...pkg });
  write(root, 'ark.config.json', {
    include: ['src'],
    layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }],
    rules: [],
  });
  write(root, 'src/domain/order.ts', 'export const order = 1;\n');
  return root;
}

function registrations(root: string) {
  return MCP_REGISTRATION_FILES.filter((file) => fs.existsSync(path.join(root, file)));
}

function install(root: string, ...flags: string[]) {
  const result = spawnSync(
    process.execPath,
    [ARK_CHECK, '--install-agent-gates', '--root', root, ...flags],
    { encoding: 'utf8' }
  );
  expect(result.status, result.stderr || result.stdout).toBe(0);
  return result.stdout;
}

const wrapper = (extra: object = {}) => ({
  mcpServers: {
    other: { command: 'node', args: ['other.mjs'] },
    ark: {
      type: 'stdio',
      command: 'pnpm',
      args: ['--config.verify-deps-before-run=false', 'exec', 'arkgate-mcp', ...FLAGS],
      ...extra,
    },
  },
});

describe('install: the Ark MCP server is opt-in', () => {
  const tools = Object.keys(HOST_FILE).join(',');

  it('registers no host by default', () => {
    const root = project();
    install(root, '--tools', tools);
    expect(registrations(root)).toEqual([]);
    expect(fs.existsSync(path.join(root, '.claude/settings.json'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.codex/hooks.json'))).toBe(true);
    expect(missingGates(root)).toEqual([]);
  });

  it('--with-mcp registers every selected host with a direct node launch', () => {
    const root = project();
    install(root, '--tools', tools, '--with-mcp');
    expect(registrations(root)).toEqual([...MCP_REGISTRATION_FILES]);
    for (const file of MCP_REGISTRATION_FILES) {
      expect(arkMcpRegistrationState(file, read(root, file)), file).toEqual({
        state: 'managed',
        command: 'node',
        args: [LAUNCHER, ...FLAGS],
        flags: FLAGS,
      });
    }
  });

  it.each(Object.entries(HOST_FILE))('--with-mcp for %s touches only %s', (host, file) => {
    expect(mcpRegistrationFilesFor(new Set([host]))).toEqual([file]);
  });

  it('--with-mcp for fx writes the documented command-array form and no secrets', () => {
    const root = project();
    install(root, '--tools', 'fx', '--with-mcp');
    const ark = JSON.parse(read(root, '.mcp.json')).mcpServers.ark;
    expect(ark.type).toBe('stdio');
    expect(ark.command).toEqual(['node', LAUNCHER, ...FLAGS]);
    expect(ark.args).toBeUndefined();
    expect(JSON.stringify(ark)).not.toMatch(/api[_-]?key|token|secret|password/i);
    expect(arkMcpRegistrationState('.mcp.json', read(root, '.mcp.json'))).toEqual({
      state: 'managed',
      command: 'node',
      args: [LAUNCHER, ...FLAGS],
      flags: FLAGS,
    });
  });

  it('a reinstall keeps an emptied mcpServers object and refreshes a wrapper launch', () => {
    const root = project();
    write(root, '.cursor/mcp.json', '{\n  "mcpServers": {}\n}\n');
    write(root, '.mcp.json', wrapper({ env: { TOKEN: 'keep' } }));
    install(root, '--tools', 'claude,cursor', '--force');
    expect(read(root, '.cursor/mcp.json')).toBe('{\n  "mcpServers": {}\n}\n');
    const { ark, other } = JSON.parse(read(root, '.mcp.json')).mcpServers;
    expect(ark).toEqual({
      type: 'stdio',
      command: 'node',
      args: [LAUNCHER, ...FLAGS],
      env: { TOKEN: 'keep' },
    });
    expect(other).toEqual({ command: 'node', args: ['other.mjs'] });
  });
});

describe('launch command', () => {
  const launch = (root: string) => {
    const { command, args } = arkMcpCommandParts(root, FLAGS);
    return [command, ...args.slice(0, args.length - FLAGS.length)];
  };

  it('uses node when arkgate is a dependency, also under pnpm and with a node_modules linker', () => {
    const plain = project();
    expect(launch(plain)).toEqual(['node', LAUNCHER]);
    write(plain, 'pnpm-lock.yaml', '');
    expect(launch(plain)).toEqual(['node', LAUNCHER]);

    const berry = project({ packageManager: 'yarn@4.5.0', devDependencies: { arkgate: '4.10.2' } });
    write(berry, 'yarn.lock', '');
    write(berry, '.yarnrc.yml', 'nodeLinker: node-modules\n');
    expect(launch(berry)).toEqual(['node', LAUNCHER]);
  });

  it('keeps the runner under Yarn Plug\'n\'Play and without a pin', () => {
    const berry = project({ packageManager: 'yarn@4.5.0', devDependencies: { arkgate: '4.10.2' } });
    write(berry, 'yarn.lock', '');
    expect(launch(berry)[0]).toBe('yarn');
    const pnp = project();
    write(pnp, '.pnp.cjs', '');
    expect(launch(pnp)[0]).not.toBe('node');
    expect(launch(project({}))[0]).toBe('npx');
  });

  it('points a workspace package at the node_modules that holds arkgate', () => {
    const workspace = project({ workspaces: ['packages/*'] });
    const pkg = path.join(workspace, 'packages/api');
    write(workspace, 'packages/api/package.json', {
      name: 'api',
      devDependencies: { arkgate: '4.10.2' },
    });
    expect(launch(pkg)[0]).toBe('npx');
    write(workspace, LAUNCHER, '');
    expect(launch(pkg)).toEqual(['node', `../../${LAUNCHER}`]);
    write(pkg, LAUNCHER, '');
    expect(launch(pkg)).toEqual(['node', LAUNCHER]);
  });

  it('a pnpm workspace package owns its node_modules link', () => {
    const workspace = project();
    write(workspace, 'pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
    write(workspace, 'packages/api/package.json', {
      name: 'api',
      devDependencies: { arkgate: '4.10.2' },
    });
    expect(launch(path.join(workspace, 'packages/api'))).toEqual(['node', LAUNCHER]);
  });
});

describe('an existing registration belongs to the user', () => {
  const runners: [string, string[]][] = [
    ['npx', ['arkgate-mcp']],
    ['npx', ['-y', '-p', 'arkgate@4.9.0', 'arkgate-mcp']],
    ['pnpm', ['exec', 'ark-mcp']],
    ['pnpm', ['--config.verify-deps-before-run=false', 'exec', 'arkgate-mcp']],
    ['yarn', ['arkgate-mcp']],
    ['bunx', ['arkgate-mcp']],
  ];

  it.each(runners)('refreshes %s %j to node', (command, prefix) => {
    const root = project();
    const text = JSON.stringify({ mcpServers: { ark: { command, args: [...prefix, ...FLAGS] } } });
    const next = JSON.parse(refreshArkMcpRegistration('.mcp.json', text, root));
    expect(next.mcpServers.ark).toEqual({ command: 'node', args: [LAUNCHER, ...FLAGS] });
  });

  it.each([
    ['a wrapper script', { command: './scripts/ark.sh', args: ['arkgate-mcp', ...FLAGS] }],
    ['a launcher elsewhere', { command: 'node', args: ['/opt/ark/bin/ark-mcp.mjs', ...FLAGS] }],
    ['another working directory', { command: 'npx', args: ['arkgate-mcp', ...FLAGS], cwd: 'sub' }],
    ['a changed npx prefix', { command: 'npx', args: ['--offline', 'arkgate-mcp', ...FLAGS] }],
  ])('keeps %s', (_name, ark) => {
    const root = project();
    const text = JSON.stringify({ mcpServers: { ark } });
    expect(arkMcpRegistrationState('.mcp.json', text).state).toBe('custom');
    expect(refreshArkMcpRegistration('.mcp.json', text, root)).toBe(text);
    expect(registerArkMcp('.mcp.json', text, root)).toBeNull();
    expect(JSON.parse(registerArkMcp('.mcp.json', text, root, true)).mcpServers.ark.args).toEqual([
      LAUNCHER,
      ...FLAGS,
    ]);
  });

  it('does not trade a node launcher for a runner in a checkout without node_modules', () => {
    const root = project({});
    const text = JSON.stringify({ mcpServers: { ark: { command: 'node', args: [LAUNCHER, ...FLAGS] } } });
    expect(refreshArkMcpRegistration('.mcp.json', text, root)).toBe(text);
  });

  it('moves a node launcher to the runner after a move to Plug\'n\'Play', () => {
    const text = JSON.stringify({ mcpServers: { ark: { command: 'node', args: [LAUNCHER, ...FLAGS] } } });
    const root = project({ packageManager: 'yarn@4.1.0', devDependencies: { arkgate: '4.10.2' } });
    write(root, 'yarn.lock', '');
    expect(refreshArkMcpRegistration('.mcp.json', text, root)).toBe(text);
    write(root, '.pnp.cjs', '');
    expect(JSON.parse(refreshArkMcpRegistration('.mcp.json', text, root)).mcpServers.ark).toEqual({
      command: 'yarn',
      args: ['arkgate-mcp', ...FLAGS],
    });

    const workspace = project({ workspaces: ['packages/*'] });
    write(workspace, 'packages/api/package.json', { name: 'api', devDependencies: { arkgate: '4.10.2' } });
    const pkg = path.join(workspace, 'packages/api');
    expect(refreshArkMcpRegistration('.mcp.json', text, pkg)).toBe(text);
    write(workspace, '.pnp.cjs', '');
    expect(refreshArkMcpRegistration('.mcp.json', text, pkg)).not.toContain('"node"');
  });

  it('keeps TOML user keys, sub-tables, and sibling servers', () => {
    const root = project();
    const text = [
      'model = "x"',
      '',
      '[mcp_servers.ark]',
      'command = "npx"',
      'args = ["arkgate-mcp", "--root", ".", "--config", "ark.config.json"]',
      'startup_timeout_sec = 40',
      '',
      '[mcp_servers.ark.env]',
      'TOKEN = "keep"',
      '',
      '[mcp_servers.other]',
      'command = "other"',
      '',
    ].join('\n');
    const next = refreshArkMcpRegistration('.codex/config.toml', text, root);
    expect(next).toBe(
      text
        .replace('command = "npx"', 'command = "node"')
        .replace('"arkgate-mcp"', `"${LAUNCHER}"`)
    );
  });

  it('leaves TOML args it cannot read on one line as they are', () => {
    const text =
      '[mcp_servers.ark]\ncommand = "npx"\nargs = [\n  "arkgate-mcp",\n  "--root", ".",\n]\n';
    expect(arkMcpRegistrationState('.codex/config.toml', text).state).toBe('custom');
    expect(refreshArkMcpRegistration('.codex/config.toml', text, project())).toBe(text);
  });

  it.each([
    ['a value with the word ark', '[mcp_servers.docs]\nargs = ["docs-mcp", "/home/me/ark/notes"]\n'],
    ['a server with a longer name', '[mcp_servers.ark-notes]\ncommand = "x"\n'],
    ['another table named ark', '[mcp_servers.docs]\ncommand = "x"\n[profiles.ark]\nmodel = "m"\n'],
    ['a comment', '[mcp_servers.docs] # not ark\ncommand = "x"\n# [mcp_servers.ark]\n'],
    ['a multi-line string', '[mcp_servers]\nnote = \'\'\'\nark = {}\n\'\'\'\n'],
  ])('%s in TOML is not an Ark server', (_name, text) => {
    const root = project();
    for (const file of ['.codex/config.toml', '.grok/config.toml']) {
      expect(arkMcpRegistrationState(file, text), file).toEqual({ state: 'absent' });
      expect(removeArkMcpRegistration(file, text, root)).toEqual({ status: 'absent' });
      const next = registerArkMcp(file, text, root) ?? '';
      expect(next.startsWith(text.trimEnd()), file).toBe(true);
      expect(arkMcpRegistrationState(file, next).state).toBe('managed');
    }
  });

  it.each([
    ['an inline table', '[mcp_servers]\nark = { command = "npx", args = ["arkgate-mcp"] }\n'],
    ['a nested inline table', 'mcp_servers = { docs = { command = "x" }, ark = { command = "y" } }\n'],
    ['dotted keys', 'mcp_servers.ark.command = "npx"\n'],
    ['quoted dotted keys', '["mcp_servers"]\n\'ark\'.command = "npx"\n'],
    ['a sub-table only', '[mcp_servers.ark.env]\nTOKEN = "keep"\n'],
    ['text that names ark but is not TOML', '[mcp_servers]\nark = = 1\n'],
  ])('never adds a second definition beside %s, also with force', (_name, text) => {
    const root = project();
    expect(arkMcpRegistrationState('.codex/config.toml', text).state).toBe('custom');
    expect(registerArkMcp('.codex/config.toml', text, root)).toBeNull();
    expect(registerArkMcp('.codex/config.toml', text, root, true)).toBeNull();
  });

  it('does not extend an inline mcp_servers table, which TOML forbids', () => {
    const text = 'mcp_servers = { docs = { command = "x" } }\n';
    expect(arkMcpRegistrationState('.codex/config.toml', text).state).toBe('absent');
    expect(registerArkMcp('.codex/config.toml', text, project(), true)).toBeNull();
  });

  it('removal keeps sibling servers and refuses a customized entry', () => {
    const root = project();
    const siblings = removeArkMcpRegistration('.mcp.json', JSON.stringify(wrapper()), root);
    expect(siblings.status).toBe('removed');
    expect(JSON.parse(siblings.text ?? '')).toEqual({
      mcpServers: { other: { command: 'node', args: ['other.mjs'] } },
    });
    expect(
      removeArkMcpRegistration('.mcp.json', JSON.stringify(wrapper({ env: { A: '1' } })), root)
    ).toEqual({ status: 'customized' });
    for (const file of MCP_REGISTRATION_FILES) {
      expect(removeArkMcpRegistration(file, registerArkMcp(file, '', root), root), file).toEqual({
        status: 'removed',
        text: null,
      });
    }
  });

  it('--migrate-commands does not rename the .mjs launcher', () => {
    const root = project();
    const text = `${JSON.stringify({ mcpServers: { ark: { command: 'node', args: [LAUNCHER, ...FLAGS] } } }, null, 2)}\n`;
    write(root, '.mcp.json', text);
    runMigrateCommands(root);
    expect(read(root, '.mcp.json')).toBe(text);
  });

  it('a node registration needs the arkgate pin', () => {
    const root = project({});
    write(root, '.mcp.json', registerArkMcp('.mcp.json', '', project()));
    write(root, '.codex/config.toml', registerArkMcp('.codex/config.toml', '', project()));
    expect(pinDependentGateFiles(root)).toEqual(['.mcp.json', '.codex/config.toml']);
  });
});

describe('upgrade', () => {
  const tools = ['claude', 'cursor', 'codex', 'grok', 'antigravity', 'opencode'];
  const upgrade = (root: string) => {
    const plan = planManagedUpgrade(root, { tools });
    applyManagedUpgrade(root, plan, plan.planDigest);
    return plan;
  };
  const mcpAssets = (plan: { assets: { kind: string; path: string; action: string }[] }) =>
    plan.assets.filter((asset) => asset.kind === 'mcp').map((asset) => [asset.path, asset.action]);

  it('never adds a registration, and an empty mcpServers object stays empty', () => {
    const root = project();
    write(root, '.cursor/mcp.json', '{ "mcpServers": {} }\n');
    expect(mcpAssets(upgrade(root))).toEqual([]);
    expect(registrations(root)).toEqual(['.cursor/mcp.json']);
    expect(read(root, '.cursor/mcp.json')).toBe('{ "mcpServers": {} }\n');
  });

  it('moves a generated wrapper to node, keeps user keys, and then has nothing to do', () => {
    const root = project();
    write(root, '.mcp.json', wrapper({ env: { TOKEN: 'keep' } }));
    write(root, 'opencode.json', {
      theme: 'mine',
      mcp: { ark: { type: 'local', command: ['npx', 'arkgate-mcp', ...FLAGS], enabled: false } },
    });
    const custom = `${JSON.stringify({ mcpServers: { ark: { command: './ark.sh', args: [] } } })}\n`;
    write(root, '.cursor/mcp.json', custom);
    expect(mcpAssets(upgrade(root))).toEqual([
      ['.cursor/mcp.json', 'none'],
      ['.mcp.json', 'update'],
      ['opencode.json', 'update'],
    ]);
    expect(JSON.parse(read(root, '.mcp.json')).mcpServers).toEqual({
      other: { command: 'node', args: ['other.mjs'] },
      ark: { type: 'stdio', command: 'node', args: [LAUNCHER, ...FLAGS], env: { TOKEN: 'keep' } },
    });
    expect(JSON.parse(read(root, 'opencode.json'))).toEqual({
      theme: 'mine',
      mcp: { ark: { type: 'local', command: ['node', LAUNCHER, ...FLAGS], enabled: false } },
    });
    expect(read(root, '.cursor/mcp.json')).toBe(custom);
    expect(mcpAssets(planManagedUpgrade(root, { tools })).map(([, action]) => action)).toEqual([
      'none',
      'none',
      'none',
    ]);
  });

  it('a manifest that still records MCP files does not bring a removed one back', () => {
    const root = project();
    upgrade(root);
    const manifest = JSON.parse(read(root, 'ark.managed.json'));
    const recorded = manifest.assets[0];
    manifest.assets.push(
      { ...recorded, path: '.mcp.json', templateId: 'gate:.mcp.json' },
      { ...recorded, path: '.codex/config.toml', templateId: 'gate:.codex/config.toml', scope: 'toml-section' }
    );
    manifest.assets.sort((a: { path: string }, b: { path: string }) => a.path.localeCompare(b.path));
    write(root, 'ark.managed.json', manifest);
    upgrade(root);
    expect(registrations(root)).toEqual([]);
    expect(read(root, 'ark.managed.json')).not.toMatch(/mcp\.json|config\.toml/);
  });

  it('leaves a registration behind a link alone', () => {
    const root = project();
    const shared = project();
    write(shared, 'shared.json', wrapper());
    fs.symlinkSync(path.join(shared, 'shared.json'), path.join(root, '.mcp.json'));
    expect(mcpAssets(upgrade(root))).toEqual([['.mcp.json', 'none']]);
    expect(JSON.parse(read(shared, 'shared.json'))).toEqual(wrapper());
  });
});

describe('verdicts', () => {
  it('a registration bound to another project is still a missing gate; no registration is not', () => {
    const root = project();
    install(root, '--tools', 'claude');
    expect(missingGates(root)).toEqual([]);
    write(root, '.mcp.json', {
      mcpServers: { ark: { command: 'npx', args: ['arkgate-mcp', '--root', '../other', '--config', 'ark.config.json'] } },
    });
    expect(missingGates(root)).toEqual([expect.stringContaining('.mcp.json ark server bound to this project')]);
    write(root, '.mcp.json', '{ "mcpServers": {} }\n');
    expect(missingGates(root)).toEqual([]);
  });

  it('an unreadable registry file is a missing gate only when it names an Ark server', () => {
    const root = project();
    install(root, '--tools', 'cursor', '--compact');
    const commented = (server: string) => `{\n  // team servers\n  "mcpServers": { ${server} }\n}\n`;
    write(root, '.cursor/mcp.json', commented('"db": { "command": "db-mcp" }'));
    expect(missingGates(root)).toEqual([]);
    for (const server of ['"ark": { "command": "./ark.sh" }', '"x": { "command": "ark-mcp" }']) {
      write(root, '.cursor/mcp.json', commented(server));
      expect(missingGates(root), server).toEqual([expect.stringContaining('.cursor/mcp.json ark server')]);
    }
  });

  it('reports every host file whose Ark server is for another project', () => {
    const root = project();
    const other = ['--root', '/some/other/project', '--config', 'ark.config.json'];
    install(root, '--tools', 'claude', '--compact', '--with-mcp');
    expect(missingGates(root)).toEqual([]);
    write(root, '.mcp.json', { mcpServers: { ark: { command: 'npx', args: ['arkgate-mcp', ...other] } } });
    write(root, 'opencode.json', { mcp: { ark: { command: ['node', LAUNCHER, ...other] } } });
    write(
      root,
      '.grok/config.toml',
      '[mcp_servers.ark]\ncommand = "pnpm"\nargs = ["exec", "ark-mcp", "--root", "../other"]\n'
    );
    expect(missingGates(root)).toEqual(
      ['.mcp.json', '.grok/config.toml', 'opencode.json'].map((file) =>
        expect.stringMatching(new RegExp(`^${file.replace(/[\\.]/g, '\\$&')} ark server`))
      )
    );
  });

  it('leaves a user command and a host variable in another host file to the user', () => {
    const root = project();
    install(root, '--tools', 'claude', '--compact');
    write(root, '.mcp.json', { mcpServers: { ark: { command: './ark.sh', args: ['--root', '/other'] } } });
    write(root, '.cursor/mcp.json', {
      mcpServers: {
        ark: { command: 'npx', args: ['arkgate-mcp', '--root', '${workspaceFolder}', '--config', 'ark.config.json'] },
      },
    });
    expect(missingGates(root)).toEqual([]);
  });

  it('a compact router without a host still needs a bound .mcp.json entry', () => {
    const root = project();
    install(root, '--compact');
    fs.writeFileSync(
      path.join(root, 'AGENTS.md'),
      read(root, 'AGENTS.md').replace(/compact-router host=[a-z]+/, 'compact-router host=none')
    );
    expect(missingGates(root)).toEqual([]);
    write(root, '.mcp.json', { mcpServers: { ark: { command: './ark.sh', args: [] } } });
    expect(missingGates(root)).toEqual([expect.stringContaining('.mcp.json ark server')]);
  });

  it('no MCP is not a gap for a host with a hook, and OpenCode is told the truth', () => {
    const root = project();
    install(root, '--tools', 'claude,opencode');
    const claude = detectWritePathCapabilities(root, 'claude');
    expect(claude.capabilities['hard-write']).toBe(true);
    expect(claude.gap).toBeNull();

    const opencode = detectWritePathCapabilities(root, 'opencode');
    expect(opencode.capabilities['hard-write']).toBe(false);
    expect(opencode.capabilities['advisory-write']).toBe(false);
    expect(opencode.gap).toMatchObject({ id: 'write-path-none', severity: 'info' });
    expect(opencode.gap?.message).toContain(
      'nothing blocks a local write: the CLI check and CI are the gate'
    );
  });

  describe('the Codex home', () => {
    const previous = process.env.CODEX_HOME;
    afterEach(() => {
      if (previous === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = previous;
    });
    const withHome = (text?: string) => {
      const home = project();
      process.env.CODEX_HOME = home;
      if (text !== undefined) write(home, 'config.toml', text);
      return home;
    };
    const table = (target: string, name = 'ark') =>
      `[mcp_servers.${name}]\ncommand = "npx"\nargs = ["arkgate-mcp", "--root", "${target}", "--config", "ark.config.json"]\n`;
    const multiLine =
      '[mcp_servers.ark]\ncommand = "npx"\nargs = [\n  "arkgate-mcp",\n  "--root", "/opt/work/other",\n]\nstartup_timeout_sec = 60\n';

    it('is only refreshed when it already serves this project', () => {
      const root = project();
      const home = withHome();
      expect(codexHomeHasOwnOrBrokenArk(root)).toBe(false);
      write(home, 'config.toml', table('/somewhere/else'));
      expect(codexHomeHasOwnOrBrokenArk(root)).toBe(false);
      write(home, 'config.toml', table(root));
      expect(codexHomeHasOwnOrBrokenArk(root)).toBe(true);
    });

    it('keeps a primary whose args it cannot read, and adds a scoped table beside it', () => {
      const root = project();
      const home = withHome(multiLine);
      expect(codexHomeHasOwnOrBrokenArk(root)).toBe(false);
      expect(assessCodexHomeMcp(multiLine, root)).toMatchObject({
        needsRewrite: false,
        gap: { id: 'codex-home-multi-project', message: expect.stringContaining('cannot read') },
      });
      expect(wireCodexMcp(root, false)).toMatchObject({ status: 'written-multi', primaryUnchanged: true });
      const next = read(home, 'config.toml');
      expect(next.startsWith(multiLine)).toBe(true);
      expect(next).toContain(`[mcp_servers.ark_${codexProjectSlug(root)}]`);
    });

    it('still rewrites a readable primary without a root', () => {
      const root = project();
      withHome('[mcp_servers.ark]\ncommand = "npx"\nargs = ["ark-mcp"]\n');
      expect(codexHomeHasOwnOrBrokenArk(root)).toBe(true);
      expect(wireCodexMcp(root, false)).toMatchObject({ status: 'updated', reason: 'temp-or-stale-root' });
    });

    it('refreshes only the launch of its own scoped table, or nothing when it cannot read it', () => {
      const root = project();
      const name = `ark_${codexProjectSlug(root)}`;
      const primary = table('/opt/work/other');
      const home = withHome(`${primary}\n${table(root, name)}startup_timeout_sec = 60\n`);
      expect(wireCodexMcp(root, false)).toMatchObject({ status: 'written-multi', table: name });
      const next = read(home, 'config.toml');
      expect(next).toContain('startup_timeout_sec = 60');
      expect(next).toContain(`command = "node"\nargs = ["${path.join(root, LAUNCHER)}", "--root", "${root}"`);

      const unreadable = `${primary}\n[mcp_servers.${name}]\ncommand = "npx"\nargs = [\n  "ark-mcp",\n]\n`;
      write(home, 'config.toml', unreadable);
      expect(wireCodexMcp(root, false)).toMatchObject({ status: 'skipped', table: name });
      expect(read(home, 'config.toml')).toBe(unreadable);
    });

    it('refuses to define an inline ark entry twice', () => {
      const root = project();
      const text = '[mcp_servers]\nark = { command = "npx", args = ["arkgate-mcp"] }\n';
      const home = withHome(text);
      for (const force of [false, true]) {
        expect(wireCodexMcp(root, force)).toMatchObject({
          status: 'failed',
          message: expect.stringContaining('inline'),
        });
      }
      expect(read(home, 'config.toml')).toBe(text);
    });
  });
});

describe('tomlKeys', () => {
  it('reads headers, dotted keys, inline tables, and skips values', () => {
    const text = [
      '\uFEFFtitle = "a # b" # c',
      '"q\\u0061".\'l.t\' = 1979-05-27 07:32:32',
      'list = [ "x", # note',
      '  { hidden = 1 }, [2, -3.5e1],',
      ']\r',
      'text = """',
      '[not.a.table] \\"""',
      '"""',
      '[[servers]]',
      'empty = {}',
      '[ a . "b" ]',
      'c = { d = true, e.f = \'\' }',
    ].join('\n');
    expect(tomlKeys(text)?.map(({ path: keys, form }) => `${keys.join('/')} ${form}`)).toEqual([
      'title value',
      'qa/l.t value',
      'list value',
      'text value',
      'servers table',
      'servers/empty inline',
      'a/b table',
      'a/b/c inline',
      'a/b/c/d value',
      'a/b/c/e/f value',
    ]);
    expect(tomlKeys('')).toEqual([]);
  });

  it.each(['a =', 'a = 1 b = 2', '{ "json": 1 }', '[open', 'a = "x', 'a = [1 2]', 'a = [1', '= 1'])(
    'gives null for %s',
    (text) => expect(tomlKeys(text)).toBeNull()
  );
});
