import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  addPackageJsonPropertyPreservingFormat,
  pinArkgateDevDependency,
} from '../../../bin/lib/field-install.mjs';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const lines = (...rows: string[]) => `${rows.join('\n')}\n`;

/** Each shape has a `scripts` section, or none, that the old writer could break. */
const SHAPES: Record<string, string> = {
  'inline object in a multi-line file': lines(
    '{',
    '  "name": "x",',
    '  "scripts": { "test": "vitest" }',
    '}'
  ),
  'inline object, new key sorts last': lines('{', '  "name": "x",', '  "scripts": { "a": "1" }', '}'),
  'inline empty object': lines('{', '  "scripts": {}', '}'),
  'first key on the brace line': lines(
    '{',
    '  "scripts": { "test": "vitest",',
    '    "watch": "vitest -w" }',
    '}'
  ),
  'last key on the brace line': lines('{', '  "scripts": {', '    "a": "1" }', '}'),
  'one line with a trailing newline': '{ "name": "x", "scripts": { "test": "vitest" } }\n',
  'one line without the section': '{ "name": "x" }\n',
  'compact one line': '{"scripts":{"test":"vitest"}}',
  'multi-line, no section': lines('{', '  "name": "x"', '}'),
  'brace on the last property line': lines('{', '  "name": "x" }'),
  'empty object': '{}\n',
  'nested section before the root one': lines(
    '{',
    '  "tool": { "scripts": { "test": "nested" } },',
    '  "scripts": {',
    '    "test": "vitest"',
    '  }',
    '}'
  ),
  'nested section only': lines('{', '  "tool": { "scripts": { "test": "nested" } }', '}'),
  'braces and quotes in strings': lines(
    '{',
    '  "description": "a \\"scripts\\": { trap }",',
    '  "scripts": { "test": "echo \\"}\\"" }',
    '}'
  ),
};

describe('adding a key to package.json', () => {
  for (const [name, text] of Object.entries(SHAPES)) {
    for (const eol of ['\n', '\r\n']) {
      it(`keeps the file valid and changes one root key: ${name} (${JSON.stringify(eol)})`, () => {
        const source = text.replaceAll('\n', eol);
        const next = addPackageJsonPropertyPreservingFormat(source, 'scripts', 'check:architecture', 'ark-check "x"');
        const before = JSON.parse(source);
        expect(JSON.parse(next)).toEqual({
          ...before,
          scripts: { ...before.scripts, 'check:architecture': 'ark-check "x"' },
        });
        if (eol === '\r\n') expect(next).not.toMatch(/[^\r]\n/);
        // Text that was there stays there: the edit only inserts.
        let at = 0;
        const kept = [...source.replace(/\s/g, '')].every((char) => (at = next.indexOf(char, at) + 1) > 0);
        expect(kept).toBe(true);
      });
    }
  }

  it('writes a readable expansion of an inline empty object', () => {
    expect(
      addPackageJsonPropertyPreservingFormat(lines('{', '  "scripts": {}', '}'), 'scripts', 'a', '1')
    ).toBe(lines('{', '  "scripts": {', '    "a": "1"', '  }', '}'));
  });

  it('stops without a result when the section is not an object', () => {
    expect(() => addPackageJsonPropertyPreservingFormat('{ "scripts": [] }', 'scripts', 'a', '1')).toThrow(
      /not an object/
    );
  });

  it('bumps the declared pin and not a script that has the same name', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-pin-'));
    roots.push(root);
    const file = path.join(root, 'package.json');
    fs.writeFileSync(
      file,
      lines(
        '{',
        '  "scripts": { "arkgate": "arkgate-check" },',
        '  "devDependencies": { "arkgate": "^1.0.0", "typescript": "5.9.3" }',
        '}'
      )
    );
    expect(pinArkgateDevDependency(root, { version: '^9.0.0' }).reason).toBe('bumped');
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({
      scripts: { arkgate: 'arkgate-check' },
      devDependencies: { arkgate: '^9.0.0', typescript: '5.9.3' },
    });
  });
});
