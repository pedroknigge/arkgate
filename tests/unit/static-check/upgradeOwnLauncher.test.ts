/**
 * `ark upgrade` in a project that starts the Ark hooks with its own launcher. The upgrade keeps the
 * launcher, updates every other file in one command, and tells the truth about what stays.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addMissingArkHooks,
  arkHookModesInFile,
  hookLauncherProbes,
  mergeAntigravityArkHook,
  mergeClaudeStyleArkHooks,
  mergeCursorArkHook,
  removeClaudeStyleArkHooks,
} from '../../../bin/lib/hook-merge.mjs';
import { antigravityHooks, claudeSettings, codexHooks, cursorHooks, grokHooks } from '../../../bin/lib/hook-templates.mjs';
import { applyManagedUpgrade, managedContentIdentity, planManagedUpgrade } from '../../../bin/lib/managed-upgrade.mjs';
import { formatUpgradeWhatsNewSuggestions, buildUpgradeWhatsNewSuggestions } from '../../../bin/lib/upgrade-whats-new.mjs';
import { checkHookLaunchers, formatHookLaunchers } from '../../../bin/lib/upgrade-outcome.mjs';
import { HOSTS, type Host } from '../../helpers/hookProject';
import { pasteArk } from '../../helpers/pasteArk';

// Each case starts several CLI processes.
vi.setConfig({ testTimeout: 240_000 });

const REPO = process.cwd();
const ARK = path.join(REPO, 'bin/ark.mjs');
const ARK_CHECK = path.join(REPO, 'bin/ark-check.mjs');
const { version: VERSION } = JSON.parse(fs.readFileSync('package.json', 'utf8')) as { version: string };
const OLD = '4.10.1';
const RECORD = 'ark.managed.json';
const ALL_MODES = ['hook', 'session-context', 'shell-hook', 'stop-hook'];
const FILES: Record<Host, string> = {
  claude: '.claude/settings.json',
  codex: '.codex/hooks.json',
  cursor: '.cursor/hooks.json',
  grok: '.grok/hooks/ark-write-gate.json',
  antigravity: '.agents/hooks.json',
};
const TEMPLATES = { claude: claudeSettings, codex: codexHooks, cursor: cursorHooks, grok: grokHooks, antigravity: antigravityHooks };
/** Hosts of one project can start the launcher in different ways. */
const PREFIX: Record<Host, string> = {
  claude: 'node "$CLAUDE_PROJECT_DIR/tools/agent-hook.mjs" ',
  codex: 'node tools/agent-hook.mjs ',
  cursor: 'AGENT_HOST=cursor node ./tools/agent-hook.mjs ',
  grok: 'node tools/agent-hook.mjs ',
  // Antigravity starts a hook in the directory of its file.
  antigravity: 'cd .. && node tools/agent-hook.mjs ',
};
const OWN_RULES =
  '# Our rules\n\n## Ark Enforcement\n\n`ark.config.json` is authoritative. Do not bypass it. ' +
  'After each edit run `npx ark-check --root . --config ark.config.json --strict-config`.\n';
/** These hooks must not stop the work when they cannot start, so they do not use the launcher of the gate. */
const FAILS_OPEN = / --(?:shell|stop)-hook /;

/** Passes the hook to the installed package. It refuses a package version that it does not know. */
const launcher = (accepted: string) => `import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
fs.appendFileSync('launcher.log', process.argv.slice(2).join(' ') + '\\n');
const { version } = JSON.parse(fs.readFileSync('node_modules/arkgate/package.json', 'utf8'));
if (version !== '${accepted}') {
  console.error('agent-hook failed closed.\\n');
  console.error('agent-hook: expected arkgate ${accepted}, found ' + version);
  process.exit(1);
}
const run = spawnSync(process.execPath, ['node_modules/arkgate/bin/ark-mcp.mjs', ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(run.status ?? 1);
`;

const bases: string[] = [];
afterEach(() => {
  for (const base of bases.splice(0)) fs.rmSync(base, { recursive: true, force: true });
});

interface Project {
  base: string;
  root: string;
  env: NodeJS.ProcessEnv;
  file(relative: string): string;
  read(relative: string): string;
  write(relative: string, text: string): void;
  ark(...args: string[]): { status: number | null; stdout: string; stderr: string };
}

const commandsIn = (text: string) =>
  [...text.matchAll(/"command": ("(?:[^"\\]|\\.)*")/g)].map((match) => JSON.parse(match[1]) as string);
const modesIn = (text: string) => [...arkHookModesInFile(text)].sort();

/** The files of the project, without its packages, its launcher log and git. */
function snapshot(root: string, directory = ''): Record<string, string> {
  const files: Record<string, string> = {};
  for (const entry of fs.readdirSync(path.join(root, directory), { withFileTypes: true })) {
    const relative = path.join(directory, entry.name);
    if (['node_modules', 'launcher.log', '.git'].includes(relative)) continue;
    if (entry.isDirectory()) Object.assign(files, snapshot(root, relative));
    else files[relative] = fs.readFileSync(path.join(root, relative), 'utf8');
  }
  return files;
}

/**
 * A project that an older release installed for five hosts. Its hook files have only the groups of
 * that release, started by the launcher of the project; each skill and Ark block is of that release.
 */
function olderProject({ accepts = VERSION, installed = true } = {}): Project {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ark-launcher-')));
  bases.push(base);
  const root = path.join(base, 'project');
  const bin = path.join(base, 'bin');
  const home = path.join(base, 'home');
  for (const directory of [root, bin, home]) fs.mkdirSync(directory);
  const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, '.codex'), PATH: `${bin}:${process.env.PATH}` };
  const project: Project = {
    base,
    root,
    env,
    file: (relative) => path.join(root, relative),
    read: (relative) => fs.readFileSync(path.join(root, relative), 'utf8'),
    write(relative, text) {
      fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
      fs.writeFileSync(path.join(root, relative), text);
    },
    ark: (...args) => spawnSync(process.execPath, [ARK, ...args], { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }),
  };
  // Stands for the registry: `npm install` puts this repository in node_modules.
  fs.writeFileSync(
    path.join(bin, 'npm'),
    `#!/bin/sh\nif [ "$1" = view ]; then echo ${VERSION}; exit 0; fi\n` +
      `rm -rf node_modules/arkgate && ln -s "${REPO}" node_modules/arkgate\n`,
    { mode: 0o755 }
  );
  project.write('package.json', `${JSON.stringify({ name: 'fx', private: true, devDependencies: { arkgate: VERSION } }, null, 2)}\n`);
  project.write('package-lock.json', '{"lockfileVersion":3}\n');
  project.write('src/domain/a.ts', 'export const a = 1;\n');
  project.write(
    'ark.config.json',
    `${JSON.stringify({ include: ['src'], layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }], rules: [] })}\n`
  );
  project.write('tools/agent-hook.mjs', launcher(accepts));
  project.write('AGENTS.md', OWN_RULES);
  project.write('CLAUDE.md', '# Our assistant\n');
  fs.mkdirSync(project.file('node_modules'));
  fs.symlinkSync(REPO, project.file('node_modules/arkgate'));

  const plan = planManagedUpgrade(root, { tools: HOSTS.join(',') });
  applyManagedUpgrade(root, plan, plan.planDigest);
  const blocks = project.ark('agents-md', '--write', '--root', root);
  expect(blocks.status, blocks.stderr).toBe(0);

  const record = JSON.parse(project.read(RECORD));
  const entryOf = (relative: string) => record.assets.find((asset: { path: string }) => asset.path === relative);
  for (const host of HOSTS) {
    const file = JSON.parse(project.read(FILES[host]));
    const old = ['cursor', 'antigravity'].includes(host) ? / --hook / : / --(?:hook|session-context) /;
    const events = file.hooks ?? file;
    for (const [event, groups] of Object.entries(events)) {
      const kept = Array.isArray(groups) ? groups.filter((group) => old.test(JSON.stringify(group))) : groups;
      if (old.test(JSON.stringify(kept))) events[event] = kept;
      else delete events[event];
    }
    const own = JSON.stringify(PREFIX[host]).slice(0, -1);
    const text = JSON.stringify(file, null, 2)
      .replace(/("command": )"(?:[^"\\]|\\.)*?(?=--(?:hook|session-context) )/g, (_, key) => key + own)
      .replace(/ --format [a-z]+/g, '');
    project.write(FILES[host], `${text}\n`);
    entryOf(FILES[host]).contentIdentity = `sha256:${'0'.repeat(64)}`;
    delete entryOf(FILES[host]).hookModes;
  }
  for (const skill of skillsOf(project)) {
    const older = project.read(skill).replace(/\n$/, '\n\nA sentence of the older release.\n');
    project.write(skill, older);
    entryOf(skill).contentIdentity = managedContentIdentity(older, 'skill');
  }
  project.write(RECORD, `${JSON.stringify(record, null, 2)}\n`);
  for (const file of ['AGENTS.md', 'CLAUDE.md']) project.write(file, project.read(file).replaceAll(VERSION, OLD));
  if (!installed) {
    fs.rmSync(project.file('node_modules/arkgate'));
    project.write('node_modules/arkgate/package.json', JSON.stringify({ name: 'arkgate', version: OLD }));
  }
  return project;
}

const skillsOf = (project: Project) =>
  fs.readdirSync(project.file('.agents/skills')).map((name) => `.agents/skills/${name}/SKILL.md`);
const nextOf = (output: string) => /^Next: (?:.*? with: )?(.*)$/m.exec(output.trim().split('\n').at(-1) ?? '')?.[1] ?? '';

function expectUpgradedHooks(project: Project) {
  for (const host of HOSTS) {
    const text = project.read(FILES[host]);
    expect(modesIn(text), host).toEqual(ALL_MODES);
    const commands = commandsIn(text);
    expect(commands, host).toHaveLength(4);
    for (const command of commands) {
      expect(command.startsWith(PREFIX[host]), command).toBe(!FAILS_OPEN.test(command));
      if (!command.includes(' --hook ')) expect(command).toContain(`--format ${host} `);
    }
  }
}

describe('one `ark upgrade --apply` in a project with its own hook launcher', () => {
  it('updates the package and every file, keeps each launcher, and changes nothing the second time', () => {
    const project = olderProject({ installed: false });
    const result = project.ark('upgrade', '--apply');
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(result.stdout).toContain(`Package: arkgate ${OLD} -> ${VERSION}.`);
    expect(result.stdout).not.toMatch(/--no-install left|FAILED/);
    expectUpgradedHooks(project);
    for (const skill of skillsOf(project)) expect(project.read(skill)).not.toContain('older release');
    for (const [file, own] of [['AGENTS.md', OWN_RULES], ['CLAUDE.md', '# Our assistant\n']]) {
      for (const line of own.split('\n')) expect(project.read(file).split('\n')).toContain(line);
      expect(project.read(file)).toContain(`arkgateVersion=${VERSION} `);
      expect(project.read(file)).not.toContain(OLD);
    }
    for (const registration of ['.mcp.json', '.cursor/mcp.json']) {
      expect(fs.existsSync(project.file(registration)), registration).toBe(false);
    }

    const before = snapshot(project.root);
    const again = project.ark('upgrade', '--apply');
    expect(again.status, again.stdout + again.stderr).toBe(0);
    expect(again.stdout.trim().split('\n').at(-1)).toMatch(/^Nothing to apply/);
    expect(snapshot(project.root)).toEqual(before);
  });

  it('says 4 when a conflict needs a preview; the pasted command keeps the edit and writes the others', () => {
    const project = olderProject({ installed: false });
    const [edited, ...others] = skillsOf(project);
    fs.appendFileSync(project.file(edited), '\nOur own step.\n');
    project.write('AGENTS.md', project.read('AGENTS.md').replace('<!-- arkgate:agent-projection:end', 'Our own row.\n$&'));
    const instructions = project.read('AGENTS.md');
    const before = snapshot(project.root);

    const first = project.ark('upgrade', '--apply');
    expect(first.status, first.stdout + first.stderr).toBe(4);
    expect(first.stdout).toContain(`Package: arkgate ${OLD} -> ${VERSION}.`);
    expect(first.stdout).toContain('No project file is written yet');
    expect(snapshot(project.root)).toEqual(before);

    const applied = pasteArk(project.root, nextOf(first.stdout), project.env);
    expect(applied.status, applied.stdout + applied.stderr).toBe(0);
    expect(applied.stdout).toContain(`${edited} — `);
    expect(applied.stdout).toContain('AGENTS.md (Ark block) — ');
    expect(project.read(edited)).toContain('Our own step.');
    expect(project.read('AGENTS.md')).toBe(instructions);
    for (const skill of others) expect(project.read(skill)).not.toContain('older release');
    expect(project.read('CLAUDE.md')).toContain(`arkgateVersion=${VERSION} `);
    expectUpgradedHooks(project);

    const idle = project.ark('upgrade', '--apply');
    expect(idle.status, idle.stdout + idle.stderr).toBe(0);
    expect(idle.stdout).toContain(`${edited} — Your edits stay.`);
  });

  it('names a launcher that refuses the new version, with its exit code and first error line', () => {
    const project = olderProject({ accepts: OLD, installed: false });
    const result = project.ark('upgrade', '--apply');
    expect(result.stdout).toContain(`Hook command FAILED (exit 1): ${PREFIX.codex}--session-context`);
    expect(result.stdout).toContain(`  agent-hook: expected arkgate ${OLD}, found ${VERSION}`);
    expect(result.stdout).toMatch(/write gate of these hosts is off until you fix it: .*\.codex\/hooks\.json/);
    // The two hosts with the same command are one start.
    expect(result.stdout.match(/Hook command FAILED/g)).toHaveLength(4);
    expect(nextOf(result.stdout)).toMatch(/^fix the hook command/);
  });

  it('a preview and the doctor do not run the launcher', () => {
    const project = olderProject();
    expect(project.ark('upgrade', '--no-install').status).toBe(0);
    spawnSync(process.execPath, [ARK_CHECK, '--doctor', '--all', '--root', project.root], { cwd: project.root, env: project.env });
    expect(fs.existsSync(project.file('launcher.log'))).toBe(false);
  });
});

describe('printed upgrade commands', () => {
  it('one project has one digest, also through a symbolic link and from another directory', () => {
    const project = olderProject();
    const link = path.join(project.base, 'link');
    fs.symlinkSync(project.root, link);
    const digestAt = (root: string) =>
      (JSON.parse(project.ark('upgrade', '--no-install', '--json', '--root', root).stdout) as { planDigest: string }).planDigest;
    expect(digestAt(link)).toBe(digestAt(project.root));

    const preview = spawnSync(process.execPath, [ARK, 'upgrade', '--no-install', '--root', 'link'], {
      cwd: project.base, env: project.env, encoding: 'utf8',
    });
    const command = nextOf(preview.stdout);
    // A package runner finds the package only in the project directory.
    expect(command).toMatch(/^node \S*node_modules\/arkgate\/bin\/ark\.mjs upgrade /);
    const applied = pasteArk(project.base, command, project.env);
    expect(applied.status, applied.stdout + applied.stderr).toBe(0);
    expectUpgradedHooks(project);
  });

  it('the command after a digest mismatch is a preview', () => {
    const project = olderProject();
    const stale = project.ark('upgrade', '--no-install', '--apply', '--plan-digest', `sha256:${'1'.repeat(64)}`);
    expect(stale.status).toBe(1);
    const preview = pasteArk(project.root, nextOf(stale.stderr), project.env);
    expect(preview.status, preview.stderr).toBe(0);
    expect(preview.stdout).toContain('this preview changed no file');
  });

  it('a named hook file gets the generated arguments and keeps its launcher and user keys', () => {
    const project = olderProject();
    const settings = JSON.parse(project.read(FILES.claude));
    settings.permissions = { allow: ['Bash(ls)'] };
    project.write(FILES.claude, JSON.stringify(settings, null, 2).replace(' --hook-repair', ''));
    const preview = project.ark('upgrade', '--no-install', '--accept-path', FILES.claude);
    const applied = pasteArk(project.root, nextOf(preview.stdout), project.env);
    expect(applied.status, applied.stdout + applied.stderr).toBe(0);
    expect(JSON.parse(project.read(FILES.claude)).permissions).toEqual({ allow: ['Bash(ls)'] });
    expect(project.read(FILES.claude)).toContain('--hook --hook-repair ');
    expectUpgradedHooks(project);
  });
});

describe('Ark hook commands', () => {
  const template = claudeSettings(REPO);
  const args = '--hook --root . --config ark.config.json';
  const settings = (command: string) =>
    `${JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Write|Edit', hooks: [{ type: 'command', command }] }] } }, null, 2)}\n`;
  const upgraded = (command: string) => commandsIn(addMissingArkHooks(FILES.claude, settings(command), template, []) ?? '');
  const newest = commandsIn(template)[0].replace(/ --(?:hook|session-context) .*$/, '');

  it.each([
    'npx arkgate-mcp',
    'npx ark-mcp',
    'npx -y -p arkgate@4.0.0 arkgate-mcp',
    'npm exec -- arkgate-mcp',
    'pnpm exec arkgate-mcp',
    'pnpm --config.verify-deps-before-run=false exec arkgate-mcp',
    'yarn arkgate-mcp',
    'yarn --silent arkgate-mcp',
    'bunx arkgate-mcp',
    'node node_modules/arkgate/bin/ark-mcp.mjs',
    'node "$CLAUDE_PROJECT_DIR/node_modules/arkgate/bin/ark-mcp.mjs"',
    'node "${CLAUDE_PROJECT_DIR:-.}/node_modules/arkgate/bin/ark-mcp.mjs"',
  ])('a generated launcher moves to the newest one: %s', (prefix) => {
    const commands = upgraded(`${prefix} ${args}`);
    expect(commands).toContain(`${newest} ${args}`);
    for (const command of commands) expect(command.startsWith(`${newest} --`), command).toBe(true);
  });

  it.each([
    ['node tools/agent-hook.mjs ', ''],
    ["sh -c 'exec node tools/hook.mjs ", "'"],
    ['./tools/hook.sh claude -- ', ' || exit 2'],
    ['TRACE=1 npx arkgate-mcp ', ''],
    ['node ../shared/ark-mcp.mjs ', ''],
  ])('a launcher of the project stays byte for byte: %s … %s', (prefix, suffix) => {
    const commands = upgraded(prefix + args + suffix);
    expect(commands).toContain(prefix + args + suffix);
    expect(commands).toHaveLength(4);
    for (const command of commands) {
      if (FAILS_OPEN.test(command)) expect(commandsIn(template)).toContain(command);
      else expect(command.startsWith(`${prefix}--`) && command.endsWith(suffix), command).toBe(true);
    }
  });

  it('an edited command with a generated launcher moves too, and each edit stays', () => {
    const own = '--hook --our-flag --root . --config ark.config.json || exit 2';
    expect(upgraded(`npx -y -p arkgate@4.0.0 arkgate-mcp ${own}`)).toContain(`${newest} ${own}`);
  });

  it('a user hook with similar flags is not an Ark hook', () => {
    for (const command of ['node tools/lint.mjs --hook', 'my-tool --stop-hook --config my.config.json']) {
      expect(modesIn(settings(command))).toEqual([]);
    }
  });

  it('an install adds no second write gate next to a project launcher, and removal takes the hooks out', () => {
    const own = settings(`node tools/agent-hook.mjs ${args}`);
    const merged = mergeClaudeStyleArkHooks(own, template) ?? '';
    expect(commandsIn(merged)).toHaveLength(4);
    expect(commandsIn(merged)).toContain(`node tools/agent-hook.mjs ${args}`);
    expect(modesIn(removeClaudeStyleArkHooks(merged, template) ?? '{}')).toEqual([]);
  });

  it.each([
    ['--root=. --config=ark.config.json'],
    ['--root "$CLAUDE_PROJECT_DIR" --config "$CLAUDE_PROJECT_DIR/ark.config.json"'],
    ['--root ./ --config ./ark.config.json'],
    ['--config ark.config.json'],
  ])('a launcher with `%s` is the gate of this project: one gate, not two', (contract) => {
    const own = `node .hooks/hook.mjs --hook --hook-repair ${contract}`;
    const commands = commandsIn(mergeClaudeStyleArkHooks(settings(own), template) ?? '');
    expect(commands.filter((command) => command.includes(' --hook '))).toEqual([own]);
    expect(commands).toHaveLength(4);
    expect(upgraded(own)).toContain(own);
  });

  it('starts each distinct launcher one time, where and with the variables that its host gives', () => {
    const host = `node "$CLAUDE_PROJECT_DIR/tools/c.mjs" ${args}`;
    const files: Record<string, string> = {
      [FILES.claude]: settings(`node tools/a.mjs ${args}`).replace('"PreToolUse"', `"Stop": [{ "hooks": [{ "command": ${JSON.stringify(host.replace('--hook', '--stop-hook'))} }] }], "PreToolUse"`),
      [FILES.codex]: settings(`node tools/a.mjs ${args}`).replace('"PreToolUse"', `"Stop": [{ "hooks": [{ "command": ${JSON.stringify(host.replace('--hook', '--stop-hook'))} }] }], "PreToolUse"`),
      [FILES.antigravity]: settings(`node tools/a.mjs ${args.replace(/ (\S*config\.json)/, '=$1')}`).replace('--config=', '--config '),
      [FILES.grok]: settings(`node tools/b.mjs ${args}`).replace('"type"', '"failClosed": true, "type"'),
    };
    const probe = (name: string) => `node ${name} --session-context --root . --config ark.config.json`;
    const probes = hookLauncherProbes((file: string) => files[file] ?? null);
    expect(probes.map(({ command, directory, files: where }) => [command, directory, where])).toEqual([
      // Codex does not set the variable of Claude Code, so that text is another start there.
      [probe('"$CLAUDE_PROJECT_DIR/tools/c.mjs"'), '.', [FILES.claude]],
      [probe('tools/a.mjs'), '.', [FILES.claude, FILES.codex]],
      [probe('"$CLAUDE_PROJECT_DIR/tools/c.mjs"'), '.', [FILES.codex]],
      [probe('tools/b.mjs'), '.', [FILES.grok]],
      [probe('tools/a.mjs'), '.agents', [FILES.antigravity]],
    ]);
    expect(probes.map(({ gates }) => gates.map(({ denies }) => denies))).toEqual([[], ['exit-2', 'exit-2'], [], ['always'], ['never']]);
    expect(probes[2].variables).toEqual(['CODEX_PROJECT_DIR']);
  });
});

describe('Ark hooks that are not the gate of this project', () => {
  const user = 'node tools/license-check.mjs --hook --root .';
  const gateOf = (directory: string) =>
    `node .hooks/hook.mjs --hook --hook-repair --root ${directory} --config ${directory}/ark.config.json`;
  const MERGE = {
    claude: mergeClaudeStyleArkHooks,
    codex: mergeClaudeStyleArkHooks,
    grok: mergeClaudeStyleArkHooks,
    cursor: mergeCursorArkHook,
    antigravity: mergeAntigravityArkHook,
  };
  /** The generated file with more hooks in the group or the event of its write gate. */
  function withHooks(host: Host, commands: string[], { gate = true } = {}) {
    const file = JSON.parse(TEMPLATES[host](REPO));
    const events = host === 'antigravity' ? file['ark-write-gate'] : file.hooks;
    const groups = events.PreToolUse ?? events.preToolUse;
    const items = commands.map((command) =>
      host === 'cursor' ? { command, matcher: 'Write' } : { matcher: host === 'antigravity' ? 'write_file' : 'Write', hooks: [{ type: 'command', command }] }
    );
    groups.splice(0, gate ? 0 : 1, ...items);
    return JSON.stringify(file, null, 2);
  }
  const gateIn = (host: Host) => commandsIn(TEMPLATES[host](REPO)).find((command) => command.includes(' --hook '))!;

  it.each(HOSTS)('%s: an install, also a forced one, keeps the gate of each other package', (host) => {
    const own = [gateOf('packages/api'), gateOf('packages/web')];
    for (const options of [undefined, { resetArgs: true }]) {
      for (const gate of [true, false]) {
        const merged = MERGE[host](withHooks(host, own, { gate }), TEMPLATES[host](REPO), options)!;
        const gates = commandsIn(merged).filter((command) => command.includes(' --hook '));
        expect(gates.slice(0, 2)).toEqual(own);
        // And one gate for the project itself.
        expect(gates).toHaveLength(3);
        expect(gates[2]).toContain('--root . ');
        expect(MERGE[host](merged, TEMPLATES[host](REPO), options)).toBe(merged);
      }
    }
  });

  it.each(HOSTS)('%s: a user hook with `--hook --root .` is not the gate and starts no Ark hook', (host) => {
    const text = withHooks(host, [user]);
    const template = TEMPLATES[host](REPO);
    const older = text
      .replace(/(--session-context|--stop-hook|--shell-hook)/g, '--not-ark$1')
      .replace(/"ark-(session-context|shell-check|turn-end-check)"/g, '"own-$1"');
    for (const next of [MERGE[host](text, template), MERGE[host](text, template, { resetArgs: true }), addMissingArkHooks(FILES[host], older, template, [])]) {
      const commands = commandsIn(next!);
      expect(commands.filter((command) => command.includes('license-check'))).toEqual([user]);
      expect(commands).toContain(gateIn(host));
      expect(modesIn(next!)).toEqual(ALL_MODES);
    }
    // Without an Ark gate in the file, the install writes one.
    const alone = MERGE[host](withHooks(host, [user], { gate: false }), template)!;
    expect(commandsIn(alone)).toEqual(expect.arrayContaining([user, gateIn(host)]));
  });

  it('a gate that watches another tool stays', () => {
    const other = gateIn('claude');
    const file = JSON.parse(claudeSettings(REPO));
    file.hooks.PreToolUse.push({ matcher: 'mcp__files__write', hooks: [{ type: 'command', command: other }] });
    const merged = JSON.parse(mergeClaudeStyleArkHooks(JSON.stringify(file), claudeSettings(REPO))!);
    expect(merged.hooks.PreToolUse.map((group: { matcher: string }) => group.matcher)).toContain('mcp__files__write');
  });
});

describe('a host file that Ark cannot read', () => {
  const file = FILES.claude;
  const text = (project: Project) => project.read(file).replace('{\n', '{\n  "permissions": { "allow": ["Bash(ls)"] },\n');

  it('a byte order mark stays, and the hooks are updated', () => {
    const project = olderProject();
    project.write(file, `\uFEFF${text(project)}`);
    const plan = planManagedUpgrade(project.root);
    expect(plan.assets.find((asset: { path: string }) => asset.path === file)).toMatchObject({ reason: 'hook-groups-updated' });
    applyManagedUpgrade(project.root, plan, plan.planDigest);
    expect(project.read(file).startsWith('\uFEFF{\n  "permissions": { "allow": ["Bash(ls)"] },\n')).toBe(true);
    expect(modesIn(project.read(file))).toEqual(ALL_MODES);
  });

  it('a comment is named, and no option replaces the user content', () => {
    const project = olderProject();
    const commented = text(project).replace('{\n', '{\n  // project hooks\n');
    project.write(file, commented);
    const plan = planManagedUpgrade(project.root, { acceptConflicts: true });
    const asset = plan.assets.find((item: { path: string }) => item.path === file);
    expect(asset).toMatchObject({ state: 'customized', willApply: false, unreadable: true });
    expect(asset.reason).toContain('a comment at line 2');
    expect(asset.nextCommand).toBeUndefined();
    const preview = project.ark('upgrade', '--no-install');
    expect(preview.stdout).toContain(`${file} — Ark cannot update this file, because it is not JSON: a comment at line 2.`);
    expect(preview.stdout).not.toMatch(/--accept-path \S*settings\.json/);
    const accepted = project.ark('upgrade', '--no-install', '--json', '--accept-path', file);
    expect(accepted.status).toBe(2);
    expect(JSON.parse(accepted.stdout)).toMatchObject({ outcome: 'error', applied: false, error: expect.stringContaining('comment at line 2') });
    expect(project.read(file)).toBe(commented);
  });
});

describe('results that a script reads', () => {
  it('a launcher that refuses the version gives 5 and the next action, also when nothing is left to write', () => {
    const project = olderProject({ accepts: OLD });
    // Node prints its own source line before the error.
    project.write('tools/agent-hook.mjs', `throw new Error('expected arkgate ${OLD}');\n`);
    const plan = JSON.parse(project.ark('upgrade', '--no-install', '--json').stdout) as { planDigest: string };
    const applied = project.ark('upgrade', '--no-install', '--apply', '--plan-digest', plan.planDigest, '--json');
    expect(applied.status, applied.stderr).toBe(5);
    const body = JSON.parse(applied.stdout);
    expect(body).toMatchObject({ applied: true, outcome: 'applied-hook-failed' });
    const failed = body.hookLaunchers.filter((launcher: { ok: boolean }) => !launcher.ok);
    expect(failed.map((launcher: { error: string }) => launcher.error)).toEqual(
      failed.map(() => `Error: expected arkgate ${OLD}`)
    );
    // Cursor and Grok have `failClosed` on the gate: they deny the write.
    const list = (key: string) => failed.flatMap((launcher: Record<string, string[]>) => launcher[key]).sort();
    expect(list('writeGateOff')).toEqual([FILES.antigravity, FILES.claude, FILES.codex].sort());
    expect(list('writesDenied')).toEqual([FILES.cursor, FILES.grok].sort());

    const idle = project.ark('upgrade', '--no-install', '--apply');
    expect(idle.status, idle.stdout).toBe(5);
    expect(idle.stdout).toContain('Nothing to apply');
    expect(nextOf(idle.stdout)).toMatch(/^fix the hook command above/);
  });

  it('a contract that does not parse is not a failure of the hook command', () => {
    const project = olderProject();
    project.write('ark.config.json', '{\n');
    const lines = formatHookLaunchers(checkHookLaunchers(project.root));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^The Ark contract cannot be read\. Failed to parse .*ark\.config\.json/);
    expect(lines[1]).toMatch(/^ {2}These hosts deny each write until you fix the contract: /);
    for (const host of HOSTS) expect(lines[1]).toContain(FILES[host]);
  });

  it('only a deleted file waits: the others are written, and the result is 2', () => {
    const project = olderProject({ installed: false });
    const [deleted, other] = skillsOf(project);
    fs.rmSync(project.file(deleted));
    const result = project.ark('upgrade', '--apply');
    expect(result.status, result.stdout + result.stderr).toBe(2);
    expect(result.stdout).not.toContain('No project file is written yet');
    expect(fs.existsSync(project.file(deleted))).toBe(false);
    expect(project.read(other)).not.toContain('older release');
    expect(nextOf(result.stdout)).toContain(`--accept-path ${deleted}`);
  });

  it('an apply that cannot write says so in JSON, and a killed one leaves no temporary file', () => {
    const project = olderProject();
    const { planDigest } = JSON.parse(project.ark('upgrade', '--no-install', '--json').stdout) as { planDigest: string };
    const before = snapshot(project.root);
    const apply = () => project.ark('upgrade', '--no-install', '--apply', '--plan-digest', planDigest, '--json');
    fs.chmodSync(project.file('.grok/hooks'), 0o555);
    try {
      const refused = apply();
      expect(refused.status).toBe(1);
      expect(JSON.parse(refused.stdout)).toMatchObject({
        outcome: 'error', applied: false, error: expect.stringContaining('EACCES'), nextCommand: expect.stringContaining('upgrade'),
      });
      expect(refused.stderr).toContain('No project file was changed.');
    } finally {
      fs.chmodSync(project.file('.grok/hooks'), 0o755);
    }
    expect(snapshot(project.root)).toEqual(before);

    const dead = spawnSync(process.execPath, ['-e', '']).pid;
    const leftovers = [`.agents/hooks.json.arkgate-${dead}-1.tmp`, `ark.managed.json.arkgate-${dead}-9.tmp`];
    const kept = [`.agents/hooks.json.arkgate-${process.pid}-1.tmp`, `.agents/mine.arkgate-${dead}-1.tmp`];
    for (const name of [...leftovers, ...kept]) project.write(name, 'x');
    expect(apply().status).toBe(0);
    for (const name of leftovers) expect(fs.existsSync(project.file(name)), name).toBe(false);
    for (const name of kept) expect(fs.existsSync(project.file(name)), name).toBe(true);
  });
});

describe('upgrade suggestions', () => {
  it('lists the items that are new since the previous version, and counts the others', () => {
    const whatsNew = buildUpgradeWhatsNewSuggestions();
    const all = formatUpgradeWhatsNewSuggestions(whatsNew);
    const news = formatUpgradeWhatsNewSuggestions(whatsNew, { since: '4.10.2', all: false });
    expect(news.length).toBeLessThan(all.length / 2);
    expect(news.join('\n')).toContain('Turn-end check');
    expect(news.at(-1)).toMatch(/older suggestion\(s\): add --verbose or --json/);
  });
});
