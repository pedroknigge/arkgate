/** `leg.d.ts` describes `leg.js`. The import runs `leg.js`, so that file is the edge target. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';

import { prepareChangeFromRoot } from '../../../bin/lib/prepare-change.mjs';
import { resolveCandidateFacts } from '../../../bin/lib/resolved-candidate-facts.mjs';

const CONFIG = {
  include: ['src', 'packages'],
  layers: [
    { name: 'Domain', patterns: ['src/domain/**'] },
    { name: 'Infra', patterns: ['src/infra/**', 'packages/infra/**'] },
  ],
  rules: [{ from: 'Domain', to: 'Infra', allowed: false }],
};
const TSCONFIG = '{"compilerOptions":{"module":"esnext","moduleResolution":"bundler"}}';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function project(files: Record<string, string>) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-declared-js-')));
  roots.push(root);
  const all: Record<string, string> = {
    'package.json': '{"name":"fixture"}',
    'tsconfig.json': TSCONFIG,
    'src/infra/leg.js': 'export const y = 1;\n',
    'src/infra/leg.d.ts': 'export declare const y: number;\nexport interface Options { a: 1 }\n',
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return root;
}

const dependencies = (root: string) =>
  resolveCandidateFacts({ root, config: CONFIG, ts, noCache: true } as never).dependencies;

type Finding = { ruleId: string; file: string; target?: string; failsStrict?: boolean };
const violations = (root: string, content = 'export const probe = 1;\n') =>
  (
    prepareChangeFromRoot({
      root,
      config: CONFIG,
      ts,
      changes: [{ path: 'src/domain/probe.ts', content }],
    } as never) as unknown as { violations: Finding[] }
  ).violations;

describe('an import of JavaScript with a declaration file', () => {
  it.each([
    ['a value import', "import { y } from '../infra/leg';\nexport const z = y;\n"],
    ['a dynamic import', "export const z = () => import('../infra/leg');\n"],
    ['a require', "export const z = require('../infra/leg.js');\n"],
  ])('%s is a layer edge', (_name, source) => {
    expect(violations(project({}), source)).toEqual([
      expect.objectContaining({ ruleId: 'LAYER_IMPORT_VIOLATION', target: 'src/infra/leg.js' }),
    ]);
  });

  it.each([
    ["import type { y } from '../infra/leg';\nexport type Z = typeof y;\n"],
    // The program has no such import: only the declaration exports the name.
    ["import { Options } from '../infra/leg';\nexport type Z = Options;\n"],
  ])('a type import stays placement debt: %j', (source) => {
    expect(violations(project({}), source)).toEqual([
      expect.objectContaining({ target: 'src/infra/leg.js', failsStrict: false }),
    ]);
  });

  it.each([
    ['User', false],
    ['Row', false],
    ['Renamed', false],
    ['User, Client', undefined],
    ['Both', undefined],
  ])('a generated CommonJS client: `import { %s }` has failsStrict %s', (names, failsStrict) => {
    const root = project({
      'src/infra/client.js': '"use strict";\nconst { x } = require("./runtime");\nexports.Client = x;\n',
      'src/infra/client.d.ts':
        'export type User = { id: string };\nexport declare class Client {}\ninterface Row { a: 1 }\ntype Local = 1;\n' +
        'interface Both {}\ndeclare const Both: number;\nexport { Row, Local as Renamed, Both };\n',
    });
    const [finding, ...rest] = violations(root, `import { ${names} } from '../infra/client';\nexport type Z = 1;\n`);
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({ target: 'src/infra/client.js' });
    expect(finding?.failsStrict).toBe(failsStrict);
  });

  it('a JavaScript importer loads the module, whatever the declaration says', () => {
    const root = project({ 'src/domain/a.js': "import { Options } from '../infra/leg.js';\nexport const a = Options;\n" });
    expect(dependencies(root)).toEqual([expect.not.objectContaining({ namedBindingsTypeOnly: true })]);
  });

  it('does not hide a cycle', () => {
    const root = project({
      'src/infra/a.js': "import { b } from './b.js';\nexport const a = b;\n",
      'src/infra/b.js': "import { a } from './a.js';\nexport const b = a;\n",
      'src/infra/b.d.ts': 'export declare const b: number;\n',
    });
    expect(violations(root).map(({ ruleId }) => ruleId)).toEqual(['CIRCULAR_DEPENDENCY']);
  });

  it('follows the entry that runs when a workspace package keeps its types elsewhere', () => {
    const root = project({
      'packages/infra/package.json':
        '{"name":"@x/infra","main":"./src/index.js","types":"./types/index.d.ts"}',
      'packages/infra/src/index.js': 'export const db = 1;\n',
      'packages/infra/types/index.d.ts': 'export declare const db: number;\n',
      'src/domain/a.ts': "import { db } from '@x/infra';\nexport const a = db;\n",
    });
    fs.mkdirSync(path.join(root, 'node_modules/@x'), { recursive: true });
    fs.symlinkSync(path.join(root, 'packages/infra'), path.join(root, 'node_modules/@x/infra'));
    expect(dependencies(root).map(({ target }) => target)).toEqual(['packages/infra/src/index.js']);
  });

  it('leaves a declaration without a module, and an installed package, outside the graph', () => {
    const root = project({
      'src/infra/alone.d.ts': 'export type Alone = 1;\n',
      'node_modules/pkg/package.json': '{"name":"pkg","types":"index.d.ts","main":"index.js"}',
      'node_modules/pkg/index.js': 'export const p = 1;\n',
      'node_modules/pkg/index.d.ts': 'export declare const p: number;\n',
      'src/domain/a.ts': "import { Alone } from '../infra/alone';\nimport { p } from 'pkg';\nexport const a = p;\n",
    });
    expect(dependencies(root).map(({ resolution }) => resolution)).toEqual([
      'resolved-external',
      'resolved-external',
    ]);
  });

  it('sees the module that the same patch creates or deletes', () => {
    const root = project({ 'src/infra/late.d.ts': 'export declare const late: number;\n' });
    const judge = (changes: object[]) =>
      (
        prepareChangeFromRoot({ root, config: CONFIG, ts, changes } as never) as unknown as {
          violations: Finding[];
        }
      ).violations.map(({ target }) => target);
    const importer = (name: string) => ({
      path: 'src/domain/a.ts',
      content: `import * as all from '../infra/${name}';\nexport const a = all;\n`,
    });
    expect(judge([{ path: 'src/infra/late.js', content: 'export const late = 1;\n' }, importer('late')])).toEqual([
      'src/infra/late.js',
    ]);
    expect(judge([{ path: 'src/infra/leg.js', delete: true }, importer('leg')])).toEqual([]);
  });
});
