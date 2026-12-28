import { walkTsAst } from '../domain/sourcePolicy';

export type SemanticDependencyKind = 'import' | 'export' | 'dynamic-import' | 'require';

export type SemanticDependency = {
  specifier?: string;
  kind: SemanticDependencyKind;
  line: number;
  typeOnly: boolean;
  unresolved: boolean;
  node: unknown;
};

export type ForbiddenCapabilityUse = {
  name: string;
  /** Read through `globalThis`, which is an entry too: a layer can forbid only that one. */
  throughGlobalThis?: true;
  line: number;
  node: unknown;
};

function literalText(ts: any, node: any): string | undefined {
  return node && ts.isStringLiteralLike(node) ? node.text : undefined;
}

function lineOf(sourceFile: any, node: any): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

function isTypeOnlyReference(ts: any, node: any): boolean {
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause;
    if (!clause) return false;
    if (clause.isTypeOnly) return true;
    if (clause.name) return false;
    const named = clause.namedBindings;
    return Boolean(
      named &&
        ts.isNamedImports(named) &&
        named.elements.length > 0 &&
        named.elements.every((element: any) => element.isTypeOnly)
    );
  }
  if (node.isTypeOnly) return true;
  const clause = node.exportClause;
  return Boolean(
    clause &&
      ts.isNamedExports(clause) &&
      clause.elements.length > 0 &&
      clause.elements.every((element: any) => element.isTypeOnly)
  );
}

/**
 * A checker that only binds this one file. `noResolve` keeps imported files out of
 * the Program but still probes the disk for every import and `@types` root, so
 * resolution itself is answered here without touching the filesystem.
 */
function singleFileChecker(ts: any, sourceFile: any): any {
  const options = { noLib: true, noResolve: true, types: [], target: ts.ScriptTarget.Latest };
  const host = ts.createCompilerHost(options, true);
  host.getSourceFile = (fileName: string) =>
    fileName === sourceFile.fileName ? sourceFile : undefined;
  host.fileExists = (fileName: string) => fileName === sourceFile.fileName;
  host.readFile = (fileName: string) =>
    fileName === sourceFile.fileName ? sourceFile.text : undefined;
  host.resolveModuleNameLiterals = (literals: readonly unknown[]) =>
    literals.map(() => ({ resolvedModule: undefined }));
  return ts.createProgram([sourceFile.fileName], options, host).getTypeChecker();
}

function symbolAt(checker: any, node: any): any {
  try {
    return checker.getSymbolAtLocation(node);
  } catch {
    return undefined;
  }
}

function hasDeclareModifier(ts: any, node: any): boolean {
  return Boolean(
    node.modifiers?.some((modifier: any) => modifier.kind === ts.SyntaxKind.DeclareKeyword)
  );
}

/**
 * `declare ...` and type-only imports are erased: the name still reads the global. Only
 * `export default T` of a type-only import is erased together with its import.
 */
function isErasedDeclaration(ts: any, declaration: any, reference: any): boolean {
  for (let node = declaration; node && !ts.isSourceFile(node); node = node.parent) {
    if (node.isTypeOnly === true) return !ts.isExportAssignment(reference.parent);
    if (hasDeclareModifier(ts, node)) return true;
  }
  return false;
}

/**
 * True when the name does not read the global. The checker resolves a pure type only for
 * `export default T`, which is erased too.
 */
function localDeclaration(ts: any, checker: any, sourceFile: any, node: any): boolean {
  const shorthand =
    node.parent &&
    ts.isShorthandPropertyAssignment(node.parent) &&
    node.parent.name === node;
  let symbol;
  try {
    symbol = shorthand
      ? checker.getShorthandAssignmentValueSymbol(node.parent)
      : symbolAt(checker, node);
  } catch {
    symbol = undefined;
  }
  const declarations = symbol?.valueDeclaration
    ? [symbol.valueDeclaration]
    : (symbol?.declarations ?? []);
  return declarations.some(
    (declaration: any) =>
      declaration.getSourceFile().fileName === sourceFile.fileName &&
      !isErasedDeclaration(ts, declaration, node)
  );
}

/** Every identifier the file uses as a declaration or JSX tag name, in any scope. */
function declaredNames(ts: any, sourceFile: any): Set<string> {
  const names = new Set<string>();
  walkTsAst(ts, sourceFile, (node): boolean | void => {
    if (ts.isIdentifier(node)) {
      const parent = node.parent;
      if (
        (parent.name === node && !ts.isPropertyAccessExpression(parent)) ||
        parent.tagName === node
      ) {
        names.add(node.text);
      }
      return false;
    }
  });
  return names;
}

/**
 * Name lookup inside one file. Binding a file costs as much as parsing it, so the
 * checker starts only for a name the file declares somewhere: any other name cannot
 * have a local declaration. JavaScript files also declare names by assignment
 * (`Date.now = ...`), so there every lookup goes to the checker.
 */
function singleFileScope(ts: any, sourceFile: any) {
  let checker: any;
  let names: Set<string> | undefined;
  const javaScript = (sourceFile.flags & ts.NodeFlags.JavaScriptFile) !== 0;
  const checkerFor = (node: any): any => {
    if (!javaScript) {
      names ??= declaredNames(ts, sourceFile);
      if (!names.has(node.text)) return undefined;
    }
    checker ??= singleFileChecker(ts, sourceFile);
    return checker;
  };
  return {
    symbolOf(node: any): any {
      const lookup = checkerFor(node);
      return lookup ? symbolAt(lookup, node) : undefined;
    },
    isLocal(node: any): boolean {
      const lookup = checkerFor(node);
      return lookup ? localDeclaration(ts, lookup, sourceFile, node) : false;
    },
  };
}

/**
 * Extract every dependency form whose specifier is statically knowable, plus unresolved calls.
 *
 * `moduleNodes` skips the tree walk for a caller that already did one: every import,
 * export, import-equals, and call node of `sourceFile`, in source order.
 */
export function extractSemanticDependencies(
  ts: any,
  sourceFile: any,
  moduleNodes?: readonly unknown[]
): SemanticDependency[] {
  const scope = singleFileScope(ts, sourceFile);
  const dependencies: SemanticDependency[] = [];
  const add = (
    node: any,
    kind: SemanticDependencyKind,
    specifier: string | undefined,
    typeOnly = false
  ) =>
    dependencies.push({
      specifier,
      kind,
      line: lineOf(sourceFile, node),
      typeOnly,
      unresolved: specifier === undefined,
      node,
    });

  const inspect = (node: any): void => {
    if (ts.isImportDeclaration(node)) {
      add(node, 'import', literalText(ts, node.moduleSpecifier), isTypeOnlyReference(ts, node));
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      add(node, 'export', literalText(ts, node.moduleSpecifier), isTypeOnlyReference(ts, node));
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      add(
        node,
        'require',
        literalText(ts, node.moduleReference.expression),
        node.isTypeOnly === true
      );
    } else if (ts.isCallExpression(node)) {
      const dynamicImport = isDynamicImportCallee(ts, node.expression);
      const requireCall =
        ts.isIdentifier(node.expression) && node.expression.text === 'require';
      const directRequire = requireCall && !scope.isLocal(node.expression);
      if (dynamicImport || directRequire) {
        add(node, directRequire ? 'require' : 'dynamic-import', literalText(ts, node.arguments[0]));
      }
    }
  };
  if (moduleNodes) moduleNodes.forEach(inspect);
  else {
    walkTsAst(ts, sourceFile, (node) => {
      inspect(node);
    });
  }
  return dependencies;
}

/** The callee of `import('m')`, `import.defer('m')` and `import.source('m')`. */
function isDynamicImportCallee(ts: any, callee: any): boolean {
  if (callee.kind === ts.SyntaxKind.ImportKeyword) return true;
  return (
    ts.isMetaProperty(callee) &&
    callee.keywordToken === ts.SyntaxKind.ImportKeyword &&
    (callee.name.text === 'defer' || callee.name.text === 'source')
  );
}

/** `Date!`, `(Date)`, `Date as T`, `<T>Date`, `Date satisfies T`: the value is that of `Date`. */
function isValueWrapper(ts: any, node: any): boolean {
  return (
    ts.isParenthesizedExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isTypeAssertionExpression(node) ||
    ts.isSatisfiesExpression?.(node) === true
  );
}

function unwrapValue(ts: any, node: any): any {
  let current = node;
  while (isValueWrapper(ts, current)) current = current.expression;
  return current;
}

type AccessPath = { root: any; segments: string[]; dynamic: boolean };

/** Dotted path of an access. A dynamic key ends it: `process.env[k].x` is `process.env`. */
function staticAccessPath(ts: any, node: any): AccessPath | undefined {
  const segments: string[] = [];
  let dynamic = false;
  let current = unwrapValue(ts, node);
  while (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) {
    if (ts.isPropertyAccessExpression(current)) segments.unshift(current.name.text);
    else {
      const property = literalText(ts, current.argumentExpression);
      if (property === undefined) {
        segments.length = 0;
        dynamic = true;
      } else segments.unshift(property);
    }
    current = unwrapValue(ts, current.expression);
  }
  if (!ts.isIdentifier(current)) return undefined;
  segments.unshift(current.text);
  return { root: current, segments, dynamic };
}

function runtimeIdentifierReference(ts: any, node: any): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) return false;
  return (
    (ts.isExpressionNode(node) && !ts.isInTypeQuery(node)) ||
    (ts.isExportAssignment(parent) && parent.expression === node) ||
    (ts.isShorthandPropertyAssignment(parent) && parent.name === node)
  );
}

function withoutGlobalThis(segments: readonly string[]): readonly string[] {
  return segments[0] === 'globalThis' ? segments.slice(1) : segments;
}

function bestForbiddenMatch(entries: ReadonlySet<string>, segments: readonly string[]): string | undefined {
  const normalized = withoutGlobalThis(segments);
  for (let length = normalized.length; length >= 1; length -= 1) {
    const candidate = normalized.slice(0, length).join('.');
    if (entries.has(candidate)) return candidate;
  }
  return normalized !== segments && entries.has('globalThis') ? 'globalThis' : undefined;
}

/** Resolve forbidden ambient capabilities through symbols, aliases, globalThis, and static keys. */
export function collectForbiddenCapabilityUses(
  ts: any,
  sourceFile: any,
  forbidden: readonly string[]
): ForbiddenCapabilityUse[] {
  if (forbidden.length === 0) return [];
  const entries = new Set(forbidden);
  const entryPrefixes = new Set(
    forbidden.flatMap((entry) => {
      const parts = entry.split('.');
      return parts.map((_, index) => parts.slice(0, index).join('.'));
    })
  );
  const scope = singleFileScope(ts, sourceFile);
  const aliases = new Map<unknown, string[]>();
  const aliasNames = new Set<string>();
  // The checker never gives the local symbol for a script-level `const globalThis`.
  const topLevelNames = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (ts.isVariableStatement(statement) && !hasDeclareModifier(ts, statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) topLevelNames.add(declaration.name.text);
      }
    }
  }

  /** A longer path that starts with this one matches an entry. */
  const growsIntoEntry = (segments: readonly string[]): boolean =>
    entryPrefixes.has(withoutGlobalThis(segments).join('.'));

  /** The path matches an entry, or a longer path that starts with it can. */
  const reachesEntry = (segments: readonly string[]): boolean =>
    growsIntoEntry(segments) || bestForbiddenMatch(entries, segments) !== undefined;

  /**
   * Ambient path behind an expression; undefined when it is local or reaches no entry.
   * A read with a dynamic key uses its static prefix, but the value it gives has no known path.
   */
  const resolvePath = (node: any, isRead = false): string[] | undefined => {
    const path = staticAccessPath(ts, node);
    if (!path || (path.dynamic && !isRead)) return undefined;
    const name = path.root.text;
    if (!aliasNames.has(name)) {
      const startsEntry = entries.has(name) || entryPrefixes.has(name) || name === 'globalThis';
      if (!startsEntry || !reachesEntry(path.segments)) return undefined;
    }
    const symbol = scope.symbolOf(path.root);
    const alias = symbol ? aliases.get(symbol) : undefined;
    if (alias) return [...alias, ...path.segments.slice(1)];
    return scope.isLocal(path.root) || topLevelNames.has(name)
      ? undefined
      : path.segments;
  };

  const addAlias = (name: any, path: string[]): void => {
    const symbol = scope.symbolOf(name);
    if (!symbol || aliases.has(symbol)) return;
    aliases.set(symbol, path);
    aliasNames.add(name.text);
  };

  /**
   * `const C = Date`, in any scope. Inside a function, a path that is already a complete
   * entry (`const env = process.env`) is reported where it is read: following that name
   * finds nothing new and would start the checker for many files.
   */
  const addDeclaredAlias = (declaration: any): void => {
    const path = resolvePath(declaration.initializer);
    if (!path) return;
    const topLevel = declaration.parent.parent.parent === sourceFile;
    if (topLevel || growsIntoEntry(path)) addAlias(declaration.name, path);
  };

  const uses: ForbiddenCapabilityUse[] = [];
  const seen = new Set<string>();
  /** `at` is the identifier the use starts from: one use found in two ways counts once. */
  const flag = (name: string, node: any, at: any = node, path: readonly string[] = []): void => {
    const line = lineOf(sourceFile, node);
    const key = `${name}:${at.getStart(sourceFile)}`;
    if (seen.has(key)) return;
    seen.add(key);
    const throughGlobalThis =
      name !== 'globalThis' && path[0] === 'globalThis' && entries.has('globalThis');
    uses.push({ name, line, node, ...(throughGlobalThis ? { throughGlobalThis } : {}) });
  };

  /** `{ now: x }` taken from `base`, as a declaration, a parameter default or an assignment. */
  const flagPattern = (pattern: any, base: string[], source: any): void => {
    const assignment = ts.isObjectLiteralExpression(pattern);
    for (const element of assignment ? pattern.properties : pattern.elements) {
      const name = assignment ? element.name : (element.propertyName ?? element.name);
      const key = name && ts.isComputedPropertyName(name) ? name.expression : name;
      const property =
        literalText(ts, key) ?? (key === name && key && ts.isIdentifier(key) ? key.text : undefined);
      if (property === undefined || element.dotDotDotToken) continue;
      const path = [...base, property];
      const match = bestForbiddenMatch(entries, path);
      if (match) flag(match, source, assignment ? key : source);
      if (!growsIntoEntry(path)) continue;
      let target = assignment ? element.initializer : element.name;
      if (target && ts.isBinaryExpression(target)) target = target.left;
      if (target && (ts.isObjectBindingPattern(target) || ts.isObjectLiteralExpression(target))) {
        flagPattern(target, path, source);
      } else if (!assignment) {
        addAlias(target, path);
      }
    }
  };

  const isAccess = (node: any): boolean =>
    ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);
  const parentContinuesPath = (node: any): boolean => {
    let outer = node;
    while (outer.parent && isValueWrapper(ts, outer.parent)) outer = outer.parent;
    return outer.parent && isAccess(outer.parent) && outer.parent.expression === outer;
  };

  const visit = (node: any): void => {
    if (isAccess(node)) {
      const path = parentContinuesPath(node) ? undefined : resolvePath(node, true);
      const match = path ? bestForbiddenMatch(entries, path) : undefined;
      if (match) flag(match, node, staticAccessPath(ts, node)?.root, path);
    } else if (
      ts.isIdentifier(node) &&
      entries.has(node.text) &&
      // `(process as T).env`: the access above names the whole path.
      !parentContinuesPath(node) &&
      runtimeIdentifierReference(ts, node) &&
      !scope.isLocal(node)
    ) {
      flag(node.text, node);
    }

    if (node.initializer) {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
        addDeclaredAlias(node);
      } else if (node.name && ts.isObjectBindingPattern(node.name)) {
        const base = resolvePath(node.initializer);
        if (base) flagPattern(node.name, base, node.initializer);
      }
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isObjectLiteralExpression(node.left)
    ) {
      const base = resolvePath(node.right);
      if (base) flagPattern(node.left, base, node.right);
    }
  };
  // A name can be read above its alias (`const f = () => C.now(); const C = Date;`), so a
  // pass that found an alias is repeated. A file without aliases is walked once.
  let known: number;
  do {
    known = aliases.size;
    uses.length = 0;
    seen.clear();
    walkTsAst(ts, sourceFile, visit);
  } while (aliases.size > known);
  return uses;
}
