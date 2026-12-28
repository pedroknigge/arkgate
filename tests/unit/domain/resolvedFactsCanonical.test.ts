import { describe, expect, it } from 'vitest';
import {
  createResolvedCandidateFacts,
  type ResolvedCandidateFactsInput,
} from '../../../src/domain/analysis';
import { stableHash, stableSerialize } from '../../../src/domain/stableHash';

const at = (file: string, line: number) => ({ line, file });

/** One record of every kind, out of order, with keys that are not in alphabetical order. */
const INPUT = {
  schemaVersion: '1.2',
  completeness: 'partial',
  completenessReasons: [
    { message: 'later', code: 'Z' },
    { message: 'first', file: 'src/b.ts', code: 'A' },
  ],
  resolverIdentity: 'resolver',
  compilerIdentity: 'compiler',
  compilerOptionsHash: 'options',
  tsconfigHash: 'tsconfig',
  evidenceRequirementsHash: 'evidence',
  projectPackageName: 'fixture',
  files: ['src/b.ts', 'src/a.ts'].map((path) => ({
    path,
    contentHash: `hash of ${path}`,
    parseStatus: 'parsed',
    parseDiagnosticCount: 0,
    exportsOnlyTypes: false,
    typeOnlyExportNames: ['Z', 'A'],
    hasTopLevelSideEffects: true,
  })),
  dependencies: [
    { from: 'src/b.ts', specifier: './a', kind: 'import', typeOnly: false, line: 12, resolution: 'resolved-project', target: 'src/a.ts', namedBindings: ['z', 'a "quoted"'], targetTypeOnlyExports: true, sourcePureTypeModule: true, namedBindingsTypeOnly: true, portProofEligible: true },
    { from: 'src/b.ts', specifier: 'zod', kind: 'import', typeOnly: true, line: 2, resolution: 'resolved-external' },
    { from: 'src/a.ts', kind: 'dynamic-import', typeOnly: false, line: 3, resolution: 'dynamic' },
  ],
  capabilityUses: [{ ...at('src/b.ts', 1), symbol: 'fs', capability: 'filesystem', source: 'import-based' }],
  ambientUses: [{ symbol: 'process', ...at('src/b.ts', 9) }, { symbol: 'process', ...at('src/a.ts', 10) }],
  publishCalls: [{ ...at('src/a.ts', 1), rawIntentName: 'X.y', objectHasIntent: true, arkPublishCandidate: true, hasSource: true, sourceIntent: 'S.t' }],
  intentReferences: [{ ...at('src/a.ts', 1), intent: 'X.y' }],
  safetyUses: [{ ...at('src/a.ts', 1), symbol: 'InMemoryAuditStore', kind: 'in-memory-store' }],
  classShapes: [{ file: 'src/a.ts', className: 'Order', exported: true, hasPublicMutableFields: true, hasPublicSetters: false, hasPublicConstructor: true, hasStaticFactory: false, mutatingMethods: [{ referencesGuardOrPublish: false, name: 'pay' }], dataOnly: false, truncatedUntil: 4 }],
  arkRunKernelCalls: [{ ...at('src/a.ts', 1), kind: 'publish', callee: 'publish', viaImport: true, receiver: 'ark', nameLiteral: 'X.y' }],
  arkRunManagedNews: [{ ...at('src/a.ts', 1), typeName: 'Order', importedFrom: './order' }],
  arkRunCompositionRootHits: [{ matchedRoot: 'src/**', hasKernelFactory: true, file: 'src/a.ts' }],
  arkRunDeclarations: [{ ...at('src/a.ts', 1), uses: ['b', 'a'], reactsTo: ['c'], raises: ['d'], sends: ['e'] }],
  arkOrderPlaneCalls: [{ ...at('src/a.ts', 1), callee: 'createOrderPlane' }],
  arkOrderGenericUpdates: [{ method: 'update', ...at('src/a.ts', 1) }],
  arkOrderRootHits: [{ matchedRoot: 'src/**', hasPlaneFactory: true, file: 'src/a.ts' }],
  arkOrderXiFieldWrites: [{ ...at('src/a.ts', 1), key: 'plan' }],
  arkOrderIngestWritesXi: [at('src/a.ts', 1)],
  arkOrderReleaseKeyCounts: [{ ...at('src/a.ts', 1), keyCount: 2 }],
  arkOrderXiTtlKeys: [{ ...at('src/a.ts', 1), key: 'plan' }],
  arkOrderBudgetLeaks: [{ ...at('src/a.ts', 1), kind: 'raw' }],
} as unknown as ResolvedCandidateFactsInput;

describe('canonical resolved facts', () => {
  it('every fact kind has its keys in canonical order, so the fast hash is the canonical hash', () => {
    const { factsHash, ...canonical } = createResolvedCandidateFacts(INPUT);
    expect(JSON.stringify(canonical)).not.toBe(JSON.stringify(INPUT));
    expect(factsHash).toBe(stableHash(canonical));
    for (const [name, records] of Object.entries(canonical)) {
      if (!Array.isArray(records)) continue;
      expect(records.length, name).toBeGreaterThan(0);
      const texts = records.map((record) => stableSerialize(record));
      expect(records.map((record) => JSON.stringify(record)), name).toEqual(texts);
      if (name !== 'files') expect(texts, name).toEqual([...texts].sort());
    }
  });

  it('accepts exactly the project paths that normalize to themselves', () => {
    const accepts = (file: string) => {
      try {
        createResolvedCandidateFacts({
          ...INPUT,
          completenessReasons: [{ code: 'A', message: 'm', file }],
        });
        return true;
      } catch {
        return false;
      }
    };
    for (const file of ['a', 'src/a.ts', '...', 'a/..b', 'a/.b/c', 'c:x', 'é/ñ.ts', '[id]/page.tsx']) {
      expect(accepts(file), file).toBe(true);
    }
    for (const file of [
      '', '/a', 'a/', 'a//b', '.', '..', './a', '../a', 'a/.', 'a/..', 'a/./b', 'a/../b', 'C:/a',
      'a\\b', 'a\nb', 'a/\u0000', 'a\u007f',
    ]) {
      expect(accepts(file), JSON.stringify(file)).toBe(false);
    }
  });
});
