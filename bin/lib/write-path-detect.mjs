/**
 * Active-host write-path capability surface for doctor and install checks.
 *
 * `inventory` records every supported host found in the repository. Top-level
 * capabilities and compatibility fields describe only `activeHost`, so a
 * Claude/Grok hook can never become a Codex/Cursor guarantee.
 */
import { arkCommand } from '../ark-shared.mjs';
import { formatHostSupportSummary } from './host-support-matrix.mjs';
import { buildWritePathCapabilityModel } from './write-path-capabilities.mjs';

function installToolsForHost(activeHost) {
  return activeHost === 'unknown'
    ? 'claude,grok,antigravity,cursor,codex,opencode,fx'
    : activeHost;
}

/**
 * Human/JSON note when doctor runs outside an agent host: inventory on disk vs
 * this-invocation hardness (Z10 — never claim hard from assets alone).
 * @param {{ hosts?: Record<string, unknown>, capabilities?: Record<string, boolean> }|null|undefined} inventory
 * @param {Record<string, boolean>} capabilities active-host projection
 * @returns {string}
 */
export function buildUnknownHostSessionNote(inventory, capabilities = {}) {
  const hosts = inventory?.hosts && typeof inventory.hosts === 'object' ? inventory.hosts : {};
  const onDiskHosts = Object.entries(hosts)
    .filter(([, record]) => {
      if (!record || typeof record !== 'object') return false;
      const caps = /** @type {{ [k: string]: boolean }} */ (record).capabilities ?? {};
      const configured = Boolean(/** @type {{ configured?: boolean }} */ (record).configured);
      return (
        configured ||
        Boolean(caps['hard-write']) ||
        Boolean(caps['advisory-write']) ||
        Boolean(caps['repair-payload'])
      );
    })
    .map(([name]) => name)
    .sort();
  const parts = [];
  if (onDiskHosts.length > 0) {
    parts.push(`On-disk hosts with write-path assets: ${onDiskHosts.join(', ')}`);
  }
  if (inventory?.capabilities?.['merge-gate'] || capabilities['merge-gate']) {
    parts.push('CI merge gate configured on disk');
  }
  parts.push(
    'This invocation has no active hard-write guarantee (activeHost unknown); ' +
      'required-status remains unverified without provider evidence'
  );
  return `${parts.join('. ')}.`;
}

export function detectWritePathCapabilities(root, explicitHost, attempt) {
  const model = buildWritePathCapabilityModel(root, explicitHost, attempt);
  const {
    activeHost,
    support,
    capabilities,
    capabilityEvidence,
    enforcementLadder,
    enforcementState,
    inventory,
    nativeFailClosed,
    nativeFailClosedPolicy,
  } = model;
  const hardWrite = capabilities['hard-write'];
  const advisoryWrite = capabilities['advisory-write'];
  const repairPayload = capabilities['repair-payload'];

  /** @type {'repair' | 'reject-only' | 'mcp-only' | 'none'} */
  let mode = 'none';
  if (hardWrite && repairPayload) mode = 'repair';
  else if (hardWrite) mode = 'reject-only';
  else if (advisoryWrite) mode = 'mcp-only';

  const tools = installToolsForHost(activeHost);
  let gap = null;
  // Repo inventory (any host) can show a write boundary or the CI check while activeHost
  // is unknown (plain shell / `npx ark-check --report` outside an agent session).
  // Session projection stays mode=none (other hosts' hooks are not a guarantee for
  // this process) — but do not open an adoption gap: gates exist on disk.
  const inventoryHasBoundary = ['hard-write', 'advisory-write', 'merge-gate'].some((name) =>
    Boolean(inventory?.capabilities?.[name])
  );
  const hostHasNoHook = support != null && !support.capabilities['hard-write'];
  if (nativeFailClosed === false) {
    const hookPath = support?.hookPath || 'the write hook';
    const label = support?.label || activeHost;
    gap = {
      id: 'write-path-fail-open',
      severity: 'warn',
      host: activeHost,
      message:
        `${label}: the write hook is fail-open. If the checker cannot run, the write still lands. ` +
        `Set failClosed: true on ${hookPath} — same idea as a file permission: no checker, no write. ` +
        'Required CI is the shared merge line.',
      fix: arkCommand(root, 'ark-check', `--install-agent-gates --tools ${tools} --force`),
    };
  } else if (mode === 'none') {
    if (activeHost === 'unknown' && inventoryHasBoundary) {
      gap = null;
    } else {
      gap = {
        id: 'write-path-none',
        severity: hostHasNoHook && capabilities['merge-gate'] ? 'info' : 'warn',
        message:
          (hostHasNoHook
            ? `${support.label} has no write hook, so nothing blocks a local write: the CLI check and CI are the gate. `
            : `Active host ${activeHost} has no hard write boundary. `) +
          (capabilities['merge-gate']
            ? 'The CI check remains separate and does not block local writes.'
            : 'No Ark CI check was detected either.'),
        fix: arkCommand(
          root,
          'ark-check',
          `--install-agent-gates --tools ${tools}`
        ),
      };
    }
  } else if (mode === 'reject-only') {
    gap = {
      id: 'write-path-reject-only',
      severity: 'info',
      message:
        `Active host ${activeHost} has a hard write boundary without a repair payload. ` +
        (advisoryWrite
          ? 'Advisory MCP tools remain available.'
          : 'A deny names the rule and the import to fix; hook repair adds a payload where the host supports it.'),
      fix: arkCommand(
        root,
        'ark-check',
        `--install-agent-gates --tools ${tools} --force`
      ),
    };
  } else if (mode === 'mcp-only') {
    const honesty =
      activeHost === 'codex'
        ? 'Codex MCP is advisory because no complete Ark apply_patch hook was detected. ' +
          'Install and trust .codex/hooks.json for the operation-scoped pre-write block; ' +
          'CI --strict-merge plus a required status remains the all-path merge boundary.'
        : activeHost === 'opencode' || activeHost === 'fx'
          ? `${support.label} local write is advisory (not a hard boundary; ` +
            'not equivalent to Claude/Grok/Antigravity PreToolUse hard-write). ' +
            'The hard merge backstop is a required GitHub status context running --strict-merge.'
          : `Fell back to MCP prepare: active host ${activeHost} has no hard pre-hook. ` +
            'Advisory prepare-write/autoPatch is the local write surface. ' +
            'Next: install and trust the host write hook, or keep required CI as the merge line.';
    gap = {
      id: 'write-path-mcp-only',
      severity: 'info',
      host: activeHost,
      message: honesty,
      fix:
        activeHost === 'codex' || activeHost === 'opencode' || activeHost === 'fx'
          ? 'Keep a required GitHub status context on arkgate-check --strict-merge (alias ark-check); ' +
            `refresh ${activeHost} gates/skills with ${arkCommand(root, 'ark-check', `--install-agent-gates --tools ${activeHost}`)}`
          : arkCommand(root, 'ark-check', `--install-agent-gates --tools ${tools}`),
    };
  }

  /** @type {string|null} */
  const sessionNote =
    activeHost === 'unknown'
      ? buildUnknownHostSessionNote(inventory, capabilities)
      : null;

  return {
    activeHost,
    support,
    supportSummary: formatHostSupportSummary(support),
    capabilities,
    capabilityEvidence,
    enforcementLadder,
    enforcementState,
    inventory,
    // Configured inventory (on-disk hosts) vs this-invocation projection (activeHost).
    ...(sessionNote ? { sessionNote } : {}),
    nativeFailClosed: nativeFailClosed ?? null,
    nativeFailClosedPolicy: nativeFailClosedPolicy ?? 'unsupported',
    // Compatibility projection for existing doctor/API consumers.
    mode,
    prepareWrite: advisoryWrite,
    autoPatch: advisoryWrite || repairPayload,
    hookPresent: hardWrite,
    hookRepair: repairPayload,
    mcpPresent: advisoryWrite,
    evidence: [
      ...new Set([
        ...capabilityEvidence['hard-write'],
        ...capabilityEvidence['advisory-write'],
        ...capabilityEvidence['repair-payload'],
      ]),
    ],
    gap,
  };
}
