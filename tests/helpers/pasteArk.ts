/** Run a printed `arkgate …` command through a shell, as a user who pastes it. */
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ARK = path.resolve('bin/ark.mjs');
/** The runner in front of the arguments: fixtures have no registry, so this repository runs them. */
const RUNNER = /^(?:npx -y -p arkgate@\S+ arkgate|npx arkgate|node \S*\/arkgate\/bin\/ark\.mjs) /;

export function pasteArk(cwd: string, command: string, env: NodeJS.ProcessEnv = process.env) {
  if (!RUNNER.test(command)) throw new Error(`not a complete arkgate command: ${command}`);
  const args = command.replace(RUNNER, '');
  return spawnSync('/bin/sh', ['-c', `"${process.execPath}" "${ARK}" ${args}`], {
    cwd,
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}
