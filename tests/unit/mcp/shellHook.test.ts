import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { mayWriteFiles, shellWriteTargets } from '../../../bin/lib/shell-write-targets.mjs';
import { FORBIDDEN, HOSTS, hookProject, removeHookProjects, type Host } from '../../helpers/hookProject';

afterEach(removeHookProjects);

const targets = (command: string, cwd = '/repo') =>
  shellWriteTargets(command, cwd).map((write) => path.relative('/repo', write.file));

const heredoc = (file: string, body: string) => `cat > ${file} <<'EOF'\n${body}EOF\n`;

function payload(host: Host, root: string, command: string) {
  switch (host) {
    case 'cursor':
      return { hook_event_name: 'beforeShellExecution', command, cwd: root, workspace_roots: [root] };
    case 'antigravity':
      return { toolCall: { name: 'run_command', args: { CommandLine: command } }, workspacePaths: [root], cwd: root };
    case 'grok':
      return { hookEventName: 'PreToolUse', cwd: root, toolName: 'run_terminal_command', toolInput: { command } };
    default:
      return { hook_event_name: 'PreToolUse', cwd: root, tool_name: 'Bash', tool_input: { command } };
  }
}

describe('shell write targets', () => {
  it.each([
    ["echo hi > src/a.ts", ['src/a.ts']],
    ["echo hi >> 'src/a.ts'", ['src/a.ts']],
    ['npm test &> src/a.ts', ['src/a.ts']],
    [heredoc('src/a.ts', 'x\n'), ['src/a.ts']],
    ['cat <<EOF | tee src/a.ts\nx\nEOF', ['src/a.ts']],
    ["sed -i 's/a/b/' src/a.ts src/b.ts", ['src/a.ts', 'src/b.ts']],
    ["sed -i '' -e 's/a/b/' src/a.ts", ['src/a.ts']],
    ["perl -pi -e 's/a/b/' src/a.ts", ['src/a.ts']],
    ['sudo tee -a src/a.ts', ['src/a.ts']],
    ['cp x.ts src/a.ts && mv y.ts src/b.ts', ['src/a.ts', 'src/b.ts']],
    ['cp -t src x.ts y.ts', ['src/x.ts', 'src/y.ts']],
    ['cd src && echo hi > a.ts', ['src/a.ts']],
    ['if true; then echo hi > src/a.ts; fi', ['src/a.ts']],
    ['bash -lc "echo hi > src/a.ts"', ['src/a.ts']],
    ["git apply <<'EOF'\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-a\n+b\nEOF", ['src/a.ts']],
    ["patch -p1 <<'EOF'\n+++ b/src/a.ts\nEOF", ['src/a.ts']],
  ])('finds the target of %s', (command, expected) => {
    expect(mayWriteFiles(command)).toBe(true);
    expect(targets(command)).toEqual(expected);
  });

  it.each([
    'git commit -m "fix: a > src/a.ts"',
    "git commit -m 'use tee src/a.ts'",
    'npm test 2>&1',
    'npm test >&2',
    'grep -rn "sed -i" src/a.ts',
    "echo 'cat > src/a.ts'",
    'npm test # > src/a.ts',
    "sed -n 's/a/b/p' src/a.ts",
    "perl -ne 'print' src/a.ts",
    '[[ a > src/a.ts ]] && true',
    '(( 1 > 0 ))',
    'git apply --check src.patch',
    'echo $(cat x > src/a.ts)',
    'echo hi > "$FILE"',
    'cat <<EOF\n> src/a.ts\nEOF',
    'echo "not closed > src/a.ts',
    "node -e 'const f = (a) => a'",
    'git stash apply',
  ])('finds no target in %s', (command) => {
    expect(targets(command)).toEqual([]);
  });

  const PATCH = "<<'EOF'\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-a\n+b\nEOF";
  it.each([
    [`git -C other apply ${PATCH}`, ['other/src/a.ts']],
    [`git -C /away -C deep apply ${PATCH}`, ['../away/deep/src/a.ts']],
    [`git -c a.b=c apply ${PATCH}`, ['src/a.ts']],
    [`git apply --directory=docs ${PATCH}`, ['docs/src/a.ts']],
    [`git apply --directory docs ${PATCH}`, ['docs/src/a.ts']],
    [`git -C "$DIR" apply ${PATCH}`, []],
    [`patch -d other -p1 ${PATCH}`, ['other/src/a.ts']],
    [`patch --directory=other -p1 ${PATCH}`, ['other/src/a.ts']],
    [`patch -C -p1 ${PATCH}`, []],
    [`patch --dry-run -p1 ${PATCH}`, []],
    [`patch -o out.ts src/a.ts ${PATCH}`, ['out.ts']],
    [`patch src/b.ts ${PATCH}`, ['src/b.ts']],
  ])('follows the directory and the output of %s', (command, expected) => {
    expect(targets(command)).toEqual(expected);
  });

  it('gives the content only of one complete literal heredoc', () => {
    const content = (command: string) => shellWriteTargets(command, '/repo')[0]?.content;
    expect(content(heredoc('src/a.ts', 'const a = `$x`;\n'))).toBe('const a = `$x`;\n');
    expect(content('cat <<EOF > src/a.ts\nplain\nEOF')).toBe('plain\n');
    expect(content('tee src/a.ts <<EOF\nplain\nEOF')).toBe('plain\n');
    expect(content('cat <<EOF > src/a.ts\n$X\nEOF')).toBeUndefined();
    expect(content("cat >> src/a.ts <<'EOF'\nx\nEOF")).toBeUndefined();
    expect(content("cat 2> src/a.ts <<'EOF'\nx\nEOF")).toBeUndefined();
    expect(content("cat <<'EOF' | sort > src/a.ts\nx\nEOF")).toBeUndefined();
    expect(content('echo hi > src/a.ts')).toBeUndefined();
  });
});

describe('pre-shell hook (#398)', () => {
  it.each(HOSTS)('%s: denies a literal heredoc that breaks a rule, and otherwise advises and never asks', (host) => {
    const project = hookProject();
    const run = (command: string) => project.hook('--shell-hook', host, payload(host, project.root, command));

    const denied = run(heredoc('src/domain/bad.ts', FORBIDDEN));
    const deny = denied.stdout ? JSON.parse(denied.stdout) : null;
    // Antigravity reads a decision only from a hook that exits 0.
    expect(denied.status).toBe(host === 'antigravity' ? 0 : 2);
    expect(denied.stderr).toContain('LAYER_IMPORT_VIOLATION');
    if (host === 'cursor') expect(deny.permission).toBe('deny');
    if (host === 'grok' || host === 'antigravity') expect(deny.decision).toBe('deny');
    expect(fs.existsSync(path.join(project.root, 'src/domain/bad.ts'))).toBe(false);

    // An unattended agent has nobody to answer a question: the command runs.
    const undecided = run("sed -i 's/a/b/' src/domain/a.ts");
    expect(undecided).toMatchObject({ status: 0, stderr: '' });
    const advice = expect.stringContaining('src/domain/a.ts');
    const native = {
      claude: { systemMessage: advice, hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: advice } },
      codex: { systemMessage: advice, hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: advice } },
      cursor: { permission: 'allow', user_message: advice, agent_message: advice },
      antigravity: { decision: 'allow', reason: advice },
      // Grok documents only a decision and its deny reason.
      grok: null,
    }[host];
    expect(undecided.stdout ? JSON.parse(undecided.stdout) : null).toEqual(native);

    const allowed = run('git commit -m "a > src/domain/a.ts" 2>&1');
    expect(allowed.status).toBe(0);
    expect(allowed.stderr).toBe('');
    if (host === 'cursor') expect(JSON.parse(allowed.stdout)).toEqual({ permission: 'allow' });
    else if (host === 'antigravity') expect(JSON.parse(allowed.stdout)).toEqual({ decision: 'allow' });
    else expect(allowed.stdout).toBe('');
  });

  it.each([
    'npm test > /dev/null',
    'echo x > /tmp/x',
    'echo x > /tmp/x.ts',
    'echo x > README.md',
    'echo x > scripts/x.js',
    'npm test 2>&1',
    'grep -rn "sed -i" src/domain/a.ts',
    "sed -i 's/a/b/' notes.md",
    'ls -la',
    heredoc('src/domain/ok.ts', 'export const ok = 1;\n'),
  ])('says nothing about %s', (command) => {
    const project = hookProject();
    expect(project.hook('--shell-hook', 'claude', payload('claude', project.root, command))).toEqual({
      status: 0,
      stdout: '',
      stderr: '',
    });
  });

  it('reads a patch file from the directory that git changes to', () => {
    const project = hookProject();
    const other = path.join(project.root, '..', 'other');
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, 'ok.patch'), '--- a/src/domain/a.ts\n+++ b/src/domain/a.ts\n@@ -1 +1 @@\n-export const a = 1;\n+export const a = 2;\n');
    const run = (command: string) => project.hook('--shell-hook', 'claude', payload('claude', project.root, command));
    expect(run(`git -C ${other} apply ok.patch`).stdout).toBe('');
    expect(run(`git apply ${other}/ok.patch`).stdout).toContain('src/domain/a.ts');
  });

  it('judges all the files of one command together, in one process', () => {
    const project = hookProject();
    const run = (command: string) => project.hook('--shell-hook', 'claude', payload('claude', project.root, command));
    const clean = Array.from({ length: 30 }, (_, index) =>
      heredoc(`src/domain/n${index}.ts`, index === 0 ? 'export const n0 = 0;\n' : `export { n0 as n${index} } from './n0';\n`)
    ).join('');
    const log = path.join(project.tmp, 'processes');
    const counter = path.join(project.tmp, 'count.cjs');
    fs.writeFileSync(counter, `require('node:fs').appendFileSync(${JSON.stringify(log)}, 'x');\n`);
    const processes = (command: string) => {
      fs.rmSync(log, { force: true });
      const env = { NODE_OPTIONS: `--require ${counter}` };
      const result = project.hook('--shell-hook', 'claude', payload('claude', project.root, command), { env });
      expect(result).toEqual({ status: 0, stdout: '', stderr: '' });
      return fs.readFileSync(log, 'utf8').length;
    };
    expect(processes(clean)).toBe(processes(heredoc('src/domain/n0.ts', 'export const n0 = 0;\n')));
    const denied = run(`${clean}${heredoc('src/domain/bad.ts', FORBIDDEN)}`);
    expect(denied.status).toBe(2);
    expect(denied.stderr).toContain('src/domain/bad.ts');
    expect(denied.stderr).toContain('and 26 more through the shell');
    // The last text of a file is the one that stays.
    expect(run(heredoc('src/domain/a.ts', FORBIDDEN) + heredoc('src/domain/a.ts', 'export const a = 3;\n')).status).toBe(0);
    expect(run(heredoc('src/domain/a.ts', '')).status).toBe(0);
  });

  it('resolves a target from the payload cwd below the project root', () => {
    const project = hookProject();
    const cwd = path.join(project.root, 'src/domain');
    const result = project.hook('--shell-hook', 'claude', {
      ...payload('claude', project.root, heredoc('bad.ts', FORBIDDEN)),
      cwd,
    });
    expect(result.status).toBe(2);
  });

  it('never blocks after a failure of its own', () => {
    const project = hookProject();
    project.write('ark.config.json', '{ nope');
    const run = (input: unknown) => project.hook('--shell-hook', 'claude', input);
    const allow = { status: 0, stdout: '', stderr: '' };
    expect(run(payload('claude', project.root, heredoc('src/domain/bad.ts', FORBIDDEN)))).toEqual(allow);
    expect(run({ tool_input: {} })).toEqual(allow);
    expect(run('text')).toEqual(allow);
  });
});
