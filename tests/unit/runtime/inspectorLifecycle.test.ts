import net from 'node:net';
import http from 'node:http';
import { describe, expect, it } from 'vitest';
import {
  createAuditTrail,
  createLenientArkKernel,
  type ArkKernel,
  type AuditStore,
} from '../../../src/index';

const OPTIONS = { port: 0, nodeEnv: 'test' };

function connect(port: number, request: string): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => {
      if (request) socket.write(request);
      resolve(socket);
    });
    socket.once('error', reject);
  });
}

function statusFor(url: string, host: string): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    http
      .get(url, { headers: { host }, agent: false }, (res) => {
        res.resume();
        resolve(res.statusCode);
      })
      .on('error', reject);
  });
}

function auditRow(ark: ArkKernel) {
  return ark
    .getInspectorSnapshot()
    .hardening.durability.stores.find((store) => store.role === 'audit');
}

describe('ArkRun inspector lifecycle', () => {
  it('close() can be called again and both calls wait for the same shutdown', async () => {
    const ark = createLenientArkKernel();
    const handle = await ark.startInspector(OPTIONS);
    await Promise.all([handle.close(), handle.close()]);
    await expect(handle.close()).resolves.toBeUndefined();
    await expect(ark.dispose()).resolves.toBeUndefined();
  });

  it('dispose() does not hang on an idle or half-open connection', async () => {
    for (const request of ['', 'GET /snapshot HTTP/1.1\r\nHos']) {
      const ark = createLenientArkKernel();
      const handle = await ark.startInspector(OPTIONS);
      const socket = await connect(handle.port, request);
      socket.on('error', () => undefined);
      const closed = new Promise((resolve) => socket.once('close', resolve));
      let done = false;
      const first = ark.dispose().then(() => {
        done = true;
      });
      await ark.close();
      expect(done).toBe(true);
      await first;
      socket.resume();
      await closed;
    }
  });

  it('dispose() during startInspector() leaves no open socket', async () => {
    const ark = createLenientArkKernel();
    const starting = ark.startInspector(OPTIONS);
    const rejected = expect(starting).rejects.toThrow('the kernel is disposed');
    await ark.dispose();
    await rejected;
    await expect(ark.startInspector(OPTIONS)).rejects.toThrow('the kernel is disposed');
  });

  it('cuts off an SSE client that stops reading instead of buffering without limit', async () => {
    const ark = createLenientArkKernel({ maxHistorySize: 1 });
    const handle = await ark.startInspector({ ...OPTIONS, maxEvents: 1 });
    const socket = await connect(
      handle.port,
      'GET /events HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n'
    );
    await new Promise((resolve) => socket.once('data', resolve));
    socket.pause();
    let cut = false;
    socket.on('error', () => undefined);
    const intent = `Domain.${'x'.repeat(100_000)}`;
    const closed = new Promise<void>((resolve) => {
      socket.once('close', () => {
        cut = true;
        resolve();
      });
    });
    // One turn of the event loop per event, so a client that does read would keep up.
    for (let index = 0; index < 200; index += 1) {
      await ark.eventBus.publish({
        intent: intent as 'Domain.X',
        payload: {},
        metadata: { occurredAt: 'now', source: 'test' },
      });
      await new Promise((resolve) => setImmediate(resolve));
    }
    socket.resume();
    await closed;
    expect(cut).toBe(true);
    await ark.dispose();
  });

  it('refuses a request whose Host is not loopback (DNS rebinding)', async () => {
    const ark = createLenientArkKernel();
    const handle = await ark.startInspector(OPTIONS);
    expect(await statusFor(handle.snapshotUrl, `127.0.0.1:${handle.port}`)).toBe(200);
    expect(await statusFor(handle.snapshotUrl, `localhost:${handle.port}`)).toBe(200);
    expect(await statusFor(handle.snapshotUrl, `[::1]:${handle.port}`)).toBe(200);
    expect(await statusFor(handle.snapshotUrl, `evil.example:${handle.port}`)).toBe(403);
    await ark.dispose();
  });

  it('reports the store behind createAuditTrail(), so in-memory audit is never durable', () => {
    class PgAuditStore implements AuditStore {
      append() {}
      query() {
        return [];
      }
      clear() {}
    }
    const memory = createLenientArkKernel({ auditTrail: createAuditTrail() });
    expect(auditRow(memory)).toEqual({ role: 'audit', id: 'InMemoryAuditStore', kind: 'memory' });
    const durable = createLenientArkKernel({
      auditTrail: createAuditTrail({ store: new PgAuditStore() }),
    });
    expect(auditRow(durable)).toEqual({ role: 'audit', id: 'PgAuditStore', kind: 'durable' });
  });
});
