/** Atomic preflight over one validated base/candidate facts pair (ADR 0011). */
import {
  deterministicHash,
  loadResolvedCandidateFacts,
  stableSerialize,
  type AnalysisFileChange,
  type ResolvedCandidateFacts,
} from '../domain/analysis';
import {
  analyzeArchitectureConvergence,
  resolvedEdgeDependencies,
} from '../domain/changeConvergence';
import { canonicalProjectPath } from '../domain/changeMap';
import { classificationAccountsForPath } from '../domain/layerMatch';
import { deterministicNextAction } from '../domain/remediation';
import type {
  AnalysisContract,
  ArchitectureEngineViolation,
  PreflightResolvedChangeInput,
  PreparedChangeFile,
  ResolvedAnalysisResult,
  ResolvedChangePreflightResult,
} from './analysisTypes';
import { analyzeCanonicalResolvedProject } from './resolvedAnalysis';

function identityViolations(
  base: ResolvedCandidateFacts,
  candidate: ResolvedCandidateFacts
): ArchitectureEngineViolation[] {
  const fields = [
    ['resolverIdentity', base.resolverIdentity, candidate.resolverIdentity],
    ['compilerIdentity', base.compilerIdentity, candidate.compilerIdentity],
    ['evidenceRequirementsHash', base.evidenceRequirementsHash, candidate.evidenceRequirementsHash],
    ['projectPackageName', base.projectPackageName ?? '', candidate.projectPackageName ?? ''],
  ] as const;
  return fields
    .filter(([, before, after]) => before !== after)
    .map(([field, before, after]) => ({
      ruleId: 'FACTS_IDENTITY_MISMATCH',
      file: '<change-set>',
      line: 1,
      field,
      before,
      candidate: after,
      message: `Base and candidate facts must use the same ${field}.`,
    }));
}

function preparedChange(
  change: AnalysisFileChange,
  path: string,
  baseByPath: ReadonlyMap<string, ResolvedCandidateFacts['files'][number]>,
  candidateByPath: ReadonlyMap<string, ResolvedCandidateFacts['files'][number]>
): PreparedChangeFile {
  const before = baseByPath.get(path);
  const candidate = candidateByPath.get(path);
  return {
    path,
    operation: 'delete' in change && change.delete ? 'delete' : before ? 'update' : 'create',
    ...(before ? { beforeContentHash: before.contentHash } : {}),
    ...(candidate ? { candidateContentHash: candidate.contentHash } : {}),
  };
}

/**
 * Findings that `ark-check --update-baseline` can freeze: the edge, content, cycle and
 * extra planes. Identity, change-set and CONFIG_* findings, and the safety totals, are
 * never old debt. Missing evidence has its own ratchet: `missingEvidence`.
 */
const RATCHETED_RULES =
  /^(?:LAYER_|CAPABILITY_|PUBLISH_|ARKRULE_|INVARIANT_|ARKRUN_|ARKORDER_|(?:FORBIDDEN_GLOBAL|CIRCULAR_DEPENDENCY|RAW_EVENT_PUBLISH)$)/;

/** Type-only placement debt and advisory findings block nothing, so they excuse nothing. */
function isBlocking(violation: ArchitectureEngineViolation): boolean {
  return violation.failsStrict !== false;
}

function ratchetKey(violation: ArchitectureEngineViolation): string {
  const arkruleId = typeof violation.arkruleId === 'string' ? violation.arkruleId : '';
  return [
    violation.ruleId,
    violation.file ?? '',
    arkruleId,
    violation.fromLayer ?? '',
    violation.toLayer ?? '',
    violation.target ?? violation.message,
  ].join('|');
}

/**
 * Ratchet (same philosophy as the write hook and `ark-check --baseline`): a finding the
 * base tree already has is pre-existing debt, reported as a non-blocking warning
 * (`preExisting: true`, `failsStrict: false`). Occurrences are counted, so a patch that
 * adds a second copy of the same finding still blocks. Like the `#N` keys of a baseline,
 * an advisory finding with the same key takes a place in that count.
 */
function ratchetPreExisting(
  baseFindings: readonly ArchitectureEngineViolation[],
  candidateFindings: readonly ArchitectureEngineViolation[]
): ArchitectureEngineViolation[] {
  const debt = new Map<string, { places: number; blocking: number }>();
  for (const violation of baseFindings) {
    if (!RATCHETED_RULES.test(violation.ruleId)) continue;
    const key = ratchetKey(violation);
    const left = debt.get(key) ?? { places: 0, blocking: 0 };
    left.places += 1;
    if (isBlocking(violation)) left.blocking += 1;
    debt.set(key, left);
  }
  return candidateFindings.map((violation) => {
    const left = debt.get(ratchetKey(violation));
    if (!left || left.places === 0) return violation;
    left.places -= 1;
    if (!isBlocking(violation) || left.blocking === 0) return violation;
    left.blocking -= 1;
    return { ...violation, preExisting: true, failsStrict: false, severity: 'warning' };
  });
}

/**
 * Why this change cannot be judged. Facts that are unavailable prove nothing: every reason
 * blocks. A partial tree is judged as ark-check judges it, so a reason that the base tree has
 * too is not the work of this change; only a file that the change writes must always parse.
 */
function missingEvidence(
  base: AnalysisSummary,
  candidate: AnalysisSummary,
  written: ReadonlyMap<string, unknown>
): ArchitectureEngineViolation[] {
  const unavailable = [base, candidate].find(({ completeness }) => completeness === 'unavailable');
  const known = unavailable ? [] : base.completenessReasons.map((reason) => stableSerialize(reason));
  const added = (unavailable ?? candidate).completenessReasons.filter((reason) => {
    const index = known.indexOf(stableSerialize(reason));
    if (index < 0) return true;
    known.splice(index, 1);
    return reason.code === 'PARSE_FAILURE' && written.has(reason.file ?? '');
  });
  return added.map(({ code, file, message }) => ({
    ruleId: code,
    file: file ?? '<change-set>',
    line: 1,
    message,
  }));
}

/**
 * CONFIG_UNCLASSIFIED_FILES is about the whole tree. A change answers for it only when it
 * writes a file that no layer pattern names. A `layers[].exclude` folder is a declared
 * hole: ark-check reports it, and neither write path denies it.
 */
function writesUnclaimedFile(
  config: AnalysisContract['config'],
  changes: readonly PreparedChangeFile[],
  candidateByPath: ReadonlyMap<string, unknown>
): boolean {
  const layers = config.layers.map((layer) => ({ ...layer, exclude: [] }));
  return changes.some(
    ({ path, operation }) =>
      operation !== 'delete' &&
      candidateByPath.has(path) &&
      !classificationAccountsForPath(path, layers)
  );
}

type AnalysisSummary = Pick<ResolvedAnalysisResult, 'completeness' | 'completenessReasons'> & {
  ir: Pick<ResolvedAnalysisResult['ir'], 'edges' | 'violations' | 'warnings'>;
};

/**
 * What the verdict reads from one analysis: completeness, the findings, and the edges when
 * a change map asks for convergence. The rest of the IR is released early.
 */
function analysisSummary(
  { completeness, completenessReasons, ir }: ResolvedAnalysisResult,
  keepEdges: boolean
): AnalysisSummary {
  return {
    completeness,
    completenessReasons,
    ir: { edges: keepEdges ? ir.edges : [], violations: ir.violations, warnings: ir.warnings },
  };
}

/**
 * Validate that the supplied candidate is exactly the declared in-memory
 * overlay, then return its canonical resolved verdict. No project file is read
 * or written here.
 */
export function preflightResolvedChange(
  input: PreflightResolvedChangeInput
): ResolvedChangePreflightResult {
  return preflightCanonicalChange(
    input,
    loadResolvedCandidateFacts(input.baseFacts),
    loadResolvedCandidateFacts(input.candidateFacts)
  );
}

/**
 * Preflight over facts that are already canonical (validated once). Loading
 * canonical facts again is an identity, so this skips the re-validation copies
 * the analysis would otherwise make of both whole-project fact sets.
 */
export function preflightCanonicalChange(
  input: PreflightResolvedChangeInput,
  baseFacts: ResolvedCandidateFacts,
  candidateFacts: ResolvedCandidateFacts
): ResolvedChangePreflightResult {
  // Each summary releases its full IR before the next analysis runs (two whole-project
  // IRs were live at once). The candidate goes first: the base needs its layer rules only
  // when the candidate has a layer finding that can be old debt.
  const { contract } = input;
  const keepEdges = input.changeMap !== undefined;
  const candidate = analysisSummary(
    analyzeCanonicalResolvedProject({
      ...(input.candidateAnalysisInputs ?? {}),
      contract,
      facts: candidateFacts,
    }),
    keepEdges
  );
  const baseContract = [...candidate.ir.violations, ...candidate.ir.warnings].some(
    (violation) =>
      violation.toLayer !== undefined &&
      isBlocking(violation) &&
      RATCHETED_RULES.test(violation.ruleId)
  )
    ? contract
    : { ...contract, config: { ...contract.config, rules: [] } };
  const base = analysisSummary(
    analyzeCanonicalResolvedProject({
      ...(input.baseAnalysisInputs ?? {}),
      contract: baseContract,
      facts: baseFacts,
    }),
    keepEdges
  );
  const baseByPath = new Map(baseFacts.files.map((file) => [file.path, file] as const));
  const candidateByPath = new Map(
    candidateFacts.files.map((file) => [file.path, file] as const)
  );
  const inputViolations = identityViolations(baseFacts, candidateFacts);
  const declared = new Map<string, AnalysisFileChange>();
  const changes: PreparedChangeFile[] = [];

  for (const change of input.changes) {
    const path = canonicalProjectPath(change.path);
    if (!path) {
      inputViolations.push({
        ruleId: 'INVALID_CHANGE_PATH',
        file: '<change-set>',
        line: 1,
        message: 'Every change requires a canonical project-relative path.',
      });
      continue;
    }
    if (declared.has(path)) {
      inputViolations.push({
        ruleId: 'DUPLICATE_CHANGE_PATH',
        file: path,
        line: 1,
        message: `The atomic change set contains more than one operation for ${path}.`,
      });
      continue;
    }
    declared.set(path, change);
    const before = baseByPath.get(path);
    const after = candidateByPath.get(path);
    if ('delete' in change && change.delete) {
      // The facts list a file under its real path, never under a link to it.
      if (!before && (change as { link?: boolean }).link !== true) {
        inputViolations.push({
          ruleId: 'DELETE_TARGET_MISSING',
          file: path,
          line: 1,
          message: `Cannot delete ${path} because it is not present in the supplied base facts.`,
        });
      }
      if (after) {
        inputViolations.push({
          ruleId: 'CANDIDATE_DELETE_NOT_APPLIED',
          file: path,
          line: 1,
          message: `Candidate facts still contain deleted file ${path}.`,
        });
      }
    } else {
      const content = 'content' in change ? change.content : '';
      const expectedHash = deterministicHash(content);
      if (!after) {
        inputViolations.push({
          ruleId: 'CANDIDATE_CHANGE_MISSING',
          file: path,
          line: 1,
          message: `Candidate facts do not contain changed file ${path}.`,
        });
      } else if (after.contentHash !== expectedHash) {
        inputViolations.push({
          ruleId: 'CANDIDATE_CONTENT_HASH_MISMATCH',
          file: path,
          line: 1,
          expectedContentHash: expectedHash,
          candidateContentHash: after.contentHash,
          message: `Candidate facts for ${path} do not match the declared content.`,
        });
      }
    }
    changes.push(preparedChange(change, path, baseByPath, candidateByPath));
  }

  if (input.changes.length === 0) {
    inputViolations.push({
      ruleId: 'CHANGE_SET_EMPTY',
      file: '<change-set>',
      line: 1,
      message: 'Atomic preflight requires at least one create, update, or delete.',
    });
  }

  for (const path of new Set([...baseByPath.keys(), ...candidateByPath.keys()])) {
    if (declared.has(path)) continue;
    const before = baseByPath.get(path);
    const after = candidateByPath.get(path);
    if (before && after && stableSerialize(before) === stableSerialize(after)) continue;
    inputViolations.push({
      ruleId: 'UNDECLARED_CANDIDATE_CHANGE',
      file: path,
      line: 1,
      message: `Candidate facts change ${path}, but the atomic change set does not declare it.`,
    });
  }

  const convergence = input.changeMap
    ? analyzeArchitectureConvergence({
        changeMap: input.changeMap,
        changes,
        baseDependencies: resolvedEdgeDependencies(base.ir.edges),
        candidateDependencies: resolvedEdgeDependencies(candidate.ir.edges),
      })
    : undefined;
  const candidateViolations = ratchetPreExisting(base.ir.violations, candidate.ir.violations);
  const ownsUnclassified = writesUnclaimedFile(contract.config, changes, candidateByPath);
  const candidateWarnings = ratchetPreExisting(base.ir.warnings, candidate.ir.warnings).map((warning) =>
    warning.ruleId === 'CONFIG_UNCLASSIFIED_FILES' && !ownsUnclassified
      ? { ...warning, failsStrict: false }
      : warning
  );
  const violations = [
    ...missingEvidence(base, candidate, declared),
    ...inputViolations,
    ...candidateViolations,
  ].map((violation) => ({
    ...violation,
    nextAction: deterministicNextAction(violation),
  }));
  // Match CLI/library merge: failsStrict:false type-only placement debt does not block.
  const blockingViolations = violations.filter(isBlocking);

  return {
    schemaVersion: '1.0',
    mode: 'resolved-candidate-facts',
    valid:
      base.completeness !== 'unavailable' &&
      candidate.completeness !== 'unavailable' &&
      !candidateWarnings.some(isBlocking) &&
      blockingViolations.length === 0 &&
      (convergence?.structurallyConverged ?? true),
    readOnly: true,
    policyHash: input.contract.policyHash,
    resolverIdentity: candidateFacts.resolverIdentity,
    compilerIdentity: candidateFacts.compilerIdentity,
    compilerOptionsHash: candidateFacts.compilerOptionsHash,
    tsconfigHash: candidateFacts.tsconfigHash,
    baseCompilerOptionsHash: baseFacts.compilerOptionsHash,
    candidateCompilerOptionsHash: candidateFacts.compilerOptionsHash,
    baseTsconfigHash: baseFacts.tsconfigHash,
    candidateTsconfigHash: candidateFacts.tsconfigHash,
    evidenceRequirementsHash: candidateFacts.evidenceRequirementsHash,
    baseFactsHash: baseFacts.factsHash,
    candidateFactsHash: candidateFacts.factsHash,
    baseTreeHash: baseFacts.candidateTreeHash,
    candidateTreeHash: candidateFacts.candidateTreeHash,
    baseCompleteness: base.completeness,
    candidateCompleteness: candidate.completeness,
    baseCompletenessReasons: base.completenessReasons,
    candidateCompletenessReasons: candidate.completenessReasons,
    ...(input.changeMap ? { changeMapHash: input.changeMap.hash } : {}),
    ...(convergence ? { convergence } : {}),
    changes: changes.sort((left, right) =>
      left.path < right.path ? -1 : left.path > right.path ? 1 : 0
    ),
    violations,
    warnings: candidateWarnings,
  };
}
