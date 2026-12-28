/**
 * Pre-shell check (`arkgate-mcp --shell-hook`): best effort, never complete.
 *
 *  - no literal governed target: allow, without a contract load for most commands;
 *  - the command holds the whole new text of a governed file: the write hook judges that text;
 *  - any other write to a governed file: advise the agent and let the command run. The turn-end
 *    check judges the result.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePayload, shellAdvise, shellAllow, shellDeny } from './host-hook-io.mjs';
import { mayWriteFiles, shellWriteTargets } from './shell-write-targets.mjs';

const MCP_LAUNCHER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ark-mcp.mjs');
/** For the whole command, below the 30 s timeout of the installed hook. */
const JUDGE_LIMIT_MS = 20_000;

function commandOf(payload) {
  const input = payload.tool_input ?? payload.toolInput ?? payload.toolCall?.args ?? payload;
  const command = input.command ?? input.CommandLine;
  if (Array.isArray(command)) return typeof command[2] === 'string' && /^-l?c$/.test(command[1]) ? command[2] : null;
  return typeof command === 'string' ? command : null;
}

function cwdOf(payload) {
  const input = payload.tool_input ?? payload.toolInput ?? payload.toolCall?.args ?? {};
  const cwd = input.working_directory ?? input.Cwd ?? payload.cwd;
  return typeof cwd === 'string' && path.isAbsolute(cwd) ? cwd : process.cwd();
}

async function governedWrites(argv, writes) {
  const { discoverHookRoot } = await import('./mcp-hook-payload.mjs');
  const { relativeOnDisk } = await import('./hook-paths.mjs');
  const { readArkConfig } = await import('./mcp-contract.mjs');
  const { isGovernedLocation } = await import('./scan-files.mjs');
  const flag = argv.indexOf('--config');
  const configName = flag < 0 ? 'ark.config.json' : argv[flag + 1];
  const configs = new Map();
  const governed = [];
  for (const write of writes) {
    if (!/\.[cm]?[jt]sx?$/.test(write.file)) continue;
    const hookInput = JSON.stringify({ tool_name: 'Write', tool_input: { file_path: write.file } });
    const { root, configFound } = await discoverHookRoot({ argv, hookInput, grokHookEvent: false });
    if (!configFound) continue;
    if (!configs.has(root)) configs.set(root, readArkConfig(path.resolve(root, configName)));
    const relative = relativeOnDisk(root, write.file);
    if (relative === null) continue;
    const file = relative.split(path.sep).join('/');
    if (isGovernedLocation(file, configs.get(root))) governed.push({ ...write, root, configName, relative: file });
  }
  return governed;
}

const listOf = (names) => (names.length > 5 ? `${names.slice(0, 5).join(', ')} and ${names.length - 5} more` : names.join(', '));

/** One atomic patch, so that the write hook judges all the files of the command together. */
function patchOf(root, writes) {
  const contents = new Map(writes.map(({ file, content }) => [path.relative(root, file), content]));
  const files = [...contents].flatMap(([file, content]) => [
    `*** Add File: ${file}`,
    ...content.replace(/\n$/, '').split('\n').map((line) => `+${line}`),
  ]);
  return ['*** Begin Patch', ...files, '*** End Patch'].join('\n');
}

/** The deny text of the write hook for these contents, '' when it allows, null when it cannot say. */
function writeHookVerdict(root, writes, deadline) {
  const timeout = deadline - Date.now();
  if (timeout <= 0) return null;
  const env = { ...process.env };
  for (const name of ['GROK_HOOK_EVENT', 'CURSOR_PROJECT_DIR', 'CURSOR_VERSION', 'ARK_HOOK_REPAIR']) delete env[name];
  const child = spawnSync(
    process.execPath,
    [MCP_LAUNCHER, '--hook', '--fail-on-new-smells', '--root', root, '--config', writes[0].configName],
    {
      cwd: root,
      env,
      input: JSON.stringify({ tool_name: 'apply_patch', tool_input: { command: patchOf(root, writes) } }),
      encoding: 'utf8',
      timeout,
      killSignal: 'SIGKILL',
    }
  );
  if (child.status === 0) return '';
  // Exit 2 without this word is a gate that could not judge.
  return /^blocked /m.test(child.stderr) && !child.stderr.includes('[WRITE_GATE_') ? child.stderr.trim() : null;
}

/** @returns {Promise<{ stdout: string, stderr: string, status: number }>} */
export async function runShellHook({ argv, hookInput, format }) {
  const payload = parsePayload(hookInput);
  const command = payload && commandOf(payload);
  if (!command || !mayWriteFiles(command)) return shellAllow(format);
  const targets = shellWriteTargets(command, cwdOf(payload));
  if (targets.length === 0) return shellAllow(format);

  const undecided = [];
  const complete = new Map();
  for (const write of await governedWrites(argv, targets)) {
    if (write.content === undefined || write.moved) undecided.push(write.relative);
    else complete.set(write.root, [...(complete.get(write.root) ?? []), write]);
  }
  const deadline = Date.now() + JUDGE_LIMIT_MS;
  for (const [root, writes] of complete) {
    const names = [...new Set(writes.map(({ relative }) => relative))];
    const verdict = writeHookVerdict(root, writes, deadline);
    if (verdict) {
      return shellDeny(format, `${verdict}\nThis command writes ${listOf(names)} through the shell. Use the edit tool with corrected content.`);
    }
    if (verdict === null) undecided.push(...names);
  }
  if (undecided.length === 0) return shellAllow(format);
  return shellAdvise(
    format,
    `ArkGate: this command writes ${listOf([...new Set(undecided)])} through the shell, where the write gate does not check it. ` +
      'Next: use the edit tool, or run the architecture check after this command.'
  );
}
