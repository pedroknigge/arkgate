/** C06: the gate and the optional runtime subpaths ship in one package (ADR 0031). */
import { beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ensureBuiltDist } from '../../helpers/ensureDist';

const root = process.cwd();

describe('isolated runtime distribution', () => {
  beforeAll(() => ensureBuiltDist(), 120_000);

  it('keeps extra factories off the gate root and ships them as real subpaths', async () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    expect(pkg.exports['./runtime']).toEqual({
      import: { types: './dist/runtime/index.d.ts', default: './dist/runtime/index.js' },
      require: { types: './dist/runtime/index.d.cts', default: './dist/runtime/index.cjs' },
    });
    expect(pkg.exports['./nestjs']).toEqual({
      import: { types: './dist/nestjs/index.d.ts', default: './dist/nestjs/index.js' },
      require: { types: './dist/nestjs/index.d.cts', default: './dist/nestjs/index.cjs' },
    });
    expect(fs.existsSync(path.join(root, 'compat'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'dist/runtime/index.js'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'dist/nestjs/index.js'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'dist/runtime/index.d.cts'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'dist/nestjs/index.d.cts'))).toBe(true);
    const gate = await import(pathToFileURL(path.join(root, 'dist/index.js')).href);
    expect(typeof gate.createAICodeGate).toBe('function');
    expect(gate.createStrictArkKernel).toBeUndefined();
    expect(gate.createOrderPlane).toBeUndefined();
    expect(gate.getKernel).toBeUndefined();
    expect(gate.InMemoryEventBuffer).toBeUndefined();
    const runtime = await import(pathToFileURL(path.join(root, 'dist/runtime/index.js')).href);
    expect(typeof runtime.createStrictArkKernel).toBe('function');
  });
});
