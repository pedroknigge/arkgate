import { describe, expect, it } from 'vitest';
import type { LayerConfig } from '../../../src/domain/configTypes';
import {
  SlicePlaces,
  findDeniedEdgeDecision,
  globToRegExp,
  layerForRelativePath,
  layerPatternHits,
  patternSpecificity,
} from '../../../src/domain/layerMatch';

const PATTERNS = [
  'src/**', 'src/**/*.ts', 'src/*/a.ts', 'src/{a,b}/**', 'src', 'src/a.ts', '**/a.ts', '*.ts',
  'src/a?.ts', 'src/[id]/**', 'src\\a\\**', './src/**', 'src/a/', 'src/**/b/**', '',
];
const PATHS = [
  'src', 'src/a.ts', 'src/ab.ts', 'src/a/a.ts', 'src/b/c/a.ts', 'src/[id]/x.ts', 'src/i/x.ts', 'a.ts',
  'srcs/a.ts', 'src/a', 'src/a/', './src/a.ts', 'src\\a\\a.ts', '',
];

describe('layer pattern lookup', () => {
  it('finds what the glob expression alone finds', () => {
    const layers = PATTERNS.map((pattern, at): LayerConfig => ({ name: `L${at}`, patterns: [pattern] }));
    for (const file of PATHS) {
      const expected = PATTERNS.flatMap((pattern, at) =>
        globToRegExp(pattern).test(file)
          ? [{ at, layer: `L${at}`, pattern, score: patternSpecificity(pattern, file) }]
          : []
      );
      expect(layerPatternHits(file, layers), JSON.stringify(file)).toEqual(expected);
      // Again, from memory.
      expect(layerPatternHits(file, layers), JSON.stringify(file)).toEqual(expected);
    }
  });

  it('sees a contract that was edited in place after the first question', () => {
    const layers: LayerConfig[] = [{ name: 'A', patterns: ['src/a/**'] }];
    expect(layerForRelativePath('src/b/x.ts', layers)).toBeUndefined();
    layers[0].patterns.push('src/b/**');
    expect(layerForRelativePath('src/b/x.ts', layers)).toBe('A');
    layers[0].exclude = ['src/b/x.ts'];
    expect(layerForRelativePath('src/b/x.ts', layers)).toBeUndefined();
    layers.push({ name: 'B', patterns: ['src/b/x.ts'] });
    expect(layerForRelativePath('src/b/x.ts', layers)).toBe('B');
    layers[1].name = 'C';
    expect(layerForRelativePath('src/b/x.ts', layers)).toBe('C');
  });
});

describe('SlicePlaces', () => {
  it('gives each edge the decision that it gets on its own', () => {
    const layers: LayerConfig[] = [{ name: 'Features', patterns: ['src/features/**'] }];
    const rules = [
      { from: 'Features', to: 'Features', allowed: false, peerIsolation: true, sharedRoots: ['src/features/shared'] },
    ];
    const files = ['cart/a.ts', 'cart/b.ts', 'pay/a.ts', 'shared/s.ts', 'loose.ts'].map(
      (file) => `src/features/${file}`
    );
    const places = new SlicePlaces();
    const denied: string[] = [];
    for (const fromPath of files) {
      for (const toPath of files) {
        const options = { fromPath, toPath, layers };
        const alone = findDeniedEdgeDecision(rules, 'Features', 'Features', options);
        expect(
          findDeniedEdgeDecision(rules, 'Features', 'Features', { ...options, places }),
          `${fromPath} -> ${toPath}`
        ).toEqual(alone);
        if (alone) denied.push(`${fromPath} -> ${toPath}`);
      }
    }
    expect(denied).toContain('src/features/cart/a.ts -> src/features/pay/a.ts');
    expect(denied).not.toContain('src/features/cart/a.ts -> src/features/cart/b.ts');
  });
});
