/**
 * Input and output shapes of the session-start, turn-end and pre-shell hooks, per host.
 * The write hook (`--hook`) has its own mapping in mcp-hook-payload.mjs.
 */

/** Hosts with a native shape. Any other `--format` value means plain text. */
const HOOK_FORMATS = ['claude', 'codex', 'cursor', 'grok', 'antigravity'];

export function hookFormat(argv) {
  const index = argv.indexOf('--format');
  const value = index < 0 ? undefined : argv[index + 1];
  return HOOK_FORMATS.includes(value) ? value : 'text';
}

/**
 * The stdin payload as text, '' when there is none. It never waits longer than `limitMs`: a
 * terminal, or a host that keeps the pipe open, must not hold the session.
 */
export function readHookPayload(limitMs) {
  return new Promise((resolve) => {
    let stdin;
    try {
      stdin = process.stdin;
    } catch {
      resolve('');
      return;
    }
    if (stdin.isTTY) {
      resolve('');
      return;
    }
    const chunks = [];
    const text = () => Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '');
    const finish = () => {
      clearTimeout(timer);
      stdin.removeAllListeners('data');
      stdin.destroy();
      resolve(text());
    };
    const timer = setTimeout(finish, limitMs);
    stdin.on('data', (chunk) => {
      chunks.push(chunk);
      if (chunk[chunk.length - 1] !== 0x7d && chunk[chunk.length - 1] !== 0x0a) return;
      if (parsePayload(text())) finish();
    });
    stdin.on('end', finish);
    stdin.on('error', finish);
  });
}

/** The payload object, or null. */
export function parsePayload(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

const json = (value) => `${JSON.stringify(value)}\n`;

/** Session-start context in the shape of the host. */
export function sessionContextOutput(format, text) {
  switch (format) {
    case 'claude':
    case 'codex':
      return json({
        hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text },
      });
    case 'cursor':
      return json({ additional_context: text });
    case 'antigravity':
      return json({ injectSteps: [{ systemMessage: { systemMessage: text } }] });
    case 'grok':
      return json({ systemMessage: text });
    default:
      return `${text}\n`;
  }
}

const MAX_TEXT = 600;
/** One finding can name each file of a large import cycle: a hook message keeps the start of it. */
export const shorten = (text) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text);

/** `{ stdout, stderr, status }` that lets the turn end. `message` is for the user. */
export function turnEndRelease(format, message = '') {
  const stderr = message ? `${message}\n` : '';
  // Antigravity requires a `decision`; every value except "continue" allows the stop.
  if (format === 'antigravity') {
    return { stdout: json({ decision: 'stop', ...(message ? { reason: message } : {}) }), stderr, status: 0 };
  }
  // The Cursor stop output has no message field: a follow-up would start a new turn.
  const native = message && ['claude', 'codex', 'grok'].includes(format);
  return { stdout: native ? json({ systemMessage: message }) : '', stderr, status: 0 };
}

export const CI_IS_THE_GATE = 'The turn is not verified here; CI (ark-check --strict-merge) is the gate.';

/** A check that cannot run never holds the agent. */
export function turnEndNotRun(format, error) {
  const reason = error instanceof Error ? error.message : String(error);
  return turnEndRelease(
    format,
    `ArkGate turn-end check did not run: ${shorten(reason.split('\n')[0])}. ${CI_IS_THE_GATE}`
  );
}

/** `{ stdout, stderr, status }` that keeps the agent in the turn. */
export function turnEndHold(format, message) {
  const stderr = `${message}\n`;
  switch (format) {
    case 'claude':
    case 'codex':
    case 'grok':
      return { stdout: json({ decision: 'block', reason: message }), stderr: '', status: 0 };
    case 'cursor':
      return { stdout: json({ followup_message: message }), stderr: '', status: 0 };
    case 'antigravity':
      return { stdout: json({ decision: 'continue', reason: message }), stderr: '', status: 0 };
    default:
      return { stdout: '', stderr, status: 2 };
  }
}

export function shellAllow(format) {
  if (format === 'cursor') return { stdout: json({ permission: 'allow' }), stderr: '', status: 0 };
  if (format === 'antigravity') return { stdout: json({ decision: 'allow' }), stderr: '', status: 0 };
  return { stdout: '', stderr: '', status: 0 };
}

/**
 * Advice for the agent; the command runs. It is never a question, because an unattended run has
 * nobody to answer it. Grok documents no field that carries text beside an allow, so there the
 * hook says nothing.
 */
export function shellAdvise(format, message) {
  switch (format) {
    case 'claude':
    case 'codex':
      // No permission decision: the permission rules of the user stay in force.
      return {
        stdout: json({
          systemMessage: message,
          hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: message },
        }),
        stderr: '',
        status: 0,
      };
    case 'cursor':
      return {
        stdout: json({ permission: 'allow', user_message: message, agent_message: message }),
        stderr: '',
        status: 0,
      };
    case 'antigravity':
      // "allow" is a pass-through to the normal permission checks, not an approval.
      return { stdout: json({ decision: 'allow', reason: message }), stderr: '', status: 0 };
    case 'grok':
      return shellAllow(format);
    default:
      return { stdout: '', stderr: `${message}\n`, status: 0 };
  }
}

export function shellDeny(format, message) {
  const stderr = `${message}\n`;
  switch (format) {
    case 'cursor':
      return {
        stdout: json({ permission: 'deny', user_message: message, agent_message: message }),
        stderr,
        status: 2,
      };
    case 'grok':
      return { stdout: json({ decision: 'deny', reason: message }), stderr, status: 2 };
    case 'antigravity':
      // Antigravity ignores the decision of a hook that exits non-zero.
      return { stdout: json({ decision: 'deny', reason: message }), stderr, status: 0 };
    default:
      return { stdout: '', stderr, status: 2 };
  }
}
