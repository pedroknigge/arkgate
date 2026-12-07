import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as runtime from '../../../src/index';
import * as gate from '../../../src/gate';

const root = process.cwd();

describe('RN09 ArkRun branding', () => {
  it('documents ArkRun as the in-package runtime and keeps the companion retired', () => {
    const doc = fs.readFileSync(path.join(root, 'docs/package-surface.md'), 'utf8');
    expect(doc).toMatch(/\*\*ArkRun\*\*/);
    expect(doc).toContain('`arkgate/runtime`');
    expect(doc).toMatch(/retired|deprecated/i);
    expect(doc).toContain('createStrictArkKernel');
    expect(doc).toContain('startInspector');
    expect(doc).toContain('requestGraph');
    expect(doc).toMatch(/127\.0\.0\.1/);
    expect(doc).toMatch(/NODE_ENV=production/);
    expect(doc).toMatch(/mermaid/i);
    expect(doc).toMatch(/production durability/i);
  });

  it('exports createStrictArkKernel from the kernel barrel and not from the gate root', () => {
    expect(typeof runtime.createStrictArkKernel).toBe('function');
    expect((runtime as { getKernel?: unknown }).getKernel).toBeUndefined();
    expect((gate as { createStrictArkKernel?: unknown }).createStrictArkKernel).toBeUndefined();
    expect((gate as { getKernel?: unknown }).getKernel).toBeUndefined();
  });
});
