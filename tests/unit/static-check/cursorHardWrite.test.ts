import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { cursorHooks } from '../../../bin/lib/hook-templates.mjs';
import { mergeCursorArkHook } from '../../../bin/lib/hook-merge.mjs';
import { detectWritePathCapabilities } from '../../../bin/lib/write-path-detect.mjs';
import { getHostSupportProfile } from '../../../bin/lib/host-support-matrix.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const MCP = path.join(REPO, 'bin/ark-mcp.mjs');
const TMP_ROOTS: string[] = [];

function tmpRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-cursor-hard-'));
  TMP_ROOTS.push(root);
  return root;
}

afterEach(() => {
  while (TMP_ROOTS.length > 0) {
    const root = TMP_ROOTS.pop();
    if (root) fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('Cursor hard write path (4.5.7)', () => {
  it('matrix claims hard write for Write|StrReplace with repair envelope only', () => {
    const profile = getHostSupportProfile('cursor');
    expect(profile?.capabilities['hard-write']).toBe(true);
    expect(profile?.hookPath).toBe('.cursor/hooks.json');
    expect(profile?.hookOperations).toEqual(['Write', 'StrReplace']);
    expect(profile?.capabilities['repair-envelope-emitted']).toBe(true);
    expect(profile?.capabilities['repair-reinjection-guaranteed']).toBe(false);
  });

  it('install template is Cursor hooks.json schema with failClosed Write|StrReplace', () => {
    const parsed = JSON.parse(cursorHooks(REPO));
    expect(parsed.version).toBe(1);
    expect(parsed.hooks.preToolUse).toHaveLength(1);
    const entry = parsed.hooks.preToolUse[0];
    expect(entry.matcher).toBe('Write|StrReplace');
    expect(entry.failClosed).toBe(true);
    expect(entry.command).toMatch(/arkgate-mcp/);
    expect(entry.command).toMatch(/--hook/);
    expect(entry.command).toMatch(/CURSOR_PROJECT_DIR/);
  });

  it('mergeCursorArkHook upserts Ark gate without wiping sibling hooks', () => {
    const existing = JSON.stringify({
      version: 1,
      hooks: {
        beforeShellExecution: [{ command: './hooks/audit.sh' }],
        preToolUse: [
          { command: './hooks/other.sh', matcher: 'Shell' },
          {
            command: 'npx arkgate-mcp --hook --root . --config ark.config.json',
            matcher: 'Write',
          },
        ],
      },
    });
    const merged = mergeCursorArkHook(existing, cursorHooks(REPO));
    expect(merged).toBeTruthy();
    const parsed = JSON.parse(merged!);
    expect(parsed.hooks.beforeShellExecution[0]).toEqual({ command: './hooks/audit.sh' });
    expect(parsed.hooks.beforeShellExecution).toHaveLength(2);
    expect(parsed.hooks.preToolUse.some((e: { matcher?: string }) => e.matcher === 'Shell')).toBe(
      true
    );
    const ark = parsed.hooks.preToolUse.find((e: { command?: string }) =>
      /arkgate-mcp/.test(String(e.command))
    );
    expect(ark.matcher).toBe('Write|StrReplace');
    expect(ark.failClosed).toBe(true);
  });

  it('does not claim hard-write when failClosed is missing or false', () => {
    const root = tmpRoot();
    fs.mkdirSync(path.join(root, '.cursor'), { recursive: true });
    const failOpen = {
      version: 1,
      hooks: {
        preToolUse: [
          {
            command:
              'npx arkgate-mcp --hook --hook-repair --root . --root-env CURSOR_PROJECT_DIR --config ark.config.json',
            matcher: 'Write|StrReplace',
          },
        ],
      },
    };
    fs.writeFileSync(path.join(root, '.cursor', 'hooks.json'), `${JSON.stringify(failOpen, null, 2)}\n`);
    const missing = detectWritePathCapabilities(root, 'cursor');
    expect(missing.capabilities['hard-write']).toBe(false);
    expect(missing.capabilityEvidence['hard-write']).toEqual([]);
    expect(missing.nativeFailClosed).toBe(false);
    expect(missing.nativeFailClosedPolicy).toBe('required');
    expect(missing.gap?.id).toBe('write-path-fail-open');
    expect(missing.gap?.message).toMatch(/fail-open/i);
    expect(missing.gap?.message).toMatch(/file permission|no checker/i);

    failOpen.hooks.preToolUse[0].failClosed = false;
    fs.writeFileSync(path.join(root, '.cursor', 'hooks.json'), `${JSON.stringify(failOpen, null, 2)}\n`);
    const explicit = detectWritePathCapabilities(root, 'cursor');
    expect(explicit.capabilities['hard-write']).toBe(false);
    expect(explicit.nativeFailClosed).toBe(false);
    expect(explicit.gap?.id).toBe('write-path-fail-open');
  });

  it('detects hard-write evidence from .cursor/hooks.json', () => {
    const root = tmpRoot();
    fs.mkdirSync(path.join(root, '.cursor'), { recursive: true });
    fs.writeFileSync(path.join(root, '.cursor', 'hooks.json'), cursorHooks(root));
    fs.writeFileSync(
      path.join(root, '.cursor', 'mcp.json'),
      JSON.stringify({
        mcpServers: { ark: { command: 'npx', args: ['arkgate-mcp'] } },
      })
    );
    const model = detectWritePathCapabilities(root, 'cursor');
    expect(model.capabilities['hard-write']).toBe(true);
    expect(model.capabilityEvidence['hard-write']).toContain('.cursor/hooks.json');
    expect(model.capabilities['advisory-write']).toBe(true);
    // EH07: inventory repair-payload stays false; envelope honesty is on support.
    expect(model.capabilities['repair-payload']).toBe(false);
    expect(model.capabilityEvidence['repair-payload']).toEqual([]);
    expect(model.nativeFailClosed).toBe(true);
    expect(model.nativeFailClosedPolicy).toBe('required');
    expect(model.mode).toBe('reject-only');
    expect(model.gap?.id).toBe('write-path-reject-only');
    expect(model.gap?.message).toMatch(/without a repair payload/i);
    expect(model.gap?.message).toMatch(/Advisory MCP/i);
    expect(model.support?.capabilities?.['repair-envelope-emitted']).toBe(true);
    expect(model.support?.capabilities?.['repair-reinjection-guaranteed']).toBe(false);
  });

  it('reject-only gap does not ask for MCP when Cursor hooks exist without it', () => {
    const root = tmpRoot();
    fs.mkdirSync(path.join(root, '.cursor'), { recursive: true });
    fs.writeFileSync(path.join(root, '.cursor', 'hooks.json'), cursorHooks(root));
    const model = detectWritePathCapabilities(root, 'cursor');
    expect(model.mode).toBe('reject-only');
    expect(model.capabilities['hard-write']).toBe(true);
    expect(model.capabilities['advisory-write']).toBe(false);
    expect(model.capabilities['repair-payload']).toBe(false);
    expect(model.gap?.id).toBe('write-path-reject-only');
    expect(model.gap?.message).toMatch(/A deny names the rule/);
    expect(model.gap?.message).not.toMatch(/MCP/);
  });

  it('hook mode denies Cursor Write with contents + permission JSON', () => {
    const root = tmpRoot();
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/infra'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/domain/order.ts'), 'export const a = 1;\n');
    fs.writeFileSync(path.join(root, 'src/infra/db.ts'), 'export const db = {};\n');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [
          { name: 'DomainModel', patterns: ['src/domain/**'] },
          { name: 'Infrastructure', patterns: ['src/infra/**'] },
        ],
        rules: [{ from: 'DomainModel', to: 'Infrastructure', allowed: false }],
      })
    );
    const payload = {
      hook_event_name: 'preToolUse',
      workspace_roots: [root],
      tool_name: 'Write',
      tool_input: {
        path: path.join(root, 'src/domain/order.ts'),
        contents: "import { db } from '../infra/db';\nexport const a = db;\n",
      },
    };
    const run = spawnSync(
      process.execPath,
      [MCP, '--hook', '--hook-repair', '--root', root, '--config', 'ark.config.json'],
      {
        input: JSON.stringify(payload),
        encoding: 'utf8',
        env: { ...process.env, CURSOR_PROJECT_DIR: root },
        cwd: root,
      }
    );
    expect(run.status).toBe(2);
    const lines = String(run.stdout || '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const deny = lines
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .find((row) => row && row.permission === 'deny');
    expect(deny).toBeTruthy();
    const denyText = String(deny.agent_message);
    expect(denyText).toMatch(/^blocked /);
    expect(denyText).toMatch(/^blocked src\/domain\/order\.ts — /);
    expect(denyText).toMatch(/\nNext: /);
    expect(denyText).not.toMatch(/ark_manifest/i);
    expect(denyText).toMatch(/\[LAYER_IMPORT_VIOLATION\]/);
    expect(String(run.stderr)).toMatch(/LAYER_IMPORT_VIOLATION/);
  });

  it('maps StrReplace to Edit and can fail-open non-source paths', () => {
    const run = spawnSync(
      process.execPath,
      [MCP, '--hook', '--root', REPO, '--config', 'ark.config.json'],
      {
        input: JSON.stringify({
          tool_name: 'StrReplace',
          tool_input: {
            path: path.join(REPO, 'README.md'),
            old_string: 'x',
            new_string: 'y',
          },
          hook_event_name: 'preToolUse',
        }),
        encoding: 'utf8',
        env: { ...process.env, CURSOR_PROJECT_DIR: REPO },
        cwd: REPO,
      }
    );
    // Non-source / ungoverned: fail-open (exit 0).
    expect(run.status ?? 0).toBe(0);
  });
});
