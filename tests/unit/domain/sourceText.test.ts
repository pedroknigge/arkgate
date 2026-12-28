import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { callArgumentsStart, readSourceText } from '../../../src/domain/sourceText';
import { extractArkRunKernelCallsFromSource } from '../../../src/domain/arkRunFacts';
import { extractArkOrderGenericUpdatesFromSource } from '../../../src/domain/arkOrderFacts';
import { extractClassShapesFromSource } from '../../../src/domain/arkRuleSensors';

const CALL = "ark.send('App.A')";
/** Text before and after the call, and whether the call is code. */
const FORMS: ReadonlyArray<[name: string, file: string, before: string, after: string, code: boolean]> = [
  ['a glob in a string', 'a.ts', "const a = 'image/*';\n", ';\n/** doc */', true],
  ['a protocol in a string', 'a.ts', "const a = ['//cdn', ", '];', true],
  ['a comment opener in a regex', 'a.ts', 'const a = /\\/*$/;\n', ';\n/** doc */', true],
  ['quotes in a regex', 'a.ts', 'const a = /["\']/;\n', ";\nconst b = 'x';", true],
  ['an apostrophe in JSX text', 'a.tsx', "const a = <p>Don't</p>;\n", ";\nconst b = 'x';", true],
  ['an interpolation', 'a.ts', 'const a = `v ${', '} w`;', true],
  ['a nested template', 'a.ts', 'const a = `v ${b ? `x ${', '}` : ``} w`;', true],
  ['a string', 'a.ts', 'const a = "call ', '";', false],
  ['template text', 'a.ts', 'const a = `call ', '`;', false],
  ['a line comment', 'a.ts', '// ', '\nconst a = 1;', false],
  ['a block comment', 'a.ts', '/* ', ' */ const a = 1;', false],
];

describe('source text', () => {
  describe.each([
    ['syntax tree', ts],
    ['tokenizer', null],
  ])('%s', (_name, host) => {
    it.each(FORMS)('code or not: %s', (_form, file, before, after, isCode) => {
      const content = before + CALL + after;
      const text = readSourceText(file, content, { ts: host as never });
      expect(text.bare).toHaveLength(content.length);
      expect(text.code).toHaveLength(content.length);
      expect(text.bare.startsWith('ark.send(', before.length)).toBe(isCode);
    });

    it('keeps module specifiers and quotes, and blanks the rest of the strings', () => {
      const content =
        "import a from './a';\nexport * from \"./b\";\nconst c = import('./c');\nconst d = import.defer('./d');\nconst e = require('./e');\nconst f = 'text';\n";
      const { bare } = readSourceText('a.ts', content, { ts: host as never });
      expect(bare).toBe(content.replace('text', '    '));
    });

    it('gives the line of a character', () => {
      const { lineAt } = readSourceText('a.ts', 'a\nbb\n\nc', { ts: host as never });
      expect([0, 1, 2, 5, 6].map(lineAt)).toEqual([1, 1, 2, 3, 4]);
    });

    it('is linear in the source size', () => {
      const line = `const v = ['image/*', \`a \${f('x')} b\`, /["']/, g("Don't")]; // it's\n`;
      const content = line.repeat(20_000) + CALL;
      const started = performance.now();
      const { bare } = readSourceText('big.ts', content, { ts: host as never });
      expect(bare.endsWith("ark.send('     ')")).toBe(true);
      expect(performance.now() - started).toBeLessThan(10_000);
    });
  });

  it.each(['`${', "'a\n", '`', '/*', '"', '${`', "f('"])(
    'the tokenizer is linear over unclosed %j',
    (piece) => {
      const started = performance.now();
      expect(readSourceText('a.ts', piece.repeat(60_000)).bare).toHaveLength(piece.length * 60_000);
      expect(performance.now() - started).toBeLessThan(5_000);
    }
  );

  it.each([
    ['f(', 1],
    ['f<Map<string, X<Y>>>(', 20],
    ['f<(a: A) => B>(', 14],
    ['f ?.(', 4],
    ['f < g', -1],
    ['f;', -1],
  ])('call arguments of %j', (text, expected) => {
    expect(callArgumentsStart(text, 1)).toBe(expected);
  });

  it('the extractors that read it are linear in the source size', () => {
    const accept = "export const accept = 'image/*';\n".repeat(20_000);
    const kernel = `import { createStrictArkKernel } from 'arkgate/runtime';\nconst ark = createStrictArkKernel();\n${accept}ark.publisher('App.A');\n/** x */`;
    const plane = `import { createOrderPlane } from 'arkgate/order';\nconst plane = createOrderPlane({});\n${accept}plane.update({ plan: 'x' });\n/** x */`;
    const started = performance.now();
    for (const host of [ts, null] as never[]) {
      expect(extractArkRunKernelCallsFromSource('a.ts', kernel, { ts: host }).map((c) => c.kind)).toContain('publisher');
      expect(extractArkOrderGenericUpdatesFromSource('a.ts', plane, { ts: host })).toHaveLength(1);
    }
    expect(performance.now() - started).toBeLessThan(20_000);
  });

  it('the class scanner is linear in the member count', () => {
    const members = Array.from({ length: 5_000 }, (_, i) => `  #f${i} = 0; m${i}() { this.#f${i}++; }`);
    const content = `export class Big {\n${members.join('\n')}\n}\n`;
    const started = performance.now();
    for (const host of [ts, null] as never[]) {
      expect(extractClassShapesFromSource('a.ts', content, { ts: host })[0]!.mutatingMethods).toHaveLength(5_000);
    }
    expect(performance.now() - started).toBeLessThan(20_000);
  });
});
