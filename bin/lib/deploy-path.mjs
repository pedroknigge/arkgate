/**
 * Production deploy-path quality signals (install modularization).
 */
import fs from 'node:fs';
import path from 'node:path';
import { ciWorkflowFiles } from './ci-workflow-files.mjs';
import { readPackageJson, packageScriptsHaveTypecheck, someNestedPackageJson } from './gate-files.mjs';

const LINT_SCRIPTS = ['lint', 'lint:ci', 'check:lint', 'eslint'];
const TYPECHECK_SCRIPTS = ['typecheck', 'type-check', 'check:types', 'tsc'];

/**
 * Production deploy path quality (universal — any consumer repo).
 * Detects when the production build host runs ESLint / typecheck as part of
 * `build` (e.g. Next.js "Linting and checking validity of types") so failures
 * surface first on Vercel/Netlify/etc. unless CI/pre-merge runs the same checks.
 * Framework signals only (deps + scripts + config) — never project-specific.
 *
 * @returns {{
 *   embedsLintInBuild: boolean,
 *   embedsTypecheckInBuild: boolean,
 *   engines: string[],
 *   hasLintScript: boolean,
 *   hasTypecheckScript: boolean,
 *   lintScript: string | null,
 *   typecheckScript: string | null,
 *   ciRunsLint: boolean,
 *   ciRunsTypecheck: boolean,
 *   eslintIgnoreDuringBuilds: boolean,
 * }}
 */
export function detectDeployPathQuality(root) {
  const pkg = readPackageJson(root) || {};
  const deps = {
    ...(pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {}),
    ...(pkg.devDependencies && typeof pkg.devDependencies === 'object' ? pkg.devDependencies : {}),
    ...(pkg.peerDependencies && typeof pkg.peerDependencies === 'object' ? pkg.peerDependencies : {}),
  };
  const scripts =
    pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
  const buildScript = typeof scripts.build === 'string' ? scripts.build : '';

  const engines = [];
  // Next.js production build runs ESLint + typecheck by default (unless opted out).
  if (deps.next || /\bnext\s+build\b/.test(buildScript)) engines.push('next');
  // Nuxt 3+ can lint via modules; only flag when build clearly invokes nuxt build + eslint tooling present.
  if ((deps.nuxt || deps['nuxt3'] || /\bnuxt\s+build\b/.test(buildScript)) && (deps.eslint || hasEslintConfig(root))) {
    engines.push('nuxt');
  }
  // Create React App historically failed build on ESLint errors.
  if (deps['react-scripts'] || /\breact-scripts\s+build\b/.test(buildScript)) engines.push('cra');

  const eslintIgnoreDuringBuilds = engines.includes('next') && nextIgnoresEslintDuringBuilds(root);
  const embedsLintInBuild = engines.length > 0 && !eslintIgnoreDuringBuilds;
  // Next still typechecks during build even when eslint.ignoreDuringBuilds is true.
  const embedsTypecheckInBuild = engines.includes('next') || engines.includes('nuxt');

  const declares = (s, name) => typeof s[name] === 'string' && Boolean(s[name].trim());
  const scriptHasLint = (s) => LINT_SCRIPTS.some((name) => declares(s, name));
  // CI runs at the root, so it can call only a script of the root package, by its own name.
  const lintScript = LINT_SCRIPTS.find((name) => declares(scripts, name)) ?? null;
  const typecheckScript =
    TYPECHECK_SCRIPTS.find((name) => packageScriptsHaveTypecheck({ [name]: scripts[name] })) ?? null;

  let hasLintScript = scriptHasLint(scripts);
  let hasTypecheckScript = packageScriptsHaveTypecheck(scripts);
  const packageLintScripts = [];
  // Monorepo: package-level scripts count (apps/web, packages/ui, …).
  someNestedPackageJson(root, (nested, dir) => {
    const ns = nested.scripts && typeof nested.scripts === 'object' ? nested.scripts : {};
    if (scriptHasLint(ns)) {
      hasLintScript = true;
      packageLintScripts.push(path.relative(root, dir).split(path.sep).join('/'));
    }
    if (packageScriptsHaveTypecheck(ns)) hasTypecheckScript = true;
    const nd = {
      ...(nested.dependencies || {}),
      ...(nested.devDependencies || {}),
    };
    if (nd.next && !engines.includes('next')) engines.push('next');
  });

  const ciTexts = collectCiWorkflowTexts(root);
  const ciJoined = ciTexts.join('\n');
  const ciRunsLint =
    ciTexts.length > 0 &&
    (/\bnpm\s+run\s+lint\b/i.test(ciJoined) ||
      /\bpnpm\s+(?:run\s+)?lint\b/i.test(ciJoined) ||
      /\byarn\s+(?:run\s+)?lint\b/i.test(ciJoined) ||
      /\bbun\s+run\s+lint\b/i.test(ciJoined) ||
      /\beslint\b/i.test(ciJoined) ||
      /\blint:ci\b/i.test(ciJoined) ||
      /\bcheck:lint\b/i.test(ciJoined) ||
      // package-level: working-directory + lint, or path/filter lint
      (packageLintScripts.length > 0 &&
        packageLintScripts.some((p) => ciJoined.includes(p) && /lint/i.test(ciJoined))));
  const ciRunsTypecheck =
    ciTexts.length > 0 &&
    (/\btypecheck\b/i.test(ciJoined) ||
      /\btype-check\b/i.test(ciJoined) ||
      /\bcheck:types\b/i.test(ciJoined) ||
      /\btsc\s+--noEmit\b/i.test(ciJoined) ||
      /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?tsc\b/i.test(ciJoined));

  return {
    embedsLintInBuild,
    embedsTypecheckInBuild,
    engines,
    hasLintScript,
    hasTypecheckScript,
    lintScript,
    typecheckScript,
    ciRunsLint,
    ciRunsTypecheck,
    eslintIgnoreDuringBuilds,
    hasCiWorkflows: ciTexts.length > 0,
    packageLintScripts,
  };
}

function hasEslintConfig(root) {
  return [
    'eslint.config.mjs',
    'eslint.config.js',
    'eslint.config.cjs',
    'eslint.config.ts',
    '.eslintrc.json',
    '.eslintrc.cjs',
    '.eslintrc.js',
    '.eslintrc.yml',
    '.eslintrc.yaml',
  ].some((f) => fs.existsSync(path.join(root, f)));
}

/** next.config.* eslint.ignoreDuringBuilds: true → production build will not fail on ESLint. */
function nextIgnoresEslintDuringBuilds(root) {
  const names = [
    'next.config.ts',
    'next.config.mts',
    'next.config.js',
    'next.config.mjs',
    'next.config.cjs',
  ];
  for (const name of names) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue;
    try {
      const text = fs.readFileSync(file, 'utf8');
      // Common patterns: ignoreDuringBuilds: true | ignoreDuringBuilds: true,
      if (/ignoreDuringBuilds\s*:\s*true/.test(text)) return true;
    } catch {
      /* ignore */
    }
  }
  return false;
}

function collectCiWorkflowTexts(root) {
  const texts = [];
  const pushFile = (rel) => {
    try {
      const full = path.join(root, rel);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        texts.push(fs.readFileSync(full, 'utf8'));
      }
    } catch {
      /* ignore */
    }
  };
  pushFile('.gitlab-ci.yml');
  pushFile('bitbucket-pipelines.yml');
  pushFile('azure-pipelines.yml');
  pushFile('.circleci/config.yml');
  texts.push(...ciWorkflowFiles(root).map(({ text }) => text));
  return texts;
}

