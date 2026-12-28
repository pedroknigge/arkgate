/**
 * Verdict of the turn-end check. For each contract with a change it runs `ark-check --changed`
 * against a commit, so rules and baseline are the ones of the CLI, then takes out what that commit
 * already had. Each step is a child process with a time limit: a slow or broken check ends as
 * `unavailable`, never as a hang.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { baselineKey } from './baseline-key.mjs';
import { GIT_MAX_BUFFER, readFilesAt } from './git-change-scope.mjs';
import { changesResolution } from './resolution-inputs.mjs';
import { readArkConfig } from './mcp-contract.mjs';
import { collectGovernedFiles, isGovernedSourcePath } from './scan-files.mjs';
import { classifyChangeSet } from './team-parliament.mjs';
import { cycleMembers, violationFiles } from './violations.mjs';
import { contractSessionFrom } from './team-parliament-io.mjs';
import { listChangesSince } from './turn-end-changes.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ARK_CHECK = path.join(HERE, '..', 'ark-check.mjs');
const HEAD_CHILD = path.join(HERE, 'turn-end-head.mjs');
export const BASELINE = '.ark-baseline.json';
/** Git calls a file moved when half of it is the same. */
const MOVED = 0.5;
const MAX_MOVE_SOURCES = 300;

class Unavailable extends Error {}
const messageOf = (error) => (error instanceof Error ? error.message : String(error));

export function sourceLine(root, violation, text) {
  try {
    const source = text ?? fs.readFileSync(path.join(root, violation.file), 'utf8');
    return (source.split('\n')[violation.line - 1] ?? '').trim();
  } catch {
    return '';
  }
}

function runChild(script, args, { cwd, deadline, input = '' }) {
  const timeout = deadline - Date.now();
  if (timeout <= 0) throw new Unavailable('it reached its time limit');
  const child = spawnSync(process.execPath, [script, ...args], {
    cwd,
    input,
    encoding: 'utf8',
    timeout,
    killSignal: 'SIGKILL',
    maxBuffer: GIT_MAX_BUFFER,
  });
  if (child.error?.code === 'ETIMEDOUT') throw new Unavailable('it reached its time limit');
  if (child.error) throw new Unavailable(child.error.code ?? child.error.message);
  try {
    return JSON.parse(child.stdout);
  } catch {
    const lines = String(child.stderr).trim().split('\n').filter(Boolean);
    throw new Unavailable(lines.find((line) => /error/i.test(line)) ?? lines[0] ?? `exit ${child.status}`);
  }
}

const weakerContract = (turn, file, message) => ({
  ruleId: 'steward-only-loosen',
  file,
  message,
  nextAction: `Restore ${file} from ${turn.label}, or ask the user for a contract session (--contract-session).`,
});

/** Contracts that the commit has and the work tree lost, where source is still there. */
function deletedContracts(turn, configName) {
  if (contractSessionFrom({})) return [];
  const gone = turn.deleted.filter(
    (file) =>
      (file === configName || file.endsWith(`/${configName}`)) &&
      !fs.existsSync(path.join(turn.top, file)) &&
      // A branch that already removed it came in with a merge.
      !turn.others.some((commit) => readFilesAt(turn.top, commit, [file]).get(file) === null)
  );
  const texts = readFilesAt(turn.top, turn.primary, gone);
  return gone.flatMap((file) => {
    try {
      const root = path.join(turn.top, file.slice(0, file.length - configName.length));
      if (collectGovernedFiles(root, JSON.parse(texts.get(file))).length === 0) return [];
    } catch {
      return [];
    }
    return [weakerContract(turn, file, 'The contract is deleted, so no rule governs this source.')];
  });
}

function readContract(turn, prefix, configName) {
  const file = path.isAbsolute(configName) ? configName : path.join(turn.top, prefix, configName);
  try {
    return { config: readArkConfig(file, { required: true }) };
  } catch (error) {
    const relative = path.relative(turn.top, file).split(path.sep).join('/');
    const before = turn.paths.includes(relative) && readFilesAt(turn.top, turn.primary, [relative]).get(relative);
    try {
      JSON.parse(before);
    } catch {
      return { unavailable: error };
    }
    if (!before || contractSessionFrom({})) return { unavailable: error };
    const [reason] = String(error?.message ?? error).split('\n');
    return { finding: weakerContract(turn, relative, `The contract is not readable: ${reason}`) };
  }
}

/** The directory of the nearest contract of each changed file, as a prefix (`''` or `packages/b/`). */
function nearestPrefixes(turn, configName) {
  const known = new Map();
  const nearest = (directory) => {
    if (known.has(directory)) return known.get(directory);
    let answer = null;
    if (fs.existsSync(path.join(turn.top, directory, configName))) answer = directory;
    else if (directory) answer = nearest(directory.replace(/[^/]+\/$/, ''));
    known.set(directory, answer);
    return answer;
  };
  return turn.paths.map((file) => nearest(file.replace(/[^/]+$/, ''))).filter((prefix) => prefix !== null);
}

/**
 * What the turn changed, per contract. `roots` are the contracts of the session itself; the nearest
 * contract of each other changed file in the repository counts too.
 * @returns {{ findings: object[], contracts: object[], unavailable: unknown[] }}
 */
export function scopeOfTurn(turn, roots, configName) {
  const prefixes = roots.map((root) => {
    const relative = path.relative(turn.top, root).split(path.sep).join('/');
    return relative && `${relative}/`;
  });
  if (!path.isAbsolute(configName)) prefixes.push(...nearestPrefixes(turn, configName));
  const scope = { findings: deletedContracts(turn, configName), contracts: [], unavailable: [] };
  for (const prefix of new Set(prefixes)) {
    const paths = turn.paths.filter((file) => file.startsWith(prefix)).map((file) => file.slice(prefix.length));
    if (paths.length === 0) continue;
    const { config, finding, unavailable } = readContract(turn, prefix, configName);
    if (finding) scope.findings.push(finding);
    if (unavailable) scope.unavailable.push(unavailable);
    if (!config) continue;
    const root = path.join(turn.top, prefix);
    const source = paths.filter((file) => isGovernedSourcePath(root, file, config));
    const law = classifyChangeSet(paths).lawPaths;
    const before = (file) => readFilesAt(turn.top, turn.primary, [file]).get(file);
    const resolution = paths.filter((file) => changesResolution(turn.top, prefix + file, before));
    if (source.length + law.length + resolution.length === 0) continue;
    scope.contracts.push({ prefix, root, configName, paths, law, resolution, files: [...source, ...law, ...resolution] });
  }
  return scope;
}

/** True when a merge or a pull brought the contract files exactly as they are now. */
function lawCameIn(turn, { prefix, law }) {
  const now = (file) => {
    const absolute = path.join(turn.top, prefix, file);
    return fs.existsSync(absolute) ? fs.readFileSync(absolute, 'utf8') : null;
  };
  return turn.others.some((commit) => {
    const texts = readFilesAt(turn.top, commit, law.map((file) => prefix + file));
    return law.every((file) => texts.get(prefix + file) === now(file));
  });
}

/** The contract or the baseline got weaker. A project whose commit has no contract is adopting. */
function lawFinding(report, turn, contract) {
  if (contractSessionFrom({})) return null;
  const team = report.teamParliament;
  const { prefix, configName } = contract;
  const config = path.isAbsolute(configName) ? path.relative(turn.top, configName) : prefix + configName;
  const weaker = (report.policyDelta?.findings ?? []).find((finding) =>
    ['weakening', 'judgment-required'].includes(finding.classification)
  );
  const baselineGrew = (team?.baselineGrow ?? 0) > 0;
  if (!baselineGrew && !weaker && team?.reasonId !== 'steward-only-loosen') return null;
  if (readFilesAt(turn.top, turn.primary, [config]).get(config) === null || lawCameIn(turn, contract)) return null;
  if (!baselineGrew) return weakerContract(turn, config, weaker?.message ?? team.message);
  return {
    ruleId: 'steward-only-baseline-grow',
    file: `${prefix}.ark-baseline.json`,
    message: `The baseline freezes new violations that ${turn.label} does not have.`,
    nextAction: `Restore .ark-baseline.json from ${turn.label} and fix the violation, or ask the user for a contract session.`,
  };
}

const blocks = (violation) => violation.failsStrict !== false;

function resultOf(report) {
  const reported = (report.violations ?? []).filter(blocks);
  const reason = report.completenessReasons?.[0]?.message ?? report.message ?? report.error;
  // In a contract session the check is red for the missing acknowledgment only: the source is read.
  const isRead = report.factsHash && report.policyDelta?.valid === false;
  if (reported.length === 0 && report.ok !== true && report.completeness !== 'partial' && !isRead) {
    throw new Unavailable(reason ?? 'the analysis is not complete');
  }
  return {
    reported,
    partial: report.completeness === 'partial' ? (reason ?? 'the analysis is partial') : null,
  };
}

/** Share of the lines that two texts have in common, 0 to 1. */
function likeness(left, right) {
  const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);
  const [before, after] = [lines(left), lines(right)];
  const rest = new Map();
  for (const line of before) rest.set(line, (rest.get(line) ?? 0) + 1);
  let shared = 0;
  for (const line of after) {
    const count = rest.get(line) ?? 0;
    if (count > 0) shared += 1;
    rest.set(line, count - 1);
  }
  const total = before.length + after.length;
  return total === 0 ? 0 : (2 * shared) / total;
}

/** A `target` can be text that is not a path, and then some systems refuse the name. */
function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Files of these violations that `commit` does not have; `moves` gives the old path of a moved one. */
function addedSince(turn, { prefix }, commit, deleted, violations) {
  const files = [
    ...new Set(violations.flatMap((violation) => cycleMembers(violation) ?? [violation.file, violation.target])),
  ].filter((file) => typeof file === 'string' && isFile(path.join(turn.top, prefix, file)));
  const moves = new Map();
  const before = readFilesAt(turn.top, commit, files.map((file) => prefix + file));
  const added = files.filter((file) => before.get(prefix + file) === null);
  const sources = deleted.filter((file) => file.startsWith(prefix) && /\.[cm]?[jt]sx?$/.test(file));
  if (added.length === 0 || sources.length === 0) return { added, moves };
  const gone = [...readFilesAt(turn.top, commit, sources.slice(0, MAX_MOVE_SOURCES))];
  const pairs = added.flatMap((file) => {
    const text = fs.readFileSync(path.join(turn.top, prefix, file), 'utf8');
    return gone.map(([source, old]) => {
      const sameName = path.basename(source) === path.basename(file) ? 0.001 : 0;
      return { file, source, value: likeness(old ?? '', text) + sameName };
    });
  });
  // The best pairs first; a file moves to one place only.
  const taken = new Set();
  for (const { file, source, value } of pairs.sort((left, right) => right.value - left.value)) {
    if (value < MOVED || moves.has(file) || taken.has(source)) continue;
    taken.add(source);
    moves.set(file, source.slice(prefix.length));
  }
  return { added, moves };
}

/** The violations that `commit` does not have. Of several with one key, the ones on a new line. */
function newSince(commit, changes, result, baseline, turn, contract, deadline) {
  const { top } = turn;
  const { prefix, root, configName, manifest, tsconfig } = contract;
  const { added, moves } = addedSince(turn, contract, commit, changes.deleted, result.reported);
  if (result.reported.every(({ file }) => added.includes(file) && !moves.has(file))) return result.reported;
  const paths = changes.paths.filter((file) => file.startsWith(prefix)).map((file) => file.slice(prefix.length));
  const before = runChild(HEAD_CHILD, ['--judge'], {
    cwd: root,
    deadline,
    input: JSON.stringify({ top, prefix, config: configName, manifest, tsconfig, commit, paths, baseline }),
  });
  const oldPath = (file) => moves.get(file) ?? file;
  const keyBefore = (violation) =>
    baselineKey({
      ...violation,
      file: oldPath(violation.file),
      ...(violation.target ? { target: oldPath(violation.target) } : {}),
    });
  // A cycle is old when all its files were in one cycle, also when some files left it.
  const oldCycles = before.cycles.map((members) => new Set(members));
  const isOldCycle = (violation) => {
    const members = cycleMembers(violation)?.map(oldPath);
    return members && oldCycles.some((old) => members.every((file) => old.has(file)));
  };
  const groups = new Map();
  for (const violation of result.reported) {
    if (isOldCycle(violation)) continue;
    const key = keyBefore(violation);
    groups.set(key, [...(groups.get(key) ?? []), violation]);
  }
  return [...groups].flatMap(([key, reported]) => {
    const open = before.open[key] ?? [];
    const frozen = before.frozen[key] ?? [];
    const count = reported.length - open.length;
    if (count <= 0) return [];
    const known = [...open, ...frozen];
    const all = [...reported].sort((left, right) => (left.line ?? 0) - (right.line ?? 0));
    const onNewLine = all.filter((violation) => {
      const index = known.indexOf(sourceLine(root, violation));
      if (index >= 0) known.splice(index, 1);
      return index < 0;
    });
    const picked = [...onNewLine, ...all.filter((item) => !onNewLine.includes(item)).reverse()].slice(0, count);
    const old = moves.get(reported[0].file);
    if (frozen.length > 0 && old) {
      for (const violation of picked) {
        violation.message += ` The baseline froze it in ${old}; the new path is not in the baseline.`;
        violation.nextAction = 'Fix the import, or ask the user for a contract session that updates the baseline.';
      }
    }
    return picked;
  });
}

function judgeContract(turn, contract, deadline) {
  const { root, configName, manifest, tsconfig, resolution } = contract;
  const common = [
    '--root', root, '--config', configName, '--json',
    ...(manifest ? ['--manifest', manifest] : []),
    ...(tsconfig ? ['--tsconfig', tsconfig] : []),
  ];
  // An import of an unchanged file can go to another layer now: this form checks the whole tree.
  const scope = resolution.length > 0 ? '--contract-diff' : '--changed';
  const scoped = runChild(ARK_CHECK, [...common, scope, '--base', turn.primary], { cwd: root, deadline });
  const law = lawFinding(scoped, turn, contract);
  try {
    const source = judgeSource(turn, contract, deadline, common, scoped);
    return { ...source, violations: [...(law ? [law] : []), ...source.violations] };
  } catch (error) {
    if (!law) throw error;
    return { violations: [law], unavailable: messageOf(error) };
  }
}

function judgeSource(turn, contract, deadline, common, scoped) {
  const { root, paths, resolution } = contract;
  const moved = resolution.length > 0;
  const team = scoped.teamParliament;
  let result;
  let baseline = 'commit';
  if (team?.deny && (moved || classifyChangeSet(paths).hasProduct)) {
    // It refused the contract edit before it read the source: check all of it.
    const frozen = fs.existsSync(path.join(root, BASELINE)) ? ['--baseline', BASELINE] : [];
    result = resultOf(runChild(ARK_CHECK, [...common, ...frozen], { cwd: root, deadline }));
    baseline = 'work-tree';
    if (!moved) {
      const changed = new Set(paths);
      result.reported = result.reported.filter((violation) => violationFiles(violation).some((file) => changed.has(file)));
    }
  } else if (team?.deny) return { violations: [] };
  else result = resultOf(scoped);

  let violations = result.reported;
  for (const commit of [turn.primary, ...turn.others]) {
    if (violations.length === 0) break;
    const changes = commit === turn.primary ? turn : listChangesSince(turn.top, commit);
    // What came in with a merge is not new, also when that branch froze it.
    const frozenBy = commit === turn.primary ? baseline : 'none';
    const fresh = newSince(commit, changes, result, frozenBy, turn, contract, deadline);
    violations = commit === turn.primary ? fresh : violations.filter((violation) => fresh.includes(violation));
  }
  return {
    violations: violations.map((violation) => ({
      ...violation,
      file: contract.prefix + violation.file,
      files: violationFiles(violation).map((file) => contract.prefix + file),
    })),
    partial: result.partial,
  };
}

/**
 * @param {{ top: string, primary: string, others: string[], label: string, paths: string[], deleted: string[] }} turn
 * @returns {{ violations: object[], partial?: string | null } | { unavailable: string }} files are relative to `top`
 */
export function judgeTurnContract(turn, contract, deadline) {
  try {
    return judgeContract(turn, contract, deadline);
  } catch (error) {
    return { unavailable: messageOf(error) };
  }
}
