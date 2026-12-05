import fs from 'node:fs';
import path from 'node:path';
import { readPnpmWorkspacePackageGlobs } from './package-manager.mjs';

export function normalizeRel(value) {
  return value.split(path.sep).join('/');
}

export function readJsonc(file) {
  try {
    const text = fs
      .readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/,\s*([}\]])/g, '$1');
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function readPackageJson(root) {
  const file = path.join(root, 'package.json');
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Workspace roots named by a manifest (package.json workspaces, pnpm-workspace.yaml,
 * rush.json, lerna.json). Conventional directory guesses are not declared.
 */
export function detectDeclaredWorkspaces(root) {
  const dirs = new Set();
  const addGlob = (glob) => {
    if (typeof glob !== 'string') return;
    const beforeStar = glob.split('*')[0].replace(/\/+$/, '');
    if (beforeStar && beforeStar !== '.') dirs.add(normalizeRel(beforeStar));
  };
  const addTop = (rel) => {
    if (typeof rel !== 'string') return;
    const top = rel.split(/[/\\]/).filter(Boolean)[0];
    if (top && top !== '.') dirs.add(normalizeRel(top));
  };

  const pkg = readPackageJson(root);
  const ws = Array.isArray(pkg?.workspaces) ? pkg.workspaces : pkg?.workspaces?.packages;
  if (Array.isArray(ws)) ws.forEach(addGlob);

  const pnpmGlobs = readPnpmWorkspacePackageGlobs(root);
  if (Array.isArray(pnpmGlobs)) pnpmGlobs.forEach(addGlob);

  const rush = readJsonc(path.join(root, 'rush.json'));
  for (const project of rush?.projects ?? []) {
    if (typeof project?.projectFolder === 'string') addTop(project.projectFolder);
  }

  const lerna = readJsonc(path.join(root, 'lerna.json'));
  if (Array.isArray(lerna?.packages)) lerna.packages.forEach(addGlob);

  return [...dirs];
}

const CONVENTIONAL_WORKSPACE_DIRS = [
  'packages', 'apps', 'plugins', 'services', 'server', 'servers', 'server-plugins',
  'libs', 'lib', 'modules', 'foundations', 'pods', 'models', 'clients', 'sdks',
  'tools', 'tooling', 'desktop', 'common',
];

export function detectWorkspaces(root) {
  const declared = detectDeclaredWorkspaces(root);
  if (declared.length > 0) return declared;
  const dirs = [];
  for (const name of CONVENTIONAL_WORKSPACE_DIRS) {
    const abs = path.join(root, name);
    if (fs.statSync(abs, { throwIfNoEntry: false })?.isDirectory() && dirContainsPackageJson(abs, 2)) {
      dirs.push(name);
    }
  }
  return dirs;
}

/** True when a declared workspace root actually contains a package. */
export function workspaceDirsHavePackages(root, dirs) {
  return (dirs ?? []).some((dir) => dirContainsPackageJson(path.join(root, dir), 3));
}

/** True if dir (or a child within maxDepth) has a package.json — multi-package root signal. */
function dirContainsPackageJson(dir, maxDepth) {
  try {
    if (fs.existsSync(path.join(dir, 'package.json'))) return true;
    if (maxDepth <= 0) return false;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      if (dirContainsPackageJson(path.join(dir, entry.name), maxDepth - 1)) return true;
    }
  } catch {
    return false;
  }
  return false;
}

const SKIP_DIR_NAMES = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.git',
  '.next',
  '.turbo',
  '.cache',
  'vendor',
  '__pycache__',
]);

/**
 * Non-product trees — same convention as the governed check walk
 * (`isSkippedSourceDir` in scan-files). Start/recommend/discovery must not
 * treat playground, fixtures, scaffolds, or tests as production architecture.
 */
const NON_PRODUCT_SOURCE_DIR_NAMES = new Set([
  'bench',
  'benches',
  'benchmark',
  'benchmarks',
  'docs',
  'documentation',
  'example',
  'examples',
  'fixture',
  'fixtures',
  'testdata',
  'playground',
  'scaffold',
  'scaffolds',
  '__tests__',
  '__mocks__',
  'e2e',
  'test',
  'tests',
]);

export function isNonProductRelativePath(relPath) {
  return String(relPath)
    .split(/[/\\]/)
    .filter(Boolean)
    .some((token) => NON_PRODUCT_SOURCE_DIR_NAMES.has(token.toLowerCase()));
}

/** Check-walk skip: vendor/build plus non-product fixture trees. */
export function isSkippedSourceDir(name) {
  return (
    name === 'node_modules' ||
    name === 'dist' ||
    name === 'coverage' ||
    NON_PRODUCT_SOURCE_DIR_NAMES.has(name)
  );
}

export function dirHasTsSources(dir, maxDepth) {
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && /\.(tsx?|jsx?|mts|cts)$/i.test(entry.name)) return true;
      if (!entry.isDirectory()) continue;
      if (SKIP_DIR_NAMES.has(entry.name) || entry.name.startsWith('.')) continue;
      if (isSkippedSourceDir(entry.name)) continue;
      if (maxDepth > 0 && dirHasTsSources(path.join(dir, entry.name), maxDepth - 1)) return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Discover package roots that contain TypeScript/JS sources (polyglot-safe).
 * Returns relative paths (e.g. remotion-composer, packages/ui). Caps depth/count
 * to avoid scanning huge trees. Universal — no project-specific names.
 */
export function detectTsPackageRoots(root, options = {}) {
  const maxDepth = options.maxDepth ?? 3;
  const maxRoots = options.maxRoots ?? 40;
  const found = [];

  const visit = (abs, rel, depth) => {
    if (found.length >= maxRoots || depth > maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    const hasPkg = entries.some((e) => e.isFile() && e.name === 'package.json');
    if (hasPkg && rel && dirHasTsSources(abs, 3)) {
      found.push(rel.split(path.sep).join('/'));
      // Do not descend into nested packages under an already-selected package root
      // unless maxDepth allows and we want monorepo packages/* children — still scan children
      // for nested packages (packages/foo).
    }
    if (depth >= maxDepth) return;
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (SKIP_DIR_NAMES.has(entry.name) || entry.name.startsWith('.')) continue;
      // Skip agent skill asset trees and non-product fixture/playground/test trees.
      if (
        entry.name === 'skills' ||
        entry.name === 'templates' ||
        isSkippedSourceDir(entry.name)
      ) {
        continue;
      }
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      visit(path.join(abs, entry.name), childRel, depth + 1);
    }
  };

  visit(root, '', 0);
  // Also treat root itself if it has package.json + TS
  if (fs.existsSync(path.join(root, 'package.json')) && dirHasTsSources(root, 2)) {
    if (!found.includes('.')) {
      // Prefer explicit '.' only when no nested packages found
      if (found.length === 0) found.push('.');
    }
  }
  return [...new Set(found)].sort();
}

/**
 * Merge workspace globs with TS package roots. If workspaces alone would miss
 * all TS (or are empty), fill from detectTsPackageRoots.
 */
export function resolveIncludeRoots(root) {
  const workspaces = detectWorkspaces(root);
  const tsRoots = detectTsPackageRoots(root);
  if (workspaces.length === 0) {
    if (tsRoots.length > 0) return tsRoots.filter((r) => r !== '.' && !isNonProductRelativePath(r));
    return [];
  }
  // Workspaces present: keep them, add TS package roots not covered by a workspace prefix
  const merged = new Set(workspaces);
  for (const tr of tsRoots) {
    if (tr === '.') continue;
    const covered = workspaces.some(
      (w) => tr === w || tr.startsWith(`${w}/`) || w.startsWith(`${tr}/`)
    );
    if (!covered) merged.add(tr.split('/')[0]); // top segment if nested
    // Prefer full package path when it's a direct child
    if (!tr.includes('/') || workspaces.includes(tr.split('/')[0])) {
      if (fs.existsSync(path.join(root, tr, 'package.json'))) merged.add(tr);
    }
  }
  return [...merged].filter((entry) => !isNonProductRelativePath(entry));
}

