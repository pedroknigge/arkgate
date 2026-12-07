/**
 * The package budget is checked against the current candidate, not an old
 * release. A ceiling more than 5% above the candidate needs an explicit
 * approval entry for this version.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { version } from '../../../src/version.ts';

const budget = JSON.parse(fs.readFileSync('release/package-budgets.v1.json', 'utf8'));
const gate = budget.packages.gate as {
  maxPackedBytes: number;
  maxUnpackedBytes: number;
  maxFiles: number;
  measuredCandidate: { version: string; packedBytes: number; unpackedBytes: number; files: number };
  approvals: Array<{ version: string; reason?: string; owner?: string }>;
};

describe('package budget is a current, real ratchet', () => {
  it('records the current candidate and no retired companion package', () => {
    expect(budget.schemaVersion).toBe(2);
    expect(Object.keys(budget.packages)).toEqual(['gate']);
    expect(gate.measuredCandidate.version).toBe(version);
    expect(gate.measuredCandidate.packedBytes).toBeGreaterThan(0);
    expect(gate.measuredCandidate.unpackedBytes).toBeGreaterThan(0);
    expect(gate.measuredCandidate.files).toBeGreaterThan(0);
  });

  it('has a documented update path that refuses a silent ceiling raise', () => {
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
    expect(pkg.scripts['budget:update']).toBe('node scripts/update-package-budget.mjs');
    const script = fs.readFileSync('scripts/update-package-budget.mjs', 'utf8');
    expect(script).toContain('--approve');
    expect(script).toContain('Refusing a silent ceiling raise');
  });

  it('keeps the ceiling at or above the candidate and within 5% unless approved', () => {
    const approved = gate.approvals.some((approval) => approval.version === version);
    expect(gate.maxPackedBytes).toBeGreaterThanOrEqual(gate.measuredCandidate.packedBytes);
    expect(gate.maxUnpackedBytes).toBeGreaterThanOrEqual(gate.measuredCandidate.unpackedBytes);
    expect(gate.maxFiles).toBeGreaterThanOrEqual(gate.measuredCandidate.files);
    if (!approved) {
      expect(gate.maxPackedBytes).toBeLessThanOrEqual(Math.ceil(gate.measuredCandidate.packedBytes * 1.05));
      expect(gate.maxUnpackedBytes).toBeLessThanOrEqual(Math.ceil(gate.measuredCandidate.unpackedBytes * 1.05));
      expect(gate.maxFiles).toBeLessThanOrEqual(Math.ceil(gate.measuredCandidate.files * 1.05));
    }
  });
});
