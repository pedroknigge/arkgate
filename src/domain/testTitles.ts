/**
 * Titles of the tests that a file declares and that a runner does not leave out.
 *
 * ArkRules coverage (ADR 0014) reads them as evidence. The scan is linear in the source size
 * and works on masked text, so a title in a comment, a string or a template is not a test.
 */
import { callArgumentsStart, readSourceText } from './sourceText';

/** Any name that ends as a test function does; `readTestTitles` decides which ones are. */
const CALLEE_RE = /(?<![\w$#])[\w$]*(?:describe|it|test|context)\b(?!\$)/gi;
const BUILT_IN_RE = /^[xf]?(?:describe|it|test|context)$/;
/** A custom test function: `dbIt`, `orderTest`, `db_test`; not `emit` or `createContext`. */
const CUSTOM_NAME_RE = /(?:[Dd]escribe|DESCRIBE|[Tt]est|TEST|It|[\d_$](?:it|IT))$/;
const OTHER_WORD_RE = /(?:^(?:at|con|pro)|[lL]a|[vV]i)test$/;
const DISABLED_NAME_RE = /^(?:x|skip)_?(?:describe|it|test|context)$/i;
/** `import { test as base }`, `const dbIt = base.extend(...)`, `const slowIt = it.skip`. */
const ALIAS_RE =
  /\b([xf]?(?:describe|it|test|context))\s+as\s+([\w$]+)|\b(?:const|let|var)\s+([\w$]+)\s*(?::[^=;\n]{1,200})?=\s*([\w$]+)((?:\s*\.\s*[\w$]+)*)/g;

/** The test still runs. The second line is the vocabulary of `@effect/vitest`. */
const RUNNING_MODIFIERS = new Set([
  'only', 'concurrent', 'sequential', 'serial', 'parallel', 'shuffle', 'describe',
  'effect', 'live', 'scoped', 'scopedLive',
]);
/** Parameterized tests: a table comes before the title. */
const TABLE_MODIFIERS = new Set(['each', 'for', 'prop']);
/** The test does not run, or it passes only when its body fails. */
const DISABLED_MODIFIERS = new Set(['skip', 'todo', 'fixme', 'fails', 'fail', 'failing']);
/** The run decides: the title proves nothing, the tests inside are judged on their own. */
const CONDITIONAL_MODIFIERS = new Set(['skipIf', 'runIf', 'todoIf', 'if']);

const DISABLED_OPTION_RE = /(?<![\w$.])(?:skip|todo)\s*:\s*(?:true\b|['"`])/;

/** For each `(` and `{` of the text, the index of its partner; the text length when it has none. */
function closingBrackets(bare: string): Map<number, number> {
  const closes = new Map<number, number>();
  const parens: number[] = [];
  const braces: number[] = [];
  for (let i = 0; i < bare.length; i += 1) {
    const ch = bare[i];
    if (ch === '(') parens.push(i);
    else if (ch === '{') braces.push(i);
    else if (ch === ')' || ch === '}') {
      const open = (ch === ')' ? parens : braces).pop();
      if (open !== undefined) closes.set(open, i);
    }
  }
  return closes;
}

/** Names that the file binds to a test function, and whether that function leaves its tests out. */
function testAliases(bare: string): Map<string, boolean> {
  const aliases = new Map<string, boolean>();
  for (const [, imported, renamed, name, root, chain] of bare.matchAll(ALIAS_RE)) {
    if (imported) aliases.set(renamed!, imported.startsWith('x'));
    else {
      const members = chain!.split('.').map((member) => member.trim());
      const known = BUILT_IN_RE.test(root!) || aliases.has(root!);
      if (!known && members.at(-1) !== 'extend') continue;
      const disabled = aliases.get(root!) ?? DISABLED_NAME_RE.test(root!);
      aliases.set(name!, disabled || members.some((member) => DISABLED_MODIFIERS.has(member)));
    }
  }
  return aliases;
}

/** `open` is -1 when the chain does not end in a call; `end` is then where reading stopped. */
type TestCall = { open: number; end: number; disabled: boolean; conditional: boolean };

export function readTestTitles(file: string, content: string): string[] {
  const { bare } = readSourceText(file, content);
  let brackets: Map<number, number> | undefined;
  const closeOf = (open: number) => (brackets ??= closingBrackets(bare)).get(open) ?? bare.length;
  const skipSpace = (index: number) => {
    let next = index;
    while (/\s/.test(bare[next] ?? '')) next += 1;
    return next;
  };

  /** Index after the literal at `index`, or -1. The mask left only its quotes and its `${…}`. */
  const literalEnd = (index: number): number => {
    const quote = bare[index];
    if (quote === "'" || quote === '"') {
      const close = bare.indexOf(quote, index + 1);
      return close === -1 ? -1 : close + 1;
    }
    if (quote !== '`') return -1;
    for (let i = index + 1; i < bare.length; i += 1) {
      if (bare[i] === '`') return i + 1;
      if (bare[i] === '$' && bare[i + 1] === '{') i = closeOf(i + 1);
    }
    return -1;
  };

  /** From the end of `it`, over `.only` and `.each(table)`, to the call that has the title. */
  const testCall = (index: number, disabledName: boolean): TestCall => {
    let disabled = disabledName;
    let conditional = false;
    let i = index;
    for (;;) {
      const at = skipSpace(i);
      const modifier = bare[at] === '.' ? /^\s*([\w$]+)/.exec(bare.slice(at + 1, at + 64)) : null;
      if (!modifier) {
        const open = callArgumentsStart(bare, i);
        return { open, end: open === -1 ? i : closeOf(open), disabled, conditional };
      }
      const name = modifier[1]!;
      i = at + 1 + modifier[0].length;
      const hasTable = TABLE_MODIFIERS.has(name) || CONDITIONAL_MODIFIERS.has(name);
      if (!hasTable && !RUNNING_MODIFIERS.has(name) && !DISABLED_MODIFIERS.has(name)) {
        return { open: -1, end: i, disabled, conditional };
      }
      disabled ||= DISABLED_MODIFIERS.has(name);
      conditional ||= CONDITIONAL_MODIFIERS.has(name);
      if (!hasTable) continue;
      const open = callArgumentsStart(bare, i);
      const end = open === -1 ? literalEnd(skipSpace(i)) : closeOf(open) + 1;
      if (end === -1) return { open: -1, end: i, disabled, conditional };
      i = end;
    }
  };

  /** Start of the argument after the one at `index`, or -1. */
  const nextArgument = (index: number, end: number): number => {
    for (let i = index; i < end; i += 1) {
      if (bare[i] === '(' || bare[i] === '{') i = closeOf(i);
      else if (bare[i] === ',') {
        const start = skipSpace(i + 1);
        return start < end ? start : -1;
      }
    }
    return -1;
  };

  let aliases: Map<string, boolean> | undefined;
  /** Whether the test function `name` leaves its tests out; undefined when it is not one. */
  const disabledBy = (name: string): boolean | undefined => {
    if (BUILT_IN_RE.test(name)) return name.startsWith('x');
    const alias = (aliases ??= testAliases(bare)).get(name);
    if (alias !== undefined) return alias;
    return CUSTOM_NAME_RE.test(name) && !OTHER_WORD_RE.test(name)
      ? DISABLED_NAME_RE.test(name)
      : undefined;
  };

  const titles: string[] = [];
  const callee = new RegExp(CALLEE_RE);
  for (let match = callee.exec(bare); match; match = callee.exec(bare)) {
    const name = match[0];
    const disabledName = disabledBy(name);
    if (disabledName === undefined) continue;
    const before = bare.slice(Math.max(0, match.index - 64), match.index);
    if (/\bnew\s+(?:[\w$]+\.)*$/.test(before)) continue;
    const call = testCall(match.index + name.length, disabledName);
    callee.lastIndex = Math.max(callee.lastIndex, call.open === -1 ? call.end : call.open);
    if (call.open === -1) continue;
    const start = skipSpace(call.open + 1);
    const titleEnd = literalEnd(start);
    const second = titleEnd === -1 ? -1 : nextArgument(titleEnd, call.end);
    if (
      call.disabled ||
      (bare[second] === '{' &&
        DISABLED_OPTION_RE.test(bare.slice(second, Math.min(closeOf(second), second + 1024))))
    ) {
      callee.lastIndex = call.end;
      continue;
    }
    // `pattern.test('text')` and `isTest('text')` are not tests; `Deno.test('title', body)` is.
    const needsBody = !BUILT_IN_RE.test(name) || /\.\s*$/.test(before);
    if (titleEnd === -1 || call.conditional || (needsBody && second === -1)) continue;
    titles.push(content.slice(start + 1, titleEnd - 1));
  }
  return titles;
}
