/**
 * What git knows about one turn: the repository, the commits that the session started from, the
 * paths that changed since then, and the text at such a commit. Paths are relative to the top level
 * of the repository.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { runGit } from './git-change-scope.mjs';
import { privateTempDirectory, secureDirectory } from './private-temp-dir.mjs';

const STATE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** A larger set of changed files is not recorded: the session start must stay cheap. */
const MAX_DIRTY_FILES = 2_000;
const MAX_DIRTY_BYTES = 1024 * 1024;

const splitNul = (text) => String(text).split('\0').filter(Boolean);
const detailOf = (result) => result.error?.code ?? String(result.stderr || '').trim().split('\n')[0];

/** @returns {{ top: string, head: string, mergeHeads: string[] } | { none: string }} throws when git fails */
export function openRepository(directory) {
  const answer = runGit(directory, ['rev-parse', '--show-toplevel', '--git-path', 'MERGE_HEAD', 'HEAD']);
  if (answer.error?.code === 'ENOENT') return { none: 'git is not installed' };
  const [top, mergeFile, head] = String(answer.stdout).split(/\r?\n/);
  if (!answer.error && answer.status === 0) {
    let merging = '';
    try {
      merging = fs.readFileSync(path.resolve(directory, mergeFile), 'utf8');
    } catch {
      // No merge in progress.
    }
    return { top: path.resolve(top), head, mergeHeads: merging.split('\n').filter(Boolean) };
  }
  if (!answer.error && !path.isAbsolute(top ?? '')) return { none: 'this project is not a git repository' };
  if (runGit(directory, ['rev-parse', '--verify', 'HEAD']).status !== 0) {
    return { none: 'this git repository has no commit yet' };
  }
  throw new Error(`git rev-parse failed: ${detailOf(answer)}`);
}

/** Reflog entries that bring a commit to HEAD, and do not make one. */
const ARRIVES = /^(?:checkout|reset|clone)\b|^(?:merge|pull)\b.*: Fast-forward$/;

/**
 * Which of `recent` (commits with a time after the session start) are work of the session. The
 * reflog of HEAD names the ones that a command in this work tree made, also when they are pushed.
 * Not of the session: an old commit that a rebase only moved, and a commit that only came from a
 * remote. Without a reflog the time decides. Null when git gives an error.
 */
function madeInSession({ top, head, mergeHeads }, recent, since, start) {
  if (recent.size === 0) return recent;
  const reflog = runGit(top, ['log', '-g', `--max-age=${start}`, '--format=%H %at %gs', 'HEAD']);
  if (reflog.error || reflog.status !== 0) return null;
  const entries = [...reflog.stdout.matchAll(/^(\w+) (\d+) ?(.*)$/gm)];
  if (entries.length === 0 && head !== since.head) return recent;
  const made = new Set();
  const moved = new Set();
  for (const [, commit, authored, subject] of entries) {
    const step = subject.match(/^(?:rebase|pull)\b.*? \((\w+)\):/)?.[1];
    if (step === 'start' || step === 'finish' || (!step && ARRIVES.test(subject))) continue;
    (step === 'pick' && Number(authored) < start ? moved : made).add(commit);
  }
  const unknown = [...recent].filter((commit) => !made.has(commit) && !moved.has(commit));
  if (unknown.length > 0) {
    const local = runGit(top, ['log', '--format=%H', head, ...mergeHeads, `^${since.head}`, '--not', '--remotes']);
    if (local.error || local.status !== 0) return null;
    const notPushed = new Set(local.stdout.split('\n'));
    for (const commit of unknown) if (notPushed.has(commit)) made.add(commit);
  }
  return made;
}

/**
 * The commits to compare the work tree with. `since` is HEAD when the session started and the time
 * of that. `primary` is the newest commit of the branch below the work of the session. A
 * violation that one of `others` has came in with that commit.
 * @returns {{ primary: string, others: string[] }}
 */
export function turnReferences({ top, head, mergeHeads }, since) {
  const alone = { primary: head, others: mergeHeads };
  if (!since || (since.head === head && mergeHeads.length === 0)) return alone;
  const log = runGit(top, ['log', '--format=%H %ct %P', head, ...mergeHeads, `^${since.head}`]);
  if (log.error || log.status !== 0) return alone;
  const start = Math.floor(since.at / 1000);
  const commits = new Map();
  const recent = new Set();
  for (const line of log.stdout.split('\n').filter(Boolean)) {
    const [commit, time, ...parents] = line.split(' ').filter(Boolean);
    commits.set(commit, parents);
    if (Number(time) >= start) recent.add(commit);
  }
  const own = madeInSession({ top, head, mergeHeads }, recent, since, start);
  if (!own) return alone;
  const isOwn = (commit) => commits.has(commit) && own.has(commit);
  let primary = head;
  while (isOwn(primary)) primary = commits.get(primary)[0] ?? since.head;
  const cameIn = [...commits].flatMap(([commit, parents]) => (isOwn(commit) ? parents : []));
  const others = new Set([...mergeHeads, ...cameIn].filter((commit) => commits.has(commit) && !isOwn(commit)));
  // The session amended, moved or left the start commit: its violations are not new either.
  const startIsBelow = [...commits.values()].some((parents) => parents.includes(since.head));
  if (!commits.has(primary) || !startIsBelow) others.add(since.head);
  others.delete(primary);
  return { primary, others: [...others] };
}

/** Paths that differ from `commit` (committed, staged or not), plus untracked files. */
export function listChangesSince(top, commit) {
  const diff = runGit(top, [
    '--no-optional-locks', 'diff', '--no-ext-diff', '--no-renames', '--name-status', '-z', commit,
  ]);
  if (diff.error || diff.status !== 0) throw new Error(`git diff failed: ${detailOf(diff)}`);
  const untracked = runGit(top, ['ls-files', '-z', '--others', '--exclude-standard']);
  if (untracked.error || untracked.status !== 0) throw new Error('git ls-files failed');
  const fields = splitNul(diff.stdout);
  const paths = new Set(splitNul(untracked.stdout));
  const deleted = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    paths.add(fields[index + 1]);
    if (fields[index] === 'D') deleted.push(fields[index + 1]);
  }
  return { paths: [...paths].sort(), deleted };
}

/** Hash of one file, or null when it is not there or too large to read at each hook. */
function fileIdentity(top, file) {
  try {
    const absolute = path.join(top, file);
    if (fs.statSync(absolute).size > MAX_DIRTY_BYTES) return null;
    return createHash('sha256').update(fs.readFileSync(absolute)).digest('hex').slice(0, 32);
  } catch {
    return null;
  }
}

/** Source, contract and resolution files that differ from HEAD: the user changed them before the session. */
function dirtyFiles({ top, head }) {
  const files = listChangesSince(top, head).paths.filter((file) => /\.(?:[cm]?[jt]sx?|json)$/.test(file));
  if (files.length > MAX_DIRTY_FILES) return {};
  const identities = files.map((file) => [file, fileIdentity(top, file)]);
  return Object.fromEntries(identities.filter(([, identity]) => identity !== null));
}

/**
 * True when the violation was in the work tree before the session: its file has the uncommitted
 * content of the session start, and so has each other changed file that can make the violation (the
 * import path, the target, the contract, and what decides where an import goes).
 */
export function isFromBeforeSession({ top, paths, since }, { prefix, law, resolution }, violation) {
  const unchanged = (file) => {
    const recorded = since?.dirty && Object.hasOwn(since.dirty, file) ? since.dirty[file] : null;
    return recorded !== null && recorded === fileIdentity(top, file);
  };
  const { file, files = [], target } = violation;
  const causes = [target, ...law, ...resolution]
    .filter((name) => typeof name === 'string')
    .map((name) => prefix + name);
  // Each file of an import cycle can be the one that closed it.
  const anchors = violation.ruleId === 'CIRCULAR_DEPENDENCY' ? files : [file];
  return anchors.some(unchanged) && [...files, ...causes].every((name) => !paths.includes(name) || unchanged(name));
}

/** One hash for "the same work tree": the commits, every changed path, and the content of `files`. */
export function workTreeIdentity(top, files, facts) {
  const hash = createHash('sha256').update(JSON.stringify(facts));
  for (const file of files) {
    hash.update(`\0${file}\0`);
    try {
      hash.update(fs.readFileSync(path.join(top, file)));
    } catch {
      hash.update('absent');
    }
  }
  return hash.digest('hex');
}

function dropOldStates(directory) {
  for (const entry of fs.readdirSync(directory)) {
    const file = path.join(directory, entry);
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (stat && Date.now() - stat.mtimeMs > STATE_MAX_AGE_MS) fs.rmSync(file, { force: true });
  }
}

/** Memory of one session. Without a safe directory nothing is remembered. */
export function openSessionState(payload, root) {
  const id = payload.session_id ?? payload.sessionId ?? payload.conversation_id ?? payload.conversationId;
  const named = typeof id === 'string' && id !== '';
  const directory = path.join(privateTempDirectory(), 'turn-end');
  const name = createHash('sha256').update(JSON.stringify(named ? [id] : ['', root])).digest('hex').slice(0, 32);
  const file = path.join(directory, `${name}.json`);
  const usable = secureDirectory(privateTempDirectory()) && secureDirectory(directory);
  let value = {};
  try {
    if (usable) value = JSON.parse(fs.readFileSync(file, 'utf8')) ?? {};
  } catch {
    // First hook of this session.
  }
  const save = (next) => {
    if (!usable) return false;
    try {
      const temporary = `${file}.${process.pid}`;
      fs.writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 });
      fs.renameSync(temporary, file);
      dropOldStates(directory);
      return true;
    } catch {
      return false;
    }
  };
  return {
    value,
    save,
    /**
     * The start of the session in this repository; the first hook that asks decides it. Only the
     * session-start hook gives `dirtyOf`: at a turn end, an uncommitted file can be the agent's.
     */
    startOf({ top, head }, dirtyOf) {
      // Without a session id the start of another session would count.
      if (!named) return null;
      if (!value.starts?.[top]) {
        const dirty = dirtyOf?.({ top, head });
        value.starts = { ...value.starts, [top]: { head, at: Date.now(), ...(dirty ? { dirty } : {}) } };
        save(value);
      }
      return value.starts[top];
    },
  };
}

/** Session start: a commit that the agent makes before its first turn end must not hide its work. */
export function rememberSessionStart(payload, root) {
  try {
    const repository = openRepository(root);
    if (!repository.none) openSessionState(payload, root).startOf(repository, dirtyFiles);
  } catch {
    // The turn-end check then starts from HEAD of the first turn end.
  }
}
