/** Coverage, plan, and doctor CLI surfaces (roadmap #11). */
import fs from 'node:fs';
import path from 'node:path';
import {
  arkCommand,
  buildArchitectureRecommendation,
  classifyRemediation,
  resolveOperatingMode,
  shouldShowNewHereNudge,
} from '../ark-shared.mjs';
import * as arkShared from '../ark-shared.mjs';
import { describePackageVersionDualTruth } from './field-install.mjs';
import { withPinDependentGateFiles } from './pin-dependent-gates.mjs';
import { detectAgentHomeGaps } from './agent-homes.mjs';
import { collectDoctorNextActions, preferredDoctorPrimaryNextAction } from './doctor-next-actions.mjs';
import { printDoctorCompactHuman, printDoctorDetailsHuman, formatGovernedCoverageLine, vacuousContainmentNote } from './doctor-human.mjs';
import { collectLayerOwnerResidual, layerGuidanceLine, placementDescriptionFields } from './layer-description.mjs';
import { collectAdrPresenceResidual, printAdrPresenceHint } from './adr-presence.mjs';
import { collectStatesTransitionsResidual } from './states-transitions-presence.mjs';
import { collectStatusTransitionCatalogResidual } from './status-transition-catalog.mjs';
import { collectNoDomainFrontendResidual } from './no-domain-frontend.mjs';
import { collectInvariantCoverageResiduals } from './invariant-tests-path.mjs';
import { anyChildWallAdvisory, applyAdvisorySiblingRatchet, LayerClassification, sliceAliasOwesMove } from '../ark-layer-match.mjs';
export { printAdrPresenceHint };
export { printDoctorCompactHuman, printDoctorDetailsHuman };
import {
  collectAdoptionGaps,
  detectSkillGaps,
  detectCodexHomeGap,
  codexConcernIsActive,
  detectWritePathCapabilities,
  missingGates,
  staleRunnerGateFiles,
} from './agent-gates.mjs';
import {
  baselineOccurrenceKeys,
  readBaseline,
  summarizeViolations,
  violationEdge,
} from './violations.mjs';
import { buildUnclassifiedSuggestions } from './suggestions.mjs';
import {
  detectDesignSmells,
  buildPatternBetsFromSmells,
  summarizeDesignFitness,
  isDesignWeak,
} from './design-smells.mjs';
import {
  buildPostGreenNextAction,
  DESIGN_WEAK_HONESTY_FLAGS,
} from './post-green-path.mjs';
import {
  buildCoverageHonesty,
  computeDoctorEnforcementHonesty,
  physicalCohesionResidualRemains,
} from './enforcement-honesty.mjs';
import {
  computePureLayerOptInNudge,
  loadGoldenPattern,
  summarizeGoldenPattern,
} from './golden-pattern.mjs';
import { collectPilotCandidates, summarizePilotLoop } from './pilot-loop.mjs';
import { computeDoctorAdvisories } from './doctor-advisories.mjs';
import { ANALYSIS_COMPLETENESS, analysisIncompleteStatement, normalizeAnalysisCompleteness } from './analysis-completeness.mjs';
import { buildDoctorImprovementCompass } from './improvement-compass-doctor.mjs';
import { buildDeepModuleCoachAdvisory } from './deep-module-coach.mjs';
import { writeCiMergeBoundary } from './ci-merge-boundary.mjs';
import {
  classifyAdopted,
  githubEvidenceForCiMergeBoundary,
  isAdopted,
  readAdoptionStance,
  NOT_ADOPTED_NEXT_ACTION,
} from './adoption-stance.mjs';

const color = {
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
};
function normalize(value) {
  return String(value).split(path.sep).join('/');
}

export function computeCoverage(root, config, files, rules) {
  const layers = config.layers ?? [];
  const counts = new Map(layers.map((layer) => [layer.name, 0]));
  const rels = files.map((file) => normalize(path.relative(root, file)));
  const declared =
    typeof arkShared.detectDeclaredWorkspaces === 'function'
      ? arkShared.detectDeclaredWorkspaces(root)
      : undefined;
  const ledger = LayerClassification.resolve({
    files: rels,
    layers,
    include: config.include ?? [],
    declaredWorkspaces: declared,
    workspaceExclusions: config.workspaceExclusions,
  });
  const unclassified = [];
  const tooling = [];
  const dualMembership = [];
  const catchAllFiles = [];
  for (const row of ledger.paths) {
    if (row.kind === 'tooling') tooling.push(row.path);
    else if (row.kind === 'unclassified') unclassified.push(row.path);
    else if (row.kind === 'catch-all-overlap') {
      catchAllFiles.push(row.path);
      dualMembership.push({
        file: row.path,
        layers: [row.catchAll.layer, row.overlapped.layer],
        winner: row.catchAll.layer,
        catchAll: row.catchAll.pattern,
      });
    } else if (row.kind === 'source') {
      if (counts.has(row.layer)) counts.set(row.layer, counts.get(row.layer) + 1);
      if (row.alsoMatched.length > 0) {
        dualMembership.push({
          file: row.path,
          layers: [row.layer, ...row.alsoMatched],
          winner: row.layer,
        });
      }
    }
  }
  unclassified.sort();
  tooling.sort();
  dualMembership.sort((a, b) => a.file.localeCompare(b.file));
  const layerRows = layers.map((layer) => ({
    name: layer.name,
    patterns: layer.patterns ?? [],
    files: counts.get(layer.name) ?? 0,
    ...placementDescriptionFields(layer),
  }));
  // A layer whose patterns match zero files is dead config — it enforces nothing, usually a
  // wrong glob (the #1 monorepo mistake). A layer with no rule edge can import anything.
  const emptyLayers = layerRows.filter((row) => row.files === 0).map((row) => row.name);
  const layersWithoutRules = layerRows
    .map((row) => row.name)
    .filter((name) => !rules.some((rule) => rule.from === name || rule.to === name));
  const classifiedFiles = [...counts.values()].reduce((sum, count) => sum + count, 0);
  // Tool configs are not source. Empty scope is still not "100% governed".
  const sourceTotal = classifiedFiles + unclassified.length + catchAllFiles.length;
  const fraction = sourceTotal > 0 ? classifiedFiles / sourceTotal : 0;
  const catchAllFinding = ledger.findings.find((finding) => finding.ruleId === 'CONFIG_CATCH_ALL_OVERLAP');
  return {
    include: config.include ?? [],
    totalFiles: sourceTotal,
    emptyScope: sourceTotal === 0,
    governed: { classifiedFiles, totalFiles: sourceTotal, percent: Math.round(fraction * 100) },
    layers: layerRows,
    unclassified: { count: unclassified.length, files: unclassified },
    tooling: { count: tooling.length, files: tooling },
    workspaceScope: {
      excluded: ledger.workspaces.filter((row) => row.kind === 'excluded'),
      missing: ledger.workspaces.filter((row) => row.kind === 'missing').map((row) => row.root),
    },
    catchAllOverlap: { count: catchAllFiles.length },
    suggestions: buildUnclassifiedSuggestions(unclassified),
    emptyLayers,
    layersWithoutRules,
    dualMembership: {
      count: dualMembership.length,
      // Cap samples so doctor/JSON stay bounded on large trees.
      samples: dualMembership.slice(0, 25),
      note: catchAllFinding
        ? catchAllFinding.message
        : dualMembership.length > 0
          ? `${dualMembership.length} file(s) match multiple layers; classification uses highest path-anchored specificity (winner listed). Review overlapping globs if the winner looks wrong.`
          : null,
    },
  };
}

export function runCoverage(root, config, files, rules, asJson) {
  const cov = computeCoverage(root, config, files, rules);
  if (asJson) {
    console.log(JSON.stringify({ ok: true, coverage: cov }, null, 2));
    return;
  }
  const { governed, layers: layerRows, suggestions, layersWithoutRules } = cov;
  const classifiedFiles = governed.classifiedFiles;
  const unclassified = cov.unclassified.files;

  const nameWidth = Math.max(
    'Layer'.length,
    '(unclassified)'.length,
    ...layerRows.map((row) => row.name.length)
  );
  const pad = (value) => value.padEnd(nameWidth);
  console.log(`Ark coverage (include: ${(config.include ?? []).join(', ') || '.'}):`);
  console.log('');
  console.log(`  ${pad('Layer')}  Files`);
  for (const row of layerRows) {
    const flag = row.files === 0 ? '   (pattern matches nothing)' : '';
    const guidance = layerGuidanceLine(row);
    const caption = guidance ? `  ${guidance}` : '';
    console.log(`  ${pad(row.name)}  ${String(row.files).padStart(5)}${flag}${caption}`);
  }
  console.log(`  ${pad('(unclassified)')}  ${String(unclassified.length).padStart(5)}`);
  console.log('');
  console.log(
    `${governed.totalFiles} source file(s) in scope; ${unclassified.length} not matched by any layer.`
  );
  console.log(formatGovernedCoverageLine(cov, classifiedFiles, governed.totalFiles));
  if (files.length > 0 && governed.percent < 50) {
    console.log('');
    console.log(
      `⚠ Ark governs a MINORITY of your code (${governed.percent}%). A green check on ~${governed.percent}%`
    );
    console.log(
      '  is worse than no gate — it looks safe while most code is ungoverned. Classify the'
    );
    console.log('  directories below before treating green as enforcement.');
  }
  if (suggestions.length > 0) {
    console.log('');
    console.log('Ungoverned directories (proposed layer — from the 11-layer profile + presets):');
    for (const s of suggestions) {
      const count = `(${s.files})`.padStart(6);
      if (s.unrecognized) {
        console.log(`  ${count}  ${s.dir}/  — unrecognized, you classify`);
      } else {
        const alt = s.alternatives ? ` (or ${s.alternatives.join(' / ')})` : '';
        console.log(`  ${count}  ${s.dir}/  → ${s.layer}${alt}`);
      }
    }
    console.log('');
    console.log('Apply these via /ark-adopt (adds the layer patterns to ark.config.json).');
  }
  if (layersWithoutRules.length > 0) {
    console.log('');
    console.log(`Layers with no rule edge (can import anything): ${layersWithoutRules.join(', ')}`);
  }
  if (cov.dualMembership?.count > 0) {
    console.log('');
    console.log(
      Number(cov.catchAllOverlap?.count) > 0
        ? `Dual-match: ${cov.dualMembership.count} file(s) sit on a catch-all overlap. No layer wins.`
        : `Dual-match: ${cov.dualMembership.count} file(s) match multiple layers (winner by path-anchored specificity).`
    );
    for (const sample of (cov.dualMembership.samples ?? []).slice(0, 5)) {
      console.log(
        sample.catchAll
          ? `  ${sample.file} matches ${sample.layers.join(' and ')} (${sample.catchAll})`
          : `  ${sample.file} → ${sample.winner} (also: ${sample.layers.filter((l) => l !== sample.winner).join(', ')})`
      );
    }
    if (cov.dualMembership.count > 5) {
      console.log(`  … +${cov.dualMembership.count - 5} more (see --coverage --json dualMembership)`);
    }
  }
}

export function buildRemediationPlan(
  root,
  activeViolations,
  governedPercent = null,
  totalFiles = null,
  options = {}
) {
  const completeness = normalizeAnalysisCompleteness(options.completeness);
  const governedLow = governedPercent != null && governedPercent < 50;
  const emptyScope = totalFiles === 0;
  const notHonestlyEnforced = governedLow || emptyScope || completeness !== ANALYSIS_COMPLETENESS.complete;
  const steps = activeViolations.map((v, index) => {
    const verdict = classifyRemediation(v);
    return {
      id: `${v.ruleId}:${v.file}:${v.line ?? 0}:${index}`,
      class: verdict.class,
      confidence: verdict.confidence,
      rationale: verdict.rationale,
      ruleId: v.ruleId,
      edge: violationEdge(v),
      file: v.file,
      ...(v.line ? { line: v.line } : {}),
      ...(v.target ? { target: v.target } : {}),
      ...(v.typeOnly ? { typeOnly: true } : {}),
      ...(v.targetTypeOnlyExports ? { targetTypeOnlyExports: true } : {}),
      ...(v.sourcePureTypeModule ? { sourcePureTypeModule: true } : {}),
      ...(v.namedBindingsTypeOnly ? { namedBindingsTypeOnly: true } : {}),
      ...(v.edgeKind ? { edgeKind: v.edgeKind } : {}),
      ...(verdict.remediationKind ? { remediationKind: verdict.remediationKind } : {}),
    };
  });
  // Order: value edges first (runtime coupling), then type-only placement debt as a group,
  // and within each bucket: mechanical-safe → judgment → deferred (NEW-TYPEONLY-VOLUME).
  const rank = { 'mechanical-safe': 0, judgment: 1, deferred: 2 };
  steps.sort((a, b) => {
    const aType = a.typeOnly || a.namedBindingsTypeOnly ? 1 : 0;
    const bType = b.typeOnly || b.namedBindingsTypeOnly ? 1 : 0;
    if (aType !== bType) return aType - bType;
    return rank[a.class] - rank[b.class];
  });
  const countOf = (cls) => steps.filter((s) => s.class === cls).length;
  const counts = {
    mechanicalSafe: countOf('mechanical-safe'),
    judgment: countOf('judgment'),
    deferred: countOf('deferred'),
  };

  // Plan B (pattern bets) — never mechanical-safe; additive within major (P03).
  let designSmells = options.designSmells;
  if (!designSmells && options.config && options.files) {
    designSmells = detectDesignSmells(
      root,
      options.config,
      options.files,
      options.coverage ?? null
    );
  }
  designSmells = designSmells ?? [];
  const patternBets =
    options.patternBets ?? buildPatternBetsFromSmells(designSmells);
  // P1-type: goal.met uses blocking (value) edges only; type-only placement debt still listed.
  const blockingCount =
    typeof options.blockingViolationCount === 'number'
      ? options.blockingViolationCount
      : activeViolations.filter((v) => v.failsStrict !== false).length;
  const typeOnlyCount = activeViolations.filter(
    (v) => v.typeOnly || v.namedBindingsTypeOnly
  ).length;
  const edgesMet = blockingCount === 0 && !notHonestlyEnforced;
  const designWeak = isDesignWeak(designSmells, {
    activeViolations: blockingCount,
    governedPercent,
    totalFiles,
  });
  // Q04 — one candidate at a time. Plan has no cohesion advisory.
  const pilotLoop = summarizePilotLoop(collectPilotCandidates({ designWeak, patternBets, designSmells }));
  const coverageHonesty = buildCoverageHonesty({
    percent: governedPercent,
    totalFiles,
    emptyScope,
  });

  let statement =
    blockingCount > 0
      ? `Resolve ${blockingCount} architecture violation(s) without weakening the contract.` +
        (typeOnlyCount > 0
          ? ` (${typeOnlyCount} type-only placement debt also reported — SharedTypes / owning layer.)`
          : '')
      : typeOnlyCount > 0
        ? `No blocking value edges — ${typeOnlyCount} type-only placement debt remain (prefer SharedTypes / owning layer; not runtime coupling).`
        : emptyScope
          ? 'No source files matched the contract include paths — this "clean" result checks nothing. Fix include/layers (monorepo → apps/packages, or /ark-adopt) so Ark has real code to govern.'
          : governedLow
            ? `No violations — but Ark governs only ${governedPercent}% of your code, so this "clean" result checks almost nothing. Classify the rest (ark-check --coverage, then /ark-adopt) so it's actually enforced.`
            : 'No active violations — the architecture already meets its contract.';
  if (designWeak) {
    statement =
      'No active import-rule violations — imports check out, but design smells remain (leftover design work). Shape work is plan B only; not healthy finished.';
  }
  if (completeness !== ANALYSIS_COMPLETENESS.complete) {
    statement = analysisIncompleteStatement(completeness, options.completenessReasons, root, true);
  }

  // NEW-TYPEONLY-VOLUME: group type-only steps for plan messaging (value first).
  const typeOnlySteps = steps.filter((s) => s.typeOnly || s.namedBindingsTypeOnly);
  const valueSteps = steps.filter((s) => !(s.typeOnly || s.namedBindingsTypeOnly));
  const typeOnlyGroup =
    typeOnlySteps.length > 0
      ? {
          count: typeOnlySteps.length,
          valueCount: valueSteps.length,
          guidance:
            'Type-only placement debt is non-blocking. Prefer a SharedTypes (or owning) layer both sides may import; fix value runtime coupling first. See templates/layers/shared-types.starter.json.',
          stepIds: typeOnlySteps.map((s) => s.id).slice(0, 40),
        }
      : null;

  return {
    version: '1',
    completeness,
    goal: {
      statement,
      // Edge remediation termination (Phase H). Design-weak does NOT flip met false
      // (would break loop semantics) — it is reported separately for honesty.
      met: edgesMet,
      designWeak,
      ...(designWeak
        ? {
            designWeakLabel:
              'Design-weak — use patternBets / dual-plan B; never auto-apply as mechanical-safe',
            ...DESIGN_WEAK_HONESTY_FLAGS,
          }
        : {}),
      ...(governedPercent != null ? { governedPercent } : {}),
      ...(totalFiles != null ? { totalFiles } : {}),
      ...(emptyScope ? { emptyScope: true } : {}),
      activeViolations: activeViolations.length,
      autoApplicable: counts.mechanicalSafe,
      needsDecision: counts.judgment,
      deferred: counts.deferred,
      patternBetCount: patternBets.length,
      ...(typeOnlyCount > 0
        ? { typeOnlyPlacementDebt: typeOnlyCount, typeOnlyNonBlocking: true }
        : {}),
    },
    counts,
    steps,
    ...(typeOnlyGroup ? { typeOnlyGroup } : {}),
    // Additive: pattern evolution bets derived from design smells (never auto).
    patternBets,
    designSmells,
    // Q04: one-pilot loop step (extraction card); never mechanical-safe.
    pilotLoop,
    coverageHonesty,
  };
}

/** Print the classified remediation plan. Read-only. */
export function runPlan(
  root,
  activeViolations,
  asJson,
  governedPercent = null,
  totalFiles = null,
  options = {}
) {
  const plan = buildRemediationPlan(
    root,
    activeViolations,
    governedPercent,
    totalFiles,
    options
  );
  // Honesty: a zero-violation plan with almost nothing governed is NOT "ok".
  // design-weak still ok:true for edge goal.met, but JSON carries designWeak + patternBets.
  const planOk = plan.goal.met === true;
  if (asJson) {
    console.log(JSON.stringify({ ok: planOk, plan }, null, 2));
    return plan;
  }
  console.log(color.bold(`Ark plan — ${path.basename(path.resolve(root)) || '.'}`));
  console.log('');
  console.log(plan.goal.statement);
  if (plan.goal.designWeak) {
    console.log(
      color.yellow(
        `  Design-weak — ${plan.patternBets?.length ?? 0} pattern bet(s) (never auto-apply)`
      )
    );
  }
  if (governedPercent != null) {
    const note = governedPercent >= 80 ? vacuousContainmentNote(options.coverage) : null;
    const label = note
      ? `${note} — not full governance (${governedPercent}% of in-scope files classified)`
      : `Governed: ${governedPercent}% of in-scope files`;
    console.log(governedPercent < 50 || note ? color.yellow(label) : color.dim(label));
  }
  if (plan.patternBets?.length && activeViolations.length === 0) {
    console.log('');
    console.log(color.bold('Pattern bets (B) — judgment only'));
    for (const bet of plan.patternBets.slice(0, 5)) {
      console.log(`  [decide] ${bet.smellId}  ${color.dim(bet.pilot)}`);
      console.log(color.dim(`           success: ${bet.successSignal}`));
    }
  }
  // Q04 — single next pilot (one at a time → re-doctor).
  if (plan.pilotLoop?.active && plan.pilotLoop.nextPilot) {
    console.log('');
    console.log(color.bold('Next pilot (one at a time → re-doctor)'));
    const np = plan.pilotLoop.nextPilot;
    console.log(`  Pilot: ${np.pilotTarget || np.pilot}  [${np.smellId}]`);
    console.log(color.dim(`  Move: ${np.move}`));
    console.log(color.dim(`  Success: ${np.successSignal}`));
    console.log(color.dim(`  Kill-switch: ${np.killSwitch}`));
    console.log(
      color.dim(
        '  Apply this ONE pilot, then ark-check --doctor — never multi-pilot batch; never mechanical-safe.'
      )
    );
  }
  if (activeViolations.length === 0) return plan;
  console.log('');
  console.log(
    `  ${color.green(`${plan.counts.mechanicalSafe} safe to auto-apply`)} · ` +
      `${color.yellow(`${plan.counts.judgment} need your decision`)} · ` +
      `${color.dim(`${plan.counts.deferred} deferred`)}`
  );
  if (plan.typeOnlyGroup?.count) {
    console.log('');
    console.log(
      color.dim(
        `Type-only group: ${plan.typeOnlyGroup.count} placement-debt step(s) after ${plan.typeOnlyGroup.valueCount} value step(s) — non-blocking; SharedTypes starter optional.`
      )
    );
  }
  console.log('');
  const tag = {
    'mechanical-safe': color.green('auto  '),
    judgment: color.yellow('decide'),
    deferred: color.dim('defer '),
  };
  let typeOnlyHeaderPrinted = false;
  for (const step of plan.steps) {
    if ((step.typeOnly || step.namedBindingsTypeOnly) && !typeOnlyHeaderPrinted) {
      console.log(color.dim('  --- type-only placement debt (non-blocking) ---'));
      typeOnlyHeaderPrinted = true;
    }
    const where = `${step.file}${step.line ? `:${step.line}` : ''}`;
    console.log(`  [${tag[step.class]}] ${step.edge}  ${color.dim(where)}`);
    console.log(color.dim(`           ${step.rationale}`));
  }
  console.log('');
  console.log(
    color.dim(
      'Plan only — no files changed. "auto" = an agent can safely apply it; "decide" = your call. patternBets are never auto.'
    )
  );
  return plan;
}

export function runDoctor(root, config, files, rules, violations, asJson, options = {}) {
  const completeness = normalizeAnalysisCompleteness(options.completeness);
  const analysisComplete = completeness === ANALYSIS_COMPLETENESS.complete;
  const cov = options.coverage ?? computeCoverage(root, config, files, rules);
  const summary = summarizeViolations(violations);
  const configPath = options.configPath ?? path.join(root, 'ark.config.json');
  const configMissing = options.configMissing ?? !fs.existsSync(configPath);
  const showNewHere = shouldShowNewHereNudge(root, configPath, cov.governed.percent, configMissing);
  let recommendation;
  if (showNewHere) {
    try {
      recommendation = buildArchitectureRecommendation(root);
    } catch {
      recommendation = undefined;
    }
  }
  const gatesMissing = missingGates(root);
  const skillGaps = detectSkillGaps(root);
  const agentHomeGaps = detectAgentHomeGaps(root);
  // Dual-truth: CLI version vs package.json pin (field residual after upgrade --no-install).
  const packageVersionTruth = withPinDependentGateFiles(root, describePackageVersionDualTruth(root));
  const staleRunners = staleRunnerGateFiles(root);
  const adoption = collectAdoptionGaps(root, config, cov);
  // Prefer writePath from adoption (same detector); recompute only if missing (tests/stubs).
  const writePath = adoption.writePath ?? detectWritePathCapabilities(root);
  let ciMergeBoundary = null;
  try {
    ciMergeBoundary = writeCiMergeBoundary(root, {
      writePath,
      github: githubEvidenceForCiMergeBoundary(adoption, writePath),
    });
  } catch {
    ciMergeBoundary = null;
  }
  const baseline = readBaseline(root, '.ark-baseline.json');
  const occurrenceKeys = baselineOccurrenceKeys(violations);
  const currentKeys = new Set(occurrenceKeys);
  const suppressed = baseline.exists
    ? occurrenceKeys.filter((key) => baseline.keys.has(key)).length
    : 0;
  const staleBaseline = baseline.exists
    ? [...baseline.keys].filter((key) => !currentKeys.has(key)).length
    : 0;
  const activeCount = violations.length - suppressed;
  // productHonesty: blocking = failsStrict !== false only, after the same sibling ratchet as --baseline.
  const judged = baseline.exists ? applyAdvisorySiblingRatchet(violations, occurrenceKeys, baseline.keys, { rules, layers: config?.layers }) : violations;
  const blockingActive = judged.filter((v, i) => v.failsStrict !== false && !(baseline.exists && baseline.keys.has(occurrenceKeys[i]))).length;
  const emptyScopeEarly = cov.emptyScope === true || cov.governed.totalFiles === 0;
  const presentationRowEarly = cov.layers.find((r) => r.name === 'PresentationAdapters');
  const totalFilesEarly = cov.governed.totalFiles || 0;
  const operatingMode = resolveOperatingMode({
    governedPercent: emptyScopeEarly ? 0 : cov.governed.percent,
    // planMet uses blocking only; type-only placement debt alone must not force ADAPT.
    planMet:
      analysisComplete &&
      blockingActive === 0 &&
      !emptyScopeEarly &&
      cov.governed.percent >= 50,
    mature: cov.governed.totalFiles >= 150,
    totalFiles: cov.governed.totalFiles,
    emptyLayers: cov.emptyLayers,
    coreOptionalWithFiles: adoption.coreOptional?.length ?? 0,
    presentationShare:
      totalFilesEarly > 0 && presentationRowEarly
        ? presentationRowEarly.files / totalFilesEarly
        : null,
  });
  const designSmells = detectDesignSmells(root, config, files, cov);
  const observedDesignFitness = summarizeDesignFitness(designSmells, {
    activeViolations: blockingActive,
    governedPercent: cov.governed.percent,
    totalFiles: cov.governed.totalFiles,
    operatingMode,
  });
  const designFitness = analysisComplete ? observedDesignFitness : {
    ...observedDesignFitness, status: 'analysis-incomplete', designWeak: false, label: 'Design fitness not verified — analysis is incomplete; observed smells remain advisory.',
  };
  // Q01 — single post-green door when design-weak (map → B; no skill shopping).
  const postGreenPath = buildPostGreenNextAction(designFitness);
  // Q03 — optional golden pattern for NEW code (advisory; never clears design-weak).
  const goldenLoad = loadGoldenPattern(root);
  const goldenPattern = summarizeGoldenPattern(goldenLoad);
  // Y06 — pure-layer opt-in when golden names pure modules but no pure:true layer.
  const pureLayerOptIn = computePureLayerOptInNudge(config, goldenLoad);
  const activeViolations = baseline.exists
    ? violations.filter((_, index) => !baseline.keys.has(occurrenceKeys[index]))
    : violations;
  const doctorAdvisories = computeDoctorAdvisories(
    root,
    config,
    cov,
    rules,
    files,
    options.ts,
    options.parseHealth,
    options.facts ?? options.architectureFacts,
    activeViolations,
    { details: options.all === true, changed: options.changed === true, warnings: options.warnings }
  );
  // After physical cohesion so a reshape pilot is a candidate (#309).
  const pilotLoop = summarizePilotLoop(
    collectPilotCandidates(
      {
        ...designFitness,
        patternBets: buildPatternBetsFromSmells(designSmells),
        designSmells,
      },
      doctorAdvisories
    )
  );
  const layerOwners = collectLayerOwnerResidual(config);
  const rulesUnderContract = doctorAdvisories.rulesUnderContract;
  const arkRun = doctorAdvisories.arkRun;
  // Single residual expression (nextPilot || extractionCard) — HTML report uses the same.
  const residualPilot = pilotLoop?.nextPilot || pilotLoop?.extractionCard || null;
  // Evidence-backed hard only (never capabilities-from-hook-files alone).
  const hardWriteActive = writePath.enforcementState?.localWrite?.hard === true;
  const packageInstalled = writePath.enforcementState?.localWrite?.installed === true;
  const dualTruthNext =
    packageVersionTruth?.dualTruth === true
      ? `Bump package.json arkgate pin to ${packageVersionTruth.cliVersion || 'this CLI'} (or re-run install without --no-install)`
      : packageVersionTruth?.code === 'PACKAGE_PIN_ABSENT'
        ? 'Add arkgate to package.json and install so CI/npx resolve this CLI (PACKAGE_PIN_ABSENT)'
        : null;
  const stanceFile = readAdoptionStance(root);
  const githubForBoundary = githubEvidenceForCiMergeBoundary(adoption, writePath);
  const adopted = classifyAdopted({
    stance: stanceFile,
    github: githubForBoundary,
    ci: ciMergeBoundary?.ci,
  });
  const adrPresence = collectAdrPresenceResidual({
    root,
    demanded: options.requireGates === true || adopted === 'required-merge',
  });
  const statesTransitions = collectStatesTransitionsResidual({ root });
  const statusTransitionCatalog = collectStatusTransitionCatalogResidual({ root, config, files, statesTransitions });
  const noDomainFrontend = collectNoDomainFrontendResidual({ config, coverage: cov, designSmells });
  const { invariantCoverageRoots, invariantTestsPath } = collectInvariantCoverageResiduals({ adopted: isAdopted(adopted) || options.requireGates === true, coverage: config?.coverage, config, root });
  const selfHost = packageVersionTruth?.selfHost === true || packageVersionTruth?.code === 'PACKAGE_PIN_SELF_HOST';
  const { coverageHonesty, baselineHonesty, writePathHonesty, productHonesty } =
    computeDoctorEnforcementHonesty({
      governedPercent: cov.governed.percent,
      totalFiles: cov.governed.totalFiles,
      emptyScope: emptyScopeEarly,
      baselineExists: baseline.exists,
      frozenKeys: baseline.exists ? baseline.keys.size : 0,
      activeViolations: activeCount,
      activeBlockingViolations: blockingActive,
      suppressed,
      totalViolations: violations.length,
      activeHost: writePath.activeHost,
      hardWriteActive,
      designWeak: designFitness.designWeak === true,
      designWeakLabel: designFitness.label,
      designSmellCount: designSmells.length,
      designSmellsWithOpenEdges: designSmells.length > 0 && blockingActive > 0,
      packageVersionTruth,
      residualPilots: Boolean(residualPilot) && designFitness.designWeak === true,
      pilotTarget: residualPilot?.pilotTarget ?? residualPilot?.pilot ?? null,
      arkRulesMergeHonesty: rulesUnderContract?.mergePlanes
        ? {
            active: rulesUnderContract.active === true || arkRun?.active === true || doctorAdvisories.arkOrder?.active === true,
            ...rulesUnderContract.mergePlanes,
          }
        : rulesUnderContract?.active === true || arkRun?.active === true || doctorAdvisories.arkOrder?.active === true
          ? { active: true, extraMergeTeeth: arkRun?.extraMergeTeeth === true || doctorAdvisories.arkOrder?.extraMergeTeeth === true }
          : null,
      primaryNextAction: preferredDoctorPrimaryNextAction({ adopted, packageInstalled, selfHost, packageVersionTruth, postGreenPath, dualTruthNext, configMissing, analysisComplete, completenessReasons: options.completenessReasons, blockingCount: blockingActive, root }),
      operatingMode,
      packageInstalled,
      selfHost,
      nativeFailClosed: writePath.nativeFailClosed,
      nativeFailClosedPolicy: writePath.nativeFailClosedPolicy,
      adopted,
      ciMergeBoundary,
      github: githubForBoundary,
      adoptionStance: stanceFile,
      stewardNudge: doctorAdvisories.stewardNudge,
      physicalCohesionResidual: physicalCohesionResidualRemains(doctorAdvisories.physicalCohesion), childWallAdvisory: anyChildWallAdvisory(config?.rules), sliceAliasDebt: sliceAliasOwesMove(config?.rules),
    });

  // Improvement compass: projection only — never feeds ok/valid/goal.met.
  const improvementCompass = buildDoctorImprovementCompass({
    designSmells,
    violations,
    designWeak: designFitness.designWeak === true,
    physicalCohesion: doctorAdvisories.physicalCohesion,
    rulesUnderContract,
    baselineExists: baseline.exists,
    baselineStale: analysisComplete ? staleBaseline : null,
    frozenResidual: baseline.exists ? baseline.keys.size : null,
    dirtyBaselineRisk: productHonesty?.reasonIds?.includes?.('dirty-baseline') === true,
    ungovernedDirCount: cov.suggestions?.length ?? 0,
    emptyLayerCount: cov.emptyLayers?.length ?? 0,
    goldenPatternPresent: goldenPattern.present === true,
    arkRulesLoaded: rulesUnderContract?.active === true,
  });
  // Deep-module coach: hot paths + deepening candidates — advisory only (notAScore).
  const deepModuleCoach = buildDeepModuleCoachAdvisory(root, {
    designSmells,
    physicalCohesion: doctorAdvisories.physicalCohesion,
    improvementCompass,
    pilotLoop,
  });
  const stewardUnfinished = Boolean(
    doctorAdvisories.stewardNudge?.emptyStewardsPastGrace ||
      (doctorAdvisories.stewardNudge?.needsStewards &&
        (doctorAdvisories.stewardNudge?.stewardCount ?? 0) === 0)
  );

  if (asJson) {
    (options.writeJson ?? console.log)(
      JSON.stringify(
        {
          schemaVersion: '1.0',
          envelope: 'doctor',
          ok: analysisComplete && (options.designDelta?.valid ?? true),
          doctor: {
            completeness,
            operatingMode,
            // Monorepo walk-up (NEW-MONOREPO-CWD-WALKUP): where ark.config.json was resolved.
            configRoot: options.configRoot ?? root,
            ...(options.configWalkedUp ? { configWalkedUp: true } : {}),
            // Path-correct ENFORCE can still be design-weak (P02).
            designFitness,
            designSmells,
            // Improvement compass (lenses; notAScore; never a gate input).
            improvementCompass,
            // Deep-module coach (hot paths + deepening; notAScore; never a gate input).
            deepModuleCoach,
            ...(options.designDelta ? { designDelta: options.designDelta } : {}),
            // Q01: primary next action when Shape residual dominates (null if not design-weak).
            postGreenPath,
            adoptionStance: adopted,
            ...(adopted === 'not-adopted'
              ? {
                  primaryNextAction: productHonesty.primaryNextAction || NOT_ADOPTED_NEXT_ACTION,
                  ...(postGreenPath ? DESIGN_WEAK_HONESTY_FLAGS : {}),
                }
              : postGreenPath
                ? { primaryNextAction: postGreenPath.action, ...DESIGN_WEAK_HONESTY_FLAGS }
                : productHonesty.primaryNextAction
                  ? { primaryNextAction: productHonesty.primaryNextAction }
                  : {}),
            ...(stewardUnfinished
              ? { healthyFinishedForbidden: true, stewardsUnfinished: true }
              : {}),
            // Q03: advisory golden for new-code placement (absent = no claim).
            goldenPattern,
            // Y06: advisory pure-layer opt-in (null when not applicable).
            pureLayerOptIn,
            // Q04: one-pilot loop (extraction card → re-doctor).
            pilotLoop,
            // Dual-truth: managed CLI vs package.json pin (not a gate fail).
            packageVersionTruth,
            // Advisories, never a verdict: W01/U05/X04/Y03 + graph-blind spots.
            // Re-assert after spread so mergePlanes from this scan wins.
            ...doctorAdvisories,
            rulesUnderContract,
            arkRun,
            arkOrder: doctorAdvisories.arkOrder,
            // P0-B — single anti-false-green honesty surface (never a score).
            productHonesty,
            governed: cov.governed,
            coverageHonesty,
            layers: cov.layers,
            ...(layerOwners ? { layerOwners } : {}),
            ...(adrPresence ? { adrPresence } : {}),
            ...(statesTransitions ? { statesTransitions } : {}),
            ...(statusTransitionCatalog ? { statusTransitionCatalog } : {}), ...(noDomainFrontend ? { noDomainFrontend } : {}), ...(invariantTestsPath ? { invariantTestsPath } : {}), ...(invariantCoverageRoots ? { invariantCoverageRoots } : {}),
            emptyLayers: cov.emptyLayers,
            layersWithoutRules: cov.layersWithoutRules,
            ungovernedDirs: cov.suggestions.length,
            violations: {
              total: violations.length,
              active: activeCount,
              suppressed,
              value: summary.valueCount,
              typeOnly: summary.typeOnlyCount,
              // DL-TYPEEDGE-POLICY-FIELD / P1-type: always emit when type-only findings
              // exist or the type-edge policy surface is active (default: always on).
              typeEdgePolicy: {
                active: true,
                valueBlocksMerge: true,
                typeOnlyIsPlacementDebt: true,
                typeOnlyCount: summary.typeOnlyCount,
                ...(summary.typeOnlyCount > 0
                  ? {
                      volume:
                        summary.typeOnlyCount >= 20
                          ? 'high'
                          : summary.typeOnlyCount >= 5
                            ? 'moderate'
                            : 'low',
                      starter:
                        'templates/layers/shared-types.starter.json — optional SharedTypes layer both sides may import.',
                    }
                  : {}),
                guidance:
                  'Type-only edges (`import type` / pure type modules) are placement debt — fix value runtime coupling first; place shared types in a SharedTypes / owning layer.',
              },
              concentrated: summary.concentrated,
              dominant: summary.dominant,
              topEdges: summary.edges.slice(0, 5),
            },
            baseline: {
              exists: baseline.exists,
              frozen: baseline.exists ? baseline.keys.size : 0,
              stale: analysisComplete ? staleBaseline : null,
              policy: adoption.baseline,
              honesty: baselineHonesty,
            },
            gatesMissing,
            skillGaps,
            ...(agentHomeGaps.length > 0 ? { agentHomeGaps } : {}),
            staleRunnerFiles: staleRunners,
            ciMergeBoundary,
            writePath: {
              activeHost: writePath.activeHost,
              support: writePath.support,
              supportSummary: writePath.supportSummary,
              capabilities: writePath.capabilities,
              capabilityEvidence: writePath.capabilityEvidence,
              inventory: writePath.inventory,
              enforcementLadder: writePath.enforcementLadder,
              enforcementState: writePath.enforcementState,
              mode: writePath.mode,
              prepareWrite: writePath.prepareWrite,
              autoPatch: writePath.autoPatch,
              hookPresent: writePath.hookPresent,
              hookRepair: writePath.hookRepair,
              mcpPresent: writePath.mcpPresent,
              evidence: writePath.evidence,
              honesty: writePathHonesty,
              nativeFailClosed: writePath.nativeFailClosed ?? null,
              nativeFailClosedPolicy: writePath.nativeFailClosedPolicy ?? 'unsupported',
              ...(writePath.sessionNote ? { sessionNote: writePath.sessionNote } : {}),
              ...(writePath.gap
                ? {
                    gap: {
                      id: writePath.gap.id,
                      severity: writePath.gap.severity,
                      message: writePath.gap.message,
                      fix: writePath.gap.fix,
                    },
                  }
                : { gap: null }),
            },
            adoption,
            safety: options.safety,
            newHere: showNewHere
              ? {
                  show: true,
                  archetype: recommendation?.archetype,
                  label: recommendation?.label,
                  preset: recommendation?.preset,
                  galleryStarter: recommendation?.galleryStarter,
                  policyPack: recommendation?.policyPack,
                  recommendCommand: arkCommand(root, 'ark-check', '--recommend'),
                  initCommand: recommendation?.archetype
                    ? arkCommand(root, 'ark', `init --archetype ${recommendation.archetype} --yes`)
                    : undefined,
                }
              : { show: false },
          },
        },
        null,
        2
      )
    );
    return;
  }

  const emptyScope = emptyScopeEarly;
  const safetyHasEntries = Boolean(
    options.safety &&
      [
        options.safety.nonLiteralDynamicImports,
        options.safety.tsSuppressions,
        options.safety.anyCasts,
        options.safety.inMemoryProductionStores,
        options.safety.disabledPeerIsolationRules,
      ].some((entries) => Array.isArray(entries) && entries.length > 0)
  );
  const uniqueActions = collectDoctorNextActions({
    root,
    analysisComplete,
    completenessReasons: options.completenessReasons,
    designSmells,
    postGreenPath,
    coverageHonesty,
    cov,
    packageVersionTruth,
    dualTruthNext, packageInstalled, selfHost,
    activeCount, blockingCount: blockingActive,
    writePath,
    gatesMissing,
    skillGaps,
    codexHomeGap: detectCodexHomeGap(root),
    codexConcernActive: codexConcernIsActive(),
    agentHomeGaps,
    baselineHonesty,
    staleBaseline,
    staleRunners,
    adoption,
    safety: options.safety,
    safetyHasEntries,
    showNewHere, configMissing,
    designFitness,
    operatingMode,
    adopted,
    stewardNudge: doctorAdvisories.stewardNudge,
    layerOwners,
    adrPresence,
    statesTransitions,
    statusTransitionCatalog, noDomainFrontend, prototypeShortcuts: doctorAdvisories.prototypeShortcuts, invariantTestsPath, invariantCoverageRoots,
  });
  const humanView = {
    root,
    analysisComplete,
    completeness,
    completenessReasons: options.completenessReasons,
    doctorAdvisories,
    layerOwners,
    adrPresence,
    statesTransitions,
    statusTransitionCatalog, noDomainFrontend, prototypeShortcuts: doctorAdvisories.prototypeShortcuts, invariantTestsPath, invariantCoverageRoots,
    operatingMode,
    designFitness,
    adopted,
    stewardUnfinished,
    emptyScope,
    options,
    uniqueActions,
    ciMergeBoundary,
    cov,
    writePath,
    writePathHonesty,
    gatesMissing,
    violations,
    coverageHonesty,
    packageVersionTruth,
    designSmells,
    pilotLoop,
    goldenPattern,
    pureLayerOptIn,
    summary,
    suppressed,
    activeCount, blockingActive,
    skillGaps,
    agentHomeGaps,
    warnings: options.warnings,
    baseline,
    baselineHonesty,
    staleBaseline,
    staleRunners,
    adoption,
    color,
  };
  printDoctorCompactHuman(humanView);
  if (options.all) printDoctorDetailsHuman(humanView);
}
