/**
 * Pure class-source scanner shared by ArkRules structure sensors (ADR 0013) and
 * invariant symbol coverage (ADR 0014).
 *
 * A small tokenizer, not a regex: strings, comments, template literals, and
 * regular-expression literals (`/[}]/`, detected from the preceding token) are
 * skipped, so a `"}"` or `/\}/` literal never closes a class body, and type-parameter lists
 * (`class Box<T extends { a: 1 }>`) are walked with balanced delimiters.
 * No filesystem, no TypeScript compiler (Domain stays zero-dependency).
 */

import { blankText, commentEnd, skipRegexLiteral, stringEnd } from './sourceText';

const MEMBER_MODIFIERS = new Set([
  'public',
  'private',
  'protected',
  'static',
  'async',
  'readonly',
  'abstract',
  'override',
  'declare',
  'get',
  'set',
]);

/**
 * Index after a string / comment / regex literal starting at `index`, or `index`
 * when none starts there.
 */
function skipStringOrComment(src: string, index: number): number {
  if (src[index] === '/') {
    const end = commentEnd(src, index);
    return end === index ? skipRegexLiteral(src, index) : end === -1 ? src.length : end;
  }
  const end = stringEnd(src, index);
  return end === -1 ? src.length : end;
}

function skipWsAndComments(src: string, index: number): number {
  let i = index;
  while (i < src.length) {
    if (/\s/.test(src[i]!)) {
      i += 1;
      continue;
    }
    if (src[i] === '/' && (src[i + 1] === '/' || src[i + 1] === '*')) {
      i = skipStringOrComment(src, i);
      continue;
    }
    break;
  }
  return i;
}

function readIdent(src: string, index: number): { ident: string; end: number } | null {
  const ch = src[index];
  if (!ch || !/[A-Za-z_$]/.test(ch)) return null;
  let j = index + 1;
  while (j < src.length && /[A-Za-z0-9_$]/.test(src[j]!)) j += 1;
  return { ident: src.slice(index, j), end: j };
}

/**
 * Index just after the delimiter closing `openCh` at `openIndex`, or null when it
 * never closes. Strings and comments are skipped. For `<`/`>`, an arrow `=>` is not
 * a closing angle.
 */
function skipBalanced(
  src: string,
  openIndex: number,
  openCh: string,
  closeCh: string
): number | null {
  if (src[openIndex] !== openCh) return null;
  let depth = 1;
  let i = openIndex + 1;
  while (i < src.length && depth > 0) {
    const skipped = skipStringOrComment(src, i);
    if (skipped !== i) {
      i = skipped;
      continue;
    }
    const ch = src[i];
    if (ch === openCh) depth += 1;
    else if (ch === closeCh && !(closeCh === '>' && src[i - 1] === '=')) depth -= 1;
    i += 1;
  }
  return depth === 0 ? i : null;
}

export type ScannedClassMember = {
  /** A private name keeps its `#` and has the `private` modifier. */
  name: string;
  modifiers: string[];
  kind: 'method' | 'field';
  body: string;
  /** Text between the parentheses of a method. */
  parameters?: string;
};

export function scanClassMembers(body: string): {
  members: ScannedClassMember[];
  truncatedAt: number | undefined;
} {
  const members: ScannedClassMember[] = [];
  let i = 0;
  let truncatedAt: number | undefined;
  while (i < body.length) {
    i = skipWsAndComments(body, i);
    if (i >= body.length) break;
    if (body[i] === ';') {
      i += 1;
      continue;
    }
    const modifiers: string[] = [];
    let cursor = i;
    while (true) {
      const tok = readIdent(body, cursor);
      if (!tok || !MEMBER_MODIFIERS.has(tok.ident)) break;
      modifiers.push(tok.ident);
      cursor = skipWsAndComments(body, tok.end);
    }
    if (modifiers.length === 1 && modifiers[0] === 'static' && body[cursor] === '{') {
      // `static { … }` is a class static initialization block, not a member.
      const afterBlock = skipBalanced(body, cursor, '{', '}');
      if (afterBlock == null) {
        truncatedAt = body.length;
        break;
      }
      i = afterBlock;
      continue;
    }
    const isPrivateName = body[cursor] === '#';
    const nameTok = readIdent(body, isPrivateName ? cursor + 1 : cursor);
    if (!nameTok) {
      i += 1;
      continue;
    }
    const name = isPrivateName ? `#${nameTok.ident}` : nameTok.ident;
    if (isPrivateName) modifiers.push('private');
    cursor = skipWsAndComments(body, nameTok.end);
    if (body[cursor] === '<') {
      const afterGeneric = skipBalanced(body, cursor, '<', '>');
      if (afterGeneric == null) {
        truncatedAt = body.length;
        break;
      }
      cursor = skipWsAndComments(body, afterGeneric);
    }
    if (body[cursor] === '(') {
      const afterParen = skipBalanced(body, cursor, '(', ')');
      if (afterParen == null) {
        truncatedAt = body.length;
        break;
      }
      const parameters = body.slice(cursor + 1, afterParen - 1);
      cursor = skipWsAndComments(body, afterParen);
      if (body[cursor] === ':') {
        cursor += 1;
        while (cursor < body.length && body[cursor] !== '{' && body[cursor] !== ';') {
          const skipped = skipStringOrComment(body, cursor);
          if (skipped !== cursor) {
            cursor = skipped;
            continue;
          }
          cursor += 1;
        }
      }
      if (body[cursor] === '{') {
        const afterBrace = skipBalanced(body, cursor, '{', '}');
        if (afterBrace == null) {
          truncatedAt = body.length;
          break;
        }
        members.push({
          name,
          modifiers,
          kind: 'method',
          body: body.slice(cursor + 1, afterBrace - 1),
          parameters,
        });
        i = afterBrace;
        continue;
      }
      if (body[cursor] === ';') {
        i = cursor + 1;
        continue;
      }
      i = cursor + 1;
      continue;
    }
    let depthBrace = 0;
    let depthParen = 0;
    let depthBracket = 0;
    while (cursor < body.length) {
      const skipped = skipStringOrComment(body, cursor);
      if (skipped !== cursor) {
        cursor = skipped;
        continue;
      }
      const ch = body[cursor];
      if (ch === '{') depthBrace += 1;
      else if (ch === '}') {
        if (depthBrace === 0) break;
        depthBrace -= 1;
      } else if (ch === '(') depthParen += 1;
      else if (ch === ')') depthParen -= 1;
      else if (ch === '[') depthBracket += 1;
      else if (ch === ']') depthBracket -= 1;
      else if (ch === ';' && depthBrace === 0 && depthParen === 0 && depthBracket === 0) {
        cursor += 1;
        break;
      }
      cursor += 1;
    }
    if (cursor >= body.length && (depthBrace > 0 || depthParen > 0 || depthBracket > 0)) {
      // An initializer that never balances: later members are not visible.
      truncatedAt = body.length;
    }
    members.push({
      name,
      modifiers,
      kind: 'field',
      body: '',
    });
    i = cursor;
  }
  return { members, truncatedAt };
}

/** One `class Name …` declaration located in source text. */
export type ScannedClassDeclaration = {
  name: string;
  /** Index of the `export` / `class` keyword that starts the declaration. */
  start: number;
  exported: boolean;
  /** Index just after the opening `{`, or null when no body could be located. */
  bodyStart: number | null;
  /** Index of the closing `}`; null when the body never closes (or was not found). */
  bodyEnd: number | null;
};

/**
 * Walk a class header from just after its name to the opening body brace.
 * Type parameters, `extends Base<{ a: 1 }>`, `implements A, B<C>` and call
 * expressions in `extends mixin(Base)` are skipped with balanced delimiters.
 * Returns the index of `{`, or null when the header cannot be walked.
 */
function findClassBodyBrace(content: string, from: number): number | null {
  let i = from;
  while (i < content.length) {
    const skipped = skipWsAndComments(content, i);
    if (skipped !== i) {
      i = skipped;
      continue;
    }
    const ch = content[i];
    if (ch === '{') return i;
    if (ch === ';') return null;
    if (ch === '<' || ch === '(' || ch === '[') {
      const close = ch === '<' ? '>' : ch === '(' ? ')' : ']';
      const after = skipBalanced(content, i, ch, close);
      if (after == null) return null;
      i = after;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      i = skipStringOrComment(content, i);
      continue;
    }
    i += 1;
  }
  return null;
}

/**
 * Locate class declarations. `exportedOnly` keeps the historic sensor scope:
 * `export class` / `export abstract class` (not `export default class`).
 * Otherwise any `class Name` in code (exported, default-exported, or local).
 * Declarations inside comments and strings are ignored.
 */
export function findClassDeclarations(
  content: string,
  options: { exportedOnly?: boolean } = {}
): ScannedClassDeclaration[] {
  const out: ScannedClassDeclaration[] = [];
  const headerRe = options.exportedOnly
    ? /\bexport\s+(?:abstract\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)/g
    : /(?:\b(export)\s+(?:default\s+)?)?(?:\babstract\s+)?\bclass\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  const code = maskStringsAndComments(content);
  let match: RegExpExecArray | null;
  while ((match = headerRe.exec(code)) !== null) {
    const name = (options.exportedOnly ? match[1] : match[2])!;
    const exported = options.exportedOnly === true || match[1] === 'export';
    const brace = findClassBodyBrace(content, match.index + match[0].length);
    if (brace == null) {
      out.push({ name, start: match.index, exported, bodyStart: null, bodyEnd: null });
      continue;
    }
    const after = skipBalanced(content, brace, '{', '}');
    out.push({
      name,
      start: match.index,
      exported,
      bodyStart: brace + 1,
      bodyEnd: after == null ? null : after - 1,
    });
  }
  return out;
}

/** Same length as `content`; string and comment characters become spaces (newlines kept). */
export function maskStringsAndComments(content: string): string {
  let out = '';
  let copied = 0;
  let i = 0;
  while (i < content.length) {
    const next = skipStringOrComment(content, i);
    if (next !== i) {
      out += content.slice(copied, i) + blankText(content.slice(i, next));
      copied = next;
      i = next;
      continue;
    }
    i += 1;
  }
  return out + content.slice(copied);
}

/** A non-class declaration whose body can hold `Name.member` members. */
export type ScannedMemberContainer = {
  kind: 'namespace' | 'object' | 'class-expression';
  /** Index just after the opening `{`. */
  bodyStart: number;
  /** Index of the closing `}` (content length when it never closes). */
  bodyEnd: number;
};

/**
 * Locate `namespace Name {` / `module Name {`, `const Name = {` (object literal) and
 * `const Name = class … {` (class expression) declarations of `name`, so a
 * `Name.member` symbol can be checked for membership in them as well as in
 * `class Name`. Strings, comments, and regex literals are ignored.
 */
export function findMemberContainers(content: string, name: string): ScannedMemberContainer[] {
  const out: ScannedMemberContainer[] = [];
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) return out;
  const code = maskStringsAndComments(content);
  const escaped = name.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  const re = new RegExp(
    `\\b(?:(namespace|module)\\s+${escaped}\\s*\\{|(?:const|let|var)\\s+${escaped}\\s*(?::[^=;]+?)?=(?!=|>)\\s*(class\\b)?)`,
    'g'
  );
  let match: RegExpExecArray | null;
  while ((match = re.exec(code)) !== null) {
    let brace: number | null;
    let kind: ScannedMemberContainer['kind'];
    if (match[1]) {
      kind = 'namespace';
      brace = match.index + match[0].length - 1;
    } else if (match[2]) {
      kind = 'class-expression';
      brace = findClassBodyBrace(content, match.index + match[0].length);
    } else {
      kind = 'object';
      const at = skipWsAndComments(content, match.index + match[0].length);
      brace = content[at] === '{' ? at : null;
    }
    if (brace == null) continue;
    const after = skipBalanced(content, brace, '{', '}');
    out.push({ kind, bodyStart: brace + 1, bodyEnd: after == null ? content.length : after - 1 });
  }
  return out;
}

/**
 * Top-level member names of an object-literal body: `name() {}`, `async name()`,
 * `*name()`, `name: …`, and shorthand `name,`. Nested braces/parens/brackets are
 * skipped so a key of an inner object is not a member of the outer one.
 */
export function objectLiteralMemberNames(body: string): string[] {
  const names: string[] = [];
  let i = 0;
  let expectKey = true;
  while (i < body.length) {
    const skipped = skipStringOrComment(body, i);
    if (skipped !== i) {
      i = skipped;
      expectKey = false;
      continue;
    }
    const ch = body[i]!;
    if (ch === '{' || ch === '(' || ch === '[') {
      const close = ch === '{' ? '}' : ch === '(' ? ')' : ']';
      i = skipBalanced(body, i, ch, close) ?? body.length;
      expectKey = false;
      continue;
    }
    if (ch === ',') {
      expectKey = true;
      i += 1;
      continue;
    }
    if (expectKey && /[A-Za-z_$]/.test(ch)) {
      let tok = readIdent(body, i);
      // `async name()`, `get name()`, `set name(v)`, `async *name()`: the modifier is not the key.
      while (tok && (tok.ident === 'async' || tok.ident === 'get' || tok.ident === 'set')) {
        let next = skipWsAndComments(body, tok.end);
        if (body[next] === '*') next = skipWsAndComments(body, next + 1);
        const peek = readIdent(body, next);
        if (!peek) break;
        tok = peek;
      }
      if (tok) {
        const after = skipWsAndComments(body, tok.end);
        if ('(:,<'.includes(body[after] ?? '') || after >= body.length) names.push(tok.ident);
        i = tok.end;
        expectKey = false;
        continue;
      }
    }
    if (expectKey && ch === '*') {
      i += 1;
      continue;
    }
    if (!/\s/.test(ch)) expectKey = false;
    i += 1;
  }
  return names;
}
