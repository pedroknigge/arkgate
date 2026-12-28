import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  ARKRUN_KERNEL_FACTORY_CALLEES,
  ARKRUN_KERNEL_INTERACTION_CALLEES,
  arkRunEffectiveIntentPrefixes,
  createArkRunKernelRootSpecifierMatcher,
  arkRunKernelCallKind,
  extractArkRunDeclarationsFromSource,
  extractArkRunKernelCallsFromSource,
  extractArkRunManagedNewsFromSource,
  forEachArkRunValueImportClause,
  isArkRunKernelModuleSpecifier,
  isArkRunTransportBypassSpecifier,
  reexportsArkRunKernelRoot,
} from '../../../src/domain/arkRunFacts';
import {
  RESOLVED_CANDIDATE_FACTS_SCHEMA,
  RESOLVED_CANDIDATE_FACTS_SCHEMA_VERSION,
  createResolvedCandidateFacts,
  loadResolvedCandidateFacts,
  resolvedFactsEvidenceRequirementsHash,
  type ResolvedCandidateFactsInput,
} from '../../../src/gate';
import { loadArkConfigContract } from '../../../src/domain/configContract';
import { RESOLVED_CANDIDATE_FACTS_SCHEMA_VERSION as TYPES_VERSION } from '../../../src/domain/resolvedCandidateFactsTypes';
import { RESOLVED_CANDIDATE_FACTS_SCHEMA_VERSION as SCHEMA_VERSION } from '../../../src/domain/resolvedCandidateFactsSchema';

const BASE_CONFIG = {
  include: ['src'],
  layers: [
    { name: 'DomainModel', patterns: ['src/domain/**'] },
    { name: 'ApplicationOrchestration', patterns: ['src/application/**'] },
  ],
  rules: [{ from: 'ApplicationOrchestration', to: 'DomainModel', allowed: true }],
};

function factsInput(
  extra: Partial<ResolvedCandidateFactsInput> = {}
): ResolvedCandidateFactsInput {
  const contract = loadArkConfigContract(BASE_CONFIG).config;
  return {
    schemaVersion: '1.0',
    completeness: 'complete',
    completenessReasons: [],
    resolverIdentity: 'rn03-test-resolver@1',
    compilerIdentity: 'typescript@test',
    compilerOptionsHash: 'fnv1a-options',
    tsconfigHash: 'fnv1a-tsconfig',
    evidenceRequirementsHash: resolvedFactsEvidenceRequirementsHash(contract),
    files: [
      {
        path: 'src/main.ts',
        contentHash: 'fnv1a-main',
        parseStatus: 'parsed',
        parseDiagnosticCount: 0,
        exportsOnlyTypes: false,
        typeOnlyExportNames: [],
        hasTopLevelSideEffects: false,
      },
    ],
    dependencies: [],
    capabilityUses: [],
    ambientUses: [],
    publishCalls: [],
    intentReferences: [],
    safetyUses: [],
    ...extra,
  };
}

describe('RN03 ArkRun resolver facts', () => {
  it('keeps facts schema 1.2 additive over 1.0/1.1', () => {
    expect(TYPES_VERSION).toBe(SCHEMA_VERSION);
    expect(RESOLVED_CANDIDATE_FACTS_SCHEMA_VERSION).toBe('1.2');
    expect(RESOLVED_CANDIDATE_FACTS_SCHEMA.properties.schemaVersion.enum).toEqual([
      '1.0',
      '1.1',
      '1.2',
    ]);
    expect(RESOLVED_CANDIDATE_FACTS_SCHEMA.required).not.toContain('arkRunKernelCalls');
    expect(RESOLVED_CANDIDATE_FACTS_SCHEMA.properties.arkRunKernelCalls).toBeTruthy();
    expect(RESOLVED_CANDIDATE_FACTS_SCHEMA.properties.arkRunManagedNews).toBeTruthy();
    expect(RESOLVED_CANDIDATE_FACTS_SCHEMA.properties.arkRunCompositionRootHits).toBeTruthy();
  });

  it('loads 1.0 payloads without ArkRun keys as empty arrays on 1.2', () => {
    const facts = createResolvedCandidateFacts(factsInput());
    expect(facts.schemaVersion).toBe('1.2');
    expect(facts.arkRunKernelCalls).toEqual([]);
    expect(facts.arkRunManagedNews).toEqual([]);
    expect(facts.arkRunCompositionRootHits).toEqual([]);
    expect(facts.arkRunDeclarations).toEqual([]);
    expect(loadResolvedCandidateFacts(facts)).toEqual(facts);
  });

  it('does not change evidenceRequirementsHash when arkRun is absent', () => {
    const without = resolvedFactsEvidenceRequirementsHash(
      loadArkConfigContract({ ...BASE_CONFIG, schemaVersion: '1.1' }).config
    );
    const withSilent = resolvedFactsEvidenceRequirementsHash(
      loadArkConfigContract({ ...BASE_CONFIG, schemaVersion: '1.2' }).config
    );
    expect(withSilent).toBe(without);
  });

  it('maps every closed ArkRun callee to a kernel-call kind', () => {
    for (const name of ARKRUN_KERNEL_FACTORY_CALLEES) {
      expect(arkRunKernelCallKind(name)).toBe('factory');
    }
    for (const name of ARKRUN_KERNEL_INTERACTION_CALLEES) {
      expect(arkRunKernelCallKind(name)).toBeTruthy();
    }
  });

  it('treats the companion package as the kernel, not the gate package', () => {
    expect(isArkRunKernelModuleSpecifier('@arkgate/runtime')).toBe(true);
    expect(isArkRunKernelModuleSpecifier('@arkgate/runtime/nestjs')).toBe(true);
    expect(isArkRunKernelModuleSpecifier('arkgate/runtime')).toBe(true);
    expect(isArkRunKernelModuleSpecifier('arkgate')).toBe(false);
  });

  it('extracts kernel factory call sites, aliases, and composition-root publishers', () => {
    const source = `
import { createArkKernel as makeKernel, createStrictArkKernel } from '@arkgate/runtime';
const ark = makeKernel();
createStrictArkKernel();
ark.publisher('Domain.Order.Placed');
ark.resolve('BillingService');
export function createArkKernel() { return ark; }
`;
    const calls = extractArkRunKernelCallsFromSource('src/main.ts', source);
    expect(ARKRUN_KERNEL_FACTORY_CALLEES).toContain('createArkKernel');
    expect(calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file: 'src/main.ts',
          kind: 'factory',
          callee: 'makeKernel',
          viaImport: true,
        }),
        expect.objectContaining({
          kind: 'factory',
          callee: 'createStrictArkKernel',
          viaImport: true,
        }),
        expect.objectContaining({
          kind: 'publisher',
          callee: 'publisher',
          receiver: 'ark',
          nameLiteral: 'Domain.Order.Placed',
        }),
        expect.objectContaining({
          kind: 'resolve',
          callee: 'resolve',
          receiver: 'ark',
          nameLiteral: 'BillingService',
        }),
      ])
    );
    expect(calls.some((call) => call.kind === 'factory' && call.callee === 'createArkKernel')).toBe(
      false
    );
  });

  it('ignores send/resolve/subscribe on receivers not traced to the kernel', () => {
    const source = `
export function handle(res, body, subject, socket) {
  res.send('ok');
  res.send(body);
  subject.subscribe('x');
  socket.send('hello');
  const emitter = { publish(name) { return name; } };
  emitter.publish('local');
  require.resolve('some-package');
}
`;
    expect(extractArkRunKernelCallsFromSource('src/application/http.ts', source)).toEqual([]);
  });

  it('traces kernel receivers through types, members, destructuring, and chained publishers', () => {
    const source = `
import type { ArkKernel as Kernel } from 'arkgate/nestjs';
import { createStrictArkKernel } from 'arkgate/runtime';
const ark = createStrictArkKernel();
const bus = ark.eventBus;
const { resolve } = ark;
export class Svc {
  constructor(private readonly kernel: Kernel) {}
  go() { return this.kernel.send(X, {}); }
}
bus.subscribe('Domain.A');
resolve('Clock');
ark.eventBus.publish('Domain.B');
ark.publisher('Application.S').send('Domain.C', {});
`;
    const calls = extractArkRunKernelCallsFromSource('src/application/svc.ts', source);
    const summary = calls
      .filter((call) => call.kind !== 'factory')
      .map((call) => `${call.kind}:${call.receiver ?? '-'}:${call.nameLiteral ?? '-'}`);
    expect(summary).toEqual([
      'send:kernel:-',
      'subscribe:bus:Domain.A',
      'resolve:-:Clock',
      'publish:eventBus:Domain.B',
      'publisher:ark:Application.S',
      'send:publisher:Domain.C',
    ]);
  });

  it('resolves define()/defineIntent() creators and string constants to call-site names', () => {
    const source = `
import { createStrictArkKernel, defineIntent } from 'arkgate/runtime';
const ark = createStrictArkKernel();
const PLACED = 'Domain.Order.Placed' as const;
const Placed = ark.registry.define<typeof PLACED, { id: string }>(PLACED);
const Shipped = defineIntent('Domain.Order.Shipped');
ark.send(Placed, { id: '1' });
ark.eventBus.subscribe(Shipped, () => undefined);
ark.send(Imported, {});
`;
    const names = extractArkRunKernelCallsFromSource('src/application/a.ts', source)
      .filter((call) => call.kind !== 'factory')
      .map((call) => call.nameLiteral ?? null);
    expect(names).toEqual(['Domain.Order.Placed', 'Domain.Order.Shipped', null]);
  });

  it('admits lenient factories and ArkModule.forRoot/forRootAsync from arkgate/nestjs only', () => {
    const source = `
import { ArkModule as Ark } from 'arkgate/nestjs';
import { createLenientArkKernel } from 'arkgate/runtime';
import { ConfigModule } from '@nestjs/config';
Ark.forRoot();
Ark.forRootAsync({ useFactory: () => k });
ConfigModule.forRoot();
createLenientArkKernel();
other.createArkKernel();
`;
    const factories = extractArkRunKernelCallsFromSource('src/app.module.ts', source)
      .filter((call) => call.kind === 'factory')
      .map((call) => call.callee);
    expect(factories).toEqual(['forRoot', 'forRootAsync', 'createLenientArkKernel']);
    expect(isArkRunKernelModuleSpecifier('arkgate/nestjs')).toBe(true);
  });

  it('traces identifiers imported from a kernel root module', () => {
    const matcher = createArkRunKernelRootSpecifierMatcher('src/application/a.ts', [
      'src/main.ts',
      'src/boot/**',
    ]);
    expect(matcher('../main')).toBe(true);
    expect(matcher('../main.js')).toBe(true);
    expect(matcher('../boot/kernel')).toBe(true);
    expect(matcher('./main')).toBe(false);
    expect(matcher('arkgate/runtime')).toBe(false);
    const source = `
import { ark } from '../main';
import { other } from './other';
ark.send(A, {});
other.send('x');
`;
    const withRoots = extractArkRunKernelCallsFromSource('src/application/a.ts', source, {
      isKernelRootSpecifier: matcher,
    });
    expect(withRoots.map((call) => call.receiver)).toEqual(['ark']);
    expect(extractArkRunKernelCallsFromSource('src/application/a.ts', source)).toEqual([]);
  });

  it('traces a namespace import of a composition root one member hop down', () => {
    const source = `
import * as main from '../main';
import * as util from './util';
export function wire5() { main.ark.publisher('Billing.Five'); }
export function wire6() { main.ark.eventBus.publish(Placed, {}); }
const kernel = main.ark;
kernel.send('Undeclared.K', {});
main.logger.info('x');
util.ark.send('Undeclared.U', {});
`;
    const calls = extractArkRunKernelCallsFromSource('src/application/x.ts', source, {
      isKernelRootSpecifier: (specifier) => specifier === '../main',
    });
    expect(calls.map((call) => `${call.receiver}:${call.callee}:${call.nameLiteral ?? ''}`)).toEqual([
      'ark:publisher:Billing.Five',
      'eventBus:publish:',
      'kernel:send:Undeclared.K',
    ]);
  });

  it('traces plain aliasing and typeof-typed bindings of a kernel receiver', () => {
    const source = `
import { ark } from '../main';
const kernel = ark;
let later;
later = kernel;
export function viaParam(bus: typeof ark) { return bus.send('Undeclared.A', {}); }
kernel.send('Undeclared.B', {});
later.send('Undeclared.C', {});
`;
    const calls = extractArkRunKernelCallsFromSource('src/application/a.ts', source, {
      isKernelRootSpecifier: (specifier) => specifier === '../main',
    });
    expect(calls.map((call) => `${call.receiver}:${call.nameLiteral}`)).toEqual([
      'bus:Undeclared.A',
      'kernel:Undeclared.B',
      'later:Undeclared.C',
    ]);
  });

  it('counts an untraced receiver only when the name is a kernel-valid intent', () => {
    const source = `
export async function viaParam(k, res) {
  await k.send('Application.Order.Place', {});
  await k.send('hello', {});
  res.send('ok');
  console.publish('Domain.Order.Placed');
}
`;
    const calls = extractArkRunKernelCallsFromSource('src/application/a.ts', source);
    expect(calls.map((call) => `${call.receiver}:${call.nameLiteral}`)).toEqual([
      'k:Application.Order.Place',
    ]);
  });

  it('counts an untraced receiver whose name carries a configured intent prefix', () => {
    const source = `
export function wire(k: any) {
  k.publisher('Billing.Order.Placed');
  k.publisher('Domain.X.Y');
  k.publisher('Other.X');
  k.send('Billing.', {});
}
`;
    const config = {
      layers: [
        { name: 'DomainModel', intentPrefixes: ['Billing.'] },
        { name: 'ApplicationOrchestration', intentPrefixes: ['App'] },
      ],
    };
    const prefixes = arkRunEffectiveIntentPrefixes(config);
    expect(prefixes).toContain('Billing.');
    expect(prefixes).toContain('App');
    expect(prefixes).toContain('Domain.');
    const calls = extractArkRunKernelCallsFromSource('src/application/x.ts', source, {
      intentPrefixes: prefixes,
    });
    expect(calls.map((call) => call.nameLiteral)).toEqual(['Billing.Order.Placed', 'Domain.X.Y']);
    // Without the project's prefixes only canonical names count.
    expect(
      extractArkRunKernelCallsFromSource('src/application/x.ts', source).map((c) => c.nameLiteral)
    ).toEqual(['Domain.X.Y']);
  });

  it('does not resolve a creator bound to two different names in one file', () => {
    const source = `
import { createStrictArkKernel } from 'arkgate/runtime';
const ark = createStrictArkKernel();
const Placed = ark.registry.define('Domain.Order.Placed');
ark.send(Placed, {});
function later() {
  const Placed = ark.registry.define('Domain.Order.Other');
  return Placed;
}
const N = 'Domain.A';
function shadow() { const N = 'Domain.B'; return N; }
ark.send(N, {});
`;
    const names = extractArkRunKernelCallsFromSource('src/application/a.ts', source)
      .filter((call) => call.kind !== 'factory')
      .map((call) => call.nameLiteral ?? null);
    expect(names).toEqual([null, null]);
  });

  it('detects barrels that re-export a kernel root', () => {
    const isRoot = (specifier: string) => specifier === '../main';
    expect(reexportsArkRunKernelRoot(`export { ark } from '../main';`, isRoot)).toBe(true);
    expect(reexportsArkRunKernelRoot(`export * from '../main';`, isRoot)).toBe(true);
    expect(
      reexportsArkRunKernelRoot(`import { ark } from '../main';\nexport { ark as kernel };`, isRoot)
    ).toBe(true);
    expect(
      reexportsArkRunKernelRoot(`import { ark } from '../main';\nexport const k = ark;\n`, isRoot)
    ).toBe(true);
    expect(reexportsArkRunKernelRoot(`export type { Kernel } from '../main';`, isRoot)).toBe(false);
    expect(reexportsArkRunKernelRoot(`export { util } from './util';`, isRoot)).toBe(false);
    expect(
      reexportsArkRunKernelRoot(`import { ark } from '../main';\nexport const x = 1;\n`, isRoot)
    ).toBe(false);
  });

  it('extracts new of admitted types and skips builtins', () => {
    const source = `
import { OrderService } from './order-service';
import { PolicyEngine } from '@arkgate/runtime';
new OrderService();
new PolicyEngine();
new Date();
new Error('no');
`;
    const news = extractArkRunManagedNewsFromSource(
      'src/application/app.ts',
      source,
      new Set(['OrderService'])
    );
    expect(news).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          typeName: 'OrderService',
          importedFrom: './order-service',
        }),
        expect.objectContaining({
          typeName: 'PolicyEngine',
          importedFrom: '@arkgate/runtime',
        }),
      ])
    );
    expect(news.some((fact) => fact.typeName === 'Date' || fact.typeName === 'Error')).toBe(false);
  });

  it('extracts file-scoped uses/reactsTo/raises/sends literals', () => {
    const source = `
export const billing = {
  uses: ['OrderService', 'Clock'],
  reactsTo: ['Domain.Order.Placed'],
  raises: ['Application.Billed'],
  sends: ['Application.Notify'],
};
`;
    expect(extractArkRunDeclarationsFromSource('src/application/billing.ts', source)).toEqual([
      {
        file: 'src/application/billing.ts',
        line: 3,
        uses: ['Clock', 'OrderService'],
        reactsTo: ['Domain.Order.Placed'],
        raises: ['Application.Billed'],
        sends: ['Application.Notify'],
      },
    ]);
  });

  it.each([
    "['Domain.Order.Placed'].concat(['Domain.Order.Paid'])",
    "['Domain.Order.Placed', ...common].filter(Boolean)",
    "['Domain.Order.Placed'].concat(more).filter(Boolean)",
  ])('reads the declaration list %s with and without TypeScript', (list) => {
    const source = `const common: string[] = [];\nexport const order = { sends: ${list} };\n`;
    for (const options of [{}, { ts }]) {
      const facts = extractArkRunDeclarationsFromSource('src/app/order.ts', source, options);
      expect(facts.map((fact) => fact.sends)).toEqual([['Domain.Order.Placed']]);
    }
  });

  it('does not read a declaration list from a call without a literal list', () => {
    const source = "export const order = { sends: names.concat(['Domain.Order.Placed']) };\n";
    for (const options of [{}, { ts }]) {
      expect(extractArkRunDeclarationsFromSource('src/app/order.ts', source, options)).toEqual([]);
    }
  });

  it('matches closed transport-bypass specifiers by exact or package-root subpath', () => {
    expect(isArkRunTransportBypassSpecifier('events')).toBe(true);
    expect(isArkRunTransportBypassSpecifier('node:events')).toBe(true);
    expect(isArkRunTransportBypassSpecifier('kafkajs/src/index')).toBe(true);
    expect(isArkRunTransportBypassSpecifier('@aws-sdk/client-sqs')).toBe(true);
    expect(isArkRunTransportBypassSpecifier('./events')).toBe(false);
    expect(isArkRunTransportBypassSpecifier('events-plus')).toBe(false);
  });

  it('lists value import clauses and skips type-only / commented forms', () => {
    const clauses: Array<{ clause: string; specifier: string }> = [];
    forEachArkRunValueImportClause(
      [
        "import { OrderService } from '../domain/order-service';",
        "import type { Kernel } from '@arkgate/runtime';",
        "// import { EventEmitter } from 'events';",
        "export { Clock } from '../domain/clock';",
      ].join('\n'),
      (clause, specifier) => clauses.push({ clause: clause.trim(), specifier })
    );
    expect(clauses).toEqual([
      { clause: '{ OrderService }', specifier: '../domain/order-service' },
      { clause: '{ Clock }', specifier: '../domain/clock' },
    ]);
  });

  it('canonicalizes ArkRun facts without changing Layers verdicts', () => {
    const facts = createResolvedCandidateFacts(
      factsInput({
        schemaVersion: '1.1',
        arkRunKernelCalls: [
          {
            file: 'src/main.ts',
            line: 4,
            kind: 'factory',
            callee: 'createStrictArkKernel',
            viaImport: true,
          },
        ],
        arkRunCompositionRootHits: [
          { file: 'src/main.ts', matchedRoot: 'src/main.ts', hasKernelFactory: true },
        ],
      })
    );
    expect(facts.arkRunKernelCalls).toHaveLength(1);
    expect(facts.arkRunCompositionRootHits[0]?.hasKernelFactory).toBe(true);
    expect(JSON.stringify(facts)).not.toMatch(/ARKRUN_|ruleId|violations/);
  });
});

describe('where the class of a construction comes from', () => {
  const scope = { isExternalModule: (name: string) => !name.startsWith('.'), isOwnType: () => false };
  const news = (source: string) =>
    extractArkRunManagedNewsFromSource('src/a.ts', source, new Set(['Order']), { ts, scope }).map(({ line }) => line);

  it('judges a chain of names once, however many functions repeat it', () => {
    const chain = Array.from(
      { length: 80 },
      (_, i) =>
        `export function h${i}(req: any) { const app = req.app; const ctx = app.ctx; const db = ctx.db; const m = db.m; return new m.Order(); }`
    );
    const started = Date.now();
    expect(news(chain.join('\n'))).toHaveLength(80);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it.each<[name: string, source: string, found: boolean]>([
    ['a cast of the global object', 'new (globalThis as any).Order();', false],
    ['a global object that the file declares', "import * as window from './order';\nnew window.Order();", true],
    ['a name with a loop', 'let a: any = b; let b: any = a; new a.Order();', true],
    ['a loop with one project module', "import * as p from './order';\nlet a: any = b; let b: any = a; b = p; var b: any = p; new a.Order();", true],
    ['a chain that ends in a package', "import * as p from 'pkg';\nconst a = p.x; const b = a.y; new b.Order();", false],
    ['a name that a later assignment fills', "import * as pkg from 'pkg';\nlet impl: any = pkg; impl = await import('./order'); new impl.Order();", true],
    ['a default value by assignment', "import * as pkg from 'pkg';\nimport * as p from './order';\nlet Order: any = pkg.Order; Order ??= p.Order; new Order();", true],
    ['an object pattern in an assignment', "import * as pkg from 'pkg';\nlet Order: any = pkg.Order; ({ Order } = await import('./order')); new Order();", true],
    ['a renamed name in an assignment', "import * as pkg from 'pkg';\nlet Order: any = pkg.Order; ({ Real: Order } = await import('./order')); new Order();", true],
    ['a list pattern in an assignment', "import * as pkg from 'pkg';\nimport * as p from './order';\nlet Order: any = pkg.Order; [Order] = p.all; new Order();", true],
    ['an assignment from a package', "import * as pkg from 'pkg';\nlet Order: any; Order = pkg.Order; new Order();", false],
    ['a package that the function loads late', "let sdk: any;\nexport async function f() { sdk ??= await import('pkg'); return new sdk.Order(); }", false],
    ['a name that nothing fills', 'let Order: any; new Order();', true],
    ['a class direct from a loaded package', "export async function f() { return new (await import('pkg')).Order(); }", false],
    ['a class direct from a required package', "new (require('pkg').Order)();", false],
    ['a class direct from a loaded project module', "export async function f() { return new (await import('./order')).Order(); }", true],
    ['a class that a call gives', "import { make } from 'pkg';\nnew (make().Order)();", true],
    ['a default in an assignment pattern', "import * as pkg from 'pkg';\nimport * as p from './order';\nlet Order: any = pkg.Order; ({ Order = p.Order } = pkg as any); new Order();", true],
    ['the rest of an assignment pattern', "import * as pkg from 'pkg';\nimport * as p from './order';\nlet all: any = pkg; ({ ...all } = p); new all.Order();", true],
    ['a loop that fills the name', "import * as pkg from 'pkg';\nlet Order: any = pkg.Order; for (Order of list) new Order();", true],
    ['a loop that declares the name', 'for (const Order of list) new Order();', true],
    ['a property of a class of a package', "import { Order } from 'pkg';\nOrder.defaults = {}; new Order();", false],
    ['a chain that no import starts', 'const b = unknown.y; new b.Order();', true],
  ])('%s', (_name, source, found) => {
    expect(news(source).length > 0).toBe(found);
  });
});
