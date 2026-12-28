/**
 * ark/no-forbidden-globals — the layer's `forbiddenGlobals` purity surface in the editor.
 *
 * Same forms as ark-check: dotted access (`Date.now`), static bracket access
 * (`Date['now']`, `globalThis['fetch']`), destructuring from a global
 * (`const { now } = Date`, also as a default value), any of them through a TypeScript
 * wrapper (`(Date as any).now()`), bare references, and the module import form of a global.
 * A read with a dynamic key (`process.env[name]`) is a use of the path before the key.
 * Aliases (`const Clock = Date`) are followed by ark-check only.
 */
import { forbiddenGlobalForModuleSpecifier } from '../domain/capabilities';
import {
  isLocallyBound,
  isValueIdentifierReference,
  memberAccessContinues,
  memberExpressionPath,
  moduleSourceListeners,
  staticKeyName,
} from './astHelpers';
import { lintTarget } from './contractLoad';
import {
  lintedFilename,
  reportAdapterDiagnostic,
  sourceCodeFor,
  type ArkRule,
  type AstNode,
  type RuleListener,
} from './ruleSupport';

/** Longest dotted candidate (at least `minLength` segments) that the layer forbids. */
function longestForbidden(
  globals: Set<string>,
  segments: string[],
  minLength: number
): string | undefined {
  for (let length = segments.length; length >= minLength; length -= 1) {
    const candidate = segments.slice(0, length).join('.');
    if (globals.has(candidate)) return candidate;
  }
  return undefined;
}

export const noForbiddenGlobals: ArkRule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow ambient globals from the layer’s forbiddenGlobals in ark.config.json (same purity surface as ark-check). Option `globals` is a standalone fallback when no project config applies.',
    },
    messages: {
      forbiddenGlobal:
        'Ambient global "{{name}}" is forbidden in {{layer}} (ark.config.json); inject the capability through a port instead.',
      forbiddenGlobalDefault:
        'Ambient global "{{name}}" is forbidden here; inject the capability through a port instead.',
      forbiddenModule:
        '{{layer}} must not use module "{{specifier}}" because it is the import form of forbidden global "{{name}}".',
    },
    schema: [
      {
        type: 'object',
        properties: {
          globals: { type: 'array', items: { type: 'string' } },
        },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const option = context.options?.[0] as { globals?: string[] } | undefined;
    const { hasContract, file } = lintTarget(context);

    let globals: Set<string> | null = null;
    let layerName = 'this layer';

    if (hasContract) {
      // Outside the scope, or a layer without a purity list: do not invent defaults (matches CI).
      if (file?.layer?.forbiddenGlobals?.length) {
        globals = new Set(file.layer.forbiddenGlobals);
        layerName = file.layer.name;
      }
    } else if (option?.globals) {
      // Standalone linting only. A rule-local option must never replace a
      // project contract and create a zero-voice gap with capability dedup.
      globals = new Set(option.globals);
    }

    if (!globals) {
      return {} as RuleListener;
    }
    const forbidden = globals;

    const scopeAware = typeof sourceCodeFor(context)?.getScope === 'function';
    const reportFile = file?.relFile ?? lintedFilename(context);

    const report = (node: AstNode, name: string) => {
      reportAdapterDiagnostic(
        context,
        node,
        hasContract ? 'forbiddenGlobal' : 'forbiddenGlobalDefault',
        {
          ruleId: 'FORBIDDEN_GLOBAL',
          file: reportFile,
          fromLayer: layerName,
          target: name,
          message: `${layerName} must not use the ambient global "${name}".`,
        },
        { name, layer: layerName }
      );
    };

    const reportModule = (
      node: AstNode,
      specifier: unknown,
      typeOnly: boolean,
      importKind: string
    ) => {
      if (typeOnly || typeof specifier !== 'string') return;
      const forbiddenGlobal = forbiddenGlobalForModuleSpecifier(specifier, forbidden);
      if (!forbiddenGlobal) return;
      reportAdapterDiagnostic(
        context,
        node,
        'forbiddenModule',
        {
          ruleId: 'FORBIDDEN_GLOBAL',
          file: reportFile,
          fromLayer: layerName,
          target: specifier,
          edgeKind: importKind,
          message: `${layerName} must not use module "${specifier}" because it is the import form of forbidden global "${forbiddenGlobal}".`,
        },
        { layer: layerName, name: forbiddenGlobal, specifier, importKind }
      );
    };

    /** `const { now } = Date`, `const { now: n } = globalThis.Date`, nested patterns. */
    const checkPattern = (pattern: AstNode | undefined, base: string[]) => {
      if (pattern?.type !== 'ObjectPattern') return;
      for (const property of pattern.properties ?? []) {
        if (property.type === 'RestElement') continue;
        const key = staticKeyName(property.key, property.computed);
        if (!key) continue;
        const segments = [...base, key];
        const match = longestForbidden(forbidden, segments, base.length + 1);
        if (match) {
          report(property, match);
          continue;
        }
        const value = property.value as AstNode | undefined;
        const nested = value?.type === 'AssignmentPattern' ? value.left : value;
        checkPattern(nested, segments);
      }
    };

    const checkDestructure = (pattern: AstNode | undefined, init: AstNode | undefined) => {
      if (pattern?.type !== 'ObjectPattern') return;
      const initPath = memberExpressionPath(init);
      if (!initPath || initPath.dynamic) return;
      if (isLocallyBound(context, initPath.root, initPath.segments[0]!)) return;
      const base =
        initPath.segments[0] === 'globalThis' ? initPath.segments.slice(1) : initPath.segments;
      checkPattern(pattern, base);
    };

    const moduleListeners = moduleSourceListeners(context, reportModule);

    return {
      MemberExpression(node) {
        if (memberAccessContinues(node)) return;
        const memberPath = memberExpressionPath(node);
        if (!memberPath) return;
        const explicitGlobalThis = memberPath.segments[0] === 'globalThis';
        const normalized = explicitGlobalThis ? memberPath.segments.slice(1) : memberPath.segments;
        const match = longestForbidden(forbidden, normalized, explicitGlobalThis ? 1 : 2);
        const name = match ?? (scopeAware ? undefined : memberPath.segments[0]);
        // The scope lookup scans references: run it only for a name the layer forbids.
        if (!name || !forbidden.has(name)) return;
        if (isLocallyBound(context, memberPath.root, memberPath.segments[0]!)) return;
        report(node, name);
      },
      VariableDeclarator(node) {
        checkDestructure(node.id, node.init);
      },
      AssignmentExpression(node) {
        checkDestructure(node.left, (node as AstNode & { right?: AstNode }).right);
      },
      /** `({ now } = Date) => now()`: a default value of a parameter or a nested pattern. */
      AssignmentPattern(node) {
        checkDestructure(node.left, (node as AstNode & { right?: AstNode }).right);
      },
      CallExpression(node) {
        moduleListeners.CallExpression(node);
        if (scopeAware) return;
        const callee = node.callee?.type === 'Identifier' ? node.callee.name : undefined;
        if (callee && forbidden.has(callee)) report(node, callee);
      },
      ImportDeclaration: moduleListeners.ImportDeclaration,
      ImportExpression: moduleListeners.ImportExpression,
      TSImportEqualsDeclaration: moduleListeners.TSImportEqualsDeclaration,
      ExportNamedDeclaration: moduleListeners.ExportNamedDeclaration,
      ExportAllDeclaration: moduleListeners.ExportAllDeclaration,
      NewExpression(node) {
        if (scopeAware) return;
        const callee = node.callee?.type === 'Identifier' ? node.callee.name : undefined;
        if (callee && forbidden.has(callee)) report(node, callee);
      },
      Identifier(node) {
        if (
          !scopeAware ||
          !node.name ||
          !forbidden.has(node.name) ||
          !isValueIdentifierReference(context, node) ||
          isLocallyBound(context, node, node.name)
        ) {
          return;
        }
        report(node, node.name);
      },
    };
  },
};
