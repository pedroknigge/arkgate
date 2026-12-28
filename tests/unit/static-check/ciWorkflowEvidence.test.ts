/**
 * The CI gate is proven only by a workflow that GitHub runs for this project: at the top of the
 * Git repository, in a command form that Ark knows, and again when a draft becomes ready.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  detectCiNode,
  githubWorkflow,
  packageManager,
  repositoryTopWorkflow,
} from '../../../bin/lib/ci-and-commands.mjs';
import {
  projectDirInRepository,
  resolveRunDirectory,
  trackRunDirectory,
} from '../../../bin/lib/ci-workflow-files.mjs';
import { detectDeployPathQuality } from '../../../bin/lib/deploy-path.mjs';
import { ciNotFailClosed, inspectArkCiGate, missingGates } from '../../../bin/lib/gate-files.mjs';
import { jobIdsThatRunArkCheck, runsArkCheck } from '../../../bin/lib/github-enforcement.mjs';
import { collectWeakestLinkGaps, detectCiEnforcement } from '../../../bin/lib/weakest-link.mjs';

const ARK = path.resolve('bin/ark.mjs');
const ARK_CHECK = path.resolve('bin/ark-check.mjs');
const temps: string[] = [];

afterEach(() => {
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-ci-evidence-')));
  temps.push(root);
  return root;
}

function write(root: string, rel: string, content: string | object) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), typeof content === 'string' ? content : JSON.stringify(content));
}

function run(script: string, args: string[], cwd: string) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', env: { ...process.env, HOME: tempRoot() } });
}

const PINNED = { name: 'app', private: true, devDependencies: { arkgate: '^4.0.0' } };

function step(body: string, extra = ''): string {
  return `jobs:\n  gate:\n    runs-on: ubuntu-latest\n    steps:\n      - name: check\n${extra}        run: ${body}\n`;
}

describe('a draft pull request that becomes ready is checked again', () => {
  it('each generated workflow with the draft skip starts on ready_for_review', () => {
    for (const lockfile of ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock']) {
      const root = tempRoot();
      write(root, 'package.json', PINNED);
      write(root, lockfile, '');
      const workflow = githubWorkflow(packageManager(root), detectCiNode(root));
      expect(workflow).toContain('github.event.pull_request.draft');
      expect(workflow).toMatch(
        /pull_request:\n(?: +#.*\n)* {4}types: \[opened, synchronize, reopened, ready_for_review\]\n/
      );
    }
  });

  it('names an older workflow that skips drafts and does not run again', () => {
    const root = tempRoot();
    write(root, 'package.json', PINNED);
    const current = githubWorkflow(packageManager(root), detectCiNode(root));
    write(root, '.github/workflows/ark-check.yml', current.replace(/ {4}types: .*\n/, '').replace(/ +# ready_for.*\n/, ''));
    const ids = () => collectWeakestLinkGaps(root, { adopted: true }).gaps.map((gap: { id: string }) => gap.id);
    expect(ids()).toContain('enforcement-ci-draft-not-rechecked');
    write(root, '.github/workflows/ark-check.yml', current);
    expect(ids()).not.toContain('enforcement-ci-draft-not-rechecked');
  });
});

describe('Ark recognises the workflow that it generates', () => {
  const setup: Record<string, RegExp | null> = {
    'package-lock.json': null,
    'pnpm-lock.yaml': /- run: corepack enable\n/,
    'yarn.lock': /- run: corepack enable\n/,
    'bun.lock': /- uses: oven-sh\/setup-bun@[0-9a-f]{40} # v\d/,
    'bun.lockb': /- uses: oven-sh\/setup-bun@[0-9a-f]{40} # v\d/,
  };
  for (const [lockfile, setupStep] of Object.entries(setup)) {
    it(`${lockfile}: present, fail-closed, and its tool is set up before the install`, () => {
      const root = tempRoot();
      write(root, 'package.json', PINNED);
      write(root, lockfile, '');
      const workflow = githubWorkflow(packageManager(root), detectCiNode(root));
      write(root, '.github/workflows/ark-check.yml', workflow);
      expect(inspectArkCiGate(root)).toMatchObject({ present: true, failClosed: true });
      expect(detectCiEnforcement(root)).toMatchObject({ hasArkCheckWorkflow: true, failClosed: true });
      expect([...jobIdsThatRunArkCheck(root)]).toContain('ark-check');
      if (setupStep) {
        expect(workflow.search(setupStep)).toBeGreaterThan(0);
        expect(workflow.search(setupStep)).toBeLessThan(workflow.indexOf('Install dependencies'));
      }
    });
  }

  it('a clean Bun setup passes its own strict check', () => {
    const root = tempRoot();
    write(root, 'package.json', PINNED);
    write(root, 'bun.lock', '');
    write(root, 'src/domain/order.ts', 'export const order = 1;\n');
    const init = run(ARK, ['init', '--yes', '--preset', 'layered', '--tools', 'claude'], root);
    expect(init.status, init.stdout + init.stderr).toBe(0);
    const strict = run(ARK_CHECK, ['--strict-merge'], root);
    expect(strict.status, strict.stdout + strict.stderr).toBe(0);
  });

  it.each([
    'bunx ark-check --strict-merge',
    'bun x arkgate-check --strict-merge',
    'bunx --bun ark-check --strict-merge',
    'pnpm ark-check --strict-merge',
    'pnpm exec ark-check --strict-merge',
    'yarn run ark-check --strict-merge',
    'yarn --silent ark-check --strict-merge',
    'npm exec -- ark-check --strict-merge',
    'npm exec ark-check -- --strict-merge',
    'npx --no-install ark-check --strict-merge',
    './node_modules/.bin/ark-check --strict-merge',
  ])('counts `%s`', (command) => {
    expect(runsArkCheck(step(command))).toBe(true);
  });

  it.each(['bun run', 'pnpm', 'npm run', 'yarn', 'pnpm run'])('counts `%s check:architecture`', (runner) => {
    expect(runsArkCheck(step(`${runner} check:architecture`), 'ark-check --strict-merge')).toBe(true);
  });

  it('counts a command that continues on the next line, and not one that is only text', () => {
    const root = tempRoot();
    const gate = (body: string) => {
      write(root, '.github/workflows/ci.yml', step(`|\n          ${body}`));
      return inspectArkCiGate(root);
    };
    const lines = ['npx ark-check \\', '  --root . \\', '  --config ark.config.json \\', '  --strict-merge'];
    expect(gate(lines.join('\n          '))).toMatchObject({ present: true, failClosed: true });
    expect(gate('echo hi \\\n          npx ark-check --strict-merge')).toMatchObject({ present: false });
    expect(gate('echo hi \\; npx ark-check --strict-merge')).toMatchObject({ present: false });
    // A comment does not continue.
    expect(gate('# note \\\n          npx ark-check --strict-merge')).toMatchObject({ failClosed: true });
  });

  it('names a skippable if: only when the workflow has one', () => {
    const root = tempRoot();
    const message = (workflow: string) => {
      write(root, '.github/workflows/ci.yml', workflow);
      const found = ciNotFailClosed(root);
      return `${found?.message} ${found?.nextAction}`;
    };
    const notify = '      - name: tell\n        if: failure()\n        run: echo red\n';
    for (const command of ['npx ark-check', 'npx ark-check --strict-merge || true']) {
      expect(message(step(command) + notify)).not.toContain('if:');
      expect(message(step(command) + notify)).toContain('--strict-merge');
    }
    const draft = step('npx ark-check --strict-merge').replace('    steps:', '    if: github.event.pull_request.draft == false\n    steps:');
    expect(message(draft)).toContain('Remove the skippable if:');
    const action = 'jobs:\n  gate:\n    steps:\n      - uses: pedroknigge/arkgate@v4\n        if: github.actor != 1\n';
    expect(message(action)).toContain('Remove the skippable if:');
  });

  it('reads a workflow with CRLF line ends', () => {
    const root = tempRoot();
    write(root, 'package.json', PINNED);
    write(root, 'package-lock.json', '');
    const workflow = githubWorkflow(packageManager(root), detectCiNode(root));
    write(root, '.github/workflows/ark-check.yml', workflow.replaceAll('\n', '\r\n'));
    expect(inspectArkCiGate(root)).toMatchObject({ present: true, failClosed: true });
    expect([...jobIdsThatRunArkCheck(root)]).toContain('ark-check');
  });

  it('counts the check after a step went back with `cd -`', () => {
    const root = tempRoot();
    const gate = (...lines: string[]) => {
      write(root, '.github/workflows/ci.yml', step(['|', ...lines].join('\n          ')));
      return inspectArkCiGate(root).failClosed;
    };
    const check = 'npx ark-check --root . --strict-merge';
    expect(gate('cd web && npm ci && cd -', check)).toBe(true);
    expect(gate('cd web && cd - && cd -', check)).toBe(false);
    expect(gate('cd web && (cd a && cd b) && cd -', check)).toBe(true);
    expect(gate('cd web && cd -', 'cd web', check)).toBe(false);
  });

  it('does not count npm exec without `--`, where npm takes the flags', () => {
    expect(runsArkCheck(step('npm exec ark-check --strict-merge'))).toBe(false);
  });
});

describe('the generated workflow calls only scripts that the root package has', () => {
  const quality = (scripts: object, nested?: object) => {
    const root = tempRoot();
    write(root, 'package.json', { ...PINNED, workspaces: ['apps/*'], scripts });
    if (nested) write(root, 'apps/web/package.json', { name: 'web', scripts: nested });
    const found = detectDeployPathQuality(root);
    const text = githubWorkflow(packageManager(root), detectCiNode(root), found);
    write(root, '.github/workflows/ark-check.yml', text);
    return { found, runs: text.match(/npm run .*/g) ?? [], after: detectDeployPathQuality(root) };
  };

  it.each([
    [{ 'type-check': 'tsc --noEmit', lint: 'eslint .' }, ['npm run type-check', 'npm run lint']],
    [{ 'check:types': 'tsc', 'lint:ci': 'eslint .' }, ['npm run check:types', 'npm run lint:ci']],
    [{ tsc: 'tsc -p .', eslint: 'eslint .', lint: ' ' }, ['npm run tsc', 'npm run eslint']],
    [{ typecheck: 'tsc', tsc: 'tsc', 'check:lint': 'x' }, ['npm run typecheck', 'npm run check:lint']],
  ])('%j', (scripts, runs) => {
    const result = quality(scripts);
    expect(result.runs).toEqual(runs);
    expect(result.after).toMatchObject({ ciRunsLint: true, ciRunsTypecheck: true });
  });

  it('writes no step for a script that only a nested package has', () => {
    const { found, runs } = quality({ build: 'x' }, { lint: 'eslint .', typecheck: 'tsc' });
    expect(found).toMatchObject({ hasLintScript: true, hasTypecheckScript: true, lintScript: null, typecheckScript: null });
    expect(runs).toEqual([]);
  });
});

describe('a project below the top of the Git repository', () => {
  function monorepo(projectDir = 'packages/web'): { top: string; project: string } {
    const top = tempRoot();
    fs.mkdirSync(path.join(top, '.git'));
    const project = path.join(top, projectDir);
    write(project, 'package.json', PINNED);
    write(project, 'package-lock.json', '');
    write(project, 'src/domain/order.ts', 'export const order = 1;\n');
    return { top, project };
  }
  const gate = (project: string) => {
    const { present, failClosed } = inspectArkCiGate(project);
    return { present, failClosed };
  };
  const GREEN = { present: true, failClosed: true };
  const NONE = { present: false, failClosed: false };

  it('does not count its own .github/workflows, which GitHub does not read', () => {
    const { project } = monorepo();
    write(project, '.github/workflows/ark-check.yml', step('npx ark-check --strict-merge'));
    expect(gate(project)).toEqual(NONE);
    expect(detectCiEnforcement(project)).toMatchObject({ hasWorkflowsDir: false, hasArkCheckWorkflow: false });
    expect([...jobIdsThatRunArkCheck(project)]).toEqual([]);
    const missing = missingGates(project).join('\n');
    expect(missing).toContain('working-directory: packages/web');
    expect(missing).toContain('GitHub does not read packages/web/.github/workflows');
  });

  it.each([
    ['step working-directory', step('npx ark-check --strict-merge', '        working-directory: ./packages/web/\n')],
    ['--root', step('npx ark-check --root packages/web --strict-merge')],
    ['--root from the workspace', step('npx ark-check --root "$GITHUB_WORKSPACE/packages/web" --strict-merge')],
    ['cd', step('|\n          cd packages/web\n          npx ark-check --root . --strict-merge')],
    ['job default', step('npx ark-check --strict-merge').replace('    steps:', '    defaults:\n      run:\n        working-directory: packages/web\n    steps:')],
    ['workflow default', `defaults:\n  run:\n    working-directory: "packages/web"\n${step('npx ark-check --strict-merge')}`],
    ['the Action', 'jobs:\n  gate:\n    steps:\n      - uses: pedroknigge/arkgate@v4\n        with:\n          root: packages/web\n'],
  ])('counts a top workflow that targets it with %s', (_name, workflow) => {
    const { top, project } = monorepo();
    write(top, '.github/workflows/ci.yml', workflow);
    expect(gate(project)).toEqual(GREEN);
    expect(inspectArkCiGate(project).presentFiles).toEqual(['../../.github/workflows/ci.yml']);
    // The same job proves nothing for the repository top or for a sibling.
    expect(gate(top)).toEqual(NONE);
    const sibling = path.join(top, 'packages/api');
    write(sibling, 'package.json', PINNED);
    expect(gate(sibling)).toEqual(NONE);
  });

  it.each([
    ['no target', step('npx ark-check --strict-merge')],
    ['a sibling', step('npx ark-check --strict-merge', '        working-directory: packages/api\n')],
    ['a matrix value', step('npx ark-check --strict-merge', '        working-directory: ${{ matrix.package }}\n')],
    ['a shell variable', step('|\n          cd "$PACKAGE"\n          npx ark-check --strict-merge')],
    ['a cd that ends with its subshell', step('(cd packages/web && npm ci) && npx ark-check --strict-merge')],
    ['an unreadable cd', step('|\n          if true; then cd packages/web; fi\n          npx ark-check --strict-merge')],
    ['the Action at the top', 'jobs:\n  gate:\n    steps:\n      - uses: pedroknigge/arkgate@v4\n'],
  ])('does not count a top workflow with %s', (_name, workflow) => {
    const { top, project } = monorepo();
    write(top, '.github/workflows/ci.yml', workflow);
    expect(gate(project)).toEqual(NONE);
  });

  it('counts its own check:architecture, not the script of the top', () => {
    const { top, project } = monorepo();
    write(project, 'package.json', { ...PINNED, scripts: { 'check:architecture': 'ark-check --root . --strict-merge' } });
    write(top, '.github/workflows/ci.yml', step('npm run check:architecture'));
    expect(gate(project)).toEqual(NONE);
    write(top, '.github/workflows/ci.yml', step('npm run check:architecture', '        working-directory: packages/web\n'));
    expect(gate(project)).toEqual(GREEN);
  });

  it('start --apply writes no dead workflow and prints the one that works', () => {
    const { top, project } = monorepo('packages/web app');
    write(project, 'node_modules/arkgate/package.json', { name: 'arkgate', version: '4.0.0' });
    const args = ['start', '--tools', 'claude', '--preset', 'layered', '--no-install'];
    const preview = JSON.parse(run(ARK, [...args, '--json'], project).stdout);
    expect(preview.ciWorkflow.path).toBe('.github/workflows/ark-check-packages-web-app.yml');
    const applied = run(ARK, [...args, '--apply'], project);
    expect(applied.status, applied.stdout + applied.stderr).toBe(0);
    expect(fs.existsSync(path.join(project, '.github'))).toBe(false);
    expect(applied.stdout).toContain(preview.ciWorkflow.content);

    expect(gate(project)).toEqual(NONE);
    write(top, preview.ciWorkflow.path, preview.ciWorkflow.content);
    expect(gate(project)).toEqual(GREEN);
    const strict = run(ARK_CHECK, ['--strict-merge'], project);
    expect(strict.status, strict.stdout + strict.stderr).toBe(0);
  });

  it('gives setup-node paths from the repository top', () => {
    const { top, project } = monorepo();
    write(top, '.nvmrc', '22');
    expect(detectCiNode(project)).toEqual({ kind: 'file', value: '.nvmrc' });
    write(project, '.nvmrc', '24');
    const { content } = repositoryTopWorkflow(project)!;
    expect(content).toContain('node-version-file: packages/web/.nvmrc');
    expect(content).toContain('cache-dependency-path: packages/web/package-lock.json');
    fs.rmSync(path.join(project, 'package-lock.json'));
    expect(repositoryTopWorkflow(project)!.content).not.toMatch(/ cache: /);
    expect(repositoryTopWorkflow(top)).toBeNull();
  });

  it('a project outside a Git repository keeps its own workflows', () => {
    const root = tempRoot();
    write(root, '.github/workflows/ci.yml', step('npx ark-check --strict-merge'));
    expect(projectDirInRepository(root)).toBe('.');
    expect(gate(root)).toEqual(GREEN);
  });
});

describe('run directory of a command', () => {
  it('reads literal paths and refuses to guess the others', () => {
    expect(resolveRunDirectory('.', 'packages/web/')).toBe('packages/web');
    expect(resolveRunDirectory('packages/web', '../api')).toBe('packages/api');
    expect(resolveRunDirectory('packages/web', '${{ github.workspace }}')).toBe('.');
    expect(resolveRunDirectory('packages/web', '"$PWD"')).toBe('packages/web');
    for (const target of ['$DIR', '${{ matrix.dir }}', '/work', '~/x', '`pwd`']) {
      expect(resolveRunDirectory('.', target)).toBeNull();
    }
    expect(resolveRunDirectory(null, 'x')).toBeNull();
  });

  it('follows cd and leaves a subshell where it entered', () => {
    const tracker = trackRunDirectory('.');
    const at = ['cd a', '(cd b', 'npm ci)', 'x', 'cd ..', 'echo "$(pwd)"', 'cd $X', 'y'].map((s) => tracker.enter(s));
    expect(at).toEqual(['.', 'a', 'a/b', 'a', 'a', '.', '.', null]);
  });
});
