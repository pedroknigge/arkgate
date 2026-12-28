import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  findDeniedEdgeRule,
  globToRegExp,
  isEdgeDenied,
  layerForRelativePath,
  matchingLayersForRelativePath,
  peerIsolationMustDeny,
  sliceIdForPath,
} from '../../src/domain/layerMatch';
import { runFuzz } from '../helpers/fuzz';

const featureLayers = [{ name: 'Feature', patterns: ['src/features/**'] }];
const peerDeny = [
  { from: 'Feature', to: 'Feature', allowed: false as const, peerIsolation: true },
];

describe('layer matching properties', () => {
  it('uses one owner for equal-specificity ties in any declaration order', () => {
    const layers = [
      { name: 'Zeta', patterns: ['**/*.ts'] },
      { name: 'Alpha', patterns: ['**/*.ts'] },
    ];
    expect(layerForRelativePath('src/a.ts', layers)).toBe('Alpha');
    expect(layerForRelativePath('src/a.ts', [...layers].reverse())).toBe('Alpha');
    expect(matchingLayersForRelativePath('src/a.ts', layers)[0]?.layer).toBe('Alpha');
  });

  it('keeps a concrete feature path in its most specific layer', async () => {
    await runFuzz(
      'layer-match',
      fc.property(fc.stringMatching(/^[a-z]{1,12}$/), (feature) => {
        const path = `src/features/${feature}/model.ts`;
        expect(globToRegExp('src/features/**').test(path)).toBe(true);
        expect(
          layerForRelativePath(path, [
            { name: 'Source', patterns: ['src/**'] },
            { name: 'Feature', patterns: ['src/features/**'] },
          ])
        ).toBe('Feature');
      })
    );
  });

  it('binds one path segment to each segment of a slice pattern, whatever the case or separator', async () => {
    const segment = fc.constantFrom('src', 'Modules', 'a', 'B', 'features');
    const pattern = fc
      .tuple(
        fc.constantFrom('modules', 'features', 'a'),
        fc.array(fc.constantFrom('features', 'a', '*', '*'), { maxLength: 3 })
      )
      .map(([head, rest]) => [head, ...rest, '*']);
    await runFuzz(
      'layer-slice-binding',
      fc.property(fc.array(segment, { maxLength: 5 }), pattern, (folders, starred) => {
        const lower = folders.map((folder) => folder.toLowerCase());
        const bindAt = (offset: number) => {
          const folderAt = lower.slice(offset);
          const required = starred.findLastIndex((part) => part !== '*') + 1;
          if (folderAt.length < required) return undefined;
          const width = Math.min(starred.length, folderAt.length);
          const fits = starred
            .slice(0, width)
            .every((part, at) => part === '*' || part === folderAt[at]);
          return width > 0 && fits ? folderAt.slice(0, width).join('/') : undefined;
        };
        const expected = bindAt(0) ?? (lower[0] === 'src' ? bindAt(1) : undefined);
        const folder = `src/${starred.join('/')}`;
        const anchored = lower[0] === 'src' ? bindAt(1) : undefined;
        const path = (separator: string) => [...folders, 'x.ts'].join(separator);
        expect(sliceIdForPath(path('/'), [starred.join('/')])).toBe(expected);
        expect(sliceIdForPath(path('\\'), [starred.join('/')])).toBe(expected);
        expect(sliceIdForPath(path('/'), [folder])).toBe(anchored && `src/${anchored}`);
      }),
      { numRuns: 500 }
    );
  });

  it('denies peer-isolated edges only across different slices', async () => {
    await runFuzz(
      'layer-peer-isolation',
      fc.property(
        fc.stringMatching(/^[a-z]{1,12}$/),
        fc.stringMatching(/^[a-z]{1,12}$/),
        (from, to) => {
          const denied = isEdgeDenied(peerDeny, 'Feature', 'Feature', {
            fromPath: `src/features/${from}/api.ts`,
            toPath: `src/features/${to}/model.ts`,
            layers: featureLayers,
          });
          expect(denied).toBe(from !== to);
        }
      )
    );
  });

  it('peerIsolationMustDeny is true unless both paths and same non-empty slices exist', async () => {
    await runFuzz(
      'layer-peer-isolation-must-deny',
      fc.property(
        fc.option(fc.stringMatching(/^src\/features\/[a-z]{1,8}\/[a-z]{1,8}\.ts$/), {
          nil: undefined,
        }),
        fc.option(fc.stringMatching(/^src\/features\/[a-z]{1,8}\/[a-z]{1,8}\.ts$/), {
          nil: undefined,
        }),
        fc.integer({ min: 0, max: 3 }),
        fc.option(fc.stringMatching(/^features\/[a-z]{1,8}$/), { nil: undefined }),
        fc.option(fc.stringMatching(/^features\/[a-z]{1,8}$/), { nil: undefined }),
        (fromPath, toPath, folderCount, fromSlice, toSlice) => {
          const denied = peerIsolationMustDeny({
            fromPath,
            toPath,
            folderCount,
            fromSlice,
            toSlice,
          });
          const expected =
            !fromPath ||
            !toPath ||
            folderCount <= 0 ||
            !fromSlice ||
            !toSlice ||
            fromSlice !== toSlice;
          expect(denied).toBe(expected);
        }
      )
    );
  });

  /**
   * DF04 — peerIsolation fail-closed: isolation is configured, so insufficient
   * evidence (missing path, unclassifiable slice, empty folders) must deny.
   * Mutating `return rule` → continue/undefined would green-pass cross-slice edges.
   */
  it('fail-closes peerIsolation when paths, slices, or folders are insufficient', async () => {
    await runFuzz(
      'layer-peer-isolation-fail-closed',
      fc.property(
        fc.constantFrom(
          'missing-both-paths',
          'missing-from-path',
          'missing-to-path',
          'empty-from-path',
          'empty-to-path',
          'unclassifiable-paths',
          'wildcard-only-folders',
          'no-layers'
        ) as fc.Arbitrary<
          | 'missing-both-paths'
          | 'missing-from-path'
          | 'missing-to-path'
          | 'empty-from-path'
          | 'empty-to-path'
          | 'unclassifiable-paths'
          | 'wildcard-only-folders'
          | 'no-layers'
        >,
        (mode) => {
          const layers =
            mode === 'wildcard-only-folders'
              ? [{ name: 'Feature', patterns: ['**/*.ts'] }]
              : mode === 'no-layers'
                ? undefined
                : featureLayers;

          let options:
            | {
                fromPath?: string;
                toPath?: string;
                layers?: typeof featureLayers;
              }
            | undefined;

          switch (mode) {
            case 'missing-both-paths':
              options = { layers };
              break;
            case 'missing-from-path':
              options = { toPath: 'src/features/auth/api.ts', layers };
              break;
            case 'missing-to-path':
              options = { fromPath: 'src/features/auth/api.ts', layers };
              break;
            case 'empty-from-path':
              options = {
                fromPath: '',
                toPath: 'src/features/auth/api.ts',
                layers,
              };
              break;
            case 'empty-to-path':
              options = {
                fromPath: 'src/features/auth/api.ts',
                toPath: '',
                layers,
              };
              break;
            case 'unclassifiable-paths':
              options = {
                fromPath: 'src/elsewhere/a.ts',
                toPath: 'src/elsewhere/b.ts',
                layers,
              };
              break;
            case 'wildcard-only-folders':
              options = {
                fromPath: 'src/features/auth/api.ts',
                toPath: 'src/features/payments/model.ts',
                layers,
              };
              break;
            case 'no-layers':
              options = {
                fromPath: 'src/features/auth/api.ts',
                toPath: 'src/features/payments/model.ts',
                layers,
              };
              break;
          }

          expect(isEdgeDenied(peerDeny, 'Feature', 'Feature', options)).toBe(true);
          expect(findDeniedEdgeRule(peerDeny, 'Feature', 'Feature', options)).toBe(peerDeny[0]);
        }
      )
    );
  });
});
