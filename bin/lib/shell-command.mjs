/**
 * Small POSIX shell reader for the pre-shell hook: simple commands, words, redirects, heredocs.
 * It expands nothing. A word with a variable, a substitution, a glob or `~` is not literal, and
 * text it cannot read to the end gives no command at all.
 */

const OPERATOR_START = new Set([';', '&', '|', '(', ')', '\n']);
const RESERVED = new Set(['then', 'do', 'else', 'elif', 'if', 'while', 'until', '{', '}', '!', 'time']);

class Unreadable extends Error {}

class Reader {
  constructor(text) {
    this.text = text.replace(/\r\n/g, '\n');
    this.at = 0;
    this.heredocs = [];
    this.commands = [];
    this.current = { words: [], redirects: [] };
  }

  /** Index after the character that closes `$(`, `${`, a backtick or a process substitution. */
  skipNested(open, close) {
    let depth = 1;
    while (depth > 0) {
      const char = this.text[this.at];
      if (char === undefined) throw new Unreadable();
      this.at += 1;
      if (char === '\\') this.at += 1;
      else if (char === "'" && close !== '`') this.skipPast("'");
      else if (char === '"' && close !== '`') this.doubleQuoted();
      else if (char === close) depth -= 1;
      else if (char === open) depth += 1;
    }
  }

  skipPast(mark) {
    const end = this.text.indexOf(mark, this.at);
    if (end < 0) throw new Unreadable();
    const value = this.text.slice(this.at, end);
    this.at = end + mark.length;
    return value;
  }

  /** `$…` after the dollar sign, or a backtick: skipped, never expanded. */
  expansion(char) {
    if (char === '`') this.skipNested(null, '`');
    else if (this.text[this.at] === '(') { this.at += 1; this.skipNested('(', ')'); }
    else if (this.text[this.at] === '{') { this.at += 1; this.skipNested('{', '}'); }
  }

  doubleQuoted() {
    let value = '';
    let literal = true;
    for (;;) {
      const char = this.text[this.at];
      if (char === undefined) throw new Unreadable();
      this.at += 1;
      if (char === '"') return { value, literal };
      if (char === '\\') {
        const next = this.text[this.at] ?? '';
        this.at += 1;
        if (next !== '\n') value += '$`"\\'.includes(next) ? next : `\\${next}`;
      } else if (char === '$' || char === '`') {
        literal = false;
        this.expansion(char);
      } else value += char;
    }
  }

  /** One word, or null when the reader is at an operator. `quoted` matters for heredoc marks. */
  word() {
    let value = '';
    let literal = true;
    let quoted = false;
    let started = false;
    for (;;) {
      const char = this.text[this.at];
      if (char === undefined || char === ' ' || char === '\t' || char === '<' || char === '>' || OPERATOR_START.has(char)) break;
      started = true;
      this.at += 1;
      if (char === "'") {
        value += this.skipPast("'");
        quoted = true;
      } else if (char === '"') {
        const part = this.doubleQuoted();
        value += part.value;
        literal &&= part.literal;
        quoted = true;
      } else if (char === '\\') {
        const next = this.text[this.at] ?? '';
        this.at += 1;
        if (next !== '\n') value += next;
        quoted = true;
      } else if (char === '$' || char === '`') {
        literal = false;
        this.expansion(char);
      } else {
        if ('*?[{'.includes(char) || (char === '~' && value === '')) literal = false;
        value += char;
      }
    }
    return started ? { value, literal, quoted } : null;
  }

  blanks() {
    for (;;) {
      if (this.text[this.at] === ' ' || this.text[this.at] === '\t') this.at += 1;
      else if (this.text.startsWith('\\\n', this.at)) this.at += 2;
      else return;
    }
  }

  endCommand(separator) {
    if (this.current.words.length > 0 || this.current.redirects.length > 0) {
      this.commands.push({ ...this.current, separator });
    }
    this.current = { words: [], redirects: [] };
  }

  readHeredocs() {
    for (const redirect of this.heredocs.splice(0)) {
      const lines = [];
      for (;;) {
        if (this.at >= this.text.length) throw new Unreadable();
        const end = this.text.indexOf('\n', this.at);
        const raw = this.text.slice(this.at, end < 0 ? undefined : end);
        this.at = end < 0 ? this.text.length : end + 1;
        const line = redirect.stripTabs ? raw.replace(/^\t+/, '') : raw;
        if (line === redirect.mark) break;
        lines.push(line);
      }
      redirect.body = lines.length > 0 ? `${lines.join('\n')}\n` : '';
      redirect.bodyLiteral = redirect.quoted || !/[$`\\]/.test(redirect.body);
    }
  }

  redirect(fd = '1') {
    const operator = this.text.slice(this.at).match(/^(?:&>>|&>|>>|>\||>&|<>|>|<<<|<<-|<<|<&|<)/)[0];
    this.at += operator.length;
    if ((operator === '<' || operator === '>') && this.text[this.at] === '(') {
      this.at += 1;
      this.skipNested('(', ')');
      this.current.words.push({ value: '', literal: false });
      return;
    }
    this.blanks();
    const target = this.word();
    if (!target) throw new Unreadable();
    if (operator === '<<' || operator === '<<-') {
      const redirect = { type: 'heredoc', mark: target.value, quoted: target.quoted, stripTabs: operator === '<<-' };
      this.current.redirects.push(redirect);
      this.heredocs.push(redirect);
    } else if (operator === '<') this.current.redirects.push({ type: 'input', target });
    else if (/^(?:&?>>?|>\||<>)$/.test(operator)) {
      this.current.redirects.push({ type: 'output', target, fd, append: operator.endsWith('>>') || operator === '<>' });
    } else if (operator === '>&' && !/^(?:\d+-?|-)$/.test(target.value)) {
      this.current.redirects.push({ type: 'output', target, fd, append: false });
    }
  }

  read() {
    while (this.at < this.text.length) {
      this.blanks();
      const char = this.text[this.at];
      if (char === undefined) break;
      const first = this.current.words.length === 0;
      if (char === '#') {
        const end = this.text.indexOf('\n', this.at);
        this.at = end < 0 ? this.text.length : end;
      } else if (first && this.text.startsWith('((', this.at)) {
        this.at += 1;
        this.skipNested('(', ')');
      } else if (first && /^\[\[\s/.test(this.text.slice(this.at, this.at + 3))) {
        // `<` and `>` compare strings inside a test.
        this.skipPast(']]');
      } else if (char === '<' || char === '>' || /^&>/.test(this.text.slice(this.at, this.at + 2))) {
        this.redirect();
      } else if (/^\d+[<>]/.test(this.text.slice(this.at, this.at + 12))) {
        const [fd] = this.text.slice(this.at).match(/^\d+/);
        this.at += fd.length;
        this.redirect(fd);
      } else if (OPERATOR_START.has(char)) {
        const operator = this.text.slice(this.at).match(/^(?:&&|\|\||\|&|;;|[;&|()\n])/)[0];
        this.at += operator.length;
        this.endCommand(operator);
        if (operator === '\n') this.readHeredocs();
      } else {
        const word = this.word();
        if (first && word.literal && !word.quoted && RESERVED.has(word.value)) continue;
        this.current.words.push(word);
      }
    }
    if (this.heredocs.length > 0) throw new Unreadable();
    this.endCommand('');
    return this.commands;
  }
}

/** Simple commands in order, or [] when the text is not complete shell code. */
export function readShellCommands(text) {
  try {
    return new Reader(text).read();
  } catch (error) {
    if (error instanceof Unreadable) return [];
    throw error;
  }
}
