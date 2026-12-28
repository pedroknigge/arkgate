import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadContract } from '../../src/gate';
import { loadTypeScript } from '../../bin/lib/typescript-host.mjs';
import { resolveCandidateFacts } from '../../bin/lib/resolved-candidate-facts.mjs';
import { runFuzz } from '../helpers/fuzz';

/**
 * V01/4.9.7 — the persisted per-file facts cache is a pure function of the
 * declared extraction inputs. A warm cache from config A must never change the
 * facts of config B. The old evidence hash omitted arkRules/arkOrder, so
 * enabling a plane after a cache was built dropped its facts (false green).
 */
describe('facts cache config invariance', () => {
  let root: string;
  let ts: Awaited<ReturnType<typeof loadTypeScript>>['ts'];

  const base = {
    schemaVersion: '1.0',
    include: ['src'],
    layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }],
    rules: [],
  };
  const configs = [
    base,
    { ...base, arkRules: { DomainModel: 'arkrules/domain.json' } },
    {
      ...base,
      arkOrder: {
        mode: 'enforced',
        planeRoots: ['src/main.ts'],
        managedLayers: ['DomainModel'],
        xiKeys: ['plan'],
        maxXiKeys: 7,
      },
    },
    {
      ...base,
      arkRun: {
        mode: 'advisory',
        compositionRoots: ['src/main.ts'],
        managedLayers: ['DomainModel'],
      },
    },
  ] as const;

  beforeAll(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-facts-cache-')));
    fs.mkdirSync(path.join(root, 'src/domain'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'src/domain/model.ts'),
      'export class Account {\n  private balance = 0;\n  debit(n: number) { this.balance -= n; }\n}\n'
    );
    fs.writeFileSync(
      path.join(root, 'src/domain/billing.ts'),
      "import { createOrderPlane } from 'arkgate/order';\nexport const leaked = createOrderPlane;\n"
    );
    fs.writeFileSync(path.join(root, 'src/main.ts'), 'export const main = true;\n');
    ts = (await loadTypeScript(root)).ts;
  });

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('warm facts after any config equal the no-cache facts of the target config', async () => {
    await runFuzz(
      'facts-cache-config-invariance',
      fc.property(
        fc.integer({ min: 0, max: configs.length - 1 }),
        fc.integer({ min: 0, max: configs.length - 1 }),
        (seedIndex, targetIndex) => {
          const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-facts-cache-dir-'));
          try {
            const seedConfig = loadContract(configs[seedIndex]).config;
            const targetConfig = loadContract(configs[targetIndex]).config;
            resolveCandidateFacts({ root, config: seedConfig, ts, cacheDir });
            const warm = resolveCandidateFacts({ root, config: targetConfig, ts, cacheDir });
            const fresh = resolveCandidateFacts({
              root,
              config: targetConfig,
              ts,
              noCache: true,
            });
            expect(warm.factsHash).toBe(fresh.factsHash);
            expect(warm.evidenceRequirementsHash).toBe(fresh.evidenceRequirementsHash);
          } finally {
            fs.rmSync(cacheDir, { recursive: true, force: true });
          }
        }
      ),
      { numRuns: 16, timeLimitMs: 60000 }
    );
  });
});
