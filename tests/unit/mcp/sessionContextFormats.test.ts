import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { hookFormat, sessionContextOutput } from '../../../bin/lib/host-hook-io.mjs';
import { HOSTS, hookProject, removeHookProjects, type Host } from '../../helpers/hookProject';

afterEach(removeHookProjects);

const contextOf: Record<Host, (output: any) => string> = {
  claude: (output) => output.hookSpecificOutput.additionalContext,
  codex: (output) => output.hookSpecificOutput.additionalContext,
  cursor: (output) => output.additional_context,
  grok: (output) => output.systemMessage,
  antigravity: (output) => output.injectSteps[0].systemMessage.systemMessage,
};

describe('session context per host (#399)', () => {
  it.each(HOSTS)('%s gets valid JSON with the layers and the check command', (host) => {
    const project = hookProject();
    const result = project.hook('--session-context', host, { cwd: project.root });
    expect(result.status, result.stderr).toBe(0);
    const output = JSON.parse(result.stdout);
    const text = contextOf[host](output);
    expect(text).toMatch(/Layers:\n {2}- Domain: src\/domain\/\*\*/);
    expect(text).toMatch(/After edits run: .*ark-check/);
    if (host === 'claude' || host === 'codex') {
      expect(output.hookSpecificOutput.hookEventName).toBe('SessionStart');
    }
  });

  it('plain text stays the default, also for an unknown format', () => {
    expect(hookFormat(['node', 'x', '--session-context'])).toBe('text');
    expect(hookFormat(['--format', 'other'])).toBe('text');
    expect(hookFormat(['--format'])).toBe('text');
    expect(sessionContextOutput('text', 'hello')).toBe('hello\n');
    const project = hookProject();
    expect(project.hook('--session-context', 'other', {}).stdout).toMatch(/^Ark architecture contract/);
  });

  it.each([
    ['the process directory', {}, true],
    ['the payload cwd', 'cwd', false],
    ['Cursor workspace_roots', 'workspace_roots', false],
    ['Antigravity workspacePaths', 'workspacePaths', false],
    ['Grok workspaceRoot', 'workspaceRoot', false],
  ])('finds the contract above packages/x from %s', (_name, field, fromCwd) => {
    const project = hookProject();
    project.write('packages/x/index.ts', 'export const x = 1;\n');
    const nested = path.join(project.root, 'packages/x');
    const value = field === 'workspace_roots' || field === 'workspacePaths' ? [nested] : nested;
    const payload = typeof field === 'string' ? { [field]: value } : {};
    const result = project.hook('--session-context', 'cursor', payload, { cwd: fromCwd ? nested : project.tmp });
    expect(JSON.parse(result.stdout).additional_context).toContain('src/domain/**');
  });

  it.each(HOSTS)('%s gets no output and exit 0 without a contract', (host) => {
    const project = hookProject();
    fs.rmSync(path.join(project.root, 'ark.config.json'));
    expect(project.hook('--session-context', host, { cwd: project.root })).toEqual({
      status: 0,
      stdout: '',
      stderr: '',
    });
  });
});
