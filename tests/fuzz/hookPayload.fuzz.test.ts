import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { withDistLock } from '../helpers/distLock';
import { ensureBuiltDist } from '../helpers/ensureDist';
import { runFuzz } from '../helpers/fuzz';
import { prepareMcpRuntimeCopy } from '../helpers/mcpRuntime';

/** Each run starts a process; a loaded machine needs far more than the few seconds of a quiet one. */
const SPAWN_FUZZ_LIMIT_MS = 240_000;

describe('hook payload fuzzing', () => {
  let root: string;
  let outsideRoot: string;
  let runtime: string;
  let mcpBin: string;

  beforeAll(() => {
    // Its own copy: another suite can rebuild `dist` while these processes start.
    ensureBuiltDist();
    runtime = withDistLock(() => prepareMcpRuntimeCopy(process.cwd()));
    mcpBin = path.join(runtime, 'bin/ark-mcp.mjs');
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-fuzz-hook-'));
    outsideRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-fuzz-hook-outside-'));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        include: ['src'],
        layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }],
        rules: [],
      })
    );
  }, 180_000);

  afterAll(() => {
    fs.rmSync(runtime, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outsideRoot, { recursive: true, force: true });
  });

  it('never silently allows a randomized forbidden Write payload', async () => {
    await runFuzz(
      'hook-payload',
      fc.property(fc.string({ maxLength: 128 }), (noise) => {
        const result = spawnSync(process.execPath, [mcpBin, '--hook', '--root', root], {
          input: JSON.stringify({
            tool_name: 'Write',
            tool_input: {
              file_path: path.join(root, 'src/domain', `${noise.replaceAll('/', '_') || 'model'}.ts`),
              content: "import { PrismaClient } from 'prisma'; export const db = new PrismaClient();",
            },
          }),
          encoding: 'utf8',
        });
        expect(result.error).toBeUndefined();
        expect(result.status).toBe(2);
        expect(result.stderr).toContain('FORBIDDEN_IMPORT');
      }),
      { numRuns: 25, timeLimitMs: SPAWN_FUZZ_LIMIT_MS }
    );
  }, SPAWN_FUZZ_LIMIT_MS + 30_000);

  it('fails open only for malformed payloads and does not crash', async () => {
    await runFuzz(
      'hook-payload-malformed',
      fc.property(fc.string({ maxLength: 256 }), (payload) => {
        const result = spawnSync(process.execPath, [mcpBin, '--hook', '--root', root], {
          input: payload,
          encoding: 'utf8',
        });
        expect(result.error).toBeUndefined();
        expect(result.status).toBe(0);
      }),
      { numRuns: 20, timeLimitMs: SPAWN_FUZZ_LIMIT_MS }
    );
  }, SPAWN_FUZZ_LIMIT_MS + 30_000);

  it('never lets traversal-shaped hook paths affect files outside the project root', async () => {
    await runFuzz(
      'hook-payload-traversal',
      fc.property(fc.stringMatching(/^[a-z0-9]{1,24}$/), (name) => {
        const outside = path.join(outsideRoot, `${name}.ts`);
        fs.rmSync(outside, { force: true });
        const result = spawnSync(process.execPath, [mcpBin, '--hook', '--root', root], {
          input: JSON.stringify({
            tool_name: 'Write',
            tool_input: {
              file_path: outside,
              content: "import { PrismaClient } from 'prisma'; export const db = new PrismaClient();",
            },
          }),
          encoding: 'utf8',
        });
        expect(result.error).toBeUndefined();
        expect(result.status).toBe(0);
        expect(fs.existsSync(outside)).toBe(false);
      }),
      { numRuns: 20, timeLimitMs: SPAWN_FUZZ_LIMIT_MS }
    );
  }, SPAWN_FUZZ_LIMIT_MS + 30_000);
});
