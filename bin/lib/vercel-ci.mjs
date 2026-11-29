/**
 * Vercel CI (Turborepo `turbo.json` `"tags": ["ci"]`) gate inspection.
 * Tooling-only (pure `node:fs` + `node:path`).
 */
import fs from 'node:fs';
import path from 'node:path';

const ARK_CHECK_SCRIPT_RE =
  /(?:^|[\s;&|()])(?:(?:npx|pnpm(?:\s+exec)?|yarn|bunx|node)\s+)?(?:[^\s]*\/)?ark(?:gate)?-check(?:\.mjs)?(?:\s|$)/;
const FAIL_CLOSED_FLAG_RE = /(?:^|\s)--(?:strict|strict-merge|require-gates)(?=\s|$)/;
const STRICT_CONFIG_FLAG_RE = /(?:^|\s)--strict-config(?=\s|$)/;

const EMPTY_RESULT = Object.freeze({
  present: false,
  failClosed: false,
  hasStrictConfigOnly: false,
  hasStrictFlag: false,
  tasks: [],
  file: null,
});

/**
 * Strip JSONC `//` line comments, `/* ... *\/` block comments, and trailing commas
 * outside string literals so Turborepo's `turbo.json` (which allows JSONC) parses.
 * @param {string} raw
 */
function stripJsoncCommentsAndTrailingCommas(raw) {
  let noComments = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inString) {
      noComments += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      noComments += ch;
      continue;
    }
    if (ch === '/' && raw[i + 1] === '/') {
      while (i + 1 < raw.length && raw[i + 1] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && raw[i + 1] === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i += 1;
      i += 1;
      continue;
    }
    noComments += ch;
  }

  let out = '';
  inString = false;
  escaped = false;
  for (let i = 0; i < noComments.length; i += 1) {
    const ch = noComments[i];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < noComments.length && /\s/.test(noComments[j])) j += 1;
      if (noComments[j] === '}' || noComments[j] === ']') continue;
    }
    out += ch;
  }
  return out;
}

function readPackageScripts(root) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    return pkg?.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
  } catch {
    return {};
  }
}

function scriptNameFromTask(taskName) {
  if (taskName.startsWith('//#')) return taskName.slice(3);
  const hashIdx = taskName.indexOf('#');
  return hashIdx >= 0 ? taskName.slice(hashIdx + 1) : taskName;
}

/**
 * Inspect `turbo.json` + `package.json` for Vercel CI (`"tags": ["ci"]`) tasks
 * that invoke `ark-check` / `arkgate-check`.
 * @param {string} root
 */
export function inspectVercelCiGate(root) {
  const turboPath = path.join(root, 'turbo.json');
  if (!fs.existsSync(turboPath)) return { ...EMPTY_RESULT, tasks: [] };

  let parsed;
  try {
    const raw = fs.readFileSync(turboPath, 'utf8');
    parsed = JSON.parse(stripJsoncCommentsAndTrailingCommas(raw));
  } catch {
    return { ...EMPTY_RESULT, tasks: [] };
  }
  if (!parsed || typeof parsed !== 'object') return { ...EMPTY_RESULT, tasks: [] };

  const taskMap = parsed.tasks ?? parsed.pipeline;
  if (!taskMap || typeof taskMap !== 'object' || Array.isArray(taskMap)) {
    return { ...EMPTY_RESULT, tasks: [] };
  }

  const scripts = readPackageScripts(root);
  const tasks = [];
  for (const [taskName, taskDef] of Object.entries(taskMap)) {
    if (!taskDef || typeof taskDef !== 'object') continue;
    const tags = taskDef.tags;
    if (!Array.isArray(tags) || !tags.includes('ci') || tags.includes('!ci')) continue;

    const scriptName = scriptNameFromTask(taskName);
    const script = scripts[scriptName];
    if (typeof script !== 'string' || !ARK_CHECK_SCRIPT_RE.test(script)) continue;

    const failClosed = FAIL_CLOSED_FLAG_RE.test(script);
    const strictConfigOnly = STRICT_CONFIG_FLAG_RE.test(script) && !failClosed;
    tasks.push({
      task: taskName,
      scriptName,
      failClosed,
      strictConfigOnly,
    });
  }

  const present = tasks.length > 0;
  const failClosed = tasks.some((item) => item.failClosed);
  const hasStrictConfigOnly = present && !failClosed && tasks.some((item) => item.strictConfigOnly);
  const hasStrictFlag = failClosed || hasStrictConfigOnly;

  return {
    present,
    failClosed,
    hasStrictConfigOnly,
    hasStrictFlag,
    tasks,
    file: present ? 'turbo.json' : null,
  };
}
