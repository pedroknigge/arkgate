import { afterEach, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ARCHITECTURE_PRESETS } from '../../bin/lib/presets.mjs';
import {
  LayerClassification,
  layerForRelativePath,
  matchingLayersForRelativePath,
} from '../../src/domain/layerMatch';
import { runFuzz } from '../helpers/fuzz';

/**
 * P02 — a generated monorepo contract is a partition: every included source
 * file has one enforced owner, no two layers tie on specificity, and no
 * catch-all overlap or unclassified file is reported. This is the class of
 * bug behind the #366–#414 start/config fix train.
 */
const UNIT_FILES = [
  'src/domain/entity.ts',
  'src/services/use-case.ts',
  'src/adapters/repo.ts',
  'src/app/page.tsx',
  'src/components/button.tsx',
  'src/http/route.ts',
  'src/index.ts',
] as const;

const unitArb = fc.record({
  dir: fc.constantFrom(
    'packages/core',
    'packages/api',
    'packages/db',
    'packages/ui',
    'apps/web',
    'apps/api'
  ),
  files: fc.uniqueArray(fc.constantFrom(...UNIT_FILES), { minLength: 1, maxLength: 4 }),
});

const roots: string[] = [];

afterEach(() => {
  for (const dir of roots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('generated monorepo contract partition', () => {
  it('gives every generated source file one owner with no equal-specificity tie', async () => {
    await runFuzz(
      'monorepo-preset-partition',
      fc.property(fc.uniqueArray(unitArb, { minLength: 1, maxLength: 4, selector: (u) => u.dir }), (units) => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-preset-partition-'));
        roots.push(root);
        fs.writeFileSync(
          path.join(root, 'package.json'),
          JSON.stringify({ name: 'fixture', private: true, workspaces: ['packages/*', 'apps/*'] })
        );
        const files: string[] = [];
        for (const unit of units) {
          fs.mkdirSync(path.join(root, unit.dir), { recursive: true });
          fs.writeFileSync(
            path.join(root, unit.dir, 'package.json'),
            JSON.stringify({
              name: `@fixture/${unit.dir.split('/').pop()}`,
              version: '1.0.0',
              main: 'src/index.ts',
            })
          );
          for (const file of unit.files) {
            const absolute = path.join(root, unit.dir, file);
            fs.mkdirSync(path.dirname(absolute), { recursive: true });
            fs.writeFileSync(absolute, 'export const value = 1;\n');
            files.push(`${unit.dir}/${file}`);
          }
        }

        const config = ARCHITECTURE_PRESETS.monorepo([], root) as {
          include: string[];
          layers: Array<{ name: string; patterns: string[]; exclude?: string[] }>;
        };
        const names = config.layers.map((layer) => layer.name);
        expect(new Set(names).size, `duplicate layer names: ${names.join(', ')}`).toBe(names.length);

        const classification = LayerClassification.resolve({
          layers: config.layers,
          include: config.include,
          files,
        });
        const findings = classification.findings
          .map((finding) => finding.ruleId)
          .filter(
            (ruleId) =>
              ruleId === 'CONFIG_CATCH_ALL_OVERLAP' || ruleId === 'CONFIG_UNCLASSIFIED_FILES'
          );
        expect(findings, `files: ${files.join(', ')}`).toEqual([]);

        for (const file of files) {
          expect(layerForRelativePath(file, config.layers), file).toBeDefined();
          const hits = matchingLayersForRelativePath(file, config.layers);
          expect(hits.length, file).toBeGreaterThan(0);
          if (hits.length > 1) {
            expect(
              hits[0].score,
              `${file}: ${hits.map((hit) => `${hit.layer}:${hit.score}`).join(' ')}`
            ).toBeGreaterThan(hits[1].score);
          }
        }
      }),
      { numRuns: 12, timeLimitMs: 60000 }
    );
  });
});
