/** The atomic preflight judges a patch as ark-check judges the tree after the patch, links included. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';

import { prepareChangeFromRoot } from '../../../bin/lib/prepare-change.mjs';
import { resolveCandidateFacts } from '../../../bin/lib/resolved-candidate-facts.mjs';

type Change = { path: string; content: string } | { path: string; delete: true };

const CONFIG = {
  include: ['packages'],
  layers: [
    { name: 'Domain', patterns: ['packages/domain/**'] },
    { name: 'Infra', patterns: ['packages/infra/**'] },
  ],
  rules: [{ from: 'Domain', to: 'Infra', allowed: false }],
};
const MAILER = 'export const mailer = 1;\n';
const uses = (specifier: string) => `import { mailer } from '${specifier}';\nexport const a = mailer;\n`;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

/** A workspace link and an in-tree directory link, both to `packages/infra`. */
function project(files: Record<string, string> = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-overlay-links-')));
  roots.push(root);
  const all = {
    'package.json': '{"name":"fixture"}',
    'tsconfig.json': '{"compilerOptions":{"module":"esnext","moduleResolution":"bundler"}}',
    'packages/infra/package.json': '{"name":"@x/infra","exports":{"./*":"./src/*.ts"}}',
    'packages/infra/src/db.ts': 'export const db = 1;\n',
    'packages/domain/src/a.ts': 'export const a = 1;\n',
    ...files,
  };
  for (const [file, text] of Object.entries(all)) write(root, file, text);
  fs.mkdirSync(path.join(root, 'node_modules/@x'), { recursive: true });
  fs.symlinkSync('../../packages/infra', path.join(root, 'node_modules/@x/infra'));
  fs.symlinkSync('../../infra', path.join(root, 'packages/domain/src/linked'));
  return root;
}

function write(root: string, file: string, text: string) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
}

function judge(root: string, changes: Change[]) {
  const before = prepareChangeFromRoot({ root, config: CONFIG, changes, ts } as never) as {
    valid: boolean;
    candidateFactsHash: string;
    violations: { ruleId: string; target?: string }[];
  };
  for (const change of changes) {
    if ('delete' in change) fs.rmSync(path.join(root, change.path));
    else write(root, change.path, change.content);
  }
  const after = resolveCandidateFacts({ root, config: CONFIG, ts, noCache: true } as never);
  // The strongest form of "same verdict": the same facts.
  expect(before.candidateFactsHash).toBe(after.factsHash);
  return before;
}

describe.skipIf(process.platform === 'win32').each([
  ['a workspace link', '@x/infra'],
  ['an in-tree directory link', './linked/src'],
])('a patch reaches its own files through %s', (_name, prefix) => {
  it.each([
    ['a new file', 'mailer'],
    ['a new file in a new directory', 'mail/smtp/mailer'],
  ])('denies the import of %s', (_case, module) => {
    const result = judge(project(), [
      { path: `packages/infra/src/${module}.ts`, content: MAILER },
      { path: 'packages/domain/src/a.ts', content: uses(`${prefix}/${module}`) },
    ]);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual([
      expect.objectContaining({
        ruleId: 'LAYER_IMPORT_VIOLATION',
        target: `packages/infra/src/${module}.ts`,
      }),
    ]);
  });

  it('sees that a deleted file is gone', () => {
    const root = project({
      'packages/infra/src/mailer.ts': MAILER,
      'packages/domain/src/a.ts': uses(`${prefix}/mailer`),
    });
    expect(judge(root, [{ path: 'packages/infra/src/mailer.ts', delete: true }]).violations).toEqual([]);
  });

  it('follows a file that moves', () => {
    const root = project({ 'packages/infra/src/mailer.ts': MAILER });
    const result = judge(root, [
      { path: 'packages/infra/src/mailer.ts', delete: true },
      { path: 'packages/infra/src/mail/mailer.ts', content: MAILER },
      { path: 'packages/domain/src/a.ts', content: uses(`${prefix}/mail/mailer`) },
    ]);
    expect(result.violations.map(({ target }) => target)).toEqual(['packages/infra/src/mail/mailer.ts']);
  });
});

describe.skipIf(process.platform === 'win32')('a patch that deletes a file link', () => {
  it('keeps the target of the link', () => {
    const root = project();
    fs.symlinkSync('../../infra/src/db.ts', path.join(root, 'packages/domain/src/db.ts'));
    const result = judge(root, [
      { path: 'packages/domain/src/db.ts', delete: true },
      {
        path: 'packages/domain/src/a.ts',
        content: "import { db } from '../../infra/src/db';\nexport const a = db;\n",
      },
    ]);
    expect(result.violations.map(({ target }) => target)).toEqual(['packages/infra/src/db.ts']);
  });
});
