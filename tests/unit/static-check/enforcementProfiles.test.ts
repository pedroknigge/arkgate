import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  HOST_ENFORCEMENT_SUPPORT,
  WRITE_PROFILE_HOSTS,
  hasHardWriteHook,
  hostHookFileMergeable,
  validateHardWriteRequest,
  validateSelectedTools,
} from '../../../bin/lib/enforcement-profiles.mjs';
import { KNOWN_TOOLS } from '../../../bin/lib/skill-install.mjs';

function mk(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ark-enforcement-profile-'));
}

describe('enforcement profile policy', () => {
  it('declares the supported host guarantees explicitly', () => {
    expect(WRITE_PROFILE_HOSTS).toEqual([
      'claude',
      'grok',
      'antigravity',
      'cursor',
      'codex',
      'opencode',
      'fx',
    ]);
    expect(HOST_ENFORCEMENT_SUPPORT).toEqual({
      claude: {
        hardWrite: true,
        advisoryWrite: true,
        hookPath: '.claude/settings.json',
      },
      grok: {
        hardWrite: true,
        advisoryWrite: true,
        hookPath: '.grok/hooks/ark-write-gate.json',
      },
      antigravity: {
        hardWrite: true,
        advisoryWrite: true,
        hookPath: '.agents/hooks.json',
      },
      cursor: { hardWrite: true, advisoryWrite: true, hookPath: '.cursor/hooks.json' },
      codex: { hardWrite: true, advisoryWrite: true, hookPath: '.codex/hooks.json' },
      opencode: { hardWrite: false, advisoryWrite: true, hookPath: null },
      fx: { hardWrite: false, advisoryWrite: true, hookPath: null },
    });
  });

  it('normalizes valid tool lists and rejects empty or unknown selections', () => {
    expect(validateSelectedTools(null)).toEqual({ ok: true, tools: null });
    expect(validateSelectedTools(' Claude, cursor ')).toEqual({
      ok: true,
      tools: ['claude', 'cursor'],
    });
    expect(validateSelectedTools([])).toEqual({
      ok: false,
      error: `--tools expects a comma-separated subset of: ${KNOWN_TOOLS.join(', ')}`,
    });
    expect(validateSelectedTools('claude,unknown-one,unknown-two')).toEqual({
      ok: false,
      error:
        `--tools expects a comma-separated subset of: ${KNOWN_TOOLS.join(', ')}` +
        ' (unknown: unknown-one, unknown-two)',
    });
  });

  it('rejects unknown, advisory-only, and mismatched hard-write requests', () => {
    const root = mk();
    try {
      expect(
        validateHardWriteRequest({ root, host: null, tools: 'claude' })
      ).toEqual({ ok: true, host: null, tools: ['claude'] });
      expect(
        validateHardWriteRequest({ root, host: 'claude', tools: 'unknown-host' })
      ).toMatchObject({
        ok: false,
        error: expect.stringContaining('(unknown: unknown-host)'),
      });
      expect(
        validateHardWriteRequest({ root, host: ' IDE ', tools: null })
      ).toEqual({
        ok: false,
        error:
          'Unknown write host "ide". Expected: claude, grok, antigravity, cursor, codex, opencode, fx.',
      });
      expect(
        validateHardWriteRequest({ root, host: 'CODEX', tools: 'codex' })
      ).toMatchObject({ ok: true, host: 'codex', tools: ['codex'] });
      expect(
        validateHardWriteRequest({ root, host: 'opencode', tools: 'opencode' })
      ).toEqual({
        ok: false,
        error:
          'opencode has no hard local write hook. Its gate is the CLI check while you work plus the shared CI check. ' +
          'Omit --require-write-hook, keep --strict-merge in CI, and require that status to block merges.',
      });
      expect(
        validateHardWriteRequest({ root, host: 'fx', tools: 'fx' })
      ).toEqual({
        ok: false,
        error:
          'fx has no hard local write hook. Its gate is the CLI check while you work plus the shared CI check. ' +
          'Omit --require-write-hook, keep --strict-merge in CI, and require that status to block merges.',
      });
      expect(
        validateHardWriteRequest({ root, host: 'claude', tools: 'cursor' })
      ).toEqual({
        ok: false,
        error: '--require-write-hook claude requires --tools to include claude.',
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('defaults a supported request to its host and detects installed evidence', () => {
    const root = mk();
    try {
      expect(hasHardWriteHook(root, 'claude')).toBe(false);
      expect(
        validateHardWriteRequest({ root, host: 'Claude', tools: null })
      ).toMatchObject({
        ok: true,
        host: 'claude',
        tools: ['claude'],
      });

      fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
      fs.writeFileSync(
        path.join(root, '.claude', 'settings.json'),
        JSON.stringify({
          hooks: {
            PreToolUse: [
              {
                matcher: 'Write|Edit|MultiEdit',
                hooks: [{ command: 'arkgate-mcp --hook --root .' }],
              },
            ],
          },
        })
      );
      expect(hasHardWriteHook(root, 'claude')).toBe(true);
      expect(
        validateHardWriteRequest({ root, host: 'claude', tools: 'claude' })
      ).toMatchObject({ ok: true, host: 'claude' });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('treats a Cursor hook without failClosed as missing hard-write evidence', () => {
    const root = mk();
    try {
      fs.mkdirSync(path.join(root, '.cursor'), { recursive: true });
      fs.writeFileSync(
        path.join(root, '.cursor', 'hooks.json'),
        JSON.stringify({
          version: 1,
          hooks: {
            preToolUse: [
              {
                command: 'npx arkgate-mcp --hook --root . --config ark.config.json',
                matcher: 'Write|StrReplace',
              },
            ],
          },
        })
      );
      expect(hasHardWriteHook(root, 'cursor')).toBe(false);
      // Mergeable JSON: install upserts the fail-closed Ark entry, so no --force is needed.
      expect(validateHardWriteRequest({ root, host: 'cursor', tools: 'cursor' })).toMatchObject({
        ok: true,
        host: 'cursor',
      });
      fs.writeFileSync(path.join(root, '.cursor', 'hooks.json'), '{ not json');
      expect(validateHardWriteRequest({ root, host: 'cursor', tools: 'cursor' })).toEqual({
        ok: false,
        error:
          '.cursor/hooks.json already exists but is not a JSON object Ark can merge into, so it would be preserved. ' +
          'Fix that file (or use --force to replace it), or omit --require-write-hook for merge-only enforcement.',
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails closed on a preserved incompatible hook unless force is explicit', () => {
    const root = mk();
    try {
      fs.mkdirSync(path.join(root, '.grok', 'hooks'), { recursive: true });
      fs.writeFileSync(
        path.join(root, '.grok', 'hooks', 'ark-write-gate.json'),
        '{"hooks":{}}\n'
      );
      expect(
        validateHardWriteRequest({ root, host: 'grok', tools: 'grok' })
      ).toEqual({
        ok: false,
        error:
          '.grok/hooks/ark-write-gate.json already exists without an Ark hard-write hook and would be preserved. ' +
          'Use --force to replace that host file, or omit --require-write-hook for merge-only enforcement.',
      });
      expect(
        validateHardWriteRequest({
          root,
          host: 'grok',
          tools: 'grok',
          force: true,
        })
      ).toMatchObject({ ok: true, host: 'grok' });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  it('answers hostHookFileMergeable for merge, non-merge, unreadable, and unmergeable files', () => {
    const root = mk();
    try {
      const cursorHook = path.join(root, '.cursor', 'hooks.json');
      fs.mkdirSync(path.dirname(cursorHook), { recursive: true });
      fs.writeFileSync(cursorHook, JSON.stringify({ version: 1, hooks: {} }));
      expect(hostHookFileMergeable(root, 'cursor', cursorHook)).toBe(true);
      fs.writeFileSync(cursorHook, '{ not json');
      expect(hostHookFileMergeable(root, 'cursor', cursorHook)).toBe(false);
      // Hosts without a merge strategy never merge, even over a readable file.
      expect(hostHookFileMergeable(root, 'grok', cursorHook)).toBe(false);
      // A file that cannot be read (here: a directory) is not mergeable; it must not throw.
      const unreadable = path.join(root, '.claude', 'settings.json');
      fs.mkdirSync(unreadable, { recursive: true });
      expect(hostHookFileMergeable(root, 'claude', unreadable)).toBe(false);
      expect(hostHookFileMergeable(root, 'claude', path.join(root, 'missing.json'))).toBe(false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
