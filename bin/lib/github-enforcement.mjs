/** Exact local workflow evidence plus GitHub classic-protection/ruleset correlation. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  ciWorkflowFiles,
  projectDirInRepository,
  resolveRunDirectory,
  trackRunDirectory,
} from './ci-workflow-files.mjs';

/** Kill hung gh instead of stalling CI. */
export const SPAWN_TIMEOUT_MS = 8000;

/** GitHub Actions app id: a required check bound to it can only be reported by a workflow job. */
export const GITHUB_ACTIONS_APP_ID = 15368;

function runGh(args, opts = {}) {
  const { run, ...rest } = opts;
  const spawn = typeof run === 'function' ? run : spawnSync;
  return spawn('gh', args, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    ...rest,
    timeout: SPAWN_TIMEOUT_MS,
  });
}

const IF_LINE = /^[ \t]*(?:-\s+)?(?:"if"|'if'|if):\s*(.*?)\s*(?:#.*)?$/i;
const CONTINUE_LINE = /^[ \t]*(?:-\s+)?(?:"continue-on-error"|'continue-on-error'|continue-on-error):\s*(.*?)\s*(?:#.*)?$/i;
const SAFE_IF = /^(?:['"]?true['"]?|['"]?(?:\$\{\{\s*(?:true|always\(\))\s*\}\}|always\(\))['"]?)$/i;
const SAFE_NEEDS_IF = /^['"]?(?:\$\{\{\s*always\(\)\s*\}\}|always\(\))['"]?$/i;
const SAFE_CONTINUE = /^['"]?false['"]?$/i;
const ENV_PREFIX = /^(?:(?:env\s+)?(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S+)\s+)*)/;
const ARK_CHECK_BIN = String.raw`(?:arkgate-check|ark-check)(?=\s|$)`;
const PACKAGE_FLAG = String.raw`(?:\s+(?:-p\s+|--package[\s=])arkgate(?:@\S+)?)?`;
const DIRECT_ARK = new RegExp(`^(?:${[
  String.raw`npx(?:\s+(?:-y|--yes|--no|--no-install))?${PACKAGE_FLAG}\s+${ARK_CHECK_BIN}`,
  // Without `--`, npm takes the flags of the command for itself.
  String.raw`npm\s+exec(?:\s+(?:-y|--yes|--no))?${PACKAGE_FLAG}\s+(?:--\s+${ARK_CHECK_BIN}|(?:arkgate-check|ark-check)\s+--(?=\s|$))`,
  String.raw`yarn(?:\s+(?:-s|--silent))?(?:\s+run)?\s+${ARK_CHECK_BIN}`,
  String.raw`pnpm(?:\s+--\S+)*(?:\s+exec)?\s+${ARK_CHECK_BIN}`,
  String.raw`(?:bunx|bun\s+x)(?:\s+--bun)?\s+${ARK_CHECK_BIN}`,
  String.raw`node\s+(?:\S+\/)?bin\/(?:arkgate-check|ark-check)\.mjs(?=\s|$)`,
  String.raw`(?:\.\/)?node_modules\/\.bin\/${ARK_CHECK_BIN}`,
  ARK_CHECK_BIN,
].join('|')})`);
const CHECK_SCRIPT = /^(?:(?:npm|bun)\s+run|(?:pnpm|yarn)(?:\s+run)?)\s+check:architecture(?=\s|$)/;
const ROOT_FLAG = /(?:^|\s)--root(?:=|\s+)("[^"]*"|'[^']*'|\$\{\{[^}]*\}\}\S*|[^\s"']+)/g;
const FAIL_CLOSED = /(?:^|\s)--(?:strict|strict-merge|require-gates)(?=\s|$)/;

function shellSegments(text) {
  const segments = [];
  let current = '';
  let quote = null;
  let escaped = false;
  const push = (terminator) => {
    if (current.trim()) segments.push({ text: current.trim(), terminator });
    current = '';
  };
  const input = String(text || '');
  for (let index = 0; index < input.length; index++) {
    const char = input[index];
    if (escaped) {
      current += char;
      escaped = false;
      continue;
    }
    if (quote) {
      current += char;
      if (char === '\\' && quote === '"') escaped = true;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '\\') {
      // Before a line end it joins the two lines; before another character it takes its meaning away.
      if (input[index + 1] === '\n') {
        current += ' ';
        index++;
      } else {
        current += char;
        escaped = true;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === '#') {
      while (index + 1 < input.length && input[index + 1] !== '\n') index++;
      continue;
    }
    const pair = input.slice(index, index + 2);
    if (pair === '&&' || pair === '||') {
      push(pair);
      index++;
      continue;
    }
    if (
      char === '&' &&
      (input[index - 1] === '>' || input[index - 1] === '<' || input[index + 1] === '>')
    ) {
      current += char;
      continue;
    }
    if (char === ';' || char === '|' || char === '&' || char === '\n') {
      push(char);
      continue;
    }
    current += char;
  }
  push(null);
  return segments;
}

function executableText(segment) {
  return String(segment || '').trim().replace(ENV_PREFIX, '');
}

const enforces = (segment) => !['||', '|', '&'].includes(segment.terminator);

/** Directory that an Ark command checks: its last `--root`, read from the directory it runs in. */
function checkedDirectory(text, directory) {
  // pnpm changes to a directory that only the workspace knows.
  if (/^pnpm\s.*--(?:filter|dir)\b/.test(text)) return null;
  const root = [...text.matchAll(ROOT_FLAG)].at(-1)?.[1];
  return root === undefined ? directory : resolveRunDirectory(directory, root);
}

/**
 * Only a literal path is proof. A project at the repository top keeps a command whose
 * directory cannot be read; a project below it could belong to a sibling, so it does not.
 */
function targetsProject(directory, projectDir) {
  return directory === null ? projectDir === '.' : directory === projectDir;
}

/**
 * Ark commands that check the project at `projectDir`.
 * @param {{ commands: string, directory: string | null }[]} runs
 * @param {string} script the project's own `check:architecture`
 * @param {string} projectDir
 */
function analyzeRuns(runs, script, projectDir) {
  const found = [];
  const collect = (commands, start, enforcing, visitScript) => {
    const tracker = trackRunDirectory(start);
    for (const segment of shellSegments(commands)) {
      const directory = tracker.enter(segment.text);
      const executable = executableText(segment.text);
      const holds = enforcing && enforces(segment);
      if (DIRECT_ARK.test(executable)) {
        if (targetsProject(checkedDirectory(executable, directory), projectDir)) {
          found.push({ text: segment.text, enforcing: holds });
        }
      } else if (visitScript && CHECK_SCRIPT.test(executable) && targetsProject(directory, projectDir)) {
        collect(script, projectDir, holds, false);
      }
    }
  };
  for (const run of runs) collect(run.commands, run.directory, true, true);
  return found;
}

function architectureScript(root) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    return typeof pkg?.scripts?.['check:architecture'] === 'string'
      ? pkg.scripts['check:architecture']
      : '';
  } catch {
    return '';
  }
}

function workflowJobs(text) {
  const lines = String(text || '').split('\n');
  const jobsLine = lines.findIndex((line) => /^(?:"jobs"|'jobs'|jobs):\s*(?:#.*)?$/.test(line));
  if (jobsLine < 0) return [];
  const jobsIndent = lines[jobsLine].match(/^\s*/)?.[0].length ?? 0;
  let childIndent = null;
  let jobsEnd = lines.length;
  const headers = [];
  for (let index = jobsLine + 1; index < lines.length; index++) {
    const line = lines[index];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const indent = line.match(/^\s*/)?.[0].length ?? 0;
    if (indent <= jobsIndent) {
      jobsEnd = index;
      break;
    }
    const hit = line.match(/^\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_-]+)):\s*(?:#.*)?$/);
    if (!hit) continue;
    childIndent ??= indent;
    if (indent === childIndent) headers.push({ id: hit[1] ?? hit[2] ?? hit[3], index });
  }
  return headers.map((header, index) => ({
    id: header.id,
    body: lines.slice(header.index, headers[index + 1]?.index ?? jobsEnd).join('\n'),
    indent: childIndent,
  }));
}

function jobPropertyIndent(job) {
  const indents = job.body.split('\n').slice(1)
    .filter((line) => line.trim() && !/^\s*#/.test(line))
    .map((line) => line.match(/^\s*/)?.[0].length ?? 0)
    .filter((indent) => indent > Number(job.indent));
  return indents.length > 0 ? Math.min(...indents) : Number(job.indent) + 2;
}

function propertyValue(line, pattern) {
  return line.match(pattern)?.[1]?.trim() ?? null;
}

function atPropertyIndent(lines, propertyIndent) {
  return lines.filter((line) => {
    const indent = line.match(/^\s*/)?.[0].length ?? 0;
    return indent + (/^\s*-\s+/.test(line) ? 2 : 0) === propertyIndent;
  });
}

function controlValues(lines, propertyIndent) {
  const atIndent = atPropertyIndent(lines, propertyIndent);
  const condition = atIndent.map((line) => propertyValue(line, IF_LINE)).find((value) => value !== null);
  const continuation = atIndent
    .map((line) => propertyValue(line, CONTINUE_LINE))
    .find((value) => value !== null);
  return { condition, continuation };
}

function unsafeControl(lines, propertyIndent) {
  const { condition, continuation } = controlValues(lines, propertyIndent);
  if (condition !== undefined && !SAFE_IF.test(condition)) return true;
  return continuation !== undefined && !SAFE_CONTINUE.test(continuation);
}

function stepBounds(lines, runIndex, runIndent, inline) {
  let start = runIndex;
  let stepIndent = inline ? runIndent : null;
  if (!inline) {
    for (let index = runIndex - 1; index >= 0; index--) {
      const indent = lines[index].match(/^\s*/)?.[0].length ?? 0;
      if (/^\s*-\s+/.test(lines[index]) && indent < runIndent) {
        start = index;
        stepIndent = indent;
        break;
      }
    }
  }
  if (stepIndent === null) return { start: runIndex, end: runIndex + 1, propertyIndent: runIndent };
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index++) {
    if (!lines[index].trim()) continue;
    const indent = lines[index].match(/^\s*/)?.[0].length ?? 0;
    if (indent < stepIndent + 2 || (indent === stepIndent && /^\s*-\s+/.test(lines[index]))) {
      end = index;
      break;
    }
  }
  return { start, end, propertyIndent: stepIndent + 2 };
}

function unquoteRun(value) {
  const trimmed = String(value || '').trim();
  if (/^"(?:\\.|[^"\\])*"$/.test(trimmed)) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return '';
    }
  }
  if (/^'[^']*'$/.test(trimmed)) return trimmed.slice(1, -1).replace(/''/g, "'");
  return trimmed;
}

const WORKING_DIRECTORY_LINE = /^[ \t]*(?:-\s+)?["']?working-directory["']?:\s*(.*?)\s*(?:\s#.*)?$/;

/** `defaults.run.working-directory` of the workflow or of one job, read from `from`. */
function defaultDirectory(lines, propertyIndent, from) {
  const indentOf = (line) => line.match(/^\s*/)?.[0].length ?? 0;
  const start = lines.findIndex(
    (line) => indentOf(line) === propertyIndent && /^\s*["']?defaults["']?:/.test(line)
  );
  if (start < 0) return from;
  const next = lines.findIndex(
    (line, index) => index > start && line.trim() && !/^\s*#/.test(line) && indentOf(line) <= propertyIndent
  );
  const block = lines.slice(start, next < 0 ? lines.length : next).join('\n');
  const value = block.match(/["']?working-directory["']?:\s*("[^"]*"|'[^']*'|\$\{\{[^}]*\}\}\S*|[^\s,}]+)/)?.[1];
  return value === undefined ? from : resolveRunDirectory('.', value);
}

/** Every `run:` of one job that can fail it, with the directory it starts in. */
function jobRuns(job, workflowDirectory) {
  const lines = job.body.split('\n');
  const jobDirectory = defaultDirectory(lines, jobPropertyIndent(job), workflowDirectory);
  const runs = [];
  for (let index = 0; index < lines.length; index++) {
    const hit = lines[index].match(/^(\s*)(?:-\s+)?run:\s*(.*)$/);
    if (!hit) continue;
    const inline = /^\s*-\s+run:/.test(lines[index]);
    const bounds = stepBounds(lines, index, hit[1].length, inline);
    const step = lines.slice(bounds.start, bounds.end);
    if (unsafeControl(step, bounds.propertyIndent)) continue;
    const own = atPropertyIndent(step, bounds.propertyIndent)
      .map((line) => propertyValue(line, WORKING_DIRECTORY_LINE))
      .find((value) => value !== null);
    const directory = own === undefined ? jobDirectory : resolveRunDirectory('.', own);
    if (hit[2] && !/^[|>][-+]?\s*$/.test(hit[2])) runs.push({ commands: unquoteRun(hit[2]), directory });
    else {
      const folded = /^>/.test(hit[2]);
      const indent = hit[1].length;
      const block = [];
      while (index + 1 < lines.length) {
        const next = lines[index + 1];
        if (next.trim() && (next.match(/^\s*/)?.[0].length ?? 0) <= indent) break;
        block.push(next.trim());
        index++;
      }
      runs.push({ commands: block.join(folded ? ' ' : '\n'), directory });
    }
  }
  return runs;
}

const NEEDS_LINE = /^\s*(?:"needs"|'needs'|needs):\s*(.*?)\s*(?:#.*)?$/;
const JOB_ID = /^[A-Za-z0-9_-]+$/;

function unquoteScalar(value) {
  return String(value).trim().replace(/^(['"])(.*)\1$/, '$2').trim();
}

/** `needs:` as scalar, flow list, or block list. `valid: false` for expressions/malformed. */
function jobNeeds(job) {
  const propertyIndent = jobPropertyIndent(job);
  const lines = job.body.split('\n');
  const start = lines.findIndex((line) =>
    (line.match(/^\s*/)?.[0].length ?? 0) === propertyIndent && NEEDS_LINE.test(line)
  );
  if (start < 0) return { present: false, ids: [], valid: true };
  const value = unquoteScalar(lines[start].match(NEEDS_LINE)[1]);
  if (value) {
    const raw = value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1).split(',') : [value];
    const ids = raw.map(unquoteScalar).filter((id) => JOB_ID.test(id));
    return { present: true, ids, valid: ids.length > 0 && ids.length === raw.length };
  }
  const ids = [];
  for (let index = start + 1; index < lines.length; index++) {
    if (!lines[index].trim() || /^\s*#/.test(lines[index])) continue;
    if ((lines[index].match(/^\s*/)?.[0].length ?? 0) <= propertyIndent) break;
    const item = lines[index].match(/^\s*-\s*(['"]?)([A-Za-z0-9_-]+)\1\s*(?:#.*)?$/);
    if (!item) return { present: true, ids: [], valid: false };
    ids.push(item[2]);
  }
  return { present: true, ids, valid: ids.length > 0 };
}

/** 'always' | 'default' (absent, `true`, `${{ true }}` = implicit success()) | 'conditional'. */
function jobConditionKind(job) {
  const { condition } = controlValues(job.body.split('\n'), jobPropertyIndent(job));
  if (condition === undefined) return 'default';
  if (SAFE_NEEDS_IF.test(condition)) return 'always';
  return SAFE_IF.test(condition) ? 'default' : 'conditional';
}

function jobIndex(jobs) {
  return new Map(jobs.map((job) => [job.id, job]));
}

/**
 * True when nothing in the `needs:` chain can intentionally skip this job.
 *
 * GitHub skips a job whose needed job failed, and a skipped job satisfies a required
 * status check. An unconditional chain is still fail-closed for the *workflow*: its
 * only skip path is an upstream failure that fails the same run. Whether that upstream
 * failure also blocks the merge is a provider question, answered by required-status
 * correlation over `upstreamJobs`. A conditional `if:` anywhere in the chain (for
 * example a CI-profile output) is an intentional skip reported as success, so the job
 * cannot enforce.
 */
function needsChainUnconditional(job, byId, seen = new Set()) {
  const needs = jobNeeds(job);
  if (!needs.present) return true;
  if (!needs.valid || seen.has(job.id)) return false;
  const nextSeen = new Set(seen).add(job.id);
  return needs.ids.every((id) => {
    const upstream = byId.get(id);
    if (!upstream || nextSeen.has(id)) return false;
    const kind = jobConditionKind(upstream);
    if (kind === 'conditional') return false;
    return kind === 'always' || needsChainUnconditional(upstream, byId, nextSeen);
  });
}

function jobCannotEnforce(job, byId) {
  if (unsafeControl(job.body.split('\n'), jobPropertyIndent(job))) return true;
  if (jobConditionKind(job) === 'always') return false;
  return !needsChainUnconditional(job, byId);
}

/** Jobs whose failure skips `job`; stops at `if: always()` upstreams, which still run. */
function upstreamJobs(job, byId, out = new Map()) {
  for (const id of jobNeeds(job).ids) {
    const upstream = byId.get(id);
    if (!upstream || out.has(id)) continue;
    out.set(id, upstream);
    if (jobConditionKind(upstream) !== 'always') upstreamJobs(upstream, byId, out);
  }
  return out;
}

/** Ark commands of the jobs that nothing can skip on purpose. */
function activeArkCommands(text, script, projectDir) {
  const jobs = workflowJobs(text);
  const byId = jobIndex(jobs);
  const directory = defaultDirectory(String(text || '').split('\n'), 0, '.');
  const runs = jobs.filter((job) => !jobCannotEnforce(job, byId)).flatMap((job) => jobRuns(job, directory));
  return analyzeRuns(runs, script, projectDir);
}

/** `projectDir` is the project below the repository top (`projectDirInRepository`). */
export function runsArkCheck(text, script = '', projectDir = '.') {
  return activeArkCommands(text, script, projectDir).length > 0;
}

export function enforcingArkRunText(text, script = '', projectDir = '.') {
  return activeArkCommands(text, script, projectDir)
    .filter((entry) => entry.enforcing)
    .map((entry) => entry.text)
    .join('\n');
}

function jobName(job) {
  const propertyIndent = jobPropertyIndent(job);
  const line = job.body.split('\n').find((candidate) =>
    (candidate.match(/^\s*/)?.[0].length ?? 0) === propertyIndent &&
    /^\s*(?:"name"|'name'|name):/.test(candidate)
  );
  const raw = line?.match(/^\s*(?:"name"|'name'|name):\s*(.+?)\s*$/)?.[1];
  if (!raw) return { name: null, dynamic: false };
  const name = raw.replace(/^(['"])(.*)\1$/, '$2');
  return { name: name.includes('${{') ? null : name, dynamic: name.includes('${{') };
}

function jobHasMatrix(job) {
  const propertyIndent = jobPropertyIndent(job);
  const lines = job.body.split('\n');
  const strategy = lines.findIndex((line) =>
    (line.match(/^\s*/)?.[0].length ?? 0) === propertyIndent &&
    /^\s*(?:"strategy"|'strategy'|strategy):/.test(line)
  );
  if (strategy < 0) return false;
  for (let index = strategy + 1; index < lines.length; index++) {
    if (!lines[index].trim()) continue;
    const indent = lines[index].match(/^\s*/)?.[0].length ?? 0;
    if (indent <= propertyIndent) break;
    if (/^\s*(?:"matrix"|'matrix'|matrix):/.test(lines[index])) return true;
  }
  return false;
}

function localArkContexts(root) {
  const script = architectureScript(root);
  const projectDir = projectDirInRepository(root);
  const known = new Set();
  const occurrences = new Map();
  const arkOccurrences = new Map();
  // context -> contexts whose failure would skip it (null = an upstream has no literal context)
  const upstream = new Map();
  let dynamic = false;
  for (const workflow of ciWorkflowFiles(root)) {
    const directory = defaultDirectory(workflow.text.split('\n'), 0, '.');
    const jobs = workflowJobs(workflow.text);
    const byId = jobIndex(jobs);
    for (const job of jobs) {
      const explicit = jobName(job);
      const matrix = jobHasMatrix(job);
      const enforcing = !jobCannotEnforce(job, byId) &&
        analyzeRuns(jobRuns(job, directory), script, projectDir)
          .some((entry) => entry.enforcing && FAIL_CLOSED.test(entry.text));
      if (enforcing) {
        known.add(job.id);
        if (explicit.name) known.add(explicit.name);
      }
      if (explicit.dynamic || matrix) {
        dynamic ||= enforcing;
        continue;
      }
      const context = explicit.name ?? job.id;
      occurrences.set(context, (occurrences.get(context) ?? 0) + 1);
      if (enforcing) {
        arkOccurrences.set(context, (arkOccurrences.get(context) ?? 0) + 1);
        const skippers = jobConditionKind(job) === 'always' ? [] : [...upstreamJobs(job, byId).values()];
        const names = skippers.map((needed) => {
          const neededName = jobName(needed);
          return neededName.dynamic || jobHasMatrix(needed) ? null : neededName.name ?? needed.id;
        });
        upstream.set(context, names.includes(null) ? null : names);
      }
    }
  }
  const contexts = new Set();
  for (const [context, count] of arkOccurrences) {
    if (count === 1 && occurrences.get(context) === 1) contexts.add(context);
    else dynamic = true;
  }
  return { contexts, known, dynamic, upstream };
}

/**
 * Required-status names that must also be required so an upstream failure (which skips
 * the Ark job, and a skipped job satisfies branch protection) still blocks the merge.
 * Returns [] when the chain is closed, otherwise the missing names ('<dynamic>' when an
 * upstream only has a matrix/expression name that cannot be required exactly).
 */
function unrequiredUpstream(local, context, requiredNames) {
  const names = local.upstream.get(context);
  if (names === null) return ['<dynamic>'];
  return (names ?? []).filter((name) => !requiredNames.has(name));
}

/** Historical name retained; the set also contains literal, non-dynamic job names. */
export function jobIdsThatRunArkCheck(root) {
  return localArkContexts(root).known;
}

export function isArkRequiredStatusCheck(root, requiredNames) {
  if (!Array.isArray(requiredNames) || requiredNames.length === 0) return false;
  const local = localArkContexts(root);
  const required = new Set(requiredNames.map(String));
  return [...required].some((name) =>
    local.contexts.has(name) && unrequiredUpstream(local, name, required).length === 0
  );
}

/**
 * `requiredNames` is every required context across classic protection and rulesets: an
 * Ark context only counts as required when each job that can skip it is required too.
 */
function classifyRequired(local, legacyContexts, checks, bindingField, requiredNames) {
  const exact = (name) => local.contexts.has(String(name));
  const closed = (name) => unrequiredUpstream(local, String(name), requiredNames).length === 0;
  const matching = checks.filter((check) => exact(check.context));
  // Unbound (any source) or bound to the GitHub Actions app that runs the local workflow job.
  const satisfiable = matching.filter((check) =>
    check[bindingField] == null || check[bindingField] === -1 ||
    check[bindingField] === GITHUB_ACTIONS_APP_ID
  );
  if (satisfiable.some((check) => closed(check.context))) return true;
  if (matching.length > 0) return 'unverified';
  const legacy = legacyContexts.filter(exact);
  if (legacy.some(closed)) return true;
  if (legacy.length > 0) return 'unverified';
  return local.dynamic && (legacyContexts.length > 0 || checks.length > 0)
    ? 'unverified'
    : false;
}

function combineRequired(classic, rules, classicAvailable, rulesAvailable, hasWorkflowRule) {
  if (classic === true || rules === true) return true;
  if (classic === 'unverified' || rules === 'unverified' || hasWorkflowRule) return 'unverified';
  return classicAvailable && rulesAvailable ? false : 'unverified';
}

function parseJson(result) {
  if (result.status !== 0) return null;
  try {
    return JSON.parse(result.stdout || 'null');
  } catch {
    return null;
  }
}

/**
 * Classify GitHub provider API failures (EH06).
 * Plan/tier claims require **explicit upgrade/plan language** — bare HTTP 403
 * (token/SSO/scope) stays generic `provider-enforcement-unverified` so we never
 * overclaim "proven not required" / Free-plan walls.
 *
 * @param {string} errorText combined stderr/stdout from gh api
 * @param {{ classicAvailable?: boolean, rulesAvailable?: boolean }} [opts]
 * @returns {'provider-policy-unavailable-plan'|'provider-enforcement-unverified'|'ok'}
 */
export function classifyGithubProviderFailure(errorText, opts = {}) {
  const text = String(errorText || '');
  const lower = text.toLowerCase();
  // Explicit plan/tier walls only — not every 403 (token/SSO/scope stay unverified).
  const planRestricted =
    /upgrade to github (pro|team|enterprise)/i.test(lower) ||
    /not available (on|for) (your|this) (current )?plan/i.test(lower) ||
    /requires a paid github/i.test(lower) ||
    /github pro.*branch protection|branch protection.*github pro/i.test(lower) ||
    /only available (with|on) github (pro|team|enterprise)/i.test(lower) ||
    /this feature is not available (on|for) (free|your plan)/i.test(lower);
  if (planRestricted) return 'provider-policy-unavailable-plan';
  if (opts.classicAvailable && opts.rulesAvailable) return 'ok';
  return 'provider-enforcement-unverified';
}

/**
 * True when a workflow/job title is an Ark architecture check (not lint-only / spark-ci / dark-theme).
 * Prefer exact product tokens; "architecture" only with gate/check phrasing.
 *
 * @param {{ name?: string, workflowName?: string, displayTitle?: string }} run
 * @returns {boolean}
 */
function isArkishCiRun(run) {
  const blob = `${run?.name || ''} ${run?.workflowName || ''} ${run?.displayTitle || ''}`.toLowerCase();
  if (!blob.trim()) return false;
  // Product tokens with word boundaries (avoid spark, dark, lark false positives).
  if (/\barkgate(?:-check)?\b/.test(blob)) return true;
  if (/\bark-check\b/.test(blob)) return true;
  if (/\bark\s+architecture\b/.test(blob)) return true;
  if (/\barchitecture\s+(?:gate|check)\b/.test(blob)) return true;
  if (/\b(?:arkgate|ark)\s+architecture\s+gate\b/.test(blob)) return true;
  // Standalone workflow names generated by Ark (`name: Ark architecture gate`)
  if (/\bark architecture gate\b/.test(blob)) return true;
  return false;
}

/**
 * Observe recent GitHub Actions success for Ark architecture checks (EH06).
 * Independent of branch-protection / required-status policy APIs.
 * Never falls back to non-Ark green jobs (lint/test).
 *
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv, repo?: string, limit?: number }} [opts]
 * @returns {{ runtimeObserved: boolean, latestCiRun: string|null, reason: string, runs?: unknown[] }}
 */
export function reportGithubCiRuntime(opts = {}) {
  const cwd = opts.cwd ?? process.cwd();
  const env = opts.env ?? process.env;
  const limit = Number.isFinite(Number(opts.limit)) ? Math.max(1, Number(opts.limit)) : 30;
  if (runGh(['--version'], { env, run: opts.run }).status !== 0) {
    return { runtimeObserved: false, latestCiRun: null, reason: 'gh-cli-unavailable' };
  }
  const args = [
    'run', 'list',
    '--limit', String(limit),
    '--json', 'name,conclusion,status,workflowName,displayTitle,event',
  ];
  if (opts.repo) args.push('--repo', opts.repo);
  const result = runGh(args, { cwd, env, run: opts.run });
  if (result.status !== 0) {
    const err = `${result.stderr || ''}${result.stdout || ''}`.slice(0, 400);
    return {
      runtimeObserved: false,
      latestCiRun: null,
      reason: classifyGithubProviderFailure(err) === 'provider-policy-unavailable-plan'
        ? 'provider-policy-unavailable-plan'
        : 'ci-runtime-unverified',
    };
  }
  let runs = [];
  try {
    runs = JSON.parse(result.stdout || '[]');
  } catch {
    return { runtimeObserved: false, latestCiRun: null, reason: 'ci-runtime-unverified' };
  }
  if (!Array.isArray(runs)) {
    return { runtimeObserved: false, latestCiRun: null, reason: 'ci-runtime-unverified' };
  }
  const relevant = runs.filter(isArkishCiRun);
  if (relevant.length === 0) {
    return {
      runtimeObserved: false,
      latestCiRun: null,
      reason: runs.length === 0 ? 'ci-runtime-empty' : 'ci-runtime-no-ark-runs',
      runs: runs.slice(0, 5),
    };
  }
  const success = relevant.find(
    (run) => String(run?.conclusion || '').toLowerCase() === 'success'
  );
  if (success) {
    return {
      runtimeObserved: true,
      latestCiRun: 'success',
      reason: 'ok',
      runs: relevant.slice(0, 5),
    };
  }
  const latest = relevant[0];
  const latestConclusion = latest
    ? String(latest.conclusion || latest.status || 'unknown').toLowerCase()
    : null;
  return {
    runtimeObserved: false,
    latestCiRun: latestConclusion,
    reason: 'ci-runtime-no-success',
    runs: relevant.slice(0, 5),
  };
}

/** Query classic branch protection and all active branch rules before reporting absence. */
export function reportGithubBranchProtection(opts = {}) {
  const cwd = opts.cwd ?? process.cwd();
  const env = opts.env ?? process.env;
  if (runGh(['--version'], { env, run: opts.run }).status !== 0) {
    return { available: false, reason: 'gh-cli-unavailable', runtimeObserved: false, latestCiRun: null };
  }
  let repo = opts.repo;
  let branch = opts.branch;
  if (!repo || !branch) {
    const args = ['repo', 'view', ...(repo ? [repo] : []), '--json', 'nameWithOwner,defaultBranchRef'];
    const metadata = parseJson(runGh(args, { cwd, env, run: opts.run }));
    if (!metadata?.nameWithOwner || !metadata?.defaultBranchRef?.name) {
      return { available: false, reason: 'gh-repo-unavailable', runtimeObserved: false, latestCiRun: null };
    }
    repo ??= metadata.nameWithOwner;
    branch ??= metadata.defaultBranchRef.name;
  }

  const classicResult = runGh([
    'api', `repos/${repo}/branches/${encodeURIComponent(branch)}/protection`, '--jq',
    '{strict: .required_status_checks.strict, contexts: .required_status_checks.contexts, checks: .required_status_checks.checks, enforcesAdmins: .enforce_admins.enabled}',
  ], { cwd, env, run: opts.run });
  const rulesResult = runGh(
    ['api', `repos/${repo}/rules/branches/${encodeURIComponent(branch)}`],
    { cwd, env, run: opts.run }
  );
  const classic = parseJson(classicResult);
  const rules = parseJson(rulesResult);
  const classicAvailable = classic !== null && !Array.isArray(classic);
  const rulesAvailable = Array.isArray(rules);

  const contexts = classicAvailable && Array.isArray(classic.contexts)
    ? classic.contexts.map(String)
    : [];
  const checks = classicAvailable && Array.isArray(classic.checks)
    ? classic.checks.map((check) => ({
        context: String(check?.context || check?.name || ''),
        app_id: Number.isInteger(check?.app_id) ? check.app_id : null,
      })).filter((check) => check.context)
    : [];
  const statusRules = rulesAvailable
    ? rules.filter((rule) => rule?.type === 'required_status_checks')
        .flatMap((rule) => rule?.parameters?.required_status_checks ?? [])
        .map((check) => ({
          context: String(check?.context || ''),
          integration_id: Number.isInteger(check?.integration_id) ? check.integration_id : null,
        })).filter((check) => check.context)
    : [];
  const hasWorkflowRule = rulesAvailable && rules.some((rule) => rule?.type === 'workflows');
  const all = [...new Set([...contexts, ...checks.map((check) => check.context), ...statusRules.map((check) => check.context)])];
  const requiredNames = new Set(all);
  const local = localArkContexts(cwd);
  const classicRequired = classicAvailable
    ? classifyRequired(local, contexts, checks, 'app_id', requiredNames)
    : 'unverified';
  const rulesRequired = rulesAvailable
    ? classifyRequired(local, [], statusRules, 'integration_id', requiredNames)
    : 'unverified';
  const arkCheckRequired = combineRequired(
    classicRequired, rulesRequired, classicAvailable, rulesAvailable, hasWorkflowRule
  );
  // true only when every required Ark check is bound to GitHub Actions; unbound or
  // legacy-context-only requirements can be satisfied by any status writer.
  const arkBindings = [
    ...checks.map((check) => ({ context: check.context, id: check.app_id })),
    ...statusRules.map((check) => ({ context: check.context, id: check.integration_id })),
  ].filter((check) => local.contexts.has(check.context));
  const arkCheckSourceBound = arkCheckRequired !== true
    ? 'unverified'
    : arkBindings.length > 0 && arkBindings.every((check) => check.id === GITHUB_ACTIONS_APP_ID);
  const available = arkCheckRequired === true || (classicAvailable && rulesAvailable);
  // Required Ark contexts that an unrequired upstream failure could skip (reported as success).
  const arkCheckUpstreamNotRequired = [...new Set(all
    .filter((name) => local.contexts.has(name))
    .flatMap((name) => unrequiredUpstream(local, name, requiredNames)))];
  const error = `${classicResult.stderr || ''}${rulesResult.stderr || ''}`.slice(0, 400);

  let reason = available ? 'ok' : 'provider-enforcement-unverified';
  if (!available) {
    // Plan-restriction only when neither classic nor ruleset evidence could be read.
    // Partial success (one source OK, other 403) stays generic unverified — not a plan claim.
    if (!classicAvailable && !rulesAvailable) {
      const classicFail =
        classicResult.status !== 0 ? String(classicResult.stderr || classicResult.stdout || '') : '';
      const rulesFail =
        rulesResult.status !== 0 ? String(rulesResult.stderr || rulesResult.stdout || '') : '';
      reason = classifyGithubProviderFailure(`${classicFail}\n${rulesFail}\n${error}`, {
        classicAvailable,
        rulesAvailable,
      });
    }
  }

  // EH06: CI runtime observation is independent of branch-protection availability.
  const ciRuntime = opts.includeCiRuntime === false
    ? { runtimeObserved: false, latestCiRun: null, reason: 'skipped' }
    : reportGithubCiRuntime({ cwd, env, repo });

  return {
    available,
    reason,
    // Alias for consumers that look for the short code
    policyReason: reason === 'provider-policy-unavailable-plan' ? 'unavailable-plan' : reason,
    repo,
    branch,
    requiredStatusChecks: all,
    requiredStatusCheckDetails: checks,
    requiredStatusRuleDetails: statusRules,
    strict: classicAvailable ? Boolean(classic.strict) : null,
    enforcesAdmins: classicAvailable ? Boolean(classic.enforcesAdmins) : null,
    arkCheckRequired,
    arkCheckSourceBound,
    arkCheckUpstreamNotRequired,
    // hard merge remains false when status is not proven required
    hard: arkCheckRequired === true ? undefined : false,
    runtimeObserved: ciRuntime.runtimeObserved === true,
    latestCiRun: ciRuntime.latestCiRun,
    ciRuntimeReason: ciRuntime.reason,
    raw: { classic, rules, ...(error ? { error } : {}), ciRuntime },
  };
}
