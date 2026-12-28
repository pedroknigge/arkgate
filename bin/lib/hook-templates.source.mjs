/**
 * Host hook / MCP project templates for agent-gate install
 * (Claude, Grok, Codex, Antigravity, Cursor, OpenCode).
 * Kept out of agent-gates.mjs so install orchestration stays scannable (explore gap #5).
 */
import { arkMcpCommandParts, hookCommand, hookRunner } from './package-manager.mjs';

/** Preferred MCP binary name for generated hooks (package dual-bin). */
export const PREFERRED_MCP_BIN = 'arkgate-mcp';

/** Seconds. The turn-end check runs the whole architecture check on a changed tree. */
const TURN_END_TIMEOUT = 120;
const HOOK_TIMEOUT = 30;

/**
 * The four commands of a host. `rootEnv` names the variables that hold the project root. Without
 * one, a direct start searches up from the directory that the host starts the hook in.
 */
function hostHookCommands(root, format, rootEnv = '') {
  const project = `--root .${rootEnv ? ` --root-env ${rootEnv}` : ''} --config ark.config.json`;
  const write = `--hook --hook-repair --fail-on-new-smells ${project}`;
  const variables = rootEnv.split(',').filter(Boolean);
  const command = (mode) => hookCommand(root, `${mode} --format ${format} ${project}`, variables);
  return {
    // Codex trusts a hook by the hash of its text and skips a changed one: its write gate keeps the
    // text of the installed releases, so an upgrade cannot turn the gate off.
    write: format === 'codex' ? `${hookRunner(root)} ${PREFERRED_MCP_BIN} ${write}` : hookCommand(root, write, variables),
    session: command('--session-context'),
    turnEnd: command('--stop-hook'),
    shell: command('--shell-hook'),
  };
}

/** Current names first; the retired ones serve an older Antigravity. */
const ANTIGRAVITY_WRITE_TOOLS = [
  'write_file',
  'edit_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
];

/** Claude-style groups for the shell tool and the end of the turn. */
function shellGroup(commands, matcher) {
  return { matcher, hooks: [{ type: 'command', timeout: HOOK_TIMEOUT, command: commands.shell }] };
}

function turnEndGroup(commands) {
  return { hooks: [{ type: 'command', timeout: TURN_END_TIMEOUT, command: commands.turnEnd }] };
}

/**
 * Cursor project hooks (`.cursor/hooks.json`, schema version 1).
 * Hard write boundary for agent `Write` / `StrReplace` when hooks are trusted.
 * Repair envelope may emit; Cursor Write `updated_input` reinjection is not claimed.
 * Shell / Tab / human edits remain CI-backed (same residual as other hard hosts): the shell
 * and turn-end entries help, and they do not fail closed.
 */
export function cursorHooks(root) {
  const commands = hostHookCommands(root, 'cursor', 'CURSOR_PROJECT_DIR');
  return `${JSON.stringify({
    version: 1,
    hooks: {
      sessionStart: [{ command: commands.session, timeout: HOOK_TIMEOUT }],
      preToolUse: [
        {
          command: commands.write,
          matcher: 'Write|StrReplace',
          failClosed: true,
          timeout: 30,
        },
      ],
      beforeShellExecution: [
        {
          command: commands.shell,
          // Cursor tests this on the command text, so a plain command starts no process.
          matcher: '>|sed|perl|tee|patch|apply|cp |mv ',
          timeout: HOOK_TIMEOUT,
        },
      ],
      stop: [{ command: commands.turnEnd, timeout: TURN_END_TIMEOUT, loop_limit: 3 }],
    },
  }, null, 2)}\n`;
}

export function claudeSettings(root) {
  const commands = hostHookCommands(root, 'claude', 'CLAUDE_PROJECT_DIR');
  return `${JSON.stringify({
    hooks: {
      // Inject the contract at session start so the agent knows the architecture from
      // the first token. Project-scoped by design; --session-context is also a silent
      // no-op when no ark.config.json exists, so it can never leak into other projects.
      SessionStart: [
        {
          hooks: [
            {
              type: 'command',
              command: commands.session,
            },
          ],
        },
      ],
      PreToolUse: [
        {
          matcher: 'Write|Edit|MultiEdit',
          hooks: [
            {
              type: 'command',
              // W4: --hook-repair emits ARK_REPAIR_JSON / ARK_AUTOPATCH_JSON on deny
              // (still exit 2 — never silent write). Omit --hook-repair for reject-only prose.
              command: commands.write,
            },
          ],
        },
        shellGroup(commands, 'Bash'),
      ],
      Stop: [turnEndGroup(commands)],
    },
  }, null, 2)}\n`;
}

export function codexHooks(root) {
  const commands = hostHookCommands(root, 'codex', 'CODEX_PROJECT_DIR');
  return `${JSON.stringify({
    hooks: {
      SessionStart: [
        {
          hooks: [
            {
              type: 'command',
              timeout: 30,
              command: commands.session,
            },
          ],
        },
      ],
      PreToolUse: [
        {
          matcher: 'ApplyPatch|apply_patch|Write|Edit|MultiEdit',
          hooks: [
            {
              type: 'command',
              timeout: 30,
              command: commands.write,
            },
          ],
        },
        shellGroup(commands, 'Bash'),
      ],
      Stop: [turnEndGroup(commands)],
    },
  }, null, 2)}\n`;
}

// Codex project config: modern Codex resolves .codex/config.toml from the active
// project, so the primary `ark` binding can stay local instead of competing in
// the user's global $CODEX_HOME across every adopted repository.
export function codexProjectConfig(root) {
  const { command, args } = arkMcpCommandParts(root, [
    '--root',
    '.',
    '--config',
    'ark.config.json',
  ]);
  const esc = (value) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const argsToml = args.map((value) => `"${esc(value)}"`).join(', ');
  return `# Generated by ark-check --install-agent-gates (Codex project scope).
# CONFIGURED ON DISK — RUNTIME NOT VERIFIED.
# Restart Codex, then call ark_identity with expectedRoot before trusting MCP verdicts.
[mcp_servers.ark]
command = "${esc(command)}"
args = [${argsToml}]
`;
}

// Grok Build project config: MCP registration (commit-friendly relative paths — unlike
// the optional Codex home fallback, Grok loads .grok/config.toml from the project).
export function grokProjectConfig(root) {
  const { command, args } = arkMcpCommandParts(root, [
    '--root',
    '.',
    '--config',
    'ark.config.json',
  ]);
  const argsToml = args.map((value) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(', ');
  return `# Generated by ark-check --install-agent-gates (Grok Build project scope).
# Restart Grok (or /mcps → refresh) after changes. Also loads repo-root .mcp.json.
[mcp_servers.ark]
command = "${command.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"
args = [${argsToml}]
`;
}

// Grok Build hooks: same arkgate-mcp contracts as Claude. Grok documents
// GROK_WORKSPACE_ROOT; CLAUDE_PROJECT_DIR is the fallback for a Claude-compatible host.
// Matcher keeps Claude names (Write|Edit|MultiEdit) and Grok natives
// (write|search_replace) — Grok aliases both directions.
export function grokHooks(root) {
  const commands = hostHookCommands(root, 'grok', 'GROK_WORKSPACE_ROOT,CLAUDE_PROJECT_DIR');
  return `${JSON.stringify({
    hooks: {
      SessionStart: [
        {
          hooks: [
            {
              type: 'command',
              timeout: 30,
              command: commands.session,
            },
          ],
        },
      ],
      PreToolUse: [
        {
          matcher: 'Write|Edit|MultiEdit|write|search_replace',
          // #396: fail closed like Cursor — a checker crash/timeout must not pass the
          // write. The launcher's exit-2 path already covers contract-load failures;
          // this covers the hook invocation itself.
          failClosed: true,
          hooks: [
            {
              type: 'command',
              timeout: 30,
              // The Grok documentation sets this on the hook, not on its matcher group.
              failClosed: true,
              // W4: --hook-repair → structured autoPatch on deny (hard block still).
              command: commands.write,
            },
          ],
        },
        shellGroup(commands, 'Bash|run_terminal_command'),
      ],
      Stop: [turnEndGroup(commands)],
    },
  }, null, 2)}\n`;
}

/**
 * Google Antigravity project hooks (`.agents/hooks.json`).
 * Schema is a map of named hooks (not Claude's outer `{ hooks: … }` wrapper).
 * PreToolUse deny is a documented hard block for matched write tools, when the hook exits 0.
 * Antigravity compares the matcher with the current tool name and does not map retired names.
 * It starts the hook in the directory of the file (`.agents/`).
 */
export function antigravityHooks(root) {
  const commands = hostHookCommands(root, 'antigravity');
  return `${JSON.stringify({
    'ark-write-gate': {
      PreToolUse: [
        {
          matcher: ANTIGRAVITY_WRITE_TOOLS.join('|'),
          hooks: [
            {
              type: 'command',
              timeout: 30,
              command: commands.write,
            },
          ],
        },
      ],
    },
    // SessionStart and Stop list their handlers directly, without a matcher group.
    'ark-session-context': {
      SessionStart: [{ type: 'command', timeout: HOOK_TIMEOUT, command: commands.session }],
    },
    'ark-shell-check': { PreToolUse: [shellGroup(commands, 'run_command')] },
    'ark-turn-end-check': {
      Stop: [{ type: 'command', timeout: TURN_END_TIMEOUT, command: commands.turnEnd }],
    },
  }, null, 2)}\n`;
}

/**
 * OpenCode project MCP registration (`opencode.json`).
 * Advisory only — plugin hooks are not a complete write boundary.
 */
export function opencodeProjectConfig(root) {
  const { command, args } = arkMcpCommandParts(root, [
    '--root',
    '.',
    '--config',
    'ark.config.json',
  ]);
  return `${JSON.stringify({
    $schema: 'https://opencode.ai/config.json',
    mcp: {
      ark: {
        type: 'local',
        command: [command, ...args],
        enabled: true,
      },
    },
  }, null, 2)}\n`;
}

/**
 * Merge Ark MCP into an existing OpenCode config without clobbering other keys.
 * Returns null when the existing file is unreadable JSON (caller should skip).
 */
export function mergeOpencodeArkMcp(existingText, generatedText) {
  let existing;
  let generated;
  try {
    existing = existingText && existingText.trim() ? JSON.parse(existingText) : {};
    generated = JSON.parse(generatedText);
  } catch {
    return null;
  }
  if (!existing || typeof existing !== 'object' || Array.isArray(existing)) return null;
  const next = { ...existing };
  if (!next.$schema && generated.$schema) next.$schema = generated.$schema;
  const mcp = existing.mcp && typeof existing.mcp === 'object' && !Array.isArray(existing.mcp)
    ? { ...existing.mcp }
    : {};
  mcp.ark = generated.mcp.ark;
  next.mcp = mcp;
  return `${JSON.stringify(next, null, 2)}\n`;
}
