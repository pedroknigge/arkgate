#!/usr/bin/env node
/** Lightweight launcher; ark-mcp-runtime owns all MCP and hook semantics. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { enableCompileCache } from './lib/compile-cache.mjs';

const launcher = fileURLToPath(import.meta.url);

const HOST_HOOK_FLAGS = new Map([
  ['--session-context', 'session'],
  ['--stop-hook', 'stop'],
  ['--shell-hook', 'shell'],
]);

/** `--flag=value` is `--flag value`: a value that is ignored would judge with another contract. */
const VALUE_FLAG = /^(--(?:root|root-env|config|format|manifest|tsconfig|policy-ack))=([\s\S]*)$/;
process.argv = process.argv.flatMap((value, index) =>
  index < 2 ? value : (VALUE_FLAG.exec(value)?.slice(1) ?? value)
);

function launcherArgs(argv) {
  const args = {
    root: process.cwd(),
    config: 'ark.config.json',
    manifest: undefined,
    tsconfig: undefined,
    hook: false,
    hookRepair: /^(?:1|true|yes|on)$/i.test(String(process.env.ARK_HOOK_REPAIR ?? '').trim()),
    failOnNewSmells: /^(?:1|true|yes|on)$/i.test(
      String(process.env.ARK_FAIL_ON_NEW_SMELLS ?? '').trim()
    ),
    policyAck: process.env.ARK_POLICY_ACK || undefined,
    hostHook: null,
    help: false,
    version: false,
  };
  for (let index = 2; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--hook') args.hook = true;
    else if (value === '--hook-repair') {
      args.hook = true;
      args.hookRepair = true;
    } else if (value === '--fail-on-new-smells') args.failOnNewSmells = true;
    else if (value === '--root' && argv[index + 1]) args.root = path.resolve(argv[++index]);
    else if (value === '--config' && argv[index + 1]) args.config = argv[++index];
    else if (value === '--manifest' && argv[index + 1]) args.manifest = argv[++index];
    else if (value === '--tsconfig' && argv[index + 1]) args.tsconfig = argv[++index];
    else if (value === '--policy-ack' && argv[index + 1]) args.policyAck = argv[++index];
    else if (HOST_HOOK_FLAGS.has(value)) args.hostHook = HOST_HOOK_FLAGS.get(value);
    else if (value === '--help' || value === '-h') args.help = true;
    else if (value === '--version' || value === '-V' || value === '-v') args.version = true;
  }
  return args;
}

function residentEligiblePayload(payload) {
  return Boolean(payload && typeof payload === 'object');
}

async function tryResidentHook(args, hookInput) {
  if (process.env.ARK_RESIDENT_HOOK !== '1') return null;
  let payload;
  try {
    payload = JSON.parse(hookInput);
  } catch {
    // Matches the one-shot contract: malformed/no stdin is a non-blocking no-op.
    return { status: 0, stdout: '', stderr: '' };
  }
  if (!residentEligiblePayload(payload)) return null;
  const { RESIDENT_HOOK_PROTOCOL_VERSION, requestResidentHook, residentHookEndpoint } =
    await import('./lib/resident-hook.mjs');
  const { isCursorHost } = await import('./lib/mcp-hook-payload.mjs');
  const toolName = payload?.tool_name ?? payload?.toolName;
  const isPatch = toolName === 'ApplyPatch' || toolName === 'apply_patch';
  const endpoint = residentHookEndpoint({
    root: args.root,
    config: args.config,
    manifest: args.manifest,
    tsconfig: args.tsconfig,
    launcher,
  });
  const configuredTimeout = Number(process.env.ARK_RESIDENT_HOOK_TIMEOUT_MS);
  const response = await requestResidentHook({
    socket: endpoint.socket,
    timeoutMs: Number.isFinite(configuredTimeout) && configuredTimeout > 0
      ? configuredTimeout
      : isPatch
        ? 15_000
        : 5_000,
    request: {
      protocolVersion: RESIDENT_HOOK_PROTOCOL_VERSION,
      kind: 'hook',
      root: path.resolve(args.root),
      config: args.config,
      manifest: args.manifest ?? null,
      tsconfig: args.tsconfig ?? null,
      hookRepair: args.hookRepair,
      failOnNewSmells: args.failOnNewSmells,
      grokHookEvent: Boolean(process.env.GROK_HOOK_EVENT),
      cursorHost: isCursorHost(),
      contractSession: ['1', 'true'].includes(process.env.ARK_CONTRACT_SESSION),
      policyAck: args.policyAck ?? null,
      cwd: process.cwd(),
      payload,
    },
  });
  if (
    !response ||
    response.fallback === true ||
    !Number.isInteger(response.status) ||
    typeof response.stdout !== 'string' ||
    typeof response.stderr !== 'string'
  ) {
    return null;
  }
  return response;
}

/** Below the 30 s timeout of the installed hooks: a hook that a host cancels denies nothing. */
const STDIN_LIMIT_MS = 20_000;

/**
 * The complete payload, or null when it did not arrive in time. A non-blocking pipe answers
 * EAGAIN until the host writes, so a retry must keep the bytes that were already read.
 */
function readHookInput() {
  const chunks = [];
  const buffer = Buffer.alloc(65_536);
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const deadline = Date.now() + STDIN_LIMIT_MS;
  for (;;) {
    let size;
    try {
      size = fs.readSync(0, buffer);
    } catch (error) {
      if (error.code === 'EOF') break; // Windows reports a closed pipe this way.
      if (error.code !== 'EAGAIN') throw error;
      if (Date.now() > deadline) return null;
      Atomics.wait(pause, 0, 0, 5);
      continue;
    }
    if (size === 0) break;
    chunks.push(Buffer.from(buffer.subarray(0, size)));
  }
  return Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '');
}

async function denyUnreadInput() {
  const { emitHostDeny, formatWriteGateDeny, normalizeHookPayload } = await import(
    './lib/mcp-hook-payload.mjs'
  );
  const message = formatWriteGateDeny({
    reason: `ArkGate write gate could not run: the hook payload did not arrive on stdin in ${STDIN_LIMIT_MS / 1000} s`,
    ruleId: 'WRITE_GATE_UNAVAILABLE',
    nextAction: 'Retry this write. The host must write the whole payload and then close stdin.',
  });
  emitHostDeny(
    {
      stdout: (value) => process.stdout.write(value),
      stderr: (value) => process.stderr.write(value),
    },
    { ...normalizeHookPayload({}), message }
  );
  process.exitCode = 2;
}

const USAGE = `Usage: arkgate-mcp [--root <dir>] [--config <file>] [--manifest <file>] [--tsconfig <file>]
                   [--hook | --hook-repair] [--fail-on-new-smells] [--root-env <VAR[,VAR]>]
                   [--session-context | --stop-hook | --shell-hook] [--format <host>]

Starts the ArkGate MCP stdio server (JSON-RPC on stdin/stdout). With --hook, runs one
PreToolUse write-gate evaluation from the host payload on stdin: exit 0 allows, exit 2
blocks (a gate that cannot run blocks governed source writes too). Antigravity reads the
decision from the JSON on stdout, so there a deny also exits 0.

  --session-context  Print the contract summary for a session-start hook
  --stop-hook        Turn-end check: hold the turn while the work tree adds a violation
  --shell-hook       Best-effort check of a shell command that writes a governed file
  --format <host>    claude, codex, cursor, grok or antigravity; default is plain text

  -h, --help     Show this help
  -V, --version  Print the arkgate version
`;

const args = launcherArgs(process.argv);
if (args.version) {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  process.stdout.write(`${pkg.version}\n`);
  process.exit(0);
}
if (args.help) {
  process.stdout.write(USAGE);
  process.exit(0);
}
enableCompileCache();
let hookInput;

/**
 * Hosts treat exit 1 as non-blocking: a gate that cannot run must not fail open for governed
 * source writes. Plumbing cases (bad payload, non-source) still allow.
 */
async function failClosed(error, root) {
  const { hookFailClosedResponse, hookRootFromArgv } = await import('./lib/mcp-hook-payload.mjs');
  const response = hookFailClosedResponse({
    hookInput,
    error,
    root: root ?? hookRootFromArgv(process.argv),
    grokHookEvent: Boolean(process.env.GROK_HOOK_EVENT),
  });
  const stderr = response.stderr || `${error instanceof Error ? error.message : String(error)}\n`;
  return { ...response, stderr };
}

/** The write hook for one contract: `{ status, stdout, stderr }`. */
async function judgeUnder(root) {
  args.root = root;
  // #395: a stale global arkgate running for a project that pins another version
  // denies every write with schema noise. Fail closed with the honest cause instead.
  const { staleGlobalArkgateWarning } = await import('./lib/package-manager.mjs');
  const stale = staleGlobalArkgateWarning(root);
  if (stale) return { status: 2, stdout: '', stderr: `${stale}\n` };
  const resident = await tryResidentHook(args, hookInput);
  if (resident) return resident;
  const { captureHookOutput } = await import('./lib/mcp-hook-payload.mjs');
  const { answer, output } = captureHookOutput();
  const { runArkMcp } = await import('./ark-mcp-runtime.mjs');
  await runArkMcp({ hookInput, hookRoot: root, output });
  return answer;
}

async function writeHookAnswer() {
  const { discoverHookRoot, hookOutsideArkProjectResponse, withHookCwd } = await import(
    './lib/mcp-hook-payload.mjs'
  );
  const discovered = await discoverHookRoot({ argv: process.argv, hookInput });
  hookInput = withHookCwd(hookInput, discovered.directory);
  if (!discovered.configFound && discovered.configExplicit) {
    // No Ark project owns this write (4.8.23 never blocked it either).
    return hookOutsideArkProjectResponse({
      hookInput,
      config: args.config,
      grokHookEvent: Boolean(process.env.GROK_HOOK_EVENT),
    });
  }
  // Each contract must allow the write; the first one that denies it gives the answer.
  let answer;
  let notices = '';
  for (const root of discovered.roots) {
    answer = await judgeUnder(root).catch((error) => failClosed(error, root));
    if (answer.status !== 0) return answer;
    notices += answer.stderr;
  }
  return { ...answer, stderr: notices };
}

async function runWriteHook() {
  let answer;
  try {
    hookInput = readHookInput();
    if (hookInput === null) return await denyUnreadInput();
    answer = await writeHookAnswer();
  } catch (error) {
    answer = await failClosed(error);
  }
  const { hostAnswer } = await import('./lib/mcp-hook-payload.mjs');
  answer = hostAnswer(answer, hookInput);
  if (answer.stdout) process.stdout.write(answer.stdout);
  if (answer.stderr) process.stderr.write(answer.stderr);
  process.exitCode = answer.status;
}

try {
  if (args.hook) await runWriteHook();
  else if (args.hostHook) {
    const { runHostHook } = await import('./lib/host-hooks.mjs');
    await runHostHook(args.hostHook, process.argv);
  } else {
    const { runArkMcp } = await import('./ark-mcp-runtime.mjs');
    await runArkMcp();
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
