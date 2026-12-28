/**
 * ark-dashboard CLI: help/version/unknown flags, inspector root URL, clamped
 * intervals, and the ephemeral-port hint when no URL was given.
 */
import { afterEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import {
  DASHBOARD_HELP,
  clampDashboardMs,
  dashboardSiblingUrl,
} from '../../../bin/lib/dashboard-cli.mjs';
import { createStrictArkKernel, type ArkRunInspectorHandle } from '../../../src/index';

const execFileAsync = promisify(execFile);
const ROOT = process.cwd();
const DASHBOARD = path.join(ROOT, 'bin/ark-dashboard.mjs');

type RunResult = { code: number; stdout: string; stderr: string };

async function runDashboard(args: string[], env: NodeJS.ProcessEnv = {}): Promise<RunResult> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [DASHBOARD, ...args], {
      env: { ...process.env, ARK_DASHBOARD_URL: '', ...env },
      timeout: 20_000,
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const e = error as { code?: number; stdout?: string; stderr?: string };
    return { code: e.code ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

const handles: ArkRunInspectorHandle[] = [];
afterEach(async () => {
  while (handles.length > 0) await handles.pop()?.close();
});

describe('dashboard URL + interval helpers', () => {
  it('maps root, bare origin, /snapshot, /snapshot/ and prefix mounts to sibling routes', () => {
    const cases: Array<[string, string]> = [
      ['http://127.0.0.1:1/', 'http://127.0.0.1:1/outbox'],
      ['http://127.0.0.1:1', 'http://127.0.0.1:1/outbox'],
      ['http://127.0.0.1:1/snapshot', 'http://127.0.0.1:1/outbox'],
      ['http://127.0.0.1:1/snapshot/', 'http://127.0.0.1:1/outbox'],
      ['http://127.0.0.1:1/x/snapshot', 'http://127.0.0.1:1/x/outbox'],
      ['http://127.0.0.1:1/snapshot?x=1#y', 'http://127.0.0.1:1/outbox'],
    ];
    for (const [input, expected] of cases) {
      expect(dashboardSiblingUrl(input, '/outbox')).toBe(expected);
    }
    expect(dashboardSiblingUrl('not a url', '/outbox')).toBeNull();
  });

  it('clamps out-of-range intervals instead of silently resetting them', () => {
    expect(clampDashboardMs('100', 2000)).toBe(200);
    expect(clampDashboardMs('999999', 2000)).toBe(60_000);
    expect(clampDashboardMs('750', 2000)).toBe(750);
    expect(clampDashboardMs('abc', 2000)).toBe(2000);
    expect(clampDashboardMs(undefined, 2000)).toBe(2000);
  });
});

describe('ark-dashboard bin', () => {
  it('prints help and exits 0 for --help and -h', async () => {
    for (const flag of ['--help', '-h']) {
      const result = await runDashboard([flag]);
      expect(result.code).toBe(0);
      expect(result.stdout.trim()).toBe(DASHBOARD_HELP);
    }
  });

  it('prints the package version for --version', async () => {
    const result = await runDashboard(['--version']);
    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('rejects unknown flags with one line and exit 2, no stack trace', async () => {
    const result = await runDashboard(['--bogus']);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("Unknown option '--bogus'");
    expect(result.stderr).not.toMatch(/at file:\/\//);
  });

  it('renders queues when pointed at the inspector root (handle.url)', async () => {
    const ark = createStrictArkKernel();
    const handle = await ark.startInspector({ port: 0, nodeEnv: 'test' });
    handles.push(handle);
    expect(handle.url.endsWith('/')).toBe(true);
    const result = await runDashboard(['--url', handle.url, '--once']);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Outbox: pending=0 failed=0');
    expect(result.stdout).not.toContain('Waiting for queues');
  });

  it('routes //outbox on the inspector as /outbox, not as the snapshot', async () => {
    const ark = createStrictArkKernel();
    const handle = await ark.startInspector({ port: 0, nodeEnv: 'test' });
    handles.push(handle);
    const body = (await (await fetch(`${handle.url}/outbox`)).json()) as {
      available?: boolean;
    };
    expect(body.available).toBe(true);
  });

  it('explains the ephemeral inspector port when the default URL fails', async () => {
    const result = await runDashboard([
      '--once',
      '--timeout',
      '300',
      '--url',
      '',
    ]);
    expect(result.code).toBe(1);
    expect(result.stdout).toContain('Failure contacting kernel');
    expect(result.stdout).toContain('startInspector() binds a random port');
  });
});

describe('ark-dashboard against a hostile, slow, or partial inspector', () => {
  const servers: Server[] = [];
  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      server?.closeAllConnections();
      await new Promise((resolve) => server?.close(resolve));
    }
  });

  const SNAPSHOT = {
    hardening: {
      durability: { stores: [{ role: 'outbox', id: 'InMemoryEventBuffer', kind: 'memory' }] },
    },
    observability: { unknownSources: [] },
  };

  /** Serves `bodies[path]` (a missing path answers 500 with a large body). */
  async function serve(
    bodies: Record<string, unknown>,
    options: { delayMs?: number } = {}
  ): Promise<{ url: string; server: Server }> {
    const server = createServer((req, res) => {
      const body = bodies[req.url ?? ''];
      if (body === undefined) {
        res.writeHead(500);
        res.end('x'.repeat(200_000));
        return;
      }
      setTimeout(() => res.end(JSON.stringify(body)), options.delayMs ?? 0);
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, server };
  }

  it('renders null rows and unprintable objects instead of crashing the poll loop', async () => {
    const { url } = await serve({
      '/': {
        ...SNAPSHOT,
        observability: { unknownSources: [{ from: { toString: 1 }, to: 'x' }, null] },
      },
      '/outbox': { available: true, pendingCount: 1, pending: [null], failed: 'no' },
      '/workflows': { available: true, workflows: [null, { id: 'w', name: 'n', status: 'failed' }] },
    });
    const result = await runDashboard(['--url', url, '--once']);
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('{"toString":1}→x');
    expect(result.stdout).toContain('[OUTBOX] 1 pending');
    expect(result.stdout).toContain('failed n (w)');
  });

  it('reports the full counts when the inspector sends a capped sample', async () => {
    const { url } = await serve({
      '/': SNAPSHOT,
      '/outbox': {
        available: true,
        pendingCount: 5000,
        failedCount: 0,
        pending: Array.from({ length: 32 }, (_, i) => ({ id: `o${i}`, status: 'pending' })),
        failed: [],
      },
      '/workflows': {
        available: true,
        total: 900,
        runningCount: 900,
        compensatingCount: 0,
        failedCount: 0,
        pendingCount: 0,
        workflows: Array.from({ length: 32 }, (_, i) => ({
          id: `w${i}`,
          name: 'n',
          status: 'running',
        })),
      },
    });
    const { stdout } = await runDashboard(['--url', url, '--once']);
    expect(stdout).toContain('… +4992 more');
    expect(stdout).toContain('[WORKFLOWS] 900 pending/running/compensating');
    expect(stdout).toContain('… +892 more');
  });

  it('lets no response field emit control sequences or forge a line', async () => {
    const { url } = await serve({
      '/': SNAPSHOT,
      '/outbox': {
        available: true,
        pendingCount: '\u001b]0;title\u0007',
        failedCount: 0,
        pending: [
          { id: 'a\r\n--- Hardening Status ---\n[OK] forged', status: 'pending', attempts: '\u001b[2J' },
        ],
        failed: [],
      },
      '/workflows': { available: true, total: '\u001b[31m', runningCount: 1, workflows: [] },
    });
    const { stdout } = await runDashboard(['--url', url, '--once']);
    expect(stdout).not.toContain('\u001b]0;');
    expect(stdout).not.toContain('\u001b[2J');
    expect(stdout).toContain('Outbox: pending=1 failed=0');
    expect(stdout).toContain('Workflows: total=0 running=1');
    expect(stdout.split('\n').filter((row) => row.startsWith('--- Hardening'))).toHaveLength(1);
  });

  it('never reads green OK when a store declares no known durability', async () => {
    const { url } = await serve({
      '/': {
        ...SNAPSHOT,
        hardening: {
          durability: { stores: [null, { role: 'audit', id: 'Log', kind: 'durable' }] },
        },
      },
    });
    const { stdout } = await runDashboard(['--url', url, '--once']);
    expect(stdout).toContain('Store durability facts unavailable');
    expect(stdout).not.toContain('[OK]');
  });

  function poll(url: string) {
    return spawn(process.execPath, [DASHBOARD, '--interval', '200', '--url', url], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  it('clears the screen only with the next frame ready, not while a slow inspector answers', async () => {
    const { url } = await serve(
      { '/': SNAPSHOT, '/outbox': null, '/workflows': null },
      { delayMs: 400 }
    );
    const child = poll(url);
    try {
      const chunk = await new Promise<string>((resolve) => {
        child.stdout.on('data', (data: Buffer) => {
          if (data.includes('\u001b[2J')) resolve(data.toString());
        });
      });
      expect(chunk).toContain('--- Queues & Workflows ---');
    } finally {
      child.kill('SIGKILL');
    }
  });

  it('releases the socket of each failed poll', async () => {
    const { url, server } = await serve({});
    let requests = 0;
    server.on('request', () => (requests += 1));
    const child = poll(url);
    try {
      await expect.poll(() => requests, { timeout: 15_000 }).toBeGreaterThanOrEqual(18);
      const open = await new Promise<number>((resolve, reject) =>
        server.getConnections((error, count) => (error ? reject(error) : resolve(count)))
      );
      expect(open).toBeLessThanOrEqual(6);
    } finally {
      child.kill('SIGKILL');
    }
  });

  it('exits quietly when the reader of its pipe goes away', async () => {
    const { url } = await serve({ '/': SNAPSHOT, '/outbox': null, '/workflows': null });
    const child = poll(url);
    let stderr = '';
    child.stderr.on('data', (data: Buffer) => (stderr += data.toString()));
    child.stdout.once('data', () => child.stdout.destroy());
    const code = await new Promise((resolve) => child.on('exit', resolve));
    expect(stderr).toBe('');
    expect(code).toBe(0);
  });
});

describe('arkgate dashboard', () => {
  it('stops the dashboard child when the parent gets SIGTERM', async () => {
    const server = createServer((_request, response) => response.end('{}'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const parent = spawn(
      process.execPath,
      [path.join(ROOT, 'bin/ark.mjs'), 'dashboard', '--url', `http://127.0.0.1:${port}/`],
      { stdio: ['ignore', 'pipe', 'inherit'] }
    );
    try {
      // The pipe closes only when the parent and the child that shares it are both gone.
      await new Promise((resolve) => parent.stdout.once('data', resolve));
      const closed = new Promise((resolve) => parent.once('close', resolve));
      parent.kill('SIGTERM');
      await closed;
      expect(parent.exitCode).not.toBe(0);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  }, 20_000);
});
