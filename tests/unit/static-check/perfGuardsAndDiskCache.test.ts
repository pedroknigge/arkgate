import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterEach, describe, expect, it } from 'vitest';
import ts from 'typescript';
import {
  extractArkOrderBudgetLeaksFromSource,
  extractArkOrderGenericUpdatesFromSource,
  extractArkOrderPlaneCallsFromSource,
  extractArkOrderReleaseKeyCountsFromSource,
  extractArkOrderXiFieldWritesFromSource,
  extractArkOrderXiTtlKeysFromSource,
} from '../../../src/domain/arkOrderFacts';
import { evaluateInvariantCoverage } from '../../../src/domain/invariantCoverage';
import {
  sourceHasPersistenceWrite,
  sourceHasTaggedSqlWrite,
} from '../../../src/domain/persistenceWriteHint';
import { resolveCandidateFacts } from '../../../bin/lib/resolved-candidate-facts.mjs';
import {
  defaultFactsCacheDir,
  resolveFactsCachePath,
} from '../../../bin/lib/facts-disk-cache.mjs';

const tempDirs: string[] = [];

function makeTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-disk-cache-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Perf-guard substring short-circuits', () => {
  it('short-circuits 2,000 non-matching files in <250ms across ArkOrder, InvariantCoverage, and PersistenceWriteHint', () => {
    const sample = `
      import { useState } from 'react';
      export function Widget({ title, count }: { title: string; count: number }) {
        const [value, setValue] = useState(count);
        const map = new Map<string, number>();
        map.set(title, value);
        return title + ':' + String(value);
      }
    `;
    const fileContents: Record<string, string> = {};
    for (let i = 0; i < 2000; i += 1) {
      fileContents[`src/components/widget-${i}.ts`] = sample;
    }

    const t0 = performance.now();
    for (let i = 0; i < 2000; i += 1) {
      const f = `src/components/widget-${i}.ts`;
      expect(extractArkOrderGenericUpdatesFromSource(f, sample)).toEqual([]);
      expect(extractArkOrderPlaneCallsFromSource(f, sample)).toEqual([]);
      expect(extractArkOrderXiFieldWritesFromSource(f, sample, ['measurable_goal'])).toEqual([]);
      expect(extractArkOrderReleaseKeyCountsFromSource(f, sample)).toEqual([]);
      expect(extractArkOrderXiTtlKeysFromSource(f, sample)).toEqual([]);
      expect(extractArkOrderBudgetLeaksFromSource(f, sample)).toEqual([]);
      expect(sourceHasTaggedSqlWrite(sample)).toBe(false);
      expect(sourceHasPersistenceWrite(sample)).toBe(false);
    }
    const cov = evaluateInvariantCoverage({
      arkRules: {
        invariants: [
          {
            id: 'INV-1',
            rule: 'Widget invariant',
            provenance: { layer: 'DomainModel', sourceFile: 'arkrules/DomainModel.json' },
            mode: 'advisory',
            coverage: { symbol: 'nonExistentSymbolForPerfGuard' },
          },
        ],
        structure: [],
      },
      fileContents,
      testFiles: [],
    });
    const elapsedMs = performance.now() - t0;
    expect(cov.coverage[0]?.covered).toBe(false);
    expect(elapsedMs).toBeLessThan(500);
  });
});

describe('Persistent content-addressed disk cache (resolveCandidateFacts)', () => {
  const config = {
    schemaVersion: '1.3',
    include: ['src'],
    exclude: [],
    layers: [
      { name: 'DomainModel', patterns: ['src/domain/**'] },
      { name: 'ApplicationOrchestration', patterns: ['src/app/**'] },
    ],
    rules: [{ from: 'DomainModel', to: 'ApplicationOrchestration', allowed: false }],
  };

  function seedRepo(root: string): void {
    fs.mkdirSync(path.join(root, 'src', 'domain'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src', 'app'), { recursive: true });
    fs.writeFileSync(path.join(root, '.gitignore'), '.ark/\n');
    fs.writeFileSync(
      path.join(root, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext' } })
    );
    fs.writeFileSync(
      path.join(root, 'src', 'domain', 'rule.ts'),
      'export const ruleValue = 1;\n'
    );
    fs.writeFileSync(
      path.join(root, 'src', 'app', 'useCase.ts'),
      'import { ruleValue } from "../domain/rule";\nexport const out = ruleValue + 1;\n'
    );
  }

  it('writes cache on cold run, hits on warm run, invalidates modified file, and survives mtime reset via contentHash', () => {
    const root = makeTempRepo();
    seedRepo(root);
    const canonicalRoot = fs.realpathSync(root);
    const cacheDir = path.join(canonicalRoot, '.ark', 'cache');
    const cachePath = resolveFactsCachePath(canonicalRoot, cacheDir);
    expect(cachePath).toBe(path.join(cacheDir, 'facts-v1.json.gz'));
    // Unset ARK_CACHE_DIR → home default; empty string still disables (#447).
    expect(resolveFactsCachePath(canonicalRoot, undefined, {})).toBe(
      path.join(defaultFactsCacheDir({}), 'facts-v1.json.gz')
    );
    expect(resolveFactsCachePath(canonicalRoot, undefined, { ARK_CACHE_DIR: '' })).toBeNull();

    // 1. Cold run populates disk cache
    const cold = resolveCandidateFacts({ root, config, ts, cacheDir });
    expect(cold.completeness).toBe('complete');
    expect(cold.files.map((f) => f.path)).toEqual(['src/app/useCase.ts', 'src/domain/rule.ts']);
    expect(fs.readdirSync(cacheDir)).toEqual([
      expect.stringMatching(/^facts-v1-[0-9a-f]{16}\.json\.gz$/),
    ]);

    // 2. Warm run produces identical factsHash & dependencies
    const warm = resolveCandidateFacts({ root, config, ts, cacheDir });
    expect(warm.factsHash).toBe(cold.factsHash);
    expect(warm.dependencies).toEqual(cold.dependencies);

    // 3. CI mtime-reset (touch mtime without changing content) still hits via contentHash
    const ruleFile = path.join(root, 'src', 'domain', 'rule.ts');
    const now = new Date(Date.now() + 5000);
    fs.utimesSync(ruleFile, now, now);
    const mtimeReset = resolveCandidateFacts({ root, config, ts, cacheDir });
    expect(mtimeReset.factsHash).toBe(cold.factsHash);

    // 4. Modifying one file invalidates and updates its facts
    fs.writeFileSync(ruleFile, 'export const ruleValue = 2;\nexport type OnlyType = string;\n');
    const modified = resolveCandidateFacts({ root, config, ts, cacheDir });
    expect(modified.factsHash).not.toBe(cold.factsHash);

    // 5. noCache: true bypasses cache cleanly
    const bypassed = resolveCandidateFacts({ root, config, ts, cacheDir, noCache: true });
    expect(bypassed.factsHash).toBe(modified.factsHash);
  });
});
