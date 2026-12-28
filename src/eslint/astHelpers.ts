/**
 * ESTree helpers shared by the ESLint adapter rules (no project I/O).
 */
import {
  sourceCodeFor,
  type AstNode,
  type RuleContext,
  type ScopeDefinition,
  type ScopeReference,
  type ScopeVariable,
} from './ruleSupport';

export function stringValue(node: AstNode | undefined): string | undefined {
  return typeof node?.value === 'string' ? node.value : undefined;
}

/** String literal or substitution-free template literal text. */
export function staticStringValue(node: AstNode | undefined): string | undefined {
  if (!node) return undefined;
  if (node.type === 'TemplateLiteral') {
    if ((node.expressions?.length ?? 0) > 0 || node.quasis?.length !== 1) return undefined;
    const cooked = node.quasis[0]?.value?.cooked;
    return typeof cooked === 'string' ? cooked : undefined;
  }
  return stringValue(node);
}

export function propertyName(node: AstNode | undefined): string | undefined {
  return node?.name ?? stringValue(node);
}

/** Key text of a (possibly computed) member/property key; undefined for dynamic keys. */
export function staticKeyName(key: AstNode | undefined, computed: boolean | undefined): string | undefined {
  if (!computed) return propertyName(key);
  return staticStringValue(key);
}

function referenceFor(context: RuleContext, node: AstNode): ScopeReference | undefined {
  let scope = sourceCodeFor(context)?.getScope?.(node);
  while (scope) {
    const reference = scope.references?.find((candidate) => candidate.identifier === node);
    if (reference) return reference;
    scope = scope.upper ?? undefined;
  }
  return undefined;
}

/**
 * A definition with no runtime value: a type, `declare ...` or a type-only import. The name
 * still reads the global, except in `export default T`, where a type is erased too.
 */
function isErasedDefinition(definition: ScopeDefinition, reference: AstNode): boolean {
  const exported = reference.parent?.type === 'ExportDefaultDeclaration';
  if (definition.type === 'Type') return !exported;
  for (let node = definition.node; node; node = node.parent) {
    if (node.declare === true || node.type === 'TSDeclareFunction') return true;
    if (node.importKind === 'type') return !exported;
  }
  return false;
}

/** The name reads a value of this file, so it does not read the global. */
export function isLocallyBound(context: RuleContext, node: AstNode, name: string): boolean {
  const bindsValue = (variable: ScopeVariable): boolean =>
    variable.defs?.some((definition) => !isErasedDefinition(definition, node)) ?? false;
  const reference = referenceFor(context, node);
  if (reference?.resolved) return bindsValue(reference.resolved);

  let scope = sourceCodeFor(context)?.getScope?.(node);
  while (scope) {
    const variable = scope.set?.get(name);
    if (variable && bindsValue(variable)) return true;
    scope = scope.upper ?? undefined;
  }
  return false;
}

/** `typeof process.env` in type position: erased at runtime. */
function isInTypeQuery(node: AstNode): boolean {
  let parent = node.parent;
  while (parent?.type === 'TSQualifiedName') parent = parent.parent;
  return parent?.type === 'TSTypeQuery';
}

export function isValueIdentifierReference(context: RuleContext, node: AstNode): boolean {
  if (isInTypeQuery(node)) return false;
  const reference = referenceFor(context, node);
  if (reference) return reference.isValueReference !== false;
  return node.parent?.type === 'VariableDeclarator' && node.parent.init === node;
}

/** Wrappers with the value of their operand: `Date!`, `Date as T`, `<T>Date`, `Date satisfies T`. */
const VALUE_WRAPPERS = new Set([
  'ChainExpression',
  'TSNonNullExpression',
  'TSAsExpression',
  'TSTypeAssertion',
  'TSSatisfiesExpression',
]);

/** Another member access reads a property of this value: `node.x`, `(node as T)[k]`. */
export function memberAccessContinues(node: AstNode): boolean {
  let outer = node;
  while (outer.parent?.type && VALUE_WRAPPERS.has(outer.parent.type)) outer = outer.parent;
  return outer.parent?.type === 'MemberExpression' && outer.parent.object === outer;
}

/**
 * Dotted path of an identifier / member chain. Computed members count only with a static
 * string key (`Date['now']`, ``Math[`random`]``). A dynamic key ends the path and marks it:
 * `process.env[k].x` is `process.env`, dynamic.
 */
export function memberExpressionPath(
  node: AstNode | undefined
): { root: AstNode; segments: string[]; dynamic?: boolean } | undefined {
  if (node?.type === 'Identifier' && node.name) {
    return { root: node, segments: [node.name] };
  }
  if (!node) return undefined;
  if (node.type && VALUE_WRAPPERS.has(node.type)) {
    return memberExpressionPath(node.expression);
  }
  const memberLike = node.type === 'MemberExpression' || Boolean(node.object && node.property);
  if (!memberLike) return undefined;
  const base = memberExpressionPath(node.object);
  if (!base || base.dynamic) return base;
  const property = staticKeyName(node.property, node.computed);
  if (!property) return { ...base, dynamic: true };
  return { root: base.root, segments: [...base.segments, property] };
}

export function declarationIsTypeOnly(node: AstNode): boolean {
  if (node.importKind === 'type' || node.exportKind === 'type') return true;
  const specifiers = (node.specifiers ?? []) as Array<{
    type?: string;
    importKind?: string;
    exportKind?: string;
  }>;
  if (specifiers.length === 0) return false;
  if (specifiers.every((specifier) => specifier.type === 'ImportSpecifier')) {
    return specifiers.every((specifier) => specifier.importKind === 'type');
  }
  return specifiers.every((specifier) => specifier.exportKind === 'type');
}

/** Static text of an `import()` / `require()` argument; undefined for a computed specifier. */
function literalSpecifier(node: AstNode | undefined): string | undefined {
  return node?.type === 'Literal' || node?.type === 'TemplateLiteral'
    ? staticStringValue(node)
    : undefined;
}

/** How a module specifier reaches the linted file. */
type ModuleSourceKind = 'import' | 'export' | 'dynamic-import' | 'require';

/**
 * Receives each static module source the file names: its specifier (not yet
 * checked to be a string), whether the edge is erased at runtime, and its kind.
 */
export type ModuleSourceCheck = (
  node: AstNode,
  specifier: unknown,
  typeOnly: boolean,
  kind: ModuleSourceKind
) => void;

type ModuleSourceListeners = Record<
  | 'ImportDeclaration'
  | 'ImportExpression'
  | 'TSImportEqualsDeclaration'
  | 'ExportNamedDeclaration'
  | 'ExportAllDeclaration'
  | 'CallExpression',
  (node: AstNode) => void
>;

/**
 * Listeners that hand every static module source to `check`: import / export
 * declarations, `import x = require()`, and `import()` / `require()` of a string or a
 * substitution-free template, the latter when `require` is not locally bound. A braced import list whose
 * named specifiers are ALL `type` counts as type-only (parity with the symbol
 * path: it is erased at runtime too).
 */
export function moduleSourceListeners(
  context: RuleContext,
  check: ModuleSourceCheck,
  isBound: (context: RuleContext, node: AstNode, name: string) => boolean = isLocallyBound
): ModuleSourceListeners {
  return {
    ImportDeclaration(node) {
      const importNode = node as AstNode & {
        source?: { value?: unknown };
        importKind?: string;
        specifiers?: Array<{ importKind?: string; type?: string }>;
      };
      const named = (importNode.specifiers ?? []).filter(
        (specifier) => specifier.type === 'ImportSpecifier'
      );
      const allNamedTypeOnly =
        named.length > 0 &&
        named.length === (importNode.specifiers ?? []).length &&
        named.every((specifier) => specifier.importKind === 'type');
      check(
        node,
        importNode.source?.value,
        importNode.importKind === 'type' || allNamedTypeOnly,
        'import'
      );
    },
    ImportExpression(node) {
      const specifier = literalSpecifier(node.source);
      if (specifier !== undefined) check(node, specifier, false, 'dynamic-import');
    },
    TSImportEqualsDeclaration(node) {
      const importNode = node as AstNode & {
        importKind?: string;
        isTypeOnly?: boolean;
        moduleReference?: { expression?: { value?: unknown } };
      };
      check(
        node,
        importNode.moduleReference?.expression?.value,
        importNode.importKind === 'type' || importNode.isTypeOnly === true,
        'require'
      );
    },
    ExportNamedDeclaration(node) {
      const exportNode = node as AstNode & {
        source?: { value?: unknown };
        exportKind?: string;
        specifiers?: Array<{ exportKind?: string }>;
      };
      if (!exportNode.source) return;
      const specifiers = exportNode.specifiers ?? [];
      const allTypeOnly =
        specifiers.length > 0 && specifiers.every((specifier) => specifier.exportKind === 'type');
      check(
        node,
        exportNode.source.value,
        exportNode.exportKind === 'type' || allTypeOnly,
        'export'
      );
    },
    ExportAllDeclaration(node) {
      const exportNode = node as AstNode & { source?: { value?: unknown }; exportKind?: string };
      check(node, exportNode.source?.value, exportNode.exportKind === 'type', 'export');
    },
    CallExpression(node) {
      if (node.callee?.type !== 'Identifier' || node.callee.name !== 'require') return;
      const specifier = literalSpecifier(node.arguments?.[0]);
      if (specifier === undefined || isBound(context, node, 'require')) return;
      check(node, specifier, false, 'require');
    },
  };
}
