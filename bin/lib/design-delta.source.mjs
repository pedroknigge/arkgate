/**
 * Z10 — deterministic, opt-in new/worsened design-smell ratchet.
 *
 * The first supported smell is the field-proven `domain-logic-in-ui` case. The
 * result names that bounded support explicitly; adding another detector is an
 * additive contract change, never an implication that every doctor advisory is
 * already merge-blocking.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

import { isScanExcludedRelative, isSkippedSourceDir, layerForFile } from '../ark-shared.mjs';
import { scanToolIdentity } from './scan-cache.mjs';
import { resolveFactsCachePath } from './facts-disk-cache.mjs';
import { loadGoldenPattern } from './golden-pattern.mjs';
import { collectGovernedFiles, isGovernableSourceFile } from './scan-files.mjs';

export const DESIGN_DELTA_SCHEMA_VERSION = '1.0';
export const DESIGN_DELTA_SUPPORTED_SMELLS = Object.freeze(['domain-logic-in-ui']);

const SOURCE_FILE = /\.[cm]?[jt]sx?$/i;
const UI_PATH_RE =
  /(?:^|\/)(?:components?|pages|hooks|ui|views|screens)(?:\/|$)|(?:^|\/)app\/(?!api\/)/i;
const RULE_NAME_RE = /^(can|should|calculate|compute)[A-Z_]|policy/i;
/**
 * True for every text that can hold a RULE_NAME_RE identifier (`\\u` = escaped identifier).
 * A file without a match has no finding, so it needs no AST.
 */
const RULE_NAME_IN_TEXT_RE = /(?<![A-Za-z_$])(?:can|should|calculate|compute)[A-Z_]|policy|\\u/i;
const BOOLEAN_RULE_RE = /^(can|should)[A-Z_]|policy/i;
const CALCULATION_RULE_RE = /^(calculate|compute)[A-Z_]/i;
const PRESENTATION_NAME_RE =
  /(?:route|routing|path|label|className|style|render|display|view|modal|dialog|tooltip|navigate|navigation|href|tab|menu|component|toast|breadcrumb|sidebar|drawer|popover|layout|theme|icon)/i;
const PRESENTATION_CALL_RE =
  /^(?:use[A-Z_]|render|navigate|redirect|push|replace|open|close|show|hide|setState|set[A-Z_]|toast|alert|confirm)/;
const PREDICATE_CALLS = new Set(['includes', 'some', 'every', 'has']);

const BASE_CACHE_DIR = 'design-base-v2';
const BASE_CACHE_MAX_ENTRIES = 8;
const BASE_CACHE_MAX_BYTES = 8 * 1024 * 1024;

function normalizePath(value) {
  return String(value || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function hash(value) {
  return `sha256:${crypto.createHash('sha256').update(value, 'utf8').digest('hex')}`;
}

function stableTreeHash(config, files) {
  return hash(JSON.stringify({ config, files: files.sort(([a], [b]) => a.localeCompare(b)) }));
}

const fileRow = (record) => [normalizePath(record.path), hash(record.content)];

function scriptKind(ts, relativePath) {
  const lower = relativePath.toLowerCase();
  if (lower.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (lower.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TS;
}

function isSourcePath(relativePath) {
  return SOURCE_FILE.test(relativePath) && !relativePath.endsWith('.d.ts');
}

function isUiFile(root, config, relativePath) {
  if (UI_PATH_RE.test(relativePath)) return true;
  return /presentation|ui|view/i.test(layerForFile(root, relativePath, config?.layers ?? []) ?? '');
}

function functionCandidates(ts, sourceFile) {
  const candidates = [];
  const visit = (node) => {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      candidates.push({ name: node.name.text, body: node.body, node });
    } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const initializer = node.initializer;
      if (initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))) {
        candidates.push({ name: node.name.text, body: initializer.body, node });
      }
    } else if (ts.isMethodDeclaration(node) && node.name && ts.isIdentifier(node.name) && node.body) {
      candidates.push({ name: node.name.text, body: node.body, node });
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return candidates;
}

function semanticRuleEvidence(ts, candidate) {
  if (!RULE_NAME_RE.test(candidate.name) || PRESENTATION_NAME_RE.test(candidate.name)) return null;
  let comparisons = 0;
  let logical = 0;
  let arithmetic = 0;
  let predicates = 0;
  let presentationEffect = false;
  let jsx = false;

  const comparisonKinds = new Set([
    ts.SyntaxKind.EqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsToken,
    ts.SyntaxKind.ExclamationEqualsEqualsToken,
    ts.SyntaxKind.LessThanToken,
    ts.SyntaxKind.LessThanEqualsToken,
    ts.SyntaxKind.GreaterThanToken,
    ts.SyntaxKind.GreaterThanEqualsToken,
    ts.SyntaxKind.InKeyword,
    ts.SyntaxKind.InstanceOfKeyword,
  ]);
  const logicalKinds = new Set([
    ts.SyntaxKind.AmpersandAmpersandToken,
    ts.SyntaxKind.BarBarToken,
    ts.SyntaxKind.QuestionQuestionToken,
  ]);
  const arithmeticKinds = new Set([
    ts.SyntaxKind.PlusToken,
    ts.SyntaxKind.MinusToken,
    ts.SyntaxKind.AsteriskToken,
    ts.SyntaxKind.SlashToken,
    ts.SyntaxKind.PercentToken,
    ts.SyntaxKind.AsteriskAsteriskToken,
  ]);

  const visit = (node) => {
    if (
      ts.isJsxElement(node) ||
      ts.isJsxSelfClosingElement(node) ||
      ts.isJsxFragment(node)
    ) {
      jsx = true;
      return;
    }
    if (ts.isBinaryExpression(node)) {
      if (comparisonKinds.has(node.operatorToken.kind)) comparisons += 1;
      if (logicalKinds.has(node.operatorToken.kind)) logical += 1;
      if (arithmeticKinds.has(node.operatorToken.kind)) arithmetic += 1;
    }
    if (ts.isCallExpression(node)) {
      let callName = '';
      if (ts.isIdentifier(node.expression)) callName = node.expression.text;
      else if (ts.isPropertyAccessExpression(node.expression)) callName = node.expression.name.text;
      if (PREDICATE_CALLS.has(callName)) predicates += 1;
      if (PRESENTATION_CALL_RE.test(callName) || PRESENTATION_NAME_RE.test(callName)) {
        presentationEffect = true;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(candidate.body);

  if (jsx || presentationEffect) return null;
  const booleanMagnitude = comparisons + logical + predicates;
  const calculationMagnitude = arithmetic;
  let kind;
  let magnitude;
  if (CALCULATION_RULE_RE.test(candidate.name) && calculationMagnitude > 0) {
    kind = 'calculation-rule';
    magnitude = calculationMagnitude;
  } else if (BOOLEAN_RULE_RE.test(candidate.name) && booleanMagnitude > 0) {
    kind = 'authorization-policy-rule';
    magnitude = booleanMagnitude;
  } else {
    return null;
  }
  return {
    kind,
    magnitude,
    detail: `comparisons:${comparisons};logical:${logical};predicates:${predicates};arithmetic:${arithmetic}`,
  };
}

function repairHint(golden, symbol) {
  if (golden?.present && golden.golden?.newCodeHome) {
    return `Move ${symbol} to ${golden.golden.newCodeHome} following golden pattern "${golden.golden.name}", then import the pure rule from the UI.`;
  }
  return `Move ${symbol} into the project's Domain/shared pure-rules home and import it from the UI; do not weaken ark.config.json.`;
}

function sortFindings(findings) {
  return findings.sort((a, b) => a.identity.localeCompare(b.identity));
}

/** Analyze the bounded set of design smells from deterministic source records. */
export function analyzeDesignFindings({ root, config, records, ts, goldenPattern }) {
  if (!ts?.createSourceFile) throw new Error('TypeScript parser is required for design-delta analysis.');
  const findings = [];
  for (const record of records) {
    const relativePath = normalizePath(record.path);
    if (!isSourcePath(relativePath) || !isUiFile(root, config, relativePath)) continue;
    const content = String(record.content);
    if (!RULE_NAME_IN_TEXT_RE.test(content)) continue;
    const sourceFile = ts.createSourceFile(
      relativePath,
      content,
      ts.ScriptTarget.Latest,
      false,
      scriptKind(ts, relativePath)
    );
    for (const candidate of functionCandidates(ts, sourceFile)) {
      const semantic = semanticRuleEvidence(ts, candidate);
      if (!semantic) continue;
      const identity = `domain-logic-in-ui|${relativePath}|${candidate.name}|${semantic.kind}`;
      const line = sourceFile.getLineAndCharacterOfPosition(candidate.node.getStart(sourceFile)).line + 1;
      findings.push({
        smellId: 'domain-logic-in-ui',
        fingerprint: hash(identity),
        identity,
        evidence: {
          kind: semantic.kind,
          path: relativePath,
          line,
          symbol: candidate.name,
          detail: semantic.detail,
          magnitude: semantic.magnitude,
        },
        repairHint: repairHint(goldenPattern, candidate.name),
      });
    }
  }
  return sortFindings(findings);
}

function compareFindings({
  mode,
  baseIdentity,
  candidateIdentity,
  touchedPaths,
  baseFindings,
  candidateFindings,
  createdPathsOnly = false,
  baseTreePaths = [],
}) {
  const touched = new Set([...touchedPaths].map(normalizePath));
  const existingBasePaths = new Set([...baseTreePaths].map(normalizePath));
  const baseByIdentity = new Map(baseFindings.map((finding) => [finding.identity, finding]));
  // Only a base finding that is gone from the candidate can have moved. A copy of a rule
  // that still exists is new, whatever the order of the two paths.
  const candidateIdentities = new Set(candidateFindings.map((finding) => finding.identity));
  const gone = new Set(baseFindings.filter((finding) => !candidateIdentities.has(finding.identity)));
  const changes = [];
  let historicalResidualCount = 0;
  for (const finding of candidateFindings) {
    let base = baseByIdentity.get(finding.identity);
    if (!base) {
      const semanticMatches = [...gone].filter(
        (candidate) =>
          candidate.smellId === finding.smellId &&
          candidate.evidence.symbol === finding.evidence.symbol &&
          candidate.evidence.kind === finding.evidence.kind
      );
      if (semanticMatches.length === 1) [base] = semanticMatches;
      gone.delete(base);
    }
    const baseMagnitude = base?.evidence?.magnitude ?? 0;
    const candidateMagnitude = finding.evidence.magnitude;
    if (!touched.has(finding.evidence.path)) {
      if (base) historicalResidualCount += 1;
      continue;
    }
    if (!base) {
      changes.push({
        ...finding,
        classification: 'new',
        baseMagnitude: 0,
        candidateMagnitude,
      });
    } else if (candidateMagnitude > baseMagnitude) {
      changes.push({
        ...finding,
        classification: 'worsened',
        baseMagnitude,
        candidateMagnitude,
      });
    } else {
      historicalResidualCount += 1;
    }
  }
  const scopedChanges = createdPathsOnly
    ? changes.filter(
        (change) =>
          change.classification === 'new' && !existingBasePaths.has(normalizePath(change.evidence.path))
      )
    : changes;
  return {
    schemaVersion: DESIGN_DELTA_SCHEMA_VERSION,
    mode,
    complete: true,
    valid: scopedChanges.length === 0,
    base: baseIdentity,
    candidate: candidateIdentity,
    supportedSmellIds: [...DESIGN_DELTA_SUPPORTED_SMELLS],
    touchedPaths: [...touched].sort(),
    changes: scopedChanges,
    baseFindingCount: baseFindings.length,
    candidateFindingCount: candidateFindings.length,
    historicalResidualCount,
    enforcementScope: createdPathsOnly ? 'created-paths' : 'touched-new-or-worsened',
  };
}

function* readRecords(root, absolutePaths) {
  for (const absolutePath of absolutePaths) {
    const relativePath = normalizePath(path.relative(root, absolutePath));
    if (!isSourcePath(relativePath)) continue;
    yield { path: relativePath, content: fs.readFileSync(absolutePath, 'utf8') };
  }
}

/** Path-only form of the include-tree walk: a base file does not have to be on disk. */
function isIncluded(root, config, relativePath) {
  return (config?.include ?? []).some((entry) => {
    const fromEntry = normalizePath(path.relative(path.join(root, entry), path.join(root, relativePath)));
    if (fromEntry.startsWith('../') || path.isAbsolute(fromEntry)) return false;
    return !fromEntry.split('/').slice(0, -1).some(isSkippedSourceDir);
  });
}

/** The one governed file at `relativePath`, with the same scope as the include-tree walk. */
function governedFile(root, config, relativePath) {
  return isIncluded(root, config, relativePath)
    ? collectGovernedFiles(root, { ...config, include: [relativePath] })
    : [];
}

function applyChanges(root, config, baseRecords, changes) {
  const records = new Map(baseRecords.map((record) => [normalizePath(record.path), record.content]));
  for (const change of changes) {
    const relativePath = normalizePath(change.path);
    if (!isSourcePath(relativePath)) continue;
    if (!layerForFile(root, relativePath, config?.layers ?? [])) continue;
    if (change.delete === true) records.delete(relativePath);
    else if (typeof change.content === 'string') records.set(relativePath, change.content);
  }
  return [...records].map(([recordPath, content]) => ({ path: recordPath, content }));
}

/**
 * Compare a complete in-memory write candidate with the current on-disk tree.
 *
 * An untouched file is equal on both sides, so the verdict needs only the touched files.
 * The whole-tree identities and counts are read when a caller serializes them: a hook that
 * allows the write never does, and it must not read a large tree for each write.
 */
export function evaluateWriteDesignDelta({ root, config, changes, ts }) {
  const golden = loadGoldenPattern(root);
  const touchedPaths = (changes ?? []).map((change) => normalizePath(change.path));
  const touched = new Set(touchedPaths);
  const analyze = (records) => analyzeDesignFindings({ root, config, records, ts, goldenPattern: golden });
  const compare = (absolutePaths) => {
    const baseRecords = [...readRecords(root, absolutePaths)];
    const candidateRecords = applyChanges(root, config, baseRecords, changes ?? []);
    const baseFindings = analyze(baseRecords);
    const candidateFindings = sortFindings([
      ...baseFindings.filter((finding) => !touched.has(finding.evidence.path)),
      ...analyze(candidateRecords.filter((record) => touched.has(record.path))),
    ]);
    return compareFindings({
      mode: 'write-candidate',
      baseIdentity: { kind: 'candidate-tree', value: stableTreeHash(config, baseRecords.map(fileRow)) },
      candidateIdentity: { kind: 'candidate-tree', value: stableTreeHash(config, candidateRecords.map(fileRow)) },
      touchedPaths,
      baseFindings,
      candidateFindings,
    });
  };
  let tree;
  const wholeTree = () => (tree ??= compare(collectGovernedFiles(root, config)));
  return {
    ...compare([...touched].flatMap((relativePath) => governedFile(root, config, relativePath))),
    get base() { return wholeTree().base; },
    get candidate() { return wholeTree().candidate; },
    get baseFindingCount() { return wholeTree().baseFindingCount; },
    get candidateFindingCount() { return wholeTree().candidateFindingCount; },
    get historicalResidualCount() { return wholeTree().historicalResidualCount; },
  };
}

function git(root, args, encoding = 'utf8') {
  return spawnSync('git', args, { cwd: root, encoding, maxBuffer: 64 * 1024 * 1024 });
}

/** A git call that did not finish (ENOBUFS, signal) names that, not its partial output. */
function gitFailure(label, result) {
  const detail = result.error
    ? (result.error.code ?? result.error.message)
    : String(result.stderr || result.stdout || 'git command failed').trim();
  return new Error(`${label}: ${detail}`);
}

function gitText(root, args, label) {
  const result = git(root, args);
  if (result.status !== 0) throw gitFailure(label, result);
  return result.stdout.trim();
}

function gitPaths(root, args, label) {
  const result = git(root, args, 'buffer');
  if (result.status !== 0) throw gitFailure(label, result);
  return result.stdout
    .toString('utf8')
    .split('\0')
    .map(normalizePath)
    .filter(Boolean);
}

/**
 * Read many base blobs with one `git cat-file --batch` process.
 * Same raw bytes as `git show <commit>:./<path>` (no textconv / filters).
 */
export function gitBlobs(root, commit, relativePaths) {
  if (relativePaths.length === 0) return new Map();
  const input = relativePaths.map((relativePath) => `${commit}:./${relativePath}`).join('\n') + '\n';
  // encoding null + Buffer input: Node 22 rejects encoding:'buffer' when input is a string.
  const result = spawnSync('git', ['cat-file', '--batch'], {
    cwd: root,
    input: Buffer.from(input, 'utf8'),
    encoding: null,
    maxBuffer: 2 * 1024 * 1024 * 1024,
  });
  if (result.status !== 0) throw gitFailure('base file read failed', result);
  const out = result.stdout;
  if (!Buffer.isBuffer(out)) {
    throw new Error('base file read failed: empty batch output');
  }
  const blobs = new Map();
  let offset = 0;
  for (const relativePath of relativePaths) {
    const eol = out.indexOf(0x0a, offset);
    if (eol < 0) {
      throw new Error(`base file unavailable (${relativePath}): truncated batch header`);
    }
    const header = out.toString('utf8', offset, eol);
    if (header.endsWith(' missing')) {
      throw new Error(`base file unavailable (${relativePath}): missing`);
    }
    const sizeToken = header.slice(header.lastIndexOf(' ') + 1);
    const size = Number(sizeToken);
    if (!Number.isFinite(size) || size < 0) {
      throw new Error(`base file unavailable (${relativePath}): ${header || 'invalid batch header'}`);
    }
    const start = eol + 1;
    const end = start + size;
    if (end > out.length) {
      throw new Error(`base file unavailable (${relativePath}): truncated batch body`);
    }
    blobs.set(relativePath, out.toString('utf8', start, end));
    offset = end + 1; // trailing LF after each blob
  }
  return blobs;
}

function gitBlob(root, commit, relativePath) {
  const blobs = gitBlobs(root, commit, [relativePath]);
  return blobs.get(relativePath);
}

/** Null when caching is off or an input of the key is unknown. */
function baseCacheEntry(root, keyInputs) {
  if (process.env.ARK_NO_CACHE === '1') return null;
  const factsCachePath = resolveFactsCachePath(root);
  const key = { arkgateVersion: scanToolIdentity(), ...keyInputs };
  if (!factsCachePath || Object.values(key).some((value) => typeof value !== 'string' || !value)) return null;
  const keyText = JSON.stringify(key);
  const name = `${hash(keyText).slice('sha256:'.length)}.json.gz`;
  return { key: keyText, file: path.join(path.dirname(factsCachePath), BASE_CACHE_DIR, name) };
}

const baseCacheDigest = ({ key, files, findings }) => hash(JSON.stringify([key, files, findings]));

/** The stored base analysis, or null for a missing, partial, corrupt, or foreign entry. */
function loadBaseAnalysis(entry) {
  try {
    const stored = JSON.parse(gunzipSync(fs.readFileSync(entry.file)).toString('utf8'));
    if (stored.key !== entry.key || stored.digest !== baseCacheDigest(stored)) return null;
    return { files: stored.files, findings: stored.findings };
  } catch {
    return null;
  }
}

/** Atomic write, then keep the newest entries. An unwritable cache never fails the check. */
function saveBaseAnalysis(entry, analysis) {
  const directory = path.dirname(entry.file);
  const temporary = `${entry.file}.tmp.${process.pid}`;
  try {
    const stored = { key: entry.key, ...analysis };
    const bytes = gzipSync(JSON.stringify({ ...stored, digest: baseCacheDigest(stored) }), { level: 1 });
    if (bytes.length > BASE_CACHE_MAX_BYTES) return;
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(temporary, bytes);
    fs.renameSync(temporary, entry.file);
    fs.readdirSync(directory)
      .map((name) => path.join(directory, name))
      .map((file) => ({ file, mtimeMs: fs.statSync(file).mtimeMs }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(BASE_CACHE_MAX_ENTRIES)
      .forEach(({ file }) => fs.rmSync(file, { force: true }));
  } catch {
    try {
      fs.rmSync(temporary, { force: true });
    } catch {
      // The cache directory itself is not usable.
    }
  }
}

/**
 * UI file hashes and findings of the base tree. Only UI files can hold a supported smell.
 * A file that no scan reads (a test, an excluded path, a path outside `include`) must stay out:
 * its rule would look moved and hide a new one. The scope of the candidate counts too, so a
 * branch that widens `include` does not turn old rules into new ones.
 */
function analyzeBaseTree({ root, commit, config, candidateConfig, basePaths, ts, golden }) {
  const isScanned = (relativePath) =>
    isGovernableSourceFile(path.posix.basename(relativePath)) &&
    [config, candidateConfig].some(
      (scope) => !isScanExcludedRelative(relativePath, scope) && isIncluded(root, scope, relativePath)
    );
  const uiPaths = basePaths.filter(
    (relativePath) => isUiFile(root, config, relativePath) && isScanned(relativePath)
  );
  const records = [...gitBlobs(root, commit, uiPaths)].map(([relativePath, content]) => ({
    path: relativePath,
    content,
  }));
  return {
    files: records.map(fileRow),
    findings: analyzeDesignFindings({ root, config, records, ts, goldenPattern: golden }),
  };
}

/**
 * Findings and identity of the working tree. A finding depends only on path, text, parser, and
 * golden pattern, so a UI file with the base text reuses the base findings without a parse.
 */
function analyzeWorkingTree({ root, config, governedFiles, ts, golden, base }) {
  const baseHashes = new Map(base.files);
  const files = [];
  const changed = [];
  const unchanged = new Set();
  for (const record of readRecords(root, governedFiles ?? collectGovernedFiles(root, config))) {
    const row = fileRow(record);
    files.push(row);
    if (!isUiFile(root, config, record.path)) continue;
    if (baseHashes.get(record.path) === row[1]) unchanged.add(record.path);
    else changed.push(record);
  }
  return {
    identity: { kind: 'candidate-tree', value: stableTreeHash(config, files) },
    findings: sortFindings([
      ...base.findings.filter((finding) => unchanged.has(finding.evidence.path)),
      ...analyzeDesignFindings({ root, config, records: changed, ts, goldenPattern: golden }),
    ]),
  };
}

function incompleteGitResult(baseRef, error) {
  return {
    schemaVersion: DESIGN_DELTA_SCHEMA_VERSION,
    mode: 'git-base',
    complete: false,
    valid: false,
    base: { kind: 'git-tree', value: String(baseRef || '<missing>') },
    candidate: { kind: 'candidate-tree', value: '<unavailable>' },
    supportedSmellIds: [...DESIGN_DELTA_SUPPORTED_SMELLS],
    touchedPaths: [],
    changes: [],
    baseFindingCount: 0,
    candidateFindingCount: 0,
    historicalResidualCount: 0,
    error,
  };
}

/**
 * Compare the working candidate with an explicit, resolvable Git base commit.
 * `cache: true` reuses the base analysis of an equal base tree (`ARK_NO_CACHE=1` and an empty
 * `ARK_CACHE_DIR` still bypass it). `governedFiles` is `collectGovernedFiles(root, config)`
 * when the caller already has it.
 */
export function evaluateGitDesignDelta({
  root,
  config,
  configPath = 'ark.config.json',
  baseRef,
  ts,
  createdPathsOnly = false,
  missingBase = 'fail-closed',
  cache = false,
  governedFiles,
}) {
  const skipMissing = missingBase === 'skip';
  if (typeof baseRef !== 'string' || !baseRef.trim()) {
    return incompleteGitResult(
      baseRef,
      skipMissing
        ? 'design-delta skipped: no resolvable Git base ref.'
        : '--fail-on-new-smells requires --base-ref <git-ref>.'
    );
  }
  try {
    if (baseRef.startsWith('-')) throw new Error('base ref must not start with "-".');
    const commit = gitText(root, ['rev-parse', '--verify', `${baseRef}^{commit}`], 'base ref is unresolvable');
    const normalizedConfigPath = normalizePath(
      path.isAbsolute(configPath) ? path.relative(root, configPath) : configPath
    );
    if (!normalizedConfigPath || normalizedConfigPath.startsWith('../')) {
      throw new Error('base config path must be inside the project root.');
    }
    // The change that adds the contract has no predecessor. A contract that only moved has one.
    const contracts = ['ls-tree', '--name-only', '-z', commit, '--', normalizedConfigPath, 'ark.config.json'];
    if (gitPaths(root, contracts, 'base contract listing failed').length === 0) {
      return { ...incompleteGitResult(baseRef, `the base commit has no ${normalizedConfigPath}`), adoption: true };
    }
    const [tree, projectTree] = gitText(
      root,
      ['rev-parse', `${commit}^{tree}`, `${commit}:./`],
      'base tree is unresolvable'
    ).split('\n');
    const baseConfig = JSON.parse(gitBlob(root, commit, normalizedConfigPath));
    const basePaths = gitPaths(root, ['ls-tree', '-r', '--name-only', '-z', commit], 'base tree listing failed')
      .filter(isSourcePath);
    const golden = loadGoldenPattern(root);
    const entry = cache
      ? baseCacheEntry(root, {
          typescriptVersion: ts?.version,
          projectTree,
          config: hash(JSON.stringify([baseConfig, config])),
          goldenPattern: hash(JSON.stringify(golden)),
        })
      : null;
    let base = entry && loadBaseAnalysis(entry);
    if (!base) {
      base = analyzeBaseTree({ root, commit, config: baseConfig, candidateConfig: config, basePaths, ts, golden });
      if (entry) saveBaseAnalysis(entry, base);
    }
    const candidate = analyzeWorkingTree({ root, config, governedFiles, ts, golden, base });
    const touchedPaths = [
      ...gitPaths(root, ['diff', '--relative', '--name-only', '-z', commit, '--'], 'candidate diff failed'),
      ...gitPaths(root, ['ls-files', '--others', '--exclude-standard', '-z'], 'untracked-file scan failed'),
    ];
    return compareFindings({
      mode: 'git-base',
      baseIdentity: { kind: 'git-tree', value: tree, commit },
      candidateIdentity: candidate.identity,
      touchedPaths,
      baseFindings: base.findings,
      candidateFindings: candidate.findings,
      createdPathsOnly: Boolean(createdPathsOnly),
      baseTreePaths: basePaths,
    });
  } catch (error) {
    return incompleteGitResult(baseRef, error instanceof Error ? error.message : String(error));
  }
}

export function formatDesignDeltaBlock(delta) {
  if (!delta?.complete) return `Design delta unavailable: ${delta?.error || 'unknown error'}`;
  if (delta.valid) {
    return `Design delta passed: 0 new/worsened supported smells across ${delta.touchedPaths.length} touched path(s).`;
  }
  return [
    `Design delta blocked ${delta.changes.length} new/worsened supported smell(s):`,
    ...delta.changes.map(
      (change) =>
        `- [${change.smellId}] ${change.evidence.path}:${change.evidence.line ?? 1} ${change.evidence.symbol ?? ''} (${change.classification})\n  Next action: ${change.repairHint}`
    ),
  ].join('\n');
}

/** Keep CLI orchestration additive without growing the already-bounded main checker. */
export function createDesignDeltaCheck({ enabled, createdPathsOnly, missingBase, ...input }) {
  const skipMissing = missingBase === 'skip';
  const evaluated = enabled
    ? evaluateGitDesignDelta({
        ...input,
        createdPathsOnly: Boolean(createdPathsOnly),
        missingBase: skipMissing ? 'skip' : 'fail-closed',
      })
    : null;
  const adoption = evaluated?.adoption === true;
  const result = adoption || (evaluated && skipMissing && !evaluated.complete) ? null : evaluated;
  return {
    result,
    notice: adoption && !skipMissing ? `Note: ${evaluated.error}, so new design smells are not compared.` : null,
    combineEdges: ({ activeViolationCount, strictConfig, strictWarningCount, policyValid }) => {
      const edgeValid = activeViolationCount === 0 && (!strictConfig || strictWarningCount === 0) && policyValid;
      return { edgeValid, observedOk: edgeValid && (result?.valid ?? true) };
    },
    exitCode: (fallback) => result && !result.complete ? 2 : fallback,
    failureText: () => result && !result.valid ? formatDesignDeltaBlock(result) : null,
  };
}

export function designDeltaDoctorLines(delta) {
  if (!delta) return [];
  if (!delta.complete) return [{ level: 'bad', text: `Unavailable — ${delta.error || 'base/candidate evidence incomplete'}` }];
  if (delta.valid) return [{ level: 'ok', text: `0 new/worsened supported smells across ${delta.touchedPaths.length} touched path(s)` }];
  return [
    { level: 'bad', text: `${delta.changes.length} new/worsened supported smell(s) block this candidate` },
    ...delta.changes.slice(0, 5).flatMap((change) => [
      { level: 'plain', text: `[${change.smellId}] ${change.evidence.path}:${change.evidence.line ?? 1} ${change.evidence.symbol ?? ''}` },
      { level: 'dim', text: `fix: ${change.repairHint}` },
    ]),
  ];
}
