import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { collectGovernedFiles, walk } from '../../../bin/lib/scan-files.mjs';

describe('governed source scan symlink policy', () => {
  it('follows internal directory symlinks so coverage matches TypeScript', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-scan-symlink-internal-'));
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.mkdirSync(path.join(root, 'shared'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/entry.ts'), 'export const entry = 1;\n');
    fs.writeFileSync(path.join(root, 'shared/linked.ts'), 'export const linked = 1;\n');
    fs.symlinkSync(path.join(root, 'shared'), path.join(root, 'src/shared'));

    const files = collectGovernedFiles(root, { include: ['src'] });
    expect(files.map((file) => path.relative(root, file).split(path.sep).join('/')).sort()).toEqual([
      'src/entry.ts',
      'src/shared/linked.ts',
    ]);
  });

  it('fails closed when an included symlink escapes the project root', () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-scan-symlink-external-'));
    const root = path.join(parent, 'project');
    const outside = path.join(parent, 'outside');
    fs.mkdirSync(root);
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'external.ts'), 'export const external = 1;\n');
    fs.symlinkSync(outside, path.join(root, 'src'));

    expect(() => collectGovernedFiles(root, { include: ['src'] })).toThrow(
      'Refusing to scan symlink outside project root'
    );
  });

  it('skips a link to nothing and keeps the refusal of every other bad link', () => {
    const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-scan-symlink-dangling-')));
    const root = path.join(parent, 'project');
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/a.ts'), 'export const a = 1;\n');
    const link = (target: string, name: string) => fs.symlinkSync(target, path.join(root, 'src', name));
    link('user@host.123:456', '.#a.ts');
    link('nowhere', 'gen');
    link('nowhere.txt', 'notes.txt');
    link('../../outside.ts', 'later.ts');
    const observed = new Set<string>();
    const collect = () =>
      collectGovernedFiles(
        root,
        { include: ['src'] },
        { observeInput: (file: string, kind: string) => observed.add(`${kind} ${path.basename(file)}`) }
      ).map((file) => path.relative(root, file));
    expect(collect()).toEqual(['src/a.ts']);
    expect(observed).toContain('realpath .#a.ts');

    fs.writeFileSync(path.join(parent, 'outside.ts'), 'export {};\n');
    expect(collect).toThrow('Refusing to scan symlink outside project root');
    fs.rmSync(path.join(parent, 'outside.ts'));
    link('loop.ts', 'loop.ts');
    expect(collect).toThrow(/ELOOP/);
  });

  it('deduplicates cycles created by internal symlink directories', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-scan-symlink-cycle-'));
    fs.mkdirSync(path.join(root, 'src/a'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/a/value.ts'), 'export const value = 1;\n');
    fs.symlinkSync(path.join(root, 'src'), path.join(root, 'src/a/back'));

    const files = collectGovernedFiles(root, { include: ['src'] });
    expect(files).toHaveLength(1);
  });
});

describe.skipIf(process.platform === 'win32')('a file that two paths reach', () => {
  function project() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-scan-two-paths-'));
    fs.mkdirSync(path.join(root, 'src/app'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src/domain/pricing'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/app/u.ts'), 'export const u = 1;\n');
    fs.writeFileSync(path.join(root, 'src/domain/d.ts'), 'export const d = 1;\n');
    fs.writeFileSync(path.join(root, 'src/domain/pricing/x.ts'), 'export const x = 1;\n');
    return root;
  }
  const collect = (root: string, config: { include: string[]; exclude?: string[] }) =>
    collectGovernedFiles(root, config).map((file) => path.relative(root, file)).sort();
  const real = ['src/app/u.ts', 'src/domain/d.ts', 'src/domain/pricing/x.ts'];

  it.each([
    ['a directory link', '../domain/pricing', 'src/app/pricing'],
    ['a file link', '../domain/pricing/x.ts', 'src/app/y.ts'],
    ['a link to an ancestor', '..', 'src/app/back'],
  ])('keeps its real path next to %s', (_name, target, link) => {
    const root = project();
    fs.symlinkSync(target, path.join(root, link));
    for (const include of [['src'], ['src/app', 'src/domain'], ['src/domain', 'src/app']]) {
      expect(collect(root, { include })).toEqual(real);
    }
    expect(walk(root, [], { root }).map((file) => path.relative(root, file)).sort()).toEqual(real);
  });

  it('keeps its real path when the include entry itself is a link or below one', () => {
    const root = project();
    fs.symlinkSync('src/domain', path.join(root, 'core'));
    expect(collect(root, { include: ['core', 'src'] })).toEqual(real);
    expect(collect(root, { include: ['core/pricing', 'src'] })).toEqual(real);
    expect(collect(root, { include: ['core/pricing'] })).toEqual(['core/pricing/x.ts']);
  });

  it('is still governed by the path that is not excluded', () => {
    const root = project();
    fs.symlinkSync('../domain', path.join(root, 'src/app/one'));
    fs.symlinkSync('../domain', path.join(root, 'src/app/two'));
    expect(collect(root, { include: ['src'], exclude: ['src/domain/pricing/**'] })).toEqual([
      'src/app/one/pricing/x.ts',
      'src/app/u.ts',
      'src/domain/d.ts',
    ]);
    expect(
      collect(root, {
        include: ['src'],
        exclude: ['src/domain/pricing/**', 'src/app/one/**'],
      })
    ).toEqual(['src/app/two/pricing/x.ts', 'src/app/u.ts', 'src/domain/d.ts']);
  });

  it('reads each real directory once and reports every path it depends on', () => {
    const root = project();
    fs.symlinkSync('../domain', path.join(root, 'src/app/linked'));
    const observed = new Set<string>();
    const readdir = vi.spyOn(fs, 'readdirSync');
    collectGovernedFiles(
      root,
      { include: ['src'] },
      { observeInput: (file: string, kind: string) => observed.add(`${kind} ${path.relative(root, file)}`) }
    );
    expect(readdir).toHaveBeenCalledTimes(4);
    readdir.mockRestore();
    for (const kind of ['lstat', 'realpath', 'stat']) {
      expect(observed).toContain(`${kind} src/app/linked`);
    }
    for (const directory of ['src', 'src/app', 'src/domain', 'src/domain/pricing']) {
      expect(observed).toContain(`directory ${directory}`);
    }
  });
});
