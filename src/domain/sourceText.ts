/**
 * Which characters of a source file are code.
 *
 * A text scanner that looks for `ark.send(` or `new Service(` must not read a comment,
 * a string, JSX text or a regular expression as code, and must not lose the code that
 * follows `'image/*'` or `/\/*$/`. With a TypeScript host the tokens of the syntax tree
 * answer. Without one, a tokenizer answers: a quote never runs over a line end, a quote
 * after a letter (`Don't`) opens nothing, and `${…}` in a template is code.
 * Both paths are linear in the source size.
 */
import { walkTsAst, type TsAstLike, type TsAstSourceFile } from './sourcePolicy';

const DOUBLE_QUOTE = 34;
const SINGLE_QUOTE = 39;
const STAR = 42;
const SLASH = 47;
const BACKSLASH = 92;
const BACKTICK = 96;

/** End of a closed comment starting at `index`; -1 when it never closes; `index` when none starts. */
export function commentEnd(src: string, index: number): number {
  if (src.charCodeAt(index) !== SLASH) return index;
  const next = src.charCodeAt(index + 1);
  if (next === SLASH) {
    const newline = src.indexOf('\n', index);
    return newline === -1 ? src.length : newline;
  }
  if (next !== STAR) return index;
  const close = src.indexOf('*/', index + 2);
  return close === -1 ? -1 : close + 2;
}

/** End of a closed string or template literal starting at `index`; same results as `commentEnd`. */
export function stringEnd(src: string, index: number): number {
  const quote = src.charCodeAt(index);
  if (quote !== DOUBLE_QUOTE && quote !== SINGLE_QUOTE && quote !== BACKTICK) return index;
  for (let i = index + 1; i < src.length; i += 1) {
    const code = src.charCodeAt(i);
    if (code === BACKSLASH) i += 1;
    else if (code === quote) return i + 1;
  }
  return -1;
}

/** Same length as `text`; every character but a line break becomes a space. */
export function blankText(text: string): string {
  return text.replace(/[^\n]/g, ' ');
}

/** Characters after which a `/` starts a regular-expression literal, not a division. */
const REGEX_PRECEDING_CHARS = new Set([
  '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^',
]);

/** Keywords after which an expression starts. */
const EXPRESSION_KEYWORDS = new Set([
  'return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw',
  'instanceof', 'yield', 'await',
]);

/** Keywords that a string can follow without a space, besides the ones above. */
const STRING_KEYWORDS = new Set(['from', 'import', 'as', 'default', 'extends', 'is', 'satisfies']);

/** The identifier characters that end just before `end`. */
function wordBefore(src: string, end: number): string {
  let start = end;
  while (start > 0 && /[\w$]/.test(src[start - 1]!)) start -= 1;
  return src.slice(start, end);
}

/**
 * True when the `/` at `index` sits where an expression starts (so it opens a
 * regex literal). Looks back to the previous significant character; identifiers,
 * numbers, `)` and `]` mean division. `</p>` and `<br {...x} />` are JSX tags.
 */
function slashStartsRegex(src: string, index: number): boolean {
  let j = index - 1;
  while (j >= 0 && /\s/.test(src[j]!)) j -= 1;
  if (j < 0) return true;
  const prev = src[j]!;
  if (/[\w$]/.test(prev)) return EXPRESSION_KEYWORDS.has(wordBefore(src, j + 1));
  // `*/` ends a comment; what came before it is not examined (treated as division, rare).
  if (prev === '/' && src[j - 1] === '*') return false;
  if ((prev === '<' && j === index - 1) || (prev === '}' && src[index + 1] === '>')) return false;
  return REGEX_PRECEDING_CHARS.has(prev);
}

/**
 * Index after the regex literal starting at `index` (`/…/flags`), or `index` when
 * none starts there. Character classes (`[/]`) and escapes are honoured; a line
 * break before the closing `/` means it was not a regex after all.
 */
export function skipRegexLiteral(src: string, index: number): number {
  if (!slashStartsRegex(src, index)) return index;
  let j = index + 1;
  let inClass = false;
  while (j < src.length) {
    const ch = src[j];
    if (ch === '\n' || ch === '\r') return index;
    if (ch === '\\') {
      j += 2;
      continue;
    }
    if (inClass) {
      if (ch === ']') inClass = false;
    } else if (ch === '[') {
      inClass = true;
    } else if (ch === '/') {
      j += 1;
      while (j < src.length && /[A-Za-z]/.test(src[j]!)) j += 1;
      return j;
    }
    j += 1;
  }
  return index;
}

/** `string` keeps its quotes in the blanked text; `text` (JSX, regex) keeps nothing. */
type TokenKind = 'comment' | 'string' | 'text';

/** Tokens that are not code, in source order. Template text comes as one token per piece. */
type Token = { kind: TokenKind; start: number; end: number };

/** Tokens by tokenizer, for a caller without a TypeScript host. */
function tokensFromText(src: string): Token[] {
  const tokens: Token[] = [];
  /** Open `${`: how many `{` are open inside each. */
  const interpolations: number[] = [];
  // Where a scan has already failed: a later start in that range fails too.
  let unclosedTemplate = src.length;
  let unclosedComment = src.length;
  const unclosedQuote: Record<string, number> = { "'": 0, '"': 0 };

  const quoteEnd = (index: number): number => {
    const quote = src[index]!;
    if (index < unclosedQuote[quote]!) return index;
    if (index > 0 && /[\w$]/.test(src[index - 1]!)) {
      const word = wordBefore(src, index);
      if (!EXPRESSION_KEYWORDS.has(word) && !STRING_KEYWORDS.has(word)) return index;
    }
    let i = index + 1;
    for (; i < src.length && src[i] !== '\n'; i += 1) {
      if (src[i] === '\\') i += 1;
      else if (src[i] === quote) return i + 1;
    }
    unclosedQuote[quote] = i;
    return index;
  };

  /** One piece of a template, from its backtick or from the `}` that ends an interpolation. */
  const templatePieceEnd = (index: number): number => {
    if (index >= unclosedTemplate) return index;
    for (let i = index + 1; i < src.length; i += 1) {
      if (src[i] === '\\') i += 1;
      else if (src[i] === '`') return i + 1;
      else if (src[i] === '$' && src[i + 1] === '{') {
        interpolations.push(0);
        return i + 2;
      }
    }
    unclosedTemplate = index;
    return index;
  };

  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    let end = i;
    let kind: TokenKind = 'string';
    if (ch === '/') {
      const starts = src[i + 1] !== '*' || i < unclosedComment;
      end = starts ? commentEnd(src, i) : i;
      kind = 'comment';
      if (end === -1) {
        unclosedComment = i;
        end = i;
      } else if (end === i) {
        end = skipRegexLiteral(src, i);
        kind = 'text';
      }
    } else if (ch === "'" || ch === '"') {
      end = quoteEnd(i);
    } else if (ch === '`') {
      end = templatePieceEnd(i);
    } else if (interpolations.length > 0 && (ch === '{' || ch === '}')) {
      const last = interpolations.length - 1;
      if (ch === '{') interpolations[last]! += 1;
      else if (interpolations[last]! > 0) interpolations[last]! -= 1;
      else {
        interpolations.pop();
        end = templatePieceEnd(i);
      }
    }
    if (end > i) tokens.push({ kind, start: i, end });
    i = Math.max(end, i + 1);
  }
  return tokens;
}

/** String, template, JSX and regex tokens of the tree, with the comments between them. */
function tokensFromTree(ts: TsAstLike, sourceFile: TsAstSourceFile): Token[] {
  const { SyntaxKind } = ts;
  const inert: Token[] = [];
  walkTsAst(ts, sourceFile, (node) => {
    const { kind } = node;
    const isText = kind === SyntaxKind.JsxText || kind === SyntaxKind.RegularExpressionLiteral;
    if (
      isText ||
      kind === SyntaxKind.StringLiteral ||
      kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.TemplateHead ||
      kind === SyntaxKind.TemplateMiddle ||
      kind === SyntaxKind.TemplateTail
    ) {
      const start = node.getStart?.(sourceFile) ?? node.pos ?? 0;
      inert.push({ kind: isText ? 'text' : 'string', start, end: node.end ?? start });
    }
  });
  inert.sort((left, right) => left.start - right.start);

  const src = sourceFile.text;
  const tokens: Token[] = [];
  let i = src.startsWith('#!') ? src.search(/\n|$/) : 0;
  let slash = src.indexOf('/', i);
  for (const next of [...inert, { kind: 'text' as const, start: src.length, end: src.length }]) {
    while (slash !== -1 && slash < next.start) {
      const end = commentEnd(src, slash);
      if (end !== slash) {
        tokens.push({ kind: 'comment', start: slash, end: end === -1 ? src.length : end });
      }
      i = end === slash ? slash + 1 : end === -1 ? src.length : end;
      slash = src.indexOf('/', i);
    }
    if (next.end > next.start) tokens.push(next);
    if (slash !== -1 && slash < next.end) slash = src.indexOf('/', next.end);
  }
  return tokens;
}

const SPECIFIER_HEAD_RE =
  /(?:\b(?:from|import)|\brequire\s*\(|\bimport\s*(?:\.\s*(?:defer|source)\s*)?\()$/;

/** The string token at `index` names a module: `from '…'`, `import('…')`, `require('…')`. */
function isModuleSpecifier(src: string, tokens: readonly Token[], index: number): boolean {
  let end = tokens[index]!.start;
  for (let before = index - 1; ; before -= 1) {
    while (end > 0 && /\s/.test(src[end - 1]!)) end -= 1;
    const comment = tokens[before];
    if (comment?.kind !== 'comment' || comment.end !== end) break;
    end = comment.start;
  }
  return SPECIFIER_HEAD_RE.test(src.slice(Math.max(0, end - 40), end));
}

export type SourceText = {
  /** The text with each comment blanked. Same length, same lines. */
  readonly code: string;
  /**
   * `code` with the content of strings, templates, JSX text and regular expressions
   * blanked too. Quotes, `${…}` and module specifiers stay.
   */
  readonly bare: string;
  /** The syntax tree, when a TypeScript host was supplied. */
  readonly ast: { readonly ts: TsAstLike; readonly sourceFile: TsAstSourceFile } | null;
  /** 1-based line of a character. */
  lineAt(index: number): number;
};

/** Optional TypeScript compiler API host, and the tree when the caller already has it. */
export type SourceAstOptions = {
  ts?: TsAstLike | null;
  sourceFile?: TsAstSourceFile | null;
};

function blankTokens(src: string, tokens: readonly Token[], keepStrings: boolean): string {
  let out = '';
  let copied = 0;
  tokens.forEach((token, index) => {
    let { start, end } = token;
    if (token.kind !== 'comment') {
      if (keepStrings) return;
      if (token.kind === 'string') {
        if (isModuleSpecifier(src, tokens, index)) return;
        start += 1;
        end -= src.startsWith('${', end - 2) ? 2 : 1;
      }
    }
    if (end <= start) return;
    out += src.slice(copied, start) + blankText(src.slice(start, end));
    copied = end;
  });
  return out + src.slice(copied);
}

function lineIndex(src: string): (index: number) => number {
  let starts: number[] | undefined;
  return (index) => {
    if (!starts) {
      starts = [0];
      for (let at = src.indexOf('\n'); at !== -1; at = src.indexOf('\n', at + 1)) starts.push(at + 1);
    }
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (starts[middle]! <= index) low = middle + 1;
      else high = middle;
    }
    return low;
  };
}

/** One file at a time is read by many extractors: the last answer is kept. */
let last: { file: string; content: string; ts: TsAstLike | null; text: SourceText } | undefined;

export function readSourceText(
  file: string,
  content: string,
  options: SourceAstOptions = {}
): SourceText {
  const ts = options.ts && typeof options.ts.createSourceFile === 'function' ? options.ts : null;
  if (last && last.file === file && last.content === content && last.ts === ts) return last.text;
  let tokens: Token[] | undefined;
  let code: string | undefined;
  let bare: string | undefined;
  const sourceFile = ts
    ? (options.sourceFile ?? ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true))
    : null;
  const allTokens = () =>
    (tokens ??= ts && sourceFile ? tokensFromTree(ts, sourceFile) : tokensFromText(content));
  const text: SourceText = {
    get code() {
      return (code ??= blankTokens(content, allTokens(), true));
    },
    get bare() {
      return (bare ??= blankTokens(content, allTokens(), false));
    },
    ast: ts && sourceFile ? { ts, sourceFile } : null,
    lineAt: lineIndex(content),
  };
  last = { file, content, ts, text };
  return text;
}

const CLAUSE_NAME = '[^\\s{}*,;:()=<>\'"`]+';
const CLAUSE_LIST = `(?:\\{[^{}]*\\}|\\*(?:\\s*as\\s+(?:${CLAUSE_NAME}|"[^"\\n]*"|'[^'\\n]*'))?)`;
/**
 * The grammar of a clause, not "any text": a lazy scan to the next `from` reads a blanked
 * template or comment once for each space in it.
 */
const FROM_CLAUSE_RE = new RegExp(
  `\\b(import|export)(\\s+type)?\\s+((?:(?:defer|source)\\s+)?(?:${CLAUSE_NAME}(?:\\s*,\\s*${CLAUSE_LIST})?|${CLAUSE_LIST}))` +
    `\\s+from\\s*['"]([^'"]+)['"]`,
  'g'
);

export type ModuleFromClause = {
  readonly keyword: 'import' | 'export';
  /** `import type …` / `export type …`; not an inline `type` in the braces. */
  readonly typeOnly: boolean;
  readonly clause: string;
  readonly specifier: string;
  readonly index: number;
};

/** The `import … from '…'` and `export … from '…'` statements of a `bare` text, in source order. */
export function moduleFromClauses(bare: string): ModuleFromClause[] {
  return [...bare.matchAll(FROM_CLAUSE_RE)].map((match) => ({
    keyword: match[1] as ModuleFromClause['keyword'],
    typeOnly: match[2] !== undefined,
    clause: match[3]!,
    specifier: match[4]!,
    index: match.index,
  }));
}

const TYPE_ARGUMENTS_CAP = 4096;

/**
 * Index of the `(` that opens the arguments of the callee ending at `index`, over balanced
 * type arguments (`send<Map<string, number>>(`) and `?.`; -1 when it is not a call.
 */
export function callArgumentsStart(bare: string, index: number): number {
  const skipSpace = (at: number) => {
    let next = at;
    while (/\s/.test(bare[next] ?? '')) next += 1;
    return next;
  };
  let i = skipSpace(index);
  if (bare.startsWith('?.', i)) i = skipSpace(i + 2);
  if (bare[i] === '<') {
    let depth = 0;
    const cap = Math.min(bare.length, i + TYPE_ARGUMENTS_CAP);
    for (; i < cap; i += 1) {
      if (bare[i] === '<') depth += 1;
      else if (bare[i] === '>' && bare[i - 1] !== '=') depth -= 1;
      if (depth === 0) break;
    }
    if (depth !== 0) return -1;
    i = skipSpace(i + 1);
  }
  return bare[i] === '(' ? i : -1;
}
