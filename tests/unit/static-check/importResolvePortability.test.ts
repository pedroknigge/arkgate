import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { createImportTargetResolver } from '../../../bin/lib/import-resolve.mjs';

describe('import resolver portability', () => {
  it.runIf(process.platform === 'win32')('rejects targets on another Windows drive', () => {
    const currentDrive = path.parse(process.cwd()).root.slice(0, 2).toUpperCase();
    const otherDrive = currentDrive === 'C:' ? 'D:' : 'C:';
    const root = process.cwd();
    const externalFile = `${otherDrive}\\outside\\value.ts`;
    const resolver = createImportTargetResolver(ts, root, {
      layers: [{ name: 'DomainModel', patterns: ['**/*'] }],
    });

    expect(resolver?.(externalFile)).toBeUndefined();
    expect(resolver?.(externalFile, path.join(root, 'src', 'entry.ts'))).toBeUndefined();
  });

  it('without TypeScript, classifies the written file and judges no specifier', () => {
    const root = process.cwd();
    const resolver = createImportTargetResolver(null, root, {
      layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }],
    });
    const file = path.join(root, 'src', 'domain', 'layerMatch.ts');
    expect(resolver?.(file)).toMatchObject({ layer: 'DomainModel', onDisk: true });
    expect(resolver?.('./layerMatch', file)).toBeUndefined();
  });
});
