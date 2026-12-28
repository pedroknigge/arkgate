import { describe, expect, it } from 'vitest';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MCP_REGISTRATION_FILES } from '../../../bin/lib/mcp-registration.mjs';

const execFileAsync = promisify(execFile);

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ARK = path.join(REPO, 'bin', 'ark.mjs');
const ARK_CHECK = path.join(REPO, 'bin', 'ark-check.mjs');
const HOSTS = [
  'claude',
  'grok',
  'cursor',
  'codex',
  'windsurf',
  'cline',
  'copilot',
  'kiro',
  'roo',
  'continue',
  'gemini',
] as const;

function createFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-o03-'));
  fs.mkdirSync(path.join(root, 'src', 'domain'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'package.json'),
    '{\n    "name": "o03-fixture",\n    "private": true,\n    "scripts": {\n        "verify": "node check.mjs"\n    }\n}\n'
  );
  fs.writeFileSync(path.join(root, 'check.mjs'), 'console.log("user script");\n');
  fs.writeFileSync(path.join(root, 'src', 'domain', 'value.ts'), 'export const value = 1;\n');
  return root;
}

function snapshot(root: string) {
  const files = new Map<string, Buffer>();
  const visit = (directory: string) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(file);
      else files.set(path.relative(root, file).split(path.sep).join('/'), fs.readFileSync(file));
    }
  };
  visit(root);
  return files;
}

function changedPaths(before: Map<string, Buffer>, after: Map<string, Buffer>) {
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter((file) => !before.get(file)?.equals(after.get(file)!))
    .sort();
}

async function start(root: string, host: string, args: string[] = []) {
  // O03 measures compact gate budget; --no-install isolates package pin (default since 3.8.3).
  // Async so the Vitest worker can ACK onTaskUpdate while the child runs — execFileSync
  // froze the event loop for ~68s and tripped birpc's 60s timeout after 4.6.1 start grew.
  const { stdout } = await execFileAsync(
    process.execPath,
    [ARK, 'start', '--root', root, '--no-strict', '--no-install', '--json', ...args],
    {
      encoding: 'utf8',
      env: { ...process.env, ARK_ACTIVE_HOST: host, CODEX_HOME: path.join(root, '.codex-home') },
    }
  );
  return stdout;
}

async function arkJson(args: string[], root?: string) {
  const { stdout } = await execFileAsync(process.execPath, [ARK, ...args], {
    encoding: 'utf8',
    cwd: root,
  });
  return stdout;
}

describe('O03 compact start', () => {
  it.each(HOSTS)('%s setup stays under the eight-file/32 KB gate budget and is idempotent', async (host) => {
    const root = createFixture();
    try {
      const originalPackage = fs.readFileSync(path.join(root, 'package.json'), 'utf8');
      const preview = JSON.parse(await start(root, host)) as {
        changes: Array<{ path: string }>;
        runtimeActivation?: {
          configuredOnDisk: boolean;
          restartRequired: boolean;
          runtimeObserved: boolean;
          identityMatch: string;
          active: boolean;
        };
        setupBudget: {
          files: number;
          bytes: number;
          ok: boolean;
          gateFiles?: number;
          arkrulesFiles?: number;
          maxFiles: number;
        };
      };
      expect(preview.setupBudget).toMatchObject({
        files: expect.any(Number),
        bytes: expect.any(Number),
        ok: true,
        gateFiles: expect.any(Number),
        arkrulesFiles: expect.any(Number),
        maxFiles: 8,
      });
      // Gate surface (host + CI + AGENTS + config) stays ≤8; arkrules/*.json are extra content.
      // ark.managed.json is the record of the write, not a gate.
      // Require gateFiles API — no recompute fallback that could mask a dropped field.
      const nonArkRules = preview.changes.filter(
        (c) => !c.path.startsWith('arkrules/') && !['package.json', 'ark.managed.json'].includes(c.path)
      ).length;
      expect(preview.setupBudget.gateFiles).toBe(nonArkRules);
      expect(preview.setupBudget.gateFiles).toBeLessThanOrEqual(8);
      expect(preview.setupBudget.maxFiles).toBe(8);
      expect(preview.setupBudget.bytes).toBeLessThan(32 * 1024);
      // S4: package.json may gain check:architecture (excluded from gate budget).
      // No arkgate pin without --install.
      expect(preview.changes.some((change) => /\/(skills|prompts|commands)\//.test(change.path))).toBe(false);
      // The Ark MCP server is opt-in: no host registers it, so there is nothing to activate.
      expect(preview.changes.filter((change) => MCP_REGISTRATION_FILES.includes(change.path))).toEqual([]);
      expect(preview.runtimeActivation).toBeUndefined();

      const before = snapshot(root);
      const applied = JSON.parse(await start(root, host, ['--apply'])) as typeof preview;
      const after = snapshot(root);
      const changed = changedPaths(before, after);
      expect(changed).toEqual(applied.changes.map((change) => change.path).sort());
      const gateChanged = changed.filter(
        (file) => !file.startsWith('arkrules/') && file !== 'package.json'
      );
      expect(gateChanged.length).toBeLessThanOrEqual(8);
      expect(applied.setupBudget.ok).toBe(true);
      expect(changed).not.toContain('check.mjs');
      expect(changed).not.toContain('src/domain/value.ts');
      // package.json may only gain check:architecture (no pin without --install).
      const pkgAfter = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
      const pkgBefore = JSON.parse(originalPackage);
      expect(pkgAfter.devDependencies ?? {}).toEqual(pkgBefore.devDependencies ?? {});
      expect(typeof pkgAfter.scripts?.['check:architecture']).toBe('string');
      expect(pkgAfter.scripts?.['check:architecture']).toMatch(/ark-check|arkgate-check/);
      // User scripts preserved
      expect(pkgAfter.scripts?.verify).toBe(pkgBefore.scripts?.verify);
      const instructions = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
      expect(instructions).toContain('## Compact router');
      expect(instructions).toMatch(/Primary path/i);
      expect(instructions).toMatch(/Expert depth/i);
      expect(instructions).toMatch(/--doctor/);
      expect(instructions).toContain('Only if the optional Ark MCP server is registered: call `ark_identity` first');
      expect(instructions).toContain('project.expectedRoot');
      expect(instructions).not.toMatch(/origin is frozen/i);
      // Optional single guided-skill mention under expert depth is allowed; no full skill catalog.
      expect(instructions).not.toMatch(/\/ark-coverage|\/ark-think|\/ark-loop|\/ark-adopt/);
      expect(fs.existsSync(path.join(root, '.codex', 'prompts'))).toBe(false);

      const strict = spawnSync(process.execPath, [ARK_CHECK, '--root', root, '--strict-merge'], {
        encoding: 'utf8',
      });
      expect(strict.status, `${strict.stdout}\n${strict.stderr}`).toBe(0);
      expect(`${strict.stdout}\n${strict.stderr}`).not.toMatch(/skill\(s\) not installed/i);

      const rerun = JSON.parse(await start(root, host)) as typeof preview;
      expect(rerun.changes).toEqual([]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('--with-mcp adds only the registration of the selected host', async () => {
    const root = createFixture();
    try {
      const applied = JSON.parse(await start(root, 'codex', ['--with-mcp', '--apply'])) as {
        changes: Array<{ path: string }>;
        setupBudget: { ok: boolean };
        runtimeActivation?: object;
      };
      expect(
        applied.changes
          .map((change) => change.path)
          .filter((file) => MCP_REGISTRATION_FILES.includes(file))
      ).toEqual(['.codex/config.toml']);
      expect(applied.setupBudget.ok).toBe(true);
      expect(applied.runtimeActivation).toEqual({
        configuredOnDisk: true,
        restartRequired: true,
        runtimeObserved: false,
        identityMatch: 'unverified',
        active: false,
      });
      const rerun = JSON.parse(await start(root, 'codex')) as typeof applied;
      expect(rerun.changes).toEqual([]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('changes package.json only with explicit --install and preserves its formatting', async () => {
    const root = createFixture();
    try {
      fs.writeFileSync(
        path.join(root, 'package.json'),
        '{\n    "name": "o03-fixture",\n    "private": true,\n    "devDependencies": {\n        "vitest": "^3.2.6"\n    }\n}\n'
      );
      const preview = JSON.parse(
        await start(root, 'codex', ['--install', '--apply', '--skip-package-manager'])
      ) as {
        changes: Array<{ path: string }>;
      };
      expect(preview.changes.map((change) => change.path)).toContain('package.json');
      const packageText = fs.readFileSync(path.join(root, 'package.json'), 'utf8');
      expect(packageText).toContain('    "name": "o03-fixture"');
      expect(packageText).toContain('        "arkgate":');
      expect(packageText).toContain('        "vitest": "^3.2.6"\n');
      expect(packageText.indexOf('"arkgate"')).toBeLessThan(packageText.indexOf('"vitest"'));
      expect(JSON.parse(packageText).devDependencies.arkgate).toMatch(/^\^/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects a compact setup that names more than one host', () => {
    const root = createFixture();
    try {
      const result = spawnSync(
        process.execPath,
        [ARK, 'start', '--root', root, '--tools', 'codex,cursor', '--json'],
        { encoding: 'utf8' }
      );
      expect(result.status).not.toBe(0);
      expect(`${result.stdout}\n${result.stderr}`).toContain('--compact accepts exactly one selected host');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('removes a compact host explicitly and restores it through the selected host path', async () => {
    const root = createFixture();
    try {
      await start(root, 'codex', ['--with-mcp', '--apply']);
      const removal = JSON.parse(
        await arkJson(
          ['start', '--root', root, '--remove-host', 'codex', '--no-install', '--apply', '--json']
        )
      ) as { changes: Array<{ path: string; action: string }>; unresolvedDecisions: string[] };
      expect(removal.unresolvedDecisions).toEqual([]);
      expect(removal.changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: '.codex/hooks.json', action: 'delete' }),
          expect.objectContaining({ path: '.codex/config.toml', action: 'delete' }),
          expect.objectContaining({ path: 'AGENTS.md', action: 'edit' }),
        ])
      );
      expect(fs.existsSync(path.join(root, '.codex', 'hooks.json'))).toBe(false);
      expect(fs.existsSync(path.join(root, '.codex', 'config.toml'))).toBe(false);
      expect(fs.existsSync(path.join(root, '.mcp.json'))).toBe(false);

      await start(root, 'codex', ['--apply']);
      expect(fs.existsSync(path.join(root, '.codex', 'hooks.json'))).toBe(true);
      expect(fs.existsSync(path.join(root, '.codex', 'config.toml'))).toBe(false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('removes the exact Ark Codex table while preserving sibling TOML settings', async () => {
    const root = createFixture();
    try {
      await start(root, 'codex', ['--with-mcp', '--apply']);
      const configPath = path.join(root, '.codex', 'config.toml');
      const customized = `${fs.readFileSync(configPath, 'utf8')}\n[features]\nweb_search = true\n`;
      fs.writeFileSync(configPath, customized);

      const removal = JSON.parse(
        await arkJson(
          ['start', '--root', root, '--remove-host', 'codex', '--no-install', '--apply', '--json']
        )
      ) as {
        changes: Array<{ path: string; action: string }>;
        unresolvedDecisions: string[];
        runtimeActivation: {
          configuredOnDisk: boolean;
          restartRequired: boolean;
          runtimeObserved: boolean;
          identityMatch: string;
          active: boolean;
        };
      };

      expect(removal.changes).toContainEqual(
        expect.objectContaining({ path: '.codex/config.toml', action: 'edit' })
      );
      expect(removal.unresolvedDecisions).toEqual([]);
      expect(removal.runtimeActivation).toEqual({
        configuredOnDisk: false,
        restartRequired: true,
        runtimeObserved: false,
        identityMatch: 'unverified',
        active: false,
      });
      const retained = fs.readFileSync(configPath, 'utf8');
      expect(retained).toContain('[features]');
      expect(retained).toContain('web_search = true');
      expect(retained).not.toContain('[mcp_servers.ark]');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('preserves a customized Ark Codex table during compact host removal', async () => {
    const root = createFixture();
    try {
      await start(root, 'codex', ['--with-mcp', '--apply']);
      const configPath = path.join(root, '.codex', 'config.toml');
      const customized = fs
        .readFileSync(configPath, 'utf8')
        .replace('arkgate-mcp', 'custom-ark-mcp');
      fs.writeFileSync(configPath, customized);

      const removal = JSON.parse(
        await arkJson(['start', '--root', root, '--remove-host', 'codex', '--json'])
      ) as {
        changes: Array<{ path: string; action: string }>;
        unresolvedDecisions: string[];
      };

      expect(removal.changes.some((change) => change.path === '.codex/config.toml')).toBe(false);
      expect(removal.unresolvedDecisions).toContain(
        '.codex/config.toml: the Ark MCP server was customized and was left untouched.'
      );
      expect(fs.readFileSync(configPath, 'utf8')).toBe(customized);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('removes only the merged Ark hook entries from user-owned host hook files', async () => {
    const root = createFixture();
    try {
      const userCodex = {
        hooks: {
          PreToolUse: [
            { matcher: 'Bash', hooks: [{ type: 'command', command: 'my-codex-guard' }] },
          ],
        },
      };
      const userClaude = {
        permissions: { allow: ['Bash(npm test)'] },
        hooks: {
          PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'my-guard' }] }],
        },
      };
      fs.mkdirSync(path.join(root, '.codex'), { recursive: true });
      fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
      const codexPath = path.join(root, '.codex', 'hooks.json');
      const claudePath = path.join(root, '.claude', 'settings.json');
      fs.writeFileSync(codexPath, `${JSON.stringify(userCodex, null, 2)}\n`);
      fs.writeFileSync(claudePath, `${JSON.stringify(userClaude, null, 2)}\n`);

      await start(root, 'codex', ['--apply', '--tools', 'codex']);
      await start(root, 'claude', ['--apply', '--tools', 'claude']);
      expect(fs.readFileSync(codexPath, 'utf8')).toContain('arkgate-mcp');
      expect(fs.readFileSync(claudePath, 'utf8')).toContain('arkgate-mcp');

      for (const host of ['codex', 'claude']) {
        const removal = JSON.parse(
          await arkJson([
            'start', '--root', root, '--remove-host', host, '--no-install', '--apply', '--json',
          ])
        ) as { changes: Array<{ path: string; action: string }>; unresolvedDecisions: string[] };
        const hookFile = host === 'codex' ? '.codex/hooks.json' : '.claude/settings.json';
        expect(removal.changes).toContainEqual(
          expect.objectContaining({ path: hookFile, action: 'edit' })
        );
        expect(removal.unresolvedDecisions.join('\n')).not.toContain(hookFile);
      }
      expect(JSON.parse(fs.readFileSync(codexPath, 'utf8'))).toEqual(userCodex);
      expect(JSON.parse(fs.readFileSync(claudePath, 'utf8'))).toEqual(userClaude);

      // An edited Ark entry is the only "customized" case: the file stays as the user left it.
      await start(root, 'codex', ['--apply', '--tools', 'codex']);
      const edited = fs
        .readFileSync(codexPath, 'utf8')
        .replace('--fail-on-new-smells', '--fail-on-new-smells --verbose');
      fs.writeFileSync(codexPath, edited);
      const kept = JSON.parse(
        await arkJson(['start', '--root', root, '--remove-host', 'codex', '--no-install', '--json'])
      ) as { changes: Array<{ path: string }>; unresolvedDecisions: string[] };
      expect(kept.changes.some((item) => item.path === '.codex/hooks.json')).toBe(false);
      expect(kept.unresolvedDecisions).toContain(
        '.codex/hooks.json: the Ark hook entry was customized and was left untouched.'
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 120_000);
});

