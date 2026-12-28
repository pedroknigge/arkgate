import { describe, expect, it } from 'vitest';
import { noForbiddenGlobals } from '../../../src/eslint/index';

type ScopeVariable = { defs: unknown[] };
type Scope = { set: Map<string, ScopeVariable>; upper: Scope | null };

function listenerWithScope(scope: Scope) {
  const reports: Array<Record<string, unknown>> = [];
  const listener = noForbiddenGlobals.create({
    filename: '/tmp/no-config/src/domain/order.ts',
    options: [{ globals: ['fetch', 'Date.now', 'console'] }],
    sourceCode: { getScope: () => scope },
    report: (descriptor: Record<string, unknown>) => reports.push(descriptor),
  } as never);
  return { listener, reports };
}

describe('ESLint confirmed forbidden-global bypass corpus', () => {
  it('does not report locally bound fetch or Date names', () => {
    const scope: Scope = {
      set: new Map([
        ['fetch', { defs: [{}] }],
        ['Date', { defs: [{}] }],
      ]),
      upper: null,
    };
    const { listener, reports } = listenerWithScope(scope);

    listener.CallExpression({ callee: { type: 'Identifier', name: 'fetch' } });
    listener.MemberExpression({
      object: { type: 'Identifier', name: 'Date' },
      property: { type: 'Identifier', name: 'now' },
    });

    expect(reports).toEqual([]);
  });

  it('reports ambient aliases and explicit globalThis access', () => {
    const scope: Scope = { set: new Map(), upper: null };
    const { listener, reports } = listenerWithScope(scope);
    const ambientFetch = { type: 'Identifier', name: 'fetch' } as Record<string, unknown>;
    ambientFetch.parent = { type: 'VariableDeclarator', init: ambientFetch };

    listener.Identifier?.(ambientFetch);
    listener.MemberExpression({
      type: 'MemberExpression',
      object: {
        type: 'MemberExpression',
        object: { type: 'Identifier', name: 'globalThis' },
        property: { type: 'Identifier', name: 'Date' },
      },
      property: { type: 'Identifier', name: 'now' },
    });
    listener.MemberExpression({
      type: 'MemberExpression',
      object: {
        type: 'MemberExpression',
        object: { type: 'Identifier', name: 'globalThis' },
        property: { type: 'Identifier', name: 'console' },
      },
      property: { type: 'Identifier', name: 'log' },
    });

    expect(reports.map((report) => (report.data as { name: string }).name).sort()).toEqual([
      'Date.now',
      'console',
      'fetch',
    ]);
  });

  const dateNow = (object: Record<string, unknown>) => ({
    type: 'MemberExpression',
    object,
    property: { type: 'Identifier', name: 'now' },
  });
  const date = { type: 'Identifier', name: 'Date' };
  const names = (reports: Array<Record<string, unknown>>) =>
    reports.map((report) => (report.data as { name: string }).name);

  it.each([
    'ChainExpression',
    'TSNonNullExpression',
    'TSAsExpression',
    'TSTypeAssertion',
    'TSSatisfiesExpression',
  ])('sees the global through %s', (type) => {
    const { listener, reports } = listenerWithScope({ set: new Map(), upper: null });
    listener.MemberExpression(dateNow({ type, expression: date }));
    expect(names(reports)).toEqual(['Date.now']);
  });

  it.each<[string, unknown, boolean]>([
    ['declare const', { type: 'Variable', node: { type: 'VariableDeclarator', parent: { type: 'VariableDeclaration', declare: true } } }, true],
    ['declare function', { type: 'FunctionName', node: { type: 'TSDeclareFunction', declare: true } }, true],
    ['declare class', { type: 'ClassName', node: { type: 'ClassDeclaration', declare: true } }, true],
    ['interface', { type: 'Type', node: { type: 'TSInterfaceDeclaration' } }, true],
    ['import type', { type: 'ImportBinding', node: { type: 'ImportSpecifier', parent: { type: 'ImportDeclaration', importKind: 'type' } } }, true],
    ['inline type import', { type: 'ImportBinding', node: { type: 'ImportSpecifier', importKind: 'type' } }, true],
    ['const', { type: 'Variable', node: { type: 'VariableDeclarator', parent: { type: 'VariableDeclaration', declare: false } } }, false],
    ['parameter', { type: 'Parameter', node: { type: 'ArrowFunctionExpression' } }, false],
    ['import', { type: 'ImportBinding', node: { type: 'ImportSpecifier', importKind: 'value', parent: { type: 'ImportDeclaration', importKind: 'value' } } }, false],
  ])('%s named Date: reports only when the name still reads the global', (_label, def, reported) => {
    const { listener, reports } = listenerWithScope({
      set: new Map([['Date', { defs: [def] }]]),
      upper: null,
    });
    listener.MemberExpression(dateNow({ ...date }));
    expect(names(reports)).toEqual(reported ? ['Date.now'] : []);
  });
});
