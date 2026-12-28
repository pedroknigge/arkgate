/**
 * ArkOrder resolver-fact extraction (ADR 0029). Syntax only — no verdicts.
 */
import type { ResolvedDependencyFact } from './resolvedCandidateFactsTypes';
import { XI_TTL_KEY_RE } from './arkOrderTypes';
import { globToRegExp } from './layerMatch';
import {
  sourceHasPersistenceWrite,
  sourceImportsPersistenceDriverText,
} from './persistenceWriteHint';
import {
  tsAstMemberAccess,
  tsAstNodeLine,
  tsAstPropertyKeyName,
  unwrapTsAstExpression,
  walkTsAst,
  type TsAstArrayLiteralExpression,
  type TsAstLike,
  type TsAstNode,
  type TsAstObjectLiteralExpression,
  type TsAstSourceFile,
} from './sourcePolicy';
import {
  callArgumentsStart,
  moduleFromClauses,
  readSourceText,
  type SourceAstOptions,
  type SourceText,
} from './sourceText';

const ARKORDER_PLANE_FACTORY = 'createOrderPlane';

export type ResolvedArkOrderPlaneCallFact = {
  file: string;
  line: number;
  callee: string;
};

export type ResolvedArkOrderGenericUpdateFact = {
  file: string;
  line: number;
  method: string;
};

export type ResolvedArkOrderRootHitFact = {
  file: string;
  matchedRoot: string;
  hasPlaneFactory: boolean;
};

export type ResolvedArkOrderXiFieldWriteFact = {
  file: string;
  line: number;
  key: string;
};

export type ResolvedArkOrderIngestWriteFact = {
  file: string;
  line: number;
};

export type ResolvedArkOrderReleaseKeyCountFact = {
  file: string;
  line: number;
  keyCount: number;
  incomplete?: boolean;
};

/** Optional TypeScript compiler API host for AST-backed fact extraction. */
export type ArkOrderAstOptions = SourceAstOptions;

/** A freshness key (ttl/freshUntil/maxAge) inside the ξ literal of plane.release / proposeRelease. */
export type ResolvedArkOrderXiTtlFact = {
  file: string;
  line: number;
  key: string;
};

/** A literal `allowedKinds` entry that a literal `informationBudget.cannotObserve` denies. */
export type ResolvedArkOrderBudgetLeakFact = {
  file: string;
  line: number;
  kind: string;
};

const ARK_ORDER_GLOB_CACHE_CAP = 512;
const arkOrderGlobCache = new Map<string, RegExp>();

/** XIWRITE-001 `appliesTo` globs use the layer-glob engine (`globToRegExp`). */
export function arkOrderGlobToRegExp(pattern: string): RegExp {
  const cached = arkOrderGlobCache.get(pattern);
  if (cached) return cached;
  const re = globToRegExp(pattern);
  if (arkOrderGlobCache.size >= ARK_ORDER_GLOB_CACHE_CAP) arkOrderGlobCache.clear();
  arkOrderGlobCache.set(pattern, re);
  return re;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function isArkOrderModuleSpecifier(specifier: string): boolean {
  return specifier === 'arkgate/order' || specifier.startsWith('arkgate/order/');
}

/** Remembers the last result: one contract, and one file at a time, ask for the same thing. */
function keepLast<T>(derive: (key: string) => T): (key: string) => T {
  let last: { key: string; value: T } | undefined;
  return (key) => {
    if (last?.key !== key) last = { key, value: derive(key) };
    return last.value;
  };
}

/**
 * Specifiers naming `arkgate/order` in one source text (static import / export-from,
 * `require()`, `import()`). Editor-path twin of the resolved dependency facts the
 * kernel-in-domain sensor reads in CI — syntax only, no layer verdict here.
 */
export function extractArkOrderModuleImportsFromSource(
  file: string,
  content: string,
  options: ArkOrderAstOptions = {}
): ResolvedDependencyFact[] {
  if (!content.includes('arkgate/order')) return [];
  const { bare: source, lineAt } = readSourceText(file, content, options);
  const out: ResolvedDependencyFact[] = [];
  const sideEffects = [...source.matchAll(/\bimport\s+['"]([^'"]+)['"]/g)].map((match) => ({
    keyword: 'import' as const,
    typeOnly: false,
    specifier: match[1]!,
    index: match.index,
  }));
  const statements = [...moduleFromClauses(source), ...sideEffects].sort((a, b) => a.index - b.index);
  for (const { keyword, typeOnly, specifier, index } of statements) {
    if (!isArkOrderModuleSpecifier(specifier)) continue;
    out.push({
      from: file,
      specifier,
      kind: keyword,
      typeOnly,
      line: lineAt(index),
      resolution: 'resolved-external',
    });
  }
  const callRe =
    /\b(require|import)(?:\s*\.\s*(?:defer|source))?\s*\(\s*['"`]([^'"`]+)['"`]\s*[,)]/g;
  let match: RegExpExecArray | null;
  while ((match = callRe.exec(source)) !== null) {
    const specifier = match[2] ?? '';
    if (!isArkOrderModuleSpecifier(specifier)) continue;
    out.push({
      from: file,
      specifier,
      kind: match[1] === 'import' ? 'dynamic-import' : 'require',
      typeOnly: false,
      line: lineAt(match.index),
      resolution: 'resolved-external',
    });
  }
  return out;
}

export function extractArkOrderPlaneCallsFromSource(
  file: string,
  content: string,
  options: ArkOrderAstOptions = {}
): ResolvedArkOrderPlaneCallFact[] {
  if (!content.includes(ARKORDER_PLANE_FACTORY)) return [];
  const { ast, bare, lineAt } = readSourceText(file, content, options);
  const lines: number[] = [];
  if (ast) {
    const { ts, sourceFile } = ast;
    walkTsAst(ts, sourceFile, (node) => {
      if (isCreateOrderPlaneCall(ts, node)) lines.push(tsAstNodeLine(sourceFile, node));
    });
  } else {
    for (const match of bare.matchAll(/(?<![\w$])createOrderPlane(?![\w$])/g)) {
      const isCall = callArgumentsStart(bare, match.index + match[0].length) !== -1;
      const isDeclaration = /\bfunction\s+$/.test(bare.slice(Math.max(0, match.index - 16), match.index));
      if (isCall && !isDeclaration) lines.push(lineAt(match.index));
    }
  }
  return lines.map((line) => ({ file, line, callee: ARKORDER_PLANE_FACTORY }));
}

const PLANE_BINDING_RE =
  /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;\n]+)?=\s*(?:[A-Za-z_$][\w$]*\s*\.\s*)?createOrderPlane\s*(?=[<(])/g;

/**
 * Conventional plane names: `plane`, `orderPlane`, `billingPlane`, … (not the factory).
 * A name alone is never evidence (`clipPlane.set`, `controlPlane.update` are not ArkOrder):
 * it counts only in a file that imports `arkgate/order`, or on a named import from a
 * declared `planeRoots` module.
 */
const CONVENTIONAL_PLANE_NAME_RE = /^(?:plane|[A-Za-z_$][\w$]*Plane)$/;

/** `plane: OrderPlane` — parameters, fields, and variables annotated with the plane type. */
const ORDER_PLANE_ANNOTATION_RE =
  /\b([A-Za-z_$][\w$]*)\s*[?!]?\s*:\s*(?:Readonly\s*<\s*)?OrderPlane\b/g;

const ARKORDER_IMPORT_RE =
  /\bfrom\s+['"]arkgate\/order(?:\/[^'"]*)?['"]|\brequire\s*\(\s*['"]arkgate\/order(?:\/[^'"]*)?['"]|\bimport\s*\(\s*['"]arkgate\/order(?:\/[^'"]*)?['"]/;

const NAMED_IMPORT_RE = /\bimport\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g;

const RELATIVE_EXTENSIONS = ['', '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

/** Receiver-resolution context for the plane-bound extractors. */
export type ArkOrderPlaneReceiverOptions = ArkOrderAstOptions & {
  /** Declared `arkOrder.planeRoots` globs; a named import from one resolves to a plane. */
  planeRoots?: readonly string[];
};

/** Trailing identifier, allowing a non-null `!` and optional-chain `?` before the dot. */
const TRAILING_IDENTIFIER_RE = /([A-Za-z_$][\w$]*)\s*!?\s*\??\s*$/;

/** Leading identifier inside a parenthesized receiver: `x as T`, `<T>x`, `x!`, `x`. */
const WRAPPED_IDENTIFIER_RE =
  /^\s*(?:<[^<>]*>\s*)?([A-Za-z_$][\w$]*)\s*!?\s*(?:\b(?:as|satisfies)\b[\s\S]*)?$/;

/** Identifiers bound to `createOrderPlane(...)` in this file. */
function arkOrderPlaneBindings(source: string): string[] {
  return [...source.matchAll(PLANE_BINDING_RE)].flatMap((match) => match[1] ?? []);
}

function normalizeRelativePath(parts: readonly string[]): string {
  const out: string[] = [];
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (out.length === 0) return '';
      out.pop();
      continue;
    }
    out.push(part);
  }
  return out.join('/');
}

/** Project-relative candidates for a relative specifier (lexical; no tsconfig paths). */
function relativeModuleCandidates(file: string, specifier: string): string[] {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return [];
  const dir = file.replace(/\\/g, '/').split('/').slice(0, -1);
  const base = normalizeRelativePath([...dir, ...specifier.split('/')]);
  if (!base) return [];
  const stem = base.replace(/\.(?:[cm]?js|jsx)$/, '');
  const out = new Set<string>();
  for (const root of [base, stem]) {
    for (const ext of RELATIVE_EXTENSIONS) out.add(`${root}${ext}`);
    for (const ext of RELATIVE_EXTENSIONS.slice(1)) out.add(`${root}/index${ext}`);
  }
  return [...out];
}

function specifierResolvesToPlaneRoot(
  file: string,
  specifier: string,
  planeRoots: readonly string[]
): boolean {
  const candidates = relativeModuleCandidates(file, specifier);
  if (candidates.length === 0) return false;
  return planeRoots.some((pattern) => {
    let re: RegExp;
    try {
      re = arkOrderGlobToRegExp(pattern);
    } catch {
      return false;
    }
    return candidates.some((candidate) => re.test(candidate));
  });
}

/**
 * Literal text that a file must hold (in its source or in its own path, for a relative
 * specifier) to import a module under `pattern`: the last segment without its extension,
 * or the folder of an `index` file. Empty when that segment is itself a wildcard.
 */
function planeRootNeedle(pattern: string): string {
  if (/[?{\\[]/.test(pattern)) return '';
  const parts = pattern.split('/').filter(Boolean);
  const stem = (parts[parts.length - 1] ?? '').replace(/\.(?:[cm]?[jt]sx?)$/i, '');
  const needle = stem === 'index' ? (parts[parts.length - 2] ?? '') : stem;
  return needle.includes('*') ? '' : needle;
}

const planeRootNeedles = keepLast((patterns) => patterns.split('\0').map(planeRootNeedle));

function planeRootImportHint(
  file: string,
  content: string,
  planeRoots: readonly string[]
): boolean {
  return planeRootNeedles(planeRoots.join('\0')).some(
    (needle) => content.includes(needle) || file.includes(needle)
  );
}

/**
 * Identifiers that name an order plane in this file, from direct evidence only:
 * bound to `createOrderPlane(...)`, annotated `: OrderPlane`, or a `plane` / `*Plane`
 * named import from a declared plane root. `isArkOrderFile` reports an `arkgate/order`
 * import, which admits the conventional names file-wide.
 */
function arkOrderPlaneReceivers(
  file: string,
  content: string,
  options: ArkOrderPlaneReceiverOptions = {}
): PlaneReceiverContext {
  const hasOrderPlane = content.includes('OrderPlane');
  const hasFactory = content.includes('createOrderPlane');
  const hasOrderImport = content.includes('arkgate/order');
  const planeRoots = options.planeRoots ?? [];
  const hasPlaneRoots =
    planeRoots.length > 0 &&
    content.includes('import') &&
    content.includes('./') &&
    planeRootImportHint(file, content, planeRoots);
  if (!hasOrderPlane && !hasFactory && !hasOrderImport && !hasPlaneRoots) {
    return { names: new Set(), isArkOrderFile: false };
  }
  const source = readSourceText(file, content, options).bare;
  const names = new Set(hasFactory ? arkOrderPlaneBindings(source) : []);
  if (hasOrderPlane) {
    for (const match of source.matchAll(ORDER_PLANE_ANNOTATION_RE)) {
      if (match[1]) names.add(match[1]);
    }
  }
  if (hasPlaneRoots) {
    for (const match of source.matchAll(NAMED_IMPORT_RE)) {
      if (!specifierResolvesToPlaneRoot(file, match[2] ?? '', planeRoots)) continue;
      for (const element of (match[1] ?? '').split(',')) {
        const parts = element
          .trim()
          .replace(/^type\s+/, '')
          .split(/\s+as\s+/);
        const imported = parts[0]?.trim() ?? '';
        const local = (parts[1] ?? parts[0] ?? '').trim();
        if (!local || !/^[A-Za-z_$][\w$]*$/.test(local)) continue;
        if (CONVENTIONAL_PLANE_NAME_RE.test(imported) || CONVENTIONAL_PLANE_NAME_RE.test(local)) {
          names.add(local);
        }
      }
    }
  }
  names.delete(ARKORDER_PLANE_FACTORY);
  return {
    names,
    isArkOrderFile: hasOrderImport ? ARKORDER_IMPORT_RE.test(source) : false,
  };
}

const KEYWORDS_BEFORE_PAREN = new Set([
  'return', 'await', 'void', 'typeof', 'yield', 'in', 'of', 'case', 'else', 'do', 'throw', 'delete',
]);

/** True when `(` at this point opens call arguments (`f(x).update(`), not a wrapper. */
function isCallBefore(prefix: string): boolean {
  const tail = prefix.replace(/\s+$/, '');
  if (/[)\]]$/.test(tail)) return true;
  const word = /([A-Za-z_$][\w$]*)$/.exec(tail);
  return word !== null && !KEYWORDS_BEFORE_PAREN.has(word[1]!);
}

/**
 * Receiver identifier right before a `.method(` — unwraps `?.`, `!`, and one balanced
 * `( x as T )` / `( x satisfies T )` / `(<T>x)` / `(x)` wrapper (T may itself contain
 * parentheses). `this.plane` yields `plane`.
 */
function receiverBefore(before: string): string | null {
  const trimmed = before.replace(/\s*!?\s*\??\s*$/, '');
  if (!trimmed.endsWith(')')) {
    const match = TRAILING_IDENTIFIER_RE.exec(trimmed);
    return match ? match[1] ?? null : null;
  }
  let depth = 0;
  for (let index = trimmed.length - 1; index >= 0; index -= 1) {
    const ch = trimmed[index];
    if (ch === ')') depth += 1;
    else if (ch === '(') {
      depth -= 1;
      if (depth === 0) {
        if (isCallBefore(trimmed.slice(0, index))) return null;
        const inner = trimmed.slice(index + 1, trimmed.length - 1);
        const match = WRAPPED_IDENTIFIER_RE.exec(inner);
        return match ? match[1] ?? null : null;
      }
    }
  }
  return null;
}

type PlaneReceiverContext = { names: ReadonlySet<string>; isArkOrderFile: boolean };

function isPlaneReceiver(name: string | null, context: PlaneReceiverContext): boolean {
  if (!name || name === ARKORDER_PLANE_FACTORY) return false;
  if (context.names.has(name)) return true;
  return context.isArkOrderFile && CONVENTIONAL_PLANE_NAME_RE.test(name);
}

const GENERIC_UPDATE_METHODS = new Set(['update', 'patch', 'set', 'mutate']);

/**
 * Direct evidence only: `.update|patch|set|mutate(` whose receiver is a plane (see
 * arkOrderPlaneReceivers). EOSF5-001: Map / URLSearchParams / React `order.set` /
 * `prisma.x.update` are not ξ mutation, even inside the plane-root file; nor is
 * `clipPlane.set` / `controlPlane.update` in a file with no ArkOrder evidence.
 */
export function extractArkOrderGenericUpdatesFromSource(
  file: string,
  content: string,
  options: ArkOrderPlaneReceiverOptions = {}
): ResolvedArkOrderGenericUpdateFact[] {
  const context = arkOrderPlaneReceivers(file, content, options);
  if (context.names.size === 0 && !context.isArkOrderFile) return [];
  const { ast, bare, lineAt } = readSourceText(file, content, options);
  const facts: ResolvedArkOrderGenericUpdateFact[] = [];
  if (ast) {
    const { ts, sourceFile } = ast;
    walkTsAst(ts, sourceFile, (node) => {
      if (ts.isCallExpression(node)) {
        const member = tsAstMemberAccess(ts, unwrapTsAstExpression(ts, node.expression));
        if (
          member &&
          GENERIC_UPDATE_METHODS.has(member.name) &&
          isPlaneReceiver(astReceiverIdentifier(ts, member.receiver), context)
        ) {
          facts.push({ file, line: tsAstNodeLine(sourceFile, member.nameNode), method: member.name });
        }
      }
    });
    return facts;
  }
  for (const match of bare.matchAll(/\.\s*(update|patch|set|mutate)(?![\w$])/g)) {
    if (callArgumentsStart(bare, match.index + match[0].length) === -1) continue;
    const before = bare.slice(Math.max(0, match.index - 160), match.index);
    if (!isPlaneReceiver(receiverBefore(before), context)) continue;
    facts.push({ file, line: lineAt(match.index), method: match[1]! });
  }
  return facts;
}

/**
 * Mechanical snake_case / camelCase equivalents of a declared slow key (4.9.4 field
 * feedback): a Drizzle / Prisma client writes the SQL column `seat_holder_person_id`
 * as `seatHolderPersonId`, and the reverse for a camelCase declared key in raw SQL.
 */
function xiKeyAliases(key: string): string[] {
  const camel = key.replace(/[_-]+([a-z0-9])/g, (_match, char: string) => char.toUpperCase());
  const snake = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[-\s]+/g, '_')
    .toLowerCase();
  return [...new Set([key, camel, snake].filter(Boolean))];
}

/** Alias → declared key, and one expression that finds any alias. */
const declaredXiAliases = keepLast((keys) => {
  const aliases = new Map(
    keys
      .split('\0')
      .filter(Boolean)
      .flatMap((key) => xiKeyAliases(key).map((alias): [string, string] => [alias, key]))
  );
  return { aliases, mention: new RegExp([...aliases.keys()].map(escapeRegExp).join('|')) };
});

/**
 * Direct evidence, scoped to real write sites: an object literal passed to an ORM write
 * method (`.set|.values|.update|.create|.upsert|.insert` — including its `data:` payload
 * for Prisma), a mutating `entity.key =` / `this.key =` assignment, or a SQL write column
 * (`INSERT INTO … (<key>)`, `UPDATE … SET <key> =`). Type annotations, `SELECT`
 * projections, `Map.set(k, {key})` read-mappers, and repo `return { key: record.key }`
 * mappers are never evidence (4.9.4 field feedback: 3/3 false positives in a real repo).
 * The declared key matches its snake_case ↔ camelCase aliases.
 */
export function extractArkOrderXiFieldWritesFromSource(
  file: string,
  content: string,
  xiKeys: readonly string[],
  options: ArkOrderAstOptions = {}
): ResolvedArkOrderXiFieldWriteFact[] {
  const { aliases: aliasToDeclared, mention } = declaredXiAliases(xiKeys.join('\0'));
  if (aliasToDeclared.size === 0 || !mention.test(content)) return [];
  const text = readSourceText(file, content, options);
  const source = text.code;
  if (!sourceImportsPersistenceDriverText(source) || !sourceHasPersistenceWrite(source)) return [];
  const facts: ResolvedArkOrderXiFieldWriteFact[] = [];
  const seen = new Set<string>();
  const record = (declared: string, line: number): void => {
    const stamp = `${declared}:${line}`;
    if (seen.has(stamp)) return;
    seen.add(stamp);
    facts.push({ file, line, key: declared });
  };
  if (text.ast) {
    const { ts, sourceFile } = text.ast;
    walkAstWithScope(ts, sourceFile, new Map(), (node, scope) => {
      if (ts.isCallExpression(node) && node.arguments.length > 0) {
        const callee = node.expression;
        const methodName = ts.isPropertyAccessExpression(callee) ? callee.name.text : null;
        if (!methodName || !ORM_WRITE_METHOD_SET.has(methodName)) return;
        const line = tsAstNodeLine(sourceFile, node);
        const literal = resolveObjectLiteral(ts, node.arguments[0]!, scope);
        if (!literal) return;
        for (const key of collectObjectLiteralKeys(ts, literal, scope)) {
          const declared = aliasToDeclared.get(key);
          if (declared) record(declared, line);
        }
        // Prisma writes the payload under `data:`: `{ where, data: { <xiKey> } }`.
        const dataValue = objectPropertyValue(ts, literal, 'data');
        const dataLiteral = dataValue ? resolveObjectLiteral(ts, dataValue, scope) : null;
        if (dataLiteral && dataLiteral !== literal) {
          for (const key of collectObjectLiteralKeys(ts, dataLiteral, scope)) {
            const declared = aliasToDeclared.get(key);
            if (declared) record(declared, line);
          }
        }
        return;
      }
      if (ts.isBinaryExpression(node)) {
        const operator = node.operatorToken?.kind;
        if (operator !== ts.SyntaxKind.EqualsToken) return;
        const left = node.left;
        if (!ts.isPropertyAccessExpression(left)) return;
        const receiver = unwrapTsAstExpression(ts, left.expression);
        const entityish =
          ts.isIdentifier(receiver) ||
          receiver.kind === ts.SyntaxKind.ThisKeyword ||
          (ts.isPropertyAccessExpression(receiver) && ts.isIdentifier(receiver.expression));
        if (!entityish) return;
        const declared = aliasToDeclared.get(left.name.text);
        if (declared) record(declared, tsAstNodeLine(sourceFile, node));
      }
    });
  } else {
    // No TypeScript host: the same write sites, for the literals that stand in the call.
    const recordKeys = (entries: readonly LiteralEntry[], line: number): void => {
      for (const { key } of entries) {
        const declared = aliasToDeclared.get(key);
        if (declared) record(declared, line);
      }
    };
    for (const { open, line } of literalArgumentCalls(text, ORM_WRITE_CALL_RE)) {
      const { entries } = literalEntries(text, open);
      recordKeys(entries, line);
      const data = entries.find(({ key }) => key === 'data');
      if (data && text.bare[data.valueStart] === '{') {
        recordKeys(literalEntries(text, data.valueStart).entries, line);
      }
    }
    for (const match of text.bare.matchAll(/(?<=[\w$]\s*)\.\s*([A-Za-z_$][\w$]*)\s*=(?![=>])/g)) {
      const declared = aliasToDeclared.get(match[1]!);
      if (declared) record(declared, text.lineAt(match.index));
    }
  }
  collectSqlWriteColumnFacts(text, aliasToDeclared, record);
  return facts;
}

const ORM_WRITE_METHODS = ['set', 'values', 'update', 'create', 'upsert', 'insert'];
const ORM_WRITE_METHOD_SET = new Set(ORM_WRITE_METHODS);
const ORM_WRITE_CALL_RE = new RegExp(`\\.\\s*(?:${ORM_WRITE_METHODS.join('|')})(?![\\w$])`, 'g');
const RELEASE_CALL_RE = /\.\s*(?:release|proposeRelease)(?![\w$])/g;

type LiteralCall = { index: number; line: number; open: number };

/** Calls that `method` finds and whose first argument is an object literal; `open` is its `{`. */
function literalArgumentCalls({ bare, lineAt }: SourceText, method: RegExp): LiteralCall[] {
  const calls: LiteralCall[] = [];
  for (const match of bare.matchAll(method)) {
    const paren = callArgumentsStart(bare, match.index + match[0].length);
    if (paren === -1) continue;
    let open = paren + 1;
    while (/\s/.test(bare[open] ?? '')) open += 1;
    if (bare[open] === '{') calls.push({ index: match.index, line: lineAt(match.index), open });
  }
  return calls;
}

type LiteralEntry = { key: string; valueStart: number };

/**
 * Keys of the object literal that opens at `open`, not those of a literal inside it.
 * `incomplete`: a spread, a method or a computed key hides a part of the literal.
 */
function literalEntries(
  { code, bare }: SourceText,
  open: number
): { entries: LiteralEntry[]; incomplete: boolean } {
  const entries: LiteralEntry[] = [];
  let incomplete = false;
  let depth = 0;
  for (let i = open; i < bare.length; i += 1) {
    const ch = bare[i]!;
    if ('{[('.includes(ch)) depth += 1;
    else if ('}])'.includes(ch)) depth -= 1;
    if (depth === 0) break;
    if (depth !== 1 || (i !== open && ch !== ',')) continue;
    ENTRY_KEY_RE.lastIndex = i + 1;
    const match = ENTRY_KEY_RE.exec(code);
    if (match?.[2]) entries.push({ key: match[2], valueStart: ENTRY_KEY_RE.lastIndex });
    else if (!/^\s*\}/.test(bare.slice(i + 1, i + 200))) incomplete = true;
  }
  return { entries, incomplete };
}

/** `key: v`, `'key': v` and shorthand `key`. */
const ENTRY_KEY_RE = /\s*(['"]?)([A-Za-z_$][\w$-]*)\1\s*(?::\s*|(?=[,}]))/y;

const SQL_INSERT_COLUMNS_RE = /\binsert\s+into\s+[\w."'\[\]]+\s*\(([^)]+)\)/gi;
const SQL_UPDATE_SET_RE =
  /\bupdate\s+[\w."'\[\]]+\s+set\s+([^;]{0,400}?)(?:;|\n\s*\n|\bwhere\b|\breturning\b|$)/gi;
const SQL_SET_COLUMN_RE = /(?:^|[(,\s])(["'`]?)([A-Za-z_][\w$]*)\1\s*=/g;

/**
 * SQL write evidence for the raw-SQL path: only INSERT column lists and UPDATE SET
 * left-hand sides — never SELECT, never a type annotation. Runs beside the AST facts;
 * the same declared key dedupes by line.
 */
function collectSqlWriteColumnFacts(
  { code: source, lineAt }: SourceText,
  aliasToDeclared: ReadonlyMap<string, string>,
  record: (declared: string, line: number) => void
): void {
  let match: RegExpExecArray | null;
  SQL_INSERT_COLUMNS_RE.lastIndex = 0;
  while ((match = SQL_INSERT_COLUMNS_RE.exec(source)) !== null) {
    const line = lineAt(match.index);
    for (const column of String(match[1] ?? '').split(',')) {
      const declared = aliasToDeclared.get(column.trim().replace(/["'`[\]]/g, ''));
      if (declared) record(declared, line);
    }
  }
  SQL_UPDATE_SET_RE.lastIndex = 0;
  while ((match = SQL_UPDATE_SET_RE.exec(source)) !== null) {
    const line = lineAt(match.index);
    const setClause = String(match[1] ?? '');
    let columnMatch: RegExpExecArray | null;
    SQL_SET_COLUMN_RE.lastIndex = 0;
    while ((columnMatch = SQL_SET_COLUMN_RE.exec(setClause)) !== null) {
      const declared = aliasToDeclared.get(columnMatch[2] ?? '');
      if (declared) record(declared, line);
    }
  }
}

/**
 * Holder names that read as a Release or ξ store: whole-word `xi` / `release` /
 * `pattern` / `house` / `current`; an `xi` camelCase head (`xiNext`, `xiState`); or a
 * `…Xi` / `…Release` / `…Pattern` camelCase tail (`nextXi`, `currentRelease`).
 * Trade-off (ADR 0013, prefer false negatives): names that only *start* with
 * release/current/pattern (`releaseState`, `currentResidual`, `patternResult`,
 * `releaseDate`) are not evidence, so `this.releaseState = plane.ingest(e)` stays silent.
 */
const INGEST_XI_HOLDER_SOURCE =
  '(?:xi(?:[A-Z][\\w$]*)?|release|pattern|house|current|[A-Za-z_$][\\w$]*?(?:Xi|Release|Pattern))(?![\\w$])';

/**
 * ingest() assigned into a Release / ξ holder (INGEST_XI_HOLDER_SOURCE), as a binding
 * or a property write such as `store.xi =` / `release.xi[k] =` / `this.nextXi =`.
 * Comparisons (`===`) and arrows (`=>`) are not evidence.
 */
export function extractArkOrderIngestWritesXiFromSource(
  file: string,
  content: string,
  options: ArkOrderAstOptions = {}
): ResolvedArkOrderIngestWriteFact[] {
  if (!content.includes('ingest')) return [];
  const { bare: source, lineAt } = readSourceText(file, content, options);
  const facts: ResolvedArkOrderIngestWriteFact[] = [];
  const re = new RegExp(
    `(?:(?<![\\w$])|\\.)${INGEST_XI_HOLDER_SOURCE}(?:\\s*:\\s*[A-Za-z_$][\\w$.<>, |[\\]]*?)?\\s*(?:\\[[^\\]\\n]*\\])?\\s*=(?![=>])\\s*[^\\n;]{0,160}?\\bingest\\s*[(<]`,
    'g'
  );
  let match: RegExpExecArray | null;
  while ((match = re.exec(source)) !== null) {
    facts.push({ file, line: lineAt(match.index) });
  }
  return facts;
}

type AstScope = ReadonlyMap<string, TsAstNode>;

function collectBlockConstScope(
  ts: TsAstLike,
  container: TsAstNode,
  parentScope: AstScope
): AstScope {
  let next: Map<string, TsAstNode> | null = null;
  const bind = (name: string, target: TsAstNode) => {
    if (!next) next = new Map(parentScope);
    next.set(name, target);
  };
  ts.forEachChild(container, (child) => {
    if (ts.isVariableStatement(child)) {
      const isConst = (child.declarationList.flags & ts.NodeFlags.Const) !== 0;
      if (!isConst) return;
      for (const decl of child.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer) {
          bind(decl.name.text, decl.initializer);
        }
      }
      return;
    }
    if (ts.isFunctionDeclaration(child) && child.name && child.body) {
      bind(child.name.text, child);
    }
  });
  return next ?? parentScope;
}

function walkAstWithScope(
  ts: TsAstLike,
  node: TsAstNode,
  scope: AstScope,
  visitor: (current: TsAstNode, activeScope: AstScope) => void
): void {
  /** Scope of each node whose parent was visited. */
  const outer = new Map<TsAstNode, AstScope>([[node, scope]]);
  walkTsAst(ts, node, (current) => {
    const activeScope = collectBlockConstScope(ts, current, outer.get(current)!);
    outer.delete(current);
    visitor(current, activeScope);
    ts.forEachChild(current, (child) => {
      outer.set(child, activeScope);
    });
  });
}

function resolveAstTarget(
  ts: TsAstLike,
  node: TsAstNode,
  scope: AstScope,
  visited = new Set<string>()
): TsAstNode {
  const expr = unwrapTsAstExpression(ts, node);
  if (ts.isIdentifier(expr)) {
    if (visited.has(expr.text)) return expr;
    const bound = scope.get(expr.text);
    if (!bound) return expr;
    const nextVisited = new Set(visited);
    nextVisited.add(expr.text);
    return resolveAstTarget(ts, bound, scope, nextVisited);
  }
  return expr;
}

function resolveObjectLiteral(
  ts: TsAstLike,
  node: TsAstNode,
  scope: AstScope
): TsAstObjectLiteralExpression | null {
  const resolved = resolveAstTarget(ts, node, scope);
  return ts.isObjectLiteralExpression(resolved) ? resolved : null;
}

function resolveArrayLiteral(
  ts: TsAstLike,
  node: TsAstNode,
  scope: AstScope
): TsAstArrayLiteralExpression | null {
  const resolved = resolveAstTarget(ts, node, scope);
  return ts.isArrayLiteralExpression(resolved) ? resolved : null;
}

function astReceiverIdentifier(ts: TsAstLike, expr: TsAstNode): string | null {
  const unwrapped = unwrapTsAstExpression(ts, expr);
  if (ts.isIdentifier(unwrapped)) return unwrapped.text;
  return tsAstMemberAccess(ts, unwrapped)?.name.replace(/^#/, '') ?? null;
}

function objectPropertyValue(
  ts: TsAstLike,
  obj: TsAstObjectLiteralExpression,
  targetKey: string
): TsAstNode | null {
  for (const prop of obj.properties) {
    if (ts.isPropertyAssignment(prop)) {
      if (tsAstPropertyKeyName(ts, prop.name) === targetKey) return prop.initializer;
      continue;
    }
    if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === targetKey) {
      return prop.name;
    }
  }
  return null;
}

function collectObjectLiteralKeys(
  ts: TsAstLike,
  obj: TsAstObjectLiteralExpression,
  scope: AstScope,
  visited = new Set<TsAstNode>()
): string[] {
  if (visited.has(obj)) return [];
  visited.add(obj);
  const keys: string[] = [];
  for (const prop of obj.properties) {
    if (ts.isPropertyAssignment(prop)) {
      const name = tsAstPropertyKeyName(ts, prop.name);
      if (name) keys.push(name);
      continue;
    }
    if (ts.isShorthandPropertyAssignment(prop)) {
      keys.push(prop.name.text);
      continue;
    }
    if (ts.isSpreadAssignment(prop)) {
      const spreadObj = resolveObjectLiteral(ts, prop.expression, scope);
      if (spreadObj) {
        keys.push(...collectObjectLiteralKeys(ts, spreadObj, scope, visited));
      }
    }
  }
  return keys;
}

function collectObjectLiteralKeysDetailed(
  ts: TsAstLike,
  obj: TsAstObjectLiteralExpression,
  scope: AstScope,
  visited = new Set<TsAstNode>()
): { keys: string[]; incomplete: boolean } {
  if (visited.has(obj)) return { keys: [], incomplete: false };
  visited.add(obj);
  const keys = new Set<string>();
  let incomplete = false;
  for (const prop of obj.properties) {
    if (ts.isPropertyAssignment(prop)) {
      const name = tsAstPropertyKeyName(ts, prop.name);
      if (name) keys.add(name);
      else incomplete = true;
      continue;
    }
    if (ts.isShorthandPropertyAssignment(prop)) {
      keys.add(prop.name.text);
      continue;
    }
    if (ts.isSpreadAssignment(prop)) {
      const spreadObj = resolveObjectLiteral(ts, prop.expression, scope);
      if (!spreadObj) {
        incomplete = true;
        continue;
      }
      const nested = collectObjectLiteralKeysDetailed(ts, spreadObj, scope, visited);
      for (const key of nested.keys) keys.add(key);
      if (nested.incomplete) incomplete = true;
      continue;
    }
    incomplete = true;
  }
  return { keys: [...keys], incomplete };
}

function extractArrayStringLiterals(
  ts: TsAstLike,
  node: TsAstNode,
  scope: AstScope,
  visited = new Set<TsAstNode>()
): string[] {
  const arr = resolveArrayLiteral(ts, node, scope);
  if (!arr || visited.has(arr)) return [];
  visited.add(arr);
  const out: string[] = [];
  for (const element of arr.elements) {
    if (ts.isSpreadElement(element)) {
      out.push(...extractArrayStringLiterals(ts, element.expression, scope, visited));
      continue;
    }
    const resolved = resolveAstTarget(ts, element, scope);
    if (ts.isStringLiteral(resolved) || ts.isNoSubstitutionTemplateLiteral(resolved)) {
      if (resolved.text) out.push(resolved.text);
    }
  }
  return out;
}

function walkReleaseCallsAst(
  ts: TsAstLike,
  sourceFile: TsAstSourceFile,
  onRelease: (entry: {
    call: TsAstNode;
    receiverExpr: TsAstNode;
    xiObj: TsAstObjectLiteralExpression;
    scope: AstScope;
  }) => void
): void {
  walkAstWithScope(ts, sourceFile, new Map(), (node, scope) => {
    if (!ts.isCallExpression(node) || node.arguments.length === 0) return;
    if (!ts.isPropertyAccessExpression(node.expression)) return;
    const method = node.expression.name.text;
    if (method !== 'release' && method !== 'proposeRelease') return;
    const xiObj = resolveObjectLiteral(ts, node.arguments[0]!, scope);
    if (!xiObj) return;
    onRelease({ call: node, receiverExpr: node.expression.expression, xiObj, scope });
  });
}

function prepareReleaseCallScan(
  file: string,
  content: string,
  options: ArkOrderPlaneReceiverOptions
): { context: PlaneReceiverContext; ast: { ts: TsAstLike; sourceFile: TsAstSourceFile } | null } | null {
  if (!content.includes('release') && !content.includes('proposeRelease')) return null;
  const context = arkOrderPlaneReceivers(file, content, options);
  if (context.names.size === 0 && !context.isArkOrderFile) return null;
  return { context, ast: readSourceText(file, content, options).ast };
}

/** Count primitive keys in `.release({ ... })` / `.proposeRelease({ ... })` object literals. */
export function extractArkOrderReleaseKeyCountsFromSource(
  file: string,
  content: string,
  options: ArkOrderPlaneReceiverOptions = {}
): ResolvedArkOrderReleaseKeyCountFact[] {
  const prepared = prepareReleaseCallScan(file, content, options);
  if (!prepared) return [];
  const { context, ast } = prepared;
  if (ast) {
    const { ts, sourceFile } = ast;
    const facts: ResolvedArkOrderReleaseKeyCountFact[] = [];
    walkReleaseCallsAst(ts, sourceFile, ({ call, receiverExpr, xiObj, scope }) => {
      if (!isPlaneReceiver(astReceiverIdentifier(ts, receiverExpr), context)) return;
      const { keys, incomplete } = collectObjectLiteralKeysDetailed(ts, xiObj, scope);
      if (keys.length === 0 && !incomplete) return;
      facts.push({
        file,
        line: tsAstNodeLine(sourceFile, call),
        keyCount: keys.length,
        ...(incomplete ? { incomplete: true } : {}),
      });
    });
    return facts;
  }

  const text = readSourceText(file, content, options);
  return planeReleaseLiterals(text, context).flatMap(({ line, open }) => {
    const { entries, incomplete } = literalEntries(text, open);
    const keyCount = new Set(entries.map(({ key }) => key)).size;
    return keyCount === 0
      ? []
      : [{ file, line, keyCount, ...(incomplete ? { incomplete: true } : {}) }];
  });
}

/** `.release({` / `.proposeRelease({` on a plane, from the text. */
function planeReleaseLiterals(text: SourceText, context: PlaneReceiverContext): LiteralCall[] {
  return literalArgumentCalls(text, RELEASE_CALL_RE).filter(({ index }) =>
    isPlaneReceiver(receiverBefore(text.bare.slice(Math.max(0, index - 160), index)), context)
  );
}

/**
 * Freshness keys in the ξ literal (first argument) of `plane.release({...})` /
 * `plane.proposeRelease({...})`. σ (the second argument) may carry freshUntil — that
 * is where freshness belongs. The receiver must be a plane (arkOrderPlaneReceivers), so
 * a lock/lease `release({ ttl })` is never evidence. Shorthand `{ plan, ttl }` counts.
 */
export function extractArkOrderXiTtlKeysFromSource(
  file: string,
  content: string,
  options: ArkOrderPlaneReceiverOptions = {}
): ResolvedArkOrderXiTtlFact[] {
  const prepared = prepareReleaseCallScan(file, content, options);
  if (!prepared) return [];
  const { context, ast } = prepared;
  if (ast) {
    const { ts, sourceFile } = ast;
    const facts: ResolvedArkOrderXiTtlFact[] = [];
    walkReleaseCallsAst(ts, sourceFile, ({ call, receiverExpr, xiObj, scope }) => {
      if (!isPlaneReceiver(astReceiverIdentifier(ts, receiverExpr), context)) return;
      const line = tsAstNodeLine(sourceFile, call);
      const seen = new Set<string>();
      for (const key of collectObjectLiteralKeys(ts, xiObj, scope)) {
        if (!XI_TTL_KEY_RE.test(key) || seen.has(key)) continue;
        seen.add(key);
        facts.push({ file, line, key });
      }
    });
    return facts;
  }

  const text = readSourceText(file, content, options);
  return planeReleaseLiterals(text, context).flatMap(({ line, open }) =>
    literalEntries(text, open)
      .entries.filter(({ key }) => XI_TTL_KEY_RE.test(key))
      .map(({ key }) => ({ file, line, key }))
  );
}

function stringLiterals(body: string): string[] {
  const out: string[] = [];
  const re = /(['"`])([^'"`\n\\]+)\1/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(body)) !== null) {
    if (match[2]) out.push(match[2]);
  }
  return out;
}

function isCreateOrderPlaneCall(ts: TsAstLike, node: TsAstNode): boolean {
  if (!ts.isCallExpression(node)) return false;
  const callee = unwrapTsAstExpression(ts, node.expression);
  if (ts.isIdentifier(callee)) return callee.text === ARKORDER_PLANE_FACTORY;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text === ARKORDER_PLANE_FACTORY;
  return false;
}

/**
 * Direct evidence only: in a file that calls createOrderPlane, a literal
 * `allowedKinds: [...]` entry that a literal `cannotObserve: [...]` denies. Computed
 * or imported arrays stay silent (inference never blocks) — the runtime plane still
 * throws ARKORDER_INFORMATION_BUDGET before such a Release is persisted.
 */
export function extractArkOrderBudgetLeaksFromSource(
  file: string,
  content: string,
  options: ArkOrderAstOptions = {}
): ResolvedArkOrderBudgetLeakFact[] {
  if (!content.includes('createOrderPlane') || !content.includes('cannotObserve')) return [];
  const ast = readSourceText(file, content, options).ast;
  if (ast) {
    const { ts, sourceFile } = ast;
    const facts: ResolvedArkOrderBudgetLeakFact[] = [];
    const seen = new Set<string>();
    walkAstWithScope(ts, sourceFile, new Map(), (node, scope) => {
      if (!isCreateOrderPlaneCall(ts, node) || !ts.isCallExpression(node)) return;
      if (node.arguments.length === 0) return;
      const planeOpts = resolveObjectLiteral(ts, node.arguments[0]!, scope);
      if (!planeOpts) return;
      const budgetExpr = objectPropertyValue(ts, planeOpts, 'informationBudget');
      if (!budgetExpr) return;
      const budgetObj = resolveObjectLiteral(ts, budgetExpr, scope);
      if (!budgetObj) return;
      const cannotObserveExpr = objectPropertyValue(ts, budgetObj, 'cannotObserve');
      if (!cannotObserveExpr) return;
      const denied = new Set(extractArrayStringLiterals(ts, cannotObserveExpr, scope));
      if (denied.size === 0) return;
      const projectorExpr = objectPropertyValue(ts, planeOpts, 'projector');
      if (!projectorExpr) return;
      const projectorNode = resolveAstTarget(ts, projectorExpr, scope);
      walkAstWithScope(ts, projectorNode, scope, (inner, innerScope) => {
        let allowedExpr: TsAstNode | null = null;
        if (ts.isPropertyAssignment(inner) && tsAstPropertyKeyName(ts, inner.name) === 'allowedKinds') {
          allowedExpr = inner.initializer;
        } else if (ts.isShorthandPropertyAssignment(inner) && inner.name.text === 'allowedKinds') {
          allowedExpr = inner.name;
        }
        if (!allowedExpr) return;
        const line = tsAstNodeLine(sourceFile, inner);
        for (const kind of extractArrayStringLiterals(ts, allowedExpr, innerScope)) {
          if (!denied.has(kind)) continue;
          const stamp = `${line}:${kind}`;
          if (seen.has(stamp)) continue;
          seen.add(stamp);
          facts.push({ file, line, kind });
        }
      });
    });
    return facts;
  }

  const { code: source, bare, lineAt } = readSourceText(file, content, options);
  if (!/\bcreateOrderPlane\b/.test(bare)) return [];
  const denied = new Set<string>();
  const deniedRe = /\bcannotObserve\s*:\s*\[([^\]]*)\]/g;
  let match: RegExpExecArray | null;
  while ((match = deniedRe.exec(source)) !== null) {
    if (bare[match.index] !== source[match.index]) continue;
    for (const kind of stringLiterals(match[1] ?? '')) denied.add(kind);
  }
  if (denied.size === 0) return [];
  const facts: ResolvedArkOrderBudgetLeakFact[] = [];
  const seen = new Set<string>();
  const allowedRe = /\ballowedKinds\s*:\s*\[([^\]]*)\]/g;
  while ((match = allowedRe.exec(source)) !== null) {
    if (bare[match.index] !== source[match.index]) continue;
    const line = lineAt(match.index);
    for (const kind of stringLiterals(match[1] ?? '')) {
      if (!denied.has(kind)) continue;
      const stamp = `${line}:${kind}`;
      if (seen.has(stamp)) continue;
      seen.add(stamp);
      facts.push({ file, line, kind });
    }
  }
  return facts;
}
