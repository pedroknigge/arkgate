/**
 * Turn-end check (`arkgate-mcp --stop-hook`): the host asks before the agent ends its turn, so a
 * violation that came in through the shell, also one that is committed, is still held. It is not a
 * write boundary.
 *
 * The turn always ends when: nothing governed changed since the start of the session, there is no
 * contract or no git history, the check could not run, or the same content was already reported in
 * this session. The agent is held at most MAX_HOLDS times in one chain of continuations.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { baselineKey } from './baseline-key.mjs';
import { CI_IS_THE_GATE, parsePayload, shorten, turnEndHold, turnEndRelease } from './host-hook-io.mjs';
import { discoverSessionRoots } from './mcp-hook-payload.mjs';
import { shippedArkgateVersion } from './package-manager.mjs';
import {
  isFromBeforeSession,
  listChangesSince,
  openRepository,
  openSessionState,
  turnReferences,
  workTreeIdentity,
} from './turn-end-changes.mjs';
import { judgeTurnContract, scopeOfTurn } from './turn-end-judge.mjs';

const MAX_HOLDS = 3;
/** A host that sends no loop field: holds closer than this belong to one chain. */
const CHAIN_MS = 10 * 60 * 1000;
/** Below the 120 s timeout of the installed hooks, so that the reason still reaches the user. */
const CHECK_LIMIT_MS = 100_000;
const MAX_TOLD = 2_000;

/** True / false when the host says whether an earlier stop hook already continued this turn. */
function continuationOf(payload) {
  for (const field of ['stop_hook_active', 'stopHookActive', 'continuationActive']) {
    if (typeof payload[field] === 'boolean') return payload[field];
  }
  return Number.isInteger(payload.loop_count) ? payload.loop_count > 0 : null;
}

/** The user or the host cut the turn: there is no agent left to fix anything. */
function turnWasCut(payload) {
  return (
    ['aborted', 'error'].includes(payload.status) ||
    /^(?:ERROR|USER_CANCELED|MAX_)/.test(String(payload.terminationReason ?? ''))
  );
}

function argValue(argv, flag) {
  const index = argv.indexOf(flag);
  return index < 0 ? undefined : argv[index + 1];
}

function describe(violation) {
  const place = violation.line ? `${violation.file}:${violation.line}` : violation.file;
  return shorten(`${place} [${violation.ruleId}] ${violation.message}`);
}

function holdMessage(violations, label) {
  const [first] = violations;
  const others = violations.length - 1;
  return [
    `ArkGate turn-end check: this work tree adds ${violations.length === 1 ? 'a violation' : `${violations.length} violations`} that ${label} does not have.`,
    describe(first),
    `Next: ${first.nextAction ?? 'Move the import or run /ark-place. Do not weaken ark.config.json.'}`,
    ...(others > 0 ? [`And ${others} more violation${others === 1 ? '' : 's'}.`] : []),
  ].join('\n');
}

const releaseMessage = (why, summary) =>
  `ArkGate turn-end check: ${why}, so the turn ends with it open. ${summary}\nCI (ark-check --strict-merge) is the gate.`;

const realPath = (directory) => fs.realpathSync.native(directory);
const isInside = (top, directory) => directory === top || directory.startsWith(top.endsWith(path.sep) ? top : top + path.sep);

/** One turn per git repository of the session: the commits to compare with, and what changed. */
function openTurns(directories, session) {
  const turns = new Map();
  let none;
  for (const directory of directories) {
    const repository = openRepository(directory);
    if (repository.none) none ??= repository.none;
    else if (!turns.has(repository.top)) {
      const since = session.startOf(repository);
      const references = turnReferences(repository, since);
      const { primary } = references;
      turns.set(repository.top, {
        ...repository,
        ...references,
        ...listChangesSince(repository.top, primary),
        since,
        label: primary === repository.head ? 'HEAD' : `commit ${primary.slice(0, 7)}`,
      });
    }
  }
  return { turns: [...turns.values()], none };
}

/** @returns {Promise<{ stdout: string, stderr: string, status: number }>} rejects when the check cannot run */
export async function runStopHook({ argv, hookInput, format }) {
  const payload = parsePayload(hookInput) ?? {};
  if (turnWasCut(payload)) return turnEndRelease(format);
  const discovered = discoverSessionRoots(argv, payload);
  const directories = discovered.directories.map(realPath);
  const roots = discovered.roots.map(realPath);
  const session = openSessionState(payload, roots[0] ?? directories[0]);
  const { value: seen } = session;
  const { turns, none } = openTurns(directories, session);
  const noteOnce = (reason, message) => {
    if (seen.noted === reason) return turnEndRelease(format);
    session.save({ ...seen, noted: reason });
    return turnEndRelease(format, message);
  };

  const scopes = turns.map((turn) => ({
    turn,
    ...scopeOfTurn(turn, roots.filter((root) => isInside(turn.top, root)), discovered.config),
  }));
  const contracts = scopes.flatMap(({ turn, contracts: found }) => found.map((contract) => ({ turn, contract })));
  const findings = scopes.flatMap(({ turn, findings: found }) =>
    found.map((finding) => ({ ...finding, file: path.join(turn.top, finding.file), label: turn.label }))
  );
  const [unavailable] = scopes.flatMap((scope) => scope.unavailable);
  if (contracts.length + findings.length === 0) {
    if (unavailable) throw unavailable;
    if (none && roots.some((root) => !turns.some(({ top }) => isInside(top, root)))) {
      return noteOnce(none, `ArkGate turn-end check: ${none}, so there is nothing to compare with. ${CI_IS_THE_GATE}`);
    }
    return turnEndRelease(format);
  }

  const identity = createHash('sha256')
    .update(
      JSON.stringify([
        shippedArkgateVersion(),
        process.env.ARK_CONTRACT_SESSION ?? '',
        findings,
        contracts.map(({ turn, contract }) =>
          workTreeIdentity(contract.root, contract.files, [contract.prefix, turn.primary, turn.others, contract.paths])
        ),
      ])
    )
    .digest('hex');
  if (seen.clean === identity) return turnEndRelease(format);
  if (seen.reported === identity) {
    return turnEndRelease(format, releaseMessage('it already reported this content', seen.summary));
  }

  const limit = Number(process.env.ARK_STOP_HOOK_TIMEOUT_MS);
  const deadline = Date.now() + (limit > 0 ? limit : CHECK_LIMIT_MS);
  const options = { manifest: argValue(argv, '--manifest'), tsconfig: argValue(argv, '--tsconfig') };
  let failure = unavailable && String(unavailable.message ?? unavailable);
  let partial;
  const found = [...findings];
  for (const { turn, contract } of contracts) {
    // A manifest or a tsconfig from the command line belongs to the contract of the session.
    const verdict = judgeTurnContract(turn, contract.root === roots[0] ? { ...contract, ...options } : contract, deadline);
    if (verdict.unavailable) failure ??= verdict.unavailable;
    partial ??= verdict.partial;
    for (const violation of verdict.violations ?? []) {
      // The user had this uncommitted content before the session: the agent did not add it.
      if (isFromBeforeSession(turn, contract, violation)) continue;
      const files = violation.files?.map((file) => path.join(turn.top, file));
      found.push({ ...violation, file: path.join(turn.top, violation.file), files, label: turn.label });
    }
  }
  const told = new Set(seen.told);
  // What the session committed after a report is a decision of the user: do not hold it again.
  const uncommitted = new Set(
    told.size === 0
      ? []
      : turns.flatMap(({ top, head }) => listChangesSince(top, head).paths.map((file) => path.join(top, file)))
  );
  const keyOf = (violation) => createHash('sha256').update(baselineKey(violation)).digest('hex').slice(0, 16);
  const isUncommitted = ({ file, files = [] }) => uncommitted.has(file) || files.some((member) => uncommitted.has(member));
  const violations = found
    .filter((violation) => isUncommitted(violation) || !told.has(keyOf(violation)))
    .map((violation) => ({ ...violation, key: keyOf(violation) }));
  const { starts, noted } = seen;
  if (violations.length === 0) {
    if (failure) throw new Error(failure);
    if (partial && noted !== partial) {
      session.save({ starts, told: seen.told, noted: partial, clean: identity });
      return turnEndRelease(
        format,
        `ArkGate turn-end check: no new violation, but the analysis is partial: ${partial} ${CI_IS_THE_GATE}`
      );
    }
    session.save({ starts, told: seen.told, noted, clean: identity });
    return turnEndRelease(format);
  }

  const shown = violations.map((violation) => ({
    ...violation,
    file: path.relative(roots[0] ?? directories[0], violation.file).split(path.sep).join('/'),
  }));
  const continued = continuationOf(payload);
  const chained = continued ?? Date.now() - (seen.at ?? 0) < CHAIN_MS;
  const holds = chained ? (seen.holds ?? 0) : 0;
  const keys = violations.map(({ key }) => key).sort();
  const summary = describe(shown[0]);
  const remembered = session.save({
    starts,
    noted,
    told: [...new Set([...told, ...keys])].slice(-MAX_TOLD),
    reported: identity,
    summary,
    keys: keys.join(),
    holds: holds + 1,
    at: Date.now(),
  });
  if (continued === null && seen.keys === keys.join()) {
    return turnEndRelease(format, releaseMessage('it already reported this violation', summary));
  }
  if (holds >= MAX_HOLDS || (!remembered && continued !== false)) {
    return turnEndRelease(format, releaseMessage('it cannot hold this turn again', summary));
  }
  return turnEndHold(format, holdMessage(shown, shown[0].label));
}
