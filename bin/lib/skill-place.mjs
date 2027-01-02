/**
 * skill-place — skill install contract v1
 * CONTRACT_VERSION: 1
 * BODY_SHA256: 669988618ed0a5497c3e2953b61bd9f6b33498ca7a5a0a7bfad82de6b761a4da
 *
 * Deep module: hides roots, ownership, trash, junctions, and the double-load
 * table behind four verbs — install, cleanup_legacy, doctor, uninstall.
 * Node standard library only.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SKILL_PLACE_CONTRACT_VERSION = 1;

const CANONICAL_REL = path.join('.agents', 'skills');
const TRASH_DIRNAME = '.skill-trash';
const CLAUDE_ADAPTER_TARGET = (name) => path.join('..', '..', '.agents', 'skills', name);

const GLOBAL_SCAN_RELS = Object.freeze([
  '.agents/skills',
  '.claude/skills',
  '.codex/skills',
  '.grok/skills',
  '.cursor/skills',
  '.fx/skills',
  '.opencode/skills',
  '.config/opencode/skills',
  '.qwen/skills',
  '.orca/skills',
  '.gemini/skills',
  '.gemini/config/skills',
  '.gemini/antigravity-cli/skills',
  '.gemini/antigravity/skills',
  '.copilot/skills',
  '.config/devin/skills',
  '.codeium/windsurf/skills',
]);

const PROJECT_SCAN_RELS = Object.freeze([
  '.agents/skills',
  '.claude/skills',
  '.codex/skills',
  '.grok/skills',
  '.cursor/skills',
  '.fx/skills',
  '.opencode/skills',
  '.qwen/skills',
  '.gemini/skills',
  '.github/skills',
  '.windsurf/skills',
  '.devin/skills',
  '.agent/skills',
]);

const PROJECT_LEGACY_FILES = Object.freeze([
  (name) => path.join('.codex', 'prompts', `${name}.md`),
  (name) => path.join('.cursor', 'commands', `${name}.md`),
]);

/** Double-load table. fx: two copies → `$name` loads neither. */
const DOUBLE_LOAD = Object.freeze({
  fx: { mode: 'error', note: 'two or more copies: $name loads neither' },
  codex: { mode: 'warn', note: 'both copies can appear' },
  grok: { mode: 'warn', note: 'precedence picks one; Claude adapter visible to Grok is possible, unverified' },
  opencode: { mode: 'warn', note: 'precedence picks one; Claude adapter visible to OpenCode is possible, unverified' },
  cursor: { mode: 'warn', note: 'precedence picks one; Claude adapter visible to Agents Window is possible, unverified' },
  copilot: { mode: 'warn', note: 'precedence picks one; Claude adapter visible to Copilot is possible, unverified' },
  default: { mode: 'warn', note: 'precedence picks one' },
});

function envPath(env, key) {
  const value = env?.[key];
  return typeof value === 'string' && value.trim() !== '' ? path.resolve(value) : null;
}

export function resolveHomeDir(env = process.env, homeDir) {
  if (homeDir) return path.resolve(homeDir);
  const fromEnv = envPath(env, 'HOME') || envPath(env, 'USERPROFILE');
  return fromEnv || os.homedir();
}

function claudeHome(env, home) {
  return envPath(env, 'CLAUDE_CONFIG_DIR') || envPath(env, 'CLAUDE_HOME') || path.join(home, '.claude');
}

function grokHome(env, home) {
  return envPath(env, 'GROK_HOME') || path.join(home, '.grok');
}

function fxHome(env, home) {
  return envPath(env, 'FX_HOME') || path.join(home, '.fx');
}

function codexHome(env, home) {
  return envPath(env, 'CODEX_HOME') || path.join(home, '.codex');
}

function opencodeConfigDir(env, home) {
  return envPath(env, 'OPENCODE_CONFIG_DIR') || path.join(home, '.config', 'opencode');
}

function qwenHome(env, home) {
  return envPath(env, 'QWEN_HOME') || path.join(home, '.qwen');
}

function lstat(file) {
  return fs.lstatSync(file, { throwIfNoEntry: false }) ?? null;
}

function realpathSafe(file) {
  try {
    return fs.realpathSync(file);
  } catch {
    return null;
  }
}

function isJunction(file, stat = lstat(file)) {
  if (!stat) return false;
  if (typeof stat.isSymbolicLink === 'function' && stat.isSymbolicLink() && process.platform === 'win32') {
    try {
      fs.readlinkSync(file);
    } catch {
      return false;
    }
  }
  if (process.platform !== 'win32') return false;
  if (stat.isSymbolicLink()) {
    try {
      const target = fs.readlinkSync(file);
      return path.isAbsolute(target) || /^[A-Za-z]:[\\/]/.test(target);
    } catch {
      return false;
    }
  }
  return false;
}

function isLinkLike(file, stat = lstat(file)) {
  if (!stat) return false;
  if (stat.isSymbolicLink()) return true;
  return isJunction(file, stat);
}

function readFrontmatterName(skillMdPath) {
  let content;
  try {
    content = fs.readFileSync(skillMdPath, 'utf8');
  } catch {
    return null;
  }
  if (!content.startsWith('---')) return null;
  const close = content.indexOf('\n---', 3);
  if (close < 0) return null;
  const block = content.slice(3, close);
  const match = block.match(/^name:\s*['"]?([^\n'"]+?)['"]?\s*$/m);
  return match ? match[1].trim() : null;
}

function skillMdOf(dir) {
  return path.join(dir, 'SKILL.md');
}

function readlinkSafe(file) {
  try {
    return fs.readlinkSync(file);
  } catch {
    return null;
  }
}

function resolveLinkTarget(linkPath) {
  const raw = readlinkSafe(linkPath);
  if (raw == null) return { raw: null, resolved: null, broken: true };
  const resolved = path.resolve(path.dirname(linkPath), raw);
  const real = realpathSafe(resolved);
  return { raw, resolved, real, broken: real == null };
}

function endsWithAgentsSkill(target, name) {
  if (!target) return false;
  const normalized = String(target).replaceAll('\\', '/').replace(/\/+$/, '');
  return normalized.endsWith(`.agents/skills/${name}`) || normalized.endsWith(`.agents/skills/${name}/`);
}

function canonicalDir(scopeRoot) {
  return path.join(scopeRoot, CANONICAL_REL);
}

function trashRoot(scopeRoot) {
  return path.join(scopeRoot, '.agents', TRASH_DIRNAME);
}

function stampNow(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

function uniqueTrashSlot(scopeRoot, stamp) {
  let slot = path.join(trashRoot(scopeRoot), stamp);
  let i = 1;
  while (fs.existsSync(slot)) {
    slot = path.join(trashRoot(scopeRoot), `${stamp}-${i}`);
    i += 1;
  }
  return slot;
}

function encodeRootLabel(scopeRoot, skillRoot) {
  const rel = path.relative(scopeRoot, skillRoot);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return rel.split(path.sep).join('/');
  }
  return skillRoot.replaceAll('\\', '/').replace(/^\/+/, '').replaceAll('/', '__');
}

function removeLinkOnly(linkPath) {
  const stat = lstat(linkPath);
  if (!stat) return;
  if (stat.isSymbolicLink() || isJunction(linkPath, stat)) {
    try {
      fs.unlinkSync(linkPath);
    } catch {
      fs.rmdirSync(linkPath);
    }
    return;
  }
  throw new Error(`Refusing to recursively delete non-link path: ${linkPath}`);
}

function movePath(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.renameSync(from, to);
  } catch (error) {
    if (error && error.code === 'EXDEV') {
      const stat = lstat(from);
      if (stat && isLinkLike(from, stat)) {
        const target = readlinkSafe(from);
        fs.symlinkSync(target, to);
        removeLinkOnly(from);
        return;
      }
      fs.cpSync(from, to, { recursive: true, dereference: false });
      fs.rmSync(from, { recursive: true, force: true });
      return;
    }
    throw error;
  }
}

function claudeSkillsDirResolvesToCanonical(claudeSkills, canonicalSkills) {
  const claudeReal = realpathSafe(claudeSkills);
  const canonicalReal = realpathSafe(canonicalSkills);
  if (claudeReal && canonicalReal && claudeReal === canonicalReal) return true;
  const stat = lstat(claudeSkills);
  if (stat && isLinkLike(claudeSkills, stat)) {
    const resolved = realpathSafe(claudeSkills);
    if (resolved && canonicalReal && resolved === canonicalReal) return true;
  }
  return false;
}

function claudePresent(scope, scopeRoot, env, home) {
  if (scope === 'global') {
    return fs.existsSync(claudeHome(env, home));
  }
  return fs.existsSync(path.join(scopeRoot, '.claude'));
}

function adapterExists(claudeSkills, name) {
  return Boolean(lstat(path.join(claudeSkills, name)));
}

function shouldWriteClaudeAdapter(scope, scopeRoot, env, home, name) {
  const canonicalSkills = canonicalDir(scopeRoot);
  const claudeSkills =
    scope === 'global' ? path.join(claudeHome(env, home), 'skills') : path.join(scopeRoot, '.claude', 'skills');
  if (claudeSkillsDirResolvesToCanonical(claudeSkills, canonicalSkills)) {
    return { write: false, reason: 'claude-skills-is-canonical', claudeSkills };
  }
  if (claudePresent(scope, scopeRoot, env, home) || adapterExists(claudeSkills, name)) {
    return { write: true, claudeSkills };
  }
  return { write: false, reason: 'claude-absent', claudeSkills };
}

function createClaudeAdapter(linkPath, name, canonicalSkillDir) {
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  const existing = lstat(linkPath);
  if (existing) {
    if (isLinkLike(linkPath, existing)) {
      const info = resolveLinkTarget(linkPath);
      const canonicalReal = realpathSafe(canonicalSkillDir);
      if (!info.broken && (info.real === canonicalReal || endsWithAgentsSkill(info.raw, name))) {
        return { status: 'adapter-ok', kind: existing.isSymbolicLink() ? 'symlink' : 'junction' };
      }
      removeLinkOnly(linkPath);
    } else {
      return { status: 'occupied', kind: 'real' };
    }
  }
  const relativeTarget = path.relative(path.dirname(linkPath), canonicalSkillDir) || CLAUDE_ADAPTER_TARGET(name);
  if (process.platform === 'win32') {
    const absTarget = path.resolve(canonicalSkillDir);
    const junction = spawnSync('cmd', ['/c', 'mklink', '/J', linkPath, absTarget], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (junction.status === 0 && lstat(linkPath)) {
      return { status: 'linked', kind: 'junction' };
    }
    try {
      fs.symlinkSync(absTarget, linkPath, 'junction');
      return { status: 'linked', kind: 'junction' };
    } catch {
      // fall through
    }
  }
  try {
    fs.symlinkSync(relativeTarget, linkPath);
    return { status: 'linked', kind: 'symlink' };
  } catch {
    fs.cpSync(canonicalSkillDir, linkPath, { recursive: true });
    return { status: 'adapter-copy', kind: 'copy' };
  }
}

function writeCanonicalSkill(canonicalSkillDir, files) {
  fs.mkdirSync(canonicalSkillDir, { recursive: true });
  const written = [];
  for (const [relative, content] of Object.entries(files)) {
    const dest = path.join(canonicalSkillDir, relative);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const existing = lstat(dest);
    if (existing?.isSymbolicLink()) fs.unlinkSync(dest);
    fs.writeFileSync(dest, content);
    written.push(dest);
  }
  return written;
}

function globalScanRoots(env, home) {
  const roots = GLOBAL_SCAN_RELS.map((rel) => ({
    rel,
    abs: path.join(home, rel),
    harness: rel.split('/')[0].replace(/^\./, ''),
  }));
  const extras = [
    { rel: '$CLAUDE_CONFIG_DIR/skills', abs: path.join(claudeHome(env, home), 'skills'), harness: 'claude' },
    { rel: '$CODEX_HOME/skills', abs: path.join(codexHome(env, home), 'skills'), harness: 'codex' },
    { rel: '$GROK_HOME/skills', abs: path.join(grokHome(env, home), 'skills'), harness: 'grok' },
    { rel: '$FX_HOME/skills', abs: path.join(fxHome(env, home), 'skills'), harness: 'fx' },
    {
      rel: '$OPENCODE_CONFIG_DIR/skills',
      abs: path.join(opencodeConfigDir(env, home), 'skills'),
      harness: 'opencode',
    },
    { rel: '$QWEN_HOME/skills', abs: path.join(qwenHome(env, home), 'skills'), harness: 'qwen' },
  ];
  const seen = new Set(roots.map((row) => path.resolve(row.abs)));
  for (const extra of extras) {
    const resolved = path.resolve(extra.abs);
    if (!seen.has(resolved)) {
      roots.push(extra);
      seen.add(resolved);
    }
  }
  return roots;
}

function projectScanRoots(projectRoot) {
  return PROJECT_SCAN_RELS.map((rel) => ({
    rel,
    abs: path.join(projectRoot, rel),
    harness: rel.split('/')[0].replace(/^\./, ''),
  }));
}

function classifyEntry(skillPath, name, canonicalSkillDir, claudeSkills = null) {
  const stat = lstat(skillPath);
  if (!stat) return null;
  const canonicalReal = realpathSafe(canonicalSkillDir);
  if (isLinkLike(skillPath, stat)) {
    const info = resolveLinkTarget(skillPath);
    if (info.broken) {
      const owned = endsWithAgentsSkill(info.raw, name) || endsWithAgentsSkill(info.resolved, name);
      return {
        kind: owned ? 'broken-link' : 'foreign',
        owned,
        path: skillPath,
        target: info.raw,
      };
    }
    if (canonicalReal && info.real === canonicalReal) {
      const expectedClaude =
        (claudeSkills && path.resolve(path.dirname(skillPath)) === path.resolve(claudeSkills)) ||
        skillPath.includes(`${path.sep}.claude${path.sep}skills${path.sep}`);
      return {
        kind: expectedClaude ? 'adapter-ok' : 'redundant-link',
        owned: true,
        path: skillPath,
        target: info.raw,
      };
    }
    return { kind: 'foreign', owned: false, path: skillPath, target: info.raw };
  }
  if (!stat.isDirectory()) {
    return { kind: 'foreign', owned: false, path: skillPath };
  }
  const skillMd = skillMdOf(skillPath);
  if (!fs.existsSync(skillMd)) {
    return { kind: 'foreign', owned: false, path: skillPath };
  }
  const frontmatter = readFrontmatterName(skillMd);
  if (frontmatter !== name) {
    return { kind: 'foreign', owned: false, path: skillPath, frontmatter };
  }
  const skillReal = realpathSafe(skillPath);
  if (canonicalReal && skillReal === canonicalReal) {
    return { kind: 'canonical', owned: true, path: skillPath };
  }
  const underCanonical = path.resolve(skillPath) === path.resolve(canonicalSkillDir);
  if (underCanonical) {
    return { kind: 'canonical', owned: true, path: skillPath };
  }
  return { kind: 'legacy-copy', owned: true, path: skillPath, mtimeMs: stat.mtimeMs };
}

function classifyLegacyFile(filePath, name) {
  if (!fs.existsSync(filePath)) return null;
  let content = '';
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch {
    return { kind: 'foreign', owned: false, path: filePath };
  }
  const frontmatter = readFrontmatterName(content.startsWith('---') ? filePath : filePath);
  const owned =
    frontmatter === name ||
    (!frontmatter && (content.includes(`/${name}`) || content.includes(`name: ${name}`) || /^arkVersion:/m.test(content)));
  if (!owned && frontmatter && frontmatter !== name) {
    return { kind: 'foreign', owned: false, path: filePath, frontmatter };
  }
  if (!owned) return { kind: 'foreign', owned: false, path: filePath };
  return { kind: 'legacy-copy', owned: true, path: filePath };
}

function newestOwnedLegacy(entries) {
  const owned = entries.filter((row) => row.owned && (row.kind === 'legacy-copy' || row.kind === 'duplicate-copy'));
  owned.sort((a, b) => (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0));
  return owned[0] ?? null;
}

function scanScope({ scope, scopeRoot, env, home, skillNames }) {
  const canonicalSkills = canonicalDir(scopeRoot);
  const roots = scope === 'global' ? globalScanRoots(env, home) : projectScanRoots(scopeRoot);
  const claudeSkills =
    scope === 'global' ? path.join(claudeHome(env, home), 'skills') : path.join(scopeRoot, '.claude', 'skills');
  const claudeIsCanonical = claudeSkillsDirResolvesToCanonical(claudeSkills, canonicalSkills);
  const findings = [];
  const canonical = [];

  for (const name of skillNames) {
    const canonicalSkillDir = path.join(canonicalSkills, name);
    const canonicalStat = lstat(canonicalSkillDir);
    if (canonicalStat) {
      const classified = classifyEntry(canonicalSkillDir, name, canonicalSkillDir);
      canonical.push({
        name,
        path: canonicalSkillDir,
        state: classified?.kind === 'canonical' ? 'present' : classified?.kind ?? 'unknown',
      });
      if (classified && classified.kind !== 'canonical') {
        findings.push({ ...classified, name, scope, root: canonicalSkills });
      }
    } else {
      canonical.push({ name, path: canonicalSkillDir, state: 'missing' });
    }

    const copies = [];
    for (const root of roots) {
      if (path.resolve(root.abs) === path.resolve(canonicalSkills)) continue;
      if (claudeIsCanonical && path.resolve(root.abs) === path.resolve(claudeSkills)) continue;
      const skillPath = path.join(root.abs, name);
      const classified = classifyEntry(skillPath, name, canonicalSkillDir, claudeSkills);
      if (!classified) continue;
      const row = { ...classified, name, scope, root: root.abs, rel: root.rel, harness: root.harness };
      if (row.kind === 'legacy-copy' && canonicalStat) row.kind = 'duplicate-copy';
      copies.push(row);
      findings.push(row);
    }

    if (scope === 'project') {
      for (const legacyFile of PROJECT_LEGACY_FILES) {
        const filePath = path.join(scopeRoot, legacyFile(name));
        const classified = classifyLegacyFile(filePath, name);
        if (!classified) continue;
        findings.push({ ...classified, name, scope, root: path.dirname(filePath) });
      }
    }

    const loaders = copies.filter((row) => row.kind !== 'foreign' && row.kind !== 'adapter-ok');
    const liveCopies = (canonicalStat ? 1 : 0) + loaders.filter((row) => row.kind !== 'broken-link').length;
    if (liveCopies >= 2) {
      const harnesses = new Set(loaders.map((row) => row.harness).filter(Boolean));
      if (canonicalStat) harnesses.add('agents');
      for (const harness of harnesses) {
        const rule = DOUBLE_LOAD[harness] ?? DOUBLE_LOAD.default;
        findings.push({
          kind: 'double-load',
          owned: false,
          name,
          scope,
          harness,
          severity: rule.mode,
          note: rule.note,
          copies: liveCopies,
        });
      }
    }
  }

  return { canonical, findings, claudeIsCanonical, canonicalSkills, claudeSkills };
}

function actionableFindings(findings) {
  return findings.filter((row) =>
    ['duplicate-copy', 'legacy-copy', 'redundant-link', 'broken-link', 'double-load'].includes(row.kind)
  );
}

function promoteLegacyIfNeeded(scopeRoot, name, scan) {
  const canonicalSkillDir = path.join(canonicalDir(scopeRoot), name);
  if (lstat(canonicalSkillDir)) return null;
  const newest = newestOwnedLegacy(scan.findings.filter((row) => row.name === name && row.path));
  if (!newest?.path) return null;
  fs.mkdirSync(path.dirname(canonicalSkillDir), { recursive: true });
  movePath(newest.path, canonicalSkillDir);
  return { from: newest.path, to: canonicalSkillDir };
}

function moveOwnedToTrash(scopeRoot, finding, slot) {
  if (!finding.owned || !finding.path) return null;
  if (finding.kind === 'foreign' || finding.kind === 'canonical' || finding.kind === 'adapter-ok') return null;
  if (finding.kind === 'double-load') return null;
  const dest = path.join(slot, encodeRootLabel(scopeRoot, path.dirname(finding.path)), path.basename(finding.path));
  if (!lstat(finding.path)) return null;
  movePath(finding.path, dest);
  return { from: finding.path, to: dest, kind: finding.kind, name: finding.name };
}

/**
 * @param {{
 *   scope?: 'global'|'project',
 *   homeDir?: string,
 *   projectRoot?: string,
 *   env?: NodeJS.ProcessEnv,
 *   skills?: Array<{ name: string, files?: Record<string, string>, body?: string }>,
 *   skillNames?: string[],
 *   writeCanonical?: boolean,
 * }} options
 */
export function install(options = {}) {
  const env = options.env ?? process.env;
  const home = resolveHomeDir(env, options.homeDir);
  const scope = options.scope === 'project' ? 'project' : 'global';
  const scopeRoot = scope === 'project' ? path.resolve(options.projectRoot ?? process.cwd()) : home;
  const skills = options.skills ?? [];
  const names = options.skillNames ?? skills.map((skill) => skill.name);
  const writeCanonical = options.writeCanonical !== false;
  const results = [];

  fs.mkdirSync(canonicalDir(scopeRoot), { recursive: true });

  for (const skill of skills) {
    const name = skill.name;
    const canonicalSkillDir = path.join(canonicalDir(scopeRoot), name);
    const scan = scanScope({ scope, scopeRoot, env, home, skillNames: [name] });
    const promoted = promoteLegacyIfNeeded(scopeRoot, name, scan);
    if (promoted) results.push({ name, status: 'promoted-legacy', ...promoted });
    if (writeCanonical) {
      const files = skill.files ?? (skill.body != null ? { 'SKILL.md': skill.body } : null);
      if (files) {
        writeCanonicalSkill(canonicalSkillDir, files);
        results.push({ name, status: 'canonical-written', path: canonicalSkillDir });
      }
    }
    results.push({ name, status: 'canonical-ready', path: canonicalSkillDir });
  }

  const cleaned = cleanup_legacy({
    scope,
    homeDir: home,
    projectRoot: scope === 'project' ? scopeRoot : undefined,
    env,
    skillNames: names,
  });
  for (const name of names) {
    const adapterPlan = shouldWriteClaudeAdapter(scope, scopeRoot, env, home, name);
    const canonicalSkillDir = path.join(canonicalDir(scopeRoot), name);
    if (adapterPlan.write && lstat(canonicalSkillDir)) {
      const linkPath = path.join(adapterPlan.claudeSkills, name);
      const adapter = createClaudeAdapter(linkPath, name, canonicalSkillDir);
      results.push({ name, status: adapter.status, path: linkPath, kind: adapter.kind });
    } else {
      results.push({
        name,
        status: 'adapter-skipped',
        reason: adapterPlan.reason ?? 'canonical-missing',
      });
    }
  }
  return { scope, scopeRoot, results, cleaned };
}

/**
 * Move owned legacy copies/links for the given skill names into trash.
 * Never touches foreign paths or other skills.
 */
export function cleanup_legacy(options = {}) {
  const env = options.env ?? process.env;
  const home = resolveHomeDir(env, options.homeDir);
  const scope = options.scope === 'project' ? 'project' : 'global';
  const scopeRoot = scope === 'project' ? path.resolve(options.projectRoot ?? process.cwd()) : home;
  const skillNames = options.skillNames ?? [];
  const scan = scanScope({ scope, scopeRoot, env, home, skillNames });
  const moved = [];
  const promoted = [];

  for (const name of skillNames) {
    const promo = promoteLegacyIfNeeded(scopeRoot, name, scan);
    if (promo) promoted.push({ name, ...promo });
  }

  const after = promoted.length
    ? scanScope({ scope, scopeRoot, env, home, skillNames })
    : scan;
  const toMove = after.findings.filter(
    (row) =>
      row.owned &&
      row.path &&
      ['duplicate-copy', 'legacy-copy', 'redundant-link', 'broken-link'].includes(row.kind)
  );
  if (toMove.length === 0) {
    return { moved, promoted, trash: null };
  }
  const slot = uniqueTrashSlot(scopeRoot, stampNow());
  for (const finding of toMove) {
    const row = moveOwnedToTrash(scopeRoot, finding, slot);
    if (row) moved.push(row);
  }
  return { moved, promoted, trash: moved.length ? slot : null };
}

/**
 * Dry-run scan. Writes nothing. Exit semantics are left to the caller:
 * 0 clean, 1 findings, 2 usage.
 */
export function doctor(options = {}) {
  const env = options.env ?? process.env;
  const home = resolveHomeDir(env, options.homeDir);
  const skillNames = options.skillNames ?? [];
  const scopes = [];
  const wantGlobal = options.scope !== 'project';
  const wantProject = options.scope !== 'global';
  if (wantGlobal) scopes.push({ scope: 'global', scopeRoot: home });
  if (wantProject) {
    scopes.push({
      scope: 'project',
      scopeRoot: path.resolve(options.projectRoot ?? process.cwd()),
    });
  }

  const reports = [];
  for (const { scope, scopeRoot } of scopes) {
    const scan = scanScope({ scope, scopeRoot, env, home, skillNames });
    reports.push({
      scope,
      scopeRoot,
      canonical: scan.canonical,
      findings: scan.findings,
      claudeIsCanonical: scan.claudeIsCanonical,
    });
  }

  let moved = [];
  let trash = [];
  if (options.fix) {
    for (const { scope, scopeRoot } of scopes) {
      if (scope === 'global' || scope === 'project') {
        const cleaned = cleanup_legacy({
          scope,
          homeDir: home,
          projectRoot: scope === 'project' ? scopeRoot : undefined,
          env,
          skillNames,
        });
        moved = moved.concat(cleaned.moved);
        if (cleaned.trash) trash.push(cleaned.trash);
        for (const name of skillNames) {
          const adapterPlan = shouldWriteClaudeAdapter(scope, scopeRoot, env, home, name);
          const canonicalSkillDir = path.join(canonicalDir(scopeRoot), name);
          if (adapterPlan.write && lstat(canonicalSkillDir)) {
            createClaudeAdapter(path.join(adapterPlan.claudeSkills, name), name, canonicalSkillDir);
          }
        }
      }
    }
  }

  const after = options.fix
    ? doctor({ ...options, fix: false })
    : null;
  const findings = (after ? after.reports : reports).flatMap((report) => report.findings);
  const actionable = actionableFindings(findings);
  return {
    ok: actionable.length === 0,
    exitCode: actionable.length === 0 ? 0 : 1,
    reports: after ? after.reports : reports,
    moved,
    trash,
    fix: Boolean(options.fix),
  };
}

export function uninstall(options = {}) {
  const env = options.env ?? process.env;
  const home = resolveHomeDir(env, options.homeDir);
  const scope = options.scope === 'project' ? 'project' : 'global';
  const scopeRoot = scope === 'project' ? path.resolve(options.projectRoot ?? process.cwd()) : home;
  const skillNames = options.skillNames ?? [];
  const cleaned = cleanup_legacy({
    scope,
    homeDir: home,
    projectRoot: scope === 'project' ? scopeRoot : undefined,
    env,
    skillNames,
  });
  const slot = uniqueTrashSlot(scopeRoot, stampNow());
  const moved = [...cleaned.moved];
  const canonicalSkills = canonicalDir(scopeRoot);
  const claudeSkills =
    scope === 'global' ? path.join(claudeHome(env, home), 'skills') : path.join(scopeRoot, '.claude', 'skills');
  const claudeIsCanonical = claudeSkillsDirResolvesToCanonical(claudeSkills, canonicalSkills);

  for (const name of skillNames) {
    const adapter = path.join(claudeSkills, name);
    if (!claudeIsCanonical && lstat(adapter)) {
      const classified = classifyEntry(adapter, name, path.join(canonicalSkills, name), claudeSkills);
      if (classified?.owned) {
        const dest = path.join(slot, encodeRootLabel(scopeRoot, claudeSkills), name);
        movePath(adapter, dest);
        moved.push({ from: adapter, to: dest, kind: classified.kind, name });
      }
    }
    const canonicalSkillDir = path.join(canonicalSkills, name);
    const classified = classifyEntry(canonicalSkillDir, name, canonicalSkillDir);
    if (classified?.owned && classified.kind === 'canonical') {
      const dest = path.join(slot, encodeRootLabel(scopeRoot, canonicalSkills), name);
      movePath(canonicalSkillDir, dest);
      moved.push({ from: canonicalSkillDir, to: dest, kind: 'canonical', name });
    }
  }
  return { moved, trash: moved.length ? slot : cleaned.trash };
}

export function formatDoctorReport(result, { json = false } = {}) {
  if (json) return `${JSON.stringify(result, null, 2)}\n`;
  const lines = [];
  for (const report of result.reports) {
    lines.push(`scope=${report.scope} root=${report.scopeRoot}`);
    for (const row of report.canonical) {
      lines.push(`  canonical  ${row.name}  ${row.state}  ${row.path}`);
    }
    for (const finding of report.findings) {
      const where = finding.path ?? finding.harness ?? '';
      lines.push(`  ${finding.kind.padEnd(14)} ${finding.name}  ${where}${finding.note ? `  (${finding.note})` : ''}`);
    }
  }
  if (result.fix) {
    if (result.moved.length === 0) lines.push('fix: nothing moved');
    for (const row of result.moved) {
      lines.push(`moved  ${row.from}  →  ${row.to}`);
    }
    for (const slot of result.trash) lines.push(`trash  ${slot}`);
  }
  lines.push(result.ok ? 'doctor: clean' : 'doctor: findings');
  return `${lines.join('\n')}\n`;
}

export function skillPlaceBodySha256(source = fs.readFileSync(new URL(import.meta.url), 'utf8')) {
  const marker = '*/';
  const idx = source.indexOf(marker);
  const body = idx >= 0 ? source.slice(idx + marker.length) : source;
  return createHash('sha256').update(body).digest('hex');
}

export function parseSkillPlaceArgv(argv) {
  const args = {
    verb: null,
    scope: null,
    projectRoot: null,
    json: false,
    fix: false,
    force: false,
    help: false,
  };
  const rest = [...argv];
  if (rest[0] && !rest[0].startsWith('-')) args.verb = rest.shift();
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === '--json') args.json = true;
    else if (arg === '--fix') args.fix = true;
    else if (arg === '--global') args.scope = 'global';
    else if (arg === '--project') args.scope = 'project';
    else if (arg === '--force') args.force = true;
    else if (arg === '--root') {
      const value = rest[i + 1];
      if (!value || value.startsWith('-')) return { error: 'Missing value for --root' };
      args.projectRoot = path.resolve(value);
      i += 1;
    } else if (arg === '--help' || arg === '-h') args.help = true;
    else return { error: `Unknown argument: ${arg}` };
  }
  return args;
}
