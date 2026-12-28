/**
 * ArkRules ESLint envelope: file-local structure sensors on the resolved Effective Contract.
 *
 * Runs the same pure Domain evaluators as ark-check (`extractClassShapesFromSource`,
 * `deriveArkRuleFileHints`, `evaluateArkRuleSensors`) on the editor buffer of the linted
 * file. Cross-file ArkRules signals stay CLI / preflight / CI only: invariant coverage and
 * invariant catalogs, empty-appliesTo, the structural-hint budget, and persistence hints that
 * need resolved import layers.
 */
import fs from 'node:fs';
import {
  deriveArkRuleFileHints,
  evaluateArkRuleSensors,
  extractClassShapesFromSource,
  type ClassShapeFact,
} from '../domain/arkRuleSensors';
import { globToRegExp, layerForRelativePath } from '../domain/layerMatch';
import { lintTarget } from './contractLoad';
import {
  editorSourceText,
  reportAdapterDiagnostic,
  type ArkRule,
  type AstNode,
  type RuleListener,
} from './ruleSupport';
import { projectTypeScript } from './typescriptHost';

/** Same cap as the CLI structural-hint preload (bin/lib/arkrule-file-hints.mjs). */
const MAX_HINT_BYTES = 256 * 1024;

function readUtf8(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function classShapesFor(
  relFile: string,
  content: string,
  configPath: string
): ClassShapeFact[] {
  if (!/\.(tsx?|mts|cts)$/i.test(relFile)) return [];
  try {
    const ts = projectTypeScript(configPath);
    return extractClassShapesFromSource(relFile, content, ts ? { ts } : undefined);
  } catch {
    return [];
  }
}

function hintsFor(relFile: string, content: string) {
  if (!/\.(tsx?|mts|cts|jsx?|mjs|cjs)$/i.test(relFile) || relFile.endsWith('.d.ts')) return {};
  if (content.length > MAX_HINT_BYTES) return {};
  const hint = deriveArkRuleFileHints(relFile, content);
  return hint ? { [relFile]: hint } : {};
}

export const arkRulesStructure: ArkRule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Report ArkRules structure-sensor findings for the linted file (same Effective Contract and evaluators as ark-check; file-local sensors only).',
    },
    messages: {
      structure: 'ArkRules {{arkruleId}} ({{sensor}}): {{message}}',
    },
    schema: [],
  },
  create(context): RuleListener {
    const { file } = lintTarget(context);
    if (!file) return {};
    const { config, configPath, absFile, relFile } = file;
    const fromLayer = file.layer?.name;
    const structure = file.arkRules.structure.filter(
      (rule) =>
        rule.provenance.layer === fromLayer &&
        (!rule.appliesTo?.length ||
          rule.appliesTo.some((pattern) => globToRegExp(pattern).test(relFile)))
    );
    if (structure.length === 0) return {};

    return {
      Program(node: AstNode) {
        const content = editorSourceText(context) ?? readUtf8(absFile);
        const violations = evaluateArkRuleSensors({
          arkRules: { ...file.arkRules, structure },
          classShapes: classShapesFor(relFile, content, configPath),
          files: [relFile],
          layerForFile: (candidate) =>
            candidate === relFile ? fromLayer : layerForRelativePath(candidate, config.layers),
          fileHints: hintsFor(relFile, content),
        }).filter((violation) => violation.file === relFile);
        for (const violation of violations) {
          reportAdapterDiagnostic(
            context,
            { loc: { start: { line: violation.line } }, parent: node },
            'structure',
            {
              ruleId: violation.ruleId,
              code: violation.code,
              file: relFile,
              line: violation.line,
              fromLayer: violation.fromLayer,
              arkruleId: violation.arkruleId,
              arkruleSource: violation.arkruleSource,
              severity: violation.severity,
              failsStrict: violation.failsStrict,
              message: violation.message,
            },
            {
              arkruleId: violation.arkruleId,
              sensor: violation.sensor,
              message: violation.message,
            }
          );
        }
      },
    };
  },
};
