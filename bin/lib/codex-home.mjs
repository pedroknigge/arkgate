/**
 * Codex home config ($CODEX_HOME/config.toml) — paths, multi-project wire, adoption assess.
 * Extracted from agent-gates so install/doctor stay orchestration-only (R7 review).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { arkMcpCommandParts, runnerPrefixLength } from './package-manager.mjs';
import { tomlKeys } from './toml-keys.mjs';

const PREFERRED_CODEX_MCP_BIN = 'arkgate-mcp';

/** Where Codex loads slash-command prompts ($CODEX_HOME/prompts) — legacy, not the skill catalog. */
export function codexPromptsDir() {
  const base = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  return path.join(base, 'prompts');
}

/**
 * Where Codex loads user/home SKILL.md skills ($CODEX_HOME/skills/<name>/SKILL.md).
 * Repo-scoped skills live at `.agents/skills/<name>/SKILL.md` (Agent Skills standard).
 */
export function codexSkillsDir() {
  const base = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  return path.join(base, 'skills');
}

/** Where Codex loads MCP servers ($CODEX_HOME/config.toml) — global, not project-local. */
export function codexConfigPath() {
  const base = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  return path.join(base, 'config.toml');
}

/** True when CODEX_HOME is unset/empty or resolves to the real default ~/.codex. */
export function usesDefaultCodexHome(env = process.env, homeDir = os.homedir()) {
  const configured = env?.CODEX_HOME;
  if (typeof configured !== 'string' || configured.trim() === '') return true;
  return path.resolve(configured) === path.resolve(homeDir, '.codex');
}

/** Temp / upgrade sandbox roots must never remain as Codex MCP --root. */
export function isTempOrUpgradeRoot(p) {
  if (!p || typeof p !== 'string') return false;
  const n = p.replace(/\\/g, '/');
  return (
    /\/var\/folders\//i.test(n) ||
    /\/tmp\//i.test(n) ||
    /\/Temp\//i.test(n) ||
    /ark-upgrade/i.test(n) ||
    /\/(?:\.claude|\.codex|\.grok)\/worktrees\//i.test(n) ||
    /\/T\/(?:ark-|grok-)/i.test(n) ||
    /[\\/]AppData[\\/]Local[\\/]Temp[\\/]/i.test(n)
  );
}

/**
 * Stable secondary table name: basename + short path hash so two projects named
 * `app` do not collide on `mcp_servers.ark_app`.
 */
export function codexProjectSlug(absRoot) {
  const abs = path.resolve(absRoot);
  const base =
    path
      .basename(abs)
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 40) || 'project';
  const hash = crypto.createHash('sha1').update(abs).digest('hex').slice(0, 8);
  return `${base}_${hash}`;
}

/** Parse the one generated-style TOML args array from an MCP table body. */
export function extractCodexArgsFromBlock(block) {
  if (!block || typeof block !== 'string') return null;
  const matches = [
    ...block.matchAll(/^[ \t]*args[ \t]*=[ \t]*\[([^\]\r\n]*)\][ \t]*(?:#.*)?$/gm),
  ];
  if (matches.length !== 1) return null;
  const tokens = [...matches[0][1].matchAll(/"(?:\\.|[^"\\])*"|'[^']*'/g)];
  const shape = matches[0][1].replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, '__ARK_STRING__');
  if (!/^[ \t]*(?:__ARK_STRING__(?:[ \t]*,[ \t]*__ARK_STRING__)*[ \t]*,?)?[ \t]*$/.test(shape)) {
    return null;
  }
  try {
    return tokens.map((match) =>
      match[0].startsWith('"') ? JSON.parse(match[0]) : match[0].slice(1, -1)
    );
  } catch {
    return null;
  }
}

/** Extract `--root` from one TOML mcp_servers table body. */
export function extractCodexRootFromBlock(block) {
  const args = extractCodexArgsFromBlock(block);
  const index = args?.indexOf('--root') ?? -1;
  return index >= 0 && typeof args[index + 1] === 'string' ? args[index + 1] : null;
}

/**
 * All Ark MCP server tables in a Codex config.toml.
 * @returns {Array<{ table: string, root: string|null, block: string, start: number, end: number }>}
 */
export function listCodexArkServerTables(tomlText) {
  if (!tomlText || typeof tomlText !== 'string') return [];
  const out = [];
  const headerRe =
    /^[ \t]*\[[ \t]*(?:"mcp_servers"|'mcp_servers'|mcp_servers)[ \t]*\.[ \t]*(?:"(ark(?:_[a-zA-Z0-9_-]*)?)"|'(ark(?:_[a-zA-Z0-9_-]*)?)'|(ark(?:_[a-zA-Z0-9_-]*)?))[ \t]*\][ \t]*(?:#.*)?$/gm;
  const headers = [];
  let hm;
  while ((hm = headerRe.exec(tomlText)) !== null) {
    headers.push({ table: hm[1] ?? hm[2] ?? hm[3], index: hm.index });
  }
  for (let i = 0; i < headers.length; i++) {
    const start = headers[i].index;
    let end = tomlText.length;
    const rest = tomlText.slice(start + 1);
    const other = rest.search(/\n(?=[ \t]*\[)/);
    if (other >= 0) end = start + 1 + other;
    const block = tomlText.slice(start, end).replace(/\s+$/, '\n');
    out.push({
      table: headers[i].table,
      root: extractCodexRootFromBlock(block),
      block,
      start,
      end,
    });
  }
  return out;
}

/**
 * Replace an existing `[mcp_servers.<table>]` block or append a new one.
 * `block` should include the header line; trailing whitespace is normalized.
 */
export function upsertCodexMcpTable(tomlText, tableName, block) {
  const existing = tomlText || '';
  const normalized = `${String(block).replace(/\s+$/, '')}\n`;
  const tables = listCodexArkServerTables(existing);
  const hit = tables.find((t) => t.table === tableName);
  if (hit) {
    return `${existing.slice(0, hit.start)}${normalized}${existing.slice(hit.end).replace(/^\n+/, '\n')}`;
  }
  if (existing.length === 0) return normalized;
  const sep = existing.endsWith('\n\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
  return `${existing}${sep}${normalized}`;
}

function tomlString(value) {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function tomlLaunchLines({ command, args }) {
  return `command = ${tomlString(command)}\nargs = [${args.map(tomlString).join(', ')}]`;
}

/** The same MCP table block with another launch command; every other key stays. */
export function withTomlLaunch(block, { command, args }) {
  return block
    .replace(
      /^([ \t]*command[ \t]*=[ \t]*)(?:"(?:\\.|[^"\\])*"|'[^']*')/m,
      (_, key) => key + tomlString(command)
    )
    .replace(
      /^([ \t]*args[ \t]*=[ \t]*)\[[^\]\r\n]*\]/m,
      (_, key) => `${key}[${args.map(tomlString).join(', ')}]`
    );
}

/** Primary table entry or null. */
export function codexPrimaryTable(tomlText) {
  return listCodexArkServerTables(tomlText).find((t) => t.table === 'ark') ?? null;
}

/** True when the text defines `mcp_servers.ark` in any form, or names both and is not TOML. */
export function codexNamesArkServer(tomlText) {
  const keys = tomlKeys(tomlText);
  if (keys) return keys.some(({ path: [parent, name] }) => parent === 'mcp_servers' && name === 'ark');
  const live = tomlText.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');
  return /mcp_servers/.test(live) && /\bark\b/.test(live);
}

/** False when a new `[mcp_servers.ark]` table would define a key twice, which is not valid TOML. */
export function codexCanAddArkTable(tomlText) {
  return (
    !codexNamesArkServer(tomlText) &&
    !tomlKeys(tomlText)?.some(
      ({ path: keyPath, form }) =>
        form !== 'table' && keyPath.length === 1 && keyPath[0] === 'mcp_servers'
    )
  );
}

/** Secondary (non-primary) table whose --root is this project, if any. */
export function codexScopedTableForRoot(tomlText, absRoot) {
  const abs = path.resolve(absRoot);
  for (const entry of listCodexArkServerTables(tomlText)) {
    if (entry.table === 'ark') continue;
    if (!entry.root) continue;
    try {
      if (path.resolve(entry.root) === abs) return entry.table;
    } catch {
      /* ignore */
    }
  }
  return null;
}

export function extractCodexCommandFromBlock(block) {
  const matches = [
    ...String(block || '').matchAll(
      /^[ \t]*command[ \t]*=[ \t]*("(?:\\.|[^"\\])*"|'[^']*')[ \t]*(?:#.*)?$/gm
    ),
  ];
  if (matches.length !== 1) return null;
  try {
    return matches[0][1].startsWith('"')
      ? JSON.parse(matches[0][1])
      : matches[0][1].slice(1, -1);
  } catch {
    return null;
  }
}

function executableName(value) {
  if (typeof value !== 'string' || value !== value.trim() || value.length === 0) return '';
  return path.posix
    .basename(value.replace(/\\/g, '/'))
    .replace(/\.(?:cmd|exe)$/i, '')
    .toLowerCase();
}

function isArkMcpToken(value) {
  return /^(?:arkgate-mcp|ark-mcp)(?:\.mjs)?$/.test(executableName(value));
}

function codexArkMcpInvocation(command, args) {
  if (
    !command ||
    !Array.isArray(args) ||
    [command, ...args].filter(isArkMcpToken).length !== 1
  ) {
    return false;
  }
  const argv = [command, ...args];
  if (isArkMcpToken(command)) return { binArgs: argv.slice(1) };
  const runner = executableName(command);
  const prefix = runnerPrefixLength(runner, args);
  if ((runner === 'npx' || runner === 'yarn' || runner === 'bunx') && isArkMcpToken(args[prefix])) {
    return { binArgs: argv.slice(prefix + 2) };
  }
  if (runner === 'node') {
    const script = args[0]?.replace(/\\/g, '/');
    return isArkMcpToken(script) && /(?:^|\/)bin\/ark-mcp\.mjs$/.test(script)
      ? { binArgs: argv.slice(2) }
      : false;
  }
  if (runner !== 'pnpm') return false;
  const binIndex =
    args[0] === 'exec'
      ? 1
      : args[0] === '--config.verify-deps-before-run=false' && args[1] === 'exec'
        ? 2
        : -1;
  return binIndex >= 0 && isArkMcpToken(args[binIndex])
    ? { binArgs: argv.slice(binIndex + 2) }
    : false;
}

function singleOptionValue(args, option) {
  const indexes = args.flatMap((value, index) => (value === option ? [index] : []));
  return indexes.length === 1 ? args[indexes[0] + 1] ?? null : null;
}

function projectPathFlavor(projectRoot) {
  const windows = /^(?:[A-Za-z]:[\\/]|\\\\)/.test(projectRoot);
  return {
    api: windows ? path.win32 : path,
    comparable: (value) => (windows ? value.toLowerCase() : value),
  };
}

export function blockHasWorkingDirectoryOverride(block) {
  return /^[ \t]*(?:cwd|"cwd"|'cwd')[ \t]*=/m.test(String(block || ''));
}

/** True when project TOML owns the primary Ark MCP binding for that project. */
export function codexProjectMcpIsValid(tomlText, projectRoot) {
  if (listCodexArkServerTables(tomlText).filter((entry) => entry.table === 'ark').length !== 1) {
    return false;
  }
  const primary = codexPrimaryTable(tomlText);
  const args = extractCodexArgsFromBlock(primary?.block);
  const command = extractCodexCommandFromBlock(primary?.block);
  const invocation = args && codexArkMcpInvocation(command, args);
  if (!invocation || blockHasWorkingDirectoryOverride(primary?.block)) return false;
  const rootArg = singleOptionValue(invocation.binArgs, '--root');
  const configArg = singleOptionValue(invocation.binArgs, '--config');
  if (!rootArg || !configArg || invocation.binArgs.length !== 4) return false;
  try {
    const { api, comparable } = projectPathFlavor(projectRoot);
    const resolvedRoot = api.resolve(projectRoot);
    const requestedRoot = api.resolve(resolvedRoot, rootArg);
    const requestedConfig = api.resolve(resolvedRoot, configArg);
    return (
      comparable(requestedRoot) === comparable(resolvedRoot) &&
      comparable(requestedConfig) === comparable(api.join(resolvedRoot, 'ark.config.json'))
    );
  } catch {
    return false;
  }
}

/** Extract --root from primary [mcp_servers.ark]. */
export function extractCodexArkRootFromToml(tomlText) {
  return codexPrimaryTable(tomlText)?.root ?? null;
}

export function codexArkBlockHasPreferredBin(tomlText) {
  const primary = codexPrimaryTable(tomlText);
  if (!primary) return false;
  const args = extractCodexArgsFromBlock(primary.block) ?? [];
  if (extractCodexCommandFromBlock(primary.block) === 'node') {
    return Boolean(codexArkMcpInvocation('node', args));
  }
  const bins = args.filter((value) => /^(arkgate-mcp|ark-mcp)$/.test(value));
  return bins.length === 1 && bins[0] === PREFERRED_CODEX_MCP_BIN;
}

/**
 * True when primary is broken (temp root / dual bin) and should rewrite fail-closed.
 * Permanent different project roots are NOT broken — multi-project uses a secondary table.
 * Args that cannot be read belong to the user, and may serve another project.
 */
export function codexArkBlockNeedsRewrite(tomlText, absRoot) {
  const primary = codexPrimaryTable(tomlText);
  if (!primary) return true;
  if (!extractCodexArgsFromBlock(primary.block)) return false;
  const rootArg = primary.root;
  if (!rootArg || isTempOrUpgradeRoot(rootArg)) return true;
  try {
    if (path.resolve(rootArg) !== path.resolve(absRoot)) {
      if (!isTempOrUpgradeRoot(rootArg)) return false;
      return true;
    }
  } catch {
    return true;
  }
  if (!codexArkBlockHasPreferredBin(tomlText)) return true;
  return false;
}

/**
 * Assess Codex home MCP vs this project. Pure (no I/O).
 * @returns {{
 *   root: string|null,
 *   tempPath: boolean,
 *   wrongRoot: boolean,
 *   preferredBin: boolean,
 *   needsRewrite: boolean,
 *   multiProject: boolean,
 *   scopedTable: string|null,
 *   gap: null | { id: string, severity: string, message: string, fixArgs: string }
 * }}
 */
export function assessCodexHomeMcp(tomlText, absRoot) {
  const resolvedRoot = path.resolve(absRoot);
  if (!codexPrimaryTable(tomlText)) {
    return {
      root: null,
      tempPath: false,
      wrongRoot: false,
      preferredBin: false,
      needsRewrite: false,
      multiProject: false,
      scopedTable: null,
      gap: null,
    };
  }
  const rootArg = extractCodexArkRootFromToml(tomlText);
  const temp = isTempOrUpgradeRoot(rootArg);
  let wrongRoot = false;
  try {
    wrongRoot = rootArg ? path.resolve(rootArg) !== resolvedRoot : true;
  } catch {
    wrongRoot = true;
  }
  const preferredBin = codexArkBlockHasPreferredBin(tomlText);
  const needsRewrite = codexArkBlockNeedsRewrite(tomlText, resolvedRoot);
  const scopedTable = wrongRoot && !temp ? codexScopedTableForRoot(tomlText, resolvedRoot) : null;
  const multiProject = Boolean(wrongRoot && !temp && !needsRewrite);

  let gap = null;
  if (needsRewrite) {
    gap = {
      id: 'codex-home-mcp',
      severity: temp || wrongRoot ? 'warn' : 'info',
      message: temp
        ? `Codex home MCP --root points at a temp/upgrade path (${rootArg})`
        : wrongRoot
          ? `Codex home MCP --root is not this project (${rootArg || 'missing'} ≠ ${resolvedRoot})`
          : `Codex home MCP should use a single ${PREFERRED_CODEX_MCP_BIN} bin with absolute project paths`,
      fixArgs: '--install-agent-gates --codex-home --force',
    };
  } else if (multiProject) {
    const owner = rootArg ? `another project (${rootArg})` : 'a server whose args Ark cannot read';
    gap = {
      id: 'codex-home-multi-project',
      severity: 'info',
      message: scopedTable
        ? `Codex primary [mcp_servers.ark] is bound to ${owner}; ` +
          `this project is registered as [mcp_servers.${scopedTable}]. ` +
          `With both active, call ark_identity before you use Ark MCP evidence.`
        : `Codex home primary MCP --root is not this project: it is bound to ${owner}, ` +
          `not to ${resolvedRoot}. ` +
          `Do not use its evidence here. The Ark MCP server is optional: the CLI needs none, ` +
          `and a project-scoped binding leaves the global primary unchanged.`,
      fixArgs: '--install-agent-gates --tools codex --with-mcp',
    };
  }

  return {
    root: rootArg,
    tempPath: temp,
    wrongRoot,
    preferredBin,
    needsRewrite,
    multiProject,
    scopedTable,
    gap,
  };
}

/**
 * True when Codex home already holds an Ark server for this project, or a broken primary
 * one that `--codex-home` repairs. Without either, only `--with-mcp` registers the server.
 */
export function codexHomeHasOwnOrBrokenArk(root) {
  let text;
  try {
    text = fs.readFileSync(codexConfigPath(), 'utf8');
  } catch {
    return false;
  }
  const absRoot = path.resolve(root);
  const primary = codexPrimaryTable(text);
  if (codexScopedTableForRoot(text, absRoot)) return true;
  if (!primary) return false;
  return (
    codexArkBlockNeedsRewrite(text, absRoot) ||
    Boolean(primary.root && path.resolve(primary.root) === absRoot)
  );
}

/**
 * Merge [mcp_servers.ark] (or scoped secondary) into Codex home config.toml.
 * Without --force, permanent other-project primary is left alone; this project gets
 * [mcp_servers.ark_<slug>], as it does beside a primary whose args cannot be read.
 * Temp/stale roots rewrite fail-closed.
 *
 * All mutations go through upsertCodexMcpTable (single table model).
 */
export function wireCodexMcp(root, force) {
  const file = codexConfigPath();
  const absRoot = path.resolve(root);
  const absConfig = path.join(absRoot, 'ark.config.json');
  const launch = arkMcpCommandParts(root, ['--root', absRoot, '--config', absConfig], {
    absolute: true,
  });
  const makeBlock = (table) => `[mcp_servers.${table}]\n${tomlLaunchLines(launch)}`;

  let existing = '';
  try {
    if (fs.existsSync(file)) existing = fs.readFileSync(file, 'utf8');
  } catch (error) {
    return { status: 'failed', file, message: error.message };
  }

  const primary = codexPrimaryTable(existing);
  const hasPrimary = Boolean(primary);
  const differentProject =
    hasPrimary && (!primary.root || path.resolve(primary.root) !== absRoot);
  const mustRewrite = hasPrimary && codexArkBlockNeedsRewrite(existing, absRoot);

  const writeToml = (next) => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, next);
      return null;
    } catch (error) {
      return { status: 'failed', file, message: error.message };
    }
  };

  // Multi-project: leave primary alone; upsert scoped secondary for this root.
  if (differentProject && !force && !mustRewrite) {
    const existingScoped = codexScopedTableForRoot(existing, absRoot);
    const table = existingScoped || `ark_${codexProjectSlug(absRoot)}`;
    const scoped = listCodexArkServerTables(existing).find((entry) => entry.table === table)?.block;
    if (scoped && !(extractCodexArgsFromBlock(scoped) && extractCodexCommandFromBlock(scoped))) {
      return { status: 'skipped', file, table };
    }
    const next = upsertCodexMcpTable(
      existing,
      table,
      scoped ? withTomlLaunch(scoped, launch) : makeBlock(table)
    );
    const err = writeToml(next);
    if (err) return err;
    return { status: 'written-multi', file, table, primaryUnchanged: true };
  }

  if (hasPrimary && !force && !mustRewrite) {
    // This project's own entry: trade a resident package-manager runner for node, keep user keys.
    const usesRunner = ['npx', 'pnpm', 'yarn', 'bunx'].includes(
      extractCodexCommandFromBlock(primary.block)
    );
    if (!usesRunner || launch.command !== 'node') return { status: 'skipped', file };
    const err = writeToml(
      upsertCodexMcpTable(existing, 'ark', withTomlLaunch(primary.block, launch))
    );
    return err ?? { status: 'updated', file };
  }

  if (!hasPrimary && !codexCanAddArkTable(existing)) {
    return {
      status: 'failed',
      file,
      message: 'cannot add [mcp_servers.ark]: remove the inline or dotted mcp_servers entry first',
    };
  }
  const next = upsertCodexMcpTable(existing, 'ark', makeBlock('ark'));
  const err = writeToml(next);
  if (err) return err;
  return {
    status: hasPrimary ? 'updated' : 'written',
    file,
    ...(mustRewrite && !force ? { reason: 'temp-or-stale-root' } : {}),
  };
}
