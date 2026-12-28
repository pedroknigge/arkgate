/**
 * Persistence-write evidence shared by ArkRules (`persistenceWrite` file hint) and
 * ArkOrder (`ARKORDER_XI_FIELD_WRITE`). One definition — no lockstep copies.
 *
 * Receiver-bound on purpose (ADR 0013: prefer false negatives): a write token only
 * counts when its receiver chain starts at a persistence client —
 *   - a conventional client name (`db`, `tx`, `client`, `prisma`, `prismaClient`, `drizzle`);
 *   - a client constructed inline (`new PrismaClient().billing.update(`, `drizzle(pool).update(`);
 *   - an identifier bound in this file to a driver constructor
 *     (`const orm = new PrismaClient()`, `private orm = new PrismaClient()`,
 *     `this.orm = new PrismaClient()`, `const sql = postgres(url)`);
 *   - an identifier annotated with a driver client type
 *     (`constructor(private readonly orm: PrismaClient)`, `db: Kysely<DB>`);
 *   - a named import from a local persistence module (`import { orm } from '../infra/orm'`).
 * `repo.update(` / `cache.set(` never count. Other shapes (a client passed through an
 * untyped parameter, an import from an unrecognized module name) stay silent.
 */

import { blankText, commentEnd, skipRegexLiteral, stringEnd } from './sourceText';

/** IO / ORM import evidence. postgres and drizzle-orm include package subpaths. */
const IO_IMPORT_HINT_RE =
  /\bfrom\s+['"](?:@?prisma\/client|@supabase\/|drizzle-orm(?:\/[^'"]+)?|postgres(?:\/[^'"]+)?|typeorm|knex|mongodb|pg|mysql2|mongoose|better-sqlite3|ioredis|redis|kysely|sequelize)['"]|require\(\s*['"](?:@?prisma\/client|pg|postgres(?:\/[^'"]+)?|drizzle-orm(?:\/[^'"]+)?|knex|typeorm|mongoose)/;

/** Path-alias / local db module (`@/lib/db`) without resolving tsconfig. */
const IO_ALIAS_IMPORT_RE =
  /\bfrom\s+['"](?:@\/|~\/)?(?:[\w.-]+\/)*(?:db|database|prisma|drizzle|orm)(?:\.[cm]?[jt]sx?)?['"]|require\(\s*['"](?:@\/|~\/)?(?:[\w.-]+\/)*(?:db|database|prisma|drizzle|orm)/;

/** Named imports from a local persistence module (same module names as IO_ALIAS_IMPORT_RE). */
const LOCAL_CLIENT_IMPORT_RE =
  /\bimport\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"](?:@\/|~\/)?(?:[\w.-]+\/)*(?:db|database|prisma|drizzle|orm)(?:\.[cm]?[jt]sx?)?['"]/g;

/** Conventional client identifiers (PrismaClient included via the /i flag). */
const PERSISTENCE_CLIENT_NAMES = [
  'db',
  'tx',
  'client',
  'prisma',
  'prismaClient',
  'drizzle',
] as const;

const WRITE_VERB_SOURCE =
  '(?:insert(?:One|Many)?|update(?:One|Many)?|upsert|delete(?:One|Many)?|createMany|create|replaceOne|findOneAnd(?:Update|Delete|Replace))';

const SQL_WRITE_RE =
  /\b(?:INSERT\s+INTO|(?<!\b(?:FOR(?:\s+NO\s+KEY)?|DO)\s)UPDATE(?:\s+ONLY)?(?!\s+(?:OF|SET)\b)|DELETE\s+FROM(?:\s+ONLY)?|MERGE\s+INTO|TRUNCATE(?:\s+TABLE)?(?:\s+ONLY)?)\s+(?:(?:(?:"[^"]*"|[A-Za-z_][\w$]*)\s*\.\s*)?(?:"[^"]*"|[A-Za-z_][\w$]*)|\$\{[^}]+\})/i;

const NOT_A_SQL_TAG =
  /^(?:await|return|throw|yield|new|typeof|void|delete|if|else|case|of|in|instanceof|async|function|class|const|let|var|import|export|from|as|default|type)$/;

const UPSERT_RE = /\bINSERT\s+INTO\b[\s\S]*?\bON\s+CONFLICT\b[\s\S]*?\bDO\s+UPDATE\s+SET\b[^;`]*/gi;

/** Call arguments with one level of nested parentheses: `({ log: fn() })`. */
const CALL_ARGS_SOURCE = '\\((?:[^()]|\\([^()]*\\))*\\)';

/** Receivers built inline: `new PrismaClient(...)` / `drizzle(...)`. */
const INLINE_CLIENT_SOURCE = `\\bnew\\s+PrismaClient\\s*${CALL_ARGS_SOURCE}|\\bdrizzle\\s*${CALL_ARGS_SOURCE}`;

/**
 * `const orm = new PrismaClient()` / `private orm = new PrismaClient()` /
 * `this.orm = new PrismaClient()` / `const sql = postgres(url)` / `db = drizzle(pool)`.
 */
const DRIVER_ASSIGNMENT_RE =
  /=(?![=>])\s*(?:await\s+)?(?:new\s+(?:PrismaClient|Pool|Client|MongoClient|Sequelize|Kysely|Knex)\b|(?:drizzle|knex|Knex|postgres)\s*\()/;
const DRIVER_BINDING_RE = new RegExp(
  `(?<![\\w$])([A-Za-z_$][\\w$]*)\\s*[?!]?\\s*(?::[^=;\\n]+)?${DRIVER_ASSIGNMENT_RE.source}`,
  'g'
);

/** `orm: PrismaClient` / `db: Kysely<DB>` / `tx: Prisma.TransactionClient` — params and fields. */
const DRIVER_TYPE_RE =
  /:\s*(?:Readonly\s*<\s*)?(?:Prisma\s*\.\s*TransactionClient|PrismaClient|Pool|PoolClient|MongoClient|Sequelize|Kysely|Knex|DataSource|EntityManager|NodePgDatabase|PostgresJsDatabase|BetterSQLite3Database|MySql2Database|LibSQLDatabase)\b/;
const DRIVER_ANNOTATION_RE = new RegExp(
  `(?<![\\w$])([A-Za-z_$][\\w$]*)\\s*[?!]?\\s*${DRIVER_TYPE_RE.source}`,
  'g'
);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const PERSISTENCE_IMPORT_RE = new RegExp(
  `${IO_IMPORT_HINT_RE.source}|${IO_ALIAS_IMPORT_RE.source}`
);

export function sourceImportsPersistenceDriverText(content: string): boolean {
  return PERSISTENCE_IMPORT_RE.test(content);
}

function collectFirstGroup(re: RegExp, content: string, names: Set<string>): void {
  for (const match of content.matchAll(re)) {
    if (match[1]) names.add(match[1]);
  }
}

/**
 * Identifiers that hold a persistence client in this file (sorted, unique): bound to a
 * driver constructor, annotated with a driver client type, or imported by name from a
 * local persistence module.
 */
function persistenceClientBindings(content: string): string[] {
  const names = new Set<string>();
  // The tail of each pattern is a cheap necessary condition for the whole pattern,
  // which tries an identifier at every position.
  if (DRIVER_ASSIGNMENT_RE.test(content)) collectFirstGroup(DRIVER_BINDING_RE, content, names);
  if (DRIVER_TYPE_RE.test(content)) collectFirstGroup(DRIVER_ANNOTATION_RE, content, names);
  if (content.includes('import') && /(?:db|database|prisma|drizzle|orm)/.test(content)) {
    for (const match of content.matchAll(LOCAL_CLIENT_IMPORT_RE)) {
      for (const element of (match[1] ?? '').split(',')) {
        const parts = element.trim().replace(/^type\s+/, '').split(/\s+as\s+/);
        const local = (parts[1] ?? parts[0] ?? '').trim();
        if (/^[A-Za-z_$][\w$]*$/.test(local)) names.add(local);
      }
    }
  }
  return [...names].sort();
}

/** Same length as `content`, with comments (and SQL `--` comments in templates) blanked. */
export function blankPersistenceComments(content: string): string {
  let out = '';
  let copied = 0;
  let i = 0;
  while (i < content.length) {
    const comment = commentEnd(content, i);
    if (comment > i) {
      out += content.slice(copied, i) + blankText(content.slice(i, comment));
      copied = comment;
      i = comment;
      continue;
    }
    const string = stringEnd(content, i);
    if (string > i) {
      const template = content[i] === '`' ? content.slice(i, string - 1) : '';
      if (template.includes('--')) {
        out +=
          content.slice(copied, i) +
          template.replace(/--[^\n`]*/g, (sqlComment) => ' '.repeat(sqlComment.length));
        copied = string - 1;
      }
      i = string;
      continue;
    }
    i = Math.max(content[i] === '/' ? skipRegexLiteral(content, i) : i, i + 1);
  }
  return out + content.slice(copied);
}

const isTagCharacter = (character: string): boolean => /[\w$]/.test(character);

/**
 * The matches of `(^|[^\w$])([A-Za-z_$][\w$]*)\s*` + a closed template literal, left to
 * right, found by looking back from each backtick instead of ahead from each identifier.
 */
function taggedTemplates(text: string): { tag: string; body: string }[] {
  const found: { tag: string; body: string }[] = [];
  let from = 0;
  let tick = text.indexOf('`');
  while (tick !== -1) {
    let end = tick;
    while (end > from && /\s/.test(text[end - 1]!)) end -= 1;
    let start = end;
    while (start > from && isTagCharacter(text[start - 1]!)) start -= 1;
    // A tag needs its own preceding character; the previous match consumed the one at `from - 1`.
    const isTag = start < end && !/\d/.test(text[start]!) && (start > from || from === 0);
    const close = isTag ? stringEnd(text, tick) : -1;
    if (close !== -1) {
      found.push({ tag: text.slice(start, end), body: text.slice(tick + 1, close - 1) });
      from = close;
    }
    tick = text.indexOf('`', close === -1 ? tick + 1 : close);
  }
  return found;
}

const SQL_WRITE_KEYWORD_RE = /INSERT|UPDATE|DELETE|MERGE|TRUNCATE/i;
const WRITE_CALL_RE = new RegExp(`\\.\\s*${WRITE_VERB_SOURCE}\\s*\\(`, 'i');

function receiverWriteRegExp(receiverSource: string): RegExp {
  return new RegExp(
    `(?:${receiverSource})(?:\\s*\\.\\s*[A-Za-z_]\\w*)*\\s*\\.\\s*${WRITE_VERB_SOURCE}\\s*\\(`,
    'i'
  );
}

const receiverNamesSource = (names: readonly string[]): string =>
  `\\b(?:${names.map(escapeRegExp).join('|')})(?![\\w$])`;

const CONVENTIONAL_WRITE_RE = receiverWriteRegExp(
  `${receiverNamesSource(PERSISTENCE_CLIENT_NAMES)}|${INLINE_CLIENT_SOURCE}`
);

/** `blanked` lets a caller that already blanked `content` share the text. */
export function sourceHasTaggedSqlWrite(
  content: string,
  blanked: () => string = () => blankPersistenceComments(content)
): boolean {
  if (!content.includes('`') || !SQL_WRITE_KEYWORD_RE.test(content)) return false;
  return taggedTemplates(blanked()).some(
    ({ tag, body }) =>
      SQL_WRITE_KEYWORD_RE.test(body) &&
      !NOT_A_SQL_TAG.test(tag) &&
      SQL_WRITE_RE.test(body.replace(UPSERT_RE, ' '))
  );
}

/**
 * Receiver-bound write evidence (ORM verb on a persistence client, or raw SQL write).
 * `blanked` lets a caller that already blanked `content` share the text.
 */
export function sourceHasPersistenceWrite(
  content: string,
  blanked: () => string = () => blankPersistenceComments(content)
): boolean {
  const text = blanked();
  if (SQL_WRITE_RE.test(text)) return true;
  if (!WRITE_CALL_RE.test(text)) return false;
  if (CONVENTIONAL_WRITE_RE.test(text)) return true;
  const bindings = persistenceClientBindings(text);
  return bindings.length > 0 && receiverWriteRegExp(receiverNamesSource(bindings)).test(text);
}
