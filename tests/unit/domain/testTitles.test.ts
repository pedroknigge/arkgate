import { describe, expect, it } from 'vitest';
import { readTestTitles } from '../../../src/domain/testTitles';

const titles = (source: string) => readTestTitles('a.test.tsx', source);

describe('test titles', () => {
  it.each([
    "it('INV-X holds', () => {});",
    "it('INV-X holds');",
    'it(\n  // why\n  "INV-X holds",\n  () => {});',
    "test.only('INV-X holds', () => {});",
    "it.concurrent('INV-X holds', async () => {});",
    "it.effect('INV-X holds', () => program);",
    "it.scopedLive.only('INV-X holds', () => program);",
    "describe.sequential.only('INV-X holds', () => {});",
    "it.each([1, 2])('INV-X holds', (n) => {});",
    "it.each<{ a: Map<string, number> }>([{ a: f(1) }])('INV-X holds', () => {});",
    "it.each`\n  a | b\n  ${1} | ${f({ b: 2 })}\n`('INV-X holds', () => {});",
    "test.for([1])('INV-X holds', () => {});",
    "it.prop([fc.string()])('INV-X holds', () => {});",
    "test.describe('INV-X holds', () => {});",
    "Deno.test('INV-X holds', () => {});",
    "await t.test('INV-X holds', async () => {});",
    "it('INV-X holds', { timeout: 10, skip: false }, () => {});",
    "fit('INV-X holds', () => {});",
    "const a = <p>Don't</p>;\nit('INV-X holds', () => {});",
    "const a = /[\"']/;\nit('INV-X holds', () => {});",
    "describe.skipIf(!db)('store', () => { it('INV-X holds', () => {}); });",
    "it.skip('other', () => {});\nit('INV-X holds', () => {});",
    "const dbIt = base.extend({});\ndbIt('INV-X holds', () => {});",
    "import { orderTest } from './fixtures';\norderTest('INV-X holds', ({ order }) => {});",
    "import { todoTest } from './fixtures';\ntodoTest('INV-X holds', () => {});",
    "db_test('INV-X holds', body);",
    "mytest('INV-X holds', () => {});",
    "OrderTest('INV-X holds', () => {});",
    "fixtures.dbIt('INV-X holds', () => {});",
    "orderTest.only('INV-X holds', () => {});",
    "myTest.for([1])('INV-X holds', () => {});",
    "orderDescribe('INV-X holds', () => {});",
    "const dbit: typeof base = base.extend<{ a: number }>({});\ndbit('INV-X holds', () => {});",
    "import { it as specit } from 'vitest';\nspecit('INV-X holds', () => {});",
    "import { it as base } from 'vitest';\nconst appit = base.concurrent;\nappit('INV-X holds', () => {});",
    "const dbContext = describe;\ndbContext('INV-X holds', () => {});",
    "const dbIt = hasDb ? it : it.skip;\ndbIt('INV-X holds', () => {});",
  ])('counts %s', (source) => {
    expect(titles(source)).toContain('INV-X holds');
  });

  it.each([
    "xit('INV-X holds', () => {});",
    "xtest('INV-X holds', () => {});",
    "xdescribe('s', () => { it('INV-X holds', () => {}); });",
    "it.skip('INV-X holds', () => {});",
    "it.todo('INV-X holds');",
    "it.fails('INV-X holds', () => {});",
    "it.skip.each([1])('INV-X holds', () => {});",
    "it.concurrent.skip('INV-X holds', () => {});",
    "it.skipIf(slow)('INV-X holds', () => {});",
    "describe.skip('s', () => { describe('t', () => { it('INV-X holds', () => {}); }); });",
    "describe.skip.each([1])('s', () => { it('INV-X holds', () => {}); });",
    "describe('s', { skip: true }, () => { it('INV-X holds', () => {}); });",
    "test('INV-X holds', { skip: 'slow' }, () => {});",
    "test('INV-X holds', { todo: true }, () => {});",
    "// it('INV-X holds', () => {});",
    'const doc = "write it(\'INV-X holds\', fn) here";',
    "const doc = `it('INV-X holds', fn)`;",
    "emit('INV-X holds', () => {});",
    "submit('INV-X holds', () => {});",
    "createContext('INV-X holds', () => {});",
    "pattern.test('INV-X holds');",
    "orderTest.skip('INV-X holds', () => {});",
    "skipIt('INV-X holds', () => {});",
    "xDescribe('s', () => { it('INV-X holds', () => {}); });",
    "const slowIt = it.skip;\nslowIt('INV-X holds', () => {});",
    "import { test as base } from 'vitest';\nconst slow = base.skip;\nconst slowTest = slow;\nslowTest('INV-X holds', () => {});",
    "import { xit as slowIt } from './runner';\nslowIt('INV-X holds', () => {});",
    "const slowDescribe = describe.skip;\nslowDescribe('s', () => { it('INV-X holds', () => {}); });",
    "isTest('INV-X holds');",
    "latest('INV-X holds', other);",
    "isLatest('INV-X holds', other);",
    "attest('INV-X holds', other);",
    "createVitest('INV-X holds', {});",
    "new OrderTest('INV-X holds', other);",
    "const audit = log.write;\naudit('INV-X holds', () => {});",
    "// const emit = it.only;\nemit('INV-X holds', () => {});",
    "it(name('INV-X holds'), () => {});",
  ])('does not count %s', (source) => {
    expect(titles(source)).toEqual([]);
  });

  it('gives the text of the first literal of the title', () => {
    expect(titles("it(`INV-X ${n} holds`, f);\nit('INV-Y ' + n, f);")).toEqual([
      'INV-X ${n} holds',
      'INV-Y ',
    ]);
  });

  it.each([
    "it.each([1, 2])('INV-X holds %s', (n) => { expect(n).toBe(1); });\n",
    "describe('INV-X', () => {\n",
    'it.only.concurrent',
    "it('a' + ",
    'it(`${',
    'it.each(',
    'aTest',
    'await emit ',
    'const aIt = it.only;\naIt(',
    'const a: ',
  ])('is linear in the source size: %j', (piece) => {
    const started = performance.now();
    titles(piece.repeat(20_000));
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
