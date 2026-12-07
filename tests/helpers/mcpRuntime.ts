import fs from 'node:fs';
import path from 'node:path';

/**
 * The MCP runtime copy must stay under the repo root: the copied `ark-mcp.mjs`
 * resolves TypeScript and package dependencies from the repo's `node_modules`.
 * Stale copies from interrupted runs are removed before a new one is created.
 * Ten minutes keeps a concurrently running suite out of the cleanup window.
 */
const STALE_MS = 10 * 60 * 1000;

export function prepareMcpRuntimeCopy(root: string): string {
  const cutoff = Date.now() - STALE_MS;
  for (const name of fs.readdirSync(root)) {
    if (!name.startsWith('.ark-mcp-runtime-')) continue;
    const full = path.join(root, name);
    try {
      if (fs.statSync(full).mtimeMs < cutoff) fs.rmSync(full, { recursive: true, force: true });
    } catch {
      // A concurrent run may be using it; leave it alone.
    }
  }
  const runtimeDir = fs.mkdtempSync(path.join(root, '.ark-mcp-runtime-'));
  fs.cpSync(path.join(root, 'bin'), path.join(runtimeDir, 'bin'), { recursive: true });
  fs.cpSync(path.join(root, 'dist'), path.join(runtimeDir, 'dist'), { recursive: true });
  return runtimeDir;
}
