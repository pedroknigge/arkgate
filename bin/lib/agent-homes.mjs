/**
 * Shared agent home skill catalog: one real copy at `~/.agents/skills`.
 * Claude Code gets an adapter symlink. Never write `~/.fx/skills`,
 * `~/.grok/skills`, or `~/.gemini/config/skills`. Monotonic never-downgrade
 * stays on the canonical home copy. Temp/upgrade roots do not mutate the
 * default home.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { arkCommand } from '../ark-shared.mjs';
import { isTempOrUpgradeRoot } from './codex-home.mjs';
import {
  arkPackageVersion,
  assessSkillCatalogParity,
  detectActiveAgentHost,
  homeCatalogFloorState,
  isValidSemver,
  isVersionOlder,
  skillTemplateNames,
  skillTemplates,
} from './skill-install.mjs';
import {
  HOME_SKILL_CATALOG,
  HOME_SKILL_PENDING_CATALOG,
  installSkillCatalog,
  skillInstallLine,
} from './skill-write.mjs';
import {
  install as skillPlaceInstall,
  resolveHomeDir as resolveUserHomeDir,
} from './skill-place.mjs';

export function canonicalHomeSkillsDir(env = process.env, homeDir) {
  return path.join(resolveUserHomeDir(env, homeDir), '.agents', 'skills');
}

function readHomeCatalogFloor(skillsDir) {
  const readOne = (file) => {
    try {
      const value = JSON.parse(fs.readFileSync(file, 'utf8'));
      const version = typeof value?.packageVersion === 'string' ? value.packageVersion : null;
      const valid =
        value &&
        value.schemaVersion === '1.0' &&
        isValidSemver(version) &&
        Array.isArray(value.skills);
      return { exists: true, valid, version: valid ? version : null };
    } catch (error) {
      if (error && error.code === 'ENOENT') return { exists: false, valid: true, version: null };
      return { exists: true, valid: false, version: null };
    }
  };
  const catalog = readOne(path.join(skillsDir, HOME_SKILL_CATALOG));
  const pending = readOne(path.join(skillsDir, HOME_SKILL_PENDING_CATALOG));
  return homeCatalogFloorState(catalog, pending);
}

function homeInPlay(parity, catalogState) {
  return parity.presentCount > 0 || catalogState.hasMetadata;
}

/**
 * Detect Claude/Grok/Antigravity user-home ark-* catalogs that lag this package.
 * Absent homes are not debt. Stamp-only body-match is not content-behind
 * (assessSkillCatalogParity already treats identity match as current).
 *
 * @param {string} root
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {Array<{
 *   host: AgentHomeHost,
 *   label: string,
 *   skillsDir: string,
 *   missing: number,
 *   stale: number,
 *   presentCount: number,
 *   expectedCount: number,
 *   packageVersion: string|null,
 *   catalogVersion: string|null,
 *   pendingRecoveryRequired: boolean,
 *   catalogMetadataInvalid: boolean,
 *   catalogStateReason: string|null,
 *   flag: string,
 * }>}
 */
export function detectAgentHomeGaps(root, env = process.env) {
  if (!fs.existsSync(path.join(root, 'AGENTS.md'))) return [];
  if (fs.existsSync(path.join(root, 'templates', 'skills'))) return [];
  const skillNames = skillTemplateNames();
  if (skillNames.length === 0) return [];
  const packageVersion = arkPackageVersion();
  const gaps = [];
  const dir = canonicalHomeSkillsDir(env);
  const skillFile = (name) => path.join(dir, name, 'SKILL.md');
  const parity = assessSkillCatalogParity(skillNames, skillFile, packageVersion);
  const catalogState = readHomeCatalogFloor(dir);
  if (!homeInPlay(parity, catalogState)) return [];
  const newerFloor =
    catalogState.floorVersion &&
    isValidSemver(packageVersion) &&
    isVersionOlder(packageVersion, catalogState.floorVersion);
  const pendingRecoveryRequired =
    catalogState.pendingVersion !== null && !newerFloor;
  const needsAttention =
    !newerFloor &&
    (parity.missing > 0 ||
      parity.stale > 0 ||
      pendingRecoveryRequired ||
      catalogState.metadataInvalid);
  if (!needsAttention) return [];
  gaps.push({
    host: 'agents',
    label: 'Agents',
    skillsDir: dir,
    missing: parity.missing,
    stale: parity.stale,
    presentCount: parity.presentCount,
    expectedCount: skillNames.length,
    packageVersion,
    catalogVersion: catalogState.floorVersion,
    pendingRecoveryRequired,
    catalogMetadataInvalid: catalogState.metadataInvalid,
    catalogStateReason: catalogState.metadataInvalid
      ? 'invalid catalog metadata'
      : pendingRecoveryRequired
        ? 'interrupted catalog commit'
        : null,
    flag: '--agent-homes',
  });
  return gaps;
}

/**
 * Claude home is loaded by Claude Code and often by Cursor. Treat both as in-session.
 * Grok home is urgent only on a Grok session (or when ARK_ACTIVE_HOST=grok).
 * Antigravity global catalog is urgent on an Antigravity session (agy / ANTIGRAVITY).
 */
export function agentHomeConcernIsActive(host, env = process.env) {
  const active = detectActiveAgentHost(env);
  if (host === 'claude') return active === 'claude' || active === 'cursor' || !active;
  if (host === 'grok') return active === 'grok' || !active;
  if (host === 'antigravity') return active === 'antigravity' || !active;
  if (host === 'fx') return active === 'fx' || !active;
  return true;
}

export function agentHomeRefreshCommand(root, gap) {
  return arkCommand(
    root,
    'ark-check',
    `--install-agent-gates --skills-only ${gap.flag} --force`
  );
}

/**
 * @param {{
 *   root: string,
 *   skills?: Array<[string, string]>,
 *   version: string|null,
 *   force?: boolean,
 *   claudeHome?: boolean,
 *   grokHome?: boolean,
 *   antigravityHome?: boolean,
 *   fxHome?: boolean,
 *   agentHomes?: boolean,
 *   json?: boolean,
 *   env?: NodeJS.ProcessEnv,
 * }} args
 * @returns {Array<{ host: string, results: object[] }>}
 */
export function installRequestedAgentHomes(args) {
  const env = args.env ?? process.env;
  const wantClaude = Boolean(args.claudeHome || args.agentHomes);
  const wantGrok = Boolean(args.grokHome || args.agentHomes);
  const wantAntigravity = Boolean(args.antigravityHome || args.agentHomes);
  const wantFx = Boolean(args.fxHome || args.agentHomes);
  if (!wantClaude && !wantGrok && !wantAntigravity && !wantFx) return [];
  const skills = args.skills ?? skillTemplates();
  const version = args.version ?? arkPackageVersion();
  const home = resolveUserHomeDir(env);
  const dir = canonicalHomeSkillsDir(env, home);
  const installed = [];

  if (isTempOrUpgradeRoot(args.root) && usesDefaultHomeDir(env, home)) {
    if (!args.json) {
      console.log('');
      console.log(
        'Home skills: skipped (temp/upgrade --root must not mutate default ~/.agents/skills).'
      );
    }
    installed.push({
      host: 'agents',
      skipped: true,
      reason: 'temp-root-default-home',
      results: [],
    });
    return installed;
  }

  if (!args.json) {
    console.log('');
    console.log(
      `Home skills (scope=home-shared; source=${version ? `arkgate@${version}` : 'arkgate@unknown'}; target=${dir}/<name>/SKILL.md):`
    );
    console.log(
      '  Compatibility: monotonic downgrade protection requires ArkGate 4.2.0+ writers; older packages cannot lower this catalog.'
    );
  }
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!args.json) console.error(`  FAILED to create ${dir} (${message})`);
    installed.push({
      host: 'agents',
      skipped: false,
      results: [{ relativePath: dir, status: 'failed', message }],
    });
    return installed;
  }
  const results = [];
  for (const result of installSkillCatalog({
    directory: dir,
    skills,
    packageVersion: version,
    force: args.force,
    scope: 'home',
  })) {
    if (!args.json) console.log(skillInstallLine(result));
    results.push(result);
  }
  const names = skills.map((entry) => (Array.isArray(entry) ? entry[0] : entry?.name)).filter(Boolean);
  skillPlaceInstall({
    scope: 'global',
    homeDir: home,
    env,
    skillNames: names,
    skills: names.map((name) => ({ name })),
    writeCanonical: false,
  });
  installed.push({ host: 'agents', skipped: false, results });
  return installed;
}

function envPathSet(env, key) {
  return typeof env?.[key] === 'string' && env[key].trim() !== '';
}

function usesDefaultHomeDir(env, home) {
  return path.resolve(home) === path.resolve(os.userInfo().homedir);
}
