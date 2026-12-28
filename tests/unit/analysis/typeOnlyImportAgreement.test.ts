/**
 * Every surface that decides "this edge is erased at runtime" gives the same answer.
 * A type-only edge does not block, so one surface that is too generous lets a real
 * layer violation pass.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as ts from 'typescript';
import { extractSemanticDependencies } from '../../../src/index';
import { createAICodeGate } from '../../../src/kernel/ai-gate/AICodeGate';
import { extractArkRunValueImportDependenciesFromSource } from '../../../src/domain/arkRunFacts';
import { moduleFactsFor } from '../../../src/kernel/moduleGraph';
import { declarationIsTypeOnly, moduleSourceListeners } from '../../../src/eslint/astHelpers';

const FORMS: Array<{ clause: string; typeOnly: boolean }> = [
  { clause: 'Db, { type Row }', typeOnly: false },
  { clause: 'Db, { type Row, type Col }', typeOnly: false },
  { clause: 'Db, { type Row, Pg }', typeOnly: false },
  { clause: 'Db, * as ns', typeOnly: false },
  { clause: 'Db', typeOnly: false },
  { clause: '* as ns', typeOnly: false },
  { clause: '{ Pg, type Row }', typeOnly: false },
  { clause: '{ type Row }', typeOnly: true },
  { clause: 'type Db', typeOnly: true },
  { clause: 'type * as ns', typeOnly: true },
  { clause: 'type { Row }', typeOnly: true },
];

const temps: string[] = [];
afterAll(() => temps.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

/** The ESTree node typescript-eslint builds for one import declaration. */
function estree(text: string) {
  const declaration = ts.createSourceFile('a.ts', text, ts.ScriptTarget.Latest, true)
    .statements[0] as ts.ImportDeclaration;
  const clause = declaration.importClause!;
  const named = clause.namedBindings;
  return {
    type: 'ImportDeclaration',
    importKind: clause.isTypeOnly ? 'type' : 'value',
    source: { type: 'Literal', value: './db' },
    specifiers: [
      ...(clause.name ? [{ type: 'ImportDefaultSpecifier' }] : []),
      ...(named && ts.isNamespaceImport(named) ? [{ type: 'ImportNamespaceSpecifier' }] : []),
      ...(named && ts.isNamedImports(named)
        ? named.elements.map((element) => ({
            type: 'ImportSpecifier',
            importKind: element.isTypeOnly ? 'type' : 'value',
          }))
        : []),
    ],
  };
}

describe('type-only import agreement', () => {
  for (const { clause, typeOnly } of FORMS) {
    it(`import ${clause}: ${typeOnly ? 'erased' : 'runtime'} on every surface`, () => {
      const text = `import ${clause} from './db';`;
      const file = ts.createSourceFile('a.ts', text, ts.ScriptTarget.Latest, true);
      expect(extractSemanticDependencies(ts, file)[0]!.typeOnly, 'kernel').toBe(typeOnly);

      // The pure IR keeps the answer as capability evidence: an erased driver import has none.
      const { capabilityUses } = moduleFactsFor(
        { path: 'src/a.ts', content: `import ${clause} from 'pg';` } as never,
        new Map()
      );
      expect(capabilityUses.length === 0, 'pure IR').toBe(typeOnly);

      const node = estree(text) as never;
      expect(declarationIsTypeOnly(node), 'ESLint layer rule').toBe(typeOnly);
      const seen: boolean[] = [];
      moduleSourceListeners({ report() {} }, (_node, _specifier, erased) => seen.push(erased))
        .ImportDeclaration(node);
      expect(seen, 'ESLint module listeners').toEqual([typeOnly]);

      if (!typeOnly) {
        const [fact] = extractArkRunValueImportDependenciesFromSource('src/a.ts', text);
        expect(fact!.typeOnly, 'ArkRun source facts').toBe(false);
      }
    });
  }

  it('blocks a default import next to an inline type binding in ark-check and in the write gate', () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-type-only-')));
    temps.push(root);
    const config = {
      include: ['src'],
      layers: [
        { name: 'DomainModel', patterns: ['src/domain/**'] },
        { name: 'PersistenceAdapters', patterns: ['src/infra/**'] },
      ],
      rules: [{ from: 'DomainModel', to: 'PersistenceAdapters', allowed: false }],
    };
    const source =
      "import Db, { type Row } from '../infra/db';\nexport const run = (r: Row) => new Db().q(r);\n";
    const files: Record<string, string> = {
      'ark.config.json': JSON.stringify(config),
      'src/domain/a.ts': source,
      'src/infra/db.ts':
        'export type Row = { id: string };\nexport default class Db { q(r: Row) { return r; } }\n',
    };
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), text);
    }
    const check = spawnSync(
      process.execPath,
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--strict-config', '--no-cache'],
      { encoding: 'utf8' }
    );
    expect(check.stdout + check.stderr).toContain('LAYER_IMPORT_VIOLATION');
    expect(check.status).toBe(1);

    const verdict = createAICodeGate({
      typescript: ts,
      architectureProfile: { name: 'fixture', layers: [], rules: config.rules } as never,
      resolveImportLayer: () => 'PersistenceAdapters',
    }).validate(source, { filePath: 'src/domain/a.ts', layer: 'DomainModel' });
    expect(verdict.violations.map((violation) => violation.ruleId)).toContain(
      'LAYER_IMPORT_VIOLATION'
    );
  });
});
