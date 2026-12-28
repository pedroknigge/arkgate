/**
 * Tooling I/O for ArkRules invariant coverage (AR10).
 * Pure evaluation lives in Domain (`evaluateInvariantCoverage`); this module
 * discovers test files and loads contents from disk (bounded).
 */
import fs from 'node:fs';
import path from 'node:path';
import { globToRegExp } from '../ark-layer-match.mjs';

const DEFAULT_TEST_NAME_RE =
  /\.(test|spec)\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$|\/__tests__\/|\/tests?\//i;

/** Default max files to load for coverage evidence (budget). Config: `coverage.maxFiles`. */
const DEFAULT_MAX_COVERAGE_FILES = 400;
/**
 * Hard ceiling on `coverage.maxFiles`. The config validator implements no
 * `maximum` keyword for integers, so a schema bound would be accepted and then
 * silently ignored — the clamp here is the only real enforcement. Retained
 * files are held in memory at up to MAX_FILE_BYTES each, so an unbounded cap is
 * an unbounded heap.
 */
export const MAX_COVERAGE_FILES_CAP = 20_000;
/** Max bytes per file when reading for title/symbol mining. */
const MAX_FILE_BYTES = 256 * 1024;
/** Max directory depth for the test walk. Deeper directories are counted, not silent. */
const MAX_WALK_DEPTH = 8;

/**
 * True when absolute is root or a file under root (separator-safe).
 * @param {string} root
 * @param {string} absolute
 */
function isPathInsideRoot(root, absolute) {
  const rootResolved = path.resolve(root);
  const absResolved = path.resolve(absolute);
  if (absResolved === rootResolved) return true;
  const relative = path.relative(rootResolved, absResolved);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/**
 * Match testGlobs and ArkRules `appliesTo` with the one glob dialect of the contract.
 * @param {string} glob
 * @param {string} file
 */
export function matchSimpleGlob(glob, file) {
  if (!glob) return false;
  return globToRegExp(String(glob)).test(String(file || '').replace(/\\/g, '/'));
}

/**
 * Coverage scan options carried by ark.config.json (`coverage`).
 * Absent config → `{}`: the built-in heuristic and default budget stay in force.
 * @param {{ coverage?: { testGlobs?: unknown, maxFiles?: unknown, coverageRoots?: unknown } } | null | undefined} config
 * @returns {{ testGlobs?: string[], maxFiles?: number, coverageRoots?: string[] }}
 */
export function coverageOptionsFromConfig(config) {
  const coverage = config?.coverage;
  if (!coverage || typeof coverage !== 'object') return {};
  const options = {};
  if (Array.isArray(coverage.testGlobs)) {
    // `tests\\**\\*.test.ts`: a backslash is a separator, except before a brace.
    const globs = coverage.testGlobs
      .filter((g) => typeof g === 'string' && g.length > 0)
      .map((g) => g.replace(/\\(?![{},\\])/g, '/'));
    if (globs.length > 0) options.testGlobs = globs;
  }
  if (Number.isInteger(coverage.maxFiles) && coverage.maxFiles > 0) {
    options.maxFiles = Math.min(coverage.maxFiles, MAX_COVERAGE_FILES_CAP);
  }
  if (Array.isArray(coverage.coverageRoots)) {
    const roots = coverage.coverageRoots.filter((r) => typeof r === 'string' && r.length > 0);
    if (roots.length > 0) options.coverageRoots = roots;
  }
  return options;
}

/**
 * Declared invariant ids from an Effective catalog. Empty when the extra is off.
 * @param {{ invariants?: Array<{ id?: unknown }> } | null | undefined} arkRules
 * @returns {string[]}
 */
export function invariantIdsFromCatalog(arkRules) {
  return (arkRules?.invariants ?? [])
    .map((inv) => inv?.id)
    .filter((id) => typeof id === 'string' && id.length > 0);
}

/**
 * @param {string} root
 * @param {{ files?: Array<{ path: string }> }} facts
 * @param {{
 *   testGlobs?: string[],
 *   invariantIds?: string[],
 *   maxFiles?: number,
 *   coverageRoots?: string[],
 *   evidence?: { read(rel: string, absolute: string, stat: fs.Stats, asTest: boolean): string },
 *   observeInput?: (absolute: string, kind: string) => void,
 * }} [opts] `evidence` answers for a file without holding it: '' means the text names
 *   nothing the catalog declares.
 * @returns {{
 *   fileContents: Record<string, string>,
 *   testFiles: string[],
 *   testGlobsMissing: boolean,
 *   coverageBudgetExhausted: boolean,
 *   coverageRoots?: string[],
 *   stats: {
 *     filesRead: number,
 *     filesLoaded: number,
 *     testFilesRetained: number,
 *     testFilesRead: number,
 *     maxFiles: number,
 *     discarded: {
 *       budget: number,
 *       noInvariantMention: number,
 *       oversize: number,
 *       unreadable: number,
 *       depthLimited: number,
 *       outOfRoot: number,
 *     },
 *   },
 * }}
 */
export function loadInvariantCoverageInputs(root, facts, opts = {}) {
  const fileContents = {};
  const testFiles = [];
  const seen = new Set();
  // Every path pushFile has already judged, retained or not. `seen` holds only
  // what was retained, so without this the walk roots overlap ('.' contains
  // 'tests' and 'src') and one discarded file is counted — and read — once per
  // overlapping root. The numbers we print must count files, not visits.
  const offered = new Set();
  const maxFiles =
    Number.isInteger(opts.maxFiles) && opts.maxFiles > 0
      ? Math.min(opts.maxFiles, MAX_COVERAGE_FILES_CAP)
      : DEFAULT_MAX_COVERAGE_FILES;
  // Reads, not retentions. A test is read before it can be judged for naming an
  // invariant, so the budget bounds what we KEEP, not what we open. Reporting
  // only the retained count made maxFiles look like an I/O knob it is not.
  let filesRead = 0;
  let testFilesRead = 0;
  // Every discard is counted. A file dropped without a number is a coverage
  // verdict the user cannot explain.
  const discarded = {
    budget: 0,
    noInvariantMention: 0,
    oversize: 0,
    unreadable: 0,
    depthLimited: 0,
    outOfRoot: 0,
  };
  // Root with every symlink resolved, computed once: the containment test for
  // symlinked candidates compares resolved path to resolved root.
  let realRoot = root;
  try {
    realRoot = fs.realpathSync.native(root);
  } catch {
    // Unresolvable root: fall back to the literal path rather than failing the
    // whole scan. Containment is then as strict as it was before.
  }
  // Declared invariant ids. When present, a test file is RETAINED only if it
  // mentions one: scanning is cheap (hundreds of small files), retaining is
  // what costs memory. Without this the budget goes to whichever N tests the
  // walk reaches first — an arbitrary order — so coverage is wrong on any repo
  // with more test files than budget. Measured: 707 tests against a cap of 400.
  const invariantIds = Array.isArray(opts.invariantIds)
    ? opts.invariantIds.filter((id) => typeof id === 'string' && id.length > 0)
    : [];
  const mentionsInvariant = (content) =>
    invariantIds.length === 0 || invariantIds.some((id) => content.includes(id));
  const testGlobs = Array.isArray(opts.testGlobs)
    ? opts.testGlobs.filter((g) => typeof g === 'string' && g.length > 0)
    : [];
  const useCustomGlobs = testGlobs.length > 0;

  const isTestPath = (rel) => {
    if (useCustomGlobs) return testGlobs.some((g) => matchSimpleGlob(g, rel));
    return DEFAULT_TEST_NAME_RE.test(rel);
  };

  const rootResolved = path.resolve(root);
  const rootPrefix = rootResolved.endsWith(path.sep) ? rootResolved : `${rootResolved}${path.sep}`;
  // A regular file resolves to its directory's real path plus its own name, so
  // one realpath per directory answers containment for every file in it.
  const directoryInsideRoot = new Map();
  const isRealPathInsideRoot = (absolute, isLink) => {
    if (isLink) return isPathInsideRoot(realRoot, fs.realpathSync.native(absolute));
    const directory = path.dirname(absolute);
    let inside = directoryInsideRoot.get(directory);
    if (inside === undefined) {
      inside = isPathInsideRoot(realRoot, fs.realpathSync.native(directory));
      directoryInsideRoot.set(directory, inside);
    }
    return inside;
  };

  const pushFile = (relPath, forceAsTest = false) => {
    const rel = String(relPath || '')
      .replace(/\\/g, '/')
      .replace(/^\.\//, '');
    if (!rel || offered.has(rel)) return;
    offered.add(rel);
    const absolute = path.resolve(rootResolved, rel);
    if (!absolute.startsWith(rootPrefix)) return;
    opts.observeInput?.(absolute, 'coverage-file');
    try {
      const lstat = fs.lstatSync(absolute);
      const isLink = lstat.isSymbolicLink();
      const stat = isLink ? fs.statSync(absolute) : lstat;
      // Not a file (directory, socket, symlink to a directory): never a
      // coverage candidate, so it is not a discard either.
      if (!stat.isFile()) return;
      // A symlink that leaves the root must not become evidence: an out-of-root
      // file naming an invariant would forge coverage for a test that is not in
      // this repo. Compared against the resolved root so a repo living under a
      // symlinked prefix (macOS /tmp) is not mistaken for an escape. Counted,
      // never silent.
      if (!isRealPathInsideRoot(absolute, isLink)) {
        discarded.outOfRoot += 1;
        return;
      }
      if (stat.size > MAX_FILE_BYTES) {
        discarded.oversize += 1;
        return;
      }
      // The budget bounds candidates, not visits: a directory or an
      // out-of-root path was never going to be evidence, so counting it as a
      // budget casualty would send the user to raise a cap that was not the
      // reason. Checked here so a file past the cap is never read either.
      if (seen.size >= maxFiles) {
        discarded.budget += 1;
        return;
      }
      const asTest = forceAsTest || isTestPath(rel);
      const content = opts.evidence
        ? opts.evidence.read(rel, absolute, stat, asTest)
        : fs.readFileSync(absolute, 'utf8');
      filesRead += 1;
      if (asTest) testFilesRead += 1;
      // A test that names no invariant is evidence of nothing: scan it, drop
      // it, and let it cost no budget.
      if (asTest && !mentionsInvariant(content)) {
        discarded.noInvariantMention += 1;
        return;
      }
      seen.add(rel);
      fileContents[rel] = content;
      if (asTest) testFiles.push(rel);
    } catch {
      // Unreadable (permissions, broken symlink, file moved mid-scan): counted,
      // never dropped in silence.
      discarded.unreadable += 1;
    }
  };

  // Tests FIRST, then production files.
  //
  // The order is load-bearing, not stylistic. `pushFile` stops at the file
  // budget (`coverage.maxFiles`, default 400), and a real repo has far more
  // production files than the budget — so walking facts first consumed the
  // whole budget and the test walk pushed nothing. Coverage then reported `testGlobsMissing: true`, which the
  // caller renders as "never-had-tests": a claim about the USER's repo that was
  // actually about our own budget. Measured on a 4511-file project: every
  // invariant reported uncovered while its test sat on disk with the invariant
  // id in the describe title. Tests are tens of files, not thousands, so giving
  // them the head of the budget costs the production scan nothing in practice.
  const testWalkRoots = useCustomGlobs
    ? ['.', 'tests', 'test', 'src', '__tests__', 'spec']
    : ['tests', 'test', 'src', '__tests__'];
  // Directories, deduplicated across overlapping walk roots. '.' contains
  // 'tests' and 'src', so the same directory is offered to the walk more than
  // once: counting each visit would report N subtrees where one exists. And a
  // directory refused at depth under one root may be entered from a nearer
  // root, so 'depth-limited' is only the ones NO walk ever entered.
  const dirs = {
    walked: new Set(),
    depthLimited: new Set(),
    unreadable: new Set(),
    complete: new Set(),
    observeInput: opts.observeInput,
  };
  for (const dir of testWalkRoots) {
    const absDir = path.join(root, dir === '.' ? '' : dir);
    opts.observeInput?.(absDir, 'coverage-directory');
    if (!fs.existsSync(absDir)) continue;
    walkTestFiles(
      absDir,
      dir === '.' ? '' : `${dir}/`,
      (rel) => {
        if (isTestPath(rel)) pushFile(rel, true);
      },
      0,
      dirs
    );
  }
  for (const dir of dirs.depthLimited) {
    if (!dirs.walked.has(dir)) discarded.depthLimited += 1;
  }
  for (const dir of dirs.unreadable) {
    if (!dirs.walked.has(dir)) discarded.unreadable += 1;
  }

  for (const file of facts?.files ?? []) {
    if (file?.path) pushFile(file.path);
  }

  // Echoed, not applied here: the roots are a declaration Domain compares the
  // scan against. Tooling filtering by them would hide the disagreement that is
  // the whole point of the declaration.
  const coverageRoots = Array.isArray(opts.coverageRoots)
    ? opts.coverageRoots.filter((r) => typeof r === 'string' && r.length > 0)
    : [];
  // A test that was read and names no invariant is a suite without evidence, not a
  // missing suite. With files left out at the cap, the scan cannot tell.
  const testGlobsMissing =
    testFiles.length === 0 && (testFilesRead === 0 || discarded.budget > 0);
  return {
    fileContents,
    testFiles,
    testGlobsMissing,
    ...(coverageRoots.length > 0 ? { coverageRoots } : {}),
    // Exhausted means the cap actually cost the user a file. Landing exactly
    // on the cap with nothing dropped is a full budget, not an exhausted one:
    // reporting it would tell the user to raise a cap that discarded nothing.
    coverageBudgetExhausted: discarded.budget > 0,
    stats: {
      filesRead,
      filesLoaded: seen.size,
      testFilesRetained: testFiles.length,
      testFilesRead,
      maxFiles,
      discarded,
    },
  };
}

/**
 * @param {string} dir
 * @param {string} relPrefix project-relative `dir`, '' or ending in '/'
 * @param {(rel: string) => void} onFile
 * @param {number} depth
 * @param {{
 *   walked: Set<string>,
 *   depthLimited: Set<string>,
 *   unreadable: Set<string>,
 *   complete: Set<string>,
 *   observeInput?: (absolute: string, kind: string) => void,
 * }} dirs `complete`: subtrees already walked to the bottom, so an overlapping
 *   walk root has nothing left to offer there.
 * @returns {boolean} true when no directory below was refused at the depth limit
 */
function walkTestFiles(dir, relPrefix, onFile, depth, dirs) {
  if (dirs.complete.has(dir)) return true;
  if (depth > MAX_WALK_DEPTH) {
    // The whole subtree is dropped here. Recorded by path, not counted: a
    // nearer walk root may still reach it within the depth limit.
    dirs.depthLimited.add(dir);
    return false;
  }
  dirs.observeInput?.(dir, 'coverage-directory');
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    dirs.unreadable.add(dir);
    return true;
  }
  dirs.walked.add(dir);
  let complete = true;
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const rel = `${relPrefix}${entry.name}`;
    if (entry.isDirectory()) {
      const child = path.join(dir, entry.name);
      if (!walkTestFiles(child, `${rel}/`, onFile, depth + 1, dirs)) complete = false;
      continue;
    }
    // Symlinks are candidates too: pushFile stats through them, so a broken one
    // is counted as unreadable instead of vanishing from the walk.
    if (!entry.isFile() && !entry.isSymbolicLink()) continue;
    onFile(rel);
  }
  if (complete) dirs.complete.add(dir);
  return complete;
}
