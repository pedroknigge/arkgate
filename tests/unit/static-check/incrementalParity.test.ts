import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { resolveArchitectureSnapshot } from '../../../bin/lib/architecture-scan.mjs';
import { prepareChangeFromRoot } from '../../../bin/lib/prepare-change.mjs';
import { createResolverIngestCache } from '../../../bin/lib/resolved-candidate-facts.mjs';

/**
 * A warm run reuses facts, evidence and module resolution of what did not change. Each
 * step below must give the bytes that a run without any cache gives.
 */
const CONFIG = {
  schemaVersion: '1.3',
  include: ['src'],
  coverage: { coverageRoots: ['tests'], maxFiles: 1000 },
  layers: [
    { name: 'Domain', patterns: ['src/domain/**'], forbiddenGlobals: ['Date.now'] },
    { name: 'Features', patterns: ['src/features/**'] },
    { name: 'Infra', patterns: ['src/infra/**'] },
  ],
  rules: [
    { from: 'Domain', to: 'Infra', allowed: false },
    { from: 'Features', to: 'Features', allowed: false, peerIsolation: true },
  ],
  arkRules: { Domain: 'arkrules/Domain.json', Features: 'arkrules/Features.json' },
};

const TSCONFIG = {
  compilerOptions: {
    module: 'ESNext',
    moduleResolution: 'bundler',
    paths: { '@/*': ['./src/*'], '~store': ['./src/domain/price.ts'] },
  },
};

const FILES: Record<string, string | object> = {
  'package.json': { name: 'incremental-fixture' },
  'tsconfig.json': TSCONFIG,
  'ark.config.json': CONFIG,
  'arkrules/Domain.json': {
    schemaVersion: '1.0',
    layer: 'Domain',
    structure: [],
    invariants: [
      { id: 'PRICE-POSITIVE', description: 'Positive.', mode: 'enforced', coverage: { test: true } },
    ],
  },
  'arkrules/Features.json': {
    schemaVersion: '1.0',
    layer: 'Features',
    structure: [{ id: 'orch', sensor: 'orchestration-only', mode: 'enforced' }],
    invariants: [],
  },
  'src/domain/price.ts': 'export const price = 1;\n',
  'src/domain/order.ts': "import { price } from '~store';\nexport const order = price;\n",
  'src/domain/pending.ts': "import { later } from './later';\nexport const pending = later;\n",
  'src/features/cart/cart.ts': "import { order } from '@/domain/order';\nexport const cart = order;\n",
  'src/features/pay/pay.ts': "import { db } from '@/infra/db';\nexport const pay = db;\n",
  'src/infra/db.ts': 'export const db = {};\n',
  'tests/price.test.ts': "it('PRICE-POSITIVE holds', () => {});\n",
};

type Change = { path: string; content?: string; delete?: true };
type Step = { name: string; changes: Change[]; source?: false; finding?: string };

const change = (file: string, content: string | object): Change => ({
  path: file,
  content: typeof content === 'string' ? content : JSON.stringify(content),
});
const remove = (file: string): Change => ({ path: file, delete: true });

const STEPS: Step[] = [
  { name: 'edit', changes: [change('src/domain/price.ts', 'export const price = 2;\n')] },
  {
    name: 'edit that adds a denied edge',
    changes: [change('src/domain/price.ts', "import { db } from '../infra/db';\nexport const price = db;\n")],
    finding: 'LAYER_IMPORT_VIOLATION',
  },
  {
    name: 'edit that creates a cycle',
    changes: [
      change('src/domain/price.ts', "import { order } from './order';\nexport const price = () => order;\n"),
    ],
    finding: 'CIRCULAR_DEPENDENCY',
  },
  {
    name: 'edit that creates a cross-slice edge',
    changes: [
      change('src/domain/price.ts', 'export const price = 1;\n'),
      change('src/features/pay/pay.ts', "import { cart } from '@/features/cart/cart';\nexport const pay = cart;\n"),
    ],
    finding: 'LAYER_IMPORT_VIOLATION',
  },
  {
    name: 'edit that adds a structural hint',
    changes: [
      change(
        'src/features/pay/pay.ts',
        [
          'export function canPay(order: { total: number }) { return order.total > 0; }',
          'export function calculateDiscount(order: { total: number }) { return order.total * 0.1; }',
          '',
        ].join('\n')
      ),
    ],
    finding: 'ARKRULE_STRUCTURE',
  },
  {
    name: 'add a file that an unchanged import was waiting for',
    changes: [change('src/domain/later.ts', 'export const later = Date.now();\n')],
    finding: 'FORBIDDEN_GLOBAL',
  },
  {
    name: 'add a file that shadows a directory index',
    changes: [
      change('src/features/cart/lines/index.ts', "import '@/infra/db';\n"),
      change('src/features/cart/cart.ts', "import './lines';\nexport const cart = 1;\n"),
    ],
  },
  {
    name: 'add the shadowing sibling',
    changes: [change('src/features/cart/lines.ts', 'export {};\n')],
  },
  {
    name: 'rename',
    changes: [remove('src/infra/db.ts'), change('src/infra/store.ts', 'export const db = {};\n')],
  },
  { name: 'delete', changes: [remove('src/domain/price.ts')] },
  {
    name: 'tsconfig change that moves an alias',
    source: false,
    changes: [
      change('tsconfig.json', {
        compilerOptions: {
          ...TSCONFIG.compilerOptions,
          paths: { '@/*': ['./src/*'], '~store': ['./src/infra/store.ts'] },
        },
      }),
    ],
    finding: 'LAYER_IMPORT_VIOLATION',
  },
  {
    name: 'contract change',
    source: false,
    changes: [
      change('ark.config.json', {
        ...CONFIG,
        layers: CONFIG.layers.map((layer) =>
          layer.name === 'Domain' ? { ...layer, forbiddenGlobals: [] } : layer
        ),
        rules: [{ from: 'Features', to: 'Domain', allowed: false }],
      }),
    ],
  },
  { name: 'invariant test removed', source: false, changes: [remove('tests/price.test.ts')] },
];

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function apply(root: string, changes: Change[]) {
  for (const { path: file, content } of changes) {
    const target = path.join(root, file);
    if (content === undefined) fs.rmSync(target);
    else {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    }
  }
}

function project() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-incremental-')));
  roots.push(base);
  const root = path.join(base, 'repo');
  apply(root, Object.entries(FILES).map(([file, content]) => change(file, content)));
  return { root, cacheDir: path.join(base, 'cache') };
}

const contractOf = (root: string) =>
  JSON.parse(fs.readFileSync(path.join(root, 'ark.config.json'), 'utf8'));

function scan(root: string, args: Record<string, unknown>) {
  const config = contractOf(root);
  const { facts, result } = resolveArchitectureSnapshot({
    root,
    config,
    rules: config.rules,
    files: [],
    ts,
    args: { config: 'ark.config.json', ...args },
    captureInputs: false,
  } as never);
  return { facts, result, json: JSON.stringify({ facts, result }) };
}

/** Past the same-tick window, so that the caches keep file times and the next run uses them. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 45));

const findings = (items: ReadonlyArray<{ ruleId: string; file?: string; line?: number }>) =>
  items.map(({ ruleId, file, line }) => `${ruleId} ${file}:${line}`).sort();

describe('incremental runs equal full runs', () => {
  it('ark-check scan, one warm cache through every kind of change', async () => {
    const { root, cacheDir } = project();
    await settle();
    scan(root, { cacheDir });
    for (const step of STEPS) {
      apply(root, step.changes);
      await settle();
      const full = scan(root, { noCache: true });
      expect(scan(root, { cacheDir }).json, step.name).toBe(full.json);
      // Again from what the first warm run stored.
      expect(scan(root, { cacheDir }).json, step.name).toBe(full.json);
      if (step.finding) {
        expect(full.result.violations.map((v: { ruleId: string }) => v.ruleId), step.name).toContain(
          step.finding
        );
      }
    }
  });

  it('atomic preflight, against a preflight without cache and the tree it predicts', async () => {
    const { root, cacheDir } = project();
    await settle();
    // One resident process: its parse records live through the whole sequence.
    const resident = createResolverIngestCache(contractOf(root));
    const prepare = (changes: Change[], options: Record<string, unknown> = {}) =>
      prepareChangeFromRoot({ root, config: contractOf(root), changes, ts, ...options } as never);
    for (const step of STEPS) {
      if (step.source !== false) {
        vi.stubEnv('ARK_CACHE_DIR', '');
        const full = prepare(step.changes);
        const warm = prepare(step.changes, { ingestCache: resident });
        vi.stubEnv('ARK_CACHE_DIR', cacheDir);
        const cached = prepare(step.changes);
        const cachedAgain = prepare(step.changes);
        for (const result of [warm, cached, cachedAgain]) {
          expect(JSON.stringify(result), step.name).toBe(JSON.stringify(full));
        }
        apply(root, step.changes);
        const after = scan(root, { noCache: true });
        expect(full.candidateFactsHash, step.name).toBe(after.facts.factsHash);
        // The preflight lists debt that the base already has as a warning-grade finding.
        expect(findings(full.violations), step.name).toEqual(findings(after.result.violations));
      } else {
        apply(root, step.changes);
      }
      await settle();
    }
    expect(fs.readdirSync(cacheDir).some((name) => name.startsWith('facts-v1-'))).toBe(true);
  });
});
