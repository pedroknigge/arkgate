import { describe, expect, it } from 'vitest';
import { createAuditTrail } from '../../../src/index';

describe('AuditTrail', () => {
  it('records and queries bounded native audit history', async () => {
    const audit = createAuditTrail({ maxRecords: 2 });

    await audit.record({ type: 'event.published', intent: 'Domain.A' });
    await audit.record({ type: 'handler.error', intent: 'Domain.B' });
    await audit.record({ type: 'event.published', intent: 'Domain.C' });

    expect(await audit.query()).toHaveLength(2);
    expect(await audit.query({ type: 'event.published' })).toHaveLength(1);
    expect((await audit.query({ type: 'event.published' }))[0].intent).toBe('Domain.C');
  });

  it('keeps the newest records in order when the cap is passed many times', async () => {
    const audit = createAuditTrail({ maxRecords: 3 });
    for (let index = 0; index < 20; index += 1) {
      await audit.record({ type: 'hook.error', subject: String(index) });
      const kept = (await audit.query()).map((record) => record.subject);
      expect(kept).toEqual([index - 2, index - 1, index].filter((n) => n >= 0).map(String));
    }
    await audit.clear();
    expect(await audit.query()).toEqual([]);
  });

  it('limit: 0 returns no records', async () => {
    const audit = createAuditTrail();
    await audit.record({ type: 'hook.error' });
    expect(await audit.query({ limit: 0 })).toEqual([]);
    expect(await audit.query({ limit: 1 })).toHaveLength(1);
  });
});
