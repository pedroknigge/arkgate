/**
 * Subcommands of `arkgate` / `ark` that hand their own flags to a sibling bin untouched:
 * `dashboard` (bin/ark-dashboard.mjs) and `mcp` (bin/ark-mcp.mjs).
 *
 * `mcp` exists because `npx arkgate@<version> <args>` always runs the bin named after the
 * package (`arkgate`), never `arkgate-mcp`. The MCP Registry descriptor (`server.json`) is
 * launched exactly that way, so `arkgate mcp --root .` must start the stdio MCP server.
 * `arkgate-mcp` / `ark-mcp` are also accepted as the first argument, so a descriptor or host
 * config that spells the bin name still reaches the server. That does not repair registry
 * entries already published: each pins the arkgate version it was published with, and
 * versions through 4.8.23 have no passthrough. Only a republished descriptor fixes those.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arkDashboard = path.join(here, '..', 'ark-dashboard.mjs');
const arkMcp = path.join(here, '..', 'ark-mcp.mjs');

/** First positional arguments that start the MCP server (stdio JSON-RPC). */
export const MCP_COMMANDS = Object.freeze(['mcp', 'arkgate-mcp', 'ark-mcp']);

/** First positional arguments whose remaining argv belongs to another executable. */
export function isPassthroughCommand(command) {
  return command === 'dashboard' || command === 'report' || command === 'skills' || MCP_COMMANDS.includes(command);
}

export function isMcpCommand(command) {
  return MCP_COMMANDS.includes(command);
}

export { DASHBOARD_HELP as dashboardHelp } from './dashboard-cli.mjs';

export function withDashboardHelp(text, detailed) {
  const extra = detailed
    ? '  arkgate dashboard [--url <inspector-url>] [--interval <ms>] [--once]\n  arkgate mcp [--root <project>] [--config <path>]\n  arkgate report  [--root <project>] [--json] [--title <text>] [--finding <ref>] [--submit] [--i-confirm-submit]\n'
    : '';
  const extraDesc = detailed
    ? '  dashboard  ANSI observability TUI (spawns ark-dashboard).\n  mcp        Stdio MCP server (same as arkgate-mcp; used by npx and the MCP Registry).\n  report     Draft an upstream GitHub issue for pedroknigge/arkgate. Create needs --submit plus confirm. --yes does not submit.\n'
    : '';
  if (detailed) {
    return text
      .replace('  arkgate agents-md [--root', `${extra}  arkgate agents-md [--root`)
      .replace('  agents-md Version-matched', `${extraDesc}  agents-md Version-matched`);
  }
  return text.replace(
    '  arkgate-check --doctor     status — one next step\n',
    '  arkgate-check --doctor     status — one next step\n  arkgate dashboard         observability TUI (inspector)\n  arkgate report            draft an upstream GitHub issue\n'
  );
}

/**
 * Run a sibling bin with the caller's stdio. Nothing is written to stdout here: for the MCP
 * server stdout is the JSON-RPC channel. Termination signals are forwarded, so a stopped
 * parent does not leave the child behind.
 */
function runBin(bin, label, passthroughArgs) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, ...passthroughArgs], { stdio: 'inherit' });
    const forward = (signal) => {
      if (child.exitCode === null) child.kill(signal);
    };
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
    for (const signal of signals) process.on(signal, forward);
    const done = (code) => {
      for (const signal of signals) process.off(signal, forward);
      resolve(code);
    };
    child.on('error', (error) => {
      process.stderr.write(`arkgate ${label}: ${error.message}\n`);
      done(1);
    });
    child.on('exit', (code, signal) => done(code ?? (signal ? 1 : 0)));
  });
}

export const runDashboard = (passthroughArgs) => runBin(arkDashboard, 'dashboard', passthroughArgs);
export const runMcp = (passthroughArgs) => runBin(arkMcp, 'mcp', passthroughArgs);
