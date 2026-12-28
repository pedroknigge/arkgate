/**
 * One-shot SessionStart context: a compact summary of the contract on stdout, in the shape
 * of the host, so the agent starts the session already knowing the architecture. Advisory: it never blocks
 * and never fails for missing optional inputs (e.g. no baseline file).
 */
import path from 'node:path';
import { sessionContextOutput } from './host-hook-io.mjs';
import { arkCommand } from './package-manager.mjs';
import {
  effectiveLayerRules,
  forbiddenGlobalsByLayer,
  loadMcpContract,
  readJson,
} from './mcp-contract.mjs';

/** Same figure as `ark-check --coverage`; undefined when the tree cannot be read. */
async function governedPercent(root, config, rules) {
  const { computeCoverage } = await import('./doctor-plan.mjs');
  const { collectGovernedFiles } = await import('./scan-files.mjs');
  try {
    return computeCoverage(root, config, collectGovernedFiles(root, config), rules).governed.percent;
  } catch {
    return undefined;
  }
}

async function newHereNudge(root, configPath, config, rules) {
  const { shouldShowNewHereNudge } = await import('../ark-shared.mjs');
  // The nudge fades as coverage grows: silent at 0% means silent at any coverage.
  if (!shouldShowNewHereNudge(root, configPath, 0, false)) return false;
  return shouldShowNewHereNudge(root, configPath, await governedPercent(root, config, rules), false);
}

export async function printSessionContext(argv, { hookRoot, format } = {}) {
  const contract = loadMcpContract(argv, { hookRoot });
  if (!contract) return;
  const { args, config, configPath } = contract;
  const rules = effectiveLayerRules(contract);
  const forbiddenGlobals = forbiddenGlobalsByLayer(config);
  const configName = path.isAbsolute(args.config)
    ? path.relative(args.root, args.config).split(path.sep).join('/')
    : args.config;
  const lines = [`Ark architecture contract governs this project (${configName} is authoritative).`];

  const configLayers = config.layers ?? [];
  if (configLayers.length > 0) {
    lines.push('Layers:');
    for (const layer of configLayers) {
      const globals = forbiddenGlobals[layer.name];
      const globalsNote = globals ? ` — forbidden globals: ${globals.join(', ')}` : '';
      lines.push(`  - ${layer.name}: ${(layer.patterns ?? []).join(', ')}${globalsNote}`);
    }
  } else {
    lines.push(
      `Layers: none configured — the default 11-layer profile applies to intent references.`
    );
  }

  const denied = rules.filter((rule) => !rule.allowed).length;
  lines.push(
    `Rules: ${denied} denied layer edge(s). Full contract: ${configName}.`
  );

  // Advisory output: a malformed baseline must not abort the summary.
  let baseline;
  try {
    baseline = readJson(path.join(args.root, '.ark-baseline.json'));
  } catch {
    baseline = undefined;
  }
  const frozen = Array.isArray(baseline?.violations);
  if (frozen) {
    lines.push(
      `Baseline: ${baseline.violations.length} frozen violation(s) — only NEW violations fail; do not add to them.`
    );
  }

  const configArg = /\s/.test(configName) ? `"${configName}"` : configName;
  const checkArgs = `--root . --config ${configArg} --strict-config${frozen ? ' --baseline' : ''}`;
  lines.push(`After edits run: ${arkCommand(args.root, 'ark-check', checkArgs)}`);
  lines.push('If Ark reports violations, fix the architecture instead of weakening the gate.');

  if (await newHereNudge(args.root, configPath, config, rules)) {
    lines.push('');
    lines.push('New to Ark? /ark-adopt or: arkgate-check --doctor');
  }

  process.stdout.write(sessionContextOutput(format, lines.join('\n')));
}
