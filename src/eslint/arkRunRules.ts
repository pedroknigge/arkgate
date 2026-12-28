/**
 * ArkRun ESLint envelope: import + `new` of the same sensors as ark-check.
 * Missing-root and undeclared-* need project-wide / declaration facts — CLI/MCP only.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  extractArkRunKernelCallsFromSource,
  extractArkRunManagedNewsFromSource,
  forEachArkRunValueImportClause,
  isArkRunKernelModuleSpecifier,
} from '../domain/arkRunFacts';
import { extractClassShapesFromSource } from '../domain/arkRuleSensors';
import {
  ARKRUN_EDITOR_SENSOR_IDS,
  evaluateArkRunEditorSensors,
  type ArkRunEditorSensorId,
  type ArkRunSensorFinding,
} from '../domain/arkRunSensors';
import type { AdapterViolationInput } from '../domain/adapterContract';
import type { ArkConfig, ArkConfigArkRun } from '../domain/configTypes';
import { globToRegExp, layerForRelativePath } from '../domain/layerMatch';
import type {
  ResolvedArkRunCompositionRootHitFact,
  ResolvedDependencyFact,
  ResolvedDependencyKind,
} from '../domain/resolvedCandidateFactsTypes';
import { moduleSourceListeners } from './astHelpers';
import type { LintTarget } from './contractLoad';
import { fileStamp } from './fileLookup';
import { projectTypeScript } from './typescriptHost';
import {
  editorSourceText,
  type ArkRule,
  type AstNode,
  type RuleContext,
  type RuleListener,
} from './ruleSupport';

export type ArkRunEslintHelpers = {
  lintTarget: (context: RuleContext) => LintTarget;
  resolveImportSpecifier: (
    fromFile: string,
    specifier: string,
    projectRoot?: string | null
  ) => string | null;
  isLocallyBound: (context: RuleContext, node: AstNode, name: string) => boolean;
  reportAdapterDiagnostic: (
    context: RuleContext,
    node: AstNode,
    messageId: string,
    violation: AdapterViolationInput,
    data?: Record<string, unknown>
  ) => unknown;
};

type EditorFile = {
  extra: ArkConfigArkRun;
  config: ArkConfig;
  configPath: string;
  root: string;
  absFile: string;
  relFile: string;
  fromLayer: string;
};

function readUtf8(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** Class names per import target: many linted files import the same modules. */
const classNamesByFile = new Map<string, { stamp: string; names: string[] }>();
const CLASS_NAMES_CACHE_CAP = 4096;

function classNamesOnDisk(relTarget: string, targetAbs: string): string[] {
  const stamp = fileStamp(targetAbs);
  if (stamp === null) return [];
  const cached = classNamesByFile.get(targetAbs);
  if (cached?.stamp === stamp) return cached.names;
  const content = readUtf8(targetAbs);
  if (content === null) return [];
  const names = extractClassShapesFromSource(relTarget, content).map((shape) => shape.className);
  if (classNamesByFile.size >= CLASS_NAMES_CACHE_CAP) classNamesByFile.clear();
  classNamesByFile.set(targetAbs, { stamp, names });
  return names;
}

function loadEditorFile(helpers: ArkRunEslintHelpers, context: RuleContext): EditorFile | null {
  const { file } = helpers.lintTarget(context);
  if (!file?.config.arkRun || !file.layer) return null;
  const { config, configPath, root, absFile, relFile, layer } = file;
  return {
    extra: file.config.arkRun,
    config,
    configPath,
    root,
    absFile,
    relFile,
    fromLayer: layer.name,
  };
}

function compositionRootHitsForFile(
  { extra, relFile, configPath }: EditorFile,
  content: string
): ResolvedArkRunCompositionRootHitFact[] {
  // `kernelRoots` is the preferred name; `compositionRoots` stays an alias.
  const matched = (extra.kernelRoots ?? extra.compositionRoots).filter((pattern) => {
    try {
      return globToRegExp(pattern).test(relFile);
    } catch {
      return false;
    }
  });
  if (matched.length === 0) return [];
  const hasKernelFactory = extractArkRunKernelCallsFromSource(relFile, content, {
    ts: projectTypeScript(configPath),
  }).some((call) => call.kind === 'factory');
  return matched.map((matchedRoot) => ({ file: relFile, matchedRoot, hasKernelFactory }));
}

function admittedTypeNamesForEditor(
  helpers: ArkRunEslintHelpers,
  file: EditorFile,
  content: string
): Set<string> {
  const admitted = new Set(
    extractClassShapesFromSource(file.relFile, content).map((shape) => shape.className)
  );
  const collect = (_clause: string, specifier: string) => {
    if (isArkRunKernelModuleSpecifier(specifier)) return;
    const targetAbs = helpers.resolveImportSpecifier(file.absFile, specifier, file.root);
    if (!targetAbs) return;
    const relTarget = path.relative(file.root, targetAbs).split(path.sep).join('/');
    if (relTarget.startsWith('..')) return;
    for (const name of classNamesOnDisk(relTarget, targetAbs)) admitted.add(name);
  };
  const ts = projectTypeScript(file.configPath);
  forEachArkRunValueImportClause(content, collect, { ts, file: file.relFile });
  return admitted;
}

function reportFinding(
  helpers: ArkRunEslintHelpers,
  context: RuleContext,
  node: AstNode,
  messageId: string,
  finding: ArkRunSensorFinding,
  data: Record<string, unknown>
): void {
  helpers.reportAdapterDiagnostic(
    context,
    node,
    messageId,
    {
      ruleId: finding.ruleId,
      file: finding.file,
      fromLayer: finding.fromLayer,
      target: finding.target,
      message: finding.message,
      line: finding.line,
      severity: finding.severity,
      failsStrict: finding.failsStrict,
      nextAction: finding.nextAction,
    },
    data
  );
}

function constructedTypeName(node: AstNode): string | undefined {
  const callee = node.callee;
  if (callee?.type === 'Identifier' && callee.name && /^[A-Z]/.test(callee.name)) {
    return callee.name;
  }
  const property = callee?.property?.name;
  if (property && /^[A-Z]/.test(property) && callee?.computed !== true) return property;
  return undefined;
}

function importListeners(
  helpers: ArkRunEslintHelpers,
  context: RuleContext,
  file: EditorFile,
  sensor: ArkRunEditorSensorId,
  messageId: string
): RuleListener {
  const check = (
    node: AstNode,
    specifier: unknown,
    typeOnly: boolean,
    kind: ResolvedDependencyKind
  ) => {
    if (typeof specifier !== 'string' || specifier.length === 0) return;
    const line = node.loc?.start?.line ?? 1;
    const dependency: ResolvedDependencyFact = {
      from: file.relFile,
      specifier,
      kind,
      typeOnly,
      line,
      resolution: 'resolved-external',
    };
    const { findings } = evaluateArkRunEditorSensors({
      arkRun: file.extra,
      layers: file.config.layers,
      kernelCalls: [],
      managedNews: [],
      compositionRootHits: [],
      declarations: [],
      dependencies: [dependency],
      layerForFile: (pathValue) =>
        pathValue === file.relFile
          ? file.fromLayer
          : layerForRelativePath(pathValue, file.config.layers),
    });
    for (const finding of findings) {
      if (finding.sensor !== sensor) continue;
      reportFinding(helpers, context, node, messageId, finding, {
        fromLayer: finding.fromLayer ?? file.fromLayer,
        specifier,
        target: finding.target ?? specifier,
      });
    }
  };

  return moduleSourceListeners(context, check, helpers.isLocallyBound);
}

function directNewFindings(
  helpers: ArkRunEslintHelpers,
  context: RuleContext,
  file: EditorFile
): ArkRunSensorFinding[] {
  // Findings come from the buffer ESLint is linting (unsaved edits, --stdin), not disk.
  const content = editorSourceText(context) ?? readUtf8(file.absFile) ?? '';
  const admitted = admittedTypeNamesForEditor(helpers, file, content);
  const managedNews = extractArkRunManagedNewsFromSource(file.relFile, content, admitted, {
    ts: projectTypeScript(file.configPath),
  });
  const { findings } = evaluateArkRunEditorSensors({
    arkRun: file.extra,
    layers: file.config.layers,
    kernelCalls: [], // read by the emit / handle / depend sensors only, which stay CLI-side
    managedNews,
    compositionRootHits: compositionRootHitsForFile(file, content),
    declarations: [],
    dependencies: [],
    layerForFile: (pathValue) =>
      pathValue === file.relFile
        ? file.fromLayer
        : layerForRelativePath(pathValue, file.config.layers),
  });
  return findings.filter((item) => item.sensor === 'arkrun-direct-new');
}

function directNewListener(
  helpers: ArkRunEslintHelpers,
  context: RuleContext,
  file: EditorFile
): RuleListener {
  // Admission reads every import target, so only a file that constructs a type pays for it.
  let findings: ArkRunSensorFinding[] | undefined;
  return {
    NewExpression(node) {
      const typeName = constructedTypeName(node);
      if (!typeName) return;
      findings ??= directNewFindings(helpers, context, file);
      const line = node.loc?.start?.line;
      const finding = findings.find(
        (item) => item.target === typeName && (line === undefined || item.line === line)
      );
      if (!finding) return;
      reportFinding(helpers, context, node, 'directNew', finding, {
        fromLayer: finding.fromLayer ?? file.fromLayer,
        typeName,
        target: finding.target ?? typeName,
      });
    },
  };
}

export function createArkRunEslintRules(helpers: ArkRunEslintHelpers): {
  noArkRunKernelInDomain: ArkRule;
  noArkRunDirectNew: ArkRule;
  noArkRunTransportBypass: ArkRule;
} {
  const createImportRule = (
    sensor: (typeof ARKRUN_EDITOR_SENSOR_IDS)[number],
    description: string,
    messageId: string,
    message: string
  ): ArkRule => ({
    meta: {
      type: 'problem',
      docs: { description },
      messages: { [messageId]: message },
      schema: [],
    },
    create(context) {
      const file = loadEditorFile(helpers, context);
      if (!file) return {} as RuleListener;
      return importListeners(helpers, context, file, sensor, messageId);
    },
  });

  return {
    noArkRunKernelInDomain: createImportRule(
      'arkrun-kernel-in-domain',
      'Disallow Domain-role imports of arkgate/runtime when arkRun is on (same sensor as ark-check).',
      'kernelInDomain',
      '{{fromLayer}} must not import kernel module "{{specifier}}".'
    ),
    noArkRunTransportBypass: createImportRule(
      'arkrun-transport-bypass',
      'Disallow homemade broker/queue/emitter imports in arkRun managed layers (same sensor as ark-check).',
      'transportBypass',
      '{{fromLayer}} must not import broker/queue/emitter "{{specifier}}"; use the ArkRun kernel transport.'
    ),
    noArkRunDirectNew: {
      meta: {
        type: 'problem',
        docs: {
          description:
            'Disallow `new` of ArkRun-admitted types outside a composition-root factory (editor-buffer `new` envelope; on-disk import targets).',
        },
        messages: {
          directNew:
            '{{fromLayer}} must not construct {{typeName}} with new outside an ArkRun composition-root factory.',
        },
        schema: [],
      },
      create(context) {
        const file = loadEditorFile(helpers, context);
        if (!file?.extra.managedLayers.includes(file.fromLayer)) return {} as RuleListener;
        return directNewListener(helpers, context, file);
      },
    },
  };
}
