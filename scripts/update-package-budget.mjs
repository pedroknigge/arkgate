#!/usr/bin/env node
/**
 * Record the real packed candidate and keep the ceiling honest.
 *
 * Run after `npm run build` so dist is current. A ceiling that must rise needs
 * `--approve "<reason>"`; a shrink is always accepted. This is the release step
 * that keeps `release/package-budgets.v1.json` from going stale on a version bump.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { parseNpmPackReport } from './npm-pack-report.mjs';

const BUDGET = 'release/package-budgets.v1.json';
const HEADROOM = 1.05;
const approveIndex = process.argv.indexOf('--approve');
const reason = approveIndex >= 0 ? (process.argv[approveIndex + 1] ?? '').trim() : '';
const dryRun = process.argv.includes('--dry-run');

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const report = parseNpmPackReport(
  execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  })
);
const next = {
  version: pkg.version,
  packedBytes: report.size,
  unpackedBytes: report.unpackedSize,
  files: report.files.length,
};
const max = {
  maxPackedBytes: Math.ceil(next.packedBytes * HEADROOM),
  maxUnpackedBytes: Math.ceil(next.unpackedBytes * HEADROOM),
  maxFiles: Math.ceil(next.files * HEADROOM),
};

const budget = JSON.parse(fs.readFileSync(BUDGET, 'utf8'));
const policy = budget.packages?.gate;
if (!policy) throw new Error(`${BUDGET} has no packages.gate`);
const rises = [
  ['maxPackedBytes', policy.maxPackedBytes, max.maxPackedBytes],
  ['maxUnpackedBytes', policy.maxUnpackedBytes, max.maxUnpackedBytes],
  ['maxFiles', policy.maxFiles, max.maxFiles],
].filter(([, before, after]) => after > before);

if (rises.length > 0 && !reason) {
  for (const [key, before, after] of rises) {
    console.error(`${key} would rise ${before} -> ${after}`);
  }
  console.error('Refusing a silent ceiling raise. Re-run with --approve "<reason>".');
  process.exit(1);
}

policy.measuredCandidate = next;
Object.assign(policy, max);
if (reason) {
  policy.approvals = Array.isArray(policy.approvals) ? policy.approvals : [];
  policy.approvals.push({
    version: pkg.version,
    reason,
    owner: 'maintainer',
    packedBytes: next.packedBytes,
    unpackedBytes: next.unpackedBytes,
    files: next.files,
  });
}

if (dryRun) {
  console.log(JSON.stringify({ next, max, rises, reason, dryRun }, null, 2));
  process.exit(0);
}
fs.writeFileSync(BUDGET, `${JSON.stringify(budget, null, 2)}\n`);
console.log(
  `budget ${pkg.version}: ${next.packedBytes} packed / ${next.unpackedBytes} unpacked / ${next.files} files` +
    (reason ? ` (approved: ${reason})` : '')
);
