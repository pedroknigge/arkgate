/**
 * Field-install surfaces: baseline flag sync, package pin, false-green contract risk.
 *
 * Kept out of agent-gates.mjs so gate install / MCP / skills stay scannable.
 * Zero coupling to template emission — pure-ish FS helpers + package.json mutators.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const __packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function arkPackageVersion() {
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(__packageRoot, 'package.json'), 'utf8')
    );
    return typeof pkg.version === 'string' ? pkg.version : null;
  } catch {
    return null;
  }
}

function matchingDelimiter(text, openIndex, openChar, closeChar) {
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let index = openIndex; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === openChar) depth += 1;
    else if (char === closeChar && --depth === 0) return index;
  }
  return -1;
}

function compareJsonKeys(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function jsonKeysAreSorted(keys) {
  for (let index = 1; index < keys.length; index += 1) {
    if (compareJsonKeys(keys[index - 1], keys[index]) > 0) return false;
  }
  return true;
}

/** Exclusive end index of one JSON value. Nested objects and arrays are skipped. */
function endOfJsonValue(source, start, limit) {
  if (start >= limit) return limit;
  const char = source[start];
  if (char === '"') {
    let escaped = false;
    for (let index = start + 1; index < limit; index += 1) {
      const current = source[index];
      if (escaped) escaped = false;
      else if (current === '\\') escaped = true;
      else if (current === '"') return index + 1;
    }
    return limit;
  }
  if (char === '{' || char === '[') {
    const close =
      char === '{'
        ? matchingDelimiter(source, start, '{', '}')
        : matchingDelimiter(source, start, '[', ']');
    return close === -1 ? limit : close + 1;
  }
  let index = start;
  while (index < limit && !/[\s,}\]]/.test(source[index])) index += 1;
  return index === start ? Math.min(start + 1, limit) : index;
}

/** Top-level keys of the object that opens at `open` and closes at `close`. */
function objectProperties(source, open, close) {
  const props = [];
  let index = open + 1;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  while (index < close) {
    const char = source[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
      index += 1;
      continue;
    }
    if (char === '"') {
      if (depth === 0) {
        const keyStart = index;
        index += 1;
        let key = '';
        while (index < close) {
          const current = source[index];
          if (current === '\\') {
            key += source[index + 1] ?? '';
            index += 2;
            continue;
          }
          if (current === '"') break;
          key += current;
          index += 1;
        }
        index += 1;
        while (index < close && /\s/.test(source[index])) index += 1;
        if (source[index] === ':') index += 1;
        while (index < close && /\s/.test(source[index])) index += 1;
        const valueEnd = endOfJsonValue(source, index, close);
        props.push({ key, start: keyStart, valueStart: index, end: valueEnd });
        index = valueEnd;
        continue;
      }
      quoted = true;
      index += 1;
      continue;
    }
    if (char === '{' || char === '[') depth += 1;
    else if (char === '}' || char === ']') depth -= 1;
    index += 1;
  }
  return props;
}

/** Text between the start of the line and `index`. */
function linePrefix(source, index) {
  return source.slice(source.lastIndexOf('\n', index - 1) + 1, index);
}

/**
 * Insert a property before `prop`, keeping the following keys in place.
 * The new line carries the comma because another property follows it.
 */
function insertJsonPropertyBefore(source, prop, key, encoded, eol, multiline) {
  const indent = linePrefix(source, prop.start);
  if (!multiline || indent.trim() !== '') {
    const [colon, comma] = multiline ? [': ', ', '] : [':', ','];
    return `${source.slice(0, prop.start)}${key}${colon}${encoded}${comma}${source.slice(prop.start)}`;
  }
  const lineStart = prop.start - indent.length;
  return `${source.slice(0, lineStart)}${indent}${key}: ${encoded},${eol}${source.slice(lineStart)}`;
}

/** Root-level properties of a package.json text. A nested key with the same name is not one. */
function rootProperties(source) {
  const open = source.indexOf('{');
  const close = open === -1 ? -1 : matchingDelimiter(source, open, '{', '}');
  if (close === -1) throw new Error('Unbalanced package.json object');
  return { close, props: objectProperties(source, open, close) };
}

function parsePackageJson(text) {
  return JSON.parse(text.replace(/^\uFEFF/, ''));
}

/** A package.json edit must parse and must change exactly one key; anything else is not written. */
function assertOnlyKeySet(source, next, section, name, value) {
  const before = parsePackageJson(source);
  let after = null;
  try {
    after = parsePackageJson(next);
  } catch {
    // Reported below.
  }
  const expected = { ...before, [section]: { ...before[section], [name]: value } };
  if (!isDeepStrictEqual(after, expected)) {
    throw new Error(
      `Could not add "${name}" to ${section} in package.json without damage. The file was not changed; add it by hand.`
    );
  }
  return next;
}

/**
 * Insert `"name": value` into a top-level package.json object section (created at
 * the end of the root object when absent) while preserving indentation, line
 * endings, and single-line vs multi-line layout. Never replaces an existing key;
 * callers check for it first. Throws when the result is not the same file plus that key.
 *
 * When the section's keys are already in ascending order, the new key is inserted
 * in that order. Otherwise it is appended and the existing keys stay put.
 *
 * @param {string} source package.json text
 * @param {string} section top-level key, e.g. `scripts` or `devDependencies`
 * @param {string} name property name
 * @param {string} value property value (JSON-encoded here)
 */
export function addPackageJsonPropertyPreservingFormat(source, section, name, value) {
  return assertOnlyKeySet(source, insertPackageJsonProperty(source, section, name, value), section, name, value);
}

function insertPackageJsonProperty(source, section, name, value) {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const indentUnit = source.match(/\r?\n([ \t]+)"[^"\n]+"\s*:/)?.[1] ?? '  ';
  const encoded = JSON.stringify(value);
  const key = JSON.stringify(name);
  const root = rootProperties(source);
  const multiline = /\r?\n/.test(source.trim());
  const found = root.props.findLast((prop) => prop.key === section);

  if (found) {
    const open = found.valueStart;
    if (source[open] !== '{') throw new Error(`"${section}" in package.json is not an object`);
    const close = found.end - 1;
    const props = objectProperties(source, open, close);
    const keys = props.map((prop) => prop.key);
    if (props.length > 0 && !keys.includes(name) && jsonKeysAreSorted(keys)) {
      const before = props.find((prop) => compareJsonKeys(name, prop.key) < 0);
      if (before) return insertJsonPropertyBefore(source, before, key, encoded, eol, multiline);
    }
    if (!multiline) {
      const at = props.at(-1)?.end ?? close;
      return `${source.slice(0, at)}${props.length > 0 ? ',' : ''}${key}:${encoded}${source.slice(at)}`;
    }
    if (props.length === 0) {
      const lead = linePrefix(source, found.start);
      const closingIndent = lead.trim() === '' ? lead : '';
      return `${source.slice(0, open + 1)}${eol}${closingIndent}${indentUnit}${key}: ${encoded}${eol}${closingIndent}${source.slice(close)}`;
    }
    const last = props.at(-1);
    const lastIndent = linePrefix(source, last.start);
    const separator = lastIndent.trim() === '' ? `,${eol}${lastIndent}` : ', ';
    return `${source.slice(0, last.end)}${separator}${key}: ${encoded}${source.slice(last.end)}`;
  }

  const sectionKey = JSON.stringify(section);
  const last = root.props.at(-1);
  const at = last ? last.end : source.indexOf('{') + 1;
  const separator = last ? ',' : '';
  if (!multiline) {
    return `${source.slice(0, at)}${separator}${sectionKey}:{${key}:${encoded}}${source.slice(at)}`;
  }
  const rest = source.slice(at);
  const closing = /^\s*\n/.test(rest) ? rest : `${eol}${rest.trimStart()}`;
  return `${source.slice(0, at)}${separator}${eol}${indentUnit}${sectionKey}: {${eol}${indentUnit}${indentUnit}${key}: ${encoded}${eol}${indentUnit}}${closing}`;
}

function addDevDependencyPreservingFormat(source, version) {
  return addPackageJsonPropertyPreservingFormat(source, 'devDependencies', 'arkgate', version);
}

function replaceArkgateDependencyPreservingFormat(source, section, version) {
  const parent = rootProperties(source).props.findLast((prop) => prop.key === section);
  const pin = objectProperties(source, parent.valueStart, parent.end - 1).findLast(
    (prop) => prop.key === 'arkgate'
  );
  const next = `${source.slice(0, pin.valueStart)}${JSON.stringify(version)}${source.slice(pin.end)}`;
  return assertOnlyKeySet(source, next, section, 'arkgate', version);
}

/** True when a caret/tilde/exact pin is an older semver than the CLI. Non-semver stays. */
function pinCoreIsBehind(declaredPin, cliVersion) {
  const pinCore = String(declaredPin).replace(/^[\^~>=<\s]+/, '').split(/\s+/)[0];
  const pinParts = pinCore.split('.').map((p) => Number.parseInt(p, 10));
  const cliParts = String(cliVersion).split('.').map((p) => Number.parseInt(p, 10));
  if (
    pinParts.length < 1 ||
    cliParts.length < 1 ||
    !pinParts.every((n) => Number.isFinite(n)) ||
    !cliParts.every((n) => Number.isFinite(n))
  ) {
    return false;
  }
  for (let i = 0; i < 3; i += 1) {
    const p = pinParts[i] ?? 0;
    const c = cliParts[i] ?? 0;
    if (p < c) return true;
    if (p > c) return false;
  }
  return false;
}

const ARK_CHECK_BIN_RE = /\b(?:ark-check|arkgate-check)(?:\.mjs|\.js)?\b/;
const ARK_CHECK_RUNNER_RE =
  /(?:^|[\s"'`;|&])(?:npx|pnpm|yarn|npm|bunx?|node)(?:\s|$)/;
const GITHUB_RUN_KEY_RE = /^\s*(?:-\s+)?run:\s+/;
const YAML_CHECK_JOB_ID_RE =
  /^\s*(?:-\s+)?['"]?(?:ark-check|arkgate-check)['"]?\s*:/;
const YAML_CONCURRENCY_GROUP_RE = /^\s*group:\s+/;

/**
 * True when the line invokes ark-check / arkgate-check (npx/pnpm/yarn/npm/node/run).
 * YAML concurrency.group and job-id keys that only contain the name are not invocations.
 */
function isArkCheckInvocationLine(command) {
  if (typeof command !== 'string' || !command.trim()) return false;
  if (/^\s*#/.test(command)) return false;
  if (YAML_CHECK_JOB_ID_RE.test(command)) return false;
  if (YAML_CONCURRENCY_GROUP_RE.test(command)) return false;
  if (!ARK_CHECK_BIN_RE.test(command)) return false;
  return ARK_CHECK_RUNNER_RE.test(command) || GITHUB_RUN_KEY_RE.test(command);
}

/**
 * Ensure a check command string includes `--baseline <file>`.
 * Only touches strings that already invoke ark-check / arkgate-check.
 */
export function ensureBaselineFlagInCheckCommand(
  command,
  baselineRel = '.ark-baseline.json'
) {
  if (typeof command !== 'string' || !command.trim()) {
    return { command, changed: false };
  }
  if (/^\s*#/.test(command)) {
    return { command, changed: false };
  }
  if (!isArkCheckInvocationLine(command)) {
    return { command, changed: false };
  }
  if (/(?:^|\s)--baseline(?:\s|=|$)/.test(command)) {
    return { command, changed: false };
  }
  const rel = baselineRel?.trim() || '.ark-baseline.json';
  return {
    command: `${command.trimEnd()} --baseline ${rel}`,
    changed: true,
  };
}

/** Instruction files that tell an agent which check to run after an edit. */
const INSTRUCTION_FILES = [
  'AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.cursor/rules/ark.mdc', '.windsurf/rules/ark.md',
  '.clinerules/ark.md', '.github/copilot-instructions.md', '.kiro/steering/ark.md',
  '.roo/rules/ark.md', '.continue/rules/ark.md',
];
const INSTRUCTION_CHECK =
  /\bark(?:gate)?-check --root \. --config ark\.config\.json --strict-config(?! --baseline)(?![\w-])/g;

/**
 * After a baseline file is written, patch the instruction files, package.json scripts and
 * GitHub workflow lines that already run ark-check (no full --force reinstall).
 *
 * @param {string} root
 * @param {{ baselineRel?: string }} [opts]
 */
export function syncBaselineIntoCheckSurfaces(root, opts = {}) {
  const baselineRel =
    typeof opts.baselineRel === 'string' && opts.baselineRel.trim()
      ? opts.baselineRel.trim().replace(/^\.\/+/, '')
      : '.ark-baseline.json';
  const baselinePath = path.isAbsolute(baselineRel)
    ? baselineRel
    : path.join(root, baselineRel);
  if (!fs.existsSync(baselinePath)) {
    return { changed: [], skipped: ['no-baseline-file'] };
  }
  const flagRel = path.isAbsolute(baselineRel)
    ? path.relative(root, baselineRel).split(path.sep).join('/') || '.ark-baseline.json'
    : baselineRel.split(path.sep).join('/');
  const changed = [];
  const skipped = [];

  const pkgPath = path.join(root, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const scripts =
        pkg.scripts && typeof pkg.scripts === 'object' ? { ...pkg.scripts } : null;
      if (scripts) {
        let scriptChanged = false;
        for (const [name, value] of Object.entries(scripts)) {
          if (typeof value !== 'string') continue;
          const { command, changed: c } = ensureBaselineFlagInCheckCommand(value, flagRel);
          if (c) {
            scripts[name] = command;
            scriptChanged = true;
          }
        }
        if (scriptChanged) {
          fs.writeFileSync(pkgPath, `${JSON.stringify({ ...pkg, scripts }, null, 2)}\n`);
          changed.push({ file: 'package.json', kind: 'scripts' });
        } else {
          skipped.push('package.json-no-ark-check-script-or-already-baselined');
        }
      }
    } catch {
      skipped.push('package.json-unreadable');
    }
  } else {
    skipped.push('no-package-json');
  }

  for (const file of INSTRUCTION_FILES) {
    const abs = path.join(root, file);
    let text;
    try {
      text = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    const next = text.replace(INSTRUCTION_CHECK, (command) => `${command} --baseline ${flagRel}`);
    if (next === text) continue;
    fs.writeFileSync(abs, next);
    changed.push({ file, kind: 'instructions' });
  }

  const wfDir = path.join(root, '.github', 'workflows');
  if (fs.existsSync(wfDir)) {
    for (const file of fs.readdirSync(wfDir)) {
      if (!/\.ya?ml$/i.test(file)) continue;
      const abs = path.join(wfDir, file);
      let text;
      try {
        text = fs.readFileSync(abs, 'utf8');
      } catch {
        continue;
      }
      if (!/\b(ark-check|arkgate-check)\b/.test(text)) continue;
      const lines = text.split('\n');
      let fileChanged = false;
      const nextLines = lines.map((line) => {
        if (/^\s*#/.test(line)) return line;
        if (!isArkCheckInvocationLine(line)) return line;
        if (/(?:^|\s)--baseline(?:\s|=|$)/.test(line)) return line;
        const { command, changed: c } = ensureBaselineFlagInCheckCommand(line, flagRel);
        if (c) {
          fileChanged = true;
          return command;
        }
        return line;
      });
      if (fileChanged) {
        fs.writeFileSync(abs, nextLines.join('\n'));
        changed.push({ file: path.join('.github', 'workflows', file), kind: 'workflow' });
      }
    }
  } else {
    skipped.push('no-workflows-dir');
  }

  return { changed, skipped };
}

/** The baseline file is gone: a check command that still names it fails with BASELINE_NOT_FOUND. */
export function dropBaselineFromCheckSurfaces(root, baselineRel) {
  const flag = baselineRel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const command = new RegExp(`(\\bark(?:gate)?-check\\b[^\\n\`;|&]*?) --baseline[ =]${flag}(?![\\w./-])`, 'g');
  const wfDir = path.join('.github', 'workflows');
  const workflows = fs.existsSync(path.join(root, wfDir))
    ? fs.readdirSync(path.join(root, wfDir)).filter((file) => /\.ya?ml$/i.test(file))
    : [];
  const files = [...INSTRUCTION_FILES, 'package.json', ...workflows.map((file) => path.join(wfDir, file))];
  return files.filter((file) => {
    let text;
    try {
      text = fs.readFileSync(path.join(root, file), 'utf8');
    } catch {
      return false;
    }
    const next = text.replace(command, '$1');
    if (next !== text) fs.writeFileSync(path.join(root, file), next);
    return next !== text;
  });
}

/**
 * Read declared arkgate pin from consumer package.json (deps or devDeps).
 * @param {string} root
 * @returns {string|null}
 */
function readDeclaredArkgatePin(root) {
  const pkgPath = path.join(root, 'package.json');
  if (!fs.existsSync(pkgPath)) return null;
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const deps = pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {};
    const dev = pkg.devDependencies && typeof pkg.devDependencies === 'object' ? pkg.devDependencies : {};
    if (typeof deps.arkgate === 'string') return deps.arkgate;
    if (typeof dev.arkgate === 'string') return dev.arkgate;
    return null;
  } catch {
    return null;
  }
}

/**
 * True when this tree *is* the arkgate package (mother / self-host dogfood).
 * Consumers never match: they depend on arkgate; they are not named arkgate with bin/.
 * @param {string} root
 */
function isArkgateSelfHostRoot(root) {
  try {
    const pkgPath = path.join(root, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (pkg?.name !== 'arkgate') return false;
    return fs.statSync(path.join(root, 'bin', 'ark-check.mjs'), { throwIfNoEntry: false })?.isFile() === true;
  } catch {
    return false;
  }
}

/**
 * Dual-truth: CLI/package-shipped version vs consumer package.json pin.
 * Used by doctor + upgrade so agents never confuse managed-asset CLI with CI pin.
 *
 * @param {string} root
 * @param {{ cliVersion?: string|null }} [opts]
 * @returns {{
 *   dualTruth: boolean,
 *   cliVersion: string|null,
 *   declaredPin: string|null,
 *   code: 'PACKAGE_PIN_BEHIND_CLI' | 'PACKAGE_PIN_MATCHES' | 'PACKAGE_PIN_ABSENT' | 'PACKAGE_PIN_SELF_HOST' | 'CLI_VERSION_UNKNOWN',
 *   note: string,
 *   selfHost?: boolean,
 * }}
 */
export function describePackageVersionDualTruth(root, opts = {}) {
  const cliVersion =
    typeof opts.cliVersion === 'string' && opts.cliVersion
      ? opts.cliVersion
      : arkPackageVersion();
  const declaredPin = readDeclaredArkgatePin(root);
  const selfHost = isArkgateSelfHostRoot(root);
  if (!cliVersion) {
    return {
      dualTruth: false,
      cliVersion: null,
      declaredPin,
      code: 'CLI_VERSION_UNKNOWN',
      note: 'Could not read shipped arkgate package version for this CLI.',
      selfHost,
    };
  }
  if (!declaredPin) {
    // Mother / library author tree: package IS arkgate — no consumer pin required.
    if (selfHost || process.env.ARK_MOTHER_CLI === '1' || process.env.ARK_MOTHER_CLI === 'true') {
      return {
        dualTruth: false,
        cliVersion,
        declaredPin: null,
        code: 'PACKAGE_PIN_SELF_HOST',
        note: 'This tree is arkgate itself (self-host); no consumer package.json pin is required.',
        selfHost: true,
      };
    }
    return {
      dualTruth: false,
      cliVersion,
      declaredPin: null,
      code: 'PACKAGE_PIN_ABSENT',
      note: 'No arkgate pin in package.json; CI/npx may not resolve this CLI version.',
      selfHost: false,
    };
  }
  // Normalize ^x.y.z / ~x.y.z / x.y.z for comparison of leading version token.
  const pinCore = String(declaredPin).replace(/^[\^~>=<\s]+/, '').split(/\s+/)[0];
  const matches =
    pinCore === cliVersion ||
    pinCore.startsWith(`${cliVersion}.`) ||
    cliVersion.startsWith(pinCore.split('.').slice(0, 3).join('.'));
  // Dual-truth when declared pin is clearly older major/minor than CLI, or different major.
  const pinParts = pinCore.split('.').map((p) => Number.parseInt(p, 10));
  const cliParts = cliVersion.split('.').map((p) => Number.parseInt(p, 10));
  let behind = false;
  if (
    pinParts.length >= 1 &&
    cliParts.length >= 1 &&
    pinParts.every((n) => Number.isFinite(n)) &&
    cliParts.every((n) => Number.isFinite(n))
  ) {
    for (let i = 0; i < 3; i += 1) {
      const p = pinParts[i] ?? 0;
      const c = cliParts[i] ?? 0;
      if (p < c) {
        behind = true;
        break;
      }
      if (p > c) break;
    }
  } else if (!matches) {
    behind = true;
  }
  if (behind) {
    return {
      dualTruth: true,
      cliVersion,
      declaredPin,
      code: 'PACKAGE_PIN_BEHIND_CLI',
      note: `Managed CLI is arkgate@${cliVersion} but package.json pins ${declaredPin}. Bump the pin or re-run install so CI resolves the same version (common after upgrade --no-install).`,
      selfHost,
    };
  }
  return {
    dualTruth: false,
    cliVersion,
    declaredPin,
    code: 'PACKAGE_PIN_MATCHES',
    note: `package.json pin ${declaredPin} is aligned with CLI arkgate@${cliVersion}.`,
    selfHost,
  };
}

/**
 * Pin `arkgate` in package.json devDependencies (no package manager network call).
 *
 * @returns {{ changed: boolean, reason: string, version?: string }}
 */
export function pinArkgateDevDependency(root, opts = {}) {
  const pkgPath = path.join(root, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    return { changed: false, reason: 'no-package-json' };
  }
  let pkg;
  let source;
  try {
    source = fs.readFileSync(pkgPath, 'utf8');
    pkg = JSON.parse(source);
  } catch {
    return { changed: false, reason: 'unreadable-package-json' };
  }
  const deps = pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {};
  const dev = pkg.devDependencies && typeof pkg.devDependencies === 'object' ? pkg.devDependencies : {};
  const shipped = arkPackageVersion();
  const version =
    typeof opts.version === 'string' && opts.version
      ? opts.version
      : shipped
        ? `^${shipped}`
        : 'latest';
  if (typeof deps.arkgate === 'string' || typeof dev.arkgate === 'string') {
    const current = deps.arkgate || dev.arkgate;
    const shouldBump =
      opts.force === true || (Boolean(shipped) && pinCoreIsBehind(current, shipped));
    if (!shouldBump || current === version) {
      return {
        changed: false,
        reason: 'already-present',
        version: current,
      };
    }
    if (opts.write !== false) {
      fs.writeFileSync(pkgPath, replaceArkgateDependencyPreservingFormat(source, deps.arkgate ? 'dependencies' : 'devDependencies', version));
    }
    return { changed: true, reason: 'bumped', version };
  }
  if (opts.write !== false) {
    fs.writeFileSync(pkgPath, addDevDependencyPreservingFormat(source, version));
  }
  return { changed: true, reason: 'added', version };
}

/**
 * Product-shaped I/O directory names under Application globs (not bare `db`/`infra`).
 */
export const IO_DIR_SEGMENTS = [
  'airtable',
  'supabase',
  'prisma',
  'drizzle',
  'typeorm',
  'sequelize',
  'mongoose',
  'knex',
  'kysely',
  'firebase',
  'firestore',
  'mongodb',
  'persistence',
  'repositories',
  'repository',
];

const IO_SEGMENT_SET = new Set(IO_DIR_SEGMENTS);

/** Glob pattern → walk root directory (strip trailing wildcards). */
function walkBaseFromGlob(pattern) {
  if (typeof pattern !== 'string') return null;
  const base = pattern
    .replace(/\/\*\*$/, '')
    .replace(/\/\*$/, '')
    .replace(/\*\*$/, '')
    .replace(/\*$/, '');
  if (!base || base.includes('*')) return null;
  return base;
}

/** Collect rel paths for IO segments under absBase (depth 0–1), prefixed with baseRel. */
function collectIoDirs(absBase, baseRel, seen, out) {
  let entries;
  try {
    entries = fs.readdirSync(absBase, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const seg = entry.name.toLowerCase();
    if (IO_SEGMENT_SET.has(seg)) {
      const rel = path.join(baseRel, entry.name).split(path.sep).join('/');
      if (!seen.has(rel)) {
        seen.add(rel);
        out.push(rel);
      }
    }
    // one level deeper (e.g. lib/server/prisma)
    try {
      for (const child of fs.readdirSync(path.join(absBase, entry.name), {
        withFileTypes: true,
      })) {
        if (!child.isDirectory()) continue;
        if (!IO_SEGMENT_SET.has(child.name.toLowerCase())) continue;
        const rel = path
          .join(baseRel, entry.name, child.name)
          .split(path.sep)
          .join('/');
        if (!seen.has(rel)) {
          seen.add(rel);
          out.push(rel);
        }
      }
    } catch {
      /* ignore */
    }
  }
}

/**
 * Detect false-green: empty Domain/Persistence while Application globs still
 * cover obvious I/O directories.
 *
 * @returns {null | { risk: true, ioPaths: string[], emptyCores: string[], message: string, fix: string }}
 */
export function detectContractFalseGreenRisk(root, config, coverage) {
  if (!config || !Array.isArray(config.layers) || config.layers.length === 0) return null;
  const emptyLayers = new Set(
    Array.isArray(coverage?.emptyLayers) ? coverage.emptyLayers : []
  );
  if (Array.isArray(coverage?.layers)) {
    for (const row of coverage.layers) {
      if (row && typeof row.name === 'string' && (row.files ?? 0) === 0) {
        emptyLayers.add(row.name);
      }
    }
  }
  const emptyCores = [...emptyLayers].filter(
    (name) =>
      name === 'DomainModel' ||
      name === 'PersistenceAdapters' ||
      /^Domain/i.test(name) ||
      /Persist|Infra|DataAccess/i.test(name)
  );
  if (emptyCores.length === 0) return null;

  const appLayers = (config.layers || []).filter((layer) =>
    /application|orchestr/i.test(layer?.name ?? '')
  );
  if (appLayers.length === 0) return null;

  const ioPaths = [];
  const seen = new Set();
  for (const layer of appLayers) {
    for (const pattern of layer.patterns || []) {
      const base = walkBaseFromGlob(pattern);
      if (!base) continue;
      const absBase = path.join(root, base);
      if (!fs.existsSync(absBase) || !fs.statSync(absBase).isDirectory()) continue;
      collectIoDirs(absBase, base, seen, ioPaths);
    }
  }
  if (ioPaths.length === 0) return null;

  return {
    risk: true,
    ioPaths,
    emptyCores,
    message:
      `Contract may be a false green: empty core layer(s) [${emptyCores.join(', ')}] while ` +
      `Application-class globs still cover I/O paths (${ioPaths.slice(0, 5).join(', ')}` +
      `${ioPaths.length > 5 ? ', …' : ''}). A clean check can miss real coupling.`,
    fix: 'Run /ark-adopt — reclassify persistence/auth dirs out of Application before claiming ENFORCE.',
  };
}

/** Stable adoption-gap id for false-green (doctor + start wrap-up). */
export const FALSE_GREEN_GAP_ID = 'contract-false-green-io-under-application';

/**
 * Build the adoption gap object (or null) for collectAdoptionGaps.
 */
export function falseGreenAdoptionGap(root, config, coverage) {
  const risk = detectContractFalseGreenRisk(root, config, coverage);
  if (!risk?.risk) return null;
  return {
    id: FALSE_GREEN_GAP_ID,
    severity: 'warn',
    message: risk.message,
    fix: risk.fix,
  };
}
