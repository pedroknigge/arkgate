/**
 * How the Ark MCP server is launched from host config files, and which project it serves.
 * Read-only: `mcp-registration.mjs` writes these files.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  blockHasWorkingDirectoryOverride,
  codexNamesArkServer,
  codexPrimaryTable,
  codexProjectMcpIsValid,
  extractCodexArgsFromBlock,
  extractCodexCommandFromBlock,
} from './codex-home.mjs';
import { runnerPrefixLength } from './package-manager.mjs';

export const MCP_REGISTRATION_FILES = Object.freeze([
  '.mcp.json',
  '.cursor/mcp.json',
  '.codex/config.toml',
  '.grok/config.toml',
  '.agents/mcp_config.json',
  'opencode.json',
]);

const PROJECT_LAUNCHER =
  /^(?:\.\/)?(?:bin|(?:\.\.\/)*node_modules\/arkgate\/bin)\/ark-mcp\.mjs$/;

function executableName(value) {
  return path.basename(String(value).trim().replace(/\\/g, '/')).replace(/\.(?:cmd|exe)$/i, '');
}

export function arkMcpArgs(server) {
  if (!server || typeof server !== 'object') return null;
  if (Array.isArray(server.command)) {
    if (
      server.command.length === 0 ||
      !server.command.every((value) => typeof value === 'string')
    ) {
      return null;
    }
    return arkMcpArgs({ ...server, command: server.command[0], args: server.command.slice(1) });
  }
  if (typeof server.command !== 'string') return null;
  if (server.args !== undefined && !Array.isArray(server.args)) return null;
  const args = server.args ?? [];
  if (!args.every((value) => typeof value === 'string')) return null;
  const command = executableName(server.command);
  const isArkBin = (value) => /^(?:arkgate-mcp|ark-mcp)(?:\.mjs)?$/.test(executableName(value));
  if ([server.command, ...args].filter(isArkBin).length !== 1) return null;
  if (isArkBin(server.command)) return args;
  const prefix = runnerPrefixLength(command, args);
  if ((command === 'npx' || command === 'yarn' || command === 'bunx') && isArkBin(args[prefix])) {
    return args.slice(prefix + 1);
  }
  if (command === 'pnpm') {
    const binIndex =
      args[0] === 'exec'
        ? 1
        : args[0] === '--config.verify-deps-before-run=false' && args[1] === 'exec'
          ? 2
          : -1;
    return binIndex >= 0 && isArkBin(args[binIndex]) ? args.slice(binIndex + 1) : null;
  }
  if (command === 'node') {
    const script = String(args[0] ?? '').replace(/\\/g, '/');
    return /(?:^|\/)bin\/ark-mcp\.mjs$/.test(script) ? args.slice(1) : null;
  }
  return null;
}

/** Server flags of a launch command the installer generated, or null for any other command. */
function generatedServerFlags(command, args) {
  if (!['node', 'npx', 'pnpm', 'yarn', 'bunx'].includes(command)) return null;
  const flags = arkMcpArgs({ command, args });
  if (!flags) return null;
  const prefix = args.slice(0, args.length - flags.length);
  if (command === 'node' && !PROJECT_LAUNCHER.test(prefix[0])) return null;
  if (command === 'npx' && prefix.length > 1 && (prefix[0] !== '-y' || prefix[1] !== '-p')) return null;
  return flags;
}

export function jsonServer(relativePath, doc) {
  return relativePath === 'opencode.json' ? doc?.mcp?.ark : doc?.mcpServers?.ark;
}

function readTomlLaunch(text) {
  const block = codexPrimaryTable(text)?.block;
  if (!block) return codexNamesArkServer(text) ? {} : null;
  if (blockHasWorkingDirectoryOverride(block)) return {};
  return { command: extractCodexCommandFromBlock(block), args: extractCodexArgsFromBlock(block) };
}

function readJsonLaunch(relativePath, text) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    return /\bark(?:gate)?-mcp\b/.test(text) ? {} : null;
  }
  const server = jsonServer(relativePath, doc);
  if (server === undefined) return null;
  if (!server || server.cwd !== undefined) return {};
  if (relativePath !== 'opencode.json') {
    if (Array.isArray(server.command)) {
      return server.command.every((value) => typeof value === 'string') && server.command.length > 0
        ? { command: server.command[0], args: server.command.slice(1) }
        : {};
    }
    return { command: server.command, args: server.args };
  }
  return Array.isArray(server.command)
    ? { command: server.command[0], args: server.command.slice(1) }
    : {};
}

/** `{ command, args }` as written, `{}` when Ark is named but the launch is unreadable, or null. */
export function readLaunch(relativePath, text) {
  if (!text?.trim()) return null;
  return relativePath.endsWith('.toml') ? readTomlLaunch(text) : readJsonLaunch(relativePath, text);
}

/**
 * `absent`: no Ark server here. `managed`: launched by a command the installer generated
 * (`flags` are its server flags). `custom`: any other command, or a file that names Ark but
 * cannot be read; only the user changes it.
 * @returns {{ state: 'absent' } | { state: 'custom' } | { state: 'managed', command: string, args: string[], flags: string[] }}
 */
export function arkMcpRegistrationState(relativePath, text) {
  const launch = readLaunch(relativePath, text);
  if (!launch) return { state: 'absent' };
  const { command, args } = launch;
  const flags = Array.isArray(args) ? generatedServerFlags(command, args) : null;
  return flags ? { state: 'managed', command, args, flags } : { state: 'custom' };
}

function projectBindingArguments(args) {
  if (args.length !== 4) return null;
  const values = {};
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index];
    if ((name !== '--root' && name !== '--config') || values[name] !== undefined) return null;
    const value = args[index + 1];
    if (typeof value !== 'string' || !value.trim() || value.startsWith('-')) return null;
    values[name] = value;
  }
  return values['--root'] && values['--config']
    ? { root: values['--root'], config: values['--config'] }
    : null;
}

function nativePathInput(value) {
  const text = String(value).trim();
  return path.sep === '/' ? text.replace(/\\/g, '/') : text.replace(/\//g, '\\');
}

function canonicalNativePath(value) {
  const absolute = path.resolve(value);
  let canonical = absolute;
  try {
    canonical = fs.realpathSync.native(absolute);
  } catch {
    /* A missing candidate still compares by its normalized absolute path. */
  }
  const normalized = path.normalize(canonical);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export function bindingTargetsProject(binding, root, invocationRoot = root) {
  const resolvedRoot = path.resolve(invocationRoot, nativePathInput(binding.root));
  if (canonicalNativePath(resolvedRoot) !== canonicalNativePath(root)) return false;
  const nativeConfig = nativePathInput(binding.config);
  const resolvedConfig = path.isAbsolute(nativeConfig)
    ? nativeConfig
    : path.resolve(resolvedRoot, nativeConfig);
  return (
    canonicalNativePath(resolvedConfig) ===
    canonicalNativePath(path.join(root, 'ark.config.json'))
  );
}

function registrationTargetsProject(server, args, root) {
  const binding = projectBindingArguments(args);
  if (!binding) return false;
  if (server.cwd !== undefined && (typeof server.cwd !== 'string' || !server.cwd.trim())) {
    return false;
  }
  const invocationRoot = server.cwd
    ? path.resolve(root, nativePathInput(server.cwd))
    : root;
  return bindingTargetsProject(binding, root, invocationRoot);
}

export function hasArkMcpRegistration(root, relativePath = '.mcp.json') {
  try {
    const server = JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'))?.mcpServers?.ark;
    const args = arkMcpArgs(server);
    return Boolean(args && registrationTargetsProject(server, args, root));
  } catch {
    return false;
  }
}

/**
 * The registry file whose Ark entry must bind this project, whatever command it has. The
 * full profile and a compact router without a host use `.mcp.json`.
 */
function strictRegistrationFile(compactHost) {
  if (compactHost === null || compactHost === 'none' || compactHost === 'fx') return '.mcp.json';
  return { cursor: '.cursor/mcp.json', codex: '.codex/config.toml' }[compactHost] ?? null;
}

function isRegisteredButNotBound(relativePath, text, root) {
  if (relativePath.endsWith('.toml')) {
    return Boolean(codexPrimaryTable(text)) && !codexProjectMcpIsValid(text, root);
  }
  let registered;
  try {
    registered = JSON.parse(text)?.mcpServers?.ark !== undefined;
  } catch {
    // Unreadable: a file that names an Ark server fails closed, any other file is not ours.
    registered = /"ark"\s*:|\bark(?:gate)?-mcp\b/.test(text);
  }
  return registered && !hasArkMcpRegistration(root, relativePath);
}

/** A launch the installer generates, for another project. A `$` value is the host's to expand. */
function servesAnotherProject(relativePath, text, root) {
  const { state, flags } = arkMcpRegistrationState(relativePath, text);
  if (state !== 'managed') return false;
  const option = (name, fallback) => {
    const index = flags.lastIndexOf(name);
    return (index >= 0 && flags[index + 1]) || fallback;
  };
  const binding = { root: option('--root', '.'), config: option('--config', 'ark.config.json') };
  if (`${binding.root}${binding.config}`.includes('$')) return false;
  return !bindingTargetsProject(binding, root);
}

/**
 * MCP is optional, so no Ark server is not a missing gate. One that is registered but does
 * not serve this project is: an agent could read another project's contract as this one's.
 */
export function misboundArkMcpFiles(root, compactHost) {
  const strictFile = strictRegistrationFile(compactHost);
  return MCP_REGISTRATION_FILES.filter((relativePath) => {
    let text;
    try {
      text = fs.readFileSync(path.join(root, relativePath), 'utf8');
    } catch {
      return false;
    }
    const misbound = relativePath === strictFile ? isRegisteredButNotBound : servesAnotherProject;
    return misbound(relativePath, text, root);
  });
}
