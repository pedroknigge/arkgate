import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function runArkCheck(root: string, extraArgs: string[] = []) {
  let output = '';
  try {
    output = execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--root', root, '--json', ...extraArgs],
      { encoding: 'utf8', stdio: 'pipe' }
    );
  } catch (error) {
    output = (error as { stdout: string }).stdout;
  }
  return JSON.parse(output) as {
    ok: boolean;
    error?: string;
    violations: Array<{ ruleId: string }>;
    warnings: Array<{ ruleId: string }>;
  };
}

export const TWO_LAYER_CONFIG = JSON.stringify({
  include: ['src'],
  layers: [
    { name: 'DomainModel', patterns: ['src/domain/**'], intentPrefixes: ['Domain.'] },
    { name: 'PersistenceAdapters', patterns: ['src/infra/**'], intentPrefixes: ['Adapter.Persistence.'] },
  ],
  rules: [{ from: 'DomainModel', to: 'PersistenceAdapters', allowed: false }],
});

export function runInit(root: string, extraArgs: string[] = []) {
  try {
    const stdout = execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--init', '--root', root, ...extraArgs],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    const e = error as { status: number; stdout: string; stderr: string };
    return { status: e.status, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

/** Declare arkgate in package.json (merging any existing fields). */
export function pinArkgate(root: string, fields: Record<string, unknown> = {}) {
  const file = path.join(root, 'package.json');
  const current = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { name: 'fixture' };
  fs.writeFileSync(
    file,
    `${JSON.stringify({ ...current, ...fields, devDependencies: { ...(current.devDependencies ?? {}), arkgate: '^4.8.0' } }, null, 2)}\n`
  );
}

export function runInstallAgentGates(root: string, extraArgs: string[] = []) {
  try {
    const stdout = execFileSync(
      'node',
      [path.resolve('bin/ark-check.mjs'), '--install-agent-gates', '--root', root, ...extraArgs],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    const e = error as { status: number; stdout: string; stderr: string };
    return { status: e.status, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

export function runArkInit(root: string, extraArgs: string[] = []) {
  try {
    const stdout = execFileSync(
      'node',
      [path.resolve('bin/ark.mjs'), 'init', '--root', root, ...extraArgs],
      { encoding: 'utf8', stdio: 'pipe' }
    );
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    const e = error as { status: number; stdout: string; stderr: string };
    return { status: e.status, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

export function coverageJson(root: string): any {
  const out = execFileSync(
    'node',
    [path.resolve('bin/ark-check.mjs'), '--root', root, '--config', 'ark.config.json', '--coverage', '--json'],
    { encoding: 'utf8', stdio: 'pipe' }
  );
  return JSON.parse(out);
}
