/** Invocation and contract inputs shared by the MCP server, the write hook and the session context. */
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_ARK_CONFIG_RULES, loadArkConfigContract } from './config-contract.mjs';

/**
 * W4 — opt-in hook repair payload.
 * True when CLI `--hook-repair` or env ARK_HOOK_REPAIR is 1/true/yes.
 * Default remains hard block with prose violations only (no machine-readable patch).
 */
function envTruthy(name) {
  const v = process.env[name];
  if (v == null || v === '') return false;
  return /^(1|true|yes|on)$/i.test(String(v).trim());
}

function parseArgs(argv) {
  const args = {
    root: process.cwd(),
    config: 'ark.config.json',
    configExplicit: false,
    manifest: undefined,
    hook: false,
    /** When true with --hook: emit ARK_REPAIR_JSON / ARK_AUTOPATCH_JSON (never silent write). */
    hookRepair: false,
    failOnNewSmells: false,
    sessionContext: false,
    rootEnv: [],
  };
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--hook') args.hook = true;
    else if (a === '--hook-repair') {
      args.hook = true;
      args.hookRepair = true;
    } else if (a === '--session-context') args.sessionContext = true;
    else if (a === '--fail-on-new-smells') args.failOnNewSmells = true;
    else if (a === '--root') args.root = path.resolve(argv[++i]);
    else if (a === '--root-env') {
      const names = String(argv[++i] ?? '')
        .split(',')
        .map((name) => name.trim())
        .filter((name) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name));
      args.rootEnv.push(...names);
    } else if (a === '--config') {
      args.config = argv[++i];
      args.configExplicit = true;
    } else if (a === '--manifest') args.manifest = argv[++i];
    else if (a === '--tsconfig') args.tsconfig = argv[++i];
    else if (a === '--policy-ack') args.policyAck = argv[++i];
  }
  // Env can enable repair without rewriting host templates (ARK_HOOK_REPAIR=1).
  if (envTruthy('ARK_HOOK_REPAIR')) {
    args.hookRepair = true;
  }
  if (envTruthy('ARK_FAIL_ON_NEW_SMELLS')) args.failOnNewSmells = true;
  args.policyAck ??= process.env.ARK_POLICY_ACK || undefined;
  for (const name of args.rootEnv) {
    const value = process.env[name];
    if (typeof value === 'string' && value.trim() !== '') {
      args.root = path.resolve(value.trim());
      break;
    }
  }
  return args;
}

/**
 * Read a JSON file. Missing files return undefined unless `required` (so the caller can
 * fall back), but malformed JSON always throws — silently swallowing a syntax error would
 * turn the layer gate into a no-op that reports every write as valid.
 */
export function readJson(file, { required } = {}) {
  if (!fs.existsSync(file)) {
    if (required) throw new Error(`File not found: ${file}`);
    return undefined;
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`Failed to parse ${file}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function readArkConfig(file, { required } = {}) {
  const raw = readJson(file, { required });
  return raw === undefined ? undefined : loadArkConfigContract(raw, file).config;
}

function normalizeWindowsDriveLetter(candidate) {
  if (process.platform !== 'win32' || !/^[A-Za-z]:[\\/]/.test(candidate)) {
    return candidate;
  }
  return `${candidate[0].toUpperCase()}${candidate.slice(1)}`;
}

export function canonicalPathIncludingMissing(candidate) {
  const absolute = normalizeWindowsDriveLetter(path.resolve(candidate));
  let existing = absolute;
  const missing = [];
  while (!fs.existsSync(existing)) {
    try {
      if (fs.lstatSync(existing).isSymbolicLink()) {
        const error = new Error(
          `PROJECT_ROOT_MISMATCH: cannot canonicalize dangling symlink ${existing}.`
        );
        error.code = 'PROJECT_ROOT_MISMATCH';
        throw error;
      }
    } catch (error) {
      if (error?.code === 'PROJECT_ROOT_MISMATCH') throw error;
    }
    const parent = path.dirname(existing);
    if (parent === existing) return absolute;
    missing.unshift(path.basename(existing));
    existing = parent;
  }
  return normalizeWindowsDriveLetter(path.join(fs.realpathSync(existing), ...missing));
}

export function pathIsWithin(root, candidate) {
  const relative = path.relative(root, candidate);
  return (
    relative === '' ||
    (relative !== '..' &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  );
}

function resolveContainedProjectPath(root, maybePath, label) {
  if (!maybePath) return undefined;
  const requested = path.isAbsolute(maybePath)
    ? maybePath
    : path.resolve(root, maybePath);
  const canonical = canonicalPathIncludingMissing(requested);
  if (!pathIsWithin(root, canonical)) {
    const error = new Error(
      `PROJECT_ROOT_MISMATCH: ${label} resolves outside the configured ArkGate root ` +
        `(${canonical} is not inside ${root}).`
    );
    error.code = 'PROJECT_ROOT_MISMATCH';
    throw error;
  }
  return canonical;
}

/** Empty when the contract declares layers. */
export function noLayersWarning(config) {
  if (config.layers?.length > 0) return '';
  return (
    '[ark-mcp] warning: no layers configured — file→layer inference from config patterns ' +
    'is unavailable, so layer-reference checks run only when the caller passes an explicit ' +
    '"layer" (checked against the default 11-layer profile).\n'
  );
}

/**
 * The invocation plus the contract files it names. `null` for `--session-context` outside an
 * Ark project, so that hook is safe in a user's global settings.
 */
export function loadMcpContract(argv, { hookRoot } = {}) {
  const args = parseArgs(argv);
  // The launcher already resolved the hook's project root (walk-up from the payload).
  if (typeof hookRoot === 'string' && hookRoot) args.root = hookRoot;
  const resolvedRoot = canonicalPathIncludingMissing(args.root);
  // MCP identity and file containment use the canonical workspace. Hook payloads,
  // however, carry paths in the caller's spelling (macOS commonly aliases /var to
  // /private/var); keep that spelling so same-workspace writes are not mistaken for
  // out-of-root paths.
  if (!args.hook && !args.sessionContext) args.root = resolvedRoot;
  const configPath = resolveContainedProjectPath(resolvedRoot, args.config, 'ark.config.json');
  if (args.sessionContext && !(configPath && fs.existsSync(configPath))) return null;

  const config =
    (configPath ? readArkConfig(configPath, { required: args.configExplicit }) : undefined) ??
    loadArkConfigContract(
      { include: ['src'], layers: [], rules: DEFAULT_ARK_CONFIG_RULES },
      configPath ?? 'ark.config.json'
    ).config;
  process.stderr.write(noLayersWarning(config));

  const manifestPath = resolveContainedProjectPath(resolvedRoot, args.manifest, 'project manifest');
  const projectManifest = manifestPath ? readJson(manifestPath, { required: true }) : undefined;
  if (args.tsconfig) {
    args.tsconfig = resolveContainedProjectPath(resolvedRoot, args.tsconfig, 'TypeScript config');
  }
  args.projectManifest = projectManifest;
  return { args, resolvedRoot, configPath, config, manifestPath, projectManifest };
}

/** Layers a supplied project manifest declares; when present they replace the config layers. */
export function manifestLayersOf(projectManifest) {
  const layers = projectManifest?.architecture?.layers;
  return Array.isArray(layers) ? layers : [];
}

/** Layer edges the write gate enforces: manifest, else config, else the 11-layer default. */
export function effectiveLayerRules({ config, projectManifest }) {
  if (manifestLayersOf(projectManifest).length > 0) {
    return projectManifest.architecture.rules ?? DEFAULT_ARK_CONFIG_RULES;
  }
  return config.layers?.length > 0 && config.rules ? config.rules : DEFAULT_ARK_CONFIG_RULES;
}

/** Layer → forbidden ambient globals, straight from ark.config.json (same data CI enforces). */
export function forbiddenGlobalsByLayer(config) {
  return Object.fromEntries(
    (config.layers ?? [])
      .filter(
        (layer) =>
          layer.name &&
          Array.isArray(layer.forbiddenGlobals) &&
          layer.forbiddenGlobals.some((entry) => typeof entry === 'string')
      )
      .map((layer) => [
        layer.name,
        layer.forbiddenGlobals.filter((entry) => typeof entry === 'string'),
      ])
  );
}
