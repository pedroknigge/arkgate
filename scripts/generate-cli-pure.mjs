#!/usr/bin/env node
/**
 * R4 — emit pure CLI helpers from Domain TypeScript sources.
 *
 * Canonical → derived (committed for zero-build CLI on npm):
 *   src/domain/remediation.ts  → bin/lib/remediation.mjs
 *   src/domain/baselineKey.ts  → bin/lib/baseline-key.mjs
 *   src/domain/schemaValidation.ts → bin/lib/schema-validation.mjs
 *   src/domain/configContractSlices.ts → bin/lib/config-contract-slices.mjs
 *   src/domain/configContract.ts → bin/lib/config-contract.mjs
 *                                → schemas/ark.config.schema.json
 *   src/domain/configExtras.ts   → bin/lib/config-extras.mjs
 *   src/domain/adapterContractTypes.ts → bin/lib/adapter-contract-types.mjs
 *                                      → schemas/ark.analysis-result.schema.json
 *   src/domain/adapterFindingRefs.ts → bin/lib/adapter-finding-refs.mjs
 *   src/domain/adapterContract.ts → bin/lib/adapter-contract.mjs
 *   src/domain/projectIdentity.ts → bin/lib/project-identity.mjs
 *                                 → schemas/ark.project-identity.schema.json
 *   src/domain/statusManifest.ts  → bin/lib/status-manifest.mjs
 *                                 → schemas/ark.status-manifest.schema.json
 *   src/domain/firstStep.ts       → bin/lib/first-step.mjs
 *   src/domain/improvementCompassTypes.ts → bin/lib/improvement-compass-types.mjs
 *   src/domain/improvementCompassMap.ts   → bin/lib/improvement-compass-map.mjs
 *   src/domain/improvementCompass.ts      → bin/lib/improvement-compass.mjs
 *   src/domain/agentProjectionTypes.ts → bin/lib/agent-projection-types.mjs
 *   src/domain/agentProjectionFormatters.ts → bin/lib/agent-projection-formatters.mjs
 *   src/domain/agentProjectionMerge.ts → bin/lib/agent-projection-merge.mjs
 *   src/domain/agentProjection.ts → bin/lib/agent-projection.mjs
 *   src/domain/agentSkillsPackage.ts → bin/lib/agent-skills-package.mjs
 *   src/domain/resolvedCandidateFactsSchema.ts → schemas/ark.resolved-candidate-facts.schema.json
 *   src/domain/arkRunFacts.ts → bin/lib/ark-run-facts.mjs
 *   src/domain/extraMergeTeeth.ts → bin/lib/extra-merge-teeth.mjs
 *   src/domain/arkRunSensors.ts → bin/lib/ark-run-sensors.mjs
 *   src/domain/arkRunDoctor.ts → bin/lib/ark-run-doctor.mjs
 *   src/domain/arkOrderDoctor.ts → bin/lib/ark-order-doctor.mjs
 *   src/domain/persistenceWriteHint.ts → bin/lib/persistence-write-hint.mjs
 *   src/domain/sourceText.ts → bin/lib/source-text.mjs
 *   src/domain/testTitles.ts → bin/lib/test-titles.mjs
 *   src/domain/literalPathDrift.ts → bin/lib/literal-path-drift.mjs
 *   src/domain/classSourceScan.ts → bin/lib/class-source-scan.mjs
 *   src/domain/orphanModules.ts → bin/lib/orphan-modules.mjs
 *   src/domain/cloneDetection.ts → bin/lib/clone-detection.mjs
 *   src/domain/invariantProbe.ts → bin/lib/invariant-probe.mjs
 *   src/domain/invariantProbeSchema.ts → schemas/ark.invariant-probe.schema.json
 *
 * Layer match remains scripts/generate-layer-match.mjs (R1).
 *
 * Usage:
 *   node scripts/generate-cli-pure.mjs
 *   node scripts/generate-cli-pure.mjs --check
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { transformSync } from 'esbuild';
import ts from 'typescript';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const MODULES = [
  {
    canonical: 'src/domain/remediation.ts',
    derived: 'bin/lib/remediation.mjs',
    label: 'remediation classifier + fix-class enrich',
  },
  {
    canonical: 'src/domain/diagnosticCatalog.ts',
    derived: 'bin/lib/diagnostic-catalog.mjs',
    label: 'public diagnostic code catalog (ACS02)',
  },
  {
    canonical: 'src/domain/baselineKey.ts',
    derived: 'bin/lib/baseline-key.mjs',
    label: 'baseline violation key',
  },
  {
    canonical: 'src/domain/configExtras.ts',
    derived: 'bin/lib/config-extras.mjs',
    label: 'opt-in arkRun / arkOrder extra defaults + schema $defs',
  },
  {
    canonical: 'src/domain/schemaValidation.ts',
    derived: 'bin/lib/schema-validation.mjs',
    label: 'JSON-Schema-subset walker shared by the config + ArkRules contracts',
  },
  {
    canonical: 'src/domain/configContractSlices.ts',
    derived: 'bin/lib/config-contract-slices.mjs',
    label: 'slice-wall config contract (childSlices / sharedImportsSlice schema + validators)',
  },
  {
    canonical: 'src/domain/configContract.ts',
    derived: 'bin/lib/config-contract.mjs',
    schemaDerived: 'schemas/ark.config.schema.json',
    schemaExport: 'ARK_CONFIG_SCHEMA',
    label: 'versioned ark.config.json contract + schema',
  },
  {
    canonical: 'src/domain/arkRulesContract.ts',
    derived: 'bin/lib/arkrules-contract.mjs',
    schemaDerived: 'schemas/ark.arkrules.schema.json',
    schemaExport: 'ARK_RULES_SCHEMA',
    label: 'versioned ArkRules (intra-layer) contract + schema',
  },
  {
    canonical: 'src/domain/classSourceScan.ts',
    derived: 'bin/lib/class-source-scan.mjs',
    label: 'class-source tokenizer shared by ArkRules sensors + invariant coverage',
  },
  {
    canonical: 'src/domain/invariantProbe.ts',
    derived: 'bin/lib/invariant-probe.mjs',
    label: 'invariant mutation probe: operators, canaries, verdict fold, freshness (ADR 0039; not a score)',
  },
  {
    canonical: 'src/domain/invariantProbeSchema.ts',
    schemaDerived: 'schemas/ark.invariant-probe.schema.json',
    schemaExport: 'ARK_INVARIANT_PROBE_SCHEMA',
    label: '.ark/invariant-probe.json artifact schema (ADR 0039)',
  },
  {
    canonical: 'src/domain/invariantCoverage.ts',
    derived: 'bin/lib/invariant-coverage.mjs',
    label: 'invariant coverage evidence (ADR 0014)',
  },
  {
    canonical: 'src/domain/literalPathDrift.ts',
    derived: 'bin/lib/literal-path-drift.mjs',
    label: 'literal path drift detector (LPD)',
  },
  {
    canonical: 'src/domain/sensorPromotion.ts',
    derived: 'bin/lib/sensor-promotion.mjs',
    label: 'sensor promotability map + promotion preview',
  },
  {
    canonical: 'src/domain/rulesInventory.ts',
    derived: 'bin/lib/rules-inventory.mjs',
    label: 'brownfield rules inventory (AR13)',
  },
  {
    canonical: 'src/domain/arkRuleSensors.ts',
    derived: 'bin/lib/arkrules-sensors.mjs',
    label: 'ArkRules structure sensors (ADR 0013)',
  },
  {
    canonical: 'src/domain/arkRunFacts.ts',
    derived: 'bin/lib/ark-run-facts.mjs',
    label: 'ArkRun resolver-fact extractors (ADR 0022 / RN03)',
  },
  {
    canonical: 'src/domain/extraMergeTeeth.ts',
    derived: 'bin/lib/extra-merge-teeth.mjs',
    label: 'extra-plane merge teeth classification floor (RN07)',
  },
  {
    canonical: 'src/domain/arkRunSensors.ts',
    derived: 'bin/lib/ark-run-sensors.mjs',
    label: 'ArkRun tier-1 sensors (ADR 0022 / RN04)',
  },
  {
    canonical: 'src/domain/arkRunDoctor.ts',
    derived: 'bin/lib/ark-run-doctor.mjs',
    label: 'ArkRun doctor/status/report section (notAScore; RN08)',
  },
  {
    canonical: 'src/domain/arkOrderDoctor.ts',
    derived: 'bin/lib/ark-order-doctor.mjs',
    label: 'ArkOrder doctor/status/report section (notAScore)',
  },
  {
    canonical: 'src/domain/arkOrderFacts.ts',
    derived: 'bin/lib/ark-order-facts.mjs',
    label: 'ArkOrder resolver-fact extractors (ADR 0029)',
  },
  {
    canonical: 'src/domain/arkOrderSensors.ts',
    derived: 'bin/lib/ark-order-sensors.mjs',
    label: 'ArkOrder tier-1 sensors (ADR 0029)',
  },
  {
    canonical: 'src/domain/persistenceWriteHint.ts',
    derived: 'bin/lib/persistence-write-hint.mjs',
    label: 'persistence driver import + receiver-bound write evidence (ArkRules / ArkOrder)',
  },
  {
    canonical: 'src/domain/sourceText.ts',
    derived: 'bin/lib/source-text.mjs',
    label: 'comments, strings, templates, JSX text and regex literals told apart from code',
  },
  {
    canonical: 'src/domain/testTitles.ts',
    derived: 'bin/lib/test-titles.mjs',
    label: 'titles of the tests that a file declares and does not disable (ArkRules coverage)',
  },
  {
    canonical: 'src/domain/arkOrderTypes.ts',
    derived: 'bin/lib/ark-order-types.mjs',
    label: 'ArkOrder type vocabulary (erased where type-only)',
  },
  {
    canonical: 'src/domain/adapterContractTypes.ts',
    derived: 'bin/lib/adapter-contract-types.mjs',
    schemaDerived: 'schemas/ark.analysis-result.schema.json',
    schemaExport: 'ARK_ANALYSIS_RESULT_SCHEMA',
    label: 'adapter result types + JSON Schema (ACS06 envelope)',
  },
  {
    canonical: 'src/domain/adapterFindingRefs.ts',
    derived: 'bin/lib/adapter-finding-refs.mjs',
    label: 'adapter finding targetKey / findingRef helpers',
  },
  {
    canonical: 'src/domain/adapterContract.ts',
    derived: 'bin/lib/adapter-contract.mjs',
    label: 'versioned cross-adapter analysis result factories (facade)',
  },
  {
    canonical: 'src/domain/projectIdentity.ts',
    derived: 'bin/lib/project-identity.mjs',
    schemaDerived: 'schemas/ark.project-identity.schema.json',
    schemaExport: 'ARK_PROJECT_IDENTITY_SCHEMA',
    label: 'versioned MCP project identity + binding contract',
  },
  {
    canonical: 'src/domain/firstStep.ts',
    derived: 'bin/lib/first-step.mjs',
    label: 'one next line when no contract exists, apply will refuse, or a plan was just written',
  },
  {
    canonical: 'src/domain/statusManifest.ts',
    derived: 'bin/lib/status-manifest.mjs',
    schemaDerived: 'schemas/ark.status-manifest.schema.json',
    schemaExport: 'ARK_STATUS_MANIFEST_SCHEMA',
    label: 'unified status manifest (ACS03)',
  },
  // DF03: compass split — types + mappers + facade (import rewrite to sibling .mjs).
  {
    canonical: 'src/domain/improvementCompassTypes.ts',
    derived: 'bin/lib/improvement-compass-types.mjs',
    label: 'improvement compass types/constants (notAScore vocabulary)',
  },
  {
    canonical: 'src/domain/improvementCompassMap.ts',
    derived: 'bin/lib/improvement-compass-map.mjs',
    label: 'improvement compass fact→lens mappers',
  },
  {
    canonical: 'src/domain/improvementCompass.ts',
    derived: 'bin/lib/improvement-compass.mjs',
    label: 'improvement compass build + doctor formatters (notAScore projection)',
  },
  {
    canonical: 'src/domain/deepeningCoach.ts',
    derived: 'bin/lib/deepening-coach.mjs',
    label: 'deepening candidates pure projection (deep-module coach; notAScore)',
  },
  {
    canonical: 'src/domain/orphanModules.ts',
    derived: 'bin/lib/orphan-modules.mjs',
    label: 'files nothing imports + unused exports (ADR 0037; notAScore)',
  },
  {
    canonical: 'src/domain/cloneDetection.ts',
    derived: 'bin/lib/clone-detection.mjs',
    label: 'copies across a wall: fingerprints, winnowing, families (ADR 0038; notAScore)',
  },
  {
    canonical: 'src/domain/agentProjectionTypes.ts',
    derived: 'bin/lib/agent-projection-types.mjs',
    label: 'agent contract projection types/markers (ACS04 split child)',
  },
  {
    canonical: 'src/domain/agentProjectionFormatters.ts',
    derived: 'bin/lib/agent-projection-formatters.mjs',
    label: 'agent contract projection body/meta formatters (ACS04 split child)',
  },
  {
    canonical: 'src/domain/agentProjectionMerge.ts',
    derived: 'bin/lib/agent-projection-merge.mjs',
    label: 'agent contract projection merge/stamp (ACS04 split child)',
  },
  {
    canonical: 'src/domain/agentProjection.ts',
    derived: 'bin/lib/agent-projection.mjs',
    label: 'version-matched agent contract projection (ACS04 facade)',
  },
  {
    canonical: 'src/domain/agentSkillsPackage.ts',
    derived: 'bin/lib/agent-skills-package.mjs',
    label: 'Agent Skills packaging contract (ACS05)',
  },
  {
    canonical: 'src/domain/sourcePolicy.ts',
    derived: 'bin/lib/source-policy.mjs',
    label: 'shared source-policy classification',
  },
  {
    canonical: 'src/domain/teamParliament.ts',
    derived: 'bin/lib/team-parliament.mjs',
    label: 'team parliament law-vs-feature + baseline records (not a score)',
  },
  {
    canonical: 'src/domain/resolvedCandidateFactsSchema.ts',
    schemaDerived: 'schemas/ark.resolved-candidate-facts.schema.json',
    schemaExport: 'RESOLVED_CANDIDATE_FACTS_SCHEMA',
    compactSchema: true,
    label: 'versioned resolved candidate facts contract + schema',
  },
];

function stripLeadingBlockComment(js) {
  const trimmed = js.replace(/^\uFEFF/, '');
  if (!trimmed.startsWith('/*')) return trimmed;
  const end = trimmed.indexOf('*/');
  if (end === -1) return trimmed;
  return trimmed.slice(end + 2).replace(/^\s*\n/, '');
}

/**
 * Domain modules derived by another generator, as seen from bin/lib.
 * layerMatch.ts → bin/ark-layer-match.mjs (scripts/generate-layer-match.mjs).
 */
const EXTERNAL_DERIVED_SPECIFIERS = new Map([['layerMatch', '../ark-layer-match.mjs']]);

/**
 * Map Domain TS basenames (no extension) → derived relative specifier from
 * bin/lib for multi-file pure modules (e.g. improvementCompass →
 * ./improvement-compass.mjs, layerMatch → ../ark-layer-match.mjs).
 */
function buildCanonicalImportRewriteMap() {
  /** @type {Map<string, string>} */
  const map = new Map(EXTERNAL_DERIVED_SPECIFIERS);
  for (const mod of MODULES) {
    if (!mod.derived) continue;
    const base = path.basename(mod.canonical, path.extname(mod.canonical));
    map.set(base, `./${path.basename(mod.derived)}`);
  }
  return map;
}

/**
 * Rewrite relative Domain imports to sibling generated .mjs paths so the
 * zero-build CLI can resolve multi-file pure modules without a bundler.
 */
function rewriteRelativeDomainImports(transpiledSource, importRewriteMap, canonicalRel) {
  // Fail closed: a relative import with no generated sibling would ship an
  // unloadable bin/lib module (ERR_MODULE_NOT_FOUND). Covers static
  // `import … from`, `export … from`, bare side-effect imports, and import().
  return transpiledSource.replace(
    /((?:\bfrom|\bimport)\s*\(?\s*['"])(\.{1,2}\/[^'"]+)(['"])/g,
    (full, pre, spec, post) => {
      const bare = spec
        .replace(/^\.\//, '')
        .replace(/\.js$/i, '')
        .replace(/\.ts$/i, '')
        .replace(/\.mjs$/i, '');
      const derivedSpecifier = importRewriteMap.get(bare);
      if (!derivedSpecifier) {
        throw new Error(
          `generate-cli-pure: unmapped relative import '${spec}' in ${canonicalRel}; ` +
            'add its canonical Domain module to MODULES (with a derived bin/lib path) ' +
            'or inline the helper so the shipped CLI module can load.'
        );
      }
      return `${pre}${derivedSpecifier}${post}`;
    }
  );
}

function transpileCanonicalSource(canonicalRel, canonicalTs, importRewriteMap) {
  const { outputText, diagnostics } = ts.transpileModule(canonicalTs, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      removeComments: false,
    },
    fileName: path.basename(canonicalRel),
    reportDiagnostics: true,
  });

  if (diagnostics?.length) {
    const msg = diagnostics
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'))
      .join('\n');
    throw new Error(`transpile ${canonicalRel} failed:\n${msg}`);
  }

  const stripped = stripLeadingBlockComment(outputText).trimEnd() + '\n';
  return rewriteRelativeDomainImports(stripped, importRewriteMap, canonicalRel);
}

/**
 * `@cliMirror` marks a Domain export that only this mirror's bin consumers use (knip.jsonc
 * `tags`). The mirror's own exports are not checked, so the tag is dropped here.
 */
function stripCliMirrorTags(source) {
  return source.replace(/^[ \t]*\*[ \t]*@cliMirror\b[^\n]*\n/gm, '');
}

function buildDerivedSource(canonicalRel, derivedRel, transpiledSource) {
  const cleaned = stripCliMirrorTags(transpiledSource);
  const { code } = transformSync(cleaned, {
    loader: 'js',
    format: 'esm',
    minify: true,
    target: 'es2022',
    legalComments: 'none',
  });
  return `// GENERATED FILE — do not edit by hand. Canonical: ${canonicalRel} -> ${derivedRel}; regenerate: npm run generate:cli-pure\n${code}`;
}

function normalizeNewlines(s) {
  return s.replace(/\r\n/g, '\n');
}

async function buildSchemaSource(derivedSource, schemaExport, compact = false, evalName = 'schema') {
  const evalPath = path.join(root, 'bin/lib', `.schema-eval-${evalName}.mjs`);
  fs.mkdirSync(path.dirname(evalPath), { recursive: true });
  fs.writeFileSync(evalPath, derivedSource, 'utf8');
  try {
    const module = await import(`${pathToFileURL(evalPath).href}?t=${Date.now()}`);
    if (!module[schemaExport] || typeof module[schemaExport] !== 'object') {
      throw new Error(`canonical module must export ${schemaExport}`);
    }
    return `${JSON.stringify(module[schemaExport], null, compact ? undefined : 2)}\n`;
  } finally {
    fs.rmSync(evalPath, { force: true });
  }
}

async function main() {
  const checkOnly = process.argv.includes('--check');
  let failed = false;
  const importRewriteMap = buildCanonicalImportRewriteMap();

  for (const mod of MODULES) {
    const canonicalPath = path.join(root, mod.canonical);
    if (!fs.existsSync(canonicalPath)) {
      console.error(`Missing canonical source: ${mod.canonical}`);
      process.exit(2);
    }
    const canonicalTs = fs.readFileSync(canonicalPath, 'utf8');
    const transpiled = normalizeNewlines(
      transpileCanonicalSource(mod.canonical, canonicalTs, importRewriteMap)
    );
    const expected = mod.derived
      ? normalizeNewlines(buildDerivedSource(mod.canonical, mod.derived, transpiled))
      : undefined;
    const expectedSchema = mod.schemaDerived
      ? normalizeNewlines(
          await buildSchemaSource(
            transpiled,
            mod.schemaExport,
            mod.compactSchema,
            path.basename(mod.canonical, path.extname(mod.canonical))
          )
        )
      : undefined;

    if (checkOnly) {
      if (mod.derived && expected !== undefined) {
        const derivedPath = path.join(root, mod.derived);
        if (!fs.existsSync(derivedPath)) {
          console.error(
            `Derived pure helper missing: ${mod.derived}\n` +
              'Run: node scripts/generate-cli-pure.mjs'
          );
          failed = true;
        } else {
          const actual = normalizeNewlines(fs.readFileSync(derivedPath, 'utf8'));
          if (actual !== expected) {
            console.error(
              `${mod.derived} is out of date with ${mod.canonical}.\n` +
                'Regenerate: node scripts/generate-cli-pure.mjs\n' +
                '(or: npm run generate:cli-pure)'
            );
            failed = true;
          } else {
            console.log(`✔ ${mod.derived} is up to date (${mod.label}).`);
          }
        }
      }
      if (mod.schemaDerived && expectedSchema !== undefined) {
        const schemaPath = path.join(root, mod.schemaDerived);
        if (!fs.existsSync(schemaPath)) {
          console.error(
            `Derived schema missing: ${mod.schemaDerived}\n` +
              'Run: node scripts/generate-cli-pure.mjs'
          );
          failed = true;
        } else if (
          normalizeNewlines(fs.readFileSync(schemaPath, 'utf8')) !== expectedSchema
        ) {
          console.error(
            `${mod.schemaDerived} is out of date with ${mod.canonical}.\n` +
              'Regenerate: node scripts/generate-cli-pure.mjs'
          );
          failed = true;
        } else {
          console.log(`✔ ${mod.schemaDerived} is up to date (${mod.label}).`);
        }
      }
      continue;
    }

    if (mod.derived && expected !== undefined) {
      const derivedPath = path.join(root, mod.derived);
      fs.mkdirSync(path.dirname(derivedPath), { recursive: true });
      fs.writeFileSync(derivedPath, expected, 'utf8');
      console.log(`Wrote ${mod.derived} from ${mod.canonical}`);
    }
    if (mod.schemaDerived && expectedSchema !== undefined) {
      const schemaPath = path.join(root, mod.schemaDerived);
      fs.mkdirSync(path.dirname(schemaPath), { recursive: true });
      fs.writeFileSync(schemaPath, expectedSchema, 'utf8');
      console.log(`Wrote ${mod.schemaDerived} from ${mod.canonical}`);
    }
  }

  if (checkOnly && failed) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
});
