import fs from 'node:fs';
import path from 'node:path';

const useColor = process.stderr.isTTY && !process.env.NO_COLOR;
/** ANSI styling for ark-check's stderr; plain text when stderr is not a TTY or NO_COLOR is set. */
export const color = {
  red: (s) => (useColor ? `\x1b[31m${s}\x1b[0m` : s),
  yellow: (s) => (useColor ? `\x1b[33m${s}\x1b[0m` : s),
  green: (s) => (useColor ? `\x1b[32m${s}\x1b[0m` : s),
  dim: (s) => (useColor ? `\x1b[2m${s}\x1b[0m` : s),
  bold: (s) => (useColor ? `\x1b[1m${s}\x1b[0m` : s),
};

/** Canonical: src/domain/baselineKey.ts → bin/lib/baseline-key.mjs (R4). */
import { baselineKey, baselineOccurrenceKeys } from './baseline-key.mjs';
import { baselineKeysFromDocument, baselineRecordsDocument } from './team-parliament.mjs';
import { toAdapterDiagnostic } from './adapter-contract.mjs';
export { baselineKey, baselineOccurrenceKeys };

/** Real regenerate flags: freeze-refuse needs --force; law PR needs --contract-session; stewards[] needs --author. */
const REGENERATE_BASELINE_COMMAND =
  'ark-check --update-baseline --force --contract-session --author <steward>';

const BASELINE_NOTE =
  `Frozen ark-check violations (one record per edge). Only NEW keys vs the merge-base fail --against / --baseline. Regenerate with: ${REGENERATE_BASELINE_COMMAND} (--author when stewards[] is set)`;

export function readBaseline(root, baselinePath) {
  const fullPath = path.isAbsolute(baselinePath) ? baselinePath : path.join(root, baselinePath);
  if (!fs.existsSync(fullPath)) return { keys: new Set(), fullPath, exists: false };
  const raw = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  return { keys: new Set(baselineKeysFromDocument(raw)), fullPath, exists: true };
}

export function writeBaseline(root, baselinePath, violations) {
  const fullPath = path.isAbsolute(baselinePath) ? baselinePath : path.join(root, baselinePath);
  const keys = baselineOccurrenceKeys(violations).sort();
  fs.writeFileSync(
    fullPath,
    `${JSON.stringify(baselineRecordsDocument(keys, BASELINE_NOTE), null, 2)}\n`
  );
  return { fullPath, count: keys.length };
}

export const FIX_HINTS = {
  LAYER_IMPORT_VIOLATION:
    'Depend on a port/interface owned by an inner layer instead, or move this code to a layer allowed to make this import.',
  LAYER_INTENT_REFERENCE_VIOLATION:
    'Reference intents through a layer that owns them (e.g. subscribe from an adapter, not from the domain).',
  RAW_EVENT_PUBLISH:
    'Define the intent with ark.registry.define(...) and publish through the returned creator.',
  PUBLISH_MISSING_SOURCE:
    'Add metadata.source (the publishing intent name) to the publish call.',
  PUBLISH_SOURCE_LAYER_MISMATCH:
    'Use a source intent that belongs to the same layer as the publishing file, or move the file.',
  FORBIDDEN_GLOBAL:
    'Inject the capability through a port (e.g. a Clock, IdGenerator, or HttpPort) instead of reaching for the ambient global.',
  CAPABILITY_VIOLATION:
    'This layer denies that effect. Define a small port (ClockPort, HttpPort, StoragePort) and bind the implementation in an adapter layer.',
  CIRCULAR_DEPENDENCY:
    'Break the cycle: extract the shared code into a module both sides import, invert one edge behind a port/interface, or merge the files if they are really one unit.',
};

/** Extra-plane label so a slow-key deny reads as clearly as a bad import. */
export function violationPlaneLabel(ruleId) {
  if (typeof ruleId !== 'string') return '';
  if (ruleId.startsWith('ARKORDER_')) return '[ArkOrder] ';
  if (ruleId.startsWith('ARKRUN_')) return '[ArkRun] ';
  return '';
}

/**
 * Where a warning came from, in the same `path:line` shape as a deny.
 * Sensors already carry `file` / `line`; the human printer used to drop them.
 * No file means the finding is about the project rules, not a line you edited.
 */
export const WARNING_UNATTRIBUTED =
  'not a file — this is about the project rules, not a line you just edited';

export function formatWarningAttribution(warning) {
  const file = typeof warning?.file === 'string' ? warning.file.trim() : '';
  if (!file) return WARNING_UNATTRIBUTED;
  const line =
    Number.isInteger(warning.line) && warning.line > 0 ? warning.line : 1;
  return `${file}:${line}`;
}

export function formatWarningLine(warning) {
  const ruleId = typeof warning?.ruleId === 'string' ? warning.ruleId : 'WARNING';
  const message = typeof warning?.message === 'string' ? warning.message : '';
  return `warning ${ruleId} ${formatWarningAttribution(warning)} ${message}`.trimEnd();
}

export function printWarning(warning) {
  const ruleId = typeof warning?.ruleId === 'string' ? warning.ruleId : 'WARNING';
  const message = typeof warning?.message === 'string' ? warning.message : '';
  console.error(
    `${color.yellow('warning')} ${ruleId} ${formatWarningAttribution(warning)} ${message}`.trimEnd()
  );
}

/** Advisory the engine emits once per shared-root → slice edge. Humans see a group. */
const SHARED_IMPORTS_SLICE_RULE_ID = 'SHARED_IMPORTS_SLICE';

/**
 * Where the full per-edge list lives. Human check output names this on every
 * grouped line. `--json` is the machine list; `--doctor` prints every edge.
 */
export const SHARED_IMPORTS_SLICE_FULL_LIST =
  'Full list: ark-check --json or ark-check --doctor';

const SHARED_IMPORTS_SLICE_EXAMPLE_LIMIT = 3;

function formatAdvisoryCount(count) {
  return String(count).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function layerLabel(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '?';
}

/** Group key: one fact per rule and layer edge. */
function sharedImportsSliceGroupKey(warning) {
  return [
    typeof warning?.ruleId === 'string' ? warning.ruleId : SHARED_IMPORTS_SLICE_RULE_ID,
    layerLabel(warning?.fromLayer),
    layerLabel(warning?.toLayer),
  ].join('\0');
}

function formatSharedImportsSliceExample(warning) {
  const file = typeof warning?.file === 'string' && warning.file.trim() ? warning.file.trim() : 'unknown';
  const line = Number.isInteger(warning?.line) && warning.line > 0 ? warning.line : 1;
  const slice =
    typeof warning?.toSlice === 'string' && warning.toSlice.trim() ? warning.toSlice.trim() : 'slice';
  const target =
    typeof warning?.target === 'string' && warning.target.trim() ? ` (${warning.target.trim()})` : '';
  return `${file}:${line} → ${slice}${target}`;
}

/** One human line for a (ruleId, fromLayer → toLayer) group. Count plus top 3 edges. */
export function formatSharedImportsSliceSummary(group) {
  const sample = group[0] ?? {};
  const ruleId =
    typeof sample.ruleId === 'string' ? sample.ruleId : SHARED_IMPORTS_SLICE_RULE_ID;
  const count = group.length;
  const noun = count === 1 ? 'bridge' : 'bridges';
  const examples = group
    .slice(0, SHARED_IMPORTS_SLICE_EXAMPLE_LIMIT)
    .map(formatSharedImportsSliceExample)
    .join('; ');
  return (
    `warning ${ruleId} ${layerLabel(sample.fromLayer)} → ${layerLabel(sample.toLayer)}: ` +
    `${formatAdvisoryCount(count)} shared-root → slice ${noun} (e.g. ${examples}). ` +
    `The wall is direct-only. ${SHARED_IMPORTS_SLICE_FULL_LIST}`
  );
}

/**
 * Human check lines. SHARED_IMPORTS_SLICE collapses to one line per group.
 * Every other warning stays one line. Does not mutate `warnings` — `--json`
 * and doctor still walk the per-edge array.
 */
export function humanWarningLines(warnings) {
  const groups = new Map();
  const slots = [];
  for (const warning of warnings ?? []) {
    if (warning?.ruleId !== SHARED_IMPORTS_SLICE_RULE_ID) {
      slots.push({ kind: 'line', line: formatWarningLine(warning) });
      continue;
    }
    const key = sharedImportsSliceGroupKey(warning);
    let group = groups.get(key);
    if (!group) {
      group = [];
      groups.set(key, group);
      slots.push({ kind: 'group', key });
    }
    group.push(warning);
  }
  return slots.map((slot) =>
    slot.kind === 'line' ? slot.line : formatSharedImportsSliceSummary(groups.get(slot.key))
  );
}

function printColoredWarningLine(line) {
  const painted = line.startsWith('warning ')
    ? `${color.yellow('warning')}${line.slice('warning'.length)}`
    : line;
  console.error(painted);
}

/** ark-check human renderer. Grouping stops here; the warnings array is unchanged. */
export function printHumanWarnings(warnings) {
  for (const line of humanWarningLines(warnings)) {
    printColoredWarningLine(line);
  }
}

/** Doctor human list: every shared-root → slice edge, not the grouped summary. */
export function printSharedImportsSliceBridgeList(warnings) {
  const lines = (warnings ?? [])
    .filter((warning) => warning?.ruleId === SHARED_IMPORTS_SLICE_RULE_ID)
    .map((warning) => formatWarningLine(warning));
  if (lines.length === 0) return;
  console.log('');
  console.log(`Shared-root → slice bridges (${formatAdvisoryCount(lines.length)}):`);
  for (const line of lines) console.log(line);
}

/** Non-blocking type-only placement debt: exit stays 0; do not paint ✖. */
function isNonBlockingPlacementDebt(violation) {
  return violation?.failsStrict === false;
}

/** Human mark for one finding — ⚠ when the run still passes, ✖ when it fails. */
export function violationMark(violation) {
  return isNonBlockingPlacementDebt(violation) ? '⚠' : '✖';
}

export function printViolation(violation) {
  const location = `${violation.file}:${violation.line}`;
  const plane = violationPlaneLabel(violation.ruleId);
  const mark = violationMark(violation);
  const painted = isNonBlockingPlacementDebt(violation) ? color.yellow(mark) : color.red(mark);
  console.error(`${painted} ${color.bold(`${plane}${violation.ruleId}`)}  ${location}`);
  if (violation.fromLayer && violation.toLayer) {
    const target = violation.target ? `  ${color.dim(`(${violation.target})`)}` : '';
    console.error(`  ${violation.fromLayer} → ${violation.toLayer}${target}`);
  }
  console.error(`  ${violation.message}`);
  console.error(`  ${color.dim(`Next action: ${toAdapterDiagnostic(violation).nextAction}`)}`);
  console.error('');
}

// ── Violation diagnosis ──────────────────────────────────────────────────────
// Groups violations by their layer EDGE (and target subtree) so a wall of N violations reads
// as "M distinct problems, ranked by size" — the burn-down order. The killer signal: when
// one edge dominates, the CONTRACT is usually wrong, not the code (e.g. every API route
// importing the kernel through a sanctioned entrypoint). Freezing that as "debt" buries a
// config fix behind a baseline, so --update-baseline refuses a lopsided freeze (see guard).
export const CONCENTRATION_MIN_VIOLATIONS = 10;
export const CONCENTRATION_SHARE = 0.9;

/** Sensor id for STRUCTURE findings. Orchestration-only is code debt, not a missing toLayer. */
function violationSensorId(violation) {
  if (typeof violation?.sensor === 'string' && violation.sensor.trim()) return violation.sensor.trim();
  if (typeof violation?.arkruleId === 'string' && violation.arkruleId.trim()) return violation.arkruleId.trim();
  return undefined;
}

/** The files of an import cycle, or null. Its `target` lists the files; it is not a path. */
export const cycleMembers = (violation) =>
  violation.ruleId === 'CIRCULAR_DEPENDENCY' ? String(violation.target ?? violation.file).split(' → ') : null;

/** A change of one of these files owns the violation: its file, the import path, each file of a cycle. */
export function violationFiles(violation) {
  return [
    violation.file,
    ...(Array.isArray(violation.via) ? violation.via : []),
    ...(violation.reasonId === 'CROSS_PARENT_VIA_SHARED' ? [violation.target] : []),
    ...(cycleMembers(violation) ?? []),
  ];
}

/** A change that makes a frozen import cycle smaller leaves a cycle of files that it froze. */
export function isLeftOfFrozenCycle(violation, baseKeys) {
  const members = cycleMembers(violation);
  if (!members) return false;
  return [...baseKeys].some((key) => {
    if (!key.startsWith('CIRCULAR_DEPENDENCY|')) return false;
    const frozen = new Set(key.slice(key.lastIndexOf('|') + 1).split(' → '));
    return members.every((member) => frozen.has(member));
  });
}

export function violationEdge(violation) {
  if (violation.ruleId === 'CIRCULAR_DEPENDENCY') return 'circular dependency';
  if (violation.ruleId === 'FORBIDDEN_GLOBAL') return `${violation.fromLayer ?? '?'} → ambient global`;
  if (violation.fromLayer && violation.toLayer) return `${violation.fromLayer} → ${violation.toLayer}`;
  const sensor = violationSensorId(violation);
  if (sensor) return sensor;
  return violation.ruleId;
}

/** Layer-import arrows can mean a contract bug. Structural-sensor blobs are code debt. */
function isContractConcentrationEdge(edge) {
  return typeof edge === 'string' && edge.includes(' → ');
}

function isContractStyleViolation(violation) {
  if (violationSensorId(violation)) return false;
  if (violation.ruleId === 'CIRCULAR_DEPENDENCY') return true;
  if (violation.ruleId === 'FORBIDDEN_GLOBAL') return true;
  return Boolean(violation.fromLayer && violation.toLayer);
}

// The directory the offending import lands in — the signal for "where does this edge go?".
// For a LAYER_IMPORT_VIOLATION the target is a resolved file path; cluster by its dir prefix
// so `kernel/internal/x` and `kernel/internal/y` collapse to one "into kernel/internal/".
export function violationTargetSubtree(violation) {
  if (!violation.target || typeof violation.target !== 'string' || !violation.target.includes('/')) {
    return undefined;
  }
  const segments = violation.target.split('/');
  return segments.slice(0, Math.min(3, segments.length - 1)).join('/');
}

export function summarizeViolations(violations) {
  const byEdge = new Map();
  let typeOnly = 0;
  for (const violation of violations) {
    if (violation.typeOnly) typeOnly += 1;
    const key = violationEdge(violation);
    const entry = byEdge.get(key) ?? {
      edge: key,
      count: 0,
      typeOnly: 0,
      targets: new Map(),
      contractStyle: true,
    };
    entry.count += 1;
    if (violation.typeOnly) entry.typeOnly += 1;
    if (!isContractStyleViolation(violation)) entry.contractStyle = false;
    const subtree = violationTargetSubtree(violation);
    if (subtree) entry.targets.set(subtree, (entry.targets.get(subtree) ?? 0) + 1);
    byEdge.set(key, entry);
  }
  const ranked = [...byEdge.values()].sort((a, b) => b.count - a.count);
  const edges = ranked.map((entry) => ({
    edge: entry.edge,
    count: entry.count,
    typeOnly: entry.typeOnly,
    topTargets: [...entry.targets.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([dir, count]) => ({ dir, count })),
  }));
  const total = violations.length;
  const dominant = edges[0];
  const dominantShare = total > 0 && dominant ? dominant.count / total : 0;
  const contractConcentration =
    Boolean(ranked[0]?.contractStyle) && isContractConcentrationEdge(ranked[0]?.edge);
  return {
    total,
    // Value edges are real runtime coupling; type-only edges (erased at compile time) are
    // just type placement — fix the value ones first, the type-only ones move with the type.
    valueCount: total - typeOnly,
    typeOnlyCount: typeOnly,
    edges,
    dominant: dominant ? dominant.edge : undefined,
    dominantShare,
    concentrated:
      total >= CONCENTRATION_MIN_VIOLATIONS &&
      dominantShare >= CONCENTRATION_SHARE &&
      contractConcentration,
  };
}

export function printViolationBreakdown(summary, { toStderr = false } = {}) {
  const out = toStderr ? (line) => console.error(line) : (line) => console.log(line);
  out('');
  out(`Violation breakdown — ${summary.total} across ${summary.edges.length} edge(s), largest first:`);
  if (summary.typeOnlyCount > 0) {
    out(
      `  ${summary.valueCount} value (runtime coupling — fix first) · ${summary.typeOnlyCount} type-only (type placement — moves with the type)`
    );
  }
  for (const edge of summary.edges) {
    const pct = Math.round((edge.count / summary.total) * 100);
    const typeNote = edge.typeOnly > 0 ? `, ${edge.typeOnly} type-only` : '';
    out(`  ${String(edge.count).padStart(5)}  ${edge.edge}  (${pct}%${typeNote})`);
    for (const target of edge.topTargets) {
      out(`         ↳ ${target.count}× into ${target.dir}/`);
    }
  }
  if (summary.concentrated) {
    out('');
    out(`⚠ ${Math.round(summary.dominantShare * 100)}% of violations are a SINGLE edge: ${summary.dominant}.`);
    out('  That usually means the CONTRACT is wrong, not the code — e.g. app-land reaching a');
    out('  framework/kernel through a sanctioned entrypoint. Before treating it as debt:');
    out('    • If the edge is intended, allow it — or split the target layer into a public');
    out('      surface app-land may import + internals it may not (see the target dirs above');
    out('      to find the surface). Do it via /ark-adopt.');
    out('    • Only the minority hitting real internals is genuine debt for /ark-autopilot.');
    out(`  Fixing the contract clears ~${summary.edges[0].count} of ${summary.total} at once.`);
  }
}

// Finds strongly-connected components in the resolved import graph. Any component
// with more than one file is a set of files that transitively import each other —
// a circular dependency. One violation per component keeps the output minimal and
// the baseline key stable (anchored at the alphabetically-first member).
