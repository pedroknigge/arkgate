/**
 * What a check read that the git tree SHA does not vouch for: ignored files, installed
 * packages, files outside the repository, and paths that were not there.
 *
 * A tree-cache marker keeps the state of each one. Content, not times: a fresh checkout and
 * install of the same versions on one runner must still hit. An existing directory has no
 * state of its own. The check asked for the entries it needed, and each of those has one.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { settledBefore } from './scan-cache.mjs';
import { typescriptHostCandidates } from './typescript-host.mjs';

/** Read by `--require-gates` and `--require-write-hook`, beside `.github/workflows`. */
const GATE_FILES = [
  'AGENTS.md', '.mcp.json', 'opencode.json', 'opencode.jsonc', 'turbo.json',
  '.agents/hooks.json', '.agents/mcp_config.json', '.claude/settings.json',
  '.codex/config.toml', '.codex/hooks.json', '.cursor/hooks.json', '.cursor/mcp.json',
  '.grok/config.toml', '.grok/hooks/ark-write-gate.json',
];
const WORKFLOWS = '.github/workflows';

function workflowFiles(root) {
  try {
    return fs.readdirSync(path.join(root, WORKFLOWS)).map((name) => `${WORKFLOWS}/${name}`);
  } catch {
    return [];
  }
}

/** Files the arguments name, and files the check reads outside the scan. */
function namedInputs(args) {
  const named = [
    args.config, args.tsconfig, args.baseline, args.policyBase, args.policyAck, args.manifest,
    // Which compiler answers, also when none is installed yet.
    ...typescriptHostCandidates(args.root),
    'node_modules/typescript/package.json',
    ...(args.requireGates || args.requireWriteHook
      ? [...GATE_FILES, WORKFLOWS, ...workflowFiles(args.root)]
      : []),
  ];
  return named
    .filter((file) => typeof file === 'string' && file !== '')
    .map((file) => path.resolve(args.root, file));
}

/** Regular files whose content the tree SHA fixes, or null without an answer from Git. */
function trackedFiles(checkout) {
  const listing = spawnSync('git', ['ls-files', '--stage', '-z'], {
    cwd: checkout,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (listing.status !== 0) return null;
  const files = new Set();
  for (const row of listing.stdout.split('\0')) {
    // A tracked link fixes its target path, not what is there.
    if (row.startsWith('100')) files.add(row.slice(row.indexOf('\t') + 1));
  }
  return files;
}

function inCheckout(checkout, absolute) {
  const relative = path.relative(checkout, absolute);
  const outside = relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
  return outside ? absolute : relative.split(path.sep).join('/');
}

function lstatOrNull(absolute) {
  try {
    return fs.lstatSync(absolute, { throwIfNoEntry: false }) ?? null;
  } catch (error) {
    if (error.code === 'ENOTDIR') return null;
    throw error;
  }
}

function inputState(checkout, absolute) {
  const lstat = lstatOrNull(absolute);
  if (!lstat) return 'missing';
  const stat = lstat.isSymbolicLink() ? fs.statSync(absolute, { throwIfNoEntry: false }) : lstat;
  if (!stat) return 'missing';
  const target = lstat === stat ? '' : `${inCheckout(checkout, fs.realpathSync.native(absolute))} `;
  if (!stat.isFile()) return `${target}directory`;
  return target + createHash('sha256').update(fs.readFileSync(absolute)).digest('hex');
}

/**
 * `[path, state]` of every input Git does not vouch for, or null when one of them could have
 * changed during the check, or cannot be read.
 * @param {{ root: string }} args
 * @param {Iterable<string>} observed absolute paths the scan asked the file system about
 * @param {number} startedAtMs
 */
export function recordUncoveredInputs(args, checkout, observed, startedAtMs) {
  const tracked = trackedFiles(checkout);
  if (!tracked) return null;
  const root = path.resolve(args.root);
  const realRoot = fs.realpathSync.native(root);
  const states = new Map();
  try {
    for (const read of [...observed, ...namedInputs(args)]) {
      const input = path.resolve(read);
      const absolute = input.startsWith(`${root}${path.sep}`) ? realRoot + input.slice(root.length) : input;
      const name = inCheckout(checkout, absolute);
      if (tracked.has(name) || states.has(name)) continue;
      const lstat = lstatOrNull(absolute);
      if (lstat?.isDirectory()) continue;
      if (lstat && !settledBefore(lstat, startedAtMs)) return null;
      states.set(name, inputState(checkout, absolute));
    }
  } catch {
    return null;
  }
  return [...states];
}

/** True when each recorded input still has its state. */
export function sameUncoveredInputs(checkout, inputs) {
  if (!Array.isArray(inputs)) return false;
  try {
    return inputs.every(([name, state]) => inputState(checkout, path.resolve(checkout, name)) === state);
  } catch {
    return false;
  }
}
