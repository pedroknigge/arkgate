/** The turn-end and shell checks in one process; stopHook and shellHook test the real launcher. */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FORBIDDEN, HOSTS, hookProject, removeHookProjects, type Host } from '../../helpers/hookProject';

afterEach(removeHookProjects);

const stopPayload = (host: Host, root: string, continued = false) =>
  ({
    cursor: { hook_event_name: 'stop', status: 'completed', loop_count: continued ? 1 : 0, conversation_id: 's', workspace_roots: [root] },
    antigravity: { conversationId: 's', workspacePaths: [root], terminationReason: 'NO_TOOL_CALL', fullyIdle: true, continuationActive: continued },
    grok: { hookEventName: 'Stop', sessionId: 's', cwd: root, workspaceRoot: root },
    claude: { hook_event_name: 'Stop', session_id: 's', cwd: root, stop_hook_active: continued },
    codex: { hook_event_name: 'Stop', session_id: 's', cwd: root, stop_hook_active: continued },
  })[host];

const shellPayload = (host: Host, root: string, command: string) =>
  ({
    cursor: { hook_event_name: 'beforeShellExecution', command, cwd: root, workspace_roots: [root] },
    antigravity: { toolCall: { name: 'run_command', args: { CommandLine: command } }, workspacePaths: [root], cwd: root },
    grok: { hookEventName: 'PreToolUse', cwd: root, toolName: 'run_terminal_command', toolInput: { command } },
    claude: { hook_event_name: 'PreToolUse', cwd: root, tool_name: 'Bash', tool_input: { command } },
    codex: { hook_event_name: 'PreToolUse', cwd: root, tool_name: 'Bash', tool_input: { command } },
  })[host];

const HEREDOC = `cat > src/domain/bad.ts <<'EOF'\n${FORBIDDEN}EOF\n`;

describe('turn-end check', () => {
  it.each(HOSTS)('%s: holds a violation once, and is silent after the fix', async (host) => {
    const project = hookProject();
    const check = async (continued = false) => {
      const { stdout, stderr } = await project.hookInProcess('--stop-hook', host, stopPayload(host, project.root, continued));
      return { held: /"decision":"(?:block|continue)"|"followup_message"/.test(stdout), stderr };
    };
    expect(await check()).toEqual({ held: false, stderr: '' });
    project.sh(HEREDOC);
    expect((await check()).held).toBe(true);
    const again = await check(true);
    expect(again.held).toBe(false);
    expect(again.stderr).toMatch(/already reported this content/);
    project.write('src/domain/bad.ts', 'export const bad = 1;\n');
    expect(await check()).toEqual({ held: false, stderr: '' });
  });

  it('holds a commit of the turn, a weaker contract and a bigger baseline', async () => {
    const project = hookProject();
    const text = async () =>
      (await project.hookInProcess('--stop-hook', 'claude', stopPayload('claude', project.root))).stdout;
    expect(await text()).toBe('');
    project.sh(HEREDOC);
    project.git('add', '-A');
    project.git('commit', '-qm', 'bad');
    expect(await text()).toContain('src/domain/bad.ts:1');

    const contract = JSON.parse(fs.readFileSync(path.join(project.root, 'ark.config.json'), 'utf8'));
    project.write('ark.config.json', JSON.stringify({ ...contract, rules: [] }));
    expect(await text()).toMatch(/ark\.config\.json/);
    project.write('ark.config.json', JSON.stringify(contract));
    project.write(
      '.ark-baseline.json',
      JSON.stringify({ version: 1, violations: ['LAYER_IMPORT_VIOLATION|src/domain/bad.ts|Domain|Infra|src/infra/db.ts'] })
    );
    expect(await text()).toMatch(/baseline/i);
  });

  it('knows old debt in a file that moved', async () => {
    const project = hookProject({ commit: false });
    project.write('src/domain/old.ts', FORBIDDEN);
    project.git('add', '-A');
    project.git('commit', '-qm', 'debt');
    project.git('mv', 'src/domain/old.ts', 'src/domain/new.ts');
    expect((await project.hookInProcess('--stop-hook', 'none', {})).status).toBe(0);
    project.write('src/domain/new.ts', `${FORBIDDEN}export * from '../infra/db';\n`);
    expect((await project.hookInProcess('--stop-hook', 'none', {})).stderr).toContain('src/domain/new.ts:3');
  });

  it('says that there is nothing to compare with outside Git', async () => {
    const project = hookProject({ git: false });
    expect((await project.hookInProcess('--stop-hook', 'none', {})).stderr).toMatch(/nothing to compare with/);
  });
});

describe('shell check', () => {
  it.each(HOSTS)('%s: refuses a heredoc with a forbidden import, and allows the rest', async (host) => {
    const project = hookProject();
    const check = (command: string) =>
      project.hookInProcess('--shell-hook', host, shellPayload(host, project.root, command));
    const denied = await check(HEREDOC);
    expect(denied.stdout + denied.stderr).toContain('LAYER_IMPORT_VIOLATION');
    for (const command of ['npm test', "echo 'export const ok = 1;' > src/domain/ok.ts"]) {
      const allowed = await check(command);
      expect(allowed.status).toBe(0);
      expect(allowed.stdout + allowed.stderr).not.toContain('LAYER_IMPORT_VIOLATION');
    }
  });
});
