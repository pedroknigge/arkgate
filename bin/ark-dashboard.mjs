#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import {
  DASHBOARD_DEFAULT_INTERVAL_MS,
  DASHBOARD_DEFAULT_TIMEOUT_MS,
  DASHBOARD_DEFAULT_URL,
  DASHBOARD_EPHEMERAL_PORT_HINT,
  DASHBOARD_HELP,
  clampDashboardMs,
  dashboardSiblingUrl,
} from './lib/dashboard-cli.mjs';

const MAX_FIELD_LEN = 120;

function parseDashboardArgs() {
  try {
    return parseArgs({
      options: {
        interval: { type: 'string', short: 'i' },
        url: { type: 'string', short: 'u' },
        timeout: { type: 'string', short: 't' },
        once: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
      allowPositionals: true,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message.split('. ')[0] : String(err);
    process.stderr.write(`ark-dashboard: ${message}. Run ark-dashboard --help.\n`);
    process.exit(2);
  }
}

const args = parseDashboardArgs();
if (args.values.help || args.positionals[0] === 'help') {
  console.log(DASHBOARD_HELP);
  process.exit(0);
}
if (args.values.version) {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  console.log(pkg.version);
  process.exit(0);
}

const envUrl = process.env.ARK_DASHBOARD_URL?.trim();
const urlExplicit = Boolean(args.values.url || envUrl);
const targetUrl = args.values.url || envUrl || DASHBOARD_DEFAULT_URL;
const interval = clampDashboardMs(args.values.interval, DASHBOARD_DEFAULT_INTERVAL_MS);
const fetchTimeoutMs = clampDashboardMs(args.values.timeout, DASHBOARD_DEFAULT_TIMEOUT_MS);
const once = Boolean(args.values.once);

const RESET = '\x1b[0m';
const RED = '\x1b[31m';
const GREEN = '\x1b[32m';
const YELLOW = '\x1b[33m';
const MUTED = '\x1b[2m';
const SAMPLE_LIMIT = 8;

const DRIFT_FLOW_KEYS = [
  'declaredButUnobserved',
  'observedButUndeclared',
  'unknownSources',
];
const DRIFT_ID_KEYS = [
  'unregisteredObservedSources',
  'unregisteredObservedIntents',
  'registeredButNeverObserved',
];

/** One poll composes a whole frame here; render() writes it to the terminal at once. */
let frame = [];

function line(text) {
  frame.push(text);
}

/**
 * Strip ANSI CSI / OSC / other C0+C1 terminal control sequences; keep the field on
 * one line; bound length. Values come from JSON, so an object always serializes.
 */
function sanitizeField(value, maxLen = MAX_FIELD_LEN) {
  let text =
    value === undefined || value === null
      ? ''
      : typeof value === 'object'
        ? JSON.stringify(value)
        : String(value);
  // OSC: ESC ] … BEL or ESC ]
  text = text.replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g, '');
  // CSI / Fe sequences
  text = text.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '');
  // Remaining ESC + final byte / 8-bit C1
  text = text.replace(/\u001b[@-Z\\-_]/g, '');
  text = text.replace(/[\t\n\r]+/g, ' ');
  text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '');
  if (text.length > maxLen) {
    return `${text.slice(0, Math.max(0, maxLen - 1))}…`;
  }
  return text;
}

/** Reported counts are printed and compared as numbers; anything else is not a count. */
function countOr(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

function objectRows(value) {
  return Array.isArray(value) ? value.filter((row) => row && typeof row === 'object') : [];
}

/**
 * @returns {{ ok: true, data: unknown } | { ok: false, kind: 'waiting' | 'failure', error?: string }}
 */
async function fetchJsonResult(url) {
  if (!url) return { ok: false, kind: 'waiting' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), fetchTimeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      // An unread body keeps its socket open, one more per failed poll.
      await res.body?.cancel();
      return { ok: false, kind: 'failure', error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    return { ok: true, data };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const aborted =
      (error && typeof error === 'object' && error.name === 'AbortError') ||
      /aborted|timeout/i.test(message);
    return {
      ok: false,
      kind: 'failure',
      error: sanitizeField(aborted ? `timeout after ${fetchTimeoutMs}ms` : message),
    };
  } finally {
    clearTimeout(timer);
  }
}

function isObservabilityReady(obs) {
  if (!obs || typeof obs !== 'object' || Array.isArray(obs)) return false;
  if (Object.keys(obs).length === 0) return false;
  return [...DRIFT_FLOW_KEYS, ...DRIFT_ID_KEYS].some((k) => Array.isArray(obs[k]));
}

function formatFlow(flow) {
  if (!flow || typeof flow !== 'object') return sanitizeField(flow);
  const from = sanitizeField(flow.from ?? '?');
  const to = sanitizeField(flow.to ?? '?');
  return `${from}→${to}`;
}

/** `total` is the full count: the inspector caps the rows it sends. */
function listSamples(items, total, formatter) {
  const sample = items.slice(0, SAMPLE_LIMIT);
  for (const item of sample) {
    line(`    • ${formatter(item)}`);
  }
  if (total > sample.length) {
    line(`    … +${total - sample.length} more`);
  }
}

function renderDriftRadar(observability) {
  line(`\n--- Drift Radar ---`);
  if (!isObservabilityReady(observability)) {
    line(`${MUTED}Waiting for observability…${RESET}`);
    return;
  }

  const flows = Object.fromEntries(
    DRIFT_FLOW_KEYS.map((k) => [k, Array.isArray(observability[k]) ? observability[k] : []]),
  );
  const ids = Object.fromEntries(
    DRIFT_ID_KEYS.map((k) => [k, Array.isArray(observability[k]) ? observability[k] : []]),
  );

  const counts = {
    declaredButUnobserved: flows.declaredButUnobserved.length,
    observedButUndeclared: flows.observedButUndeclared.length,
    unknownSources: flows.unknownSources.length,
    unregisteredObservedSources: ids.unregisteredObservedSources.length,
    unregisteredObservedIntents: ids.unregisteredObservedIntents.length,
    registeredButNeverObserved: ids.registeredButNeverObserved.length,
  };
  const totalDrift = Object.values(counts).reduce((a, b) => a + b, 0);

  if (observability.generatedAt) {
    line(`Generated: ${sanitizeField(observability.generatedAt)}`);
  }

  line(
    `Counts: declaredButUnobserved=${counts.declaredButUnobserved} ` +
      `observedButUndeclared=${counts.observedButUndeclared} ` +
      `unknownSources=${counts.unknownSources} ` +
      `unregisteredSources=${counts.unregisteredObservedSources} ` +
      `unregisteredIntents=${counts.unregisteredObservedIntents} ` +
      `neverObserved=${counts.registeredButNeverObserved}`,
  );

  if (totalDrift === 0) {
    line(`${GREEN}No drift${RESET}`);
    return;
  }

  const critical =
    counts.observedButUndeclared > 0 ||
    counts.unknownSources > 0 ||
    counts.unregisteredObservedSources > 0 ||
    counts.unregisteredObservedIntents > 0;
  const color = critical ? RED : YELLOW;
  line(`${color}[DRIFT] ${totalDrift} issue(s) detected${RESET}`);

  for (const key of DRIFT_FLOW_KEYS) {
    const items = flows[key];
    if (items.length === 0) continue;
    line(`  ${YELLOW}${key}${RESET} (${items.length}):`);
    listSamples(items, items.length, formatFlow);
  }
  for (const key of DRIFT_ID_KEYS) {
    const items = ids[key];
    if (items.length === 0) continue;
    line(`  ${YELLOW}${key}${RESET} (${items.length}):`);
    listSamples(items, items.length, (id) => sanitizeField(id));
  }
}

function formatOutboxRow(row) {
  const intent = row.intent ? ` ${sanitizeField(row.intent)}` : '';
  const err = row.error ? ` err=${sanitizeField(row.error)}` : '';
  return `${sanitizeField(row.status)} ${sanitizeField(row.id)}${intent} attempts=${countOr(row.attempts, 0)}${err}`;
}

function formatWorkflowRow(row) {
  const step = row.currentStep ? ` @${sanitizeField(row.currentStep)}` : '';
  const err = row.error ? ` err=${sanitizeField(row.error)}` : '';
  return `${sanitizeField(row.status)} ${sanitizeField(row.name)} (${sanitizeField(row.id)})${step}${err}`;
}

function isOutboxReady(outbox) {
  return Boolean(outbox && typeof outbox === 'object' && outbox.available === true);
}

function isWorkflowsReady(workflows) {
  return Boolean(workflows && typeof workflows === 'object' && workflows.available === true);
}

function renderFetchStatus(label, result) {
  if (result.ok) return;
  if (result.kind === 'waiting') {
    line(`${MUTED}${label}: Waiting…${RESET}`);
    return;
  }
  const detail = result.error ? ` (${result.error})` : '';
  line(`${RED}${label}: Failure${detail}${RESET}`);
}

function renderQueuesAndWorkflows(outboxResult, workflowsResult, snapshotOutbox, snapshotWorkflows) {
  line(`\n--- Queues & Workflows ---`);

  const outbox = isOutboxReady(outboxResult.ok ? outboxResult.data : null)
    ? outboxResult.data
    : isOutboxReady(snapshotOutbox)
      ? snapshotOutbox
      : null;
  const workflows = isWorkflowsReady(workflowsResult.ok ? workflowsResult.data : null)
    ? workflowsResult.data
    : isWorkflowsReady(snapshotWorkflows)
      ? snapshotWorkflows
      : null;

  if (!outbox && !workflows) {
    if (!outboxResult.ok && !workflowsResult.ok) {
      renderFetchStatus('Outbox', outboxResult);
      renderFetchStatus('Workflows', workflowsResult);
      return;
    }
    line(`${MUTED}Waiting for queues & workflows…${RESET}`);
    return;
  }

  if (!outbox) {
    renderFetchStatus('Outbox', outboxResult.ok ? { ok: false, kind: 'waiting' } : outboxResult);
  } else {
    const pending = objectRows(outbox.pending);
    const failed = objectRows(outbox.failed);
    const pendingCount = countOr(outbox.pendingCount, pending.length);
    const failedCount = countOr(outbox.failedCount, failed.length);
    line(`Outbox: pending=${pendingCount} failed=${failedCount}`);

    if (pendingCount === 0 && failedCount === 0) {
      line(`${GREEN}Outbox empty${RESET}`);
    } else {
      if (failedCount > 0) {
        line(`${RED}[OUTBOX] ${failedCount} failed${RESET}`);
        listSamples(failed, failedCount, (row) => `${RED}${formatOutboxRow(row)}${RESET}`);
      }
      if (pendingCount > 0) {
        line(`${YELLOW}[OUTBOX] ${pendingCount} pending${RESET}`);
        listSamples(pending, pendingCount, (row) => `${YELLOW}${formatOutboxRow(row)}${RESET}`);
      }
    }
  }

  if (!workflows) {
    renderFetchStatus(
      'Workflows',
      workflowsResult.ok ? { ok: false, kind: 'waiting' } : workflowsResult,
    );
    return;
  }

  const rows = objectRows(workflows.workflows);
  const withStatus = (...statuses) => rows.filter((w) => statuses.includes(w.status));
  const running = countOr(workflows.runningCount, withStatus('running').length);
  const compensating = countOr(workflows.compensatingCount, withStatus('compensating').length);
  const failedWf = countOr(workflows.failedCount, withStatus('failed').length);
  const pendingWf = countOr(workflows.pendingCount, withStatus('idle', 'waiting').length);
  line(
    `Workflows: total=${countOr(workflows.total, rows.length)} running=${running} ` +
      `compensating=${compensating} failed=${failedWf} pending=${pendingWf}`,
  );

  const active = running + compensating + pendingWf;
  if (failedWf === 0 && active === 0) {
    line(`${GREEN}No active workflows${RESET}`);
    return;
  }

  if (failedWf > 0) {
    line(`${RED}[WORKFLOWS] ${failedWf} failed${RESET}`);
    listSamples(
      withStatus('failed'),
      failedWf,
      (row) => `${RED}${formatWorkflowRow(row)}${RESET}`,
    );
  }
  if (active > 0) {
    line(`${YELLOW}[WORKFLOWS] ${active} pending/running/compensating${RESET}`);
    listSamples(
      withStatus('running', 'compensating', 'idle', 'waiting'),
      active,
      (row) => `${YELLOW}${formatWorkflowRow(row)}${RESET}`,
    );
  }
}

function durabilityStores(snapshot) {
  const stores = snapshot?.hardening?.durability?.stores;
  return Array.isArray(stores) ? stores : [];
}

function renderHardening(snapshotResult) {
  line(`--- Hardening Status ---`);
  if (!snapshotResult.ok) {
    if (snapshotResult.kind === 'waiting') {
      line(`${YELLOW}Waiting for kernel...${RESET}`);
    } else {
      const detail = snapshotResult.error ? ` (${snapshotResult.error})` : '';
      line(`${RED}Failure contacting kernel${detail}${RESET}`);
      if (!urlExplicit) line(`${MUTED}${DASHBOARD_EPHEMERAL_PORT_HINT}${RESET}`);
    }
    return;
  }

  const snapshot = snapshotResult.data;
  const stores = durabilityStores(snapshot);
  const memoryStores = stores.filter((s) => s && s.kind === 'memory');
  const durableStores = stores.filter((s) => s && s.kind === 'durable');

  const unknownStores = stores.length - memoryStores.length - durableStores.length;
  if (stores.length === 0 || (memoryStores.length === 0 && unknownStores > 0)) {
    // Missing durability facts must never read as green OK.
    line(`${YELLOW}[WARNING] Store durability facts unavailable${RESET}`);
    return;
  }

  if (memoryStores.length > 0) {
    line(`${RED}[WARNING] Memory defaults in use!${RESET}`);
    for (const store of memoryStores) {
      const role = sanitizeField(store.role ?? 'store');
      const id = sanitizeField(store.id ?? store.name ?? 'unknown');
      line(`  - ${YELLOW}${role}: ${id}${RESET}`);
    }
    if (durableStores.length > 0) {
      for (const store of durableStores) {
        const role = sanitizeField(store.role ?? 'store');
        const id = sanitizeField(store.id ?? store.name ?? 'unknown');
        line(`  - ${MUTED}${role}: ${id} (durable)${RESET}`);
      }
    }
    return;
  }

  line(`${GREEN}[OK] Durable Stores Configured${RESET}`);
  for (const store of durableStores) {
    const role = sanitizeField(store.role ?? 'store');
    const id = sanitizeField(store.id ?? store.name ?? 'unknown');
    line(`  - ${MUTED}${role}: ${id}${RESET}`);
  }
}

async function render() {
  const outboxUrl = dashboardSiblingUrl(targetUrl, '/outbox');
  const workflowsUrl = dashboardSiblingUrl(targetUrl, '/workflows');
  const [snapshotResult, outboxResult, workflowsResult] = await Promise.all([
    fetchJsonResult(targetUrl),
    fetchJsonResult(outboxUrl),
    fetchJsonResult(workflowsUrl),
  ]);

  frame = [];
  line(`ArkGate Observability Dashboard`);
  line(`Time: ${new Date().toISOString()}`);
  line(`Endpoint: ${sanitizeField(targetUrl)}\n`);
  renderHardening(snapshotResult);

  const snapshot = snapshotResult.ok ? snapshotResult.data : null;
  renderDriftRadar(snapshot?.observability);
  renderQueuesAndWorkflows(
    outboxResult,
    workflowsResult,
    snapshot?.outbox,
    snapshot?.workflows,
  );
  // Clear only when the next frame is ready: a slow inspector must not blank the screen.
  process.stdout.write(`${once ? '' : '\x1b[2J\x1b[H'}${frame.join('\n')}\n`);
  return snapshotResult.ok;
}

async function startDashboard() {
  if (once) {
    const ok = await render();
    process.exitCode = ok ? 0 : 1;
    return;
  }
  console.log(
    `Starting ArkGate Observability Dashboard (polling every ${interval}ms, fetch timeout ${fetchTimeoutMs}ms)`,
  );

  while (true) {
    await render();
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

// The reader of a pipe (`| head`) went away: nothing is left to draw for.
process.stdout.on('error', (error) => {
  if (error.code === 'EPIPE') process.exit();
  throw error;
});

startDashboard().catch((err) => {
  console.error(err);
  process.exit(1);
});
