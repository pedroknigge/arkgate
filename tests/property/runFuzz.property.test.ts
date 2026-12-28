import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { runFuzz } from '../helpers/fuzz';

describe('runFuzz', () => {
  it('rejects when the property fails', async () => {
    await expect(
      runFuzz('self-test-failure', fc.property(fc.nat(), (value) => value < 5))
    ).rejects.toThrow('self-test-failure failed with seed');
  });

  it('rejects when the time limit stops the campaign early', async () => {
    const slow = fc.property(fc.nat(), () => new Promise<void>((resolve) => setTimeout(resolve, 20)));
    await expect(runFuzz('self-test-interrupt', slow, { timeLimitMs: 60 })).rejects.toThrow(
      'self-test-interrupt failed with seed'
    );
  });
});
