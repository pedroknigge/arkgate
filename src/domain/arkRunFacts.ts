/**
 * ArkRun resolver-fact extraction (ADR 0022 / RN03).
 *
 * Syntax evidence only — no verdicts, scores, or sensors. Calls, constructions and
 * declaration lists come from the syntax tree when the caller supplies a TypeScript host,
 * and from the text without one. The receiver trace always reads the text (`bare`:
 * comments and string content blanked).
 */
import type {
  ResolvedArkRunDeclarationFact,
  ResolvedArkRunKernelCallFact,
  ResolvedArkRunKernelCallKind,
  ResolvedArkRunManagedNewFact,
  ResolvedDependencyFact,
} from './resolvedCandidateFactsTypes';
import {
  DEFAULT_INTENT_PREFIXES,
  effectiveIntentPrefixes,
  isAssignmentOperator,
  looksLikeArkIntent,
  tsAstMemberAccess,
  tsAstNodeLine,
  tsAstPropertyKeyName,
  tsAstStringText,
  unwrapTsAstExpression,
  walkTsAst,
  type TsAstLike,
  type TsAstNode,
  type TsAstSourceFile,
} from './sourcePolicy';
import {
  callArgumentsStart,
  moduleFromClauses,
  readSourceText,
  type SourceAstOptions,
  type SourceText,
} from './sourceText';

/** Closed factory names from ADR 0022 `arkrun-missing-root`. */
export const ARKRUN_KERNEL_FACTORY_CALLEES = [
  'createArkKernel',
  'createStrictArkKernel',
  'createLenientArkKernel',
  'createArkKernelFromConfig',
  'createStrictArkKernelFromConfig',
  'createLenientArkKernelFromConfig',
] as const;

/**
 * NestJS adapter factory sites: `ArkModule.forRoot()` / `ArkModule.forRootAsync()`
 * count as a kernel factory only when `ArkModule` is imported from a kernel module
 * (`arkgate/nestjs`). A bare `.forRoot(` on any other receiver never counts.
 */
const ARKRUN_NEST_KERNEL_MODULE = 'ArkModule';
const ARKRUN_NEST_FACTORY_METHODS = ['forRoot', 'forRootAsync'] as const;

/**
 * Kernel types whose annotated bindings (`ark: ArkKernel`, constructor-injected
 * `private readonly ark: ArkKernel`) are traced as kernel receivers when the type
 * is imported from a kernel module.
 */
const ARKRUN_KERNEL_RECEIVER_TYPES = [
  'ArkKernel',
  'EventBus',
  'EventPublisher',
  'ArkRunPublisher',
] as const;

/** Kernel members that still reach the kernel's interaction API (`ark.eventBus.publish`). */
const KERNEL_TRANSIT_MEMBERS = new Set(['eventBus']);
/** Members whose value is a kernel-bound interaction object (`const pub = ark.publisher(..)`). */
const KERNEL_DERIVED_MEMBERS = new Set(['publisher', 'eventBus']);
const NEST_FACTORY_METHODS = new Set<string>(ARKRUN_NEST_FACTORY_METHODS);
const RECEIVER_TYPES = new Set<string>(ARKRUN_KERNEL_RECEIVER_TYPES);

/** Closed interaction callees from ADR 0022 undeclared-emit/handle/depend. */
export const ARKRUN_KERNEL_INTERACTION_CALLEES = [
  'publisher',
  'publish',
  'raise',
  'raiseAsync',
  'send',
  'sendTo',
  'subscribe',
  'registerHandler',
  'resolve',
  'resolveSingleton',
] as const;

const FACTORY_CALLEES = new Set<string>(ARKRUN_KERNEL_FACTORY_CALLEES);

const BUILTIN_CTORS = new Set([
  'AggregateError',
  'Array',
  'ArrayBuffer',
  'BigInt64Array',
  'BigUint64Array',
  'Boolean',
  'DataView',
  'Date',
  'Error',
  'EvalError',
  'FinalizationRegistry',
  'Float32Array',
  'Float64Array',
  'Function',
  'Int8Array',
  'Int16Array',
  'Int32Array',
  'Map',
  'Number',
  'Object',
  'Promise',
  'Proxy',
  'RangeError',
  'ReferenceError',
  'RegExp',
  'Set',
  'SharedArrayBuffer',
  'String',
  'Symbol',
  'SyntaxError',
  'TypeError',
  'URIError',
  'Uint8Array',
  'Uint8ClampedArray',
  'Uint16Array',
  'Uint32Array',
  'WeakMap',
  'WeakRef',
  'WeakSet',
]);

/** Receivers whose `.resolve`/`.publish` are ambient, not kernel APIs. */
const SKIP_INTERACTION_RECEIVERS = new Set([
  'Array',
  'Atomics',
  'Buffer',
  'JSON',
  'Math',
  'Number',
  'Object',
  'Promise',
  'Reflect',
  'String',
  'console',
  'fs',
  'path',
  'url',
  'util',
]);

export function isArkRunKernelModuleSpecifier(specifier: string): boolean {
  return (
    specifier === '@arkgate/runtime' ||
    specifier.startsWith('@arkgate/runtime/') ||
    specifier === 'arkgate/runtime' ||
    specifier.startsWith('arkgate/runtime/') ||
    // NestJS adapter re-exports the kernel (ArkModule, InjectArk, ArkKernel).
    specifier === 'arkgate/nestjs' ||
    specifier.startsWith('arkgate/nestjs/')
  );
}

function stripScriptExtension(path: string): string {
  return path.replace(/\.(?:[cm]?[jt]sx?)$/i, '');
}

function joinRelative(fromFile: string, specifier: string): string {
  const parts = fromFile.replace(/\\/g, '/').split('/');
  parts.pop();
  for (const piece of specifier.split('/')) {
    if (piece === '' || piece === '.') continue;
    if (piece === '..') parts.pop();
    else parts.push(piece);
  }
  return parts.join('/');
}

/**
 * Pure predicate: does a relative `specifier` imported from `fromFile` point at
 * one of the ArkRun kernel/composition roots? Identifiers imported from such a
 * module are traced as kernel receivers (an `ark` binding imported from a relative `../main`).
 */
export function createArkRunKernelRootSpecifierMatcher(
  fromFile: string,
  roots: readonly string[]
): (specifier: string) => boolean {
  return (specifier) => {
    if (!specifier.startsWith('.')) return false;
    const target = stripScriptExtension(joinRelative(fromFile, specifier));
    return roots.some((root) => {
      const pattern = root.replace(/\\/g, '/');
      const star = pattern.indexOf('*');
      if (star >= 0) {
        const prefix = pattern.slice(0, star).replace(/\/$/, '');
        return prefix.length > 0 && (target === prefix || target.startsWith(`${prefix}/`));
      }
      const exact = stripScriptExtension(pattern);
      return exact === target || exact === `${target}/index`;
    });
  };
}

/**
 * Closed broker / queue / emitter specifiers for `arkrun-transport-bypass`
 * (ADR 0022 D4). Exact entry or package-root subpath only — never substring.
 */
export const ARKRUN_TRANSPORT_BYPASS_SPECIFIERS = [
  'events',
  'node:events',
  'eventemitter2',
  'eventemitter3',
  'emittery',
  'kafkajs',
  'kafka-node',
  'amqplib',
  'amqp',
  'bull',
  'bullmq',
  'mqtt',
  'nats',
  '@aws-sdk/client-sqs',
  '@aws-sdk/client-sns',
  '@aws-sdk/client-eventbridge',
  '@google-cloud/pubsub',
  '@azure/service-bus',
] as const;

const TRANSPORT_BYPASS = new Set<string>(ARKRUN_TRANSPORT_BYPASS_SPECIFIERS);

export function isArkRunTransportBypassSpecifier(specifier: string): boolean {
  if (!specifier || specifier.startsWith('.') || specifier.startsWith('/')) return false;
  if (TRANSPORT_BYPASS.has(specifier)) return true;
  const first = specifier.indexOf('/');
  if (first < 0) return false;
  const root = specifier.slice(0, first);
  if (TRANSPORT_BYPASS.has(root)) return true;
  const second = specifier.indexOf('/', first + 1);
  if (second < 0) return false;
  return TRANSPORT_BYPASS.has(specifier.slice(0, second));
}

export function arkRunKernelCallKind(callee: string): ResolvedArkRunKernelCallKind | undefined {
  if (FACTORY_CALLEES.has(callee)) return 'factory';
  switch (callee) {
    case 'publisher':
      return 'publisher';
    case 'publish':
      return 'publish';
    case 'raise':
    case 'raiseAsync':
      return 'raise';
    case 'send':
    case 'sendTo':
      return 'send';
    case 'subscribe':
      return 'subscribe';
    case 'registerHandler':
      return 'register-handler';
    case 'resolve':
      return 'resolve';
    case 'resolveSingleton':
      return 'resolve-singleton';
    default:
      return undefined;
  }
}

/** A closed string, or a template without `${`; group 2 is its text. */
const STRING_LITERAL_SOURCE = '([\'"`])((?:\\\\.|(?!\\$\\{)[^\\\\])*?)\\1';
const FIRST_STRING_ARG_RE = new RegExp(`^\\s*${STRING_LITERAL_SOURCE}`);

function firstStringLiteralArg(code: string, argumentsStart: number): string | undefined {
  return FIRST_STRING_ARG_RE.exec(code.slice(argumentsStart))?.[2] || undefined;
}

/** `function name(` / `class Name(`: a declaration, not a call. The window keeps the test short. */
function isDeclarationName(content: string, index: number): boolean {
  return (
    /\bfunction\s+$/.test(content.slice(Math.max(0, index - 16), index)) ||
    /\bclass\s+$/.test(content.slice(Math.max(0, index - 13), index))
  );
}

type KernelImportBindings = {
  named: Map<string, string>;
  namespaces: Set<string>;
};

function parseValueImportClause(
  content: string,
  onClause: (clause: string, specifier: string) => void
): void {
  for (const { typeOnly, clause, specifier } of moduleFromClauses(content)) {
    if (!typeOnly) onClause(clause, specifier);
  }
}

/** Host options for a source that comes without a facts row: `file` picks the TSX grammar. */
type NamedSourceOptions = SourceAstOptions & { file?: string };

/** Value `import`/`export … from` clauses. Callers pass raw source. */
export function forEachArkRunValueImportClause(
  content: string,
  onClause: (clause: string, specifier: string) => void,
  options: NamedSourceOptions = {}
): void {
  parseValueImportClause(readSourceText(options.file ?? '', content, options).bare, onClause);
}

/**
 * Lexical import/export-from and require/import() specifier edges for the
 * editor / snippet envelope. Resolution stays unresolved-external — sensors
 * only need the specifier and from-file.
 */
export function extractArkRunValueImportDependenciesFromSource(
  file: string,
  content: string,
  options: SourceAstOptions = {}
): ResolvedDependencyFact[] {
  const text = readSourceText(file, content, options);
  const source = text.bare;
  const out: ResolvedDependencyFact[] = [];
  for (const { keyword, typeOnly, specifier, index } of moduleFromClauses(source)) {
    out.push({
      from: file,
      specifier,
      kind: keyword,
      typeOnly,
      line: text.lineAt(index),
      resolution: 'resolved-external',
    });
  }
  const callRe = /\b(?:require|import(?:\s*\.\s*(?:defer|source))?)\s*\(\s*(['"`])([^'"`]+)\1\s*[,)]/g;
  for (const match of source.matchAll(callRe)) {
    const specifier = match[2] ?? '';
    if (!specifier) continue;
    const kind = match[0]?.startsWith('import') ? 'dynamic-import' : 'require';
    out.push({
      from: file,
      specifier,
      kind,
      typeOnly: false,
      line: text.lineAt(match.index),
      resolution: 'resolved-external',
    });
  }
  return out;
}

/**
 * Value bindings of a braced import list (`{ A, B as C }`): local name plus the
 * imported (original) name. Inline `type` specifiers are skipped.
 */
function bracedValueImportBindings(clause: string): Array<{ local: string; original: string }> {
  const braced = /\{([^}]*)\}/.exec(clause);
  if (!braced?.[1]) return [];
  const out: Array<{ local: string; original: string }> = [];
  for (const part of braced[1].split(',')) {
    const piece = part.trim();
    if (!piece || piece.startsWith('type ')) continue;
    const alias = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(piece);
    const local = alias?.[2] ?? /^([A-Za-z_$][\w$]*)$/.exec(piece)?.[1];
    const original = alias?.[1] ?? local;
    if (local && original) out.push({ local, original });
  }
  return out;
}

/**
 * PascalCase bindings from value import clauses (snippet admitted constructors): named
 * imports, and the members a namespace import constructs (`new billing.Invoice()`).
 * `isProjectModule` keeps out names that belong to a package. Without it, a namespace
 * counts only when its specifier is relative.
 */
export function extractArkRunImportedConstructorNamesFromSource(
  content: string,
  options: NamedSourceOptions = {},
  isProjectModule?: (specifier: string) => boolean
): string[] {
  const names: string[] = [];
  const collect = (clause: string, specifier: string) => {
    if (isProjectModule && !isProjectModule(specifier)) return;
    for (const { local, original } of bracedValueImportBindings(clause)) {
      if (/^[A-Z]/.test(original)) names.push(local, original);
    }
    const namespace = /\*\s+as\s+([\w$]+)/.exec(clause)?.[1];
    if (!namespace || !(isProjectModule || specifier.startsWith('.'))) return;
    const members = new RegExp(
      `\\bnew\\s+${namespace.replace(/[$\\]/g, '\\$&')}\\s*\\.\\s*([A-Z]\\w*)`,
      'g'
    );
    for (const [, member] of content.matchAll(members)) names.push(member!);
  };
  forEachArkRunValueImportClause(content, collect, options);
  return uniqueSorted(names);
}

function collectKernelImportBindings(content: string): KernelImportBindings {
  const named = new Map<string, string>();
  const namespaces = new Set<string>();
  parseValueImportClause(content, (clause, specifier) => {
    if (!isArkRunKernelModuleSpecifier(specifier)) return;
    const namespace = /\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(clause);
    if (namespace?.[1]) namespaces.add(namespace[1]);
    const defaultIdent = /^([A-Za-z_$][\w$]*)\s*(?:,|$)/.exec(clause.trim());
    if (defaultIdent?.[1]) named.set(defaultIdent[1], defaultIdent[1]);
    for (const { local, original } of bracedValueImportBindings(clause)) {
      named.set(local, original);
    }
  });
  return { named, namespaces };
}

function collectImportedConstructors(
  content: string,
  admitted: ReadonlySet<string>
): Set<string> {
  const out = new Set(admitted);
  parseValueImportClause(content, (clause, specifier) => {
    for (const { local, original } of bracedValueImportBindings(clause)) {
      if (!/^[A-Z]/.test(original)) continue;
      if (isArkRunKernelModuleSpecifier(specifier) || admitted.has(original) || admitted.has(local)) {
        out.add(local);
        out.add(original);
      }
    }
  });
  return out;
}

function importedFromForName(content: string, localName: string): string | undefined {
  let found: string | undefined;
  const named = new RegExp(`(?<![\\w$])${localName.replace(/[$\\]/g, '\\$&')}(?![\\w$])`);
  parseValueImportClause(content, (clause, specifier) => {
    if (!found && named.test(clause)) found = specifier;
  });
  return found;
}

/** Locals of kernel receiver types imported (value or type-only) from a kernel module. */
function collectKernelTypeNames(source: string): Set<string> {
  const out = new Set<string>();
  for (const { keyword, clause, specifier } of moduleFromClauses(source)) {
    if (keyword !== 'import' || !isArkRunKernelModuleSpecifier(specifier)) continue;
    const braced = /\{([^}]*)\}/.exec(clause);
    if (!braced?.[1]) continue;
    for (const part of braced[1].split(',')) {
      const piece = part.trim().replace(/^type\s+/, '');
      const alias = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(piece);
      const original = alias?.[1] ?? piece;
      const local = alias?.[2] ?? piece;
      if (RECEIVER_TYPES.has(original)) out.add(local);
    }
  }
  return out;
}

type KernelReceiverTrace = {
  /** Local identifiers bound to the kernel or a kernel interaction object. */
  receivers: Set<string>;
  /** Destructured interaction functions: local name → member (`const { send: emit } = ark`). */
  calleeBindings: Map<string, string>;
  /**
   * Namespace imports of a kernel root module (`import * as main from '../main'`).
   * One member hop (`main.ark`) is the same binding a named import would give.
   */
  rootNamespaces: Set<string>;
};

function isFactoryCalleeExpression(expression: string, bindings: KernelImportBindings): boolean {
  const parts = expression.split('.');
  if (parts.length === 2) {
    return bindings.namespaces.has(parts[0]!) && FACTORY_CALLEES.has(parts[1]!);
  }
  if (parts.length !== 1) return false;
  const original = bindings.named.get(parts[0]!);
  return original !== undefined && FACTORY_CALLEES.has(original);
}

function addRootModuleImports(
  source: string,
  isKernelRootSpecifier: (specifier: string) => boolean,
  receivers: Set<string>,
  rootNamespaces?: Set<string>
): void {
  parseValueImportClause(source, (clause, specifier) => {
    if (!isKernelRootSpecifier(specifier)) return;
    const namespace = /\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(clause);
    if (namespace?.[1]) {
      receivers.add(namespace[1]);
      rootNamespaces?.add(namespace[1]);
    }
    const defaultIdent = /^([A-Za-z_$][\w$]*)\s*(?:,|$)/.exec(clause.trim());
    if (defaultIdent?.[1]) receivers.add(defaultIdent[1]);
    const braced = /\{([^}]*)\}/.exec(clause);
    for (const part of braced?.[1]?.split(',') ?? []) {
      const piece = part.trim();
      if (!piece || piece.startsWith('type ')) continue;
      const local = /([A-Za-z_$][\w$]*)$/.exec(piece)?.[1];
      if (local) receivers.add(local);
    }
  });
}

/**
 * Derived bindings to a fixpoint: `const pub = ark.publisher(..)`, `{ eventBus, send } = ark`.
 * A type annotation is read up to a cap: in a file without `;`, the next `=` can be far away.
 */
function addDerivedReceivers(source: string, trace: KernelReceiverTrace): void {
  const { receivers, calleeBindings } = trace;
  const derived =
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]{1,4096})?=\s*(?:await\s+)?(?:this\s*\.\s*)?([A-Za-z_$][\w$]*)\s*\.\s*([A-Za-z_$][\w$]*)\b/g;
  const destructured =
    /\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*(?:this\s*\.\s*)?([A-Za-z_$][\w$]*)\s*[;\n)]/g;
  // Plain aliasing: `const kernel = ark;`, `this.kernel = ark;`, `kernel = this.ark;`.
  const aliased =
    /(?:\b(?:const|let|var)\s+|\bthis\s*\.\s*|(?:^|[;{}\n])\s*)([A-Za-z_$][\w$]*)\s*(?::[^=;]{1,4096})?(?<![=!<>])=(?![=>])\s*(?:this\s*\.\s*)?([A-Za-z_$][\w$]*)\s*(?:as\s+[A-Za-z_$][\w$.<>]*\s*)?(?=[;\n,)])/g;
  // `kernel: typeof ark` (parameters, fields) — the binding has the kernel's type.
  const typeofBound = /(?<![\w$])([A-Za-z_$][\w$]*)\s*(?:\?\s*)?:\s*typeof\s+([A-Za-z_$][\w$]*)\b/g;
  let match: RegExpExecArray | null;
  for (let changed = true; changed; ) {
    changed = false;
    for (const re of [aliased, typeofBound]) {
      re.lastIndex = 0;
      while ((match = re.exec(source)) !== null) {
        if (!receivers.has(match[2]!) || receivers.has(match[1]!)) continue;
        receivers.add(match[1]!);
        changed = true;
      }
    }
    derived.lastIndex = 0;
    while ((match = derived.exec(source)) !== null) {
      if (!receivers.has(match[2]!)) continue;
      // `const k = main.ark` on a root namespace is a named-import equivalent.
      if (!KERNEL_DERIVED_MEMBERS.has(match[3]!) && !trace.rootNamespaces.has(match[2]!)) {
        continue;
      }
      if (receivers.has(match[1]!)) continue;
      receivers.add(match[1]!);
      changed = true;
    }
    destructured.lastIndex = 0;
    while ((match = destructured.exec(source)) !== null) {
      if (!receivers.has(match[2]!)) continue;
      for (const part of match[1]!.split(',')) {
        const pair = /^\s*([A-Za-z_$][\w$]*)\s*(?::\s*([A-Za-z_$][\w$]*))?\s*$/.exec(part);
        if (!pair) continue;
        const member = pair[1]!;
        const local = pair[2] ?? member;
        if (KERNEL_TRANSIT_MEMBERS.has(member)) {
          if (receivers.has(local)) continue;
          receivers.add(local);
          changed = true;
        } else if (arkRunKernelCallKind(member) && !FACTORY_CALLEES.has(member)) {
          calleeBindings.set(local, member);
        }
      }
    }
  }
}

/**
 * Deterministic kernel-receiver trace (ADR 0022 D1): a non-factory interaction is
 * a kernel call only when its receiver provably reaches the kernel. Matching on a
 * method name alone (`res.send`, `require.resolve`, `subject.subscribe`) is not
 * evidence.
 */
function traceKernelReceivers(
  bare: string,
  bindings: KernelImportBindings,
  isKernelRootSpecifier: ((specifier: string) => boolean) | undefined
): KernelReceiverTrace {
  // A blanked template or comment is a long run of spaces and line breaks. One of each is enough.
  const source = bare.replace(/\s+/g, (space) => (space.includes('\n') ? '\n' : ' '));
  const trace: KernelReceiverTrace = {
    receivers: new Set(),
    calleeBindings: new Map(),
    rootNamespaces: new Set(),
  };
  if (isKernelRootSpecifier) {
    addRootModuleImports(source, isKernelRootSpecifier, trace.receivers, trace.rootNamespaces);
  }
  const factoryBound =
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]{1,4096})?=\s*(?:await\s+)?((?:[A-Za-z_$][\w$]*\s*\.\s*)?[A-Za-z_$][\w$]*)\s*(?=[<(])/g;
  let match: RegExpExecArray | null;
  while ((match = factoryBound.exec(source)) !== null) {
    if (isFactoryCalleeExpression(match[2]!.replace(/\s+/g, ''), bindings)) {
      trace.receivers.add(match[1]!);
    }
  }
  const typeNames = collectKernelTypeNames(source);
  if (typeNames.size > 0) {
    const annotated = /(?<![\w$])([A-Za-z_$][\w$]*)\s*(?:\?\s*)?:\s*(?:Readonly\s*<\s*)?([A-Za-z_$][\w$]*)\b/g;
    while ((match = annotated.exec(source)) !== null) {
      if (typeNames.has(match[2]!)) trace.receivers.add(match[1]!);
    }
  }
  addDerivedReceivers(source, trace);
  return trace;
}

/** Index of the `(` matching the `)` at `closeIndex`, or -1. */
function matchingOpenParen(source: string, closeIndex: number): number {
  let depth = 0;
  for (let i = closeIndex; i >= 0; i -= 1) {
    const ch = source[i];
    if (ch === ')') depth += 1;
    else if (ch === '(') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

type ReceiverChain = { parts: string[]; viaPublisherCall: boolean };

function chainParts(text: string): string[] {
  const parts = text
    .split('.')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return parts[0] === 'this' ? parts.slice(1) : parts;
}

/**
 * Member chain before a call (`this.ark.eventBus.publish(` → [ark, eventBus]).
 * A chained `ark.publisher('S').send(..)` yields the `publisher` call's chain.
 */
function receiverChainBefore(source: string, index: number): ReceiverChain | undefined {
  const head = source.slice(Math.max(0, index - 400), index);
  // Both shapes below end with a dot, and a member chain holds only these characters.
  let end = head.length;
  while (end > 0 && /\s/.test(head[end - 1]!)) end -= 1;
  if (head[end - 1] !== '.') return undefined;
  let start = end;
  while (start > 0 && /[\w$\s?.]/.test(head[start - 1]!)) start -= 1;
  const dotted = /((?:[A-Za-z_$][\w$]*\s*\??\.\s*)+)$/.exec(head.slice(start));
  if (dotted?.[1]) {
    const before = head.slice(0, head.length - dotted[1].length);
    // `a[0].send(` / `fn().send(`: the chain root is not a plain identifier.
    if (/[)\]]\s*$/.test(before) || /\.\s*$/.test(before)) {
      return { parts: ['<expr>'], viaPublisherCall: false };
    }
    return { parts: chainParts(dotted[1].replace(/\?/g, '')), viaPublisherCall: false };
  }
  const chained = /\)\s*\??\.\s*$/.exec(head);
  if (!chained) return undefined;
  const closeIndex = index - head.length + chained.index;
  const openIndex = matchingOpenParen(source, closeIndex);
  if (openIndex < 0) return { parts: ['<expr>'], viaPublisherCall: false };
  const calleeHead = source.slice(Math.max(0, openIndex - 400), openIndex);
  const callee = /((?:[A-Za-z_$][\w$]*\s*\??\.\s*)+)publisher\s*(?:<[^>]*>)?\s*$/.exec(calleeHead);
  if (!callee?.[1]) return { parts: ['<expr>'], viaPublisherCall: false };
  return { parts: chainParts(callee[1].replace(/\?/g, '')), viaPublisherCall: true };
}

function chainReachesKernel(
  chain: ReceiverChain,
  bindings: KernelImportBindings,
  trace: KernelReceiverTrace
): boolean {
  const [root, ...rest] = chain.parts;
  if (!root) return false;
  if (rest.length === 0 && bindings.namespaces.has(root)) return true;
  // Backstop: ambient receivers are never the kernel, even if shadowed by a trace.
  if (SKIP_INTERACTION_RECEIVERS.has(root) || !trace.receivers.has(root)) return false;
  // `main.ark.publisher(..)`: the first hop off a root namespace is an exported
  // binding of the composition root — the same receiver `import { ark }` traces.
  const transit = trace.rootNamespaces.has(root) ? rest.slice(1) : rest;
  return transit.every((member) => KERNEL_TRANSIT_MEMBERS.has(member));
}

/** `const id = 'Name'`, `const id = define('Name')` or `const id = define(N_CONST)`, in source order. */
type NameBinding = { id: string; literal?: string; constant?: string; defined: boolean };

const INTENT_DEFINERS = new Set(['define', 'defineIntent']);

function nameBindingsFromTree(ts: TsAstLike, root: TsAstNode): NameBinding[] {
  const out: NameBinding[] = [];
  walkTsAst(ts, root, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const id = node.name.text;
      const value = unwrapTsAstExpression(ts, node.initializer);
      const literal = tsAstStringText(ts, value);
      if (literal !== undefined) out.push({ id, literal, defined: false });
      else if (ts.isCallExpression(value)) {
        const callee = unwrapTsAstExpression(ts, value.expression);
        const name = ts.isIdentifier(callee) ? callee.text : tsAstMemberAccess(ts, callee)?.name;
        const argument = value.arguments[0] && unwrapTsAstExpression(ts, value.arguments[0]);
        if (argument && INTENT_DEFINERS.has(name ?? '')) {
          out.push({
            id,
            literal: tsAstStringText(ts, argument),
            ...(ts.isIdentifier(argument) ? { constant: argument.text } : {}),
            defined: true,
          });
        }
      }
    }
  });
  return out;
}

const NAME_BINDING_RE =
  /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]{1,4096})?=\s*(?=['"`]|((?:[A-Za-z_$][\w$]*\s*\.\s*)*(?:define|defineIntent)\b))/g;

function nameBindingsFromText({ code, bare }: SourceText): NameBinding[] {
  const out: NameBinding[] = [];
  for (const match of bare.matchAll(NAME_BINDING_RE)) {
    const id = match[1]!;
    const valueStart = match.index + match[0].length;
    if (match[2] === undefined) {
      out.push({ id, literal: firstStringLiteralArg(code, valueStart), defined: false });
      continue;
    }
    const open = callArgumentsStart(bare, valueStart + match[2].length);
    if (open === -1) continue;
    out.push({
      id,
      literal: firstStringLiteralArg(code, open + 1),
      constant: firstIdentifierArg(code, open + 1),
      defined: true,
    });
  }
  return out;
}

/**
 * Same-file intent names: `const X = ark.registry.define('N')` / `defineIntent('N')`,
 * `define(N_CONST)`, and `const N = 'Name'` constants (ADR 0023 D2: define names
 * count as call-site names). Imported creators stay unresolved (honest partial).
 */
function collectDefinedIntentNames(text: SourceText): Map<string, string> {
  // Not scope-aware: an identifier bound to two different names anywhere in the
  // file is ambiguous (a function-local shadow could differ), so it resolves to
  // nothing and the call stays an honest partial instead of a false green.
  const bindings = text.ast
    ? nameBindingsFromTree(text.ast.ts, text.ast.sourceFile)
    : nameBindingsFromText(text);
  const ambiguous = new Set<string>();
  const bind = (map: Map<string, string>, id: string, name: string) => {
    const prior = map.get(id);
    if (prior !== undefined && prior !== name) ambiguous.add(id);
    else map.set(id, name);
  };
  const constants = new Map<string, string>();
  for (const { id, literal, defined } of bindings) {
    if (!defined && literal) bind(constants, id, literal);
  }
  for (const id of ambiguous) constants.delete(id);
  const names = new Map<string, string>(constants);
  for (const { id, literal, constant, defined } of bindings) {
    if (!defined) continue;
    const name = literal || (constant ? constants.get(constant) : undefined);
    if (name) bind(names, id, name);
    else if (ambiguous.has(constant ?? '') || names.has(id)) ambiguous.add(id);
  }
  for (const id of ambiguous) names.delete(id);
  return names;
}

function firstIdentifierArg(content: string, openParenEnd: number): string | undefined {
  return /^\s*([A-Za-z_$][\w$]*)\s*[,)]/.exec(content.slice(openParenEnd))?.[1];
}

export type ExtractArkRunKernelCallsOptions = SourceAstOptions & {
  /**
   * Relative specifiers that resolve to a kernel/composition root module
   * (see {@link createArkRunKernelRootSpecifierMatcher}); identifiers imported
   * from them are traced as kernel receivers.
   */
  isKernelRootSpecifier?: (specifier: string) => boolean;
  /**
   * The project's effective intent prefixes (configured `layers[].intentPrefixes`
   * plus the canonical defaults — {@link arkRunEffectiveIntentPrefixes}). An
   * untraced receiver counts as a kernel call when its name literal carries one.
   * Omitted: only the canonical prefixes count.
   */
  intentPrefixes?: readonly string[];
};

/**
 * Effective intent prefixes of a config: each layer's declared `intentPrefixes`
 * (or its canonical defaults) plus every canonical prefix. The kernel maps intents
 * by these, so a name carrying one is kernel-valid evidence.
 */
export function arkRunEffectiveIntentPrefixes(config: {
  layers: readonly { name: string; intentPrefixes?: readonly string[] }[];
}): string[] {
  const prefixes = new Set<string>();
  for (const entry of DEFAULT_INTENT_PREFIXES) {
    for (const prefix of entry.prefixes) prefixes.add(prefix);
  }
  for (const layer of config.layers) {
    for (const prefix of effectiveIntentPrefixes(layer)) prefixes.add(prefix);
  }
  return [...prefixes].sort();
}

function carriesIntentPrefix(value: string, prefixes: readonly string[] | undefined): boolean {
  if (looksLikeArkIntent(value)) return true;
  return (prefixes ?? []).some((raw) => {
    const prefix = raw.trim();
    if (!prefix) return false;
    const normalized = prefix.endsWith('.') ? prefix : `${prefix}.`;
    return value.startsWith(normalized) && /^[A-Za-z0-9_.]+$/.test(value.slice(normalized.length));
  });
}

function receiverName(chain: ReceiverChain | undefined): string | undefined {
  if (!chain) return undefined;
  if (chain.viaPublisherCall) return 'publisher';
  const last = chain.parts[chain.parts.length - 1];
  return last === '<expr>' ? undefined : last;
}

/**
 * A receiver the trace cannot follow (untyped parameter, cross-file hop the
 * resolver did not see) still counts when the call names a kernel-valid intent
 * (`Domain.…`, or a configured `intentPrefixes` prefix such as `Billing.…` — the only
 * names a kernel maps). `res.send('ok')`
 * or `require.resolve('pkg')` never carry such a name; ambient receivers never count.
 */
function untracedKernelNameEvidence(
  chain: ReceiverChain | undefined,
  stringArg: string | undefined,
  intentPrefixes: readonly string[] | undefined
): boolean {
  if (!chain || stringArg === undefined || !carriesIntentPrefix(stringArg, intentPrefixes)) {
    return false;
  }
  const root = chain.parts[0];
  return root !== undefined && root !== '<expr>' && !SKIP_INTERACTION_RECEIVERS.has(root);
}

/**
 * Does this module re-export a kernel root (a named or star re-export of a relative
 * `main` module, or an `ark` binding imported from it and re-exported /
 * `export const kernel = ark` / `export default ark`)? The resolver uses it to
 * treat barrels as kernel roots, to a fixpoint.
 */
export function reexportsArkRunKernelRoot(
  content: string,
  isKernelRootSpecifier: (specifier: string) => boolean,
  options: NamedSourceOptions = {}
): boolean {
  const source = readSourceText(options.file ?? '', content, options).bare;
  const reexport =
    /\bexport\s+(?!type\b)(?:\*|\{[^}]*\}|\*\s+as\s+[A-Za-z_$][\w$]*)\s*from\s*['"]([^'"]+)['"]/g;
  let found: RegExpExecArray | null;
  while ((found = reexport.exec(source)) !== null) {
    if (isKernelRootSpecifier(found[1] ?? '')) return true;
  }
  const imported = new Set<string>();
  addRootModuleImports(source, isKernelRootSpecifier, imported);
  if (imported.size === 0) return false;
  const exportedLocal = [
    /\bexport\s*\{([^}]*)\}\s*(?!\s*from)/g,
    /\bexport\s+default\s+([A-Za-z_$][\w$]*)\s*[;\n]/g,
    /\bexport\s+(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*(?::[^=;]{1,4096})?=\s*([A-Za-z_$][\w$]*)\s*[;\n]/g,
  ];
  for (const re of exportedLocal) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(source)) !== null) {
      const names = (match[1] ?? '')
        .split(',')
        .map((part) => part.trim().split(/\s+as\s+/)[0]?.trim() ?? '');
      if (names.some((name) => imported.has(name))) return true;
    }
  }
  return false;
}

/** One call in the file, before the receiver trace judges it. */
type CallSite = {
  callee: string;
  line: number;
  chain: ReceiverChain | undefined;
  stringArg: string | undefined;
  identifierArg: string | undefined;
};

/** Member chain of a receiver in the tree; the same answers as {@link receiverChainBefore}. */
function receiverChainOf(ts: TsAstLike, receiver: TsAstNode): ReceiverChain {
  const node = unwrapTsAstExpression(ts, receiver);
  if (ts.isIdentifier(node)) return { parts: [node.text], viaPublisherCall: false };
  if (node.kind === ts.SyntaxKind.ThisKeyword) return { parts: [], viaPublisherCall: false };
  if (node.kind === ts.SyntaxKind.SuperKeyword) return { parts: ['super'], viaPublisherCall: false };
  const unknown: ReceiverChain = { parts: ['<expr>'], viaPublisherCall: false };
  const publisher = ts.isCallExpression(node)
    ? tsAstMemberAccess(ts, unwrapTsAstExpression(ts, node.expression))
    : undefined;
  const member = publisher ?? tsAstMemberAccess(ts, node);
  if (!member || (publisher && publisher.name !== 'publisher')) return unknown;
  const { parts, viaPublisherCall } = receiverChainOf(ts, member.receiver);
  if (viaPublisherCall || parts[0] === '<expr>') return unknown;
  return publisher
    ? { parts, viaPublisherCall: true }
    : { parts: [...parts, member.name.replace(/^#/, '')], viaPublisherCall: false };
}

function callSitesFromTree(ts: TsAstLike, sourceFile: TsAstSourceFile): CallSite[] {
  const sites: CallSite[] = [];
  walkTsAst(ts, sourceFile, (node) => {
    if (ts.isCallExpression(node)) {
      const callee = unwrapTsAstExpression(ts, node.expression);
      const member = tsAstMemberAccess(ts, callee);
      const nameNode = member?.nameNode ?? callee;
      const name = member?.name ?? (ts.isIdentifier(callee) ? callee.text : undefined);
      if (name !== undefined) {
        const argument = node.arguments[0] && unwrapTsAstExpression(ts, node.arguments[0]);
        sites.push({
          callee: name,
          line: tsAstNodeLine(sourceFile, nameNode),
          chain: member ? receiverChainOf(ts, member.receiver) : undefined,
          stringArg: tsAstStringText(ts, argument) || undefined,
          identifierArg: argument && ts.isIdentifier(argument) ? argument.text : undefined,
        });
      }
    }
  });
  return sites;
}

function callSitesFromText({ code, bare, lineAt }: SourceText): CallSite[] {
  const sites: CallSite[] = [];
  for (const match of bare.matchAll(/(?<![\w$])([A-Za-z_$][\w$]*)\s*(?=[<(]|\?\.\s*[<(])/g)) {
    const callee = match[1]!;
    const open = callArgumentsStart(bare, match.index + callee.length);
    if (open === -1 || isDeclarationName(bare, match.index)) continue;
    sites.push({
      callee,
      line: lineAt(match.index),
      chain: receiverChainBefore(bare, match.index),
      stringArg: firstStringLiteralArg(code, open + 1),
      identifierArg: firstIdentifierArg(code, open + 1),
    });
  }
  return sites;
}

/** Text that a file with a kernel call holds: a member name, a factory or a factory module. */
const KERNEL_CALL_HINT_RE = new RegExp(
  `${ARKRUN_KERNEL_INTERACTION_CALLEES.join('|')}|ArkKernel|${ARKRUN_NEST_FACTORY_METHODS.join('|')}`
);

export function extractArkRunKernelCallsFromSource(
  file: string,
  content: string,
  options: ExtractArkRunKernelCallsOptions = {}
): ResolvedArkRunKernelCallFact[] {
  if (!KERNEL_CALL_HINT_RE.test(content)) return [];
  const text = readSourceText(file, content, options);
  const bindings = collectKernelImportBindings(text.bare);
  const trace = traceKernelReceivers(text.bare, bindings, options.isKernelRootSpecifier);
  const kindOf = (callee: string): ResolvedArkRunKernelCallKind | undefined =>
    arkRunKernelCallKind(bindings.named.get(callee) ?? callee) ??
    arkRunKernelCallKind(trace.calleeBindings.get(callee) ?? callee);
  const calls = (
    text.ast
      ? callSitesFromTree(text.ast.ts, text.ast.sourceFile)
      : callSitesFromText(text)
  ).filter(({ callee }) => kindOf(callee) !== undefined || NEST_FACTORY_METHODS.has(callee));
  if (calls.length === 0) return [];
  const definedNames = collectDefinedIntentNames(text);
  const facts: ResolvedArkRunKernelCallFact[] = [];
  for (const { callee, line, chain, stringArg, identifierArg } of calls) {
    const receiver = receiverName(chain);
    let kind = kindOf(callee);
    let viaImport =
      bindings.named.has(callee) ||
      trace.calleeBindings.has(callee) ||
      (chain?.parts.length === 1 && bindings.namespaces.has(chain.parts[0]!));
    if (
      !kind &&
      NEST_FACTORY_METHODS.has(callee) &&
      chain?.parts.length === 1 &&
      bindings.named.get(chain.parts[0]!) === ARKRUN_NEST_KERNEL_MODULE
    ) {
      kind = 'factory';
      viaImport = true;
    }
    if (!kind) continue;
    if (kind === 'factory') {
      // `obj.createArkKernel()` on an arbitrary receiver is not the kernel factory.
      if (chain !== undefined && !viaImport) continue;
    }
    if (
      kind !== 'factory' &&
      (chain === undefined ? !viaImport : !chainReachesKernel(chain, bindings, trace)) &&
      !untracedKernelNameEvidence(chain, stringArg, options.intentPrefixes)
    ) {
      continue;
    }
    const nameLiteral =
      stringArg ?? (identifierArg ? definedNames.get(identifierArg) : undefined);
    facts.push({
      file,
      line,
      kind,
      callee,
      viaImport,
      ...(receiver ? { receiver } : {}),
      ...(nameLiteral ? { nameLiteral } : {}),
    });
  }
  return facts;
}

/** `new a.b.X()`: its type name, and what the expression starts with. */
type Construction = { typeName: string; line: number; origin: NameOrigin };

/** Constructions in any call form: `new X()`, `new ns.X<T>()`, `new X;`. */
function constructionsOf(text: SourceText): Construction[] {
  const out: Construction[] = [];
  if (!text.ast) {
    const newRe = /(?<![\w$.])new\s+((?:[A-Za-z_$][\w$]*\s*\.\s*)*)([A-Za-z_$][\w$]*)/g;
    for (const match of text.bare.matchAll(newRe)) {
      const typeName = match[2]!;
      const name = /^[\w$]+/.exec(match[1]!)?.[0] ?? typeName;
      out.push({ typeName, origin: { name }, line: text.lineAt(match.index) });
    }
  } else {
    const { ts, sourceFile } = text.ast;
    walkTsAst(ts, sourceFile, (node) => {
      if (ts.isNewExpression(node)) {
        const callee = unwrapTsAstExpression(ts, node.expression);
        const typeName = ts.isIdentifier(callee) ? callee.text : tsAstMemberAccess(ts, callee)?.name;
        const origin = valueOriginOf(ts, callee);
        if (typeName) out.push({ typeName, origin, line: tsAstNodeLine(sourceFile, node) });
      }
    });
  }
  return out.filter(({ typeName }) => /^[A-Z]/.test(typeName) && !BUILTIN_CTORS.has(typeName));
}

/** What gives a name its value: a module, another name, a declaration of the file, or no proof. */
type NameOrigin = { module: string } | { name: string } | { local: boolean };

/** `await import('m')`, `require('m').a` and `ns.a.b` come from `m` and from `ns`. */
function valueOriginOf(ts: TsAstLike, value: TsAstNode): NameOrigin {
  let node: TsAstNode | undefined = value;
  while (node && !ts.isNewExpression(node)) {
    if (ts.isIdentifier(node)) return { name: node.text };
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const loads =
        callee.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(callee) && callee.text === 'require');
      const module = loads ? tsAstStringText(ts, node.arguments[0]) : undefined;
      return module ? { module } : { local: false };
    }
    node = (node as { expression?: TsAstNode }).expression;
  }
  return { local: false };
}

function nameOriginsOf({ ast, bare }: SourceText): Map<string, NameOrigin[]> {
  const origins = new Map<string, NameOrigin[]>();
  const bind = (name: string, origin: NameOrigin): void => {
    const known = origins.get(name);
    if (known) known.push(origin);
    else origins.set(name, [origin]);
  };
  for (const { keyword, typeOnly, clause, specifier } of moduleFromClauses(bare)) {
    if (keyword !== 'import' || typeOnly) continue;
    const whole = /^([\w$]+)\s*(?:,|$)/.exec(clause)?.[1];
    const namespace = /\*\s*as\s+([\w$]+)/.exec(clause)?.[1];
    for (const name of [whole, namespace]) if (name) bind(name, { module: specifier });
    for (const { local } of bracedValueImportBindings(clause)) bind(local, { module: specifier });
  }
  if (!ast) return origins;
  const { ts, sourceFile } = ast;
  const bindPattern = (name: TsAstNode, origin: NameOrigin): void => {
    if (ts.isIdentifier(name)) return void bind(name.text, origin);
    type Element = { name?: TsAstNode; initializer?: TsAstNode };
    for (const element of (name as { elements?: readonly Element[] }).elements ?? []) {
      if (element.name) bindPattern(element.name, element.initializer ? { local: false } : origin);
    }
  };
  const bindTarget = (target: TsAstNode | undefined, origin: NameOrigin): void => {
    const node = target && unwrapTsAstExpression(ts, target);
    if (!node) return;
    if (ts.isIdentifier(node)) return void bind(node.text, origin);
    if (ts.isArrayLiteralExpression(node)) node.elements.forEach((one) => bindTarget(one, origin));
    if (!ts.isObjectLiteralExpression(node)) return;
    type Property = Partial<Record<'name' | 'initializer' | 'expression' | 'objectAssignmentInitializer', TsAstNode>>;
    for (const one of node.properties as readonly Property[]) {
      const target = one.initializer ?? one.name ?? one.expression;
      bindTarget(target, one.objectAssignmentInitializer ? { local: false } : origin);
    }
  };
  walkTsAst(ts, sourceFile, (node) => {
    if (ts.isVariableDeclaration(node)) {
      const value = node.initializer;
      // `let sdk;` has no value yet: the assignments give it.
      if (value) bindPattern(node.name, valueOriginOf(ts, value));
      return;
    }
    if (node.kind === ts.SyntaxKind.ForOfStatement) {
      type Loop = { initializer: TsAstNode & { declarations?: readonly { name: TsAstNode }[] } };
      const { initializer } = node as unknown as Loop;
      for (const { name } of initializer.declarations ?? []) bindPattern(name, { local: false });
      if (!initializer.declarations) bindTarget(initializer, { local: false });
    }
    if ((ts.isClassDeclaration(node) || ts.isFunctionDeclaration(node)) && node.name) {
      bind(node.name.text, { local: true });
    }
    // `X ??= Real` and `({ X } = await import(module))` give the name one more value.
    if (ts.isBinaryExpression(node) && isAssignmentOperator(ts, node.operatorToken.kind)) {
      bindTarget(node.left, valueOriginOf(ts, node.right));
    }
    // Members that a caller passes, and a default value, can be the class of the project.
    type Parameter = { name: TsAstNode; initializer?: TsAstNode };
    const { body, parameters } = node as { body?: TsAstNode; parameters?: readonly Parameter[] };
    for (const { name, initializer } of (body && parameters) || []) {
      bindPattern(name, { local: ts.isIdentifier(name) && !initializer });
    }
  });
  return origins;
}

/** `new (window as any).Notification()` makes a class of the platform. */
const GLOBAL_OBJECTS: ReadonlySet<string> = new Set(['globalThis', 'window', 'self', 'global']);

/** Where the class of a construction comes from; `elsewhere` only when the file proves it. */
type ArkRunConstructionOrigin = 'project-module' | 'elsewhere' | 'unknown';

export type ArkRunConstructionScope = {
  /** Does the specifier surely name a module outside the project? */
  isExternalModule: (specifier: string) => boolean;
  /** Is it a class that the file itself gives to the project? */
  isOwnType: (name: string) => boolean;
};

function constructionOriginOf(
  text: SourceText,
  scope: ArkRunConstructionScope
): (construction: Construction) => ArkRunConstructionOrigin {
  let origins: Map<string, NameOrigin[]> | undefined;
  const judged = new Map<string, ArkRunConstructionOrigin>();
  const moduleOrigin = (module: string): ArkRunConstructionOrigin =>
    isArkRunKernelModuleSpecifier(module) || !scope.isExternalModule(module) ? 'project-module' : 'elsewhere';
  /** One walk over the names that `root` can get its value from; each name counts one time. */
  const judge = (root: string, isType: boolean): ArkRunConstructionOrigin => {
    const names = new Set([root]);
    let proof: ArkRunConstructionOrigin | undefined;
    for (const name of names) {
      const known = origins!.get(name) ?? [];
      if (known.length === 0) proof = GLOBAL_OBJECTS.has(name) ? (proof ?? 'elsewhere') : 'unknown';
      for (const origin of known) {
        if ('name' in origin) {
          names.add(origin.name);
        } else if ('module' in origin) {
          if (moduleOrigin(origin.module) === 'project-module') return 'project-module';
          proof ??= 'elsewhere';
        } else {
          const ownClass = origin.local && isType && name === root && !scope.isOwnType(name);
          proof = ownClass ? (proof ?? 'elsewhere') : 'unknown';
        }
      }
    }
    return proof ?? 'unknown';
  };
  return ({ typeName, origin }) => {
    if ('module' in origin) return moduleOrigin(origin.module);
    if (!('name' in origin)) return 'unknown';
    const root = origin.name;
    origins ??= nameOriginsOf(text);
    const key = `${root === typeName}:${root}`;
    const verdict = judged.get(key) ?? judge(root, root === typeName);
    judged.set(key, verdict);
    return verdict;
  };
}

/**
 * Types that the file constructs through a name that a module of the project gives it.
 * @cliMirror bin/lib/snippet-analysis.mjs
 */
export function extractArkRunProjectConstructionsFromSource(
  file: string,
  content: string,
  scope: ArkRunConstructionScope,
  options: SourceAstOptions = {}
): string[] {
  const text = readSourceText(file, content, options);
  const originOf = constructionOriginOf(text, scope);
  const made = constructionsOf(text).filter((one) => originOf(one) === 'project-module');
  return uniqueSorted(made.map(({ typeName }) => typeName));
}

/** With a `scope`, a class that has only the name of an admitted type is not a fact. */
export function extractArkRunManagedNewsFromSource(
  file: string,
  content: string,
  admittedTypeNames: ReadonlySet<string>,
  options: SourceAstOptions & { scope?: ArkRunConstructionScope } = {}
): ResolvedArkRunManagedNewFact[] {
  // An admitted type is named in the file, by its class name or in its import clause.
  if (!/\bnew\b/.test(content) || !namesOneOf(content, admittedTypeNames)) return [];
  const text = readSourceText(file, content, options);
  const constructions = constructionsOf(text);
  if (constructions.length === 0) return [];
  const admitted = collectImportedConstructors(text.bare, admittedTypeNames);
  const originOf = options.scope && constructionOriginOf(text, options.scope);
  const importedFrom = new Map<string, string | undefined>();
  const facts: ResolvedArkRunManagedNewFact[] = [];
  for (const construction of constructions) {
    const { typeName, line } = construction;
    if (!admitted.has(typeName) || originOf?.(construction) === 'elsewhere') continue;
    if (!importedFrom.has(typeName)) {
      importedFrom.set(typeName, importedFromForName(text.bare, typeName));
    }
    const specifier = importedFrom.get(typeName);
    facts.push({ file, line, typeName, ...(specifier ? { importedFrom: specifier } : {}) });
  }
  return facts;
}

function namesOneOf(content: string, names: ReadonlySet<string>): boolean {
  for (const [word] of content.matchAll(/[A-Za-z_$][\w$]*/g)) {
    if (names.has(word)) return true;
  }
  return false;
}

const DECLARATION_FIELDS = ['uses', 'reactsTo', 'raises', 'sends'] as const;
type DeclarationField = (typeof DECLARATION_FIELDS)[number];

/** One `uses: [...]` list: its string literals, and the line of its key. */
type DeclarationList = { field: DeclarationField; line: number; names: string[] };

function declarationFieldOf(name: string | null): DeclarationField | undefined {
  return DECLARATION_FIELDS.find((field) => field === name);
}

function declarationListsFromTree(ts: TsAstLike, sourceFile: TsAstSourceFile): DeclarationList[] {
  const lists: DeclarationList[] = [];
  walkTsAst(ts, sourceFile, (node) => {
    if (ts.isPropertyAssignment(node)) {
      const field = declarationFieldOf(tsAstPropertyKeyName(ts, node.name));
      let value = unwrapTsAstExpression(ts, node.initializer);
      // `[...].concat(more)`, `[...].filter(Boolean)`: the list is the receiver.
      while (field && ts.isCallExpression(value)) {
        const member = tsAstMemberAccess(ts, unwrapTsAstExpression(ts, value.expression));
        if (!member) break;
        value = unwrapTsAstExpression(ts, member.receiver);
      }
      if (field && ts.isArrayLiteralExpression(value)) {
        const names: string[] = [];
        walkTsAst(ts, value, (item) => {
          if (ts.isStringLiteral(item) || ts.isNoSubstitutionTemplateLiteral(item)) {
            names.push(item.text);
          }
        });
        lists.push({ field, line: tsAstNodeLine(sourceFile, node.name), names });
      }
    }
  });
  return lists;
}

function matchingBracketEnd(bare: string, openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < bare.length; i += 1) {
    if (bare[i] === '[') depth += 1;
    else if (bare[i] === ']') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function declarationListsFromText({ code, bare, lineAt }: SourceText): DeclarationList[] {
  const lists: DeclarationList[] = [];
  const fieldRe = new RegExp(`(['"]?)(?<![\\w$])(${DECLARATION_FIELDS.join('|')})\\1\\s*:\\s*\\[`, 'g');
  for (const match of code.matchAll(fieldRe)) {
    // Blanked in `bare`: the match starts inside a string, not at a key.
    const open = match.index + match[0].length - 1;
    if (bare[match.index] !== code[match.index] || bare[open] !== '[') continue;
    const close = matchingBracketEnd(bare, open);
    if (close < 0) continue;
    const literals = code.slice(open + 1, close).matchAll(new RegExp(STRING_LITERAL_SOURCE, 'g'));
    lists.push({
      field: match[2] as DeclarationField,
      line: lineAt(match.index),
      names: [...literals].map((literal) => literal[2] ?? ''),
    });
  }
  return lists;
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

const DECLARATION_HINT_RE = new RegExp(DECLARATION_FIELDS.join('|'));

/** File-scoped `uses` / `reactsTo` / `raises` / `sends` string-literal lists (ADR 0023). */
export function extractArkRunDeclarationsFromSource(
  file: string,
  content: string,
  options: SourceAstOptions = {}
): ResolvedArkRunDeclarationFact[] {
  if (!DECLARATION_HINT_RE.test(content)) return [];
  const text = readSourceText(file, content, options);
  const lists = (
    text.ast
      ? declarationListsFromTree(text.ast.ts, text.ast.sourceFile)
      : declarationListsFromText(text)
  )
    .map((list) => ({ ...list, names: list.names.filter((name) => name.length > 0) }))
    .filter((list) => list.names.length > 0);
  if (lists.length === 0) return [];
  const namesOf = (field: DeclarationField) =>
    uniqueSorted(lists.filter((list) => list.field === field).flatMap((list) => list.names));
  return [
    {
      file,
      line: lists[0]!.line,
      uses: namesOf('uses'),
      reactsTo: namesOf('reactsTo'),
      raises: namesOf('raises'),
      sends: namesOf('sends'),
    },
  ];
}
