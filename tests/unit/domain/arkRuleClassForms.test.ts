/** Forms of one class shape: each has the verdict of its plain equivalent. */
import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import {
  buildEffectiveArkRules,
  loadArkRulesContract,
} from '../../../src/domain/arkRulesContract';
import { evaluateArkRuleSensors, extractClassShapesFromSource } from '../../../src/domain/arkRuleSensors';
import { matchSimpleGlob } from '../../../bin/lib/invariant-coverage-io.mjs';

const SENSORS = ['aggregate-private-state', 'always-valid-factory', 'domain-event-on-mutation'];

function findings(source: string, host: unknown, appliesTo?: string[], file = 'src/domain/order.ts') {
  const contract = loadArkRulesContract({
    schemaVersion: '1.0',
    layer: 'DomainModel',
    structure: SENSORS.map((sensor) => ({
      id: sensor,
      sensor,
      mode: 'enforced',
      ...(appliesTo ? { appliesTo } : {}),
    })),
  }).config;
  const arkRules = buildEffectiveArkRules([
    { layer: 'DomainModel', sourceFile: 'arkrules/DomainModel.json', file: contract },
  ]);
  return evaluateArkRuleSensors({
    arkRules,
    classShapes: extractClassShapesFromSource(file, source, { ts: host as never }),
    files: [file],
  }).map((finding) => finding.sensor);
}

const cls = (body: string) => `export class Order {\n  static create() { return new Order(); }\n  ${body}\n}\n`;
const STATE = ['aggregate-private-state'];
const EVENT = ['domain-event-on-mutation'];

const EVERYWHERE: ReadonlyArray<[body: string, expected: string[]]> = [
  ['#total = 0;\n  get total() { return this.#total; }', []],
  ['private total = 0;', []],
  ['total = 0;', STATE],
  ['set #total(v: number) {}', []],
  ['constructor(public total: number) {}', STATE],
  ['constructor(private a: number, public total: number) {}', STATE],
  ['constructor(public readonly total: number) {}', []],
  ['constructor(readonly total: number) {}', []],
  ['constructor(private total: number, protected b: string, c: number) {}', []],
  ['private n = 0;\n  add() { this.n += 1; }', EVENT],
  ['private n = 0;\n  add() { this.n++; }', EVENT],
  ['private n = 0;\n  add() { this.n--; }', EVENT],
  ['private n = 0;\n  add() { ++this.n; }', EVENT],
  ['#n = 0;\n  add() { this.#n++; }', EVENT],
  ['#n = 0;\n  add() { this.#n = 1; }', EVENT],
  ["private n = 0;\n  add() { this['n'] = 1; }", EVENT],
  ['private n = 0;\n  add(k: string) { this[k] = 1; }', EVENT],
  ['private n = 0;\n  read() { return this.n + 1; }', []],
  ['private n = 0;\n  read() { return this.n === 1; }', []],
  ['private n = 0;\n  add() { this.n++; this.record(); }\n  record() {}', []],
  ['private n = 0;\n  add() { this.#apply(); }\n  #apply() { this.n = 1; }', EVENT],
  ['private n = 0;\n  add() { this.#apply(); this.#validate(); }\n  #apply() { this.n = 1; }\n  #validate() {}', []],
  ['#events: string[] = [];\n  private n = 0;\n  add() { this.n = 1; this.#events.push("a"); }', []],
  ['#events: string[] = [];\n  clear() { this.#events = []; }', []],
];

const TREE_ONLY: ReadonlyArray<[body: string, expected: string[]]> = [
  ['private n = 0;\n  add() { [this.n] = [1]; }', EVENT],
  ['private n = 0;\n  add() { ({ a: this.n } = { a: 1 }); }', EVENT],
  ['private n = 0;\n  add() { [this.n = 2] = []; }', EVENT],
  ['private n = 0;\n  add() { [...this.n] = []; }', EVENT],
  ['private n = 0;\n  add() { (this as any).n = 1; }', EVENT],
  ['private n = 0;\n  read() { const [a] = [this.n]; return -a; }', []],
  ["private n = 0;\n  add() { this['apply'](); }\n  private apply() { this.n = 1; }", EVENT],
];

describe('class forms with one meaning', () => {
  it.each([...EVERYWHERE, ...TREE_ONLY])('syntax tree: %s', (body, expected) => {
    expect(findings(cls(body), ts)).toEqual(expected);
  });

  it.each(EVERYWHERE)('text scanner: %s', (body, expected) => {
    expect(findings(cls(body), null)).toEqual(expected);
  });

  it('a public parameter property needs a factory, as a public field does', () => {
    const field = 'export class O { public total: number; constructor(total: number) { this.total = total; } }';
    const parameter = 'export class O { constructor(public total: number) {} }';
    for (const host of [ts, null]) {
      expect(findings(field, host)).toEqual(['aggregate-private-state', 'always-valid-factory']);
      expect(findings(parameter, host)).toEqual(findings(field, host));
    }
  });
});

describe('one glob dialect', () => {
  it.each([
    [['src/domain/**/*.entity.{ts,tsx}'], ['src/domain/**/*.entity.ts', 'src/domain/**/*.entity.tsx']],
    [['src/{domain,model}/**'], ['src/domain/**', 'src/model/**']],
  ])('appliesTo %j is %j', (braces, written) => {
    const source = 'export class B { x = 1 }';
    for (const file of ['src/domain/billing/b.entity.ts', 'src/domain/b.entity.tsx', 'src/other/b.ts']) {
      expect(findings(source, ts, braces, file)).toEqual(findings(source, ts, written, file));
      expect(braces.some((glob) => matchSimpleGlob(glob, file))).toBe(
        written.some((glob) => matchSimpleGlob(glob, file))
      );
    }
    expect(findings(source, ts, braces, 'src/domain/billing/b.entity.ts')).toContain('aggregate-private-state');
  });

  it('testGlobs take braces, and an escaped brace is a character', () => {
    expect(matchSimpleGlob('tests/**/*.{test,spec}.ts', 'tests/a/b.spec.ts')).toBe(true);
    expect(matchSimpleGlob('tests/**/*.{test,spec}.ts', 'tests/a/b.e2e.ts')).toBe(false);
    expect(matchSimpleGlob('tests/\\{a\\}.ts', 'tests/{a}.ts')).toBe(true);
    expect(matchSimpleGlob('', 'a.ts')).toBe(false);
  });
});
