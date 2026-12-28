/**
 * UpgradeOutcome — one value for `upgrade --apply`.
 *
 * Sketch (D2). Callers see one object and one exit mapping. Gitignore
 * detection, rule aggregation, and version-note lookup stay in here.
 *
 *   classifyManagedAsset({ ..., gitignored }) →
 *     { state: 'absent-local', requiresConsent: false } when recorded + gitignored + missing
 *
 *   runPostUpgradeVerification(root) →
 *     { verdict: 'green'|'red'|'error'|'skipped', failing: [{ ruleId, count, sample }], behaviorChanges: string[], error? }
 *     'error' = the check gave no readable verdict (tool failure, not a rule failure)
 *
 *   exitCodeFor(outcome) →
 *     0 applied+green (also nothing-to-apply / verification skipped)
 *     3 applied+red
 *     2 a file waits for consent (the others are written)
 *     4 package updated, project files not yet: a conflict needs a preview first
 *     5 nothing else is wrong, but a hook command of the project does not start
 *     1 error (also applied, but the verification could not run)
 *
 * JSON fields on the existing upgrade payload are additive (`outcome`, `postUpgrade`,
 * per-asset `reason` / `nextCommand`, state `absent-local`).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { runningArkgateVersion } from './arkgate-pins.mjs';
import { hookLauncherProbes } from './hook-merge.mjs';
import { behaviorChangeLines } from './upgrade-behavior-changes.mjs';

/** The check prints one JSON row per warning; a large tree passes 10 MB. */
const CHECK_MAX_BUFFER = 512 * 1024 * 1024;

/**
 * @typedef {'applied-green'|'applied-skipped'|'applied-red'|'applied-unverified'|'applied-partial'|'applied-hook-failed'|'hook-failed'|'files-pending'|'blocked'|'error'|'nothing'|'preview'} UpgradeOutcomeKind
 * @typedef {{ ruleId: string, count: number, sample: string }} FailingRule
 * @typedef {{
 *   verdict: 'green'|'red'|'error'|'skipped',
 *   failing: FailingRule[],
 *   behaviorChanges: string[],
 *   mode: 'strict-merge'|'skipped',
 *   exitCode: number,
 *   error?: string,
 *   stderr?: string,
 * }} PostUpgradeVerification
 * @typedef {{
 *   kind: UpgradeOutcomeKind,
 *   applied: boolean,
 *   blocked: boolean,
 *   postUpgrade: PostUpgradeVerification|null,
 *   error?: string,
 * }} UpgradeOutcome
 */

export const ABSENT_LOCAL_REASON =
  'Recorded managed file is missing and gitignored (per-machine file). Recreated without consent.';

/**
 * @param {string} state
 * @returns {string}
 */
export function blockedAssetReason(state) {
  if (state === 'missing') {
    return 'Recorded managed file is missing and is not gitignored. Apply will not recreate a deleted file without consent.';
  }
  if (state === 'conflicted') {
    return 'The template and your file both changed. Your file stays; the other files are updated.';
  }
  return 'Apply needs consent before changing this managed file.';
}

/**
 * Paths git would ignore. Not a git repo, or git missing → empty set
 * (fail closed toward consent). Global excludes are not consulted.
 *
 * @param {string} root
 * @param {string[]} relativePaths
 * @returns {Set<string>}
 */
export function gitignoredPathSet(root, relativePaths) {
  const paths = [...new Set(relativePaths.filter((entry) => typeof entry === 'string' && entry.length > 0))];
  if (paths.length === 0) return new Set();
  let result;
  try {
    result = spawnSync(
      'git',
      ['-c', 'core.excludesFile=/dev/null', 'check-ignore', '-z', '--stdin'],
      {
        cwd: root,
        input: `${paths.join('\0')}\0`,
        encoding: 'utf8',
        timeout: 5000,
        env: {
          ...process.env,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
        },
      }
    );
  } catch {
    return new Set();
  }
  if (!result || result.error || (result.status !== 0 && result.status !== 1)) return new Set();
  const ignored = new Set();
  for (const entry of String(result.stdout ?? '').split('\0')) {
    if (entry) ignored.add(entry);
  }
  return ignored;
}

const listOf = (value) => (Array.isArray(value) ? value : []);

/** Everything in the check JSON that can make a strict merge red, as rows with a rule id. */
function failingRows(check) {
  const incomplete = check?.completeness && check.completeness !== 'complete' ? check.completenessReasons : [];
  const policy = check?.policyDelta?.valid === false ? check.policyDelta.findings : [];
  const design = check?.designDelta?.valid === false ? check.designDelta.changes : [];
  return [
    ...listOf(check?.violations),
    ...listOf(check?.warnings),
    ...listOf(incomplete).map((reason) => ({ ...reason, ruleId: reason?.code })),
    ...listOf(policy)
      .filter((finding) => ['weakening', 'judgment-required'].includes(finding?.classification))
      .map((finding) => ({ ...finding, ruleId: `policy ${finding.classification}` })),
    ...listOf(design).map((change) => ({ ...change?.evidence, ruleId: change?.smellId, message: change?.repairHint })),
  ];
}

/**
 * @param {unknown} check
 * @returns {FailingRule[]}
 */
export function aggregateFailingRules(check) {
  /** @type {Map<string, FailingRule>} */
  const groups = new Map();
  for (const violation of failingRows(check)) {
    if (!violation || typeof violation !== 'object') continue;
    if (violation.failsStrict === false) continue;
    const ruleId = typeof violation.ruleId === 'string' && violation.ruleId.trim()
      ? violation.ruleId.trim()
      : 'UNKNOWN';
    const existing = groups.get(ruleId) ?? { ruleId, count: 0, sample: '' };
    existing.count += Number.isInteger(violation.count) && violation.count > 0 ? violation.count : 1;
    if (!existing.sample) existing.sample = sampleForViolation(violation, ruleId);
    groups.set(ruleId, existing);
  }
  return [...groups.values()].sort(
    (left, right) => right.count - left.count || left.ruleId.localeCompare(right.ruleId)
  );
}

/**
 * @param {Record<string, unknown>} violation
 * @param {string} ruleId
 */
function sampleForViolation(violation, ruleId) {
  const file = typeof violation.file === 'string'
    ? violation.file
    : typeof violation.path === 'string'
      ? violation.path
      : String(listOf(violation.samples)[0] ?? '');
  const line = Number.isInteger(violation.line) ? `:${violation.line}` : '';
  const where = file ? `${file}${line}` : '';
  const message = typeof violation.message === 'string' ? violation.message.trim() : '';
  const sample = [where, message].filter(Boolean).join(' — ') || ruleId;
  return sample.length > 180 ? `${sample.slice(0, 177)}...` : sample;
}

/**
 * @param {string} stdout
 * @returns {Record<string, unknown>|null}
 */
function parseCheckStdout(stdout) {
  const text = typeof stdout === 'string' ? stdout.trim() : '';
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start === -1 || end <= start) return null;
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
}

/**
 * @param {string} root
 * @param {string} arkCheck
 * @returns {{ exitCode: number, stdout: string, stderr: string, error?: string }}
 */
function spawnArchitectureCheck(root, arkCheck) {
  if (typeof arkCheck !== 'string' || !arkCheck) {
    return { exitCode: 1, stdout: '', stderr: '', error: 'the architecture check binary is missing' };
  }
  // The generated CI job of a project with a frozen baseline applies it, so this verdict does too.
  const baseline = fs.existsSync(path.join(root, '.ark-baseline.json')) ? ['--baseline', '.ark-baseline.json'] : [];
  const result = spawnSync(
    process.execPath,
    [arkCheck, '--root', root, '--config', 'ark.config.json', '--strict-merge', ...baseline, '--json'],
    {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      maxBuffer: CHECK_MAX_BUFFER,
    }
  );
  const error = result.error
    ? `could not read the check output: ${result.error.code ?? result.error.message}`
    : result.signal
      ? `the check was stopped by ${result.signal}`
      : undefined;
  return {
    exitCode: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    ...(error ? { error } : {}),
  };
}

/**
 * Structured post-upgrade verification. Reuses check JSON (rule ids), and
 * attaches behavior-change lines from the shipped per-version table.
 *
 * @param {string} root
 * @param {{
 *   strict?: boolean,
 *   arkCheck?: string,
 *   packageVersion?: string,
 *   checkResult?: { exitCode?: number, status?: number, stdout?: string, stderr?: string, error?: string },
 * }} [options]
 * @returns {PostUpgradeVerification}
 */
export function runPostUpgradeVerification(root, options = {}) {
  const behaviorChanges = behaviorChangeLines();
  if (options.strict === false) {
    return {
      verdict: 'skipped',
      failing: [],
      behaviorChanges,
      mode: 'skipped',
      exitCode: 0,
    };
  }
  const raw = options.checkResult ?? spawnArchitectureCheck(root, options.arkCheck);
  const exitCode = raw.exitCode ?? raw.status ?? 1;
  const stderr = typeof raw.stderr === 'string' && raw.stderr.trim() ? raw.stderr.trim() : undefined;
  const parsed = raw.error ? null : parseCheckStdout(raw.stdout ?? '');
  const error =
    raw.error ?? (parsed ? undefined : `the check exited ${exitCode} without a readable JSON verdict`);
  if (error) {
    return {
      verdict: 'error',
      failing: [],
      behaviorChanges,
      mode: 'strict-merge',
      exitCode: exitCode || 1,
      error,
      ...(stderr ? { stderr } : {}),
    };
  }
  const failing = aggregateFailingRules(parsed);
  const red = exitCode !== 0 || parsed?.ok === false || parsed?.valid === false;
  if (red && failing.length === 0) {
    const missing = Array.isArray(parsed?.missing) ? parsed.missing.join(', ') : '';
    const sample = String(parsed?.message || missing || raw.stderr || '').trim() || 'architecture check failed';
    failing.push({
      ruleId: typeof parsed?.error === 'string' ? parsed.error : 'ARCHITECTURE_CHECK',
      count: 1,
      sample: sample.length > 180 ? `${sample.slice(0, 177)}...` : sample,
    });
  }
  return {
    verdict: red ? 'red' : 'green',
    failing: red ? failing : [],
    behaviorChanges,
    mode: 'strict-merge',
    exitCode: red ? (exitCode || 1) : 0,
    ...(stderr ? { stderr } : {}),
  };
}

/**
 * @param {{
 *   applied?: boolean,
 *   blocked?: boolean,
 *   nothingToApply?: boolean,
 *   waiting?: boolean,
 *   launcherFailed?: boolean,
 *   filesPending?: boolean,
 *   postUpgrade?: PostUpgradeVerification|null,
 *   error?: unknown,
 * }} input
 * @returns {UpgradeOutcome}
 */
export function upgradeOutcome(input) {
  if (input.error != null && input.error !== false) {
    const message = input.error instanceof Error ? input.error.message : String(input.error);
    return { kind: 'error', applied: false, blocked: false, postUpgrade: null, error: message };
  }
  if (input.filesPending) {
    return { kind: 'files-pending', applied: false, blocked: true, postUpgrade: null };
  }
  if (input.blocked) {
    return { kind: 'blocked', applied: false, blocked: true, postUpgrade: null };
  }
  if (input.nothingToApply && !input.applied) {
    if (input.launcherFailed) return { kind: 'hook-failed', applied: false, blocked: false, postUpgrade: null };
    return { kind: 'nothing', applied: false, blocked: false, postUpgrade: null };
  }
  const postUpgrade = input.postUpgrade ?? null;
  if (postUpgrade?.verdict === 'red') {
    return { kind: 'applied-red', applied: true, blocked: false, postUpgrade };
  }
  if (postUpgrade?.verdict === 'error') {
    return { kind: 'applied-unverified', applied: true, blocked: false, postUpgrade };
  }
  if (input.waiting) {
    return { kind: 'applied-partial', applied: true, blocked: false, postUpgrade };
  }
  if (input.launcherFailed) {
    return { kind: 'applied-hook-failed', applied: true, blocked: false, postUpgrade };
  }
  if (postUpgrade?.verdict === 'skipped') {
    return { kind: 'applied-skipped', applied: Boolean(input.applied), blocked: false, postUpgrade };
  }
  return { kind: 'applied-green', applied: Boolean(input.applied), blocked: false, postUpgrade };
}

/**
 * @param {UpgradeOutcome|null|undefined} outcome
 * @returns {0|1|2|3|4|5}
 */
export function exitCodeFor(outcome) {
  switch (outcome?.kind) {
    case 'applied-green':
    case 'applied-skipped':
    case 'nothing':
    case 'preview':
      return 0;
    case 'applied-red':
      return 3;
    case 'blocked':
    case 'applied-partial':
      return 2;
    case 'files-pending':
      return 4;
    case 'applied-hook-failed':
    case 'hook-failed':
      return 5;
    case 'applied-unverified':
    case 'error':
      return 1;
    default:
      return 1;
  }
}

/**
 * @param {{ mode?: string, exitCode?: number, verdict?: string }} [verification]
 * @returns {boolean|null}
 */
export function architectureVerificationOk(verification) {
  if (!verification || verification.mode === 'skipped' || verification.verdict === 'skipped') return null;
  if (verification.verdict === 'green') return true;
  if (verification.verdict === 'red' || verification.verdict === 'error') return false;
  if (verification.exitCode === 0) return true;
  if (typeof verification.exitCode === 'number') return false;
  return null;
}

/**
 * @param {{ mode?: string, exitCode?: number, verdict?: string, failing?: FailingRule[], error?: string }} [verification]
 * @returns {string}
 */
export function architectureVerificationDetail(verification) {
  if (!verification || verification.mode === 'skipped' || verification.verdict === 'skipped') {
    return 'Strict architecture verification was skipped (--no-strict).';
  }
  if (verification.verdict === 'error') {
    return `Architecture verification did not run to a verdict: ${verification.error ?? 'unknown tool error'}. This is a tool error, not a rule failure.`;
  }
  const code = verification.exitCode;
  if (architectureVerificationOk(verification) === true) {
    return 'Strict-merge architecture verification passed.';
  }
  const failing = Array.isArray(verification.failing) ? verification.failing : [];
  const rules = failing.map((row) => `${row.ruleId} ×${row.count}`).join(', ');
  const head = `Architecture verification exit ${code ?? 'unknown'}.`;
  if (!rules) return head;
  return `${head} Failing rules: ${rules}. Read behaviorChanges before editing code.`;
}

/**
 * Files that a refused apply did not touch.
 * @param {{ assets?: Array<{ blocked?: boolean, path?: string, state?: string, reason?: string }> }} plan
 * @param {string} next command
 * @returns {string[]}
 */
export function formatRefusedAssets(plan, next) {
  const blocked = (plan?.assets ?? []).filter((asset) => asset?.blocked);
  return [
    'Apply refused. No project file was changed.',
    ...blocked.map((asset) => `  ${asset.path} — ${asset.reason || blockedAssetReason(asset.state ?? '')}`),
    `Next: ${next}`,
  ];
}

const HOOK_START_LIMIT_MS = 30_000;
const PROJECT_DIRECTORY_VARIABLES = [
  'CLAUDE_PROJECT_DIR', 'CODEX_PROJECT_DIR', 'CURSOR_PROJECT_DIR', 'GROK_WORKSPACE_ROOT',
];

/**
 * The line that says what went wrong. Node prints its own source line before the error. A launcher
 * that refuses this release can print a title first and name the version below it.
 */
function errorLine(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const version = runningArkgateVersion();
  return (
    lines.find((line) => /^(?:Uncaught )?[\w.]*(?:Error|Exception)\b.*:/.test(line)) ??
    lines.find((line) => version && line.includes(version)) ??
    lines[0]
  );
}

/**
 * @typedef {{
 *   command: string, directory: string, files: string[], ok: boolean, exitCode: number|null, error?: string,
 *   writeGateOff?: string[], writesDenied?: string[], contractUnreadable?: true,
 * }} HookLauncherResult `writeGateOff` and `writesDenied` say what the failure does per host file.
 */

/**
 * Start each distinct hook launcher of the project once, as the host does, in the mode that only
 * prints the session context. A launcher can refuse the new package version, and a host can read
 * its exit code as "no block". Runs only as a part of an upgrade that the user asked for.
 * @param {string} root
 * @returns {HookLauncherResult[]}
 */
export function checkHookLaunchers(root) {
  const probes = hookLauncherProbes((file) => fs.readFileSync(path.join(root, file), 'utf8'));
  // A variable that another host set in this session would hide a failure.
  const environment = { ...process.env };
  for (const name of PROJECT_DIRECTORY_VARIABLES) delete environment[name];
  return probes.map(({ command, directory, variables, files, gates }) => {
    const { status, signal, error, stdout, stderr } = spawnSync(command, {
      cwd: path.join(root, directory),
      shell: true,
      input: '{}',
      encoding: 'utf8',
      timeout: HOOK_START_LIMIT_MS,
      env: { ...environment, ...Object.fromEntries(variables.map((name) => [name, root])) },
    });
    const started = { command, directory, files };
    if (status === 0) return { ...started, ok: true, exitCode: 0 };
    const printed = errorLine(`${stderr ?? ''}\n${stdout ?? ''}`);
    const reason = error?.code === 'ETIMEDOUT' ? `no answer in ${HOOK_START_LIMIT_MS / 1000} s` : signal && `stopped by ${signal}`;
    // The launcher works: the write hook itself denies each write while it cannot read the contract.
    const contractUnreadable = !reason && /^Failed to parse .+\.json: /.test(printed ?? '');
    const denies = (gate) =>
      contractUnreadable || gate.denies === 'always' || (gate.denies === 'exit-2' && status === 2);
    return {
      ...started,
      ok: false,
      exitCode: status,
      error: reason || printed || error?.message || 'no output',
      writeGateOff: gates.filter((gate) => !denies(gate)).map(({ file }) => file),
      writesDenied: gates.filter(denies).map(({ file }) => file),
      ...(contractUnreadable ? { contractUnreadable } : {}),
    };
  });
}

/** @param {HookLauncherResult[]} launchers */
export function formatHookLaunchers(launchers) {
  const failed = launchers.filter(({ ok }) => !ok);
  const unreadable = failed.filter((launcher) => launcher.contractUnreadable);
  const effect = (text, files) => (files.length > 0 ? [`  ${text}: ${files.join(', ')}.`] : []);
  return [
    ...(unreadable.length > 0
      ? [
          `The Ark contract cannot be read. ${unreadable[0].error}`,
          ...effect(
            'These hosts deny each write until you fix the contract',
            [...new Set(unreadable.flatMap(({ writesDenied }) => writesDenied))]
          ),
        ]
      : []),
    ...failed
      .filter((launcher) => !launcher.contractUnreadable)
      .flatMap(({ command, directory, files, exitCode, error, writeGateOff, writesDenied }) => [
        `Hook command FAILED (exit ${exitCode ?? 'none'}${directory === '.' ? '' : `, started in ${directory}`}): ${command}`,
        `  ${error}`,
        ...effect('The write gate of these hosts is off until you fix it', writeGateOff),
        ...effect('These hosts deny each write until you fix it', writesDenied),
        ...effect(
          'The write gate works. Other Ark hooks do not run',
          files.filter((file) => ![...writeGateOff, ...writesDenied].includes(file))
        ),
      ]),
  ];
}

/** The next action after a failure, or null when every launcher started. */
export function hookLauncherAction(launchers) {
  const failed = launchers.filter(({ ok }) => !ok);
  if (failed.length === 0) return null;
  return failed.every((launcher) => launcher.contractUnreadable)
    ? 'fix the Ark contract above. Then run the upgrade again.'
    : 'fix the hook command above. Then run it again until it exits 0.';
}

/**
 * @param {PostUpgradeVerification|null|undefined} postUpgrade
 * @returns {string[]}
 */
export function formatPostUpgradeHuman(postUpgrade) {
  if (!postUpgrade) return [];
  const lines = [`Post-upgrade verification: ${postUpgrade.verdict}.`];
  if (postUpgrade.verdict === 'error') {
    lines.push(
      `Tool error: ${postUpgrade.error ?? 'unknown'}.`,
      'The architecture was not judged. Run arkgate-check --strict-merge to get the verdict.'
    );
    return lines;
  }
  if (postUpgrade.verdict !== 'red') return lines;
  lines.push('Failing rules:');
  const failing = postUpgrade.failing ?? [];
  if (failing.length === 0) lines.push('  (check returned red without a rule id)');
  for (const row of failing) {
    lines.push(`  ${row.ruleId} ×${row.count} — ${row.sample}`);
  }
  lines.push('Read behaviorChanges before editing code.');
  for (const note of postUpgrade.behaviorChanges ?? []) lines.push(`  ${note}`);
  return lines;
}
