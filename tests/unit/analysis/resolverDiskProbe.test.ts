import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDiskProbe } from '../../../bin/lib/resolver-disk-probe.mjs';

let root: string;

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-disk-probe-')));
  fs.mkdirSync(path.join(root, 'src/deep'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src/File.ts'), '');
  fs.writeFileSync(path.join(root, 'src/caf\u00e9.ts'), '');
  fs.symlinkSync('File.ts', path.join(root, 'src/link.ts'));
  fs.symlinkSync('nowhere.ts', path.join(root, 'src/broken.ts'));
  fs.symlinkSync('deep', path.join(root, 'src/linked-dir'));
  fs.writeFileSync(path.join(root, 'src/deep/inner.ts'), '');
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('createDiskProbe', () => {
  it('answers exactly what the TypeScript host answers', () => {
    const probe = createDiskProbe(root);
    const candidates = [
      '',
      'src',
      'src/File.ts',
      // Exists only where the filesystem folds case or Unicode form.
      'src/file.ts',
      'SRC/File.ts',
      'src/cafe\u0301.ts',
      'src/caf\u00e9.ts',
      'src/link.ts',
      'src/broken.ts',
      'src/linked-dir',
      'src/linked-dir/inner.ts',
      'src/deep/inner.ts',
      'src/missing.ts',
      'src/missing/index.ts',
      'src/File.ts/index.ts',
      'node_modules/pkg/package.json',
      '../node_modules',
      '..',
    ];
    for (const candidate of candidates) {
      const absolute = path.resolve(root, candidate);
      expect(probe.fileExists(absolute), `file ${candidate}`).toBe(ts.sys.fileExists(absolute));
      expect(probe.directoryExists(absolute), `directory ${candidate}`).toBe(
        ts.sys.directoryExists(absolute)
      );
    }
  });

  it('reads each directory once and never stats a listed name or a listed miss', () => {
    const probe = createDiskProbe(root);
    fs.rmSync(path.join(root, 'src/caf\u00e9.ts'));
    expect(probe.fileExists(path.join(root, 'src/File.ts'))).toBe(true);
    const stat = vi.spyOn(fs, 'statSync');
    const list = vi.spyOn(fs, 'readdirSync');
    for (const name of ['a.ts', 'a.tsx', 'a.d.ts', 'a/index.ts', 'File.ts']) {
      probe.fileExists(path.join(root, 'src', name));
    }
    expect(stat).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });
});
