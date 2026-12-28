/**
 * The source scanners answer cheap questions first (a literal, a tail of the pattern, the
 * last import clause). Each reference below is the plain pattern the scanner stands for:
 * the answers must be the same for any text.
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  extractArkOrderGenericUpdatesFromSource,
  extractArkOrderXiFieldWritesFromSource,
} from '../../src/domain/arkOrderFacts';
import {
  extractArkRunKernelCallsFromSource,
  extractArkRunValueImportDependenciesFromSource,
} from '../../src/domain/arkRunFacts';
import { ARK_RULE_SENSORS, emptyEffectiveArkRules } from '../../src/domain/arkRulesContract';
import {
  buildArkRuleFileHints,
  completeArkRuleFileHints,
  deriveArkRuleFileHints,
  evaluateArkRuleSensors,
} from '../../src/domain/arkRuleSensors';
import type { EffectiveArkRules } from '../../src/domain/arkRulesTypes';
import { maskStringsAndComments } from '../../src/domain/classSourceScan';
import { classifyCoverage } from '../../src/domain/invariantCoverage';
import {
  blankPersistenceComments,
  sourceHasPersistenceWrite,
  sourceHasTaggedSqlWrite,
} from '../../src/domain/persistenceWriteHint';
import { readSourceText } from '../../src/domain/sourceText';
import { runFuzz } from '../helpers/fuzz';

const FRAGMENTS = [
  '`', "'", '"', '\\', '/', '//', '/*', '*/', '\n', ' ', '--', '${x}', '(', ')', '{', '}', ';', '=',
  '=>', ':', '?', ',', '.', '<', '>', '$', '9', 'return ', 'await ', 'sql', 'db', 'orm', 'repo',
  'sql`INSERT INTO t VALUES (1)`', 'sql/*c*/`UPDATE t SET a=1`', 'x9 `DELETE FROM t`',
  'INSERT INTO t', 'ON CONFLICT', 'DO UPDATE SET a=1', 'FOR UPDATE', 'update users ',
  '.update(', '.insert(', '. create (', 'new PrismaClient()', 'orm: PrismaClient', 'orm = drizzle(p)',
  'const pool = new Pool()', 'tx: Prisma.TransactionClient', 'import { orm } from "../infra/orm";',
  'import type { A } from "./a"', 'import x from "pg"', 'export * from "./b"', 'export const y = 1',
  'export ', 'import ', ' from ', '"./c"', 'require("events")', 'import("./d")',
  'export type Foo = ', 'export function Foo(', 'declare enum Foo', 'const enum Foo ', 'class Foo ',
  'abstract class Foo{', 'export const Foo: X =', 'private static Foo(a) {', 'interface Foo', 'Foo',
  '// Foo', 'if (', 'switch (', 'case ', '=== ', 'throw new Error(', '@Controller', 'Router()',
  'from "next/server"', 'export async function POST(', 'export function isValid(',
];

const sourceText = fc
  .array(fc.oneof(fc.constantFrom(...FRAGMENTS), fc.string({ maxLength: 4 })), { maxLength: 24 })
  .map((parts) => parts.join(''));

/** Mostly the pieces of import and export statements. */
const clauseText = fc
  .array(
    fc.constantFrom(
      'import ', 'export ', 'type ', 'defer ', 'source ', 'a', 'a, ', '*', ' as ', '{ a }', '{ a as b,\n type C }',
      '{', '}', ' from ', "from './m'", " from './m'", '\n', ';', ' ', '/* from */', '`x`', 'const a = 1'
    ),
    { maxLength: 16 }
  )
  .map((parts) => parts.join(''));

const blank = (text: string) => text.replace(/[^\n]/g, ' ');

/** A regex literal: `/…/flags` on one line, where an expression can start. */
const REGEX_LITERAL =
  /(?<=(?:(?<![\s\S])|[(,=:[!&|?{};+\-*%>~^]|<\s+|(?<![\w$])(?:return|typeof|case|do|else|in|of|new|delete|void|throw|instanceof|yield|await))\s*)(?<!\}\s*(?=\/>))\/(?:\\[\s\S]|\[(?:\\[\s\S]|[^\]\\\n\r])*\]|[^/\\[\n\r])+\/[A-Za-z]*/;
const COMMENT_OR_LITERAL = new RegExp(
  `/\\*[\\s\\S]*?\\*/|//[^\\n]*|\`(?:[^\`\\\\]|\\\\[\\s\\S])*\`|'(?:[^'\\\\]|\\\\[\\s\\S])*'|"(?:[^"\\\\]|\\\\[\\s\\S])*"|${REGEX_LITERAL.source}`,
  'g'
);

function referenceBlankedComments(content: string): string {
  return content.replace(
    COMMENT_OR_LITERAL,
    (token) =>
      /^\/(?:\/|\*[\s\S]*\*\/$)/.test(token)
        ? blank(token)
        : token.startsWith('`')
          ? token.replace(/--[^\n`]*/g, blank)
          : token
  );
}

const SQL_WRITE =
  /\b(?:INSERT\s+INTO|(?<!\b(?:FOR(?:\s+NO\s+KEY)?|DO)\s)UPDATE(?:\s+ONLY)?(?!\s+(?:OF|SET)\b)|DELETE\s+FROM(?:\s+ONLY)?|MERGE\s+INTO|TRUNCATE(?:\s+TABLE)?(?:\s+ONLY)?)\s+(?:(?:(?:"[^"]*"|[A-Za-z_][\w$]*)\s*\.\s*)?(?:"[^"]*"|[A-Za-z_][\w$]*)|\$\{[^}]+\})/i;
const UPSERT =
  /\bINSERT\s+INTO\b[\s\S]*?\bON\s+CONFLICT\b[\s\S]*?\bDO\s+UPDATE\s+SET\b[^;`]*/gi;
const KEYWORD_TAG =
  /^(?:await|return|throw|yield|new|typeof|void|delete|if|else|case|of|in|instanceof|async|function|class|const|let|var|import|export|from|as|default|type)$/;

function referenceTaggedSqlWrite(content: string): boolean {
  const templates = /(^|[^\w$])([A-Za-z_$][\w$]*)\s*`((?:[^`\\]|\\[\s\S])*)`/g;
  return [...referenceBlankedComments(content).matchAll(templates)].some(
    ([, , tag, body]) => !KEYWORD_TAG.test(tag!) && SQL_WRITE.test(body!.replace(UPSERT, ' '))
  );
}

const VERBS =
  '(?:insert(?:One|Many)?|update(?:One|Many)?|upsert|delete(?:One|Many)?|createMany|create|replaceOne|findOneAnd(?:Update|Delete|Replace))';
const ARGS = '\\((?:[^()]|\\([^()]*\\))*\\)';

function referencePersistenceWrite(content: string): boolean {
  const text = referenceBlankedComments(content);
  const receivers = ['db', 'tx', 'client', 'prisma', 'prismaClient', 'drizzle'];
  const bindings = [
    /(?<![\w$])([A-Za-z_$][\w$]*)\s*[?!]?\s*(?::[^=;\n]+)?=(?![=>])\s*(?:await\s+)?(?:new\s+(?:PrismaClient|Pool|Client|MongoClient|Sequelize|Kysely|Knex)\b|(?:drizzle|knex|Knex|postgres)\s*\()/g,
    /(?<![\w$])([A-Za-z_$][\w$]*)\s*[?!]?\s*:\s*(?:Readonly\s*<\s*)?(?:Prisma\s*\.\s*TransactionClient|PrismaClient|Pool|PoolClient|MongoClient|Sequelize|Kysely|Knex|DataSource|EntityManager|NodePgDatabase|PostgresJsDatabase|BetterSQLite3Database|MySql2Database|LibSQLDatabase)\b/g,
  ];
  for (const binding of bindings) {
    for (const match of text.matchAll(binding)) receivers.push(match[1]!);
  }
  const imports =
    /\bimport\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"](?:@\/|~\/)?(?:[\w.-]+\/)*(?:db|database|prisma|drizzle|orm)(?:\.[cm]?[jt]sx?)?['"]/g;
  for (const match of text.matchAll(imports)) {
    for (const element of match[1]!.split(',')) {
      const parts = element.trim().replace(/^type\s+/, '').split(/\s+as\s+/);
      const local = (parts[1] ?? parts[0] ?? '').trim();
      if (/^[A-Za-z_$][\w$]*$/.test(local)) receivers.push(local);
    }
  }
  const names = receivers.map((name) => name.replace(/[$\\]/g, '\\$&')).join('|');
  const write = new RegExp(
    `(?:\\b(?:${names})(?![\\w$])|\\bnew\\s+PrismaClient\\s*${ARGS}|\\bdrizzle\\s*${ARGS})(?:\\s*\\.\\s*[A-Za-z_]\\w*)*\\s*\\.\\s*${VERBS}\\s*\\(`,
    'i'
  );
  return write.test(text) || SQL_WRITE.test(text);
}

const isName = (text: string) => text !== '' && !/[\s{}*,;:()=<>'"`]/.test(text);

function isImportList(text: string): boolean {
  if (text.startsWith('{')) return /^[^{}]*\}$/.test(text.slice(1));
  if (!text.startsWith('*')) return false;
  const [as, name, ...rest] = text.slice(1).trim().split(/\s+/);
  if (as === '') return true;
  const literal = text.slice(1).trim().replace(/^as\s+/, '');
  return as === 'as' && ((rest.length === 0 && isName(name ?? '')) || /^(["'])[^\n]*\1$/.test(literal));
}

/** `a`, `{ a }`, `* as a`, `a, { b }`, `defer * as a` — not any text before a `from`. */
function isImportClause(text: string): boolean {
  const comma = text.indexOf(',');
  return (
    isName(text) ||
    isImportList(text) ||
    (comma > 0 && isName(text.slice(0, comma).trim()) && isImportList(text.slice(comma + 1).trim())) ||
    (/^(?:defer|source)\s/.test(text) && isImportClause(text.replace(/^\w+\s+/, '')))
  );
}

/** For each `from '…'`: the first keyword after the last statement with a clause up to that `from`. */
function referenceStatements(source: string): string[] {
  const out: string[] = [];
  let end = 0;
  for (const from of source.matchAll(/(?<=\s)from(?=(\s*['"]([^'"]+)['"]))/g)) {
    if (from.index < end) continue;
    for (const keyword of source.slice(end, from.index).matchAll(/\b(?:import|export)(?=\s)/g)) {
      const head = source.slice(end + keyword.index + keyword[0].length, from.index).trim();
      const typed = /^type\s+([\s\S]+)$/.exec(head)?.[1];
      const typeOnly = typed !== undefined && isImportClause(typed);
      if (!typeOnly && !isImportClause(head)) continue;
      out.push(`${from[2]}:${typeOnly}`);
      end = from.index + from[0].length + from[1]!.length;
      break;
    }
  }
  return out;
}

function referenceImports(content: string): string[] {
  const source = readSourceText('src/a.ts', content).bare;
  const calls = /\b(?:require|import)\s*\(\s*['"`]([^'"`]+)['"`]\s*[,)]/g;
  return [
    ...referenceStatements(source),
    ...[...source.matchAll(calls)].map((match) => `${match[1]}:false`),
  ];
}

const SHAPES: ReadonlyArray<[string, RegExp]> = [
  ['function', /(?:^|[\s;{}])(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:async\s+)?function\s*\*?\s*Foo\s*[(<]/],
  ['class', /(?:^|[\s;{}])(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+Foo\b/],
  ['const', /(?:^|[\s;{}])export\s+(?:const|let|var)\s+Foo(?:\s*:(?:[^=]|=>)+?)?\s*=(?!>)/],
  ['type', /(?:^|[\s;{}])(?:export\s+)?(?:declare\s+)?type\s+Foo\b/],
  ['interface', /(?:^|[\s;{}])(?:export\s+)?(?:declare\s+)?interface\s+Foo\b/],
  ['enum', /(?:^|[\s;{}])(?:export\s+)?(?:declare\s+)?(?:const\s+)?enum\s+Foo\b/],
  ['method', /(?:^|[\n;{}])\s*(?:(?:public|private|protected|static|async|readonly|override|abstract|get|set|declare)\s+)*Foo\s*(?:<[^>\n]*>)?\s*\([^;{}]*\)\s*(?::\s*[^;{]+)?\s*\{/],
];

/** Comments and strings blanked; an unclosed one runs to the end of the text. */
function referenceCode(content: string): string {
  return content.replace(
    /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$(?![\s\S]))|(["'`])(?:\\[\s\S]|(?!\1)[^\\])*(?:\1|\\?$(?![\s\S]))/g,
    (token) => (token.startsWith('/') ? blank(token) : blank(token.replace(/\\[\s\S]/g, '  ')))
  );
}

describe('source scan parity', () => {
  it('blanks comments like the token pattern', async () => {
    await runFuzz(
      'scan-blank-comments',
      fc.property(sourceText, (text) => {
        expect(blankPersistenceComments(text)).toBe(referenceBlankedComments(text));
      }),
      { numRuns: 1000 }
    );
  });

  it('finds tagged SQL writes like the tagged-template pattern', async () => {
    await runFuzz(
      'scan-tagged-sql',
      fc.property(sourceText, (text) => {
        expect(sourceHasTaggedSqlWrite(text)).toBe(referenceTaggedSqlWrite(text));
      }),
      { numRuns: 1000 }
    );
  });

  it('finds persistence writes like the one receiver pattern', async () => {
    await runFuzz(
      'scan-persistence-write',
      fc.property(sourceText, (text) => {
        expect(sourceHasPersistenceWrite(text)).toBe(referencePersistenceWrite(text));
      }),
      { numRuns: 1000 }
    );
  });

  it('masks each character of a string or a comment, and no other', async () => {
    await runFuzz(
      'scan-mask',
      fc.property(
        fc.array(fc.constantFrom('a', ' ', '\n', '"x"', "'\\''", '`y\n`', '// z\n', '/* w */', ';')),
        (parts) => {
          const expected = parts.map((part) => (/^["'`/]/.test(part) ? blank(part) : part)).join('');
          expect(maskStringsAndComments(parts.join(''))).toBe(expected);
        }
      )
    );
  });

  it('reads import clauses like a reader of each `from` and its keyword', async () => {
    await runFuzz(
      'scan-import-clauses',
      fc.property(fc.oneof(sourceText, clauseText), (text) => {
        const facts = extractArkRunValueImportDependenciesFromSource('src/a.ts', text);
        expect(facts.map((fact) => `${fact.specifier}:${fact.typeOnly}`)).toEqual(
          referenceImports(text)
        );
      }),
      { numRuns: 2000 }
    );
  });

  it('finds the declaration shape of a symbol like the keyword-first patterns', async () => {
    await runFuzz(
      'scan-declaration-shape',
      fc.property(sourceText, (text) => {
        const code = referenceCode(text);
        const expected = SHAPES.find(([, pattern]) => pattern.test(code))?.[0];
        const evidence = classifyCoverage(
          { id: 'INV-NEVER-NAMED', coverage: { symbol: 'Foo' } },
          { fileContents: { 'src/a.ts': text } }
        );
        expect(evidence.kind === 'declaration' ? evidence.shape : undefined).toBe(expected);
      }),
      { numRuns: 1000 }
    );
  });

  it('never skips a file that imports a plane from a declared root', async () => {
    const importer = fc.constantFrom('src/order/use.ts', 'src/order/deep/use.ts', 'src/app/use.ts');
    const specifier = fc.constantFrom(
      './plane', './plane.js', '../order/plane', './order/plane', './', '../', './index', './other'
    );
    const roots = fc.uniqueArray(
      fc.constantFrom(
        'src/**/plane.ts', 'src/order/*.ts', 'src/order/index.ts', 'src/*/index.ts', 'src/order/**',
        'src/{order,app}/plane.ts', 'src/order/plan?.ts'
      )
    );
    await runFuzz(
      'scan-plane-roots',
      fc.property(importer, specifier, roots, (file, from, planeRoots) => {
        const text = `import { plane } from '${from}';\nplane.update({ xi: 1 });\n`;
        const facts = extractArkOrderGenericUpdatesFromSource(file, text, { planeRoots });
        // A root whose last segment is a wildcard names no literal, so nothing is skipped.
        const unskipped = extractArkOrderGenericUpdatesFromSource(file, text, {
          planeRoots: [...planeRoots, 'no-such-folder/**'],
        });
        expect(facts).toEqual(unskipped);
      }),
      { numRuns: 500 }
    );
  });

  it('reads a declared key literally when it holds pattern characters', () => {
    const write = (column: string) =>
      `import { db } from '@/lib/db';\ndb.insert(t).values({ ${column}: 'a' });\n`;
    const keys = (source: string) =>
      extractArkOrderXiFieldWritesFromSource('src/a.ts', source, ['', 'plan$x', 'billing_mode']).map(
        (fact) => fact.key
      );
    expect(keys(write('plan$x'))).toEqual(['plan$x']);
    expect(keys(write('billingMode'))).toEqual(['billing_mode']);
    expect(keys(write('plan'))).toEqual([]);
    expect(extractArkOrderXiFieldWritesFromSource('src/a.ts', write('mode'), [''])).toEqual([]);
  });
});

describe('file hints for the rules in force', () => {
  const contents = {
    'src/app/route.ts': [
      "import { db } from '@/lib/db';",
      'function canBuy() {}',
      'function isValid() {}',
      'export async function POST() { db.insert(t); }',
    ].join('\n'),
    'src/app/quiet.ts': 'const a = 1;\n',
    'src/lib/route.ts': 'db.insert(t);\n',
  };
  const inputFor = (sensor: (typeof ARK_RULE_SENSORS)[number]) => ({
    arkRules: {
      ...emptyEffectiveArkRules(),
      structure: [
        { id: 'r', sensor, mode: 'enforced', provenance: { layer: 'App', path: 'arkrules.json' }, appliesTo: ['src/app/**'] },
      ] as unknown as EffectiveArkRules['structure'],
    },
    classShapes: [],
    files: Object.keys(contents),
    layerForFile: (file: string) => (file.startsWith('src/app/') ? 'App' : 'Other'),
  });

  it.each(ARK_RULE_SENSORS)('gives %s the same findings as hints for every file', (sensor) => {
    const input = inputFor(sensor);
    expect(
      evaluateArkRuleSensors({ ...input, fileHints: completeArkRuleFileHints(input, contents) })
    ).toEqual(evaluateArkRuleSensors({ ...input, fileHints: buildArkRuleFileHints(contents) }));
  });

  it('has evidence for each sensor that reads a hint', () => {
    const fileHints = buildArkRuleFileHints(contents);
    const firing = ARK_RULE_SENSORS.filter(
      (sensor) => evaluateArkRuleSensors({ ...inputFor(sensor), fileHints }).length > 0
    );
    expect(firing).toEqual(['orchestration-only', 'thin-adapter', 'writes-via-aggregate']);
  });

  it('derives a hint for a file in the scope of a hint rule and for no other file', () => {
    const input = inputFor('writes-via-aggregate');
    expect(completeArkRuleFileHints(input, contents)).toEqual({
      'src/app/route.ts': deriveArkRuleFileHints('src/app/route.ts', contents['src/app/route.ts']),
    });
    expect(completeArkRuleFileHints(inputFor('always-valid-factory'), contents)).toEqual({});
  });

  it('keeps the hint a supplier gave and fills only the files it did not examine', () => {
    const input = inputFor('writes-via-aggregate');
    const supplied = { 'src/app/route.ts': { persistenceWrite: false } };
    expect(completeArkRuleFileHints({ ...input, fileHints: supplied }, contents)).toEqual(supplied);

    const examined = buildArkRuleFileHints({ 'src/app/route.ts': 'const a = 1;\n' });
    expect(completeArkRuleFileHints({ ...input, fileHints: examined }, contents)).toEqual({});
    expect(Object.keys(completeArkRuleFileHints({ ...input, fileHints: {} }, contents))).toEqual([
      'src/app/route.ts',
    ]);
  });
});

describe('scan cost', () => {
  it('reads a file of many exports without a scan to its end from each one', () => {
    const source = Array.from({ length: 40_000 }, (_, i) => `export const v${i} = ark.send(${i});`);
    const text = `import { ark } from './main';\n${source.join('\n')}`;
    expect(
      extractArkRunValueImportDependenciesFromSource('src/a.ts', text).map((fact) => fact.specifier)
    ).toEqual(['./main']);
    expect(extractArkRunKernelCallsFromSource('src/a.ts', text)).toEqual([]);
  });
});
