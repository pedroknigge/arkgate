/** Fail-closed completeness evidence for one proposed source snippet. */
import fs from 'node:fs';
import path from 'node:path';
import { layerForRelativePath } from '../ark-layer-match.mjs';
import { ANALYSIS_COMPLETENESS } from './analysis-completeness.mjs';
import { extractSemanticDependencies } from './analysis-engine.mjs';
import { evaluateArkRunEditorSensorsFromSource } from './ark-run-sensors.mjs';
import {
  extractArkRunImportedConstructorNamesFromSource,
  extractArkRunProjectConstructionsFromSource,
  extractArkRunValueImportDependenciesFromSource,
} from './ark-run-facts.mjs';
import { evaluateArkOrderEditorSensors } from './ark-order-sensors.mjs';
import {
  buildArkRuleFileHints,
  evaluateArkRuleSensors,
  extractClassShapesFromSource,
} from './arkrules-sensors.mjs';
import { getDiagnosticCatalogEntry } from './diagnostic-catalog.mjs';
import { demoteExtraPlaneTeethUnderClassificationFloor } from './extra-merge-teeth.mjs';

/** Hook-only guidance: a hook deny is already the verdict for that write. */
const HOOK_DENY_PREPARE_CHANGE_NOTE = 'Do not call ark_prepare_change from a hook deny.';

function surfaceNote(context) {
  return context?.surface === 'hook' ? ` ${HOOK_DENY_PREPARE_CHANGE_NOTE}` : '';
}

function lexicalEvidenceIncompleteMessage(file, context) {
  const entry = getDiagnosticCatalogEntry('LEXICAL_EVIDENCE_INCOMPLETE');
  const text = [entry?.why, entry?.fix].filter(Boolean).join(' ');
  return {
    code: 'LEXICAL_EVIDENCE_INCOMPLETE',
    message:
      (text ||
        'This check only saw one file, so it cannot fully prove how the import resolves. The result is provisional — `ark-check` on the project is the authority. For a complete verdict, run `npx arkgate-check --root . --config ark.config.json` (or ark_prepare_change over MCP with the full candidate batch).') +
      surfaceNote(context),
    ...(file ? { file } : {}),
  };
}

/** Imports that no resolver could judge because the project's own tsconfig is not readable. */
function unjudgedImportReasons(context) {
  return (context.resolveImportTarget?.unjudged?.() ?? []).map(({ specifier, code, message, file }) => ({
    code,
    message: `Import "${specifier}" was not judged: ${message}`,
    ...(file ? { file } : {}),
  }));
}

export function flattenTsParseDiagnostics(ts, diagnostics, sourceFile) {
  if (!Array.isArray(diagnostics) || !ts) return [];
  return diagnostics.map((diagnostic) => {
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
    let line = 1;
    let column = 1;
    if (typeof diagnostic.start === 'number' && sourceFile?.getLineAndCharacterOfPosition) {
      const pos = sourceFile.getLineAndCharacterOfPosition(diagnostic.start);
      line = (pos.line ?? 0) + 1;
      column = (pos.character ?? 0) + 1;
    }
    return {
      line,
      column,
      message: String(message || '').trim() || 'parse error',
      code: diagnostic.code,
    };
  });
}

function finding(ruleId, message, file, nextAction) {
  return {
    ruleId,
    code: ruleId,
    message,
    ...(file ? { file, filePath: file } : {}),
    nextAction,
  };
}

/** Files that a search in the import tree may read; a larger tree keeps the finding. */
const MAX_COMPONENT_FILES = 2000;

/** The proposed source parsed one time, with the import facts that ark-check collects. */
function parseSnippet(ts, source, context) {
  if (typeof ts?.createSourceFile !== 'function') return {};
  try {
    const sourceFile = ts.createSourceFile(
      context.filePath || 'generated.ts',
      source,
      ts.ScriptTarget.Latest,
      true
    );
    if (!context.arkRun && !context.arkOrder) return { sourceFile };
    const from = context.relFile || context.filePath;
    const dependencies = extractSemanticDependencies(ts, sourceFile).map(
      ({ specifier, kind, typeOnly, line }) => ({
        from,
        specifier,
        kind,
        typeOnly,
        line,
        resolution: 'resolved-external',
      })
    );
    return { sourceFile, dependencies };
  } catch {
    return {};
  }
}

function classNamesIn(file, readSource, ts) {
  if (!TS_CLASS_SHAPE_FILE.test(file)) return [];
  try {
    return extractClassShapesFromSource(file, readSource(), { ts }).map((shape) => shape.className);
  } catch {
    return [];
  }
}

/**
 * Of the `wanted` type names, the ones that a class has in the modules behind `starts`: what a
 * namespace barrel, an object barrel or a default re-export gives. A larger tree keeps all.
 */
function classNamesBehind(starts, wanted, targetOf, root, ts) {
  const missing = new Set(wanted);
  const files = new Set(starts);
  for (const file of files) {
    if (missing.size === 0 || files.size > MAX_COMPONENT_FILES) break;
    let text;
    try {
      text = fs.readFileSync(path.join(root, file), 'utf8');
    } catch {
      continue;
    }
    if ([...missing].some((name) => text.includes(name))) {
      for (const name of classNamesIn(file, () => text, ts)) missing.delete(name);
    }
    for (const { specifier, typeOnly } of extractArkRunValueImportDependenciesFromSource(file, text)) {
      const target = typeOnly ? undefined : targetOf(specifier, path.join(root, file));
      if (target) files.add(target);
    }
  }
  return files.size > MAX_COMPONENT_FILES ? wanted : wanted.filter((name) => !missing.has(name));
}

/**
 * What `new` can build a project class with: the names, and the scope that tells the same name
 * of another class. Empty when no resolver can tell.
 */
function constructorEvidence(source, context, { dependencies }, ts) {
  const { root, resolveImportTarget, filePath } = context;
  if (!dependencies || typeof resolveImportTarget !== 'function' || typeof root !== 'string') {
    return {};
  }
  if (!/\bnew\s/.test(source)) return { admittedConstructors: [] };
  // The resolver also gives a path for a package name: only a file of the project counts.
  const hitOf = (specifier, importer = filePath) => {
    const hit = resolveImportTarget(specifier, importer, filePath);
    const inProject =
      hit?.relPath &&
      (hit.unbuilt || specifier.startsWith('.') || fs.existsSync(path.join(root, hit.relPath)));
    return inProject ? hit : undefined;
  };
  const targetOf = (specifier, importer) => {
    const hit = hitOf(specifier, importer);
    return hit?.unbuilt ? undefined : hit?.relPath;
  };
  const file = context.relFile || filePath || '';
  const own = classNamesIn(file, () => source, ts);
  const constructionScope = {
    // A package that is not installed yet: ark-check decides it, with all classes of the project.
    isExternalModule: (specifier) => hitOf(specifier) === undefined,
    isOwnType: (name) => own.includes(name),
  };
  const names = [
    ...own,
    ...extractArkRunImportedConstructorNamesFromSource(source, { ts, file: filePath }, hitOf),
  ];
  const targets = dependencies.flatMap(({ specifier, typeOnly }) =>
    typeOnly || !specifier ? [] : (targetOf(specifier) ?? [])
  );
  for (const target of targets) {
    names.push(...classNamesIn(target, () => fs.readFileSync(path.join(root, target), 'utf8'), ts));
  }
  const wanted = extractArkRunProjectConstructionsFromSource(file, source, constructionScope, {
    ts,
  }).filter((name) => !names.includes(name));
  names.push(...classNamesBehind(targets, wanted, targetOf, root, ts));
  return { admittedConstructors: names, constructionScope };
}

function arkRunSnippetViolations(source, context = {}, parsed = {}, ts = null) {
  const extra = context.arkRun;
  const layers = context.layers;
  const file = context.relFile || context.filePath;
  if (!extra || !Array.isArray(layers) || typeof file !== 'string' || file.length === 0) {
    return [];
  }
  const layerForFile = (pathValue) => {
    if (pathValue === file && typeof context.layer === 'string') return context.layer;
    return layerForRelativePath(pathValue, layers);
  };
  const { findings } = evaluateArkRunEditorSensorsFromSource({
    arkRun: extra,
    layers,
    file,
    source,
    layerForFile,
    classification: context.classification,
    ts,
    dependencies: parsed.dependencies,
    ...constructorEvidence(source, context, parsed, ts),
  });
  return findings
    .filter((finding) => finding.failsStrict)
    .map((finding) => ({
      ruleId: finding.ruleId,
      code: finding.ruleId,
      message: finding.message,
      file: finding.file,
      line: finding.line,
      fromLayer: finding.fromLayer,
      target: finding.target,
      nextAction: finding.nextAction,
      failsStrict: true,
      severity: 'error',
    }));
}

const TS_CLASS_SHAPE_FILE = /\.(tsx?|mts|cts)$/i;

/**
 * File-local ArkRules structure sensors on the proposed source — the same sensors,
 * class-shape extraction, and per-file hints ark-check runs, pinned to this one file.
 * Only enforced (failsStrict) findings block; advisory rules stay CI/doctor warnings.
 */
function arkRulesSnippetViolations(source, context = {}, ts = null) {
  const arkRules = context.arkRules;
  const file = context.relFile;
  if (!arkRules || !(arkRules.structure?.length > 0) || typeof file !== 'string' || !file) {
    return [];
  }
  const layers = Array.isArray(context.layers) ? context.layers : [];
  const layerForFile = (pathValue) =>
    pathValue === file && typeof context.layer === 'string'
      ? context.layer
      : layerForRelativePath(pathValue, layers);
  let classShapes = [];
  if (TS_CLASS_SHAPE_FILE.test(file)) {
    try {
      classShapes = extractClassShapesFromSource(file, source, ts ? { ts } : undefined);
    } catch {
      // Same as the CI resolver: shape extraction never fails the run.
      classShapes = [];
    }
  }
  const findings = evaluateArkRuleSensors({
    arkRules,
    classShapes,
    files: [file],
    layerForFile,
    fileHints: buildArkRuleFileHints({ [file]: source }),
  });
  // Same classification floor ark-check applies before merge (teeth only on a classified tree).
  return demoteExtraPlaneTeethUnderClassificationFloor(findings, context.classification ?? {})
    .filter((finding) => finding.failsStrict)
    .map((finding) => ({
      ...finding,
      nextAction:
        getDiagnosticCatalogEntry('ARKRULE_STRUCTURE')?.fix ??
        'Fix the ArkRules structure finding in this file, then retry the write.',
      failsStrict: true,
      severity: 'error',
    }));
}

/** ArkOrder editor sensors (generic update, kernel-in-domain, ξ writes) on one source. */
function arkOrderSnippetViolations(source, context = {}, ts = null, parsed = {}) {
  const arkOrder = context.arkOrder;
  const file = context.relFile;
  if (!arkOrder || typeof file !== 'string' || !file) return [];
  const layers = Array.isArray(context.layers) ? context.layers : [];
  const fromLayer =
    typeof context.layer === 'string' ? context.layer : layerForRelativePath(file, layers);
  const layerMeta = layers.find((layer) => layer?.name === fromLayer);
  return evaluateArkOrderEditorSensors({
    arkOrder,
    file,
    source,
    fromLayer,
    intentPrefixes: layerMeta?.intentPrefixes ?? [],
    ...(context.classification ? { classification: context.classification } : {}),
    ...(ts ? { ts, ...parsed } : {}),
  })
    .filter((finding) => finding.failsStrict)
    .map((finding) => ({
      ruleId: finding.ruleId,
      code: finding.ruleId,
      message: finding.message,
      file: finding.file,
      line: finding.line,
      ...(finding.fromLayer ? { fromLayer: finding.fromLayer } : {}),
      ...(finding.target ? { target: finding.target } : {}),
      nextAction: finding.nextAction,
      failsStrict: true,
      severity: 'error',
    }));
}

/**
 * The write gate could not load part of its own contract (e.g. a referenced ArkRules
 * file is missing). CI fails closed on the same input, so the write path does too.
 */
function contractLoadViolations(context = {}) {
  const errors = Array.isArray(context.contractErrors) ? context.contractErrors : [];
  return errors.map((error) => ({
    ruleId: 'WRITE_GATE_UNAVAILABLE',
    code: 'WRITE_GATE_UNAVAILABLE',
    message: `Invalid Effective Contract: ${
      typeof error === 'string' ? error : `${error?.path ?? ''}: ${error?.message ?? ''}`.trim()
    }`,
    ...(context.relFile ? { file: context.relFile } : {}),
    nextAction:
      getDiagnosticCatalogEntry('WRITE_GATE_UNAVAILABLE')?.fix ??
      'Fix the ArkRules reference in ark.config.json, then retry the write.',
    failsStrict: true,
    severity: 'error',
  }));
}

/**
 * Extras (ArkRules structure + ArkOrder) run only on files CI would scan. A file
 * outside include / excluded is never judged by these planes in CI either.
 */
function extraPlaneSnippetViolations(source, context = {}, ts = null, parsed = {}) {
  if (context.inScope === false) return [];
  return [
    ...contractLoadViolations(context),
    ...arkRulesSnippetViolations(source, context, ts),
    ...arkOrderSnippetViolations(source, context, ts, parsed),
  ];
}

/**
 * True when the proposed imports leave the file in the cycle that the tree already has, with the
 * same members: then ark-check has no new finding. `importsAfter` holds the targets that the
 * proposed source imports; the other files are read from disk.
 */
function keepsCycleMembers(ts, context, self, importsAfter) {
  const importsOnDisk = (file) => {
    const absolute = path.join(context.root, file);
    try {
      const text = fs.readFileSync(absolute, 'utf8');
      const parsed = ts.createSourceFile(absolute, text, ts.ScriptTarget.Latest, true);
      return extractSemanticDependencies(ts, parsed)
        .filter(({ typeOnly, specifier }) => !typeOnly && specifier)
        .map(({ specifier }) => context.resolveImportTarget(specifier, absolute, context.filePath)?.relPath)
        .filter((target) => target && context.isScanned?.(target) !== false);
    } catch {
      return [];
    }
  };
  const importsBefore = importsOnDisk(self);
  const importers = new Map();
  const edges = new Map([[self, []]]);
  const queue = [...importsBefore, ...importsAfter];
  for (let index = 0; index < queue.length; index += 1) {
    const file = queue[index];
    if (edges.has(file)) continue;
    if (edges.size > MAX_COMPONENT_FILES) return false;
    edges.set(file, importsOnDisk(file));
    for (const target of edges.get(file)) {
      importers.set(target, [...(importers.get(target) ?? []), file]);
      queue.push(target);
    }
  }
  const closure = (starts, next) => {
    const seen = new Set(starts);
    for (const file of seen) for (const target of next(file) ?? []) seen.add(target);
    return seen;
  };
  const leadsBack = closure([self], (file) => importers.get(file));
  const membersFrom = (starts) =>
    [...closure(starts, (file) => edges.get(file))].filter((file) => leadsBack.has(file)).sort().join('\n');
  return membersFrom(importsBefore) === membersFrom(importsAfter);
}

/**
 * Immediate 2-hop value cycle check (A -> B -> A) for single-file write hooks and prepare_write.
 * Inspects only the direct resolved targets of `parsed` (typically 1–5 files). Like the graph of
 * ark-check, it holds scanned files only: a cycle through a generated or excluded file is none.
 */
function detectImmediateCycleViolations(ts, parsed, context = {}, existingViolations = []) {
  if (
    !ts ||
    !parsed ||
    typeof context.root !== 'string' ||
    typeof context.resolveImportTarget !== 'function' ||
    typeof context.relFile !== 'string' ||
    !context.relFile ||
    context.inScope === false
  ) {
    return [];
  }
  if (String(context.cyclePolicy ?? 'strict').toLowerCase() !== 'strict') return [];
  let deps;
  try {
    deps = extractSemanticDependencies(ts, parsed);
  } catch {
    return [];
  }
  const blockedTargets = new Set(
    existingViolations
      .filter((v) => (v.ruleId || v.code) === 'LAYER_IMPORT_VIOLATION')
      .flatMap((v) => [v.target, v.source].filter(Boolean))
  );
  const self = context.resolveImportTarget(context.filePath)?.relPath ?? context.relFile;
  const seenTargets = new Set();
  const out = [];
  let isOldCycle;
  for (const dep of deps ?? []) {
    if (dep.typeOnly || typeof dep.specifier !== 'string' || !dep.specifier) continue;
    if (blockedTargets.has(dep.specifier)) continue;
    const hit = context.resolveImportTarget(dep.specifier, context.filePath);
    const targetRel = hit?.relPath;
    if (!targetRel || targetRel === self || seenTargets.has(targetRel)) continue;
    if (blockedTargets.has(targetRel) || context.isScanned?.(targetRel) === false) continue;
    seenTargets.add(targetRel);
    const targetAbs = path.join(context.root, targetRel);
    let targetText;
    try {
      targetText = fs.readFileSync(targetAbs, 'utf8');
    } catch {
      continue;
    }
    try {
      const targetParsed = ts.createSourceFile(targetAbs, targetText, ts.ScriptTarget.Latest, true);
      const targetDeps = extractSemanticDependencies(ts, targetParsed);
      const importsBack = (targetDeps ?? []).some((tDep) => {
        if (tDep.typeOnly || typeof tDep.specifier !== 'string' || !tDep.specifier) return false;
        return (
          context.resolveImportTarget(tDep.specifier, targetAbs, context.filePath)?.relPath === self
        );
      });
      if (!importsBack) continue;
      isOldCycle ??= keepsCycleMembers(
        ts,
        context,
        self,
        deps
          .filter(({ typeOnly, specifier }) => !typeOnly && specifier)
          .map(({ specifier }) => context.resolveImportTarget(specifier, context.filePath)?.relPath)
          .filter((target) => target && context.isScanned?.(target) !== false)
      );
      if (isOldCycle) continue;
      const members = [context.relFile, targetRel].sort();
      out.push({
        ruleId: 'CIRCULAR_DEPENDENCY',
        code: 'CIRCULAR_DEPENDENCY',
        file: context.relFile,
        line: dep.line ?? 1,
        target: members.join(' → '),
        message: `Circular dependency among 2 files: ${members[0]} → ${members[1]} → ${members[0]}.`,
        nextAction:
          getDiagnosticCatalogEntry('CIRCULAR_DEPENDENCY')?.fix ??
          'Break the cycle: extract the shared code into a module both sides import, invert one edge behind a port/interface, or merge the files if they are really one unit.',
        failsStrict: true,
        severity: 'error',
      });
    } catch {
      /* ignore unreadable/unparseable target */
    }
  }
  return out;
}

export function validateSnippetAnalysis({ gate, ts, source, context = {} }) {
  const observed = gate.validate(source, context);
  const snippet = parseSnippet(ts, source, context);
  const arkRunViolations = arkRunSnippetViolations(source, context, snippet, ts);
  const extraViolations = extraPlaneSnippetViolations(source, context, ts, snippet);
  const base = {
    valid:
      Boolean(observed.lexicalValid ?? observed.valid) &&
      arkRunViolations.length === 0 &&
      extraViolations.length === 0,
    violations: [
      ...(Array.isArray(observed.violations) ? observed.violations : []),
      ...arkRunViolations,
      ...extraViolations,
    ],
  };
  const file = context.filePath;

  if (!ts || typeof ts.createSourceFile !== 'function') {
    return {
      mode: 'lexical-compatibility',
      valid: false,
      lexicalValid: false,
      completeness: ANALYSIS_COMPLETENESS.unavailable,
      completenessReasons: [
        {
          code: 'ANALYSIS_HOST_UNAVAILABLE',
          message: 'No API-compatible TypeScript host parsed the proposed source.',
          ...(file ? { file } : {}),
        },
      ],
      violations: [
        ...base.violations,
        finding(
          'ANALYSIS_HOST_UNAVAILABLE',
          'Analysis unavailable: no API-compatible TypeScript host parsed the proposed source.',
          file,
          'Restore ArkGate\'s TypeScript analysis host, then validate the complete source again.'
        ),
      ],
    };
  }

  try {
    const parsed = snippet.sourceFile;
    if (!Array.isArray(parsed?.parseDiagnostics)) throw new Error('parse diagnostics unavailable');
    const diagnosticCount = parsed.parseDiagnostics.length;
    if (diagnosticCount > 0) {
      const tsDiagnostics = flattenTsParseDiagnostics(ts, parsed.parseDiagnostics, parsed);
      const first = tsDiagnostics[0];
      const detail = first
        ? `line ${first.line}: ${first.message}`
        : `${diagnosticCount} parse diagnostic(s)`;
      return {
        mode: 'lexical-compatibility',
        valid: false,
        lexicalValid: false,
        completeness: ANALYSIS_COMPLETENESS.partial,
        completenessReasons: [
          {
            code: 'ANALYSIS_PARSE_INCOMPLETE',
            message: `The proposed source has ${diagnosticCount} parse diagnostic(s). ${detail}`,
            ...(file ? { file } : {}),
            line: first?.line,
            tsDiagnostics,
          },
        ],
        violations: [
          ...base.violations,
          {
            ...finding(
              'ANALYSIS_PARSE_INCOMPLETE',
              `Analysis partial: ${detail}`,
              file,
              'Incremental mid-edit parse errors are normal. Finish the source, then re-run `npx arkgate-check` (or the write hook).' +
                surfaceNote(context)
            ),
            line: first?.line ?? 1,
            column: first?.column ?? 1,
            evidence: { tsDiagnostics, diagnosticCount },
          },
        ],
      };
    }
    const cycleViolations = detectImmediateCycleViolations(ts, parsed, context, base.violations);
    const mergedViolations =
      cycleViolations.length > 0 ? [...base.violations, ...cycleViolations] : base.violations;
    const lexicalValid = base.valid && cycleViolations.length === 0;
    return {
      ...base,
      violations: mergedViolations,
      mode: 'lexical-compatibility',
      valid: false,
      lexicalValid,
      completeness: ANALYSIS_COMPLETENESS.partial,
      completenessReasons: [
        lexicalEvidenceIncompleteMessage(file, context),
        ...unjudgedImportReasons(context),
      ],
    };
  } catch {
    return {
      mode: 'lexical-compatibility',
      valid: false,
      lexicalValid: false,
      completeness: ANALYSIS_COMPLETENESS.unavailable,
      completenessReasons: [
        {
          code: 'ANALYSIS_HOST_UNAVAILABLE',
          message: 'The TypeScript host could not parse the proposed source.',
          ...(file ? { file } : {}),
        },
      ],
      violations: [
        ...base.violations,
        finding(
          'ANALYSIS_HOST_UNAVAILABLE',
          'Analysis unavailable: the TypeScript host could not parse the proposed source.',
          file,
          'Restore ArkGate\'s TypeScript analysis host, then validate the complete source again.'
        ),
      ],
    };
  }
}
