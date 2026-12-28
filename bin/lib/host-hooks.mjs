/** Entry of the hook modes that are not the write gate: session start, turn end, pre-shell. */
import { discoverHookRoot } from './mcp-hook-payload.mjs';
import { hookFormat, parsePayload, readHookPayload, shellAllow, turnEndNotRun } from './host-hook-io.mjs';

const SESSION_PAYLOAD_LIMIT_MS = 1_000;
const PAYLOAD_LIMIT_MS = 5_000;

function emit({ stdout, stderr, status }) {
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
  process.exitCode = status;
}

/** @param {'session' | 'stop' | 'shell'} mode */
export async function runHostHook(mode, argv) {
  const format = hookFormat(argv);
  const hookInput = await readHookPayload(
    mode === 'session' ? SESSION_PAYLOAD_LIMIT_MS : PAYLOAD_LIMIT_MS
  );
  if (mode === 'session') {
    const discovered = await discoverHookRoot({ argv, hookInput });
    if (!discovered.configFound) return;
    const { rememberSessionStart } = await import('./turn-end-changes.mjs');
    rememberSessionStart(parsePayload(hookInput) ?? {}, discovered.root);
    const { printSessionContext } = await import('./session-context.mjs');
    await printSessionContext(argv, { hookRoot: discovered.root, format });
    return;
  }
  // Neither check may stop the work when it fails itself: only the write gate fails closed.
  if (mode === 'stop') {
    try {
      const { runStopHook } = await import('./stop-hook.mjs');
      emit(await runStopHook({ argv, hookInput, format }));
    } catch (error) {
      emit(turnEndNotRun(format, error));
    }
    return;
  }
  try {
    const { runShellHook } = await import('./shell-hook.mjs');
    emit(await runShellHook({ argv, hookInput, format }));
  } catch {
    emit(shellAllow(format));
  }
}
