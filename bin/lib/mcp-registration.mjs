/**
 * Ark MCP server registration in host config files.
 *
 * The server is advisory and opt-in (`--with-mcp`): one stdio process lives as long as
 * each agent session, while the write hook and CI enforce without it. The host file is the
 * record of that choice, so install and upgrade keep a registration that is there and never
 * add one that is not. A command the installer did not generate belongs to the user.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fxMcpJson, mcpJson } from './ci-and-commands.mjs';
import {
  codexCanAddArkTable,
  codexPrimaryTable,
  upsertCodexMcpTable,
  withTomlLaunch,
} from './codex-home.mjs';
import { mergeArkMcpJson } from './gate-files.mjs';
import {
  codexProjectConfig,
  grokProjectConfig,
  mergeOpencodeArkMcp,
  opencodeProjectConfig,
} from './hook-templates.mjs';
import { mcpArgsHaveDuplicateBins, stripMcpServerArgs } from './mcp-adoption.mjs';
import { MCP_REGISTRATION_FILES, arkMcpRegistrationState, jsonServer, readLaunch } from './mcp-launch.mjs';
import { arkMcpCommandParts, isHoistedWorkspacePackage } from './package-manager.mjs';

export { MCP_REGISTRATION_FILES, arkMcpRegistrationState };

const REGISTRATIONS = {
  '.mcp.json': { hosts: ['claude', 'fx'], render: mcpJson },
  '.cursor/mcp.json': { hosts: ['cursor'], render: mcpJson },
  '.codex/config.toml': { hosts: ['codex'], render: codexProjectConfig },
  '.grok/config.toml': { hosts: ['grok'], render: grokProjectConfig },
  '.agents/mcp_config.json': { hosts: ['antigravity'], render: mcpJson },
  'opencode.json': { hosts: ['opencode'], render: opencodeProjectConfig },
};

function registrationHosts(file) {
  return REGISTRATIONS[file].hosts;
}

function registrationTemplate(relativePath, root, tools) {
  if (relativePath === '.mcp.json' && tools?.has('fx') && !tools?.has('claude')) {
    return fxMcpJson(root);
  }
  return REGISTRATIONS[relativePath].render(root);
}

/** Files `--with-mcp` writes for the selected hosts; `.mcp.json` when no host has its own. */
export function mcpRegistrationFilesFor(tools) {
  const files = MCP_REGISTRATION_FILES.filter((file) =>
    registrationHosts(file).some((host) => tools.has(host))
  );
  return files.length > 0 ? files : ['.mcp.json'];
}

function withLaunch(relativePath, text, { command, args }) {
  if (relativePath.endsWith('.toml')) {
    const { block } = codexPrimaryTable(text);
    return upsertCodexMcpTable(text, 'ark', withTomlLaunch(block, { command, args }));
  }
  const doc = JSON.parse(text);
  const server = jsonServer(relativePath, doc);
  const argvLaunch = relativePath === 'opencode.json' || Array.isArray(server?.command);
  Object.assign(server, argvLaunch ? { command: [command, ...args] } : { command, args });
  if (argvLaunch && relativePath !== 'opencode.json') delete server.args;
  const indent = text.match(/^\s*\{\r?\n([ \t]+)/)?.[1] ?? 2;
  return `${JSON.stringify(doc, null, indent)}\n`;
}

/** A Yarn Plug'n'Play file in the project, or above a package that its workspace installs. */
function usesPnp(root) {
  const hoisted = isHoistedWorkspacePackage(root);
  for (let dir = path.resolve(root); ; dir = path.dirname(dir)) {
    if (['.pnp.cjs', '.pnp.js'].some((file) => fs.existsSync(path.join(dir, file)))) return true;
    if (!hoisted || dir === path.dirname(dir)) return false;
  }
}

/**
 * Same registration with the current launch command: server flags and every user key stay.
 * Text comes back unchanged when it is absent, custom, or already current. A `node` launcher
 * is not traded for a runner, so a checkout without node_modules cannot rewrite it. Under
 * Plug'n'Play there never is one, so the runner is the only launch that starts.
 */
export function refreshArkMcpRegistration(relativePath, text, root, { keepNodeLauncher = true } = {}) {
  const current = arkMcpRegistrationState(relativePath, text);
  if (current.state !== 'managed') return text;
  const target = arkMcpCommandParts(root, current.flags);
  if (keepNodeLauncher && current.command === 'node' && target.command !== 'node' && !usesPnp(root)) {
    return text;
  }
  const same =
    current.command === target.command && JSON.stringify(current.args) === JSON.stringify(target.args);
  return same ? text : withLaunch(relativePath, text, target);
}

/** `--migrate-commands`: also collapse a launch that names two Ark bins (a partial rename). */
export function repairArkMcpRegistration(relativePath, text, root) {
  const { command, args } = readLaunch(relativePath, text) ?? {};
  if (!Array.isArray(args) || !mcpArgsHaveDuplicateBins([command, ...args])) {
    return refreshArkMcpRegistration(relativePath, text, root);
  }
  return withLaunch(relativePath, text, arkMcpCommandParts(root, stripMcpServerArgs(args)));
}

/**
 * Text with the Ark server registered, or null when the file holds something only the user
 * may replace. `force` replaces a custom Ark entry, and an unreadable MCP-only JSON file, but
 * not an inline or dotted TOML entry: a second definition would make the file unreadable.
 */
export function registerArkMcp(relativePath, text, root, force = false, tools = null) {
  const template = registrationTemplate(relativePath, root, tools);
  if (!text?.trim()) return template;
  const { state } = arkMcpRegistrationState(relativePath, text);
  if (state === 'managed') return refreshArkMcpRegistration(relativePath, text, root);
  if (state === 'custom' && !force) return null;
  if (relativePath.endsWith('.toml')) {
    if (codexPrimaryTable(text)) {
      return upsertCodexMcpTable(text, 'ark', codexPrimaryTable(template).block);
    }
    return codexCanAddArkTable(text) ? `${text.trimEnd()}\n\n${template}` : null;
  }
  if (relativePath === 'opencode.json') return mergeOpencodeArkMcp(text, template);
  return mergeArkMcpJson(text, template) ?? (force ? template : null);
}

/**
 * Host removal: drop the Ark server when only its launch command can differ from the
 * template. `text: null` means nothing else is left in the file.
 * @returns {{ status: 'absent' | 'customized' } | { status: 'removed', text: string|null }}
 */
export function removeArkMcpRegistration(relativePath, text, root) {
  const current = arkMcpRegistrationState(relativePath, text);
  if (current.state === 'absent') return { status: 'absent' };
  let argvCommand = false;
  if (!relativePath.endsWith('.toml')) {
    try {
      argvCommand = Array.isArray(JSON.parse(text)?.mcpServers?.ark?.command);
    } catch {
      argvCommand = false;
    }
  }
  const template = registrationTemplate(relativePath, root, argvCommand ? new Set(['fx']) : null);
  const target = arkMcpRegistrationState(relativePath, template);
  if (current.state === 'custom' || JSON.stringify(current.flags) !== JSON.stringify(target.flags)) {
    return { status: 'customized' };
  }
  const refreshed = withLaunch(relativePath, text, target);
  if (relativePath.endsWith('.toml')) {
    const generated = codexPrimaryTable(template);
    const table = codexPrimaryTable(refreshed);
    if (table.block.trimEnd() !== generated.block.trimEnd() || /^\s*\[\s*mcp_servers\.ark\./m.test(text)) {
      return { status: 'customized' };
    }
    const prelude = template.slice(0, generated.start);
    const before = refreshed.slice(0, table.start);
    const kept = prelude && before.endsWith(prelude) ? before.slice(0, -prelude.length) : before;
    const rest = `${kept}${refreshed.slice(table.end)}`;
    return { status: 'removed', text: rest.trim() ? (kept ? rest : rest.replace(/^\n+/, '')) : null };
  }
  const doc = JSON.parse(refreshed);
  const generated = JSON.parse(template);
  const servers = relativePath === 'opencode.json' ? 'mcp' : 'mcpServers';
  const byKey = (entry) => JSON.stringify(Object.entries(entry).sort(([a], [b]) => a.localeCompare(b)));
  if (byKey(doc[servers].ark) !== byKey(generated[servers].ark)) return { status: 'customized' };
  delete doc[servers].ark;
  if (Object.keys(doc[servers]).length === 0) delete doc[servers];
  const scaffoldOnly = Object.entries(doc).every(([key, value]) => generated[key] === value);
  return { status: 'removed', text: scaffoldOnly ? null : `${JSON.stringify(doc, null, 2)}\n` };
}
