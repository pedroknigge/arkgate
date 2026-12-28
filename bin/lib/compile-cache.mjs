import module from 'node:module';
import path from 'node:path';
import { privateTempDirectory, secureDirectory } from './private-temp-dir.mjs';

/**
 * Reuse compiled code between runs (Node 22.1+; most of the gain is the TypeScript host).
 * Compiled code runs without a second look, so it stays in a directory only this user can
 * write. Node honors NODE_COMPILE_CACHE and NODE_DISABLE_COMPILE_CACHE itself, and runs
 * uncached when the directory cannot be used.
 */
export function enableCompileCache() {
  const directory = privateTempDirectory();
  if (typeof module.enableCompileCache !== 'function' || !secureDirectory(directory)) return;
  module.enableCompileCache(path.join(directory, 'compile-cache'));
}
