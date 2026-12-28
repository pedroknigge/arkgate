/**
 * Package-manager detection and emitted install/run command shapes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { globToRegExp } from '../ark-layer-match.mjs';
import { plannedProjectRoot } from './ci-workflow-files.mjs';

/** The three package managers Ark emits commands for. */
const LOCKFILES = { pnpm: 'pnpm-lock.yaml', yarn: 'yarn.lock', npm: 'package-lock.json', bun: 'bun.lock' };
/** Bun can ship either textual `bun.lock` (1.2+) or binary `bun.lockb`. */
const BUN_LOCKFILES = ['bun.lock', 'bun.lockb'];

function readPackageJson(root) {
  const file = path.join(root, 'package.json');
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * The Corepack `packageManager` field (and the newer `devEngines.packageManager`) is the
 * project's OWN authoritative statement of its package manager. When present it wins over any
 * lockfile guess. Returns 'pnpm' | 'yarn' | 'npm' | undefined.
 */
function declaredPackageManager(root) {
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  } catch {
    return undefined;
  }
  const raw =
    (typeof pkg.packageManager === 'string' ? pkg.packageManager.split('@')[0] : undefined) ??
    (typeof pkg.devEngines?.packageManager?.name === 'string'
      ? pkg.devEngines.packageManager.name
      : undefined);
  const name = raw?.trim().toLowerCase();
  return name === 'pnpm' || name === 'yarn' || name === 'npm' || name === 'bun' ? name : undefined;
}

/**
 * Bun is detected but not driven: `bun install` never runs from start (#415 — npm in a
 * bun workspace dies on EUNSUPPORTEDPROTOCOL `catalog:`). A bun repo must not pass as
 * npm: bun.lock / bun.lockb anywhere in the root, a `packageManager` / devEngines
 * declaration naming bun, or a bun workspace that contains the root. Returns 'bun' | null.
 */
export function detectBunPackageManager(root) {
  if (declaredPackageManager(root) === 'bun') return 'bun';
  if (BUN_LOCKFILES.some((file) => fs.existsSync(path.join(root, file)))) return 'bun';
  return detectPackageManager(root) === 'bun' ? 'bun' : null;
}

/** Lockfiles present in the project root, in { pnpm, yarn, npm } key order. */
export function presentLockfiles(root) {
  return Object.entries(LOCKFILES)
    .filter(([, file]) => fs.existsSync(path.join(root, file)))
    .map(([pm]) => pm);
}

/**
 * Detect the project's package manager: 'pnpm' | 'yarn' | 'npm'.
 *
 * Priority: (1) the `packageManager` / `devEngines` field (the project's own declaration);
 * (2) a single lockfile; (3) on CONFLICT (more than one lockfile and no declaration) prefer
 * npm whenever a package-lock.json is present. Rationale: `npx` runs fine inside a pnpm/yarn
 * repo, but `pnpm exec` / `yarn` in an npm repo BREAKS (frozen-lockfile / no-TTY / a spurious
 * pnpm-lock). So a stray pnpm-lock.yaml left in an npm project must NOT hijack it into pnpm —
 * package-lock.json wins the tie, and the field is the escape hatch for a genuine pnpm repo
 * that still carries a package-lock.json. A directory that says nothing uses the package
 * manager of the workspace it is a member of. Falls back to npm when nothing is detectable.
 */
export function detectPackageManager(root) {
  return packageManagerEvidence(root).pm;
}

/** The package manager, and the directory whose field or lockfile names it. */
export function packageManagerEvidence(root) {
  const own = ownPackageManager(root);
  if (own) return { pm: own, dir: root };
  const workspace = memberWorkspaceRoot(plannedProjectRoot(root));
  const inherited = workspace && ownPackageManager(workspace);
  if (inherited) return { pm: inherited, dir: workspace };
  // Without a lockfile the workspace manifest itself names pnpm.
  if (workspace && isPnpmWorkspaceRoot(workspace)) return { pm: 'pnpm', dir: workspace };
  return { pm: 'npm', dir: workspace ?? root };
}

/** What this directory itself says, or null. */
function ownPackageManager(root) {
  const declared = declaredPackageManager(root);
  if (declared) return declared;
  // A binary bun.lockb alone never shows up in LOCKFILES above; only claim bun when no
  // pnpm/yarn/npm lockfile also claims the root (existing tie logic keeps npm's win).
  if (BUN_LOCKFILES.some((file) => fs.existsSync(path.join(root, file)))) {
    if (presentLockfiles(root).length === 0) return 'bun';
  }
  const locks = presentLockfiles(root);
  if (locks.length <= 1) return locks[0] ?? null;
  if (locks.includes('npm')) return 'npm';
  return locks[0]; // pnpm over yarn when only those two collide
}

// pnpm 10+ `pnpm exec` runs a deps-status pre-check that fails with ERR_PNPM_IGNORED_BUILDS
// when the repo has un-approved native build scripts (sharp, esbuild, tailwind oxide, …) —
// the common state of real pnpm apps. Skip that gate so Ark's emitted commands still run.
const PNPM_EXEC = 'pnpm --config.verify-deps-before-run=false exec';
const RUNNER_BY_PM = { pnpm: PNPM_EXEC, yarn: 'yarn', npm: 'npx', bun: 'bunx' };

/**
 * The command prefix that runs an INSTALLED package binary, matched to the project's
 * package manager. `npx` is used for npm and as the safe fallback.
 *
 * This is the single source of truth that makes every command Ark EMITS — the AGENTS.md
 * contract, .mcp.json, the Claude/Codex hooks, the check:architecture script, the
 * SessionStart summary and every console hint — respect a pnpm-only or yarn repo instead
 * of hardcoding `npx`. (A "pnpm only, never npx" repo treats an emitted `npx` as a policy
 * violation.) `packageManager()` in ark-check.mjs builds the CI-workflow variant on the
 * same detection.
 */
export function execRunner(root) {
  if (!arkgateIsProjectDependency(root)) return pinnedArkgateRunner();
  return RUNNER_BY_PM[detectPackageManager(root)];
}

/** The exact arkgate version that ships this CLI (the package.json next to bin/). */
export function shippedArkgateVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    return typeof pkg.version === 'string' && pkg.version ? pkg.version : null;
  } catch {
    return null;
  }
}

/**
 * True when the project resolves arkgate locally: a `dependencies` / `devDependencies` entry,
 * an installed node_modules/arkgate, or the arkgate package itself (self-host). Only then
 * does a bare `npx ark-check` / `pnpm exec` / `yarn` runner reach this package's bins.
 */
export function arkgateIsProjectDependency(root) {
  // An installed copy (node_modules/arkgate) also resolves the local runner.
  if (fs.existsSync(path.join(root, 'node_modules', 'arkgate', 'package.json'))) return true;
  const pkg = readPackageJson(root);
  if (!pkg || typeof pkg !== 'object') return false;
  if (pkg.name === 'arkgate') return true;
  return [pkg.dependencies, pkg.devDependencies].some(
    (deps) => deps && typeof deps === 'object' && typeof deps.arkgate === 'string'
  );
}

/**
 * True when the project runner in `root` is known to reach this very version. A pin that is not
 * installed, or an installed copy of another version, runs other code than the running CLI.
 */
export function localRunnerIsThisVersion(root) {
  if (readPackageJson(root)?.name === 'arkgate') return true;
  const installed = readPackageJson(path.join(root, 'node_modules', 'arkgate'))?.version;
  if (installed) return installed === shippedArkgateVersion();
  // Plug'n'Play keeps no node_modules; the pin is the only evidence there.
  return fs.existsSync(path.join(root, '.pnp.cjs')) && arkgateIsProjectDependency(root);
}

/** `arkgate@<exact shipped version>` — the package an unpinned project runs through npx. */
function pinnedArkgateSpec(version = shippedArkgateVersion()) {
  return version ? `arkgate@${version}` : 'arkgate';
}

/**
 * Runner for a project that does not pin arkgate. Bare `npx ark-check` asks npm for a
 * package named `ark-check` (404) or runs a stale global copy; `-p arkgate@<exact>` names the
 * package that owns the bin, and `-y` keeps CI and host hooks from blocking on a prompt.
 */
export function pinnedArkgateRunner(version) {
  return `npx -y -p ${pinnedArkgateSpec(version)}`;
}

/**
 * Honest fail-closed signal for the fall-through case (#395): a fresh worktree without
 * `node_modules/arkgate` lets `<runner> arkgate-mcp` answer from a stale global whose
 * version does not satisfy the project's pin. A gate running the wrong version is not
 * containing anything — the hook refuses loudly instead of denying with schema noise.
 *
 * Deliberately narrow: when the local install EXISTS, the project runner resolves it and
 * a direct invocation of another binary is deliberate (test harness, self-host dev) — the
 * running version is not evidence of a fall-through, so no deny. Returns the warning
 * message, or null when there is nothing to compare.
 */
export function staleGlobalArkgateWarning(root) {
  const running = shippedArkgateVersion();
  if (!running) return null;
  if (fs.existsSync(path.join(root, 'node_modules', 'arkgate', 'package.json'))) return null;
  const pkg = readPackageJson(root);
  const declaredRaw =
    typeof pkg?.dependencies?.arkgate === 'string'
      ? pkg.dependencies.arkgate
      : typeof pkg?.devDependencies?.arkgate === 'string'
        ? pkg.devDependencies.arkgate
        : null;
  if (!declaredRaw) return null;
  const declared = declaredRaw.match(/(\d+\.\d+\.\d+)/)?.[1] ?? null;
  if (!declared) return null; // file:/link:/workspace:/dist-tag — not numerically comparable
  if (arkgateSpecSatisfiesRange(declaredRaw, running)) return null;
  return [
    `Ark architecture gate denied fail-closed: the running arkgate-mcp is ${running}, but this project pins ${declaredRaw} and has no local install in this worktree.`,
    'A gate running the wrong version is not containing anything — it denies with schema noise instead of enforcing this repo\'s contract.',
    `Fix: install the project's arkgate (the package manager's install command in this worktree), then retry the same write.`,
    '[WRITE_GATE_STALE_GLOBAL]',
  ].join('\n');
}

const COMPARATOR = /^(\^|~|>=|<=|>|<|=)?v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+].*)?$/;

/** Comparators joined by spaces (all must hold) and `||` (one must hold). */
function arkgateSpecSatisfiesRange(spec, version) {
  const running = versionTriple(version);
  if (!running) return false;
  return spec.split('||').some((alternative) => {
    const comparators = alternative.trim().replace(/([\^~<>=])\s+/g, '$1').split(/\s+/);
    return comparators.every((comparator) => comparatorHolds(comparator, running));
  });
}

function comparatorHolds(comparator, running) {
  const match = comparator.match(COMPARATOR);
  if (!match) {
    // `workspace:X.Y.Z`, a tarball URL, a hyphen range: only the exact version is evidence.
    const embedded = versionTriple(comparator);
    return embedded !== null && cmp(running, embedded) === 0;
  }
  const [, operator, ...parts] = match;
  const declared = parts.map((part) => Number(part ?? 0));
  const order = cmp(running, declared);
  switch (operator) {
    case '^':
      return declared[0] === running[0] && order >= 0;
    case '~':
      return declared[0] === running[0] && declared[1] === running[1] && order >= 0;
    case '>=':
      return order >= 0;
    case '<=':
      return order <= 0;
    case '<':
      return order < 0;
    case '>':
      // `>4` starts at 5.0.0, not after 4.0.0; a partial version is no evidence here.
      return parts[2] !== undefined && order > 0;
    default:
      return order === 0;
  }
}

function versionTriple(value) {
  return value.match(/(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number) ?? null;
}

function cmp(left, right) {
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return left[index] > right[index] ? 1 : -1;
  }
  return 0;
}

/**
 * Number of runner arguments before the bin: the pinned form of npx, or `--silent` and `run` of Yarn.
 */
export function runnerPrefixLength(runner, args) {
  if (runner === 'npx') return npxArkgatePrefixLength(args);
  if (runner !== 'yarn' || !Array.isArray(args)) return 0;
  const silent = args[0] === '--silent' || args[0] === '-s' ? 1 : 0;
  return args[silent] === 'run' ? silent + 1 : silent;
}

/**
 * Number of npx arguments before the bin: 0 for `npx <bin>`, more for the pinned form
 * (`npx -y -p arkgate@x <bin>`, `--yes`, `--package arkgate@x`, `--package=arkgate@x`).
 */
export function npxArkgatePrefixLength(args) {
  if (!Array.isArray(args)) return 0;
  let index = 0;
  if (args[index] === '-y' || args[index] === '--yes') index += 1;
  const flag = args[index];
  if ((flag === '-p' || flag === '--package') && /^arkgate(?:@\S+)?$/.test(args[index + 1] ?? '')) {
    return index + 2;
  }
  if (typeof flag === 'string' && /^--package=arkgate(?:@\S+)?$/.test(flag)) return index + 1;
  return 0;
}

/** Full runnable command string for an installed Ark binary, package-manager aware. */
export function arkCommand(root, bin, argsStr = '') {
  return `${execRunner(root)} ${bin}${argsStr ? ` ${argsStr}` : ''}`;
}

/**
 * Run an Ark binary from package `arkgate` when local bins may be missing.
 * Bare `npx arkgate-check` 404s — npx treats that bin name as its own package.
 * Pass `packageSpec` (e.g. `arkgate@4.8.19`) when Age blocked a local add.
 */
export function arkPackageRecoveryCommand(bin, argsStr = '', packageSpec) {
  const spec =
    typeof packageSpec === 'string' && packageSpec.trim() ? packageSpec.trim() : 'arkgate';
  return `npx --package=${spec} ${bin}${argsStr ? ` ${argsStr}` : ''}`;
}

/**
 * Split { command, args } form for JSON/TOML configs (.mcp.json, config.toml) that spawn
 * the binary directly. `pnpm exec ark-mcp` becomes command "pnpm" + args ["exec","ark-mcp",…]
 * so the runner is a real argv[0], not a space-joined string a shell would mis-split.
 */
export function execCommandParts(root, bin, binArgs = []) {
  const runner = execRunner(root);
  if (runner === PNPM_EXEC || runner.startsWith('pnpm ')) {
    return {
      command: 'pnpm',
      args: ['--config.verify-deps-before-run=false', 'exec', bin, ...binArgs],
    };
  }
  if (runner === 'yarn') return { command: 'yarn', args: [bin, ...binArgs] };
  if (runner === 'bunx') return { command: 'bunx', args: [bin, ...binArgs] };
  // Pinned form (`npx -y -p arkgate@x`) keeps its prefix as real argv entries.
  return { command: 'npx', args: [...runner.split(' ').slice(1), bin, ...binArgs] };
}

/**
 * Globs under `packages:` in pnpm-workspace.yaml.
 * `null` when the file is missing or has no `packages:` key (settings only:
 * allowBuilds, catalog, minimumReleaseAge). `[]` when the key is present and
 * lists nothing. A settings-only file is not a workspace (#376). Reads the block
 * list, indented or not, and the flow list.
 */
export function readPnpmWorkspacePackageGlobs(root) {
  const file = path.join(root, 'pnpm-workspace.yaml');
  if (!fs.existsSync(file)) return null;
  const globs = [];
  let inPackages = false;
  let inFlowList = false;
  let sawKey = false;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    let line = raw.replace(/(^|\s)#.*$/, '');
    const keyMatch = line.match(/^(['"]?)([A-Za-z0-9_-]+)\1\s*:(.*)$/);
    if (keyMatch) {
      inPackages = keyMatch[2] === 'packages';
      inFlowList = false;
      if (inPackages) sawKey = true;
      line = keyMatch[3];
    }
    if (!inPackages) continue;
    inFlowList ||= /^\s*\[/.test(line);
    if (inFlowList) {
      for (const item of line.matchAll(/'([^']*)'|"([^"]*)"|[^\s,[\]'"]+/g)) globs.push(item[1] ?? item[2] ?? item[0]);
      continue;
    }
    const item = line.match(/^\s*-\s+(['"]?)(.+?)\1\s*$/);
    if (item) globs.push(item[2].trim());
  }
  return sawKey ? globs : null;
}

/** Yarn 1 and Yarn 2+ share a name but not their flags. `unknown` when nothing tells them apart. */
function yarnGeneration(root) {
  const { dir } = packageManagerEvidence(root);
  if (fs.existsSync(path.join(dir, '.yarnrc.yml'))) return 'berry';
  const pkg = readPackageJson(dir);
  const declared = String(pkg?.packageManager ?? '').match(/^yarn@(\d+)/)?.[1]
    ?? String(pkg?.devEngines?.packageManager?.version ?? '').match(/\d+/)?.[0];
  if (declared) return Number(declared) >= 2 ? 'berry' : 'classic';
  let lockfile = '';
  try {
    lockfile = fs.readFileSync(path.join(dir, LOCKFILES.yarn), 'utf8');
  } catch {
    // No lockfile yet.
  }
  if (/^__metadata:/m.test(lockfile)) return 'berry';
  return /^# yarn lockfile v1$/m.test(lockfile) ? 'classic' : 'unknown';
}

/**
 * Runner for a host hook. The host reads the decision from stdout, and Yarn 1 prints its own
 * lines there unless it gets `--silent`. Yarn 2+ prints none and refuses that flag.
 */
export function hookRunner(root) {
  const runner = execRunner(root);
  return runner === 'yarn' && yarnGeneration(root) === 'classic' ? 'yarn --silent' : runner;
}

/**
 * The package manager can bring its own Node.js, so `node` alone may not be on PATH: Bun, and pnpm
 * with a Node.js version of its own.
 */
function runnerBringsNode(root) {
  const { pm, dir } = packageManagerEvidence(root);
  if (pm !== 'pnpm') return pm === 'bun';
  return [root, dir].some((directory) => {
    const settings = ['.npmrc', 'pnpm-workspace.yaml'].map((name) => {
      const file = path.join(directory, name);
      return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    });
    const pkg = readPackageJson(directory);
    return (
      settings.some((text) => /^\s*(?:use-node-version|useNodeVersion|executionEnv)\s*[=:]/m.test(text)) ||
      Boolean(pkg?.pnpm?.executionEnv ?? pkg?.devEngines?.runtime)
    );
  });
}

/** `node` can load the arkgate that is installed in `root` itself. The copy that `ark start` plans in has no packages. */
function startsWithoutRunner(root) {
  const project = plannedProjectRoot(root);
  return fs.existsSync(path.join(project, INSTALLED_MCP_LAUNCHER)) && !hasPnpFile(project) && !runnerBringsNode(root);
}

const DIRECT_HOOK_START =
  /^node -e "\(async\(\)=>import\([^"]*'arkgate\/package\.json'[^"]*spawnSync\('([^']+) arkgate-mcp '[^"]*" (?=arkgate-mcp )/;

/**
 * Command of a host hook. With arkgate installed in the project, `node` loads the launcher in its
 * own process: a package runner adds 0.5 s or more to each hook. The search starts at the first
 * variable of `rootEnv` that the host set, else at the working directory, and goes up.
 *
 * The file is committed, so the same text must also serve a checkout without node_modules and
 * another operating system: when the launcher does not load, the package runner starts it, as
 * before. The program has no `$`, `%`, backtick or double quote, so sh, PowerShell, and cmd.exe
 * read it the same way.
 */
export function hookCommand(root, args, rootEnv = []) {
  const runner = `${hookRunner(root)} arkgate-mcp`;
  if (!startsWithoutRunner(root)) return `${runner} ${args}`;
  const from = [...rootEnv.map((name) => `process.env.${name}`), "'.'"].join('||');
  const program =
    `(async()=>import(require('url').pathToFileURL(require.resolve('arkgate/package.json',{paths:[${from}]})+'/../${MCP_LAUNCHER}')))()` +
    `.catch(()=>{process.exitCode=require('child_process').spawnSync('${runner} '+process.argv.slice(2).join(' '),{shell:true,stdio:'inherit'}).status??1})`;
  return `node -e "${program}" arkgate-mcp ${args}`;
}

/** The same hook command through its package runner. A command that is not a direct start is returned as it is. */
export function viaHookRunner(command) {
  return command.replace(DIRECT_HOOK_START, '$1 ');
}

/**
 * True when this directory is a pnpm workspace root (needs `pnpm add -w` for root deps).
 * A `packages:` key is pnpm workspace mode, even when those directories are not
 * on disk yet. A settings-only file is not a workspace. Nested packages under
 * the workspace are not roots.
 */
export function isPnpmWorkspaceRoot(root) {
  return Array.isArray(readPnpmWorkspacePackageGlobs(root));
}

/**
 * True when package.json declares npm/yarn workspaces (yarn classic needs `-W` at root).
 */
function isNpmYarnWorkspaceRoot(root) {
  return npmYarnWorkspaceGlobs(root) !== null;
}

function npmYarnWorkspaceGlobs(root) {
  const workspaces = readPackageJson(root)?.workspaces;
  if (Array.isArray(workspaces)) return workspaces;
  return Array.isArray(workspaces?.packages) ? workspaces.packages : null;
}

/** Yarn 1 refuses `add` at a workspace root without `-W`; Yarn 2+ refuses `-W`. */
function yarnNeedsWorkspaceFlag(root) {
  return isNpmYarnWorkspaceRoot(root) && yarnGeneration(root) !== 'berry';
}

/**
 * Nearest workspace that lists this directory as a package, or null. An example or a fixture
 * inside a workspace repository that no glob lists is a project of its own.
 */
function memberWorkspaceRoot(root) {
  for (let workspace = enclosingWorkspaceRoot(root); workspace; workspace = enclosingWorkspaceRoot(workspace)) {
    const relative = path.relative(workspace, path.resolve(root)).split(path.sep).join('/');
    const globs = (readPnpmWorkspacePackageGlobs(workspace) ?? npmYarnWorkspaceGlobs(workspace) ?? [])
      .filter((glob) => typeof glob === 'string')
      .map((glob) => ({
        excludes: glob.startsWith('!'),
        expression: globToRegExp(glob.replace(/^!/, '').replace(/^\.\//, '').replace(/\/+$/, '')),
      }));
    const lists = (excludes) =>
      globs.some((glob) => glob.excludes === excludes && glob.expression.test(relative));
    if (lists(false) && !lists(true)) return workspace;
  }
  return null;
}

/** Nearest ancestor that declares a package-manager workspace, or null. */
function enclosingWorkspaceRoot(root) {
  let dir = path.resolve(root);
  for (;;) {
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
    if (isPnpmWorkspaceRoot(dir) || isNpmYarnWorkspaceRoot(dir)) return dir;
  }
}

/** A workspace package whose dependencies npm, Yarn, or Bun may hoist to the workspace root. */
export function isHoistedWorkspacePackage(root) {
  const workspaceRoot = enclosingWorkspaceRoot(root);
  return workspaceRoot !== null && !isPnpmWorkspaceRoot(workspaceRoot);
}

/** Yarn 2+ resolves through Plug'n'Play unless `.yarnrc.yml` picks another linker. */
function yarnWillUsePnp(root) {
  if (detectPackageManager(root) !== 'yarn') return false;
  let yarnrc = '';
  try {
    yarnrc = fs.readFileSync(path.join(packageManagerEvidence(root).dir, '.yarnrc.yml'), 'utf8');
  } catch {
    // Yarn classic has no .yarnrc.yml.
  }
  return yarnGeneration(root) === 'berry' && !/^nodeLinker:\s*["']?(?:node-modules|pnpm)\b/m.test(yarnrc);
}

const MCP_LAUNCHER = 'bin/ark-mcp.mjs';
const INSTALLED_MCP_LAUNCHER = `node_modules/arkgate/${MCP_LAUNCHER}`;

/** Yarn Plug'n'Play is active in this directory or in its workspace: packages have no files on disk. */
function hasPnpFile(root) {
  return [root, enclosingWorkspaceRoot(root) ?? root].some((dir) =>
    ['.pnp.cjs', '.pnp.js'].some((file) => fs.existsSync(path.join(dir, file)))
  );
}

/**
 * Project-relative path (POSIX separators) of the Ark MCP launcher that `node` can run,
 * or null when that file cannot be named: Yarn PnP, an unpinned project, or a workspace
 * package whose arkgate is not installed yet and may be hoisted.
 */
function arkMcpLauncherPath(root) {
  if (readPackageJson(root)?.name === 'arkgate') return MCP_LAUNCHER;
  const workspaceRoot = enclosingWorkspaceRoot(root);
  const installRoots = workspaceRoot ? [root, workspaceRoot] : [root];
  if (hasPnpFile(root)) return null;
  const installed = installRoots.find((dir) => fs.existsSync(path.join(dir, INSTALLED_MCP_LAUNCHER)));
  if (installed) {
    return path.relative(root, path.join(installed, INSTALLED_MCP_LAUNCHER)).split(path.sep).join('/');
  }
  if (!arkgateIsProjectDependency(root) || yarnWillUsePnp(root)) return null;
  return isHoistedWorkspacePackage(root) ? null : INSTALLED_MCP_LAUNCHER;
}

/**
 * { command, args } that starts the Ark MCP server. A server lives as long as its agent
 * session, so `node` runs the launcher itself: a package-manager runner would stay
 * resident as a second process. The runner is used only when the launcher path is unknown.
 * `absolute` is for a registration outside the project (Codex home).
 */
export function arkMcpCommandParts(root, binArgs, { absolute = false } = {}) {
  const launcher = arkMcpLauncherPath(root);
  if (!launcher) return execCommandParts(root, 'arkgate-mcp', binArgs);
  return {
    command: 'node',
    args: [absolute ? path.join(path.resolve(root), launcher) : launcher, ...binArgs],
  };
}

/**
 * Normalize a version/range/spec into an installable package argument for arkgate.
 * Accepts `latest`, `^3.8.2`, `arkgate@latest`, or a full package name.
 */
function normalizeArkgateInstallSpec(versionSpec) {
  const raw = typeof versionSpec === 'string' && versionSpec.trim() ? versionSpec.trim() : 'latest';
  if (raw.startsWith('arkgate@') || raw === 'arkgate') return raw === 'arkgate' ? 'arkgate@latest' : raw;
  if (raw.includes('/') || raw.startsWith('file:') || raw.startsWith('link:')) return raw;
  return `arkgate@${raw}`;
}

/**
 * Package-manager argv to add a dev dependency (e.g. arkgate@latest).
 * pnpm workspace roots get `-w`; Yarn 1 workspace roots get `-W`.
 *
 * @param {string} root
 * @param {string} [versionSpec]  package name or name@version (default arkgate@latest)
 * @returns {[string, string[]]}
 */
export function packageInstallArgv(root, versionSpec = 'latest') {
  const pkgSpec = normalizeArkgateInstallSpec(versionSpec);
  const pm = detectPackageManager(root);
  if (pm === 'bun') {
    // #415: start never DRIVES bun install (EUNSUPPORTEDPROTOCOL on `catalog:` workspaces),
    // but if a bun repo reaches this path the emitted command must still be bun's.
    return ['bun', ['add', '-d', pkgSpec]];
  }
  if (pm === 'pnpm') {
    const args = ['add', '-D', pkgSpec];
    if (isPnpmWorkspaceRoot(root)) args.push('-w');
    return ['pnpm', args];
  }
  if (pm === 'yarn') {
    const args = ['add', '-D', pkgSpec];
    if (yarnNeedsWorkspaceFlag(root)) args.push('-W');
    return ['yarn', args];
  }
  return ['npm', ['install', '-D', pkgSpec]];
}

/** Package-manager aware "install a dev dependency" hint (e.g. for a missing typescript). */
export function installDevHint(root, pkg) {
  const pm = detectPackageManager(root);
  if (pm === 'bun') return `bun add -d ${pkg}`;
  if (pm === 'pnpm') {
    return isPnpmWorkspaceRoot(root) ? `pnpm add -D ${pkg} -w` : `pnpm add -D ${pkg}`;
  }
  if (pm === 'yarn') {
    return yarnNeedsWorkspaceFlag(root) ? `yarn add -D ${pkg} -W` : `yarn add -D ${pkg}`;
  }
  return `npm install -D ${pkg}`;
}
