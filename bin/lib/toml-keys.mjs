/**
 * The key paths of a TOML text. Host configs are user files: this only answers "is that key
 * defined, and how" before Ark adds or changes a table, so values are skipped, not decoded.
 */
const BLANK = /(?:[ \t\r\n]|#[^\n]*)*/y;
const SPACE = /[ \t]*/y;
const LINE_END = /[ \t]*(?:#[^\n]*)?(?:\r?\n|$)/y;
const KEY = /[A-Za-z0-9_-]+|"(?:\\.|[^"\\\n])*"|'[^'\n]*'/y;
const STRING = /"""(?:\\[\s\S]|[^\\])*?"{3,5}|'''[\s\S]*?'{3,5}|"(?:\\.|[^"\\\n])*"|'[^'\n]*'/y;
/** One bare word; only a date can be followed by a space and its time. */
const SCALAR = /[^\s,#[\]{}"'=]+(?: \d\d:[^\s,#[\]{}"'=]+)?/y;

/**
 * Every key the text defines, in order. `form` is `table` for a `[header]`, `inline` for a key
 * whose value is an inline table, `value` for any other key. Null when the text is not TOML.
 * @returns {Array<{ path: string[], form: 'table' | 'inline' | 'value' }> | null}
 */
export function tomlKeys(text) {
  const keys = [];
  let at = 0;
  const take = (pattern) => {
    pattern.lastIndex = at;
    const token = pattern.exec(text)?.[0];
    if (token === undefined) throw new SyntaxError(`Unexpected TOML at offset ${at}`);
    at += token.length;
    return token;
  };
  const accept = (literal) => {
    if (!text.startsWith(literal, at)) return false;
    at += literal.length;
    return true;
  };
  const expect = (literal) => {
    if (!accept(literal)) throw new SyntaxError(`Expected ${literal} at offset ${at}`);
  };
  const keyPath = () => {
    const parts = [];
    do {
      take(SPACE);
      const token = take(KEY);
      parts.push(
        token[0] === '"' ? JSON.parse(token) : token[0] === "'" ? token.slice(1, -1) : token
      );
      take(SPACE);
    } while (accept('.'));
    return parts;
  };
  const list = (close, item) => {
    for (take(BLANK); !accept(close); take(BLANK)) {
      item();
      take(BLANK);
      if (!accept(',') && !text.startsWith(close, at)) {
        throw new SyntaxError(`Expected , or ${close} at offset ${at}`);
      }
    }
  };
  // `parent` is null inside an array: its tables are not reachable by a key path.
  const assignment = (parent) => {
    const path = [...(parent ?? []), ...keyPath()];
    expect('=');
    take(SPACE);
    if (parent) keys.push({ path, form: text[at] === '{' ? 'inline' : 'value' });
    value(parent ? path : null);
  };
  const value = (path) => {
    if (accept('{')) list('}', () => assignment(path));
    else if (accept('[')) list(']', () => value(null));
    else take(text[at] === '"' || text[at] === "'" ? STRING : SCALAR);
  };

  try {
    let table = [];
    accept('\uFEFF');
    for (take(BLANK); at < text.length; take(BLANK)) {
      if (accept('[')) {
        const array = accept('[');
        table = keyPath();
        expect(array ? ']]' : ']');
        keys.push({ path: table, form: 'table' });
      } else {
        assignment(table);
      }
      take(LINE_END);
    }
    return keys;
  } catch {
    return null;
  }
}
