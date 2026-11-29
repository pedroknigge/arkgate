import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { withDistLock } from './distLock';

/**
 * Build `dist/` only when it is missing or older than the sources it ships.
 *
 * `npm run test:coverage` already builds before the suite. Per-file rebuilds
 * were redundant and made the suite unsafe to shard: one worker's
 * `clean-gate-dist && tsup` could delete `dist/` under another worker's
 * subprocess. Tests call this once per process instead.
 */
const ROOT = process.cwd();
const SKIP_BUILD = process.env.ARK_TEST_SKIP_BUILD === '1';

let rootReady = false;
let runtimeReady = false;

function newestMtime(target: string): number {
  const stat = fs.statSync(target);
  if (!stat.isDirectory()) return stat.mtimeMs;
  let newest = stat.mtimeMs;
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    newest = Math.max(newest, newestMtime(path.join(target, entry.name)));
  }
  return newest;
}

function isStale(distFile: string, inputs: readonly string[]): boolean {
  if (!fs.existsSync(distFile)) return true;
  const builtAt = fs.statSync(distFile).mtimeMs;
  return inputs.some((input) => fs.existsSync(input) && newestMtime(input) > builtAt);
}

function build(script: string): void {
  if (SKIP_BUILD) {
    throw new Error(`dist/ is stale and ARK_TEST_SKIP_BUILD=1 forbids "npm run ${script}"`);
  }
  withDistLock(() => {
    try {
      execFileSync('npm', ['run', script], { cwd: ROOT, stdio: 'ignore' });
    } catch (error) {
      throw new Error(`npm run ${script} failed while preparing dist/ for tests`, {
        cause: error,
      });
    }
  });
}

export function ensureBuiltDist({ runtime = false }: { runtime?: boolean } = {}): void {
  if (!rootReady) {
    if (
      isStale(path.join(ROOT, 'dist/index.js'), [
        path.join(ROOT, 'src'),
        path.join(ROOT, 'tsup.config.ts'),
        path.join(ROOT, 'tsconfig.json'),
        path.join(ROOT, 'package.json'),
      ])
    ) {
      build('build');
    }
    rootReady = true;
  }
  if (runtime && !runtimeReady) {
    if (
      isStale(path.join(ROOT, 'packages/runtime/dist/index.js'), [
        path.join(ROOT, 'src/runtime'),
        path.join(ROOT, 'src/nestjs'),
        path.join(ROOT, 'packages/runtime/tsup.config.ts'),
        path.join(ROOT, 'tsconfig.json'),
      ])
    ) {
      build('build:runtime');
    }
    runtimeReady = true;
  }

  const required = [
    path.join(ROOT, 'dist/index.js'),
    ...(runtime ? [path.join(ROOT, 'packages/runtime/dist/index.js')] : []),
  ];
  for (const file of required) {
    if (!fs.existsSync(file)) {
      throw new Error(`missing ${path.relative(ROOT, file)} after test build`);
    }
  }
}
