/**
 * Evidence and doctor text for the hooks beside the write gate: session context, turn-end check,
 * pre-shell heuristic. They are never a write boundary, and an install without them is not a gap.
 */
import fs from 'node:fs';
import path from 'node:path';
import { arkHookModesInFile } from './hook-merge.mjs';
import { HOST_SUPPORT_MATRIX } from './host-support-matrix.mjs';
import { hasUpgradeRecord } from './managed-record.mjs';
import { arkCommand } from './package-manager.mjs';

const MODES = { sessionContext: 'session-context', turnEndCheck: 'stop-hook', shellHeuristic: 'shell-hook' };

/** Configured on disk, not observed in a session. */
export function turnHookEvidence(root, host) {
  const profile = HOST_SUPPORT_MATRIX[host];
  let modes = new Set();
  try {
    if (profile.hookPath) modes = arkHookModesInFile(fs.readFileSync(path.join(root, profile.hookPath), 'utf8'));
  } catch {
    // No hook file.
  }
  return Object.fromEntries(
    Object.entries(MODES).map(([name, mode]) => [
      name,
      { ...profile[name], installed: modes.has(mode), evidence: modes.has(mode) ? [profile.hookPath] : [] },
    ])
  );
}

/** Hosts whose turn-end check an upgrade installed before: when it is missing, the user took it out. */
function removedHosts(root, hosts) {
  try {
    const { assets } = JSON.parse(fs.readFileSync(path.join(root, 'ark.managed.json'), 'utf8'));
    return hosts.filter((host) =>
      assets.find((asset) => asset.path === HOST_SUPPORT_MATRIX[host].hookPath)?.hookModes?.includes(MODES.turnEndCheck)
    );
  } catch {
    return [];
  }
}

function suggestion(root, hosts) {
  if (!hasUpgradeRecord(root)) {
    return `${arkCommand(root, 'ark-check', `--install-agent-gates --tools ${hosts.join(',')}`)} adds the turn-end check.`;
  }
  return `${arkCommand(root, 'arkgate', 'upgrade')} shows a preview; the apply command that it prints adds the turn-end check.`;
}

/** One line per host that has an Ark write hook, plus one suggestion for older installs. */
export function printTurnHooks(root, writePath, { line, color }) {
  const hosts = Object.entries(writePath.inventory?.hosts ?? {}).filter(
    ([, record]) => record.evidence['hard-write'].length > 0 && record.turnEndCheck
  );
  const without = hosts.filter(([, record]) => !record.turnEndCheck.installed).map(([host]) => host);
  const removed = removedHosts(root, without);
  for (const [host, { turnEndCheck, shellHeuristic }] of hosts) {
    const label = HOST_SUPPORT_MATRIX[host].label;
    if (removed.includes(host)) {
      const command = arkCommand(root, 'ark-check', `--install-agent-gates --tools ${host} --force`);
      line(' ', `Turn-end check (${label}): removed from ${HOST_SUPPORT_MATRIX[host].hookPath}. An upgrade does not add it again; ${command} does.`);
      continue;
    }
    if (!turnEndCheck.installed) {
      line(' ', `Turn-end check (${label}): not installed. A shell write is seen by CI only.`);
      continue;
    }
    const holds =
      turnEndCheck.holdsTurn === 'ignored'
        ? 'the host ignores the output of this event, so it cannot hold the turn; CI is the gate'
        : 'configured on disk; not a write boundary';
    line(' ', `Turn-end check (${label}): ${turnEndCheck.evidence[0]} ${turnEndCheck.event}, ${holds}`);
    if (shellHeuristic.installed) line(' ', `Pre-shell check (${label}): best effort, never complete; it does not ask`);
  }
  const missing = without.filter((host) => !removed.includes(host));
  if (missing.length > 0) line(' ', color.dim(`Suggestion: ${suggestion(root, missing)} Your hooks stay.`));
}
