/**
 * An ark-check whose analysis covers zero files must REFUSE, not pass.
 *
 * A green verdict over an empty file set certifies nothing: every rule is
 * vacuously satisfied. An explicit `--config` path is a file: the run checks
 * `--root` (#352). A copy of the contract outside that tree still has to
 * describe `--root`. When it matches nothing there, the refusal names `--root`.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  EMPTY_ANALYSIS_RULE_ID,
  classifiedCountFromFiles,
  emptyAnalysisRefusal,
} from '../../../bin/lib/analysis-completeness.mjs';

const repoRoot = path.resolve('.');
const arkCheck = path.join(repoRoot, 'bin/ark-check.mjs');
const temps: string[] = [];

function mk(prefix = 'ark-empty-analysis-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of temps.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

function run(args: string[], cwd: string) {
  return spawnSync(process.execPath, [arkCheck, ...args], {
    encoding: 'utf8',
    cwd,
    env: { ...process.env, NO_COLOR: '1', ARK_NO_OPEN_REPORT: '1' },
  });
}

const MOVED_MESSAGE =
  'Analysis covered 0 files: 0 source file(s) exist under /tmp/probe, which is not the /repo ' +
  'this run was asked for — the contract at /tmp/probe/ark.config.json lives outside it. Every ' +
  'rule is vacuously satisfied on an empty set, so a pass here would certify nothing.';

const MOVED_NEXT_ACTION =
  'This run analyzed /tmp/probe, not the /repo you asked for: the contract at ' +
  '/tmp/probe/ark.config.json lives outside /repo, and ark-check adopted the directory holding ' +
  'it as the project root. Pass a contract inside the tree you want checked. ' +
  '`npx arkgate-check --root . --plan` and `--coverage` report the empty scope without ' +
  'refusing, and `--adopt-contract --write` proposes an include that matches this tree.';

const MISMATCH_MESSAGE =
  'Analysis covered 0 files: 12 source file(s) exist under /repo and none of them matched the ' +
  'include and layer patterns in /repo/ark.config.json. Every rule is vacuously satisfied on an ' +
  'empty set, so a pass here would certify nothing.';

const MISMATCH_NEXT_ACTION =
  'Point --root at the tree the contract describes (this run analyzed /repo), or fix the ' +
  'include / exclude / layer patterns in /repo/ark.config.json so they match real files. ' +
  '`npx arkgate-check --root . --plan` and `--coverage` report the empty scope without ' +
  'refusing, and `--adopt-contract --write` proposes an include that matches this tree.';

describe('emptyAnalysisRefusal (pure)', () => {
  it('is silent when the analysis covered at least one file', () => {
    expect(
      emptyAnalysisRefusal({
        governedFileCount: 1,
        classifiedFileCount: 1,
        ungovernedSourceCount: 40,
        root: '/repo',
        configPath: '/repo/ark.config.json',
      })
    ).toBe(null);
    // Partial unclassified is a warning, not this refusal.
    expect(
      emptyAnalysisRefusal({
        governedFileCount: 4,
        classifiedFileCount: 3,
        root: '/repo',
        configPath: '/repo/ark.config.json',
      })
    ).toBe(null);
    expect(
      emptyAnalysisRefusal({
        governedFileCount: -1,
        ungovernedSourceCount: 40,
        root: '/repo',
        configPath: '/repo/ark.config.json',
      })
    ).toBe(null);
    // A non-numeric count is not evidence of an empty analysis.
    expect(emptyAnalysisRefusal({ ungovernedSourceCount: 40, root: '/repo' })).toBe(null);
  });

  it('is silent on a greenfield root the caller asked for (no source to govern)', () => {
    expect(
      emptyAnalysisRefusal({
        governedFileCount: 0,
        ungovernedSourceCount: 0,
        root: '/repo',
        requestedRoot: '/repo',
        configPath: '/repo/ark.config.json',
      })
    ).toBe(null);
  });

  it('is silent when the root was not actually moved away from the one asked for', () => {
    const base = {
      governedFileCount: 0,
      ungovernedSourceCount: 0,
      root: '/repo',
      configPath: '/repo/ark.config.json',
    };
    // Walk-up flag absent: a different requestedRoot alone does not move the root.
    expect(emptyAnalysisRefusal({ ...base, requestedRoot: '/elsewhere' })).toBe(null);
    // Walk-up flag set but the walk landed on the requested root.
    expect(
      emptyAnalysisRefusal({ ...base, requestedRoot: '/repo', configWalkedUp: true })
    ).toBe(null);
    // Walk-up flag set with no requested root recorded: nothing to compare.
    expect(emptyAnalysisRefusal({ ...base, requestedRoot: '', configWalkedUp: true })).toBe(null);
    expect(
      emptyAnalysisRefusal({
        governedFileCount: 0,
        ungovernedSourceCount: 0,
        root: '/repo',
        configPath: '/repo/ark.config.json',
        configWalkedUp: true,
      })
    ).toBe(null);
  });

  it('refuses a contract that governs none of the source under the root it was asked for', () => {
    const refusal = emptyAnalysisRefusal({
      governedFileCount: 0,
      ungovernedSourceCount: 12,
      root: '/repo',
      requestedRoot: '/repo',
      configPath: '/repo/ark.config.json',
    });
    expect(refusal?.ruleId).toBe(EMPTY_ANALYSIS_RULE_ID);
    // Whole message, not a fragment: every clause is load-bearing.
    expect(refusal?.message).toBe(MISMATCH_MESSAGE);
    expect(refusal?.nextAction).toBe(MISMATCH_NEXT_ACTION);
  });

  it('refuses a root moved away from the one asked for, even with no source there', () => {
    const refusal = emptyAnalysisRefusal({
      governedFileCount: 0,
      ungovernedSourceCount: 0,
      root: '/tmp/probe',
      requestedRoot: '/repo',
      configPath: '/tmp/probe/ark.config.json',
      configWalkedUp: true,
    });
    expect(refusal?.ruleId).toBe(EMPTY_ANALYSIS_RULE_ID);
    expect(refusal?.message).toBe(MOVED_MESSAGE);
    expect(refusal?.nextAction).toBe(MOVED_NEXT_ACTION);
  });

  it('says "at least N" only when the probe stopped at its cap', () => {
    const base = {
      governedFileCount: 0,
      root: '/repo',
      requestedRoot: '/repo',
      configPath: '/repo/ark.config.json',
    };
    const under = emptyAnalysisRefusal({ ...base, ungovernedSourceCount: 199, ungovernedSourceCap: 200 });
    expect(under?.message).toContain('199 source file(s) exist');
    expect(under?.message).not.toContain('at least');

    const atCap = emptyAnalysisRefusal({ ...base, ungovernedSourceCount: 200, ungovernedSourceCap: 200 });
    expect(atCap?.message).toContain('at least 200 source file(s) exist');

    // No cap declared: the count is a census, never hedged.
    const noCap = emptyAnalysisRefusal({ ...base, ungovernedSourceCount: 200 });
    expect(noCap?.message).toContain('200 source file(s) exist');
    expect(noCap?.message).not.toContain('at least');
  });

  it('renders empty paths rather than "undefined" when the caller omits them', () => {
    const refusal = emptyAnalysisRefusal({ governedFileCount: 0, ungovernedSourceCount: 3 });
    expect(refusal?.message).toBe(
      'Analysis covered 0 files: 3 source file(s) exist under  and none of them matched the ' +
        'include and layer patterns in . Every rule is vacuously satisfied on an empty set, so a ' +
        'pass here would certify nothing.'
    );
  });

  it('refuses when include matched files but no layer classified them', () => {
    const refusal = emptyAnalysisRefusal({
      governedFileCount: 3,
      classifiedFileCount: 0,
      ungovernedSourceCount: 3,
      root: '/repo',
      configPath: '/repo/ark.config.json',
    });
    expect(refusal?.ruleId).toBe(EMPTY_ANALYSIS_RULE_ID);
    expect(refusal?.message).toBe(
      'Analysis covered 0 files: 3 included file(s) exist under /repo but none matched a ' +
        'layer pattern in /repo/ark.config.json. Every rule is vacuously satisfied on an empty ' +
        'set, so a pass here would certify nothing.'
    );
    expect(refusal?.nextAction).toContain('/ark-place');
    expect(refusal?.nextAction).toContain('--coverage');
  });

  it('classifiedCountFromFiles is silent when no layers are declared', () => {
    expect(
      classifiedCountFromFiles(['/repo/src/a.ts'], [], () => 'DomainModel', '/repo')
    ).toBe(undefined);
    expect(
      classifiedCountFromFiles(['/repo/src/a.ts'], [{ name: 'DomainModel' }], () => 'DomainModel', '/repo')
    ).toBe(1);
  });

  it('omitted classifiedFileCount keeps the historical include-only meaning', () => {
    expect(
      emptyAnalysisRefusal({
        governedFileCount: 2,
        ungovernedSourceCount: 10,
        root: '/repo',
        configPath: '/repo/ark.config.json',
      })
    ).toBe(null);
  });

  it('treats a missing argument, null classified count, and non-finite classified as omitted', () => {
    expect(emptyAnalysisRefusal()).toBe(null);
    expect(
      emptyAnalysisRefusal({
        governedFileCount: 2,
        classifiedFileCount: null,
        root: '/repo',
        configPath: '/repo/ark.config.json',
      })
    ).toBe(null);
    expect(
      emptyAnalysisRefusal({
        governedFileCount: 2,
        classifiedFileCount: Number.NaN,
        root: '/repo',
        configPath: '/repo/ark.config.json',
      })
    ).toBe(null);
    expect(
      emptyAnalysisRefusal({
        governedFileCount: 2,
        classifiedFileCount: Number.POSITIVE_INFINITY,
        root: '/repo',
        configPath: '/repo/ark.config.json',
      })
    ).toBe(null);
    // Non-finite included must not fall through into the classified-zero refuse.
    expect(
      emptyAnalysisRefusal({
        governedFileCount: Number.POSITIVE_INFINITY,
        classifiedFileCount: 0,
        root: '/repo',
        configPath: '/repo/ark.config.json',
      })
    ).toBe(null);
  });

  it('renders empty paths on the classified-zero refuse when root and config are omitted', () => {
    const refusal = emptyAnalysisRefusal({ governedFileCount: 3, classifiedFileCount: 0 });
    expect(refusal?.ruleId).toBe(EMPTY_ANALYSIS_RULE_ID);
    expect(refusal?.message).toBe(
      'Analysis covered 0 files: 3 included file(s) exist under  but none matched a ' +
        'layer pattern in . Every rule is vacuously satisfied on an empty set, so a ' +
        'pass here would certify nothing.'
    );
    expect(refusal?.nextAction).toBe(
      'Extend layer patterns or narrow include in  so every included file has a ' +
        'layer. `npx arkgate-check --root . --coverage` lists unclassified files, and `/ark-place` ' +
        'picks a folder. `--plan` and `--doctor` report this without refusing.'
    );
  });

  it('clamps a negative ungoverned count so a moved root still refuses with zero', () => {
    const refusal = emptyAnalysisRefusal({
      governedFileCount: 0,
      ungovernedSourceCount: -5,
      ungovernedSourceCap: -2,
      root: '/tmp/probe',
      requestedRoot: '/repo',
      configPath: '/tmp/probe/ark.config.json',
      configWalkedUp: true,
    });
    expect(refusal?.ruleId).toBe(EMPTY_ANALYSIS_RULE_ID);
    expect(refusal?.message).toBe(MOVED_MESSAGE);
    expect(refusal?.nextAction).toBe(MOVED_NEXT_ACTION);
  });

  it('keeps the classified-zero nextAction load-bearing (exact sentence)', () => {
    const refusal = emptyAnalysisRefusal({
      governedFileCount: 3,
      classifiedFileCount: 0,
      root: '/repo',
      configPath: '/repo/ark.config.json',
    });
    expect(refusal?.nextAction).toBe(
      'Extend layer patterns or narrow include in /repo/ark.config.json so every included file has a ' +
        'layer. `npx arkgate-check --root . --coverage` lists unclassified files, and `/ark-place` ' +
        'picks a folder. `--plan` and `--doctor` report this without refusing.'
    );
  });

  it('reports zero rather than a missing count when the caller passes no numbers or paths', () => {
    const refusal = emptyAnalysisRefusal({
      governedFileCount: 0,
      root: '',
      requestedRoot: '/repo',
      configWalkedUp: true,
    });
    expect(refusal?.message).toBe(
      'Analysis covered 0 files: 0 source file(s) exist under , which is not the /repo this run ' +
        'was asked for — the contract at  lives outside it. Every rule is vacuously satisfied on ' +
        'an empty set, so a pass here would certify nothing.'
    );
  });
});

describe('ark-check refuses an empty analysis', () => {
  /** Contract governs src/ (empty); the tree's real source lives in app/. */
  function scopeMismatchRepo(extra: Record<string, unknown> = {}): string {
    const root = mk();
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.mkdirSync(path.join(root, 'app'), { recursive: true });
    fs.writeFileSync(path.join(root, 'app', 'thing.ts'), 'export const thing = 1;\n');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        schemaVersion: '1.0',
        include: ['src'],
        layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }],
        rules: [],
        ...extra,
      })
    );
    return root;
  }

  it('exits 1 instead of printing a closing green when no file is governed', () => {
    const root = scopeMismatchRepo();
    const res = run(['--root', root, '--config', 'ark.config.json'], root);
    const out = `${res.stdout || ''}${res.stderr || ''}`;
    expect(res.status, out).toBe(1);
    expect(out).toContain(EMPTY_ANALYSIS_RULE_ID);
    expect(out).not.toMatch(/Ark check passed/);
  });

  it('--json reports ok:false with the empty-analysis ruleId and its next action', () => {
    const root = scopeMismatchRepo();
    const res = run(['--root', root, '--config', 'ark.config.json', '--json'], root);
    const stdout = res.stdout || '';
    const start = stdout.indexOf('{');
    expect(start, stdout.slice(0, 400)).toBeGreaterThanOrEqual(0);
    const payload = JSON.parse(stdout.slice(start));
    expect(payload.ok).toBe(false);
    expect(payload.error).toBe(EMPTY_ANALYSIS_RULE_ID);
    expect(payload.completeness).toBe('unavailable');
    expect(String(payload.message)).toContain('Analysis covered 0 files');
    expect(String(payload.nextAction)).toContain('--plan');
  });

  it('an exclude that swallows the tree cannot buy a green (the probe ignores exclude)', () => {
    // The contract under suspicion must not get to answer the question about itself:
    // `exclude: ["**"]` used to make the tree read as greenfield and pass.
    const root = mk();
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'export const a = 1;\n');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        schemaVersion: '1.0',
        include: ['src'],
        exclude: ['**'],
        layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }],
        rules: [],
      })
    );
    const res = run(['--root', root, '--config', 'ark.config.json'], root);
    const out = `${res.stdout || ''}${res.stderr || ''}`;
    expect(res.status, out.slice(-600)).toBe(1);
    expect(out).toContain(EMPTY_ANALYSIS_RULE_ID);
  });

  it.each(['--plan', '--coverage', '--doctor'])(
    'report mode %s diagnoses an empty scope instead of refusing',
    (mode) => {
      const root = scopeMismatchRepo();
      const res = run(['--root', root, '--config', 'ark.config.json', mode], root);
      const out = `${res.stdout || ''}${res.stderr || ''}`;
      expect(res.status, out.slice(-600)).toBe(0);
      expect(out).not.toContain(EMPTY_ANALYSIS_RULE_ID);
    }
  );

  it('a greenfield root is not refused: --init lands a contract before the code', () => {
    const root = mk();
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"x"}\n');
    fs.writeFileSync(path.join(root, 'README.md'), '# x\n');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        schemaVersion: '1.0',
        include: ['src'],
        layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }],
        rules: [],
      })
    );
    const res = run(['--root', root, '--config', 'ark.config.json'], root);
    const out = `${res.stdout || ''}${res.stderr || ''}`;
    expect(out).not.toContain(EMPTY_ANALYSIS_RULE_ID);
    expect(res.status, out.slice(-600)).toBe(0);
  });

  it('a repo whose only TS is tooling config is greenfield, not a mismatch', () => {
    // Polyglot / TS-less repos: vite.config.ts is not the product source a contract governs.
    const root = mk();
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'vite.config.ts'), 'export default {};\n');
    fs.writeFileSync(path.join(root, 'eslint.config.js'), 'module.exports = {};\n');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        schemaVersion: '1.0',
        include: ['src'],
        layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }],
        rules: [],
      })
    );
    const res = run(['--root', root, '--config', 'ark.config.json'], root);
    const out = `${res.stdout || ''}${res.stderr || ''}`;
    expect(out).not.toContain(EMPTY_ANALYSIS_RULE_ID);
    expect(res.status, out.slice(-600)).toBe(0);
  });

  it('strict refuses an outside config on a main checkout', () => {
    // The arkgate checkout's own branch cannot host this case: on a feature
    // branch a base ref is discovered and the refusal already runs. A trunk
    // with origin/main pointing at itself discovers nothing.
    const root = mk('ark-trunk-strict-');
    const outside = mk('ark-trunk-strict-out-');
    fs.mkdirSync(path.join(root, 'src', 'domain'), { recursive: true });
    fs.mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'domain', 'order.ts'), 'export const order = 1;\n');
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"trunk","private":true}\n');
    const config = {
      schemaVersion: '1.0',
      include: ['src'],
      layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }],
      rules: [],
    };
    fs.writeFileSync(path.join(root, 'ark.config.json'), `${JSON.stringify(config)}\n`);
    fs.writeFileSync(
      path.join(root, 'AGENTS.md'),
      '# ArkGate Enforcement\n\nark.config.json is authoritative.\nark-check --strict\n'
    );
    fs.writeFileSync(
      path.join(root, '.github', 'workflows', 'ark.yml'),
      'name: ark\non: [push]\njobs:\n  ark:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx arkgate-check --strict\n'
    );
    fs.writeFileSync(
      path.join(root, '.mcp.json'),
      '{"mcpServers":{"ark":{"command":"npx","args":["arkgate-mcp","--root",".","--config","ark.config.json"]}}}\n'
    );
    const git = (args: string[]) => {
      const result = spawnSync('git', ['-C', root, ...args], {
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'ArkGate Test',
          GIT_AUTHOR_EMAIL: 'arkgate@example.test',
          GIT_COMMITTER_NAME: 'ArkGate Test',
          GIT_COMMITTER_EMAIL: 'arkgate@example.test',
        },
      });
      if (result.status !== 0) throw new Error(result.stderr || result.stdout);
    };
    git(['init', '-b', 'main']);
    git(['add', '-A']);
    git(['commit', '-m', 'base']);
    git(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    git(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
    const configCopy = path.join(outside, 'probe.config.json');
    fs.copyFileSync(path.join(root, 'ark.config.json'), configCopy);

    const local = run(
      ['--root', root, '--config', 'ark.config.json', '--strict', '--json', '--no-cache'],
      root
    );
    const localOut = `${local.stdout || ''}${local.stderr || ''}`;
    expect(local.status, localOut.slice(-800)).toBe(0);

    const copied = run(
      ['--root', root, '--config', configCopy, '--strict', '--json', '--no-cache'],
      root
    );
    const copiedOut = `${copied.stdout || ''}${copied.stderr || ''}`;
    expect(copied.status, copiedOut.slice(-800)).toBe(2);
    expect(copiedOut).toMatch(/Policy config must be inside the Git repository/);
    expect(copiedOut).not.toContain(EMPTY_ANALYSIS_RULE_ID);
    expect(copiedOut).not.toMatch(/Ark gates are not installed/);
    expect(copiedOut).not.toMatch(/Ark check passed/);
  });

  it('a config copy outside --root checks --root (#352)', () => {
    const outside = mk();
    const configCopy = path.join(outside, 'probe.config.json');
    fs.copyFileSync(path.join(repoRoot, 'ark.config.json'), configCopy);
    const verdict = (stdout: string) => {
      const payload = JSON.parse(stdout) as { ok?: boolean; valid?: boolean; violations?: unknown[] };
      return {
        ok: payload.ok === true,
        valid: payload.valid === true,
        violations: payload.violations?.length ?? 0,
      };
    };

    const local = run(
      ['--root', repoRoot, '--config', 'ark.config.json', '--json', '--no-cache'],
      repoRoot
    );
    const copied = run(
      ['--root', repoRoot, '--config', configCopy, '--json', '--no-cache'],
      repoRoot
    );
    const copiedOut = `${copied.stdout || ''}${copied.stderr || ''}`;
    expect(copied.status, copiedOut.slice(-800)).toBe(local.status);
    expect(verdict(copied.stdout || '')).toEqual(verdict(local.stdout || ''));
    expect(copiedOut).not.toContain(EMPTY_ANALYSIS_RULE_ID);
    expect(copiedOut).not.toContain(outside);
    expect(copiedOut).not.toMatch(/adopted the directory holding/);

    // --strict reads a Git predecessor. On the trunk no base ref is discovered,
    // and the config copy is still outside the repository, so the run refuses
    // before it can certify that file.
    // The project is its own repository: a mutation run holds this tree in a subfolder of Git.
    const project = mk();
    spawnSync(process.execPath, [
      path.join(repoRoot, 'bin/ark.mjs'), 'start', '--root', project,
      '--apply', '--yes', '--no-install', '--preset', 'hexagonal', '--tools', 'claude',
    ]);
    const git = (...args: string[]) => spawnSync('git', ['-C', project, ...args]);
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'start');
    const projectCopy = path.join(outside, 'project.config.json');
    fs.copyFileSync(path.join(project, 'ark.config.json'), projectCopy);
    const strict = run(
      ['--root', project, '--config', projectCopy, '--strict', '--json', '--no-cache'],
      project
    );
    const strictOut = `${strict.stdout || ''}${strict.stderr || ''}`;
    expect(strict.status, strictOut.slice(-800)).toBe(2);
    expect(strictOut).toMatch(/Policy config must be inside the Git repository/);
    expect(strictOut).not.toContain(EMPTY_ANALYSIS_RULE_ID);
    expect(strictOut).not.toMatch(/Ark gates are not installed/);
    expect(strictOut).not.toMatch(/Ark check passed/);
  });

  it('an outside config that matches nothing in --root refuses that root', () => {
    const outside = mk();
    const root = mk();
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'export const a = 1;\n');
    const configPath = path.join(outside, 'ark.config.json');
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        schemaVersion: '1.0',
        include: ['lib'],
        layers: [{ name: 'DomainModel', patterns: ['lib/**'] }],
        rules: [],
      })
    );
    const res = run(['--root', root, '--config', configPath, '--json', '--no-cache'], root);
    const out = `${res.stdout || ''}${res.stderr || ''}`;
    expect(res.status, out.slice(-800)).toBe(1);
    expect(out).toContain(EMPTY_ANALYSIS_RULE_ID);
    expect(out).toContain(root);
    expect(out).not.toMatch(/adopted the directory holding/);
    expect(out).not.toMatch(/Ark check passed/);
  });

  it('exits 1 when include matches files that no layer classifies', () => {
    const root = mk();
    fs.mkdirSync(path.join(root, 'src', 'loose'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'loose', 'helper.ts'), 'export const helper = 1;\n');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        schemaVersion: '1.0',
        include: ['src'],
        layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }],
        rules: [],
      })
    );
    const res = run(['--root', root, '--config', 'ark.config.json'], root);
    const out = `${res.stdout || ''}${res.stderr || ''}`;
    expect(res.status, out).toBe(1);
    expect(out).toContain(EMPTY_ANALYSIS_RULE_ID);
    expect(out).toContain('none matched a layer pattern');
    expect(out).not.toMatch(/Ark check passed/);
  });

  it('report modes still diagnose include-without-layer instead of refusing', () => {
    const root = mk();
    fs.mkdirSync(path.join(root, 'src', 'loose'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'loose', 'helper.ts'), 'export const helper = 1;\n');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        schemaVersion: '1.0',
        include: ['src'],
        layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }],
        rules: [],
      })
    );
    const res = run(['--root', root, '--config', 'ark.config.json', '--coverage'], root);
    const out = `${res.stdout || ''}${res.stderr || ''}`;
    expect(res.status, out.slice(-600)).toBe(0);
    expect(out).not.toContain(EMPTY_ANALYSIS_RULE_ID);
    expect(out).toMatch(/unclassified/i);
  });

  it('a governed contract does not trip the refusal', () => {
    // Deliberately a self-contained fixture: asserting exit 0 on the whole repo would
    // couple this file to the repo's own architecture health.
    const root = mk();
    fs.mkdirSync(path.join(root, 'src', 'domain'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'domain', 'order.ts'), 'export const order = 1;\n');
    fs.writeFileSync(
      path.join(root, 'ark.config.json'),
      JSON.stringify({
        schemaVersion: '1.0',
        include: ['src'],
        layers: [{ name: 'DomainModel', patterns: ['src/domain/**'] }],
        rules: [],
      })
    );
    const res = run(['--root', root, '--config', 'ark.config.json'], root);
    const out = `${res.stdout || ''}${res.stderr || ''}`;
    expect(out).not.toContain(EMPTY_ANALYSIS_RULE_ID);
    expect(res.status, out.slice(-600)).toBe(0);
  });
});
