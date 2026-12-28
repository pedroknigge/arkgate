import { describe, expect, it } from 'vitest';
import * as ts from 'typescript';
import {
  collectForbiddenCapabilityUses,
  extractSemanticDependencies,
} from '../../../src/index';
import {
  collectForbiddenCapabilityUses as collectFromBundle,
  extractSemanticDependencies as extractFromBundle,
} from '../../../bin/lib/analysis-engine.mjs';

function source(text: string, kind = ts.ScriptKind.TS) {
  return ts.createSourceFile('fixture.ts', text, ts.ScriptTarget.Latest, true, kind);
}

function dependencyShape(dependencies: ReturnType<typeof extractSemanticDependencies>) {
  return dependencies.map(({ specifier, kind, line, typeOnly, unresolved }) => ({
    specifier,
    kind,
    line,
    typeOnly,
    unresolved,
  }));
}

describe('canonical semantic analysis', () => {
  it('extracts TS/ESM/CJS dependency forms and ignores a shadowed require', () => {
    const input = source(
      [
        'import type { A } from "./a";',
        'export { type B } from "./b";',
        'import legacy = require("./legacy");',
        'const lazy = import("./lazy");',
        'const cjs = require("./cjs");',
        'const unknown = import(target);',
        'function local(require: (value: string) => unknown) { return require("./local"); }',
      ].join('\n')
    );

    expect(dependencyShape(extractSemanticDependencies(ts, input))).toEqual([
      { specifier: './a', kind: 'import', line: 1, typeOnly: true, unresolved: false },
      { specifier: './b', kind: 'export', line: 2, typeOnly: true, unresolved: false },
      { specifier: './legacy', kind: 'require', line: 3, typeOnly: false, unresolved: false },
      { specifier: './lazy', kind: 'dynamic-import', line: 4, typeOnly: false, unresolved: false },
      { specifier: './cjs', kind: 'require', line: 5, typeOnly: false, unresolved: false },
      { specifier: undefined, kind: 'dynamic-import', line: 6, typeOnly: false, unresolved: true },
    ]);
  });

  it('classifies every supported import/export type-only shape conservatively', () => {
    const input = source(
      [
        'import "./side-effect";',
        'import value from "./default";',
        'import * as ns from "./namespace";',
        'import { type A, B } from "./mixed";',
        'import { type C, type D } from "./named-types";',
        'import {} from "./empty-import";',
        'export * from "./star";',
        'export { value } from "./value";',
        'export { type E, value as other } from "./mixed-export";',
        'export type { F } from "./export-types";',
        'export {} from "./empty-export";',
        'const localValue = 1; export { localValue };',
        'const ignored = loader("./custom");',
      ].join('\n')
    );

    expect(dependencyShape(extractSemanticDependencies(ts, input))).toEqual([
      { specifier: './side-effect', kind: 'import', line: 1, typeOnly: false, unresolved: false },
      { specifier: './default', kind: 'import', line: 2, typeOnly: false, unresolved: false },
      { specifier: './namespace', kind: 'import', line: 3, typeOnly: false, unresolved: false },
      { specifier: './mixed', kind: 'import', line: 4, typeOnly: false, unresolved: false },
      { specifier: './named-types', kind: 'import', line: 5, typeOnly: true, unresolved: false },
      { specifier: './empty-import', kind: 'import', line: 6, typeOnly: false, unresolved: false },
      { specifier: './star', kind: 'export', line: 7, typeOnly: false, unresolved: false },
      { specifier: './value', kind: 'export', line: 8, typeOnly: false, unresolved: false },
      { specifier: './mixed-export', kind: 'export', line: 9, typeOnly: false, unresolved: false },
      { specifier: './export-types', kind: 'export', line: 10, typeOnly: true, unresolved: false },
      { specifier: './empty-export', kind: 'export', line: 11, typeOnly: false, unresolved: false },
    ]);
  });

  it('keeps TypeScript import-equals value/type evidence distinct (Y08 review)', () => {
    const input = source(
      [
        'import legacy = require("node:process");',
        'import type ProcessType = require("node:process");',
      ].join('\n')
    );
    expect(dependencyShape(extractSemanticDependencies(ts, input))).toEqual([
      { specifier: 'node:process', kind: 'require', line: 1, typeOnly: false, unresolved: false },
      { specifier: 'node:process', kind: 'require', line: 2, typeOnly: true, unresolved: false },
    ]);
  });

  it('resolves ambient aliases, globalThis static keys, and destructuring without local false positives', () => {
    const input = source(
      [
        'const Clock = Date;',
        'export const now = Clock.now();',
        'export const other = globalThis["Date"]["now"]();',
        'const { log } = globalThis.console;',
        'log("x");',
        'export function local(fetch: () => void) { fetch(); }',
      ].join('\n')
    );
    const uses = collectForbiddenCapabilityUses(ts, input, ['Date.now', 'console', 'fetch']);

    expect(uses.map(({ name }) => name).sort()).toEqual(['Date.now', 'Date.now', 'console']);
  });

  it('handles shorthand, longest-match, alias chains, and unsupported computed paths', () => {
    const input = source(
      [
        'const Platform = globalThis;',
        'const Clock = Platform.Date;',
        'Clock.now();',
        'globalThis.console.log("x");',
        'const ambient = { fetch };',
        'const localFetch = () => 1;',
        'const local = { fetch: localFetch };',
        'globalThis[key].console;',
        'factory().console.log("ignored");',
      ].join('\n')
    );

    expect(
      collectForbiddenCapabilityUses(ts, input, ['Date.now', 'console', 'console.log', 'fetch'])
        .map(({ name }) => name)
        .sort()
    ).toEqual(['Date.now', 'console.log', 'fetch']);
    expect(collectForbiddenCapabilityUses(ts, source('console.log("x")'), ['console'])).toHaveLength(1);
    expect(
      collectForbiddenCapabilityUses(ts, source('const { info } = console; info("x")'), [
        'console.log',
      ])
    ).toEqual([]);
  });

  it('keeps shorthand analysis fail-closed when TypeScript symbol lookup throws', () => {
    const input = source('const ambient = { fetch };');
    const throwingTs = {
      ...ts,
      createProgram(rootNames: readonly string[], options: ts.CompilerOptions, host?: ts.CompilerHost) {
        const checker = ts.createProgram([...rootNames], options, host).getTypeChecker();
        const throwingChecker = new Proxy(checker, {
          get(target, property, receiver) {
            if (property === 'getShorthandAssignmentValueSymbol') {
              return () => {
                throw new Error('synthetic shorthand lookup failure');
              };
            }
            const value = Reflect.get(target, property, receiver);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
        return { getTypeChecker: () => throwingChecker };
      },
    };

    expect(
      collectForbiddenCapabilityUses(throwingTs, input, ['fetch']).map(({ name }) => name)
    ).toEqual(['fetch']);
  });

  it('binds a file only when it declares a name it must look up, without touching the disk', () => {
    let programs = 0;
    const probes: string[] = [];
    const record =
      <Result>(probe: (name: string) => Result) =>
      (name: string) => {
        probes.push(name);
        return probe(name);
      };
    const countingTs = {
      ...ts,
      createProgram(rootNames: readonly string[], options: ts.CompilerOptions, host: ts.CompilerHost) {
        programs += 1;
        return ts.createProgram(rootNames, options, {
          ...host,
          directoryExists: record((name) => host.directoryExists?.(name) ?? false),
          getDirectories: record((name) => host.getDirectories?.(name) ?? []),
          realpath: record((name) => host.realpath?.(name) ?? name),
        });
      },
    };
    const names = (text: string, kind = ts.ScriptKind.TS) => {
      programs = 0;
      return collectForbiddenCapabilityUses(countingTs, source(text, kind), [
        'Date.now',
        'fetch',
      ]).map(({ name }) => name);
    };

    expect(names('import { a } from "./a";\nconst t: Date = a; Date.now(); fetch(t);')).toEqual([
      'Date.now',
      'fetch',
    ]);
    expect(programs).toBe(0);

    expect(names('import { fetch } from "./port";\nfetch(); Date.now();')).toEqual(['Date.now']);
    expect(programs).toBe(1);

    // JavaScript declares by assignment: no syntactic declaration, still a local name.
    expect(names('Date.now = () => 1;\nDate.now();', ts.ScriptKind.JS)).toEqual([]);
    expect(programs).toBe(1);
    expect(probes).toEqual([]);
  });

  it('keeps single-file binding off for a complete global read into a function local', () => {
    let programs = 0;
    const countingTs = {
      ...ts,
      createProgram(...args: Parameters<typeof ts.createProgram>) {
        programs += 1;
        return ts.createProgram(...args);
      },
    };
    const names = (text: string) => {
      programs = 0;
      return collectForbiddenCapabilityUses(countingTs, source(text), ['process', 'Date.now']).map(
        ({ name }) => name
      );
    };

    expect(names('function f() { const env = process.env; return env.HOME; }')).toEqual(['process']);
    expect(programs).toBe(0);
    // Two aliases, two passes: still one binding of the file.
    expect(names('const f = () => C.now(); function g() { const C2 = Date; C2.now(); } const C = Date;'))
      .toEqual(['Date.now', 'Date.now']);
    expect(programs).toBe(1);
  });

  it('follows a destructured parent that is itself an entry', () => {
    // ark-check asks for the layer list and the capability entries in one call.
    for (const text of [
      'const { Date: D } = globalThis; D.now();',
      'const { Date: { now } } = globalThis;',
      'function f() { const C = Date; return C.now(); }',
    ]) {
      const names = collectForbiddenCapabilityUses(ts, source(text), ['Date', 'Date.now']).map(
        ({ name }) => name
      );
      expect(names, text).toEqual(expect.arrayContaining(['Date', 'Date.now']));
    }
  });

  it('counts a require that the file only declares as the real one', () => {
    for (const text of [
      'declare const require: any; require("./db");',
      'declare function require(id: string): any; require("./db");',
    ]) {
      expect(dependencyShape(extractSemanticDependencies(ts, source(text))), text).toEqual([
        { specifier: './db', kind: 'require', line: 1, typeOnly: false, unresolved: false },
      ]);
    }
  });

  it('reads the same dependencies from nodes a caller already collected', () => {
    const input = source(
      'import a from "a"; export * from "b"; { require("c"); } import d = require("d"); import(e);'
    );
    const nodes: ts.Node[] = [];
    const visit = (node: ts.Node): void => {
      if (
        ts.isImportDeclaration(node) ||
        ts.isExportDeclaration(node) ||
        ts.isImportEqualsDeclaration(node) ||
        ts.isCallExpression(node)
      ) {
        nodes.push(node);
      }
      ts.forEachChild(node, visit);
    };
    visit(input);
    expect(extractSemanticDependencies(ts, input, nodes)).toEqual(
      extractSemanticDependencies(ts, input)
    );
  });

  it('returns no capability uses for an empty policy and top-level declarations', () => {
    const input = source(
      [
        'function fetch() {}',
        'class console { static log() {} }',
        'enum Date { now }',
        'fetch(); console.log(); Date.now;',
      ].join('\n')
    );

    expect(collectForbiddenCapabilityUses(ts, input, [])).toEqual([]);
    expect(collectForbiddenCapabilityUses(ts, input, ['fetch', 'console', 'Date.now'])).toEqual([]);
  });

  it('keeps the generated CLI bundle byte-for-byte equivalent at the semantic boundary', () => {
    const text = 'const Clock = Date; Clock.now(); import(target); require("./db");';
    const kernelSource = source(text, ts.ScriptKind.JS);
    const bundleSource = source(text, ts.ScriptKind.JS);

    expect(dependencyShape(extractFromBundle(ts, bundleSource))).toEqual(
      dependencyShape(extractSemanticDependencies(ts, kernelSource))
    );
    expect(
      collectFromBundle(ts, bundleSource, ['Date.now']).map(({ name, line }) => ({ name, line }))
    ).toEqual(
      collectForbiddenCapabilityUses(ts, kernelSource, ['Date.now']).map(({ name, line }) => ({
        name,
        line,
      }))
    );
  });

  it('meets the labeled adversarial corpus false-negative and false-positive gates', () => {
    const corpus = [
      { source: 'fetch("/x")', expected: ['fetch'] },
      { source: 'const request = fetch; request("/x")', expected: ['fetch'] },
      { source: 'Date.now()', expected: ['Date.now'] },
      { source: 'const Clock = Date; Clock.now()', expected: ['Date.now'] },
      { source: 'globalThis.Date.now()', expected: ['Date.now'] },
      { source: 'globalThis["Date"]["now"]()', expected: ['Date.now'] },
      { source: 'const { now } = Date; now()', expected: ['Date.now'] },
      { source: 'const { log } = globalThis.console; log("x")', expected: ['console'] },
      { source: 'console.log("x")', expected: ['console'] },
      { source: 'const c = globalThis["console"]; c.log("x")', expected: ['console'] },
      { source: 'function f(fetch: () => void) { fetch(); }', expected: [] },
      { source: 'const Date = { now: () => 1 }; Date.now()', expected: [] },
      { source: 'const console = { log() {} }; console.log()', expected: [] },
      { source: 'import { fetch } from "./port"; fetch()', expected: [] },
      { source: 'type T = typeof fetch;', expected: [] },
      { source: 'const obj = { fetch: 1 }; obj.fetch', expected: [] },
      { source: 'function f(Date: { now(): number }) { Date.now(); }', expected: [] },
      { source: 'class console { static log() {} } console.log()', expected: [] },
      { source: 'const globalThis = { Date: { now: () => 1 } }; globalThis.Date.now()', expected: [] },
      { source: 'const fetcher = { fetch() {} }; fetcher.fetch()', expected: [] },
      { source: 'Date!.now()', expected: ['Date.now'] },
      { source: '(Date as any).now()', expected: ['Date.now'] },
      { source: '(fetch).call(null)', expected: ['fetch'] },
      { source: 'const d = Date!; d.now()', expected: ['Date.now'] },
      { source: 'let x; ({ now: x } = Date);', expected: ['Date.now'] },
      { source: 'let x; ({ Date: { now: x } } = globalThis);', expected: ['Date.now'] },
      { source: 'const { Date: { now } } = globalThis;', expected: ['Date.now'] },
      { source: "const { ['now']: x } = Date;", expected: ['Date.now'] },
      { source: 'function f({ now } = Date) { return now(); }', expected: ['Date.now'] },
      { source: 'export default fetch;', expected: ['fetch'] },
      { source: 'const fetch = 1; export default fetch;', expected: [] },
      { source: 'let x; const Date = { now: 1 }; ({ now: x } = Date);', expected: [] },
      { source: 'let x; ({ parse: x } = Date);', expected: [] },
      { source: 'interface fetch { a: 1 } export default fetch;', expected: [] },
      // A declaration with no runtime value does not shadow the global.
      { source: 'declare const Date: { now(): number }; Date.now()', expected: ['Date.now'] },
      { source: 'declare function fetch(u: string): unknown; fetch("/x")', expected: ['fetch'] },
      { source: 'declare namespace console { function log(): void } console.log()', expected: ['console'] },
      { source: 'declare class console { static log(): void } console.log()', expected: ['console'] },
      { source: 'export {}; declare global { var fetch: any } fetch("/x")', expected: ['fetch'] },
      { source: 'interface Date { a: 1 } declare const Date: { now(): number }; Date.now()', expected: ['Date.now'] },
      { source: 'interface console { a: 1 } console.log()', expected: ['console'] },
      { source: 'type fetch = () => void; fetch()', expected: ['fetch'] },
      { source: 'import type { fetch } from "./port"; fetch()', expected: ['fetch'] },
      { source: 'import { type fetch } from "./port"; fetch()', expected: ['fetch'] },
      { source: 'declare const fetch: any; export default fetch;', expected: ['fetch'] },
      { source: 'import type { fetch } from "./port"; export default fetch;', expected: [] },
      { source: 'interface console { a: 1 } class console { static log() {} } console.log()', expected: [] },
      { source: 'function fetch(a: 1): void; function fetch() {} fetch()', expected: [] },
      { source: 'import fetch from "./port"; fetch()', expected: [] },
      { source: 'import * as console from "./port"; console.log()', expected: [] },
      { source: 'declare const Date: any; function f(Date: any) { Date.now(); }', expected: [] },
      { source: 'declare const Date: any; function f() { const Date = { now() {} }; Date.now(); }', expected: [] },
      // Aliases follow their own scope.
      { source: 'function f() { const C = Date; return C.now(); }', expected: ['Date.now'] },
      { source: 'const f = () => C.now(); const C = Date;', expected: ['Date.now'] },
      { source: 'function f() { const g = globalThis; { const C = g.Date; C.now(); } }', expected: ['Date.now'] },
      { source: 'class A { m() { const C = (Date as any)!; return C.now(); } }', expected: ['Date.now'] },
      { source: 'const { Date: D } = globalThis; D.now()', expected: ['Date.now'] },
      { source: 'function f() { const { Date } = globalThis; return Date.now(); }', expected: ['Date.now'] },
      { source: 'function f({ Date: D } = globalThis) { return D.now(); }', expected: ['Date.now'] },
      { source: 'const { a: { now } = Date } = x;', expected: ['Date.now'] },
      { source: 'function f() { const C = Date; } function g(C: any) { C.now(); }', expected: [] },
      { source: 'function f() { const C = Date; { const C = { now() {} }; C.now(); } }', expected: [] },
      { source: 'function f(Date: any) { const C = Date; return C.now(); }', expected: [] },
      { source: 'const { Date: D } = { Date: { now() {} } }; D.now()', expected: [] },
    ];
    let falseNegatives = 0;
    let falsePositives = 0;
    let expectedNegatives = 0;

    for (const entry of corpus) {
      const actual = collectForbiddenCapabilityUses(
        ts,
        source(entry.source),
        ['fetch', 'Date.now', 'console']
      ).map(({ name }) => name);
      expect([...new Set(actual)].sort(), entry.source).toEqual([...entry.expected].sort());
      for (const expected of entry.expected) {
        if (!actual.includes(expected)) falseNegatives += 1;
      }
      if (entry.expected.length === 0) {
        expectedNegatives += 1;
        if (actual.length > 0) falsePositives += 1;
      }
    }

    expect(falseNegatives).toBe(0);
    expect(falsePositives / expectedNegatives).toBeLessThan(0.005);
  });

  it('counts one use once when it is found through a wrapper and through its identifier', () => {
    for (const text of ['(fetch).call(null)', 'fetch!.call(null)', 'let x; ({ fetch: x } = globalThis);']) {
      expect(collectForbiddenCapabilityUses(ts, source(text), ['fetch']), text).toHaveLength(1);
    }
  });

  it.each<[code: string, expected: string[]]>([
    ['(process as NodeJS.Process).env.PORT;', ['process.env']],
    ['process!.env;', ['process.env']],
    ['(process as any)?.env;', ['process.env']],
    ['(globalThis as any).process.env;', ['process.env']],
    ['(Date as any).now();', ['Date.now']],
    ['(process as any).cwd();', ['process']],
    ['(process as any)[k];', ['process']],
    ['f(process as any);', ['process']],
    ['new (Date as any)();', ['Date']],
  ])('gives one use for one wrapped access: %s', (code, expected) => {
    const forbidden = ['process', 'process.env', 'Date', 'Date.now'];
    for (const collect of [collectForbiddenCapabilityUses, collectFromBundle]) {
      expect(collect(ts, source(code), forbidden).map((use) => use.name)).toEqual(expected);
    }
  });

  it('reads import.defer and import.source as dynamic imports', () => {
    const input = source(
      [
        'await import.defer("./a");',
        'await import.source("./b");',
        'await import.defer(name);',
        'import.meta.resolve("./c");',
        'loader.defer("./d");',
      ].join('\n')
    );
    for (const extract of [extractSemanticDependencies, extractFromBundle]) {
      expect(dependencyShape(extract(ts, input))).toEqual([
        { specifier: './a', kind: 'dynamic-import', line: 1, typeOnly: false, unresolved: false },
        { specifier: './b', kind: 'dynamic-import', line: 2, typeOnly: false, unresolved: false },
        { specifier: undefined, kind: 'dynamic-import', line: 3, typeOnly: false, unresolved: true },
      ]);
    }
  });

  it.each<[code: string, forbidden: string[], expected: string[]]>([
    ['process.env[k];', ['process.env'], ['process.env']],
    ['process.env[k].x.y;', ['process.env'], ['process.env']],
    ['process[k];', ['process.env'], []],
    ['process[k];', ['process'], ['process']],
    ['globalThis.process.env[k];', ['process.env'], ['process.env']],
    ['globalThis[k];', ['process', 'fetch'], []],
    ['globalThis[k];', ['globalThis'], ['globalThis']],
    ['Date[k]();', ['Date.now'], []],
    ['Date[k]();', ['Date'], ['Date']],
    ['const P = process; P.env[k];', ['process.env'], ['process.env']],
    ['const { a } = process[k];', ['process.env.a'], []],
    ['const E = process[k]; E.env;', ['process.env.env'], []],
    ['const f = (process, k) => process.env[k];', ['process.env'], []],
    ['process.env[process.env.K];', ['process.env'], ['process.env', 'process.env']],
  ])('a dynamic key uses the path before it: %s with %j', (code, forbidden, expected) => {
    for (const collect of [collectForbiddenCapabilityUses, collectFromBundle]) {
      expect(collect(ts, source(code), forbidden).map((use) => use.name)).toEqual(expected);
    }
  });

  it.each<[code: string, forbidden: string[], expected: [name: string, through: boolean][]]>([
    ['globalThis.process.env;', ['globalThis', 'process.env'], [['process.env', true]]],
    ['process.env;', ['globalThis', 'process.env'], [['process.env', false]]],
    ['globalThis.process.env;', ['process.env'], [['process.env', false]]],
    ['globalThis.other;', ['globalThis'], [['globalThis', false]]],
  ])('says when a use goes through a forbidden globalThis: %s with %j', (code, forbidden, expected) => {
    for (const collect of [collectForbiddenCapabilityUses, collectFromBundle]) {
      const uses = collect(ts, source(code), forbidden);
      expect(uses.map((use) => [use.name, 'throughGlobalThis' in use])).toEqual(expected);
      expect(uses.filter((use) => use.throughGlobalThis).length).toBe(
        expected.filter(([, through]) => through).length
      );
    }
  });

  it.each<[code: string, forbidden: string[], expected: string[]]>([
    ['const { ...rest } = process;', ['process.rest'], []],
    ['const { [k]: env } = process;', ['process.k', 'process.env'], []],
    ["const { ['env']: e } = process;", ['process.env'], ['process.env']],
    ['({ [k]: e } = process);', ['process'], ['process']],
    ['const { env } = process; env.PORT;', ['process.env'], ['process.env']],
    ['({ env: { PORT: p } = {} } = process);', ['process.env.PORT'], ['process.env.PORT']],
    ['({ env } == process);', ['process.env'], []],
    ['const [env] = process;', ['process.env'], []],
    ['const o = { x: process };', ['process.env'], []],
    ['let a; ({ a = process } = x);', ['process'], ['process']],
    ['(Date satisfies unknown).now();', ['Date.now'], ['Date.now']],
    ['const E = process.env[k]; E.X;', ['process.env'], ['process.env']],
    ['const { a } = process[k];', ['process.a'], []],
    [
      'const f = () => { const e = process.env; return e.PORT; };',
      ['process.env.PORT'],
      ['process.env.PORT'],
    ],
  ])('names each pattern and wrapper form once: %s with %j', (code, forbidden, expected) => {
    for (const collect of [collectForbiddenCapabilityUses, collectFromBundle]) {
      expect(collect(ts, source(code), forbidden).map((use) => use.name)).toEqual(expected);
    }
  });

  it('a call of import.meta is not a dynamic import', () => {
    expect(extractSemanticDependencies(ts, source('import.meta("./a");'))).toEqual([]);
  });
});
