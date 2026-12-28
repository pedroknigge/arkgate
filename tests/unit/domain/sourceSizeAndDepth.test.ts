/** Large and deep source files: each extractor stays linear, and a deep tree does not end it. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { expressionMayHaveSideEffects } from '../../../bin/lib/ast-scan.mjs';
import { createAICodeGate } from '../../../src/kernel/ai-gate/AICodeGate';
import {
  extractArkOrderBudgetLeaksFromSource,
  extractArkOrderGenericUpdatesFromSource,
  extractArkOrderModuleImportsFromSource,
  extractArkOrderPlaneCallsFromSource,
  extractArkOrderReleaseKeyCountsFromSource,
  extractArkOrderXiFieldWritesFromSource,
} from '../../../src/domain/arkOrderFacts';
import { extractClassShapesFromSource } from '../../../src/domain/arkRuleSensors';
import {
  extractArkRunDeclarationsFromSource,
  extractArkRunKernelCallsFromSource,
  extractArkRunManagedNewsFromSource,
  extractArkRunValueImportDependenciesFromSource,
  reexportsArkRunKernelRoot,
} from '../../../src/domain/arkRunFacts';
import { moduleFromClauses, type SourceAstOptions } from '../../../src/domain/sourceText';

const HEAD =
  "import { ark } from './main';\nimport { createOrderPlane } from 'arkgate/order';\n" +
  "import { db } from '../lib/db';\n";
/** One finding for each extractor, after the large part of the file. */
const TAIL = `
export const send = () => ark.publish('Domain.Mail.Sent', {}, { source: 'Domain.Mail' });
export const service = new Service();
export const reads = { uses: ['Domain.Mail.Port'] };
const plane = createOrderPlane({ informationBudget: { cannotObserve: ['email'] }, projector: { allowedKinds: ['email'] } });
plane.release({ price_plan: 1 });
plane.update(1);
db.update({ price_plan: 2 });
export class Mail { go() { this.sent = true; } }
export { x } from '../infrastructure/x';
`;

const isKernelRootSpecifier = (specifier: string) => specifier === './main';

/** How many facts each extractor gives. The file always holds the same ones. */
function factCounts(content: string, host: SourceAstOptions['ts']) {
  const options = { ts: host, isKernelRootSpecifier };
  const gate = createAICodeGate({ typescript: host, enforceIntentAllowlist: false } as never);
  return {
    kernelCalls: extractArkRunKernelCallsFromSource('a.ts', content, options).length,
    managedNews: extractArkRunManagedNewsFromSource('a.ts', content, new Set(['Service']), options).length,
    declarations: extractArkRunDeclarationsFromSource('a.ts', content, options).length,
    reexports: reexportsArkRunKernelRoot(content, isKernelRootSpecifier, options),
    orderImports: extractArkOrderModuleImportsFromSource('a.ts', content, options).length,
    planeCalls: extractArkOrderPlaneCallsFromSource('a.ts', content, options).length,
    planeUpdates: extractArkOrderGenericUpdatesFromSource('a.ts', content, options).length,
    releases: extractArkOrderReleaseKeyCountsFromSource('a.ts', content, options).length,
    fieldWrites: extractArkOrderXiFieldWritesFromSource('a.ts', content, ['price_plan'], options).length,
    budgetLeaks: extractArkOrderBudgetLeaksFromSource('a.ts', content, options).length,
    classShapes: extractClassShapesFromSource('a.ts', content, options).length,
    deniedImport: gate
      .validate(content, { filePath: 'src/domain/a.ts', layer: 'Domain' })
      .violations.filter(({ target }) => target === '../infrastructure/x').length,
    lastImport: extractArkRunValueImportDependenciesFromSource('a.ts', content, options).some(
      ({ specifier, kind }) => specifier === '../infrastructure/x' && kind === 'export'
    ),
  };
}

const SIZE = 150_000;
const fill = (piece: (index: number) => string) => {
  let text = '';
  for (let index = 0; text.length < SIZE; index += 1) text += piece(index);
  return text;
};

const LARGE: Record<string, string> = {
  'a template of many lines': `export const mail = \`${fill(() => '<tr><td>cell</td></tr>\n')}\`;`,
  'a template of one line': `export const mail = \`${'<td>cell</td>'.repeat(SIZE / 13)}\`;`,
  'a block comment': `export const a = 1;\n/* ${fill(() => 'some words from a comment\n')} */`,
  'a string of one line': `export const font = '${'QUJD'.repeat(SIZE / 4)}';`,
  'empty lines': `export const a = 1;${'\n'.repeat(SIZE)}`,
  'many quotes in one line': `export const o = {${fill((i) => `'k${i}':'v${i}',`)}};`,
  'many imports': fill((i) => `import { a${i} } from './m${i}';\n`),
  'many typed exports without a semicolon': fill((i) => `export let a${i}: number\n`),
  'a large object': `export const o = {\n${fill((i) => `  key${i}: { a: ${i}, b: [1, 2] },\n`)}};`,
  'a long name': `export const ${'a'.repeat(SIZE)} = 1;`,
};

const HOSTS = [
  ['syntax tree', ts],
  ['text only', null],
] as const;

describe.each(HOSTS)('a source file of 150 KB, %s', (_name, host) => {
  const expected = factCounts(HEAD + TAIL, host as never);

  it('gives one of each fact without the large part', () => {
    expect(Object.values(expected).every(Boolean) || expected.reexports === false).toBe(true);
    expect({ ...expected, reexports: true }).toMatchObject({ kernelCalls: 1, orderImports: 1, deniedImport: 1 });
  });

  it.each(Object.keys(LARGE))('%s', (form) => {
    const started = process.cpuUsage();
    expect(factCounts(HEAD + LARGE[form] + TAIL, host as never)).toEqual(expected);
    // The quadratic expressions needed 20 s to 90 s.
    expect(process.cpuUsage(started).user / 1e6).toBeLessThan(10);
  }, 120_000);
});

const DEPTH = 6_000;
const nested = (join: string, piece: (index: number) => string) =>
  Array.from({ length: DEPTH }, (_, index) => piece(index)).join(join);
const DEEP: Record<string, string> = {
  'a string in thousands of parts': `export const font =\n${nested(' +\n', (i) => `'QUJD${i}'`)};`,
  'a condition with thousands of terms': `export const is = (x: string) =>\n${nested(' ||\n', (i) => `x === 'k${i}'`)};`,
  'a chain of thousands of calls': `export const schema = z\n${nested('\n', (i) => `.field('k${i}')`)};`,
};

describe('a deep syntax tree', () => {
  it.each(Object.keys(DEEP))('%s keeps the facts of the file', (form) => {
    expect(factCounts(HEAD + DEEP[form] + TAIL, ts as never)).toEqual(factCounts(HEAD + TAIL, ts as never));
  });

  it('is read for side effects', () => {
    const initializer = (code: string) =>
      (ts.createSourceFile('a.ts', `const a = ${code};`, ts.ScriptTarget.Latest, true).statements[0] as ts.VariableStatement)
        .declarationList.declarations[0]!.initializer;
    const text = nested(' + ', (i) => `'${i}'`);
    expect(expressionMayHaveSideEffects(ts, initializer(text))).toBe(false);
    expect(expressionMayHaveSideEffects(ts, initializer(`load() + ${text}`))).toBe(true);
    expect(expressionMayHaveSideEffects(ts, undefined)).toBe(false);
  });

  it('passes ark-check, and a denied import after it is still a violation', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-deep-tree-'));
    const write = (file: string, content: string) => {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), content);
    };
    const check = () =>
      spawnSync(process.execPath, [path.resolve('bin/ark-check.mjs'), '--root', root, '--no-cache'], {
        encoding: 'utf8',
        env: { ...process.env, HOME: root },
      });
    try {
      write(
        'ark.config.json',
        JSON.stringify({
          schemaVersion: '1.0',
          include: ['src'],
          layers: [
            { name: 'Domain', patterns: ['src/domain/**'], forbiddenGlobals: ['process'] },
            { name: 'App', patterns: ['src/app/**'] },
          ],
          rules: [{ from: 'Domain', to: 'App', allowed: false }],
        })
      );
      write('src/app/x.ts', 'export const x = 1;\n');
      write('src/domain/deep.ts', `${Object.values(DEEP).join('\n')}\n`.replace('= z\n', '= (null as any)\n'));
      const clean = check();
      expect(clean.stderr + clean.stdout).not.toContain('call stack');
      expect(clean.status).toBe(0);
      fs.appendFileSync(path.join(root, 'src/domain/deep.ts'), "export { x } from '../app/x';\n");
      expect(check().status).toBe(1);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('module clauses', () => {
  it.each([
    ["import a from 'm'", 'import', false, 'a'],
    ["import type { A } from 'm'", 'import', true, '{ A }'],
    ["import type from 'm'", 'import', false, 'type'],
    ["import a, { b as c } from 'm'", 'import', false, 'a, { b as c }'],
    ["import a, * as b from 'm'", 'import', false, 'a, * as b'],
    ["import * as a from 'm'", 'import', false, '* as a'],
    ["import defer * as a from 'm'", 'import', false, 'defer * as a'],
    ["import source a from 'm'", 'import', false, 'source a'],
    ["import {\n  a,\n  type B,\n} from 'm'", 'import', false, '{\n  a,\n  type B,\n}'],
    ["export * from 'm'", 'export', false, '*'],
    ["export * as a from 'm'", 'export', false, '* as a'],
    ["export { a as default } from 'm'", 'export', false, '{ a as default }'],
    ["export type { A } from 'm'", 'export', true, '{ A }'],
    // The clause belongs to its own keyword, not to an earlier `export`.
    ["export const a = 1\nimport { b } from 'm'", 'import', false, '{ b }'],
  ])('%j', (text, keyword, typeOnly, clause) => {
    expect(moduleFromClauses(text)).toEqual([
      { keyword, typeOnly, clause, specifier: 'm', index: text.lastIndexOf(keyword) },
    ]);
  });

  it('text without a clause gives nothing', () => {
    expect(moduleFromClauses("export const from = 'm';\nimport './side-effect';\nexport { a };")).toEqual([]);
  });

  it('the text-only gate reads each import form', () => {
    const gate = createAICodeGate({});
    const targets = (source: string) => [
      ...new Set(
        gate
          .validate(source, { filePath: 'src/domain/a.ts', layer: 'Domain' })
          .violations.map(({ target }) => target)
      ),
    ];
    for (const statement of [
      "import '../infrastructure/x'",
      "import x from '../infrastructure/x'",
      "import {\n  a, // import this\n  b,\n} from '../infrastructure/x'",
      "import * as /* export */ x from '../infrastructure/x'",
      "export * from '../infrastructure/x'",
      "export const a = 1\nimport { x } from '../infrastructure/x'",
    ]) {
      expect(targets(statement), statement).toEqual(['../infrastructure/x']);
    }
    expect(targets("import type {\n  A, // import the type only\n} from '../infrastructure/x'")).toEqual([]);
  });
});
