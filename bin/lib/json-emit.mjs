/**
 * JSON output helper: `--json` prints to stdout; `--json-out <file>` writes the file
 * and keeps the process exit code (avoids `ark-check --json | jq` dropping the status).
 */
import fs from 'node:fs';
import path from 'node:path';

/**
 * @param {{ json?: boolean, jsonOut?: string }} args
 * @param {unknown} payload
 */
export function emitJson(args, payload) {
  const text = `${JSON.stringify(payload, null, 2)}\n`;
  if (typeof args?.jsonOut === 'string' && args.jsonOut.trim()) {
    const target = path.resolve(args.jsonOut.trim());
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
    return;
  }
  if (args?.json) {
    process.stdout.write(text);
  }
}

/**
 * True when any JSON output mode is active.
 * @param {{ json?: boolean, jsonOut?: string }} args
 */
export function wantsJson(args) {
  return Boolean(args?.json) || (typeof args?.jsonOut === 'string' && args.jsonOut.trim().length > 0);
}
