/** The resolver parses no JSDoc and sets `parent` during its own walk. No fact may depend on that. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';

import { resolveCandidateFacts } from '../../../bin/lib/resolved-candidate-facts.mjs';

const CONFIG = {
  include: ['src', 'bin'],
  layers: [
    { name: 'Domain', patterns: ['src/domain/**'], intentPrefixes: ['Domain'] },
    { name: 'Infra', patterns: ['src/infra/**', 'bin/**'] },
  ],
  rules: [{ from: 'Domain', to: 'Infra', allowed: false }],
  arkRules: { Domain: 'arkrules/Domain.json' },
};

const CORPUS: Record<string, string> = {
  'src/infra/db.ts': '/** Opens it. @returns {number} */\nexport function db() { return 1; }\n',
  'src/domain/suppressed.ts': [
    '/** A total. {@link db} */',
    '// @ts-ignore',
    'const a = missing as any;',
    '/** @deprecated use b */',
    '/* @ts-ignore */ export const b = a;',
    '/** The clock. */',
    'export const now = () => Date.now();',
  ].join('\n'),
  'src/domain/nocheck.ts': '// @ts-nocheck\n/** @internal */\nexport type T = { /** x */ x: number };\n',
  'src/domain/types.js': [
    '/** @typedef {import("../infra/db").db} Db */',
    '/** @import { db } from "../infra/db" */',
    '/** @enum {number} */',
    'export const Level = { low: 1 };',
    '/** @type {Db} */',
    'export const opened = /** @type {any} */ (require("../infra/db"));',
    '/** @param {typeof fetch} fetch */',
    'export function get(fetch) { return fetch("/"); }',
    'export const raw = () => fetch("/");',
  ].join('\n'),
  'src/domain/only-tags.js': '/** @typedef {{ a: number }} OnlyType */\n/** @callback Run @param {string} Date */\n',
  'src/domain/broken.ts': '/** @type {{ a: */\nexport const = 1;\n/** open',
  'src/domain/broken.js': '/** @param {{a: b */\nexport const x: number = 1;\n',
  'src/domain/order.ts': [
    'import { db } from "../infra/db";',
    '/** The order. */',
    'export class Order {',
    '  /** @private */ private total = 0;',
    '  /** Adds. @param n the amount */',
    '  add(n: number) { this.total += n; bus.publish("Domain.Order.Added", { n }, { source: "Domain.Order" }); }',
    '}',
    'export const open = db;',
  ].join('\n'),
};

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('source files are parsed without JSDoc and without a second walk', () => {
  it('gives the facts of a complete parse', () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-jsdoc-')));
    roots.push(root);
    for (const [file, text] of Object.entries(CORPUS)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    }
    // Shipped JavaScript of this repository: long files with a comment on most functions.
    for (const file of ['resolved-candidate-facts.mjs', 'scan-files.mjs', 'design-delta.source.mjs']) {
      fs.mkdirSync(path.join(root, 'bin'), { recursive: true });
      fs.copyFileSync(path.resolve('bin/lib', file), path.join(root, 'bin', file));
    }
    const parsed: unknown[] = [];
    const facts = (host: object, parents?: boolean) =>
      resolveCandidateFacts({
        root,
        config: CONFIG,
        noCache: true,
        ts: {
          ...ts,
          ...host,
          createSourceFile: (...args: Parameters<typeof ts.createSourceFile>) => {
            parsed.push(args[2]);
            const [name, text, options, setParents, kind] = args;
            return ts.createSourceFile(name, text, options, parents ?? setParents, kind);
          },
        },
      } as never);
    const without = facts({});
    expect(parsed).toContainEqual({
      languageVersion: ts.ScriptTarget.Latest,
      jsDocParsingMode: ts.JSDocParsingMode.ParseNone,
    });
    // A host older than TypeScript 5.3 has no such option.
    parsed.length = 0;
    const withJsDoc = facts({ JSDocParsingMode: undefined }, true);
    expect(new Set(parsed)).toEqual(new Set([ts.ScriptTarget.Latest]));
    expect(without).toEqual(withJsDoc);
    expect(without.files).toHaveLength(Object.keys(CORPUS).length + 3);
    for (const kind of ['safetyUses', 'ambientUses', 'publishCalls', 'classShapes', 'completenessReasons'] as const) {
      expect(without[kind], kind).not.toHaveLength(0);
    }
  });
});
