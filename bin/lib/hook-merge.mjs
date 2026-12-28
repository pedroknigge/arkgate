/**
 * Add Ark's hook groups to a host file that also holds user hooks, bring them up to date, and take
 * them out again.
 *
 * A person also edits these files: every object and array that the edit does not replace keeps its
 * source bytes. Only a container that changed is written again, with the indentation, line ends and
 * final newline of the file.
 */

import path from 'node:path';

import { viaHookRunner } from './package-manager.mjs';

/** Windows editors can put it at the start of a file. JSON does not allow it, so it is put aside. */
const BYTE_ORDER_MARK = '\uFEFF';
const withoutMark = (text) => (text?.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text);

const TOKEN = /"(?:[^"\\]|\\.)*"|[^\s,:\]}]+/y;

/** @param {string} source throws when it is not JSON */
export function readJsonSource(source) {
  const text = withoutMark(source);
  JSON.parse(text);
  const sources = new WeakMap();
  let at = 0;
  const skipSpace = () => {
    while (/\s/.test(text[at] ?? '')) at += 1;
  };
  const token = () => {
    TOKEN.lastIndex = at;
    const [found] = TOKEN.exec(text);
    at += found.length;
    return JSON.parse(found);
  };
  const members = (close, readMember) => {
    at += 1;
    skipSpace();
    while (text[at] !== close) {
      readMember();
      skipSpace();
      if (text[at] === ',') at += 1;
      skipSpace();
    }
    at += 1;
  };
  const read = () => {
    skipSpace();
    const start = at;
    let value;
    if (text[at] === '{') {
      value = {};
      members('}', () => {
        const key = token();
        skipSpace();
        at += 1;
        Object.defineProperty(value, key, { value: read(), configurable: true, enumerable: true, writable: true });
      });
    } else if (text[at] === '[') {
      value = [];
      members(']', () => value.push(read()));
    } else return token();
    sources.set(value, text.slice(start, at));
    return value;
  };
  return { value: read(), sources, text, mark: source === text ? '' : BYTE_ORDER_MARK };
}

/**
 * @param {unknown} value built from `document.value`; untouched parts are the same references
 * @param {{ sources: WeakMap<object, string>, text: string, mark: string } | null} document
 */
export function writeJsonSource(value, document) {
  const text = document?.text ?? '';
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const indent = text.match(/^\s*\{\r?\n([ \t]+)/)?.[1] ?? '  ';
  const write = (item, pad) => {
    if (!item || typeof item !== 'object') return JSON.stringify(item);
    const source = document?.sources.get(item);
    if (source !== undefined) return source;
    const isList = Array.isArray(item);
    const inner = pad + indent;
    const parts = isList
      ? item.map((entry) => inner + write(entry, inner))
      : Object.entries(item)
          .filter(([, entry]) => entry !== undefined)
          .map(([key, entry]) => `${inner}${JSON.stringify(key)}: ${write(entry, inner)}`);
    const [open, close] = isList ? '[]' : '{}';
    return parts.length === 0 ? open + close : `${open}${eol}${parts.join(`,${eol}`)}${eol}${pad}${close}`;
  };
  return (document?.mark ?? '') + write(value, '') + (text ? text.match(/\s*$/)[0] : '\n');
}

/** Why Ark cannot edit the text of a hook file, for the user who must repair it. */
export function hookFileProblem(text) {
  try {
    JSON.parse(withoutMark(text));
    return 'its "hooks" are not in the form that this host reads';
  } catch (error) {
    const comment = text.split('\n').findIndex((line) => /^\s*\/[/*]/.test(line));
    return `it is not JSON: ${comment < 0 ? error.message : `a comment at line ${comment + 1}`}`;
  }
}

const ARK_LAUNCHER = /(?:^|[\s/"'])(?:arkgate-mcp|ark-mcp)(?:\.mjs)?["']?(?=\s|$)/;
const ARK_HOOK_MODE = /(?<=^|\s)--(hook|session-context|stop-hook|shell-hook)(?:-repair)?(?=\s|$)/;
/**
 * What only an Ark command has, whatever starts it. `--hook --root .` alone is not enough: a tool of
 * the user can have the same flags, and Ark must not replace it or start its own hooks with it.
 */
const ARK_CONTRACT =
  /(?<=^|\s)--(?:(?:hook-repair|fail-on-new-smells|root-env)(?![\w-])|config(?:=|\s+)(?:"[^"]*|'[^']*|\S*)ark\.config\.json)/;
const FORMAT = /(?<=\s)--format(?:=|\s+)[^\s"']+/;
const SHELL_WORD = String.raw`(?:"[^"]*"|'[^']*'|[^\s"'|;&<>()])+`;
const ARK_ARGUMENT =
  String.raw`--(?:(?:hook|session-context|stop-hook|shell-hook|hook-repair|fail-on-new-smells)(?![\w=-])` +
  String.raw`|(?:root|root-env|config|format|manifest|tsconfig|policy-ack)(?:=|\s+)${SHELL_WORD})`;
const ARK_ARGUMENTS = new RegExp(String.raw`(?<=\s)${ARK_ARGUMENT}(?:\s+${ARK_ARGUMENT})*`, 'g');

/**
 * Launch text that a release of ArkGate generated: a package runner, or `node` on the installed
 * package. `viaHookRunner` gives the direct start as its package runner first.
 */
const GENERATED_PREFIX = new RegExp(
  '^(?:(?:npx(?: -y -p arkgate@[^\\s"\']+)?|npm exec(?: --)?|pnpm(?: --config\\.verify-deps-before-run=false)? exec' +
    '|yarn(?: --silent)?(?: run)?|bunx|bun x) (?:arkgate-mcp|ark-mcp)' +
    '|node "?(?:\\./|(?:\\.\\./)+|(?:\\$\\w+|\\$\\{\\w+(?::-[^}"]*)?\\}|%\\w+%)"?/(?:\\.\\./)*)?' +
    'node_modules/arkgate/bin/ark-mcp\\.mjs"?) $'
);

/** Antigravity compares the exact tool name; an older gate names retired tools only. */
const CURRENT_ANTIGRAVITY_TOOLS = 'write_file|edit_file|';
const RETIRED_ANTIGRAVITY_MATCHER = 'write_to_file|replace_file_content|multi_replace_file_content';

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * An Ark hook command in its parts. A hook with an Ark mode flag and other Ark flags is an Ark hook
 * whatever starts it; the text around the Ark arguments is the launcher.
 * @returns {{ mode: string, prefix: string, args: string, suffix: string } | null}
 */
function readArkCommand(command) {
  if (typeof command !== 'string') return null;
  for (const { 0: args, index } of command.matchAll(ARK_ARGUMENTS)) {
    const mode = args.match(ARK_HOOK_MODE)?.[1];
    const prefix = command.slice(0, index);
    if (!mode || !(ARK_LAUNCHER.test(prefix) || ARK_CONTRACT.test(command.slice(index)))) continue;
    return { mode, prefix, args, suffix: command.slice(index + args.length) };
  }
  return null;
}

/** True when ArkGate generated the launcher, so a new release replaces it with its own. */
function hasGeneratedLauncher({ prefix }) {
  return GENERATED_PREFIX.test(viaHookRunner(prefix));
}

/** Launch text of an Ark hook that a script of the project starts, or null for each other command. */
export function projectLauncherOf(command) {
  const found = readArkCommand(command);
  return found && !hasGeneratedLauncher(found) && !ARK_LAUNCHER.test(found.prefix) ? found.prefix : null;
}

/** Mode of an Ark hook command (`hook`, `stop-hook`, …), or null for a user hook. */
function arkHookMode(entry) {
  return isObject(entry) ? (readArkCommand(entry.command)?.mode ?? null) : null;
}

/**
 * Every Ark hook in a value, in document order, with the matcher of its group.
 * @returns {{ entry: object, matcher: unknown, command: NonNullable<ReturnType<typeof readArkCommand>> }[]}
 */
function listArkEntries(value, matcher) {
  if (!value || typeof value !== 'object') return [];
  const command = isObject(value) ? readArkCommand(value.command) : null;
  const bound = value.matcher ?? matcher;
  return [
    ...(command ? [{ entry: value, matcher: bound, command }] : []),
    ...Object.values(value).flatMap((child) => listArkEntries(child, bound)),
  ];
}

function arkEntriesInFile(text) {
  try {
    return listArkEntries(JSON.parse(withoutMark(text)));
  } catch {
    // An unreadable file starts nothing.
    return [];
  }
}

/** Every Ark hook mode that the text of a host hook file starts, in any event. */
export function arkHookModesInFile(text) {
  return new Set(arkEntriesInFile(text).map(({ command }) => command.mode));
}

/**
 * The project and the contract that a command serves. Two spellings of one contract are equal.
 * `directory` is where the host starts the command.
 */
function contractOf({ args, suffix }, directory) {
  const valueOf = (flag, standard) => {
    const found = new RegExp(String.raw`(?:^|\s)--${flag}(?:=|\s+)(${SHELL_WORD})`).exec(args + suffix)?.[1] ?? standard;
    const text = found.replace(/["']/g, '').replace(/\\/g, '/');
    return text.replace(/^(?:\$\{\w+(?::-[^}]*)?\}|\$\w+|%\w+%)(?=\/|$)/, '.');
  };
  const at = path.posix.join(directory, valueOf('root', '.')).replace(/(?<=.)\/$/, '');
  // Ark searches its contract upward, so the directory of the hook file is the project too.
  const root = at === directory ? '.' : at;
  const config = path.posix.normalize(valueOf('config', 'ark.config.json')).replace(/^(?:\.\.\/)+/, '');
  return `${root}\0${config.startsWith(`${root}/`) ? config.slice(root.length + 1) : config}`;
}

/** True when a write gate watches only tools that the generated gate does not watch. */
function watchesOtherTools(matcher, generatedMatcher) {
  const names = (value) => (typeof value === 'string' ? value.split('|').map((name) => name.trim()).filter(Boolean) : []);
  const generated = names(generatedMatcher);
  return names(matcher).length > 0 && !names(matcher).some((name) => generated.includes(name) || /^\.?\*$/.test(name));
}

/**
 * Tells which installed Ark hooks the generated ones replace: the same mode for the same contract.
 * A gate of another package, or of another tool, is not in the generated file, so it must stay.
 */
function replacedBy(generated, directory) {
  const wanted = listArkEntries(generated);
  return (entry, matcher) => {
    const command = isObject(entry) ? readArkCommand(entry.command) : null;
    return Boolean(command) && wanted.some(
      (item) =>
        item.command.mode === command.mode &&
        contractOf(item.command, directory) === contractOf(command, directory) &&
        !(command.mode === 'hook' && watchesOtherTools(matcher, item.matcher))
    );
  };
}

/** The items of one event without the hooks that `replaced` selects. An item is a group with `hooks`, or a hook. */
function withoutReplaced(items, replaced) {
  return items.flatMap((item) => {
    if (!isObject(item) || !Array.isArray(item.hooks)) return replaced(item, item?.matcher) ? [] : [item];
    const hooks = item.hooks.filter((entry) => !replaced(entry, item.matcher));
    if (hooks.length === item.hooks.length) return [item];
    return hooks.length > 0 ? [{ ...item, hooks }] : [];
  });
}

/** Modes in one array item: a Claude-style group with `hooks`, or a flat Cursor entry. */
function arkModesOf(item) {
  const entries = isObject(item) && Array.isArray(item.hooks) ? item.hooks : [item];
  return entries.map(arkHookMode).filter(Boolean);
}

function parseInputs(existingText, generatedText) {
  try {
    const document = existingText?.trim() ? readJsonSource(existingText) : null;
    const existing = document?.value ?? {};
    const generated = JSON.parse(generatedText);
    return isObject(existing) && isObject(generated) ? { document, existing, generated } : null;
  } catch {
    return null;
  }
}

/**
 * Upsert Ark's hooks into an existing hook file with events (`.claude/settings.json`,
 * `.codex/hooks.json`, `.grok/hooks/…`). Every other key, event and hook stays, and so does a
 * launcher of the project and the gate of another package. `resetArgs` also puts the generated
 * arguments back. Null when unreadable.
 */
export function mergeClaudeStyleArkHooks(existingText, generatedText, options, scaffold = () => ({})) {
  const parsed = parseInputs(existingText, generatedText);
  if (!parsed || !isObject(parsed.generated.hooks)) return null;
  const { document } = parsed;
  const existing = refreshArkEntries(parsed.existing, arkEntries(parsed.generated));
  const generated = withProjectLauncher(existing, parsed.generated, options);
  if (existing.hooks !== undefined && !isObject(existing.hooks)) return null;
  const replaced = replacedBy(generated, '.');
  const hooks = { ...existing.hooks };
  for (const [event, arkItems] of Object.entries(generated.hooks)) {
    const current = hooks[event] ?? [];
    if (!Array.isArray(current)) return null;
    hooks[event] = [...withoutReplaced(current, replaced), ...arkItems];
  }
  return writeJsonSource({ ...existing, ...scaffold(parsed), hooks }, document);
}

/** The same for `.cursor/hooks.json`, which also has a schema version. Null when unreadable. */
export function mergeCursorArkHook(existingText, generatedText, options) {
  return mergeClaudeStyleArkHooks(existingText, generatedText, options, ({ existing, generated }) => ({
    version: existing.version ?? generated.version ?? 1,
  }));
}

/** Upsert Ark's named hooks into an existing Antigravity hooks map. Null when unreadable. */
export function mergeAntigravityArkHook(existingText, generatedText, options) {
  const parsed = parseInputs(existingText, generatedText);
  if (!parsed || !isObject(parsed.generated['ark-write-gate'])) return null;
  const { document } = parsed;
  const directory = HOOK_FILES['.agents/hooks.json'].directory;
  const existing = refreshArkEntries(parsed.existing, arkEntries(parsed.generated));
  const generated = withProjectLauncher(existing, parsed.generated, { ...options, directory });
  const replaced = replacedBy(generated, directory);
  // A hook that another name starts already must not run twice.
  const others = Object.entries(existing).filter(([name]) => !Object.hasOwn(generated, name));
  const elsewhere = listArkEntries(Object.fromEntries(others))
    .filter(({ entry, matcher }) => replaced(entry, matcher))
    .map(({ command }) => command.mode);
  const named = Object.entries(generated)
    .filter(([, value]) => !listArkEntries(value).some(({ command }) => elsewhere.includes(command.mode)))
    .map(([name, value]) => [name, withKeptHooks(existing[name], value, replaced)]);
  return writeJsonSource({ ...existing, ...Object.fromEntries(named) }, document);
}

/** A generated named hook, with the hooks of the user and of other packages that its name has. */
function withKeptHooks(existing, generated, replaced) {
  const kept = Object.entries(isObject(existing) ? existing : {}).flatMap(([event, items]) => {
    const rest = Array.isArray(items) ? withoutReplaced(items, replaced) : [];
    return rest.length > 0 ? [[event, [...rest, ...(generated[event] ?? [])]]] : [];
  });
  return { ...generated, ...Object.fromEntries(kept) };
}

/**
 * Stable JSON for identity checks. The pinned `arkgate@x.y.z` never counts as an edit, and a
 * session hook from before `--format` is the same hook. The same holds for a direct start and its
 * package runner, the Antigravity matcher with the retired tool names only, and a Grok handler
 * from before `failClosed`.
 */
function arkHookIdentity(value) {
  const normalize = (item) => {
    if (typeof item === 'string') {
      return viaHookRunner(item)
        .replace(/arkgate@[^\s"']+/g, 'arkgate@*')
        .replace(/ --format [a-z]+/, '')
        .replace(/^(?=write_to_file\|)/, CURRENT_ANTIGRAVITY_TOOLS);
    }
    if (Array.isArray(item)) return item.map(normalize);
    if (item && typeof item === 'object') {
      return Object.fromEntries(
        Object.keys(item)
          .filter((key) => key !== 'failClosed' || item.type !== 'command')
          .sort()
          .map((key) => [key, normalize(item[key])])
      );
    }
    return item;
  };
  return JSON.stringify(normalize(value));
}

function removalResult(next, document) {
  return {
    status: 'removed',
    text: Object.keys(next).length === 0 ? null : writeJsonSource(next, document),
  };
}

/**
 * Inverse of the two event merges. `status`: `removed` (`text` null: nothing else remains, delete
 * the file), `absent` (no Ark entry), `customized` (an Ark entry was edited), `unreadable`.
 */
function removeEvents(existingText, generatedText) {
  const parsed = parseInputs(existingText, generatedText);
  if (!parsed?.document) return { status: 'unreadable' };
  const { document, existing } = parsed;
  const generated = withProjectLauncher(existing, parsed.generated);
  if (existing.hooks === undefined) return { status: 'absent' };
  if (!isObject(existing.hooks)) return { status: 'unreadable' };
  const hooks = { ...existing.hooks };
  let removed = 0;
  for (const [event, arkItems] of Object.entries(generated.hooks ?? {})) {
    if (hooks[event] === undefined) continue;
    if (!Array.isArray(hooks[event])) return { status: 'unreadable' };
    const arkIds = new Set(arkItems.map(arkHookIdentity));
    const arkOwned = hooks[event].filter((item) => arkModesOf(item).length > 0);
    if (arkOwned.some((item) => !arkIds.has(arkHookIdentity(item)))) return { status: 'customized' };
    if (arkOwned.length === 0) continue;
    removed += arkOwned.length;
    const kept = hooks[event].filter((item) => !arkOwned.includes(item));
    if (kept.length > 0) hooks[event] = kept;
    else delete hooks[event];
  }
  if (removed === 0) return { status: 'absent' };
  const next = { ...existing, hooks };
  if (Object.keys(hooks).length === 0) delete next.hooks;
  return { ...parsed, next, status: 'removed', document };
}

export function removeClaudeStyleArkHooks(existingText, generatedText) {
  const result = removeEvents(existingText, generatedText);
  return result.status === 'removed' ? removalResult(result.next, result.document) : result;
}

export function removeCursorArkHook(existingText, generatedText) {
  const result = removeEvents(existingText, generatedText);
  if (result.status !== 'removed') return result;
  const { next, generated } = result;
  // A bare `version` is the merge's own scaffold, not user content.
  if (Object.keys(next).length === 1 && next.version === (generated.version ?? 1)) delete next.version;
  return removalResult(next, result.document);
}

export function removeAntigravityArkHook(existingText, generatedText) {
  const parsed = parseInputs(existingText, generatedText);
  if (!parsed?.document) return { status: 'unreadable' };
  const { document, existing } = parsed;
  const generated = withProjectLauncher(existing, parsed.generated, HOOK_FILES['.agents/hooks.json']);
  const names = Object.keys(generated).filter((name) => Object.hasOwn(existing, name));
  if (names.length === 0) return { status: 'absent' };
  if (names.some((name) => arkHookIdentity(existing[name]) !== arkHookIdentity(generated[name]))) {
    return { status: 'customized' };
  }
  const next = { ...existing };
  for (const name of names) delete next[name];
  return removalResult(next, document);
}

/**
 * Session context is old on these hosts: when it is missing there, the user took it out. `directory`
 * is where the host starts a hook, and `variables` hold the project root for it. A host denies the
 * write when the gate exits 2, but Antigravity reads a deny only from a hook that exits 0.
 */
const HOOK_FILES = {
  '.claude/settings.json': { sessionIsOld: true, directory: '.', variables: ['CLAUDE_PROJECT_DIR'] },
  '.codex/hooks.json': { sessionIsOld: true, directory: '.', variables: ['CODEX_PROJECT_DIR'] },
  '.grok/hooks/ark-write-gate.json': {
    sessionIsOld: true, directory: '.', variables: ['GROK_WORKSPACE_ROOT', 'CLAUDE_PROJECT_DIR'],
  },
  '.cursor/hooks.json': { sessionIsOld: false, directory: '.', variables: ['CURSOR_PROJECT_DIR', 'CLAUDE_PROJECT_DIR'] },
  '.agents/hooks.json': { sessionIsOld: false, directory: '.agents', variables: [], ignoresExitCode: true },
};

/** The first entry of each Ark mode. */
function arkEntries(value) {
  return new Map(listArkEntries(value).reverse().map(({ entry, command }) => [command.mode, entry]));
}

/** The same value when `edit` changes no selected object, so its source bytes stay. */
function mapObjects(value, selects, edit) {
  if (!value || typeof value !== 'object') return value;
  if (selects(value)) return edit(value);
  if (Array.isArray(value)) {
    const items = value.map((item) => mapObjects(item, selects, edit));
    return items.some((item, index) => item !== value[index]) ? items : value;
  }
  const fields = Object.entries(value).map(([key, item]) => [key, mapObjects(item, selects, edit)]);
  return fields.some(([key, item]) => item !== value[key]) ? Object.fromEntries(fields) : value;
}

const mapArkEntries = (value, edit) => mapObjects(value, arkHookMode, edit);

/** The arguments of a project hook, with the host format that the generated command names. */
function withFormat({ args, suffix }, generatedArgs) {
  const format = FORMAT.exec(` ${generatedArgs}`)?.[0];
  if (!format || FORMAT.test(` ${args}${suffix}`)) return args;
  return args.replace(ARK_HOOK_MODE, (mode) => `${mode} ${format}`);
}

/**
 * Bring installed Ark entries up to date: a generated launcher becomes the newest generated one, a
 * launcher of the project stays byte for byte, and only a missing `--format` is added. The write
 * gate also gets what makes it hold: `failClosed` on a Grok handler, and the current tool names.
 */
function refreshArkEntries(value, generated) {
  const entries = mapArkEntries(value, (entry) => {
    const installed = readArkCommand(entry.command);
    const current = readArkCommand(generated.get(installed.mode)?.command);
    if (!current) return entry;
    const { prefix } = hasGeneratedLauncher(installed) ? current : installed;
    const command = prefix + withFormat(installed, current.args) + installed.suffix;
    const failClosed = entry.type === 'command' && entry.failClosed === undefined && generated.get(installed.mode).failClosed;
    if (command === entry.command && !failClosed) return entry;
    return { ...entry, ...(failClosed ? { failClosed } : {}), command };
  });
  return mapObjects(
    entries,
    (group) => group.matcher === RETIRED_ANTIGRAVITY_MATCHER && arkEntries(group).has('hook'),
    (group) => ({ ...group, matcher: CURRENT_ANTIGRAVITY_TOOLS + group.matcher })
  );
}

/** These hooks must never stop the work when they cannot start; only the write gate fails closed. */
const FAILS_OPEN = ['shell-hook', 'stop-hook'];

/**
 * The generated hooks as this project starts them. A hook that the project starts with its own
 * launcher keeps that command. A new session hook gets the launcher of the write gate. A new shell
 * or turn-end hook does not: a gate launcher can deny when it fails, and then a checkout without
 * packages could not even run the install command.
 */
function withProjectLauncher(existing, generated, { resetArgs = false, directory = '.' } = {}) {
  const installed = listArkEntries(existing).map(({ command }) => command);
  const gates = installed.filter(({ mode }) => mode === 'hook');
  return mapArkEntries(generated, (entry) => {
    const wanted = readArkCommand(entry.command);
    const serves = (command) => contractOf(command, directory) === contractOf(wanted, directory);
    const same = installed.filter((command) => command.mode === wanted.mode && serves(command));
    const own = same.find((command) => !hasGeneratedLauncher(command));
    const gate = gates.find(serves) ?? gates[0] ?? installed[0];
    const launcher = own ?? (same.length > 0 || FAILS_OPEN.includes(wanted.mode) ? null : gate);
    if (!launcher || hasGeneratedLauncher(launcher)) return entry;
    const args = own && !resetArgs ? withFormat(own, wanted.args) : wanted.args;
    return { ...entry, command: launcher.prefix + args + launcher.suffix };
  });
}

/**
 * Upgrade of a hook file that the user also edits: refresh the Ark entries that the user did not
 * change, add the Ark groups that the file does not have, and touch nothing else. A mode in
 * `offered` was installed before: when it is missing, the user took it out. Null when the file has
 * no Ark write gate, is unreadable, or is not a hook file; the same text when nothing changes.
 */
export function addMissingArkHooks(relativePath, existingText, generatedText, offered) {
  const file = HOOK_FILES[relativePath];
  const parsed = file && existingText ? parseInputs(existingText, generatedText) : null;
  if (!parsed) return null;
  const { document } = parsed;
  const existing = refreshArkEntries(parsed.existing, arkEntries(parsed.generated));
  const generated = withProjectLauncher(existing, parsed.generated, file);
  const skip = new Set(offered ?? (file.sessionIsOld ? ['session-context'] : []));
  for (const mode of arkEntries(existing).keys()) skip.add(mode);
  const missingOf = (value) => [...arkEntries(value).keys()].every((mode) => !skip.has(mode));
  if (!arkEntries(existing).has('hook')) return null;
  if (relativePath === '.agents/hooks.json') {
    const missing = Object.entries(generated).filter(([name, value]) => !Object.hasOwn(existing, name) && missingOf(value));
    if (missing.length === 0 && existing === parsed.existing) return existingText;
    return writeJsonSource({ ...existing, ...Object.fromEntries(missing) }, document);
  }
  if (!isObject(existing.hooks)) return null;
  const hooks = { ...existing.hooks };
  let added = 0;
  for (const [event, arkItems] of Object.entries(generated.hooks)) {
    const missing = arkItems.filter(missingOf);
    if (missing.length === 0) continue;
    if (hooks[event] !== undefined && !Array.isArray(hooks[event])) return null;
    hooks[event] = [...(hooks[event] ?? []), ...missing];
    added += missing.length;
  }
  if (added === 0 && existing === parsed.existing) return existingText;
  return writeJsonSource(added === 0 ? existing : { ...existing, hooks }, document);
}

/** True when an Ark entry that the user edited still starts another pinned version. */
function startsOtherVersion(text, generatedText) {
  const pins = (source) => [...source.matchAll(/arkgate@[^\s"']+(?=\s+(?:arkgate|ark)-mcp)/g)].map(([pin]) => pin);
  const current = new Set(pins(generatedText));
  return pins(text).some((pin) => !current.has(pin));
}

/** Hook modes that a release installs in this file, or undefined for a file that is not a hook file. */
export function offeredHookModes(relativePath, generatedText) {
  return Object.hasOwn(HOOK_FILES, relativePath) ? [...arkHookModesInFile(generatedText)].sort() : undefined;
}

/** True when the project starts an Ark hook of this file with its own launcher. */
export function hasProjectLauncher(text) {
  return arkEntriesInFile(text).some(({ command }) => !hasGeneratedLauncher(command));
}

/**
 * Upgrade of a hook file that also holds user settings or a launcher of the project. A new template
 * must not block the upgrade or replace the user's keys. `recordsTemplate` is false while the file
 * still starts another version: the manifest must not call such a file upgraded.
 * @returns {{ classified: object, desiredContent: string, reason?: string, recordsTemplate?: boolean }}
 */
export function planHookFileUpgrade({ relativePath, classified, currentContent, targetContent, offered }) {
  const asIs = { classified, desiredContent: targetContent };
  const edited = ['customized', 'conflicted'].includes(classified.state);
  if (!edited && !(classified.state === 'stale' && hasProjectLauncher(currentContent))) return asIs;
  const merged = addMissingArkHooks(relativePath, currentContent, targetContent, offered);
  if (merged === null) return asIs;
  const recordsTemplate = !startsOtherVersion(merged, targetContent);
  if (merged !== currentContent) {
    return {
      classified: { state: 'stale', managed: true, requiresConsent: false },
      desiredContent: merged,
      reason: 'hook-groups-updated',
      recordsTemplate,
    };
  }
  if (!recordsTemplate) return asIs;
  return {
    classified: { ...classified, state: 'customized', requiresConsent: false },
    desiredContent: targetContent,
    recordsTemplate,
  };
}

/**
 * Each distinct launcher in the Ark hook files, as a command that only prints the session context,
 * with the directory and the variables that its host gives it. `gates` names the files whose write
 * gate uses it, and when that host denies the write if the gate does not start.
 * The pinned `npx -y -p arkgate@x` form is left out: it can only fetch a package.
 * @param {(relativePath: string) => string | null} readText
 * @returns {{ command: string, directory: string, variables: string[], files: string[], gates: { file: string, denies: 'always'|'exit-2'|'never' }[] }[]}
 */
export function hookLauncherProbes(readText) {
  const probes = new Map();
  for (const [file, { directory, variables, ignoresExitCode }] of Object.entries(HOOK_FILES)) {
    let text = null;
    try {
      text = readText(file);
    } catch {
      // No hook file: no command to start.
    }
    for (const { entry, command: { mode, prefix, args, suffix } } of arkEntriesInFile(text)) {
      if (/^npx -y -p arkgate@/.test(prefix)) continue;
      const contract = args.match(new RegExp(String.raw`--(?:root|config)(?:=|\s+)${SHELL_WORD}`, 'g')) ?? [];
      const command = `${prefix}${['--session-context', ...contract].join(' ')}${suffix}`;
      // The same text is not the same start where a host does not set the variable in it.
      const named = /_(?:PROJECT_DIR|WORKSPACE_ROOT)\b/.test(command) ? variables : [];
      const key = JSON.stringify([directory, named, command]);
      const probe = probes.get(key) ?? { command, directory, variables: [], files: [], gates: [] };
      probe.variables = [...new Set([...probe.variables, ...variables])];
      if (!probe.files.includes(file)) probe.files.push(file);
      if (mode === 'hook' && !probe.gates.some((gate) => gate.file === file)) {
        const denies = entry.failClosed === true ? 'always' : ignoresExitCode ? 'never' : 'exit-2';
        probe.gates.push({ file, denies });
      }
      probes.set(key, probe);
    }
  }
  return [...probes.values()];
}
