/**
 * Pure evaluation of validated, resolver-supplied candidate facts (ADR 0011).
 *
 * Filesystem discovery and TypeScript resolution remain Tooling concerns. This
 * module only classifies canonical paths against the supplied contract and
 * produces the one architecture verdict consumed by every resolved adapter.
 */
import {
  loadResolvedCandidateFacts,
  resolvedFactsEvidenceRequirementsHash,
  type ResolvedCandidateFacts,
} from '../domain/analysis';
import {
  ambientCoveredByForbiddenGlobals,
  effectiveCapabilityDeny,
  forbiddenGlobalForModuleSpecifier,
} from '../domain/capabilities';
import {
  composeSliceDenialMessage,
  findDeniedEdgeDecision,
  globToRegExp,
  layerForRelativePath,
  sliceFindingExtras,
} from '../domain/layerMatch';
import {
  DEFAULT_INTENT_PREFIXES,
  classifyPublishFacts,
  resolveIntentLayer,
} from '../domain/sourcePolicy';
import { emptyEffectiveArkRules } from '../domain/arkRulesContract';
import { structureFreezeTarget } from '../domain/baselineKey';
import {
  buildArkRuleFileHints,
  collectEmptyAppliesToFindings,
  collectEmptyInvariantCatalogFindings,
  evaluateArkRuleSensors,
  type ArkRuleSensorViolation,
} from '../domain/arkRuleSensors';
import {
  catalogDemandsInvariantTestsPath,
  catalogHasEnforcedInvariant,
  collectMissingCoverageRootsFindings,
  collectMissingInvariantTestsPathFindings,
  evaluateInvariantCoverage,
} from '../domain/invariantCoverage';
import { classifyResolvedLayerCoverage } from '../domain/extraMergeTeeth';
import { evaluateArkRunSensors, type ArkRunSensorFinding } from '../domain/arkRunSensors';
import { evaluateArkOrderSensors, type ArkOrderSensorFinding } from '../domain/arkOrderSensors';
import { collectAnalysisConfigWarnings } from './configWarnings';
import { evaluateArchitectureGraph } from './graphEvaluate';
import type {
  AnalysisContract,
  AnalyzeResolvedProjectInput,
  ArchitectureEngineEdge,
  ArchitectureEngineViolation,
  ResolvedAnalysisResult,
  ResolvedSafetyReport,
} from './analysisTypes';

function toArkRuleEngineViolation(
  finding: ArkRuleSensorViolation,
  nextAction: string
): ArchitectureEngineViolation {
  const isStructure = finding.ruleId === 'ARKRULE_STRUCTURE';
  const isScopeEmpty = finding.ruleId === 'ARKRULE_SCOPE_EMPTY';
  const isEmptyCatalog = finding.ruleId === 'INVARIANT_CATALOG_EMPTY';
  return {
    ruleId: finding.ruleId,
    file: finding.file,
    line: finding.line,
    message: finding.message,
    fromLayer: finding.fromLayer,
    arkruleId: finding.arkruleId,
    arkruleSource: finding.arkruleSource,
    ...(isStructure
      ? {
          sensor: finding.sensor,
          code: finding.code,
          target: structureFreezeTarget({
            sensor: finding.sensor,
            code: finding.code,
          }),
        }
      : {}),
    ...(isScopeEmpty || isEmptyCatalog ? { freezable: false } : {}),
    nextAction,
  };
}

function arkRulesMapIsOn(config: { arkRules?: unknown }): boolean {
  const map = config.arkRules;
  return Boolean(
    map && typeof map === 'object' && !Array.isArray(map) && Object.keys(map).length > 0
  );
}

function arkRuleFindingNextAction(finding: ArkRuleSensorViolation, advisory: boolean): string {
  if (finding.ruleId === 'INVARIANT_CATALOG_EMPTY') {
    return advisory
      ? `Add 1–2 short phrases to invariants[] in ${finding.arkruleSource} so Domain has policies the code must preserve (advisory — does not fail the merge until a domain structure rule is enforced).`
      : `Add 1–2 short phrases to invariants[] in ${finding.arkruleSource} so Domain has policies the code must preserve. Empty catalog fails --strict-merge because a domain structure rule is already enforced.`;
  }
  if (finding.ruleId === 'ARKRULE_SCOPE_EMPTY') {
    return advisory
      ? `Review appliesTo for ${finding.arkruleId} in ${finding.arkruleSource} (zero-match scope; advisory). Empty scope is not freezable; promote only after the folder exists.`
      : `Fix appliesTo globs for ${finding.arkruleId} in ${finding.arkruleSource} so they match governed files, or remove the rule. ARKRULE_SCOPE_EMPTY is a config diagnostic and is not freezable (even with --force). Land the rule as advisory until the folder exists, then promote.`;
  }
  return advisory
    ? `Review ArkRule ${finding.arkruleId} in ${finding.arkruleSource} (advisory).`
    : `Fix the structure or invariant for ${finding.arkruleId} (declared in ${finding.arkruleSource}), then preflight again.`;
}

function matchesAny(file: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => {
    try {
      return globToRegExp(pattern).test(file);
    } catch {
      return false;
    }
  });
}

function evaluateSafety(
  input: AnalyzeResolvedProjectInput,
  facts: ResolvedCandidateFacts
): { report: ResolvedSafetyReport; warnings: ArchitectureEngineViolation[] } {
  const safety = input.contract.config.safety ?? {};
  const maxTsSuppressions = Number.isInteger(safety.maxTsSuppressions)
    ? Number(safety.maxTsSuppressions)
    : 0;
  const maxAnyCasts = Number.isInteger(safety.maxAnyCasts) ? Number(safety.maxAnyCasts) : 0;
  const dynamicAllowlist = input.contract.config.dynamicImportAllowlist ?? [];
  const tsSuppressions = facts.safetyUses
    .filter((fact) => fact.kind === 'ts-suppression')
    .map(({ file, line }) => ({ file, line }));
  const anyCasts = facts.safetyUses
    .filter((fact) => fact.kind === 'any-cast')
    .map(({ file, line }) => ({ file, line }));
  const nonLiteralDynamicImports = facts.safetyUses
    .filter(
      (fact) =>
        (fact.kind === 'dynamic-import' || fact.kind === 'dynamic-require') &&
        !matchesAny(fact.file, dynamicAllowlist)
    )
    .map((fact) => ({
      file: fact.file,
      line: fact.line,
      kind: fact.kind === 'dynamic-require' ? ('require' as const) : ('import' as const),
    }));
  const inMemoryProductionStores =
    safety.allowInMemory === true
      ? []
      : facts.safetyUses
          .filter((fact) => fact.kind === 'in-memory-store')
          .map((fact) => ({
            file: fact.file,
            line: fact.line,
            store: fact.symbol ?? 'in-memory store',
          }));
  const disabledPeerIsolationRules =
    safety.allowDisabledPeerIsolation === true
      ? []
      : (input.contract.config.rules ?? [])
          .filter(
            (rule) =>
              rule.peerIsolation === false ||
              (rule.allowed === false &&
                Boolean(rule.from) &&
                rule.from === rule.to &&
                rule.peerIsolation !== true)
          )
          .map((rule) => ({ from: rule.from, to: rule.to }));
  const report: ResolvedSafetyReport = {
    tsSuppressions,
    anyCasts,
    nonLiteralDynamicImports,
    inMemoryProductionStores,
    disabledPeerIsolationRules,
    thresholds: { maxTsSuppressions, maxAnyCasts },
  };
  const warnings: ArchitectureEngineViolation[] = [];
  const nonLiteralImports = nonLiteralDynamicImports.filter((entry) => entry.kind === 'import');
  if (nonLiteralImports.length > 0) {
    const first = nonLiteralImports[0];
    warnings.push({
      ruleId: 'DYNAMIC_IMPORT_NOT_ALLOWLISTED',
      file: first.file,
      line: first.line,
      message: `${nonLiteralImports.length} non-literal dynamic import(s) cannot be resolved statically. Add only reviewed files to dynamicImportAllowlist.`,
    });
  }
  const nonLiteralRequires = nonLiteralDynamicImports.filter((entry) => entry.kind === 'require');
  if (nonLiteralRequires.length > 0) {
    const first = nonLiteralRequires[0];
    warnings.push({
      ruleId: 'DYNAMIC_REQUIRE_NOT_ALLOWLISTED',
      file: first.file,
      line: first.line,
      message: `${nonLiteralRequires.length} non-literal require call(s) cannot be resolved statically. Add only reviewed files to dynamicImportAllowlist.`,
    });
  }
  if (tsSuppressions.length > maxTsSuppressions) {
    const first = tsSuppressions[0];
    warnings.push({
      ruleId: 'TS_SUPPRESSION_THRESHOLD_EXCEEDED',
      file: first.file,
      line: first.line,
      message: `${tsSuppressions.length} @ts-ignore/@ts-nocheck directive(s) exceed safety.maxTsSuppressions (${maxTsSuppressions}).`,
    });
  }
  if (anyCasts.length > maxAnyCasts) {
    const first = anyCasts[0];
    warnings.push({
      ruleId: 'ANY_CAST_THRESHOLD_EXCEEDED',
      file: first.file,
      line: first.line,
      message: `${anyCasts.length} explicit any cast(s) exceed safety.maxAnyCasts (${maxAnyCasts}).`,
    });
  }
  if (inMemoryProductionStores.length > 0) {
    const first = inMemoryProductionStores[0];
    warnings.push({
      ruleId: 'IN_MEMORY_STORE_IN_PRODUCTION_SOURCE',
      file: first.file,
      line: first.line,
      message: `${inMemoryProductionStores.length} ArkGate InMemory store risk(s) appear in governed production source. Provide durable stores or set safety.allowInMemory only for an explicitly ephemeral service.`,
    });
  }
  if (disabledPeerIsolationRules.length > 0) {
    warnings.push({
      ruleId: 'PEER_ISOLATION_DISABLED',
      message: `${disabledPeerIsolationRules.length} rule(s) disable or omit required peerIsolation. Restore peerIsolation: true or set safety.allowDisabledPeerIsolation only with a documented production exception.`,
    });
  }
  return { report, warnings };
}

function ambientForbiddenGlobal(symbol: string, entries: readonly string[]): string | undefined {
  return [...entries]
    .filter((entry) => symbol === entry || symbol.startsWith(`${entry}.`))
    .sort((left, right) => right.length - left.length)[0];
}

function intentLayer(intent: string, contract: AnalysisContract): string | undefined {
  const configured = contract.config.layers.filter(
    (layer) => (layer.intentPrefixes ?? []).length > 0
  );
  return resolveIntentLayer(
    intent,
    configured.length > 0
      ? configured
      : DEFAULT_INTENT_PREFIXES.map((entry) => ({
          name: entry.layer,
          prefixes: entry.prefixes,
        }))
  );
}

function contentViolations(
  input: AnalyzeResolvedProjectInput,
  facts: ResolvedCandidateFacts,
  layerByFile: ReadonlyMap<string, string | null>
): ArchitectureEngineViolation[] {
  const violations: ArchitectureEngineViolation[] = [];
  const policyByLayer = new Map(
    input.contract.config.layers.map((layer) => [layer.name, layer] as const)
  );

  for (const use of facts.ambientUses) {
    const fromLayer = layerByFile.get(use.file);
    if (!fromLayer) continue;
    const forbiddenGlobal = ambientForbiddenGlobal(
      use.symbol,
      policyByLayer.get(fromLayer)?.forbiddenGlobals ?? []
    );
    if (!forbiddenGlobal) continue;
    violations.push({
      ruleId: 'FORBIDDEN_GLOBAL',
      file: use.file,
      line: use.line,
      fromLayer,
      target: use.symbol,
      message: `${fromLayer} must not use the ambient global "${use.symbol}".`,
    });
  }

  let dependencyKindByUse: Map<string, (typeof facts.dependencies)[number]['kind']> | null = null;
  if (facts.capabilityUses.some((use) => use.source === 'import-based')) {
    dependencyKindByUse = new Map();
    for (const dependency of facts.dependencies) {
      if (dependency.typeOnly || !dependency.specifier) continue;
      const key = `${dependency.from}\0${dependency.line}\0${dependency.specifier}`;
      if (!dependencyKindByUse.has(key)) dependencyKindByUse.set(key, dependency.kind);
    }
  }

  for (const use of facts.capabilityUses) {
    const fromLayer = layerByFile.get(use.file);
    if (!fromLayer) continue;
    const layer = policyByLayer.get(fromLayer);
    const forbiddenGlobals = layer?.forbiddenGlobals ?? [];
    const dependencyKind =
      use.source === 'import-based'
        ? dependencyKindByUse?.get(`${use.file}\0${use.line}\0${use.symbol}`)
        : undefined;
    if (
      use.source === 'ambient-global' &&
      ambientCoveredByForbiddenGlobals(use.symbol, forbiddenGlobals)
    ) {
      continue;
    }
    if (use.source === 'import-based') {
      const forbiddenGlobal = forbiddenGlobalForModuleSpecifier(use.symbol, forbiddenGlobals);
      if (forbiddenGlobal) {
        violations.push({
          ruleId: 'FORBIDDEN_GLOBAL',
          file: use.file,
          line: use.line,
          fromLayer,
          target: use.symbol,
          ...(dependencyKind ? { edgeKind: dependencyKind } : {}),
          message: `${fromLayer} must not use module "${use.symbol}" because it is the import form of forbidden global "${forbiddenGlobal}".`,
        });
        continue;
      }
    }
    if (!effectiveCapabilityDeny(layer).includes(use.capability)) continue;
    violations.push({
      ruleId: 'CAPABILITY_VIOLATION',
      file: use.file,
      line: use.line,
      fromLayer,
      target: use.symbol,
      capability: use.capability,
      ...(dependencyKind ? { edgeKind: dependencyKind } : {}),
      message:
        use.source === 'import-based'
          ? `${fromLayer} denies the ${use.capability} capability; found import of "${use.symbol}".`
          : `${fromLayer} denies the ${use.capability} capability; found ambient "${use.symbol}".`,
    });
  }

  for (const call of facts.publishCalls) {
    const fromLayer = layerByFile.get(call.file);
    if (!fromLayer) continue;
    for (const finding of classifyPublishFacts({
      publishCall: true,
      rawIntentName: call.rawIntentName,
      objectHasIntent: call.objectHasIntent,
      arkPublishCandidate: call.arkPublishCandidate,
      hasSource: call.hasSource,
    })) {
      violations.push({
        ruleId: finding.ruleId,
        file: call.file,
        line: call.line,
        ...(finding.ruleId === 'PUBLISH_MISSING_SOURCE' ? { fromLayer } : {}),
        message: finding.message,
      });
    }
    if (!call.sourceIntent) continue;
    const sourceIntentLayer = intentLayer(call.sourceIntent, input.contract);
    if (!sourceIntentLayer || sourceIntentLayer === fromLayer) continue;
    violations.push({
      ruleId: 'PUBLISH_SOURCE_LAYER_MISMATCH',
      file: call.file,
      line: call.line,
      fromLayer,
      toLayer: sourceIntentLayer,
      target: call.sourceIntent,
      message: `Publish source "${call.sourceIntent}" resolves to ${sourceIntentLayer}, but the publishing file is classified as ${fromLayer}.`,
    });
  }

  for (const reference of facts.intentReferences) {
    const fromLayer = layerByFile.get(reference.file);
    if (!fromLayer) continue;
    const toLayer = intentLayer(reference.intent, input.contract);
    if (!toLayer) continue;
    // Intent names are not files — pass fromPath only. Shared-root files use the
    // same peerIsolation classifier as imports; do not invent a toPath.
    const decision = findDeniedEdgeDecision(
      input.contract.config.rules,
      fromLayer,
      toLayer,
      {
        fromPath: reference.file,
        layers: input.contract.config.layers,
      }
    );
    if (!decision) continue;
    const verdict = decision.sliceVerdict;
    const defaultMessage = `${fromLayer} must not reference ${toLayer} intent ${reference.intent}.`;
    const message = verdict
      ? composeSliceDenialMessage({
          surface: 'intent',
          verdict,
          fromLayer,
          toLayer,
          fromPath: reference.file,
          ruleMessage: decision.rule.message,
          childMessage: decision.rule.childSlices?.message,
          defaultMessage,
        })
      : (decision.rule.message ?? defaultMessage);
    violations.push({
      ruleId: 'LAYER_INTENT_REFERENCE_VIOLATION',
      file: reference.file,
      line: reference.line,
      fromLayer,
      toLayer,
      target: reference.intent,
      ...(decision.rule.peerIsolation ? { peerIsolation: true } : {}),
      ...sliceFindingExtras(verdict),
      message,
    });
  }

  return violations;
}

/**
 * Extra-plane (ArkRun / ArkOrder) findings as engine output: every finding is a
 * violation (failsStrict and severity kept) when the plane is enforced, otherwise
 * an advisory warning that never fails strict.
 */
function splitExtraPlaneFindings(
  findings: readonly (ArkRunSensorFinding | ArkOrderSensorFinding)[],
  mode: unknown
): { violations: ArchitectureEngineViolation[]; warnings: ArchitectureEngineViolation[] } {
  if (mode === 'enforced') {
    return {
      violations: findings.map((item) => ({
        ruleId: item.ruleId,
        file: item.file,
        line: item.line,
        message: item.message,
        fromLayer: item.fromLayer,
        target: item.target,
        nextAction: item.nextAction,
        sensor: item.sensor,
        failsStrict: item.failsStrict,
        ...(item.severity ? { severity: item.severity } : {}),
      })),
      warnings: [],
    };
  }
  return {
    violations: [],
    warnings: findings.map((item) => ({
      ruleId: item.ruleId,
      file: item.file,
      line: item.line,
      message: item.message,
      fromLayer: item.fromLayer,
      target: item.target,
      nextAction: item.nextAction,
      sensor: item.sensor,
      failsStrict: false,
    })),
  };
}

export function analyzeCanonicalResolvedProject(
  input: {
    contract: AnalysisContract;
    facts: ResolvedCandidateFacts;
    coverageInputs?: AnalyzeResolvedProjectInput['coverageInputs'];
    fileHints?: AnalyzeResolvedProjectInput['fileHints'];
    adopted?: boolean;
    invariantTestsPathPresent?: boolean;
    coverageRootsPresent?: boolean;
    arkgatePins?: AnalyzeResolvedProjectInput['arkgatePins'];
    runningArkgateVersion?: string;
    declaredWorkspaces?: AnalyzeResolvedProjectInput['declaredWorkspaces'];
  }
): ResolvedAnalysisResult {
  const { facts } = input;
  const expectedRequirementsHash = resolvedFactsEvidenceRequirementsHash(input.contract.config);
  const requirementsMatch = facts.evidenceRequirementsHash === expectedRequirementsHash;
  const completeness = requirementsMatch ? facts.completeness : 'unavailable';
  const completenessReasons = requirementsMatch
    ? facts.completenessReasons
    : [
        ...facts.completenessReasons,
        {
          code: 'EVIDENCE_REQUIREMENTS_MISMATCH',
          message:
            'Resolved facts were collected for different policy-controlled evidence requirements.',
        },
      ].sort((left, right) => {
        const leftKey = `${left.code}\0${left.file ?? ''}\0${left.message}`;
        const rightKey = `${right.code}\0${right.file ?? ''}\0${right.message}`;
        return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
      });
  const files = facts.files.map((file) => ({
    ...file,
    layer: layerForRelativePath(file.path, input.contract.config.layers) ?? null,
  }));
  const layerByFile = new Map(files.map((file) => [file.path, file.layer] as const));
  const edges: ArchitectureEngineEdge[] = facts.dependencies.map((dependency) => {
    const toLayer = dependency.target
      ? (layerByFile.get(dependency.target) ??
        layerForRelativePath(dependency.target, input.contract.config.layers))
      : undefined;
    return {
      from: dependency.from,
      fromLayer: layerByFile.get(dependency.from) ?? null,
      ...(dependency.resolution === 'resolved-project' && dependency.target
        ? {
            to: dependency.target,
            ...(toLayer ? { toLayer } : {}),
          }
        : {}),
      line: dependency.line,
      kind: dependency.kind,
      typeOnly: dependency.typeOnly,
      ...(dependency.targetTypeOnlyExports
        ? { targetTypeOnlyExports: dependency.targetTypeOnlyExports }
        : {}),
      ...(dependency.sourcePureTypeModule
        ? { sourcePureTypeModule: dependency.sourcePureTypeModule }
        : {}),
      ...(dependency.namedBindingsTypeOnly
        ? { namedBindingsTypeOnly: dependency.namedBindingsTypeOnly }
        : {}),
      ...(dependency.portProofEligible
        ? { portProofEligible: dependency.portProofEligible }
        : {}),
    };
  });
  const configFindings = collectAnalysisConfigWarnings({
    config: input.contract.config,
    rules: input.contract.config.rules,
    files: files.map((file) => file.path),
    arkgatePins: input.arkgatePins,
    runningArkgateVersion: input.runningArkgateVersion,
    declaredWorkspaces: input.declaredWorkspaces,
  });
  // These two are the classification contract. A warning would leave `valid`
  // true, so the write gate, a default check, and CI could still say ok.
  const classificationViolations = configFindings.filter(
    (finding) =>
      finding.ruleId === 'CONFIG_CATCH_ALL_OVERLAP' ||
      finding.ruleId === 'CONFIG_WORKSPACE_OUT_OF_INCLUDE'
  );
  const warnings = configFindings.filter(
    (finding) =>
      finding.ruleId !== 'CONFIG_CATCH_ALL_OVERLAP' &&
      finding.ruleId !== 'CONFIG_WORKSPACE_OUT_OF_INCLUDE'
  );
  const safety = evaluateSafety(input, facts);
  const arkRules = input.contract.arkRules ?? emptyEffectiveArkRules();
  const filePaths = files.map((file) => file.path);
  // Prefer explicit Tooling fileHints; derive only for coverage files not already hinted.
  let derivedHints: ReturnType<typeof buildArkRuleFileHints> = {};
  const coverageContents = input.coverageInputs?.fileContents;
  if (coverageContents) {
    const existingHints = input.fileHints;
    if (!existingHints) {
      if (Object.keys(coverageContents).length > 0) {
        derivedHints = buildArkRuleFileHints(coverageContents);
      }
    } else {
      const missing: Record<string, string> = {};
      let missingCount = 0;
      for (const [rel, text] of Object.entries(coverageContents)) {
        if (!(rel in existingHints)) {
          missing[rel] = text;
          missingCount += 1;
        }
      }
      if (missingCount > 0) derivedHints = buildArkRuleFileHints(missing);
    }
  }
  const fileHints = { ...derivedHints, ...(input.fileHints ?? {}) };
  const resolveLayer = (path: string) =>
    layerByFile.get(path) ?? layerForRelativePath(path, input.contract.config.layers);
  const arkRuleFindings = [
    ...evaluateArkRuleSensors({
      arkRules,
      classShapes: input.contract.classShapes ?? facts.classShapes ?? [],
      files: filePaths,
      layerForFile: resolveLayer,
      fileHints,
    }),
    ...collectEmptyAppliesToFindings(arkRules, filePaths),
    ...collectEmptyInvariantCatalogFindings({
      arkRulesActive: arkRulesMapIsOn(input.contract.config),
      arkRules,
      layers: input.contract.config.layers ?? [],
      files: filePaths.map((path) => ({ path, layer: resolveLayer(path) })),
    }),
  ];
  const hasInvariants = (arkRules.invariants?.length ?? 0) > 0;
  const coverageRootsFindings = collectMissingCoverageRootsFindings({
    hasEnforcedInvariant: catalogHasEnforcedInvariant(arkRules.invariants),
    coverage: input.contract.config.coverage,
    ...(input.coverageRootsPresent === false ? { declaredPathPresent: false } : {}),
  });
  // Roots finding is the tighter §10 residual: adding coverageRoots also
  // satisfies IT01. Emit only one light when both would fire.
  const testsPathFindings =
    coverageRootsFindings.length > 0
      ? []
      : collectMissingInvariantTestsPathFindings({
          adopted: input.adopted === true,
          hasDomainInvariants: catalogDemandsInvariantTestsPath(arkRules.invariants),
          coverage: input.contract.config.coverage,
          ...(input.invariantTestsPathPresent === false ? { declaredPathPresent: false } : {}),
        });
  const testsPathViolations: ArchitectureEngineViolation[] = [
    ...coverageRootsFindings.map((finding) => ({
      ruleId: finding.ruleId,
      file: finding.file,
      line: finding.line,
      message: finding.message,
      nextAction:
        'Add coverage.coverageRoots in ark.config.json pointing at the folder the test runner uses, then re-run. An enforced invariant fails closed until that path is present.',
      failsStrict: true as const,
      freezable: false as const,
    })),
    ...testsPathFindings.map((finding) => ({
      ruleId: finding.ruleId,
      file: finding.file,
      line: finding.line,
      message: finding.message,
      nextAction:
        'Add coverage.testGlobs or coverage.coverageRoots in ark.config.json pointing at a real tests folder, then re-run. Adopted mode fails closed until that path is present.',
      failsStrict: true as const,
      freezable: false as const,
    })),
  ];
  const arkRuleViolations: ArchitectureEngineViolation[] = arkRuleFindings
    .filter((finding) => finding.failsStrict)
    .map((finding) => toArkRuleEngineViolation(finding, arkRuleFindingNextAction(finding, false)));
  const arkRuleWarnings: ArchitectureEngineViolation[] = arkRuleFindings
    .filter((finding) => !finding.failsStrict)
    .map((finding) => ({
      ...toArkRuleEngineViolation(finding, arkRuleFindingNextAction(finding, true)),
      failsStrict: false,
    }));

  // AR10: invariant coverage. Without Tooling-supplied contents, report partial (never covered).
  const coverageEval = hasInvariants
    ? evaluateInvariantCoverage({
        arkRules,
        fileContents: input.coverageInputs?.fileContents ?? {},
        testFiles: input.coverageInputs?.testFiles ?? [],
        testGlobsMissing:
          input.coverageInputs?.testGlobsMissing === true ||
          input.coverageInputs === undefined ||
          (input.coverageInputs.testFiles?.length ?? 0) === 0,
        coverageBudgetExhausted: input.coverageInputs?.coverageBudgetExhausted === true,
        ...(input.coverageInputs?.stats ? { coverageStats: input.coverageInputs.stats } : {}),
        ...(input.coverageInputs?.coverageRoots
          ? { coverageRoots: input.coverageInputs.coverageRoots }
          : {}),
      })
    : { coverage: [], violations: [], partial: false };
  const invariantViolations: ArchitectureEngineViolation[] = coverageEval.violations
    .filter((finding) => finding.failsStrict)
    .map((finding) => ({
      ruleId: finding.ruleId,
      file: finding.file,
      line: finding.line,
      message: finding.message,
      fromLayer: finding.fromLayer,
      arkruleId: finding.arkruleId,
      arkruleSource: finding.arkruleSource,
      nextAction: `Add a test title or declared symbol covering ${finding.arkruleId} (declared in ${finding.arkruleSource}), then preflight again.`,
    }));
  const invariantWarnings: ArchitectureEngineViolation[] = coverageEval.violations
    .filter((finding) => !finding.failsStrict)
    .map((finding) => ({
      ruleId: finding.ruleId,
      file: finding.file,
      line: finding.line,
      message: finding.message,
      fromLayer: finding.fromLayer,
      arkruleId: finding.arkruleId,
      arkruleSource: finding.arkruleSource,
      failsStrict: false,
      nextAction:
        finding.ruleId === 'INVARIANT_COVERAGE_OUTSIDE_ROOTS'
          ? `Move ${finding.file} under a declared coverage root, or add its root to coverage.coverageRoots in ark.config.json.`
          : `Cover invariant ${finding.arkruleId} in ${finding.arkruleSource} (advisory / partial).`,
    }));
  const arkRunClassification = classifyResolvedLayerCoverage(files);
  const arkRunEval = evaluateArkRunSensors({
    arkRun: input.contract.config.arkRun,
    layers: input.contract.config.layers,
    kernelCalls: facts.arkRunKernelCalls,
    managedNews: facts.arkRunManagedNews,
    compositionRootHits: facts.arkRunCompositionRootHits,
    declarations: facts.arkRunDeclarations,
    dependencies: facts.dependencies,
    layerForFile: (path) =>
      layerByFile.get(path) ?? layerForRelativePath(path, input.contract.config.layers),
    classification: arkRunClassification,
  });
  const { violations: arkRunViolations, warnings: arkRunWarnings } = splitExtraPlaneFindings(
    arkRunEval.findings,
    input.contract.config.arkRun?.mode
  );
  const arkOrderEval = evaluateArkOrderSensors({
    arkOrder: input.contract.config.arkOrder,
    layers: input.contract.config.layers,
    planeCalls: facts.arkOrderPlaneCalls,
    genericUpdates: facts.arkOrderGenericUpdates,
    planeRootHits: facts.arkOrderRootHits,
    xiFieldWrites: facts.arkOrderXiFieldWrites,
    ingestWritesXi: facts.arkOrderIngestWritesXi,
    releaseKeyCounts: facts.arkOrderReleaseKeyCounts,
    xiTtlKeys: facts.arkOrderXiTtlKeys,
    budgetLeaks: facts.arkOrderBudgetLeaks,
    dependencies: facts.dependencies,
    layerForFile: (path) =>
      layerByFile.get(path) ?? layerForRelativePath(path, input.contract.config.layers),
    classification: arkRunClassification,
  });
  const { violations: arkOrderViolations, warnings: arkOrderWarnings } = splitExtraPlaneFindings(
    arkOrderEval.findings,
    input.contract.config.arkOrder?.mode
  );
  // Only enforced + partial coverage degrades analysis completeness (never fake green).
  // Advisory-only catalogs stay complete with advisory warnings.
  const enforcedPartial =
    coverageEval.partial &&
    coverageEval.coverage.some((entry) => entry.mode === 'enforced' && entry.partial);
  const coveragePartialReasons: Array<{ code: string; message: string; file?: string }> = [
    ...(enforcedPartial
      ? [
          {
            code: 'INVARIANT_COVERAGE_PARTIAL',
            message:
              'Enforced ArkRules invariant coverage cannot be fully proven (missing test globs or empty test set); reporting partial, never covered.',
          },
        ]
      : []),
    ...arkRunEval.completenessReasons,
    ...arkOrderEval.completenessReasons,
  ];

  const evaluated = evaluateArchitectureGraph({
    config: input.contract.config,
    rules: input.contract.config.rules,
    files: files.filter((file) => file.layer).map((file) => file.path),
    contentViolations: [
      ...contentViolations(input, facts, layerByFile),
      ...classificationViolations,
      ...arkRuleViolations,
      ...testsPathViolations,
      ...invariantViolations,
      ...arkRunViolations,
      ...arkOrderViolations,
    ],
    edges,
    warnings: [
      ...warnings,
      ...safety.warnings,
      ...arkRuleWarnings,
      ...invariantWarnings,
      ...arkRunWarnings,
      ...arkOrderWarnings,
    ],
    safety: safety.report,
  });

  // Partial coverage must not fake complete green for projects with enforced invariants.
  const effectiveCompleteness =
    completeness === 'complete' && coveragePartialReasons.length > 0 ? 'partial' : completeness;
  const effectiveCompletenessReasons =
    effectiveCompleteness === 'complete'
      ? completenessReasons
      : [...completenessReasons, ...coveragePartialReasons].sort((left, right) => {
          const leftKey = `${left.code}\0${left.file ?? ''}\0${left.message}`;
          const rightKey = `${right.code}\0${right.file ?? ''}\0${right.message}`;
          return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
        });

  // P1-type: type-only placement debt stays on violations with failsStrict:false —
  // library `valid` must match CLI merge (only failsStrict !== false blocks).
  const blockingViolations = evaluated.violations.filter(
    (violation) => violation.failsStrict !== false
  );
  const valid = effectiveCompleteness === 'complete' && blockingViolations.length === 0;
  const strictValid =
    valid && evaluated.warnings.every((warning) => warning.failsStrict === false);

  return {
    mode: 'resolved-candidate-facts',
    completeness: effectiveCompleteness,
    completenessReasons: effectiveCompletenessReasons,
    valid,
    strictValid,
    policyHash: input.contract.policyHash,
    factsHash: facts.factsHash,
    resolverIdentity: facts.resolverIdentity,
    candidateTreeHash: facts.candidateTreeHash,
    safety: safety.report,
    ir: {
      schemaVersion: '1.0',
      policyHash: input.contract.policyHash,
      compilerOptionsHash: facts.compilerOptionsHash,
      files,
      layers: input.contract.config.layers.map((layer) => layer.name),
      edges,
      capabilityUses: facts.capabilityUses,
      violations: evaluated.violations,
      warnings: evaluated.warnings,
    },
  };
}

/** Validate supplied facts and evaluate their graph without host effects. */
export function analyzeResolvedProject(input: AnalyzeResolvedProjectInput): ResolvedAnalysisResult {
  return analyzeCanonicalResolvedProject({
    contract: input.contract,
    facts: loadResolvedCandidateFacts(input.facts),
    coverageInputs: input.coverageInputs,
    fileHints: input.fileHints,
    adopted: input.adopted,
    invariantTestsPathPresent: input.invariantTestsPathPresent,
    coverageRootsPresent: input.coverageRootsPresent,
    arkgatePins: input.arkgatePins,
    runningArkgateVersion: input.runningArkgateVersion,
    declaredWorkspaces: input.declaredWorkspaces,
  });
}
