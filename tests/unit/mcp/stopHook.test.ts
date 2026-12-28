import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FORBIDDEN, HOSTS, hookProject, removeHookProjects, type HookProject, type HookResult, type Host } from '../../helpers/hookProject';

afterEach(removeHookProjects);

const HEREDOC = `cat > src/domain/bad.ts <<'EOF'\n${FORBIDDEN}EOF\n`;

function payload(host: Host, root: string, { continued = false, session = 's1' } = {}) {
  switch (host) {
    case 'cursor':
      return { hook_event_name: 'stop', status: 'completed', loop_count: continued ? 1 : 0, conversation_id: session, workspace_roots: [root] };
    case 'antigravity':
      return { conversationId: session, workspacePaths: [root], terminationReason: 'NO_TOOL_CALL', fullyIdle: true, continuationActive: continued };
    case 'grok':
      return { hookEventName: 'Stop', sessionId: session, cwd: root, workspaceRoot: root };
    default:
      return { hook_event_name: 'Stop', session_id: session, cwd: root, stop_hook_active: continued };
  }
}

/** The text that keeps the agent in the turn, or null when the turn ends. */
function heldText(host: Host, result: HookResult): string | null {
  expect(result.status).toBe(0);
  if (!result.stdout) return null;
  const output = JSON.parse(result.stdout);
  if (host === 'cursor') return output.followup_message ?? null;
  if (host === 'antigravity') return output.decision === 'continue' ? output.reason : null;
  return output.decision === 'block' ? output.reason : null;
}

/** Every analysis child process fails at once under this limit. */
const NO_CHILD = { ARK_STOP_HOOK_TIMEOUT_MS: '1' };

describe('turn-end check (#398)', () => {
  it.each(HOSTS)('%s holds a forbidden import that a shell heredoc wrote', (host) => {
    const project = hookProject();
    project.sh(HEREDOC);
    const text = heldText(host, project.hook('--stop-hook', host, payload(host, project.root)));
    expect(text).toContain('src/domain/bad.ts:1 [LAYER_IMPORT_VIOLATION]');
    expect(text!.match(/^Next: /gm)).toHaveLength(1);

    // The same content was reported: the host continued the turn once, and now it ends.
    const again = project.hook('--stop-hook', host, payload(host, project.root, { continued: true }));
    expect(heldText(host, again)).toBeNull();
    expect(again.stderr).toMatch(/already reported this content/);
    expect(again.stderr).toMatch(/CI .*is the gate/);

    // A new session hears it again.
    const other = project.hook('--stop-hook', host, payload(host, project.root, { session: 's2' }));
    expect(heldText(host, other)).toContain('LAYER_IMPORT_VIOLATION');
  });

  it('plain text holds with exit 2 and stderr', () => {
    const project = hookProject();
    project.sh(HEREDOC);
    const result = project.hook('--stop-hook', 'none', {});
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('src/domain/bad.ts:1');
  });

  it.each([
    ['sed -i', `sed -i.bak "s#export const a = 1;#import { db } from '../infra/db'; export const a = db;#" src/domain/a.ts`],
    ['tee', `printf "import '../infra/db';\\n" | tee src/domain/t.ts`],
    ['git apply', `printf -- "--- /dev/null\\n+++ b/src/domain/p.ts\\n@@ -0,0 +1 @@\\n+import '../infra/db';\\n" | git apply`],
    ['node', `node -e "require('fs').writeFileSync('src/domain/n.ts', 'import \\'../infra/db\\';\\n')"`],
  ])('sees a write by %s', (_name, script) => {
    const project = hookProject();
    project.sh(script);
    const result = project.hook('--stop-hook', 'claude', payload('claude', project.root));
    expect(heldText('claude', result)).toContain('LAYER_IMPORT_VIOLATION');
  });

  it.each(['mts', 'cts'])('sees a forbidden import in a .%s file', (extension) => {
    const project = hookProject();
    project.write(`src/domain/bad.${extension}`, FORBIDDEN);
    const result = project.hook('--stop-hook', 'claude', payload('claude', project.root));
    expect(heldText('claude', result)).toContain(`src/domain/bad.${extension}:1 [LAYER_IMPORT_VIOLATION]`);
  });

  it('counts the other violations and names one next step', () => {
    const project = hookProject();
    for (const name of ['b1', 'b2', 'b3']) project.write(`src/domain/${name}.ts`, FORBIDDEN);
    const text = heldText('claude', project.hook('--stop-hook', 'claude', payload('claude', project.root)))!;
    expect(text).toContain('adds 3 violations');
    expect(text).toContain('And 2 more violations.');
    expect(text.match(/^Next: /gm)).toHaveLength(1);
  });

  it('does not blame the agent for a violation that HEAD already has', () => {
    const project = hookProject();
    project.write('src/domain/old.ts', FORBIDDEN);
    project.git('add', '-A');
    project.git('commit', '-qm', 'old debt');
    project.write('src/domain/old.ts', `// moved down\n\n${FORBIDDEN}`);
    const stop = () => project.hook('--stop-hook', 'claude', payload('claude', project.root));
    expect(stop()).toEqual({ status: 0, stdout: '', stderr: '' });

    project.write('src/domain/new.ts', FORBIDDEN);
    const text = heldText('claude', stop())!;
    expect(text).toContain('src/domain/new.ts:1');
    expect(text).toContain('adds a violation');
  });

  it('uses the baseline of HEAD, and holds a baseline that grew', () => {
    const project = hookProject();
    const freeze = `node '${path.resolve('bin/ark-check.mjs')}' --root . --config ark.config.json --update-baseline --contract-session`;
    project.write('src/domain/frozen.ts', FORBIDDEN);
    project.sh(freeze);
    project.git('add', '-A');
    project.git('commit', '-qm', 'frozen debt');
    const stop = () => project.hook('--stop-hook', 'claude', payload('claude', project.root));
    project.write('src/domain/frozen.ts', `${FORBIDDEN}// touched\n`);
    expect(stop()).toEqual({ status: 0, stdout: '', stderr: '' });

    project.write('src/domain/bad.ts', FORBIDDEN);
    const baseline = JSON.parse(fs.readFileSync(path.join(project.root, '.ark-baseline.json'), 'utf8'));
    baseline.violations.push(JSON.parse(JSON.stringify(baseline.violations[0]).replaceAll('frozen', 'bad')));
    project.write('.ark-baseline.json', JSON.stringify(baseline));
    expect(heldText('claude', stop())).toContain('.ark-baseline.json [steward-only-baseline-grow]');
  });

  it('holds a contract that got weaker, also beside a source edit', () => {
    const project = hookProject();
    const config = JSON.parse(fs.readFileSync(path.join(project.root, 'ark.config.json'), 'utf8'));
    project.write('ark.config.json', JSON.stringify({ ...config, rules: [] }));
    const stop = (session: string) =>
      heldText('claude', project.hook('--stop-hook', 'claude', payload('claude', project.root, { session })));
    expect(stop('s1')).toContain('[steward-only-loosen]');
    project.write('src/domain/bad.ts', FORBIDDEN);
    expect(stop('s2')).toContain('ark.config.json');
  });

  it('holds at most three times in one chain of continuations', () => {
    const project = hookProject();
    const stop = (index: number) => {
      project.write('src/domain/bad.ts', `${FORBIDDEN}// try ${index}\n`);
      return project.hook('--stop-hook', 'claude', payload('claude', project.root, { continued: index > 0 }));
    };
    for (const index of [0, 1, 2]) expect(heldText('claude', stop(index))).toContain('LAYER_IMPORT_VIOLATION');
    const last = stop(3);
    expect(heldText('claude', last)).toBeNull();
    expect(JSON.parse(last.stdout).systemMessage).toMatch(/cannot hold this turn again/);
  });

  it('a host without a loop field is held once for the same violations', () => {
    const project = hookProject();
    project.write('src/domain/bad.ts', FORBIDDEN);
    const stop = () => project.hook('--stop-hook', 'grok', payload('grok', project.root));
    expect(heldText('grok', stop())).toContain('LAYER_IMPORT_VIOLATION');
    project.write('src/domain/bad.ts', `${FORBIDDEN}// another edit\n`);
    const second = stop();
    expect(heldText('grok', second)).toBeNull();
    expect(second.stderr).toMatch(/already reported this violation/);
  });

  it.each([
    ['cursor', { status: 'aborted' }],
    ['cursor', { status: 'error' }],
    ['antigravity', { terminationReason: 'USER_CANCELED' }],
  ] as const)('%s: a turn that was cut (%o) is not checked', (host, cut) => {
    const project = hookProject();
    project.write('src/domain/bad.ts', FORBIDDEN);
    const result = project.hook('--stop-hook', host, { ...payload(host, project.root), ...cut });
    expect(heldText(host, result)).toBeNull();
  });
});

/** The host starts the session, so that the hook knows the commit of that moment. */
function startSession(host: Host, project: HookProject, session = 's1') {
  const result = project.hook('--session-context', host, payload(host, project.root, { session }));
  expect(result.status).toBe(0);
}

const claudeStop = (project: HookProject, session = 's1', fields: Record<string, unknown> = {}) =>
  project.hook('--stop-hook', 'claude', { ...payload('claude', project.root, { session }), ...fields });

const SILENT = { status: 0, stdout: '', stderr: '' };

describe('work that the agent committed in the turn', () => {
  it.each(HOSTS)('%s holds a violation that is already committed, once', (host) => {
    const project = hookProject();
    startSession(host, project);
    project.sh(HEREDOC);
    project.git('add', '-A');
    project.git('commit', '-qm', 'feat: bad');
    const stop = () => project.hook('--stop-hook', host, payload(host, project.root));
    const text = heldText(host, stop());
    expect(text).toMatch(/that commit [0-9a-f]{7} does not have/);
    expect(text).toContain('src/domain/bad.ts:1 [LAYER_IMPORT_VIOLATION]');

    // The user kept the commit: a later turn does not hear it again.
    project.write('src/domain/a.ts', 'export const a = 2;\n');
    const later = stop();
    expect(heldText(host, later)).toBeNull();
    expect(later.stderr).toBe('');
  });

  it('without a session start, the first turn end is the start', () => {
    const project = hookProject();
    expect(claudeStop(project)).toEqual(SILENT);
    project.write('src/domain/bad.ts', FORBIDDEN);
    project.git('add', '-A');
    project.git('commit', '-qm', 'feat: bad');
    expect(heldText('claude', claudeStop(project))).toContain('src/domain/bad.ts:1');
    // Another session starts from this commit.
    expect(claudeStop(project, 's2')).toEqual(SILENT);
  });

  it('an amended start commit does not make its old violation new', () => {
    const project = hookProject();
    project.write('src/domain/old.ts', FORBIDDEN);
    project.git('add', '-A');
    project.git('commit', '-qm', 'old debt');
    startSession('claude', project);
    project.write('src/domain/old.ts', `${FORBIDDEN}// touched\n`);
    project.git('commit', '-qa', '--amend', '-m', 'old debt, again');
    expect(claudeStop(project)).toEqual(SILENT);
  });

  it('a commit from before the session that a merge brings is not work of the turn', () => {
    const project = hookProject();
    project.git('checkout', '-qb', 'theirs');
    project.write('src/domain/debt.ts', FORBIDDEN);
    project.git('add', '-A');
    project.git('-c', 'user.name=x', 'commit', '-qm', 'their debt');
    project.sh("GIT_COMMITTER_DATE='2020-01-01T00:00:00Z' git -c user.name=t -c user.email=t@example.com commit -q --amend --no-edit");
    project.git('checkout', '-q', '-');
    startSession('claude', project);
    startSession('claude', project, 'ff');
    project.write('src/domain/a.ts', 'export const a = 2;\n');
    project.git('commit', '-qam', 'ours');
    project.git('merge', '-q', '--no-ff', '--no-commit', 'theirs');
    expect(claudeStop(project)).toEqual(SILENT);
    project.git('commit', '-qm', 'merge');
    expect(claudeStop(project)).toEqual(SILENT);

    project.write('src/domain/bad.ts', FORBIDDEN);
    const text = heldText('claude', claudeStop(project))!;
    expect(text).toContain('adds a violation that');
    expect(text).toContain('src/domain/bad.ts:1');
  });

  it('a fast-forward to older commits is not work of the turn', () => {
    const project = hookProject();
    project.git('checkout', '-qb', 'theirs');
    project.write('src/domain/debt.ts', FORBIDDEN);
    project.git('add', '-A');
    project.sh("GIT_COMMITTER_DATE='2020-01-01T00:00:00Z' git -c user.name=t -c user.email=t@example.com commit -qm theirs");
    project.git('checkout', '-q', '-');
    startSession('claude', project);
    project.git('merge', '-q', '--ff-only', 'theirs');
    project.write('src/domain/debt.ts', `${FORBIDDEN}// touched\n`);
    expect(claudeStop(project)).toEqual(SILENT);
  });
});

describe('uncommitted work from before the session', () => {
  /** The user has a violation that is not committed, and then starts the agent. */
  function dirtyProject(files: Record<string, string> = { 'src/domain/mine.ts': FORBIDDEN }) {
    const project = hookProject();
    for (const [file, content] of Object.entries(files)) project.write(file, content);
    startSession('claude', project);
    return project;
  }

  it.each(HOSTS)('%s: does not hold the agent for it, and still holds what the agent adds', (host) => {
    const project = hookProject();
    project.write('src/domain/mine.ts', FORBIDDEN);
    startSession(host, project);
    const stop = () => heldText(host, project.hook('--stop-hook', host, payload(host, project.root)));
    expect(stop()).toBeNull();
    project.write('src/domain/a.ts', 'export const a = 2;\n');
    expect(stop()).toBeNull();

    project.write('src/domain/bad.ts', FORBIDDEN);
    const text = stop();
    expect(text).toContain('src/domain/bad.ts:1');
    expect(text).toContain('adds a violation');
    expect(text).not.toContain('mine.ts');
  });

  it('holds the file when the agent changed it', () => {
    const project = dirtyProject();
    project.write('src/domain/mine.ts', `${FORBIDDEN}export const more = 1;\n`);
    expect(heldText('claude', claudeStop(project))).toContain('src/domain/mine.ts:1');
  });

  it('holds when the agent changed what makes the violation', () => {
    // The alias goes to the domain at the session start. The agent sends it to the infrastructure.
    const tsconfig = (target: string) =>
      JSON.stringify({ compilerOptions: { paths: { '@db': [`./${target}`] } } });
    const project = dirtyProject({
      'tsconfig.json': tsconfig('src/domain/a.ts'),
      'src/domain/mine.ts': "import * as db from '@db';\nexport const mine = db;\n",
    });
    expect(heldText('claude', claudeStop(project))).toBeNull();
    project.write('tsconfig.json', tsconfig('src/infra/db.ts'));
    expect(heldText('claude', claudeStop(project))).toContain('src/domain/mine.ts:1');
  });

  it('holds when no session start recorded the files', () => {
    const project = hookProject();
    project.write('src/domain/mine.ts', FORBIDDEN);
    expect(heldText('claude', claudeStop(project))).toContain('src/domain/mine.ts:1');
  });

  it('works for a contract in a folder of the repository', () => {
    const project = hookProject();
    project.write('packages/b/ark.config.json', fs.readFileSync(path.join(project.root, 'ark.config.json'), 'utf8'));
    project.write('packages/b/src/infra/db.ts', 'export const db = 1;\n');
    project.git('add', '-A');
    project.git('commit', '-qm', 'nested');
    project.write('packages/b/src/domain/mine.ts', FORBIDDEN);
    startSession('claude', project);
    expect(heldText('claude', claudeStop(project))).toBeNull();
    // The imported file is a cause too.
    project.write('packages/b/src/infra/db.ts', 'export const db = 2;\n');
    expect(heldText('claude', claudeStop(project))).toContain('packages/b/src/domain/mine.ts:1');
  });
});

describe('a contract that the turn removed', () => {
  it.each([
    ['deleted', (project: HookProject) => fs.rmSync(path.join(project.root, 'ark.config.json')), /contract is deleted/],
    ['deleted and committed', (project: HookProject) => { project.git('rm', '-q', 'ark.config.json'); project.git('commit', '-qm', 'no'); }, /contract is deleted/],
    ['not readable', (project: HookProject) => project.write('ark.config.json', '{ nope'), /contract is not readable/],
  ])('%s: holds and names the way back', (_name, remove, reason) => {
    const project = hookProject();
    startSession('claude', project);
    remove(project);
    const text = heldText('claude', claudeStop(project));
    expect(text).toContain('ark.config.json [steward-only-loosen]');
    expect(text).toMatch(reason);
    expect(text).toMatch(/Next: Restore ark\.config\.json from (?:HEAD|commit [0-9a-f]{7})/);
  });

  it('says nothing in a contract session, or when the source left with the contract', () => {
    const project = hookProject();
    const contract = fs.readFileSync(path.join(project.root, 'ark.config.json'), 'utf8');
    project.write('packages/b/ark.config.json', contract);
    project.write('packages/b/src/domain/b.ts', 'export const b = 1;\n');
    project.git('add', '-A');
    project.git('commit', '-qm', 'b');
    fs.rmSync(path.join(project.root, 'packages/b'), { recursive: true });
    expect(claudeStop(project)).toEqual(SILENT);
    fs.rmSync(path.join(project.root, 'ark.config.json'));
    const env = { ARK_CONTRACT_SESSION: '1' };
    expect(project.hook('--stop-hook', 'claude', payload('claude', project.root), { env })).toEqual(SILENT);
  });
});

describe('more than one contract in the repository', () => {
  const nested = (rootContract = true) => {
    const project = hookProject();
    const contract = fs.readFileSync(path.join(project.root, 'ark.config.json'), 'utf8');
    project.write('ark.config.json', JSON.stringify({ ...JSON.parse(contract), include: ['src'] }));
    project.write('packages/b/ark.config.json', contract);
    project.write('packages/b/src/infra/db.ts', 'export const db = 1;\n');
    if (!rootContract) fs.rmSync(path.join(project.root, 'ark.config.json'));
    project.git('add', '-A');
    project.git('commit', '-qm', 'nested');
    return project;
  };

  it('a session in packages/b hears a violation of the project root', () => {
    const project = nested();
    project.write('src/domain/bad.ts', FORBIDDEN);
    const text = heldText('claude', claudeStop(project, 's1', { cwd: path.join(project.root, 'packages/b') }));
    expect(text).toContain('../../src/domain/bad.ts:1 [LAYER_IMPORT_VIOLATION]');
  });

  it.each([true, false])('a session at the root hears a violation of packages/b (root contract: %s)', (rootContract) => {
    const project = nested(rootContract);
    project.write('packages/b/src/domain/bad.ts', FORBIDDEN);
    expect(heldText('claude', claudeStop(project))).toContain('packages/b/src/domain/bad.ts:1 [LAYER_IMPORT_VIOLATION]');
  });
});

describe('old debt that moved', () => {
  const withDebt = () => {
    const project = hookProject();
    project.write('src/domain/old.ts', `${FORBIDDEN}export const one = 1;\nexport const two = 2;\n`);
    project.git('add', '-A');
    // Older than the session: a commit in the second of its start counts as work of the session.
    project.sh("GIT_COMMITTER_DATE='2026-01-01T00:00:00Z' git commit -qm debt");
    return project;
  };

  it.each([
    ['a git move', 'git mv src/domain/old.ts src/domain/newname.ts'],
    ['a plain move with an edit', 'mv src/domain/old.ts src/domain/newname.ts && echo "export const three = 3;" >> src/domain/newname.ts'],
    ['a change of case', 'git mv src/domain/old.ts src/domain/Old.ts'],
    ['a move of the target', "git mv src/infra/db.ts src/infra/database.ts && sed -i.bak 's#infra/db#infra/database#' src/domain/old.ts && rm src/domain/old.ts.bak"],
  ])('%s is not a new violation', (_name, script) => {
    const project = withDebt();
    project.sh(script);
    expect(claudeStop(project)).toEqual(SILENT);
    project.write('src/infra/db.ts', 'export const db = 1;\n');
    project.write('src/domain/bad.ts', FORBIDDEN);
    const text = heldText('claude', claudeStop(project))!;
    expect(text).toContain('adds a violation');
    expect(text).toContain('src/domain/bad.ts:1');
  });

  it('a moved file that the baseline froze is held, with the old path in the message', () => {
    const project = withDebt();
    project.sh(`node '${path.resolve('bin/ark-check.mjs')}' --root . --config ark.config.json --update-baseline --contract-session`);
    project.git('add', '-A');
    project.git('commit', '-qm', 'frozen');
    project.git('mv', 'src/domain/old.ts', 'src/domain/newname.ts');
    expect(heldText('claude', claudeStop(project))).toContain('The baseline froze it in src/domain/old.ts');
  });

  it('a merge in progress does not blame the turn for the other branch', () => {
    const project = withDebt();
    // A commit of this second would count as work of the session.
    project.sh("GIT_COMMITTER_DATE='2020-01-01T00:00:00Z' git -c user.name=t -c user.email=t@example.com commit -q --amend --no-edit");
    project.git('checkout', '-qb', 'ours', 'HEAD~1');
    project.write('src/domain/a.ts', 'export const a = 2;\n');
    project.git('commit', '-qam', 'ours');
    project.git('merge', '-q', '--no-commit', '--no-ff', '-');
    expect(claudeStop(project)).toEqual(SILENT);
  });

  it('names the line of the new violation, not of the old one', () => {
    const project = withDebt();
    project.sh(`echo "export { db as again } from '../infra/db';" >> src/domain/old.ts`);
    const text = heldText('claude', claudeStop(project))!;
    expect(text).toContain('src/domain/old.ts:5 ');
    expect(text).toContain('adds a violation');
  });
});

describe('module resolution that changed', () => {
  const alias = (directory: string) =>
    JSON.stringify({ compilerOptions: { module: 'esnext', moduleResolution: 'bundler', baseUrl: '.', paths: { '@/*': [`${directory}/*`] } } });

  it.each([
    ['tsconfig.json', '@/u', alias],
    ['package.json', '#u', (directory: string) => JSON.stringify({ name: 'x', imports: { '#u': `./${directory}/u.ts` } })],
  ])('%s sends an unchanged import over a wall', (file, specifier, content) => {
    const project = hookProject();
    project.write('tsconfig.json', alias('src/shared'));
    project.write('src/shared/u.ts', 'export const u = 1;\n');
    project.write('src/infra/u.ts', 'export const u = 1;\n');
    project.write('src/domain/old.ts', FORBIDDEN);
    project.write('src/domain/uu.ts', `import { u } from '${specifier}';\nexport const k = u;\n`);
    project.write(file, content('src/shared'));
    project.git('add', '-A');
    project.git('commit', '-qm', 'alias');
    project.write(file, content('src/infra'));
    const text = heldText('claude', claudeStop(project))!;
    expect(text).toContain('adds a violation');
    expect(text).toContain('src/domain/uu.ts:1');
  });

  it('a new script in package.json starts no analysis', () => {
    const project = hookProject();
    project.write('package.json', '{ "name": "x" }');
    project.git('add', '-A');
    project.git('commit', '-qm', 'package');
    project.write('package.json', '{ "name": "x", "scripts": { "a": "b" } }');
    const result = project.hook('--stop-hook', 'claude', payload('claude', project.root), { env: NO_CHILD });
    expect(result).toEqual(SILENT);
  });
});

describe('an analysis that is partial', () => {
  it('ends the turn with one note per session and remembers the content', () => {
    const project = hookProject();
    const contract = JSON.parse(fs.readFileSync(path.join(project.root, 'ark.config.json'), 'utf8'));
    project.write('arkrules/Domain.json', JSON.stringify({
      schemaVersion: '1.0',
      layer: 'Domain',
      invariants: [{ id: 'INV-V-001', description: 'value stays a number', mode: 'enforced' }],
    }));
    project.write('ark.config.json', JSON.stringify({ ...contract, schemaVersion: '1.1', arkRules: { Domain: 'arkrules/Domain.json' } }));
    project.git('add', '-A');
    project.git('commit', '-qm', 'rules');
    project.write('src/domain/a.ts', 'export const a = 2;\n');
    const first = claudeStop(project);
    expect(JSON.parse(first.stdout).systemMessage).toMatch(/no new violation, but the analysis is partial/);
    expect(project.hook('--stop-hook', 'claude', payload('claude', project.root), { env: NO_CHILD })).toEqual(SILENT);
    project.write('src/domain/a.ts', 'export const a = 3;\n');
    expect(claudeStop(project)).toEqual(SILENT);
    project.write('src/domain/bad.ts', FORBIDDEN);
    expect(heldText('claude', claudeStop(project))).toContain('src/domain/bad.ts:1');
  });
});

describe('turn-end check that has nothing to do or cannot run', () => {
  const stop = (project: ReturnType<typeof hookProject>, env: Record<string, string> = {}) =>
    project.hook('--stop-hook', 'claude', payload('claude', project.root), { env });

  it('starts no analysis when no governed file changed', () => {
    const project = hookProject();
    // Silence proves that no analysis child started.
    expect(stop(project, NO_CHILD)).toEqual({ status: 0, stdout: '', stderr: '' });
    project.write('README.md', '# text\n');
    project.write('scripts/x.js', 'export {};\n');
    expect(stop(project, NO_CHILD)).toEqual({ status: 0, stdout: '', stderr: '' });
  });

  it('starts no second analysis for content that was clean', () => {
    const project = hookProject();
    project.write('src/domain/ok.ts', 'export const ok = 1;\n');
    expect(stop(project).stdout).toBe('');
    expect(stop(project, NO_CHILD)).toEqual({ status: 0, stdout: '', stderr: '' });
  });

  it('a timeout lets the turn end, says so and names CI', () => {
    const project = hookProject();
    project.write('src/domain/bad.ts', FORBIDDEN);
    const result = stop(project, NO_CHILD);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).systemMessage).toMatch(/did not run: .*time limit.*CI .*is the gate/);
    expect(result.stderr).toMatch(/did not run/);
    // A check that did not run is not remembered as clean.
    expect(heldText('claude', stop(project))).toContain('LAYER_IMPORT_VIOLATION');
  });

  it('a contract that was broken before the turn lets it end with a note', () => {
    const project = hookProject();
    project.write('ark.config.json', '{ nope');
    project.git('commit', '-qam', 'broken');
    project.write('src/domain/bad.ts', FORBIDDEN);
    const result = stop(project);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).systemMessage).toMatch(/did not run/);
  });

  it.each([
    ['no git repository', { git: false }, /not a git repository/],
    ['no commit', { commit: false }, /no commit yet/],
  ])('%s: no hold, one clear note per session', (_name, options, note) => {
    const project = hookProject(options);
    project.write('src/domain/bad.ts', FORBIDDEN);
    const first = stop(project);
    expect(first.status).toBe(0);
    expect(JSON.parse(first.stdout).systemMessage).toMatch(note);
    expect(stop(project)).toEqual({ status: 0, stdout: '', stderr: '' });
  });

  it('no contract: silent', () => {
    const project = hookProject();
    project.git('rm', '-q', 'ark.config.json');
    project.git('commit', '-qm', 'no contract');
    project.write('src/domain/bad.ts', FORBIDDEN);
    expect(stop(project)).toEqual({ status: 0, stdout: '', stderr: '' });
  });

  it('works from packages/x of the project', () => {
    const project = hookProject();
    project.write('src/domain/bad.ts', FORBIDDEN);
    const nested = path.join(project.root, 'packages/x');
    fs.mkdirSync(nested, { recursive: true });
    const result = project.hook('--stop-hook', 'claude', { ...payload('claude', project.root), cwd: nested }, { cwd: nested });
    expect(heldText('claude', result)).toContain('src/domain/bad.ts:1');
  });
});

describe('commits that the session did not make', () => {
  const AS_COLLEAGUE = 'git -c user.name=c -c user.email=c@example.com';

  /** A project with a remote, and a second clone in which a colleague works. */
  function sharedProject() {
    const project = hookProject();
    withLooseEdge(project);
    project.sh('git init -q --bare ../origin.git && git remote add origin ../origin.git && git push -qu origin HEAD && git clone -q ../origin.git ../theirs');
    return project;
  }

  /** The colleague removes a denied edge, and that change is reviewed and pushed. */
  function colleagueLoosens(project: HookProject) {
    fs.writeFileSync(path.join(project.root, '../theirs/ark.config.json'), looserContract(project));
    project.sh(`cd ../theirs && ${AS_COLLEAGUE} commit -qam "reviewed contract" && git push -q`);
  }

  it('a pull that brings a new contract change of a colleague is silent, and the source is still judged', () => {
    const project = sharedProject();
    startSession('claude', project);
    colleagueLoosens(project);
    project.git('pull', '-q', '--ff-only');
    expect(claudeStop(project)).toEqual(SILENT);
    project.write('src/domain/bad.ts', FORBIDDEN);
    const text = heldText('claude', claudeStop(project))!;
    expect(text).toContain('src/domain/bad.ts:1');
    expect(text).not.toContain('ark.config.json [');
  });

  it('a pull that waits for its merge commit is silent', () => {
    const project = sharedProject();
    project.write('src/domain/a.ts', 'export const a = 2;\n');
    project.git('commit', '-qam', 'ours');
    startSession('claude', project);
    colleagueLoosens(project);
    project.git('pull', '-q', '--no-rebase', '--no-ff', '--no-commit');
    expect(claudeStop(project)).toEqual(SILENT);
  });

  it.each([
    ['pushed', 'git push -q'],
    ['moved over the commit of a colleague and pushed', 'git -c user.name=t -c user.email=t@example.com pull -q --rebase && git push -q'],
    ['merged with the commit of a colleague and pushed', 'git -c user.name=t -c user.email=t@example.com pull -q --no-rebase --no-edit && git push -q'],
  ])('a commit of the agent is held, also when it is %s', (_name, publish) => {
    const project = sharedProject();
    startSession('claude', project);
    if (publish.includes('pull')) colleagueLoosens(project);
    project.sh(HEREDOC);
    project.git('add', '-A');
    project.git('commit', '-qm', 'feat: bad');
    project.sh(publish);
    const text = heldText('claude', claudeStop(project))!;
    expect(text).toContain('src/domain/bad.ts:1');
    expect(text).toContain('adds a violation');
  });

  /** An old commit of the user with a violation, on a branch that is behind. */
  function branchBehind(file: string) {
    const project = hookProject();
    project.git('checkout', '-qb', 'feat');
    project.write('src/domain/debt.ts', FORBIDDEN);
    project.write(file, 'export const a = 3;\n');
    project.git('add', '-A');
    project.sh(`GIT_AUTHOR_DATE='2020-01-01T00:00:00Z' GIT_COMMITTER_DATE='2020-01-01T00:00:00Z' ${AS_COLLEAGUE} commit -qm debt`);
    project.git('checkout', '-q', '-');
    project.write('src/domain/a.ts', 'export const a = 2;\n');
    project.sh(`GIT_COMMITTER_DATE='2020-02-01T00:00:00Z' ${AS_COLLEAGUE} commit -qam "the main branch moves"`);
    project.git('checkout', '-q', 'feat');
    return project;
  }

  it('a rebase does not make the old commit of the user new', () => {
    const project = branchBehind('src/domain/mine.ts');
    startSession('claude', project);
    expect(claudeStop(project)).toEqual(SILENT);
    project.git('rebase', '-q', '@{-1}');
    expect(claudeStop(project)).toEqual(SILENT);
    project.sh(HEREDOC);
    project.git('add', '-A');
    project.git('commit', '-qm', 'feat: bad');
    const text = heldText('claude', claudeStop(project))!;
    expect(text).toContain('src/domain/bad.ts:1');
    expect(text).toContain('adds a violation');
  });

  it('a violation that came in with the solution of a rebase conflict is held, the old one is not', () => {
    const project = branchBehind('src/domain/a.ts');
    startSession('claude', project);
    project.sh('git -c user.name=t -c user.email=t@example.com rebase -q @{-1} || true');
    project.write('src/domain/a.ts', "import { db } from '../infra/db';\nexport const a = db;\n");
    project.git('add', '-A');
    project.git('-c', 'core.editor=true', 'rebase', '--continue');
    const text = heldText('claude', claudeStop(project))!;
    expect(text).toContain('src/domain/a.ts:1');
    expect(text).toContain('adds a violation');
  });
});

/** Two denied edges, so that a contract can get weaker and still forbid `FORBIDDEN`. */
function withLooseEdge(project: HookProject) {
  const contract = JSON.parse(fs.readFileSync(path.join(project.root, 'ark.config.json'), 'utf8'));
  contract.rules.push({ from: 'Infra', to: 'Domain', allowed: false });
  project.write('ark.config.json', JSON.stringify(contract));
  project.git('commit', '-qam', 'two rules');
}

function looserContract(project: HookProject) {
  const contract = JSON.parse(fs.readFileSync(path.join(project.root, 'ark.config.json'), 'utf8'));
  return JSON.stringify({ ...contract, rules: contract.rules.slice(0, 1) });
}

describe('a contract or a baseline that got weaker does not hide the source', () => {
  it('the user changed the contract before the session', () => {
    const project = hookProject();
    withLooseEdge(project);
    project.write('ark.config.json', looserContract(project));
    startSession('claude', project);
    expect(claudeStop(project)).toEqual(SILENT);
    project.sh(HEREDOC);
    const text = heldText('claude', claudeStop(project))!;
    expect(text).toContain('src/domain/bad.ts:1');
    expect(text).toContain('adds a violation');
  });

  it('the user froze the old debt before the session', () => {
    const project = hookProject();
    project.write('src/domain/old.ts', FORBIDDEN);
    project.git('add', '-A');
    project.git('commit', '-qm', 'old debt');
    project.sh(`node '${path.resolve('bin/ark-check.mjs')}' --root . --config ark.config.json --update-baseline --contract-session`);
    startSession('claude', project);
    project.write('src/domain/old.ts', `${FORBIDDEN}// touched\n`);
    expect(claudeStop(project)).toEqual(SILENT);
    project.sh(HEREDOC);
    const text = heldText('claude', claudeStop(project))!;
    expect(text).toContain('src/domain/bad.ts:1');
    expect(text).toContain('adds a violation');
  });

  it('the user accepted the change of the contract after one report', () => {
    const project = hookProject();
    withLooseEdge(project);
    startSession('claude', project);
    project.write('ark.config.json', looserContract(project));
    expect(heldText('claude', claudeStop(project))).toContain('ark.config.json [steward-only-loosen]');
    project.git('commit', '-qam', 'accepted');
    project.sh(HEREDOC);
    const text = heldText('claude', claudeStop(project))!;
    expect(text).toContain('src/domain/bad.ts:1');
    expect(text).toContain('adds a violation');
  });

  it('reports the contract first, and counts the violation of the source', () => {
    const project = hookProject();
    withLooseEdge(project);
    project.write('ark.config.json', looserContract(project));
    project.sh(HEREDOC);
    const text = heldText('claude', claudeStop(project))!;
    expect(text).toContain('adds 2 violations');
    expect(text).toContain('ark.config.json [steward-only-loosen]');
  });

  it('a contract session accepts the contract, and the source is still judged', () => {
    const project = hookProject();
    withLooseEdge(project);
    startSession('claude', project);
    project.write('ark.config.json', looserContract(project));
    const stop = () =>
      project.hook('--stop-hook', 'claude', payload('claude', project.root), { env: { ARK_CONTRACT_SESSION: '1' } });
    expect(stop()).toEqual(SILENT);
    project.sh(HEREDOC);
    const text = heldText('claude', stop())!;
    expect(text).toContain('src/domain/bad.ts:1');
    expect(text).not.toContain('steward-only-loosen');
  });
});

describe('import cycles', () => {
  const link = (to: string) => `import { v } from './${to}';\nexport const w = v;\nexport { v } from './${to}';\n`;

  /** m00 imports m01, and so on. The last file closes the loop only when `closed`. */
  function chain(count: number, { closed = false, name = (index: number) => `m${String(index).padStart(2, '0')}` } = {}) {
    const project = hookProject();
    for (let index = 0; index < count; index += 1) {
      const last = index === count - 1;
      project.write(`src/domain/${name(index)}.ts`, last && !closed ? 'export const v = 1;\n' : link(name(last ? 0 : index + 1)));
    }
    project.git('add', '-A');
    project.git('commit', '-qm', 'chain');
    return project;
  }

  it.each([[2, 'm01'], [12, 'm11']])('holds a loop of %i files that the edit of the last file closes', (count, last) => {
    const project = chain(count);
    startSession('claude', project);
    project.write(`src/domain/${last}.ts`, link('m00'));
    expect(heldText('claude', claudeStop(project))).toContain(`[CIRCULAR_DEPENDENCY] Circular dependency among ${count} files`);
    // Still not committed: the edit of another file does not let it pass.
    project.write('src/domain/a.ts', 'export const a = 2;\n');
    expect(heldText('claude', claudeStop(project))).toContain('CIRCULAR_DEPENDENCY');
  });

  it('a loop that the user closed before the session is not work of the agent', () => {
    const project = chain(3);
    project.write('src/domain/m02.ts', link('m00'));
    startSession('claude', project);
    project.write('src/domain/a.ts', 'export const a = 2;\n');
    expect(claudeStop(project)).toEqual(SILENT);
    // The agent changed a member.
    project.write('src/domain/m01.ts', `${link('m02')}// touched\n`);
    expect(heldText('claude', claudeStop(project))).toContain('CIRCULAR_DEPENDENCY');
  });

  it('an old loop is not new when a member is edited or moved, or when it gets smaller', () => {
    const project = chain(4, { closed: true });
    startSession('claude', project);
    project.write('src/domain/m02.ts', `${link('m03')}// touched\n`);
    expect(claudeStop(project)).toEqual(SILENT);
    project.git('mv', 'src/domain/m02.ts', 'src/domain/zz.ts');
    project.write('src/domain/m01.ts', link('zz'));
    expect(claudeStop(project)).toEqual(SILENT);
    project.git('mv', '-f', 'src/domain/zz.ts', 'src/domain/m02.ts');
    project.write('src/domain/m01.ts', link('m03'));
    expect(claudeStop(project)).toEqual(SILENT);
    // One more file in the loop is new.
    project.write('src/domain/m01.ts', link('a'));
    project.write('src/domain/a.ts', link('m03'));
    expect(heldText('claude', claudeStop(project))).toContain('src/domain/a.ts → src/domain/m00.ts');
  });

  it('a long loop does not stop the check, and the message stays short', () => {
    const name = (index: number) => `long/${'name-'.repeat(8)}${String(index).padStart(2, '0')}`;
    const project = hookProject();
    for (let index = 0; index < 120; index += 1) {
      project.write(`src/domain/${name(index)}.ts`, link(name((index + 1) % 120).slice(5)));
    }
    project.git('add', '-A');
    project.git('commit', '-qm', 'loop');
    startSession('claude', project);
    // The whole tree is checked, so the old loop is in the report.
    project.write('tsconfig.json', '{ "compilerOptions": { "baseUrl": "." } }');
    project.sh(HEREDOC);
    const text = heldText('claude', claudeStop(project))!;
    expect(text).toContain('src/domain/bad.ts:1');
    expect(text).toContain('adds a violation');

    fs.rmSync(path.join(project.root, 'src/domain/bad.ts'));
    project.write('src/domain/a.ts', link(name(0)));
    project.write(`src/domain/${name(5)}.ts`, "import { w } from '../a';\nexport const v = w;\nexport { w };\n");
    const loop = heldText('claude', claudeStop(project, 's2'))!;
    expect(loop).toContain('CIRCULAR_DEPENDENCY');
    expect(loop.length).toBeLessThan(2_000);
  });
});
