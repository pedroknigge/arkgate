/**
 * Tool detection, skill templates, stamping, and skill freshness gaps.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { arkCommand } from '../ark-shared.mjs';
import {
  stampSkillDescription,
  stripSkillDescriptionVersion,
} from './agent-skills-package.mjs';
import { codexPromptsDir, codexSkillsDir } from './codex-home.mjs';
import { __packageRoot, isCompactRouterAgentsContent, readJson } from './gate-files.mjs';

/** Alias map so --tools agy installs the antigravity profile. */
const TOOL_ALIASES = Object.freeze({
  agy: 'antigravity',
});

function normalizeToolId(value) {
  const id = String(value).trim().toLowerCase();
  return TOOL_ALIASES[id] ?? id;
}

export function normalizeToolsList(tools) {
  if (tools == null) return [];
  if (Array.isArray(tools)) {
    return tools
      .flatMap((t) => String(t).split(','))
      .map(normalizeToolId)
      .filter(Boolean);
  }
  if (typeof tools === 'string') {
    return tools
      .split(',')
      .map(normalizeToolId)
      .filter(Boolean);
  }
  return [];
}

function envTruthy(v) {
  if (v == null || v === '') return false;
  const s = String(v).trim().toLowerCase();
  return s !== '0' && s !== 'false' && s !== 'no' && s !== 'off';
}

/**
 * Best-effort active agent host for this process (session host).
 * Prefer ARK_ACTIVE_HOST when set. Do NOT treat CODEX_HOME alone as Codex —
 * that dir exists for anyone who installed Codex, even when running Grok/Claude.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string|null} tool id (claude|cursor|codex|grok|…) or null if unknown
 */
export function detectActiveAgentHost(env = process.env) {
  const explicit = String(env.ARK_ACTIVE_HOST || '')
    .trim()
    .toLowerCase();
  if (explicit) return explicit;

  // Grok / xAI Build (include GROK_AGENT — common session signal missing in older detect)
  if (
    envTruthy(env.GROK_BUILD) ||
    envTruthy(env.XAI_GROK) ||
    envTruthy(env.GROK_AGENT) ||
    env.GROK_WORKSPACE_ROOT ||
    env.GROK_SESSION_ID
  ) {
    return 'grok';
  }
  // Claude Code
  if (
    env.CLAUDE_PROJECT_DIR ||
    envTruthy(env.CLAUDE_CODE) ||
    envTruthy(env.CLAUDECODE) ||
    env.CLAUDE_CODE_ENTRYPOINT
  ) {
    return 'claude';
  }
  // Cursor agent
  if (env.CURSOR_TRACE_ID || env.CURSOR_AGENT || envTruthy(env.CURSOR_AGENT_CLI)) {
    return 'cursor';
  }
  // Codex session — never CODEX_HOME alone (see above)
  if (
    envTruthy(env.CODEX_SANDBOX) ||
    env.CODEX_THREAD_ID ||
    envTruthy(env.CODEX_CI) ||
    env.CODEX_SESSION_ID
  ) {
    return 'codex';
  }
  // Google Antigravity / agy CLI (ANTIGRAVITY_AGENT — agent-session signal, #402)
  if (
    envTruthy(env.ANTIGRAVITY) ||
    envTruthy(env.AGY) ||
    envTruthy(env.ANTIGRAVITY_AGENT) ||
    env.ANTIGRAVITY_WORKSPACE ||
    env.AGY_WORKSPACE ||
    /antigravity/i.test(String(env.TERM_PROGRAM ?? ''))
  ) {
    return 'antigravity';
  }
  // OpenCode
  if (
    envTruthy(env.OPENCODE) ||
    env.OPENCODE_SESSION_ID ||
    env.OPENCODE_CONFIG ||
    envTruthy(env.OPENCODE_CLI)
  ) {
    return 'opencode';
  }
  // fx sets AI_AGENT=fx on shell commands it starts. Do not treat FX_HOME alone as a session.
  if (String(env.AI_AGENT || '').trim().toLowerCase() === 'fx') {
    return 'fx';
  }
  return null;
}

/**
 * True when Codex home / MCP / prompts should be treated as an urgent concern
 * for this process. Non-Codex hosts (Grok, Claude, Cursor, …) defer Codex debt.
 *
 * @param {NodeJS.ProcessEnv} [env]
 */
export function codexConcernIsActive(env = process.env) {
  return detectActiveAgentHost(env) === 'codex';
}

export function resolveTools(args) {
  const explicit = normalizeToolsList(args.tools);
  if (explicit.length > 0) {
    return { tools: new Set(explicit), source: 'explicit' };
  }
  const root = args.root;
  const detected = new Set();
  if (fs.existsSync(path.join(root, '.claude'))) detected.add('claude');
  if (fs.existsSync(path.join(root, '.cursor'))) detected.add('cursor');
  if (fs.existsSync(path.join(root, '.codex'))) detected.add('codex');
  if (fs.existsSync(path.join(root, '.grok'))) detected.add('grok');
  // Antigravity project hooks or official workspace MCP (distinct from Codex-only `.agents/skills`).
  if (
    fs.existsSync(path.join(root, '.agents', 'hooks.json')) ||
    fs.existsSync(path.join(root, '.agents', 'mcp_config.json'))
  ) {
    detected.add('antigravity');
  }
  if (
    fs.existsSync(path.join(root, 'opencode.json')) ||
    fs.existsSync(path.join(root, 'opencode.jsonc')) ||
    fs.existsSync(path.join(root, '.opencode'))
  ) {
    detected.add('opencode');
  }
  if (fs.existsSync(path.join(root, '.windsurf'))) detected.add('windsurf');
  // .clinerules can also be a single FILE (older Cline convention); only a directory
  // can receive .clinerules/ark.md, so a file must not trigger detection.
  if (fs.statSync(path.join(root, '.clinerules'), { throwIfNoEntry: false })?.isDirectory()) {
    detected.add('cline');
  }
  if (fs.existsSync(path.join(root, '.kiro'))) detected.add('kiro');
  if (fs.existsSync(path.join(root, '.roo'))) detected.add('roo');
  if (fs.existsSync(path.join(root, '.continue'))) detected.add('continue');
  if (fs.existsSync(path.join(root, '.gemini'))) detected.add('gemini');
  if (fs.existsSync(path.join(root, '.fx')) || fs.existsSync(path.join(root, '.fx.json'))) {
    detected.add('fx');
  }
  // copilot has no reliable directory signal (.github exists in most repos),
  // so it is explicit-only via --tools.
  // Host signals: Grok Build / xAI agents often have no project `.grok/` yet but
  // set an env marker (or run with GROK_*). Include Grok so skills install there.
  if (
    process.env.GROK_BUILD === '1' ||
    process.env.GROK_BUILD === 'true' ||
    process.env.XAI_GROK === '1' ||
    process.env.XAI_GROK === 'true'
  ) {
    detected.add('grok');
  }
  // Same idea as Grok env markers: opening Antigravity has no `.agents/hooks.json` yet.
  if (
    envTruthy(process.env.ANTIGRAVITY) ||
    envTruthy(process.env.AGY) ||
    process.env.ANTIGRAVITY_WORKSPACE ||
    process.env.AGY_WORKSPACE ||
    /antigravity/i.test(String(process.env.TERM_PROGRAM ?? ''))
  ) {
    detected.add('antigravity');
  }
  if (String(process.env.AI_AGENT || '').trim().toLowerCase() === 'fx') {
    detected.add('fx');
  }
  // No signal at all: fall back to a complete starter set including Grok and
  // Antigravity (field log: default claude+cursor+codex silently omitted Grok;
  // the same hole left Antigravity without `.agents/skills`).
  if (detected.size === 0) {
    return { tools: new Set(['claude', 'cursor', 'codex', 'grok', 'antigravity']), source: 'default' };
  }
  return { tools: detected, source: 'detected' };
}

export const KNOWN_TOOLS = [
  'claude',
  'cursor',
  'codex',
  'grok',
  'antigravity',
  'opencode',
  'windsurf',
  'cline',
  'copilot',
  'kiro',
  'roo',
  'continue',
  'gemini',
  'fx',
];

// One canonical markdown per skill (templates/skills/*.md, shipped in the npm
// package); installed into each tool's slash-command / skill-catalog location.
// The YAML frontmatter (name/description) is understood or harmlessly ignored
// by every host. Kiro has no command mechanism — its steering rule file is the
// only gate.
//
// Codex: discovers Agent Skills directories with SKILL.md — repo path is the
// official `.agents/skills/<name>/SKILL.md` (not dead `.codex/prompts/*.md`).
// Home install uses `$CODEX_HOME/skills/<name>/SKILL.md` via --codex-home.
/** Project-canonical Agent Skills catalog (Codex, Cursor, Antigravity, and fx read this). */
export const SKILL_CANONICAL_DIR = '.agents/skills';

export function canonicalSkillPath(name) {
  return `${SKILL_CANONICAL_DIR}/${name}/SKILL.md`;
}

/**
 * Hosts that natively load `.agents/skills` — do not also copy bytes there under
 * a second name. Cursor/Codex list every path they scan; two copies = two picker rows.
 * fx loads neither copy when two skills share a name, and it does not follow
 * symbolic links in `~/.fx/skills/`.
 */
const SKILL_NATIVE_AGENTS_HOSTS = Object.freeze(['codex', 'cursor', 'antigravity', 'fx']);

/**
 * Hosts that do not scan `.agents/skills`. Adapter is a relative symlink to the
 * canonical catalog so Grok/Claude/OpenCode see the same bytes.
 * Cursor also scans `.claude/skills` — doctor warns; still one body + visible version.
 */
const SKILL_ADAPTER_LINKS = Object.freeze({
  claude: (name) => ({
    link: `.claude/skills/${name}`,
    target: `../../${SKILL_CANONICAL_DIR}/${name}`,
  }),
  grok: (name) => ({
    link: `.grok/skills/${name}`,
    target: `../../${SKILL_CANONICAL_DIR}/${name}`,
  }),
  opencode: (name) => ({
    link: `.opencode/skills/${name}`,
    target: `../../${SKILL_CANONICAL_DIR}/${name}`,
  }),
});

export const SKILL_TOOL_TARGETS = {
  claude: (name) => `.claude/skills/${name}/SKILL.md`,
  // Cursor 2026 Agent Skills: `.agents/skills` (not a second `.cursor/commands` copy).
  cursor: (name) => canonicalSkillPath(name),
  // Official Codex REPO skill scope (Agent Skills standard).
  codex: (name) => canonicalSkillPath(name),
  grok: (name) => `.grok/skills/${name}/SKILL.md`,
  antigravity: (name) => canonicalSkillPath(name),
  fx: (name) => canonicalSkillPath(name),
  opencode: (name) => `.opencode/skills/${name}/SKILL.md`,
  windsurf: (name) => `.windsurf/workflows/${name}.md`,
  cline: (name) => `.clinerules/workflows/${name}.md`,
  copilot: (name) => `.github/prompts/${name}.prompt.md`,
  // Catalog-only gap: `.agents/skills` exists without a host marker that reads it.
  agents: (name) => canonicalSkillPath(name),
};

/** Synthetic detectSkillGaps tool when only the canonical catalog is present. */
export const SKILL_CANONICAL_TOOL = 'agents';

export function skillGapToolLabel(tool) {
  return tool === SKILL_CANONICAL_TOOL ? SKILL_CANONICAL_DIR : String(tool ?? '');
}

export function skillTargetIsCanonical(tool) {
  const target = SKILL_TOOL_TARGETS[tool];
  return typeof target === 'function' && target('ark-place') === canonicalSkillPath('ark-place');
}

/** Hosts whose catalog is the project `.agents/skills` tree (write once). */
export function usesCanonicalSkillCatalog(tool) {
  return (
    SKILL_NATIVE_AGENTS_HOSTS.includes(tool) ||
    Object.prototype.hasOwnProperty.call(SKILL_ADAPTER_LINKS, tool)
  );
}

// The version of the arkgate package these bins ship with. Used to
// stamp installed skills so a normal ark-check can tell "outdated skill from an
// older Ark" apart from "user-customized skill" — the stamp moves with the
// package, editing the body doesn't.
export function arkPackageVersion() {
  try {
    const pkg = readJson(path.join(__packageRoot, 'package.json'));
    return typeof pkg.version === 'string' ? pkg.version : null;
  } catch {
    return null;
  }
}

/**
 * Rewrite the value of a YAML `description:` line, preserving its quoting.
 * `transform` returns the new value, or null to keep the line untouched.
 */
function rewriteDescriptionYamlLine(line, transform) {
  const match = String(line).match(/^(description:\s*)(.*)$/);
  if (!match) return line;
  let raw = match[2] ?? '';
  const quoted =
    (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) ||
    (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2);
  const quote = quoted ? raw[0] : '';
  const value = quoted ? raw.slice(1, -1) : raw;
  const next = transform(value);
  if (next === null) return line;
  if (!quoted) return `${match[1]}${next}`;
  const escaped = next.replaceAll('\\', '\\\\').replaceAll(quote, `\\${quote}`);
  return `${match[1]}${quote}${escaped}${quote}`;
}

/**
 * Rewrite a YAML `description:` line with a visible `arkgate@<version>. ` prefix.
 * Preserves quoting. Hosts show this string in the skill picker (unlike arkVersion).
 */
function stampDescriptionYamlLine(line, version) {
  return rewriteDescriptionYamlLine(line, (value) => stampSkillDescription(value, version));
}

function managedDescriptionYamlLine(line) {
  return rewriteDescriptionYamlLine(line, (value) => {
    const stripped = stripSkillDescriptionVersion(value);
    return stripped === value ? null : stripped;
  });
}

// Insert `arkVersion: <v>` and a visible `arkgate@<v>. ` description prefix.
// No frontmatter → returned unchanged. Idempotent for a given version
// and preserves the checked-out line ending on Windows.
export function stampSkill(content, version) {
  if (!version) return content;
  const newline = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  if (lines[0] !== '---') return content;
  const closeIdx = lines.indexOf('---', 1);
  if (closeIdx === -1) return content;
  const existing = lines.findIndex(
    (line, i) => i > 0 && i < closeIdx && /^arkVersion:/.test(line)
  );
  if (existing !== -1) {
    lines[existing] = `arkVersion: ${version}`;
  } else {
    lines.splice(closeIdx, 0, `arkVersion: ${version}`);
  }
  const descIdx = lines.findIndex(
    (line, i) => i > 0 && i < lines.indexOf('---', 1) && /^description:\s*/.test(line)
  );
  if (descIdx !== -1) {
    lines[descIdx] = stampDescriptionYamlLine(lines[descIdx], version);
  }
  return lines.join(newline);
}

// Read the `arkVersion:` stamp from an installed skill file. Returns null when
// the file is absent or has no stamp (installed by a pre-stamp Ark, or hand-authored).
export function installedSkillVersion(filePath) {
  let content;
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
  return skillVersionFromContent(content);
}

function skillVersionFromContent(content) {
  if (content == null) return null;
  const match = String(content).match(/^arkVersion:\s*(.+)$/m);
  return match ? match[1].trim() : null;
}

const VERSION_PATTERN =
  /^(0|[1-9]\d*)(?:\.(0|[1-9]\d*))?(?:\.(0|[1-9]\d*))?(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

function parseVersion(value, strict) {
  if (typeof value !== 'string') return null;
  const match = value.match(VERSION_PATTERN);
  if (!match || (strict && (match[2] === undefined || match[3] === undefined))) {
    return null;
  }
  const prerelease = match[4]?.split('.') ?? [];
  if (
    prerelease.some(
      (identifier) =>
        /^\d+$/.test(identifier) && identifier.length > 1 && identifier.startsWith('0')
    )
  ) {
    return null;
  }
  return {
    core: [match[1], match[2] ?? '0', match[3] ?? '0'],
    prerelease,
  };
}

/** True only for a complete SemVer 2.0.0 version. */
export function isValidSemver(value) {
  return parseVersion(value, true) !== null;
}

// SemVer precedence compare. A one- or two-component numeric core remains
// accepted for legacy skill stamps, so "1.7" < "1.7.5"; shared catalog metadata
// uses isValidSemver and therefore requires the complete x.y.z form.
export function isVersionOlder(a, b) {
  const av = parseVersion(a, false);
  const bv = parseVersion(b, false);
  if (!av || !bv) return false;
  for (let index = 0; index < 3; index += 1) {
    const left = BigInt(av.core[index]);
    const right = BigInt(bv.core[index]);
    if (left !== right) return left < right;
  }
  if (av.prerelease.length === 0 || bv.prerelease.length === 0) {
    return av.prerelease.length > 0 && bv.prerelease.length === 0;
  }
  const length = Math.max(av.prerelease.length, bv.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const left = av.prerelease[index];
    const right = bv.prerelease[index];
    if (left === undefined || right === undefined) return left === undefined;
    if (left === right) continue;
    const leftNumeric = /^\d+$/.test(left);
    const rightNumeric = /^\d+$/.test(right);
    if (leftNumeric && rightNumeric) return BigInt(left) < BigInt(right);
    if (leftNumeric !== rightNumeric) return leftNumeric;
    return left < right;
  }
  return false;
}

/**
 * Content identity for managed skills — arkVersion stamp is normalized so a lagging
 * header alone never diverges from the package template (matches managed-upgrade).
 * @param {string|null|undefined} content
 * @returns {string|null}
 */
export function skillContentIdentity(content) {
  if (content == null) return null;
  let text = String(content).replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end >= 0) {
      for (let index = 1; index < end; index += 1) {
        if (/^arkVersion:/.test(lines[index])) lines[index] = 'arkVersion:<managed>';
        else if (/^description:\s*/.test(lines[index])) {
          lines[index] = managedDescriptionYamlLine(lines[index]);
        }
      }
      text = lines.join('\n');
    }
  }
  return `sha256:${createHash('sha256').update(text).digest('hex')}`;
}

/**
 * True when installed skill body matches the package template for that skill
 * (version stamp ignored). Used so doctor "stale" aligns with managed upgrade.
 *
 * Templates ship without arkVersion; installs are stamped. Identity normalizes
 * the stamp value, so compare against both the raw template and a stamped copy.
 * @param {string} installedContent
 * @param {string|undefined|null} templateContent
 */
export function skillContentMatchesTemplate(installedContent, templateContent) {
  if (templateContent == null || installedContent == null) return false;
  const installedId = skillContentIdentity(installedContent);
  if (installedId === skillContentIdentity(templateContent)) return true;
  // Installed skills are stamped; templates are not — stamp with a dummy version
  // so arkVersion:<managed> lines align under skillContentIdentity.
  return installedId === skillContentIdentity(stampSkill(templateContent, '0.0.0'));
}

/**
 * Decide whether one managed skill should be written.
 *
 * Repo catalogs belong to that repo's installed package, so an explicit --force
 * may move them in either direction. Codex home is shared by every repo on the
 * machine: a package older than the installed home stamp must never win, even
 * under --force. In both scopes a version-stamp-only difference is
 * `stamp-refresh` (write without --force) so the picker shows this package;
 * the skill body is the capability contract.
 *
 * @param {{
 *   existingContent?: string|null,
 *   targetContent: string,
 *   packageVersion?: string|null,
 *   force?: boolean,
 *   scope?: 'repo'|'home',
 * }} input
 * @returns {{
 *   action: 'write'|'skip',
 *   reason: 'missing'|'content-current'|'stamp-refresh'|'newer-home-version'|'unknown-source-version'|'existing-preserved'|'content-update',
 *   scope: 'repo'|'home',
 *   sourceVersion: string|null,
 *   installedVersion: string|null,
 *   conflict: boolean,
 *   downgradeBlocked: boolean,
 * }}
 */
export function planSkillInstall(input) {
  const scope = input.scope === 'home' ? 'home' : 'repo';
  const existingContent = input.existingContent ?? null;
  const targetContent = String(input.targetContent);
  const sourceVersion =
    input.packageVersion ?? skillVersionFromContent(targetContent);
  const installedVersion = skillVersionFromContent(existingContent);
  const result = (action, reason, conflict = false, downgradeBlocked = false) => ({
    action,
    reason,
    scope,
    sourceVersion,
    installedVersion,
    conflict,
    downgradeBlocked,
  });

  if (existingContent === null) return result('write', 'missing');
  if (existingContent === targetContent) {
    return result('skip', 'content-current');
  }
  if (scope === 'home') {
    if (installedVersion && !sourceVersion) {
      return result('skip', 'unknown-source-version', true, true);
    }
    if (
      installedVersion &&
      sourceVersion &&
      isVersionOlder(sourceVersion, installedVersion)
    ) {
      return result('skip', 'newer-home-version', true, true);
    }
  }
  if (skillContentIdentity(existingContent) === skillContentIdentity(targetContent)) {
    // Body matches; only arkVersion / visible description prefix drifted.
    // Refresh the stamp without --force so the picker shows arkgate@this-package.
    return result('write', 'stamp-refresh');
  }

  if (!input.force) return result('skip', 'existing-preserved', true);
  return result('write', 'content-update');
}

/** @returns {Record<string, string>} skill name → template body from package */
export function skillTemplateBodies() {
  return Object.fromEntries(skillTemplates());
}

/**
 * Count a present skill as stale only when content differs from the package
 * template AND the arkVersion stamp is missing or older than the package.
 * Content identity match → never stale (even if header lags).
 */
function isInstalledSkillStale(installedContent, templateContent, packageVersion) {
  if (!packageVersion) return false;
  if (skillContentMatchesTemplate(installedContent, templateContent)) return false;
  const installed = skillVersionFromContent(installedContent);
  return installed === null || isVersionOlder(installed, packageVersion);
}

function readAgentSkillTemplates() {
  const dir = path.join(__packageRoot, 'templates', 'agent-skills');
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  const results = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^[a-z0-9-]+$/.test(entry.name)) continue;
    const skillPath = path.join(dir, entry.name, 'SKILL.md');
    if (fs.existsSync(skillPath)) {
      results.push([entry.name, skillPath]);
    }
  }
  return results.length > 0 ? results.sort((a, b) => a[0].localeCompare(b[0])) : null;
}

export function skillTemplates() {
  const agentSkills = readAgentSkillTemplates();
  if (agentSkills) {
    return agentSkills.map(([name, skillPath]) => [name, fs.readFileSync(skillPath, 'utf8')]);
  }
  const dir = path.join(__packageRoot, 'templates', 'skills');
  // A missing/mispackaged templates dir would otherwise install zero skills with
  // exit 0 — warn so a packaging regression (e.g. "templates" dropped from the
  // package.json files array) is visible instead of a silent no-op.
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    console.error(
      `Warning: skill templates directory not found (${dir}); no /ark-* skills installed.`
    );
    return [];
  }
  return entries
    .filter((entry) => entry.isFile() && /^[a-z0-9-]+\.md$/.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .map((name) => [path.basename(name, '.md'), fs.readFileSync(path.join(dir, name), 'utf8')]);
}

/**
 * Point a host-native skills dir at the project canonical catalog.
 * Relative symlink so clones keep working. Fallback copy when the OS refuses links.
 * @returns {'linked'|'copied'|'current'|'skipped-customized'|'missing-canonical'}
 */
function ensureSkillAdapterLink(root, name, adapter, force = false) {
  const canonicalDir = path.join(root, SKILL_CANONICAL_DIR, name);
  const canonicalFile = path.join(canonicalDir, 'SKILL.md');
  if (!fs.existsSync(canonicalFile)) return 'missing-canonical';
  const linkPath = path.join(root, adapter.link);
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  const existing = fs.lstatSync(linkPath, { throwIfNoEntry: false });
  if (existing?.isSymbolicLink()) {
    const current = fs.readlinkSync(linkPath).replaceAll('\\', '/');
    if (current === adapter.target) return 'current';
    fs.unlinkSync(linkPath);
  } else if (existing) {
    const adapterFile = path.join(linkPath, 'SKILL.md');
    let adapterContent = null;
    try {
      adapterContent = fs.readFileSync(adapterFile, 'utf8');
    } catch {
      adapterContent = null;
    }
    const canonicalContent = fs.readFileSync(canonicalFile, 'utf8');
    if (
      !force &&
      adapterContent &&
      skillContentIdentity(adapterContent) !== skillContentIdentity(canonicalContent)
    ) {
      return 'skipped-customized';
    }
    fs.rmSync(linkPath, { recursive: true, force: true });
  }
  try {
    fs.symlinkSync(adapter.target, linkPath);
    return 'linked';
  } catch {
    fs.cpSync(canonicalDir, linkPath, { recursive: true });
    return 'copied';
  }
}

export function linkSkillHostAdapters(root, tools, skillNames, force = false) {
  const results = [];
  for (const tool of tools) {
    const adapterFor = SKILL_ADAPTER_LINKS[tool];
    if (!adapterFor) continue;
    for (const name of skillNames) {
      const adapter = adapterFor(name);
      results.push({
        tool,
        name,
        status: ensureSkillAdapterLink(root, name, adapter, force),
        relativePath: `${adapter.link}/SKILL.md`,
      });
    }
  }
  return results;
}

const HOME_ARK_SKILL_ROOTS = [
  () => path.join(codexSkillsDir()),
  () => path.join(os.homedir(), '.claude', 'skills'),
  () => path.join(os.homedir(), '.grok', 'skills'),
  // fx reads both home catalogs. A leftover ark-* name beside the project catalog
  // makes `$ark-*` load neither skill.
  () =>
    path.join(
      process.env.FX_HOME && String(process.env.FX_HOME).trim() !== ''
        ? path.resolve(process.env.FX_HOME)
        : path.join(os.homedir(), '.fx'),
      'skills'
    ),
  () => path.join(os.homedir(), '.agents', 'skills'),
];

function projectHasCanonicalCatalog(root, skillNames) {
  return skillNames.some((name) =>
    fs.existsSync(path.join(root, canonicalSkillPath(name)))
  );
}

/**
 * Remove frozen `/ark-*` directories from agent home catalogs when the project
 * already has `.agents/skills`. Codex/Cursor list user+repo; same name twice.
 * Never deletes non-Ark skills.
 */
export function pruneHomeArkSkillDuplicates(root, skillNames = skillTemplateNames()) {
  const names = [
    ...new Set([
      ...(skillNames.length ? skillNames : skillTemplateNames()),
      ...RETIRED_SKILL_NAMES,
    ]),
  ];
  const removed = [];
  if (!projectHasCanonicalCatalog(root, names)) {
    return { ok: false, reason: 'no-project-catalog', removed };
  }
  for (const dirFn of HOME_ARK_SKILL_ROOTS) {
    const dir = dirFn();
    for (const name of names) {
      const skillDir = path.join(dir, name);
      const stat = fs.lstatSync(skillDir, { throwIfNoEntry: false });
      if (!stat) continue;
      fs.rmSync(skillDir, { recursive: true, force: true });
      removed.push(skillDir);
    }
    const catalog = path.join(dir, '.arkgate-catalog.json');
    const pending = path.join(dir, '.arkgate-catalog.pending.json');
    for (const meta of [catalog, pending]) {
      if (fs.existsSync(meta)) {
        fs.rmSync(meta, { force: true });
        removed.push(meta);
      }
    }
  }
  return { ok: true, reason: 'pruned', removed };
}

/** Redirect names that no longer ship. Remove their managed project copies. */
const RETIRED_SKILL_NAMES = Object.freeze([
  'ark-architect',
  'ark-contract',
  'ark-fix',
  'ark-loop',
  'ark-think',
]);

/**
 * Remove old managed project copies of retired skills. Only files carrying the
 * `arkVersion` stamp are removed; a user-authored skill with the same name is
 * left alone. Home catalogs are handled separately by
 * `pruneHomeArkSkillDuplicates` and only with the explicit flag.
 */
export function pruneRetiredProjectSkillCopies(root, tools) {
  const removed = [];
  const skipped = [];
  const seen = new Set();
  for (const tool of tools) {
    const target = SKILL_TOOL_TARGETS[tool];
    if (!target) continue;
    for (const name of RETIRED_SKILL_NAMES) {
      const relativePath = target(name);
      if (seen.has(relativePath)) continue;
      seen.add(relativePath);
      const fullPath = path.join(root, relativePath);
      let content;
      try {
        content = fs.readFileSync(fullPath, 'utf8');
      } catch {
        continue;
      }
      if (!/^arkVersion:/m.test(content)) {
        skipped.push(relativePath);
        continue;
      }
      if (path.basename(fullPath) === 'SKILL.md') {
        fs.rmSync(path.dirname(fullPath), { recursive: true, force: true });
      } else {
        fs.rmSync(fullPath, { force: true });
      }
      removed.push(relativePath);
    }
  }
  return { removed, skipped };
}

// Skill names only, silent on a missing templates dir — for the freshness
// advisory below, which must not print packaging warnings on every check run.
export function skillTemplateNames() {
  const agentSkills = readAgentSkillTemplates();
  if (agentSkills) {
    return agentSkills.map(([name]) => name);
  }
  const dir = path.join(__packageRoot, 'templates', 'skills');
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isFile() && /^[a-z0-9-]+\.md$/.test(entry.name))
    .map((entry) => path.basename(entry.name, '.md'));
}

/**
 * Count present / stale / legacy-only skill files for one catalog root.
 * "stale" means content behind the package template (identity mismatch) with a
 * missing/older arkVersion stamp — not merely a lagging version header when the
 * body still matches the template (aligned with managed-upgrade classify).
 * @param {string[]} skillNames
 * @param {(name: string) => string} skillFile path builder
 * @param {string|null} packageVersion
 * @param {{ legacyFile?: (name: string) => string, templateBodies?: Record<string, string> }} [opts]
 */
export function assessSkillCatalogParity(skillNames, skillFile, packageVersion, opts = {}) {
  const expectedCount = skillNames.length;
  const templates = opts.templateBodies ?? skillTemplateBodies();
  const present = [];
  let stale = 0;
  for (const name of skillNames) {
    const file = skillFile(name);
    if (!fs.existsSync(file)) continue;
    let content;
    try {
      content = fs.readFileSync(file, 'utf8');
    } catch {
      // Unreadable path is not a usable install — count as missing (matches detectSkillGaps).
      continue;
    }
    present.push(name);
    if (isInstalledSkillStale(content, templates[name], packageVersion)) stale += 1;
  }
  let legacyCount = 0;
  if (typeof opts.legacyFile === 'function') {
    for (const name of skillNames) {
      if (fs.existsSync(opts.legacyFile(name))) legacyCount += 1;
    }
  }
  const presentCount = present.length;
  const missing = expectedCount - presentCount;
  const legacyPromptsOnly = presentCount === 0 && legacyCount > 0;
  const hasLegacyPrompts = legacyCount > 0;
  // Legacy prompts beside a complete modern catalog are not catalog debt.
  const ok = missing === 0 && stale === 0 && !legacyPromptsOnly;
  return {
    ok,
    missing,
    stale,
    presentCount,
    expectedCount,
    packageVersion: packageVersion ?? null,
    legacyPromptsOnly,
    hasLegacyPrompts,
    legacyCount,
    catalogComplete: missing === 0 && stale === 0 && presentCount === expectedCount,
  };
}

const CODEX_HOME_CATALOG = '.arkgate-catalog.json';
const CODEX_HOME_PENDING_CATALOG = '.arkgate-catalog.pending.json';
const CATALOG_TOKEN_PATTERN =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

function readCodexHomeCatalogMetadata(file, kind) {
  try {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return { exists: false, valid: false, version: null };
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) {
      return { exists: true, valid: false, version: null };
    }
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (kind === 'pending') {
      const keys =
        value && typeof value === 'object' && !Array.isArray(value)
          ? Object.keys(value).sort()
          : [];
      const valid =
        keys.join(',') === 'packageVersion,schemaVersion,token' &&
        value.schemaVersion === '1.0' &&
        isValidSemver(value.packageVersion) &&
        typeof value.token === 'string' &&
        CATALOG_TOKEN_PATTERN.test(value.token);
      return {
        exists: true,
        valid,
        version: valid ? value.packageVersion : null,
      };
    }
    if (
      value?.schemaVersion !== '1.0' ||
      !isValidSemver(value.packageVersion) ||
      !Array.isArray(value.skills)
    ) {
      return { exists: true, valid: false, version: null };
    }
    const seen = new Set();
    for (const skill of value.skills) {
      if (
        !skill ||
        typeof skill.name !== 'string' ||
        !/^ark-[a-z0-9-]+$/.test(skill.name) ||
        typeof skill.contentIdentity !== 'string' ||
        !/^sha256:[a-f0-9]{64}$/.test(skill.contentIdentity) ||
        seen.has(skill.name)
      ) {
        return { exists: true, valid: false, version: null };
      }
      seen.add(skill.name);
    }
    return { exists: true, valid: true, version: value.packageVersion };
  } catch {
    return { exists: true, valid: false, version: null };
  }
}

/**
 * Merge a home skill catalog and its pending catalog metadata: the floor is the
 * newer of the two versions; either file present means metadata is in play.
 * @param {{ exists: boolean, valid: boolean, version: string|null }} catalog
 * @param {{ exists: boolean, valid: boolean, version: string|null }} pending
 */
export function homeCatalogFloorState(catalog, pending) {
  let floorVersion = catalog.version;
  if (pending.version && (!floorVersion || isVersionOlder(floorVersion, pending.version))) {
    floorVersion = pending.version;
  }
  return {
    floorVersion,
    pendingVersion: pending.version,
    hasMetadata: catalog.exists || pending.exists,
    metadataInvalid:
      (catalog.exists && !catalog.valid) || (pending.exists && !pending.valid),
  };
}

function codexHomeCatalogState(skillsDir) {
  const catalog = readCodexHomeCatalogMetadata(
    path.join(skillsDir, CODEX_HOME_CATALOG),
    'catalog'
  );
  const pending = readCodexHomeCatalogMetadata(
    path.join(skillsDir, CODEX_HOME_PENDING_CATALOG),
    'pending'
  );
  return homeCatalogFloorState(catalog, pending);
}

function newerCodexHomeCatalogVersion(skillsDir, packageVersion, state = null) {
  if (!isValidSemver(packageVersion)) return null;
  const floorVersion = (state ?? codexHomeCatalogState(skillsDir)).floorVersion;
  return floorVersion && isVersionOlder(packageVersion, floorVersion)
    ? floorVersion
    : null;
}

/**
 * Repo + home Codex skill parity against the shipping package skill set.
 * Producer trees (templates/skills) and projects without AGENTS.md return null.
 *
 * @param {string} root
 * @returns {null | {
 *   packageVersion: string|null,
 *   expectedCount: number,
 *   repo: object,
 *   home: object,
 *   skillsDir: string,
 *   promptsDir: string,
 *   needsAttention: boolean,
 *   homeNeedsAttention: boolean,
 *   repoNeedsAttention: boolean,
 * }}
 */
export function assessCodexSkillParity(root) {
  if (!fs.existsSync(path.join(root, 'AGENTS.md'))) return null;
  if (fs.existsSync(path.join(root, 'templates', 'skills'))) return null;
  const skillNames = skillTemplateNames();
  if (skillNames.length === 0) return null;

  const packageVersion = arkPackageVersion();
  const skillsDir = codexSkillsDir();
  const promptsDir = codexPromptsDir();
  const repoSkill = (name) => path.join(root, SKILL_TOOL_TARGETS.codex(name));
  const repoLegacy = (name) => path.join(root, '.codex', 'prompts', `${name}.md`);
  const homeSkill = (name) => path.join(skillsDir, name, 'SKILL.md');
  const homeLegacy = (name) => path.join(promptsDir, `${name}.md`);

  const repo = assessSkillCatalogParity(skillNames, repoSkill, packageVersion, {
    legacyFile: repoLegacy,
  });
  const home = assessSkillCatalogParity(skillNames, homeSkill, packageVersion, {
    legacyFile: homeLegacy,
  });
  const homeCatalogState = codexHomeCatalogState(skillsDir);
  const newerHomeCatalog = newerCodexHomeCatalogVersion(
    skillsDir,
    packageVersion,
    homeCatalogState
  );
  const pendingRecoveryRequired =
    homeCatalogState.pendingVersion !== null && newerHomeCatalog === null;

  // Repo catalog matters when .codex is present (Codex host adopted) or repo skills/prompts exist.
  const repoInPlay =
    fs.existsSync(path.join(root, '.codex')) ||
    repo.presentCount > 0 ||
    repo.hasLegacyPrompts;
  // Home is "in play" only when ark skills or legacy prompts were actually installed there
  // (empty $CODEX_HOME/skills is optional multi-project — not debt).
  const homeInPlay =
    home.presentCount > 0 ||
    home.hasLegacyPrompts ||
    homeCatalogState.hasMetadata;

  if (!repoInPlay && !homeInPlay) return null;

  const repoNeedsAttention =
    repoInPlay && (repo.missing > 0 || repo.stale > 0 || repo.legacyPromptsOnly);
  const repoCatalogComplete = repoInPlay && repo.missing === 0 && !repo.legacyPromptsOnly;
  const homeNeedsAttention =
    !repoCatalogComplete &&
    newerHomeCatalog === null &&
    homeInPlay &&
    (home.missing > 0 ||
      home.stale > 0 ||
      home.legacyPromptsOnly ||
      pendingRecoveryRequired ||
      homeCatalogState.metadataInvalid);

  return {
    packageVersion,
    expectedCount: skillNames.length,
    repo: { ...repo, inPlay: repoInPlay },
    home: {
      ...home,
      inPlay: homeInPlay,
      skillsDir,
      promptsDir,
      catalogVersion: homeCatalogState.floorVersion,
      catalogNewerThanPackage: newerHomeCatalog !== null,
      pendingCatalogVersion: homeCatalogState.pendingVersion,
      pendingRecoveryRequired,
      catalogMetadataInvalid: homeCatalogState.metadataInvalid,
    },
    skillsDir,
    promptsDir,
    repoNeedsAttention,
    homeNeedsAttention,
    needsAttention: repoNeedsAttention || homeNeedsAttention,
  };
}

// A normal ark-check run is the reliable discovery point for new /ark-* skills.
// Ark ships no install lifecycle script (a postinstall banner would be blocked by
// modern package managers' script-approval policy anyway, so careful users never
// saw it — and it broke hardened installs). When a project has adopted Ark agent
// gates (AGENTS.md present) but a detected tool is missing
// skills this version ships, surface it here so agents and CI actually notice.
// Advisory only — never affects the exit code. Copilot has no reliable directory
// signal, so it is not auto-detected (explicit --tools only), matching resolveTools.
export function detectCodexHomeGap(root) {
  const parity = assessCodexSkillParity(root);
  if (!parity) return null;
  const { home, packageVersion, expectedCount, skillsDir, repo } = parity;
  const repoComplete =
    Boolean(repo?.inPlay) && repo.missing === 0 && !repo.legacyPromptsOnly;
  const homePresent = Boolean(home?.inPlay) && home.presentCount > 0;
  if (repoComplete && homePresent) {
    return {
      missing: 0,
      stale: 0,
      legacyPromptsOnly: false,
      hasLegacyPrompts: Boolean(home.hasLegacyPrompts),
      presentCount: home.presentCount,
      expectedCount,
      packageVersion,
      skillsDir,
      catalogVersion: home.catalogVersion,
      pendingRecoveryRequired: false,
      catalogMetadataInvalid: false,
      catalogStateReason: null,
      preferProject: true,
      duplicateHome: true,
    };
  }
  if (!parity.homeNeedsAttention) return null;
  return {
    missing: home.missing,
    stale: home.stale,
    legacyPromptsOnly: Boolean(home.legacyPromptsOnly),
    hasLegacyPrompts: Boolean(home.hasLegacyPrompts),
    presentCount: home.presentCount,
    expectedCount,
    packageVersion,
    skillsDir,
    catalogVersion: home.catalogVersion,
    pendingRecoveryRequired: Boolean(home.pendingRecoveryRequired),
    catalogMetadataInvalid: Boolean(home.catalogMetadataInvalid),
    catalogStateReason: home.catalogMetadataInvalid
      ? 'invalid catalog metadata'
      : home.pendingRecoveryRequired
        ? 'interrupted catalog commit'
        : null,
    preferProject: false,
    duplicateHome: false,
  };
}

/**
 * Repo-side Codex gaps: missing/stale .agents/skills or legacy .codex/prompts only.
 * @param {string} root
 * @returns {null | { missing: number, stale: number, legacyPromptsOnly: boolean, hasLegacyPrompts: boolean, presentCount: number, expectedCount: number, packageVersion: string|null }}
 */
export function detectCodexRepoSkillGap(root) {
  const parity = assessCodexSkillParity(root);
  if (!parity || !parity.repoNeedsAttention) return null;
  const { repo, packageVersion, expectedCount } = parity;
  return {
    missing: repo.missing,
    stale: repo.stale,
    legacyPromptsOnly: Boolean(repo.legacyPromptsOnly),
    hasLegacyPrompts: Boolean(repo.hasLegacyPrompts),
    presentCount: repo.presentCount,
    expectedCount,
    packageVersion,
  };
}

/**
 * Skill names referenced as `/ark-*` in AGENTS.md (or any instruction text).
 * @param {string} text
 * @returns {string[]}
 */
export function agentsMdSkillRefs(text) {
  if (!text || typeof text !== 'string') return [];
  const refs = new Set();
  const re = /\/(ark-[a-z0-9-]+)/g;
  let match;
  while ((match = re.exec(text)) !== null) refs.add(match[1]);
  return [...refs].sort();
}

/**
 * Verify that every `/ark-*` skill referenced by AGENTS.md (and known to this
 * package) is present in each selected host's skill catalog path.
 *
 * Compact routers intentionally omit `/ark-*` — they verify as ok with no checks.
 *
 * @param {string} root
 * @param {Iterable<string>} tools
 * @param {{ skillNames?: string[], agentsText?: string }} [options]
 * @returns {{ ok: boolean, missing: Array<{ tool: string, name: string, path: string }>, referenced: string[], checkedTools: string[], compact?: boolean }}
 */
export function verifyHostSkillCatalog(root, tools, options = {}) {
  const skillNames = new Set(options.skillNames ?? skillTemplateNames());
  let agentsText = options.agentsText;
  if (agentsText == null) {
    try {
      agentsText = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
    } catch {
      return { ok: true, missing: [], referenced: [], checkedTools: [] };
    }
  }
  if (isCompactRouterAgentsContent(agentsText)) {
    return { ok: true, missing: [], referenced: [], checkedTools: [], compact: true };
  }
  const referenced = agentsMdSkillRefs(agentsText).filter((name) => skillNames.has(name));
  const missing = [];
  const checkedTools = [];
  for (const tool of tools) {
    const target = SKILL_TOOL_TARGETS[tool];
    if (!target) continue;
    checkedTools.push(tool);
    for (const name of referenced) {
      const relativePath = target(name);
      if (!fs.existsSync(path.join(root, relativePath))) {
        missing.push({ tool, name, path: relativePath });
      }
    }
  }
  return { ok: missing.length === 0, missing, referenced, checkedTools };
}

export function detectSkillGaps(root) {
  if (!fs.existsSync(path.join(root, 'AGENTS.md'))) return [];
  try {
    if (isCompactRouterAgentsContent(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8'))) {
      return [];
    }
  } catch {
    // Continue with the ordinary missing-skill detection below.
  }
  // The Ark source tree keeps the skill templates at templates/skills/ — it's the
  // producer, not a consumer, so it must not nag itself to "install" its own skills.
  if (fs.existsSync(path.join(root, 'templates', 'skills'))) return [];
  const skillNames = skillTemplateNames();
  if (skillNames.length === 0) return [];
  const templates = skillTemplateBodies();
  const detected = [];
  if (fs.existsSync(path.join(root, '.claude'))) detected.push('claude');
  if (fs.existsSync(path.join(root, '.cursor'))) detected.push('cursor');
  if (fs.existsSync(path.join(root, '.codex'))) detected.push('codex');
  if (fs.existsSync(path.join(root, '.grok'))) detected.push('grok');
  // Same markers as resolveTools — Antigravity/OpenCode read or link the catalog.
  if (
    fs.existsSync(path.join(root, '.agents', 'hooks.json')) ||
    fs.existsSync(path.join(root, '.agents', 'mcp_config.json'))
  ) {
    detected.push('antigravity');
  }
  if (
    fs.existsSync(path.join(root, 'opencode.json')) ||
    fs.existsSync(path.join(root, 'opencode.jsonc')) ||
    fs.existsSync(path.join(root, '.opencode'))
  ) {
    detected.push('opencode');
  }
  if (fs.existsSync(path.join(root, '.fx')) || fs.existsSync(path.join(root, '.fx.json'))) {
    detected.push('fx');
  }
  if (fs.existsSync(path.join(root, '.windsurf'))) detected.push('windsurf');
  if (fs.statSync(path.join(root, '.clinerules'), { throwIfNoEntry: false })?.isDirectory()) {
    detected.push('cline');
  }
  // One-catalog trees may have `.agents/skills` and no host marker dir.
  // Without this, a colleague who `npm install`s a new pin keeps stale doors silently.
  if (
    fs.existsSync(path.join(root, SKILL_CANONICAL_DIR)) &&
    !detected.some((tool) => skillTargetIsCanonical(tool))
  ) {
    detected.push(SKILL_CANONICAL_TOOL);
  }
  const version = arkPackageVersion();
  const gaps = [];
  for (const tool of detected) {
    const target = SKILL_TOOL_TARGETS[tool];
    if (!target) continue;
    let missing = 0;
    let stale = 0;
    for (const name of skillNames) {
      const file = path.join(root, target(name));
      if (!fs.existsSync(file)) {
        missing += 1;
        continue;
      }
      let content;
      try {
        content = fs.readFileSync(file, 'utf8');
      } catch {
        missing += 1;
        continue;
      }
      // Content identity match with package template → not stale (version header may lag).
      if (isInstalledSkillStale(content, templates[name], version)) stale += 1;
    }
    let legacyPromptsOnly = false;
    let hasLegacyPrompts = false;
    let legacyAdvisory = false;
    if (tool === 'codex') {
      const legacyCount = skillNames.filter((name) =>
        fs.existsSync(path.join(root, '.codex', 'prompts', `${name}.md`))
      ).length;
      hasLegacyPrompts = legacyCount > 0;
      // Flat prompts without any SKILL.md catalog entries are not loadable.
      legacyPromptsOnly = hasLegacyPrompts && missing === skillNames.length;
      // Modern catalog complete + leftover flat prompts → advisory only (safe delete).
      legacyAdvisory =
        hasLegacyPrompts && !legacyPromptsOnly && missing === 0 && stale === 0;
    }
    if (missing > 0 || stale > 0 || legacyPromptsOnly || legacyAdvisory) {
      gaps.push({
        tool,
        missing,
        stale,
        ...(legacyPromptsOnly ? { legacyPromptsOnly: true } : {}),
        ...(hasLegacyPrompts ? { hasLegacyPrompts: true } : {}),
        ...(legacyAdvisory
          ? { legacyAdvisory: true, catalogComplete: true }
          : {}),
      });
    }
  }
  return gaps;
}

/**
 * Preserve the full detected inventory for JSON/reporting, but keep immediate
 * human remediation scoped to the host running this process.
 */
export function skillGapsForActiveHost(skillGaps, env = process.env) {
  const activeHost = detectActiveAgentHost(env);
  if (!activeHost) return skillGaps ?? [];
  return (skillGaps ?? []).filter(
    (gap) => gap.tool === activeHost || gap.tool === SKILL_CANONICAL_TOOL
  );
}

/**
 * One skills-status read. A missing `.agents/skills` is not current.
 * Callers print `message` at most once.
 * @param {string} root
 * @param {object[]|undefined} skillGaps detectSkillGaps result; omit to scan
 * @param {NodeJS.ProcessEnv} [env]
 */
export function skillCatalogStatus(root, skillGaps, env = process.env) {
  const gaps = skillGaps === undefined ? detectSkillGaps(root) : skillGaps ?? [];
  const human = skillGapsForActiveHost(gaps, env);
  const legacyCodex = human.some((g) => g.tool === 'codex' && g.legacyPromptsOnly);
  const legacyAdvisory = human.some((g) => g.tool === 'codex' && g.legacyAdvisory && g.catalogComplete);
  const rest = human.filter((g) => !(g.tool === 'codex' && (g.legacyPromptsOnly || g.legacyAdvisory)));
  const missing = rest.reduce((s, g) => s + (g.missing || 0), 0);
  const stale = rest.reduce((s, g) => s + (g.stale || 0), 0);
  let citeExists = false;
  let compact = false;
  if (root) {
    citeExists = fs.existsSync(path.join(root, SKILL_CANONICAL_DIR));
    try {
      compact = isCompactRouterAgentsContent(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8'));
    } catch { /* no AGENTS.md */ }
  }
  const dayZero = compact && !citeExists && missing + stale === 0 && !legacyCodex;
  const current = citeExists && missing + stale === 0 && !legacyCodex;
  const tools = rest.map((g) => skillGapToolLabel(g.tool)).filter(Boolean).join(', ');
  const message = dayZero
    ? 'Skill pack not installed (.agents/skills is not on disk). Compact start does not install it.'
    : missing + stale > 0
      ? `${missing} missing / ${stale} content-behind-package /ark-* skill(s) for ${tools}`
      : null;
  const missingByHost = {};
  for (const g of gaps) if ((g.missing || 0) > 0 && g.tool) missingByHost[g.tool] = g.missing;
  return {
    current, dayZero, legacyCodex, legacyAdvisory, missing, stale, tools, missingByHost, message,
    claim: '/ark-* skills current for detected tools',
    cites: current ? [SKILL_CANONICAL_DIR] : [],
    fix: message ? arkCommand(root, 'ark-check', '--install-agent-gates --skills-only') : null,
  };
}

/**
 * Human-facing skill / Codex catalog gap lines for ark-check (non-JSON).
 * @param {string} root
 * @param {{ skillGaps: object[], codexHomeGap: object|null, codexRepoSkillGap: object|null, codexSessionActive: boolean, env?: NodeJS.ProcessEnv, color: { dim: Function, yellow: Function } }} opts
 */
export function printSkillAndCodexGapHints(root, opts) {
  const { codexHomeGap, codexRepoSkillGap, codexSessionActive, color } = opts;
  const status = skillCatalogStatus(root, opts.skillGaps, opts.env);
  if (status.legacyCodex) {
    console.log(
      color.yellow(
        'Codex has legacy flat .codex/prompts/ark-*.md only — those are not loadable as skills. ' +
          `Install the real catalog: ${arkCommand(root, 'ark-check', '--install-agent-gates --skills-only --tools codex --force')}`
      )
    );
  }
  if (status.legacyAdvisory) {
    console.log(
      color.dim(
        'Codex .agents/skills catalog is complete; leftover .codex/prompts/ark-*.md are not loadable and safe to delete (not required).'
      )
    );
  }
  if (status.missing > 0) {
    console.log(
      color.dim(
        `${status.missing} /ark-* skill(s) not installed for ${status.tools} (this Ark version ships them). ` +
          `Install: ${arkCommand(root, 'ark-check', '--install-agent-gates')}`
      )
    );
  }
  if (status.stale > 0) {
    console.log(
      color.yellow(
        `${status.stale} /ark-* skill(s) content behind this Ark package for ${status.tools}. ` +
          `Refresh skills only (do not re-adopt): ${arkCommand(root, 'ark-check', '--install-agent-gates --skills-only --force')}`
      )
    );
  }
  if (codexHomeGap) {
    const deferred = !codexSessionActive;
    if (codexHomeGap.duplicateHome) {
      const msg =
        `Codex home $CODEX_HOME/skills/ark-* duplicates project .agents/skills (picker shows two copies). ` +
        (deferred
          ? 'Deferred unless you use Codex. '
          : '') +
        `Remove home copies: ${arkCommand(root, 'ark-check', '--install-agent-gates --skills-only --prune-home-duplicates')}`;
      console.log(deferred ? color.dim(msg) : color.yellow(msg));
    } else {
      const parts = [];
      if (codexHomeGap.legacyPromptsOnly) parts.push('legacy-prompts-only');
      if (codexHomeGap.missing > 0) parts.push(`${codexHomeGap.missing} missing`);
      if (codexHomeGap.stale > 0) parts.push(`${codexHomeGap.stale} content-behind-package`);
      if (codexHomeGap.pendingRecoveryRequired) parts.push('interrupted catalog commit');
      if (codexHomeGap.catalogMetadataInvalid) parts.push('invalid catalog metadata');
      const deferredNote = deferred
        ? ' Deferred unless you use Codex — not a blocker for Grok/Claude/Cursor. '
        : ' ';
      const msg =
        `Codex home skill catalog (${codexSkillsDir()}) behind this Ark (${parts.join(', ')}).` +
        deferredNote +
        `Catalog is $CODEX_HOME/skills/<name>/SKILL.md (not flat prompts). ` +
        (codexHomeGap.catalogMetadataInvalid
          ? 'Inspect the shared catalog metadata before retrying; invalid metadata fails safe.'
          : `When using Codex: ${arkCommand(root, 'ark-check', '--install-agent-gates --skills-only --codex-home --force')}`);
      console.log(deferred ? color.dim(msg) : color.yellow(msg));
    }
  }
  if (codexRepoSkillGap && codexSessionActive) {
    const parts = [];
    if (codexRepoSkillGap.legacyPromptsOnly) parts.push('legacy-prompts-only');
    if (codexRepoSkillGap.missing > 0) parts.push(`${codexRepoSkillGap.missing} missing`);
    if (codexRepoSkillGap.stale > 0) parts.push(`${codexRepoSkillGap.stale} content-behind-package`);
    console.log(
      color.yellow(
        `Codex repo skill catalog (.agents/skills) needs refresh (${parts.join(', ')}). ` +
          `Fix: ${arkCommand(root, 'ark-check', '--install-agent-gates --skills-only --tools codex --force')}`
      )
    );
  }
}
