import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  addMissingArkHooks,
  arkHookModesInFile,
  mergeAntigravityArkHook,
  mergeClaudeStyleArkHooks,
  mergeCursorArkHook,
  readJsonSource,
  removeAntigravityArkHook,
  removeClaudeStyleArkHooks,
  removeCursorArkHook,
  writeJsonSource,
} from '../../../bin/lib/hook-merge.mjs';
import {
  antigravityHooks,
  claudeSettings,
  codexHooks,
  cursorHooks,
  grokHooks,
} from '../../../bin/lib/hook-templates.mjs';
import {
  HOST_SUPPORT_HOSTS,
  HOST_SUPPORT_MATRIX,
  renderHostTurnMatrixMarkdown,
} from '../../../bin/lib/host-support-matrix.mjs';
import { planManagedUpgrade, applyManagedUpgrade } from '../../../bin/lib/managed-upgrade.mjs';
import { HOSTS, hookProject, removeHookProjects, type Host, type HookProject } from '../../helpers/hookProject';

afterEach(removeHookProjects);

const REPO = process.cwd();
const FILES: Record<Host, string> = {
  claude: '.claude/settings.json',
  codex: '.codex/hooks.json',
  cursor: '.cursor/hooks.json',
  grok: '.grok/hooks/ark-write-gate.json',
  antigravity: '.agents/hooks.json',
};
const TEMPLATES = { claude: claudeSettings, codex: codexHooks, cursor: cursorHooks, grok: grokHooks, antigravity: antigravityHooks };
const ALL_MODES = ['hook', 'session-context', 'shell-hook', 'stop-hook'];

const run = (script: string, project: HookProject, args: string[]) =>
  spawnSync(process.execPath, [path.join(REPO, 'bin', script), ...args, '--root', project.root], {
    encoding: 'utf8',
    env: { ...process.env, HOME: path.join(project.root, '..', 'home') },
  });
const read = (project: HookProject, host: Host) => fs.readFileSync(path.join(project.root, FILES[host]), 'utf8');
const modes = (text: string) => [...arkHookModesInFile(text)].sort();

/** The hook file of a release before the session, shell and turn-end groups. */
function oldHookFile(host: Host, root = REPO): string {
  const file = JSON.parse(TEMPLATES[host](root));
  if (host === 'antigravity') return `${JSON.stringify({ 'ark-write-gate': file['ark-write-gate'] }, null, 2)}\n`;
  delete file.hooks.Stop;
  delete file.hooks.stop;
  delete file.hooks.sessionStart;
  delete file.hooks.beforeShellExecution;
  if (file.hooks.PreToolUse) file.hooks.PreToolUse.splice(1);
  return `${JSON.stringify(file, null, 2)}\n`.replace(/ --format [a-z]+/g, '');
}

describe('generated hook files', () => {
  it.each(HOSTS)('%s: the write gate is first and unchanged, and each other hook names its format', (host) => {
    const text = TEMPLATES[host](REPO);
    expect(modes(text)).toEqual(ALL_MODES);
    const commands = [...text.matchAll(/"command": "([^"]+)"/g)].map((match) => match[1]);
    expect(commands).toHaveLength(4);
    for (const command of commands) {
      if (/ --hook /.test(command)) expect(command).not.toContain('--format');
      else expect(command).toContain(`--format ${host} `);
    }
    const parsed = JSON.parse(text);
    if (parsed.hooks?.PreToolUse) expect(parsed.hooks.PreToolUse[0].hooks[0].command).toContain(' --hook ');
  });

  it('Cursor and Antigravity have the session, shell and turn-end hooks in their own schema', () => {
    const { hooks } = JSON.parse(cursorHooks(REPO));
    expect(hooks.sessionStart[0].command).toContain('--session-context --format cursor');
    expect(hooks.stop[0]).toMatchObject({ loop_limit: 3, timeout: 120 });
    expect(hooks.beforeShellExecution[0].failClosed).toBeUndefined();
    const matcher = new RegExp(hooks.beforeShellExecution[0].matcher);
    expect(matcher.test("sed -i 's/a/b/' src/a.ts")).toBe(true);
    expect(matcher.test('npm test')).toBe(false);

    const antigravity = JSON.parse(antigravityHooks(REPO));
    // These two events list the handlers directly.
    expect(antigravity['ark-session-context'].SessionStart[0].command).toContain('--session-context');
    expect(antigravity['ark-turn-end-check'].Stop[0].command).toContain('--stop-hook');
    expect(antigravity['ark-shell-check'].PreToolUse[0].matcher).toBe('run_command');
  });
});

describe('merge and removal', () => {
  const USER: Partial<Record<Host, string>> = {
    claude: '{\n    "permissions": { "allow": ["Bash(ls)"] },\n    "hooks": {\n        "Stop": [\n            {"hooks": [{"type": "command",  "command": "./notify.sh"}]}\n        ]\n    }\n}',
    codex: '{\n  "hooks": {\n    "Stop": [\n      { "hooks": [{ "type": "command", "command": "./notify.sh" }] }\n    ]\n  }\n}\n',
    cursor: '{\n\t"version": 1,\n\t"hooks": {\n\t\t"stop": [\n\t\t\t{"command": "./audit.sh",  "timeout": 5}\n\t\t]\n\t}\n}\n',
    antigravity: '{\r\n  "mine": {"Stop": [{"type": "command", "command": "./x.sh"}]}\r\n}\r\n',
  };
  const MERGE = {
    claude: [mergeClaudeStyleArkHooks, removeClaudeStyleArkHooks],
    codex: [mergeClaudeStyleArkHooks, removeClaudeStyleArkHooks],
    cursor: [mergeCursorArkHook, removeCursorArkHook],
    antigravity: [mergeAntigravityArkHook, removeAntigravityArkHook],
  } as const;

  it.each(['claude', 'codex', 'cursor', 'antigravity'] as const)(
    '%s: reinstall is idempotent and removal gives the user file back byte for byte',
    (host) => {
      const [merge, remove] = MERGE[host];
      const generated = TEMPLATES[host](REPO);
      const merged = merge(USER[host], generated)!;
      expect(modes(merged)).toEqual(ALL_MODES);
      expect(merge(merged, generated)).toBe(merged);
      const removed = remove(merged, generated);
      expect(removed).toEqual({ status: 'removed', text: USER[host] });
      expect(remove(removed.text!, generated)).toEqual({ status: 'absent' });
    }
  );

  it.each(HOSTS)('%s: removal knows the hook file of an older release', (host) => {
    const remove = host === 'grok' ? removeClaudeStyleArkHooks : MERGE[host as 'claude'][1];
    expect(remove(oldHookFile(host), TEMPLATES[host](REPO))).toEqual({ status: 'removed', text: null });
  });

  it('adds only the missing groups, and only beside an Ark write gate', () => {
    for (const host of HOSTS) {
      const generated = TEMPLATES[host](REPO);
      const added = addMissingArkHooks(FILES[host], oldHookFile(host), generated)!;
      expect(modes(added)).toEqual(ALL_MODES);
      expect(addMissingArkHooks(FILES[host], added, generated)).toBe(added);
    }
    expect(addMissingArkHooks(FILES.claude, USER.claude!, claudeSettings(REPO))).toBeNull();
    expect(addMissingArkHooks(FILES.antigravity, USER.antigravity!, antigravityHooks(REPO))).toBeNull();
    expect(addMissingArkHooks(FILES.claude, '{ nope', claudeSettings(REPO))).toBeNull();
    expect(addMissingArkHooks('AGENTS.md', '{}', '{}')).toBeNull();
    // A session hook that the user removed stays removed.
    const noSession = JSON.parse(oldHookFile('claude'));
    delete noSession.hooks.SessionStart;
    expect(modes(addMissingArkHooks(FILES.claude, JSON.stringify(noSession), claudeSettings(REPO))!)).toEqual([
      'hook',
      'shell-hook',
      'stop-hook',
    ]);
  });

  it('json-source reads every JSON value and keeps the source of what did not change', () => {
    const text = '{ "a\\"b": [1, -2.5e3, true, null, "x,]}"], "o": {}, "l": [ ], "s": "\\u00e9" }';
    const document = readJsonSource(text);
    expect(document.value).toEqual(JSON.parse(text));
    expect(writeJsonSource(document.value, document)).toBe(text);
    expect(JSON.parse(writeJsonSource({ ...document.value, n: { k: [] } }, document))).toEqual({
      ...JSON.parse(text),
      n: { k: [] },
    });
    expect(() => readJsonSource('{ nope')).toThrow();
  });
});

describe('install, upgrade and removal on disk', () => {
  const install = (project: HookProject, host: Host, extra: string[] = []) => {
    const result = run('ark-check.mjs', project, ['--install-agent-gates', '--tools', host, ...extra]);
    expect(result.status, result.stderr).toBe(0);
  };

  it.each(HOSTS)('%s: reinstall adds the new groups once, and --remove-host takes them out', (host) => {
    const project = hookProject();
    project.write('package.json', '{ "name": "x", "private": true }\n');
    project.write(FILES[host], oldHookFile(host, project.root));
    install(project, host);
    const once = read(project, host);
    expect(modes(once)).toEqual(ALL_MODES);
    install(project, host);
    expect(read(project, host)).toBe(once);
    install(project, host, ['--force']);
    expect(modes(read(project, host))).toEqual(ALL_MODES);
    expect(read(project, host).match(/arkgate-mcp/g)).toHaveLength(4);

    const removed = run('ark.mjs', project, ['start', '--remove-host', host, '--apply', '--yes']);
    expect(removed.status, removed.stderr).toBe(0);
    expect(fs.existsSync(path.join(project.root, FILES[host]))).toBe(false);
  });

  it('upgrade adds the groups to a user-extended file, does not block, and respects a later removal', () => {
    const project = hookProject();
    project.write('package.json', '{ "name": "x", "private": true }\n');
    const old = oldHookFile('claude', project.root).replace('{\n', '{\n  "permissions": { "allow": ["Bash(ls)"] },\n');
    project.write(FILES.claude, oldHookFile('claude', project.root));
    const upgrade = () => {
      const plan = planManagedUpgrade(project.root, { tools: 'claude' });
      const asset = plan.assets.find((entry: any) => entry.path === FILES.claude);
      return { plan, asset };
    };
    const apply = () => {
      const { plan } = upgrade();
      return applyManagedUpgrade(project.root, plan, plan.planDigest);
    };
    apply();
    expect(modes(read(project, 'claude'))).toEqual(ALL_MODES);

    // The manifest of the older release, and a file that the user extended after it.
    const manifestFile = path.join(project.root, 'ark.managed.json');
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    const entry = manifest.assets.find((asset: any) => asset.path === FILES.claude);
    entry.contentIdentity = `sha256:${'0'.repeat(64)}`;
    delete entry.hookModes;
    fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
    project.write(FILES.claude, old);
    expect(upgrade().asset).toMatchObject({ state: 'stale', reason: 'hook-groups-updated', blocked: false, willApply: true });
    apply();
    const extended = read(project, 'claude');
    expect(modes(extended)).toEqual(ALL_MODES);
    expect(extended).toContain('  "permissions": { "allow": ["Bash(ls)"] },\n');
    expect(upgrade().asset).toMatchObject({ state: 'customized', willApply: false, blocked: false });

    const withoutStop = JSON.parse(extended);
    delete withoutStop.hooks.Stop;
    project.write(FILES.claude, JSON.stringify(withoutStop));
    expect(upgrade().asset).toMatchObject({ state: 'customized', willApply: false, blocked: false });

    // A reinstall wrote the groups itself: the older manifest must not make a conflict.
    fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
    project.write(FILES.claude, extended);
    expect(upgrade().asset).toMatchObject({ state: 'customized', willApply: false, blocked: false });
  });

  describe('a project that does not pin arkgate', () => {
    const OLD_PIN = 'arkgate@4.0.0 ';
    const pins = (text: string) => [...new Set(text.match(/arkgate@\d[^ "]*/g))];
    const manifestFile = (project: HookProject) => path.join(project.root, 'ark.managed.json');
    const hookEntry = (manifest: any, host: Host) => manifest.assets.find((asset: any) => asset.path === FILES[host]);
    const upgrade = (project: HookProject, host: Host) => {
      const plan = planManagedUpgrade(project.root, { tools: host });
      applyManagedUpgrade(project.root, plan, plan.planDigest);
      return plan.assets.find((asset: any) => asset.path === FILES[host]);
    };
    /** Installed by the older release, upgraded once, and then extended by the user. */
    const extended = (host: Host, edit: (text: string) => string = (text) => text) => {
      const project = hookProject();
      const old = oldHookFile(host, project.root).replace(/arkgate@\d\S* /g, OLD_PIN);
      expect(old).toContain(OLD_PIN);
      upgrade(project, host);
      const manifest = JSON.parse(fs.readFileSync(manifestFile(project), 'utf8'));
      const entry = hookEntry(manifest, host);
      entry.contentIdentity = `sha256:${'0'.repeat(64)}`;
      delete entry.hookModes;
      fs.writeFileSync(manifestFile(project), JSON.stringify(manifest));
      project.write(FILES[host], edit(old).replace('{\n', '{\n  "mine": { "x": 1 },\n'));
      return project;
    };

    it.each(HOSTS)('%s: an upgrade moves every Ark hook of a user-extended file to its version and format', (host) => {
      const project = extended(host);
      expect(upgrade(project, host)).toMatchObject({ state: 'stale', reason: 'hook-groups-updated', blocked: false });
      const text = read(project, host);
      expect(text).toContain('  "mine": { "x": 1 },\n');
      expect(modes(text)).toEqual(ALL_MODES);
      expect(pins(text)).toEqual(pins(TEMPLATES[host](project.root)));
      expect(pins(text)).toHaveLength(1);
      expect(text).toContain(`--session-context --format ${host} `);
      expect(upgrade(project, host)).toMatchObject({ state: 'customized', blocked: false, willApply: false });
    });

    it('moves a write gate with edited arguments to its version and keeps the arguments', () => {
      const project = extended('claude', (text) => text.replace('--hook-repair ', ''));
      upgrade(project, 'claude');
      expect(pins(read(project, 'claude'))).toEqual(pins(TEMPLATES.claude(project.root)));
      expect(read(project, 'claude')).not.toContain('--hook-repair');
    });

    it('does not record an upgrade while a launcher of the project starts the older version', () => {
      const project = extended('claude', (text) => text.replace('"npx -y', '"nice npx -y'));
      upgrade(project, 'claude');
      expect(read(project, 'claude')).toContain(`"nice npx -y -p ${OLD_PIN}`);
      const manifest = JSON.parse(fs.readFileSync(manifestFile(project), 'utf8'));
      expect(hookEntry(manifest, 'claude').contentIdentity).toBe(`sha256:${'0'.repeat(64)}`);
      const next = planManagedUpgrade(project.root, { tools: 'claude' });
      expect(next.assets.find((asset: any) => asset.path === FILES.claude)).toMatchObject({ state: 'conflicted', blocked: true });
    });

    it('does not add a removed group again when a later release changes the template', () => {
      const project = extended('claude');
      upgrade(project, 'claude');
      const withoutStop = JSON.parse(read(project, 'claude'));
      delete withoutStop.hooks.Stop;
      project.write(FILES.claude, `${JSON.stringify(withoutStop, null, 2)}\n`.replace(/arkgate@\d\S* /g, OLD_PIN));
      const manifest = JSON.parse(fs.readFileSync(manifestFile(project), 'utf8'));
      hookEntry(manifest, 'claude').contentIdentity = `sha256:${'0'.repeat(64)}`;
      fs.writeFileSync(manifestFile(project), JSON.stringify(manifest));
      upgrade(project, 'claude');
      expect(modes(read(project, 'claude'))).toEqual(['hook', 'session-context', 'shell-hook']);
      expect(pins(read(project, 'claude'))).not.toContain(OLD_PIN.trim());

      const doctor = run('ark-check.mjs', project, ['--doctor', '--all']).stdout;
      expect(doctor).toMatch(/Turn-end check \(Claude Code\): removed from .*--tools claude --force does/);
      expect(doctor).not.toMatch(/Suggestion: .*turn-end/);
      install(project, 'claude', ['--force']);
      expect(modes(read(project, 'claude'))).toEqual(ALL_MODES);
    });

    it('doctor says that the upgrade command is a preview', () => {
      const project = extended('claude');
      const doctor = run('ark-check.mjs', project, ['--doctor', '--all']).stdout;
      expect(doctor).toMatch(/Suggestion: .*upgrade shows a preview; the apply command that it prints adds the turn-end check/);
    });
  });

  it('a reinstall brings the Grok session hook to its format, and does not add one that was removed', () => {
    const project = hookProject();
    project.write('package.json', '{ "name": "x", "private": true }\n');
    project.write(FILES.grok, oldHookFile('grok', project.root));
    install(project, 'grok');
    expect(read(project, 'grok')).toContain('--session-context --format grok ');
    const noSession = JSON.parse(oldHookFile('grok', project.root));
    delete noSession.hooks.SessionStart;
    project.write(FILES.grok, JSON.stringify(noSession));
    install(project, 'grok');
    expect(modes(read(project, 'grok'))).toEqual(['hook', 'shell-hook', 'stop-hook']);
  });

  it('ark start tells a Codex user to trust the hooks', () => {
    const project = hookProject();
    project.write('package.json', '{ "name": "x", "private": true }\n');
    const started = run('ark.mjs', project, ['start', '--tools', 'codex', '--apply', '--yes', '--no-install']);
    expect(started.status, started.stderr).toBe(0);
    expect(started.stdout).toMatch(/open \/hooks and trust each Ark hook/);
  });

  it('doctor lists the check per host, and an older install is a suggestion, not a gap', () => {
    const project = hookProject();
    project.write('package.json', '{ "name": "x", "private": true }\n');
    install(project, 'claude');
    project.write(FILES.cursor, oldHookFile('cursor', project.root));
    const doctor = JSON.parse(run('ark-check.mjs', project, ['--doctor', '--json']).stdout);
    const { hosts } = doctor.doctor.writePath.inventory;
    expect(hosts.claude.turnEndCheck).toEqual({
      event: 'Stop',
      holdsTurn: 'documented',
      installed: true,
      evidence: [FILES.claude],
    });
    expect(hosts.cursor.turnEndCheck).toMatchObject({ installed: false, evidence: [] });
    expect(hosts.cursor.capabilities['hard-write']).toBe(true);

    const human = run('ark-check.mjs', project, ['--doctor', '--all']).stdout;
    expect(human).toMatch(/Turn-end check \(Claude Code\): \.claude\/settings\.json Stop/);
    expect(human).toMatch(/Turn-end check \(Cursor\): not installed/);
    expect(human).toMatch(/Suggestion: .*--install-agent-gates --tools cursor adds the turn-end check/);

    const gates = (text: string) => {
      project.write(FILES.claude, text);
      const result = run('ark-check.mjs', project, ['--require-gates', '--json']);
      return { status: result.status, missing: JSON.parse(result.stdout).gatesMissing };
    };
    const current = gates(read(project, 'claude'));
    expect(gates(oldHookFile('claude', project.root))).toEqual(current);
  });
});

describe('host matrix', () => {
  it('names the turn-end check apart from the write boundary', () => {
    for (const host of HOST_SUPPORT_HOSTS) {
      const profile = HOST_SUPPORT_MATRIX[host];
      expect(profile.operationCoverage.shell ?? false).toBe(false);
      expect(profile.hookOperations).not.toContain('Bash');
      expect(profile.shellHeuristic.complete).toBe(false);
    }
    expect(HOST_SUPPORT_MATRIX.grok.turnEndCheck).toEqual({ event: 'Stop', holdsTurn: 'ignored' });
    expect(Object.values(HOST_SUPPORT_MATRIX).map((profile) => profile.shellHeuristic.answer)).not.toContain('ask');
    expect(HOST_SUPPORT_MATRIX.codex.shellHeuristic.answer).toBe('advisory');
    expect(HOST_SUPPORT_MATRIX.opencode.turnEndCheck).toEqual({ event: null, holdsTurn: 'none' });
    expect(HOST_SUPPORT_MATRIX.fx.turnEndCheck).toEqual({ event: null, holdsTurn: 'none' });
    expect(HOST_SUPPORT_MATRIX.fx.capabilities['hard-write']).toBe(false);
  });

  it('docs/ai-gates.md shows the generated table', () => {
    const docs = fs.readFileSync('docs/ai-gates.md', 'utf8');
    const block = docs.match(/<!-- arkgate:turn-matrix:start -->\n([\s\S]*?)\n<!-- arkgate:turn-matrix:end -->/);
    expect(block?.[1]).toBe(renderHostTurnMatrixMarkdown());
    expect(block?.[1]).toMatch(/Grok Build.*\*\*No\*\* \(output ignored\)/);
  });
});
