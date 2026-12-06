#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  defaultReleaseOutput,
  prepareReleaseOutput,
  validateReleaseOutput,
} from './release-output-safety.mjs';
import { parseNpmPackReport } from './npm-pack-report.mjs';
import { collectPackedFrontDoorErrors } from './packed-front-door-latest-truth.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const budgets = JSON.parse(fs.readFileSync(path.join(root, 'release/package-budgets.v1.json'), 'utf8'));
const outArg = process.argv.indexOf('--out');
if (outArg !== -1 && !process.argv[outArg + 1]) throw new Error('--out requires a path');
let output = path.resolve(outArg === -1 ? defaultReleaseOutput(root) : process.argv[outArg + 1]);
const json = process.argv.includes('--json');
validateReleaseOutput(output, root);

function run(command, args, cwd = root) {
  return execFileSync(command, args, { cwd, encoding: 'utf8' });
}
function sha256(file) { return createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function cyclonedxSerial(component) {
  const hex = createHash('sha256').update(component).digest('hex');
  return `urn:uuid:${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
function packedEntry(tarball, entry) {
  try {
    return execFileSync('tar', ['-xOf', tarball, entry], { encoding: 'utf8' });
  } catch {
    return null;
  }
}

function pack(name, policy, work) {
  const cwd = path.join(root, policy.path);
  const report = parseNpmPackReport(run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', work], cwd));
  const tarball = path.join(work, report.filename);
  const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));
  const errors = [];
  if (report.size > policy.maxPackedBytes) errors.push(`packed ${report.size} exceeds ${policy.maxPackedBytes}`);
  if (report.unpackedSize > policy.maxUnpackedBytes) errors.push(`unpacked ${report.unpackedSize} exceeds ${policy.maxUnpackedBytes}`);
  if (report.files.length > policy.maxFiles) errors.push(`files ${report.files.length} exceeds ${policy.maxFiles}`);
  const candidate = policy.measuredCandidate;
  if (!candidate || typeof candidate.packedBytes !== 'number' || typeof candidate.unpackedBytes !== 'number' || typeof candidate.files !== 'number') {
    errors.push('measuredCandidate must record packedBytes, unpackedBytes, and files');
  } else {
    if (candidate.version !== pkg.version) {
      errors.push(`measuredCandidate.version ${candidate.version} is not the current package version ${pkg.version}`);
    }
    if (policy.maxPackedBytes < candidate.packedBytes) errors.push('maxPackedBytes is below the measured candidate');
    if (policy.maxUnpackedBytes < candidate.unpackedBytes) errors.push('maxUnpackedBytes is below the measured candidate');
    if (policy.maxFiles < candidate.files) errors.push('maxFiles is below the measured candidate');
    const approved = Array.isArray(policy.approvals) && policy.approvals.some((approval) => approval && approval.version === pkg.version);
    const headroom = 1.05;
    if (policy.maxPackedBytes > Math.ceil(candidate.packedBytes * headroom) && !approved) {
      errors.push(`maxPackedBytes exceeds 5% headroom over the candidate; run npm run budget:update -- --approve "<reason>" for ${pkg.version}`);
    }
    if (policy.maxUnpackedBytes > Math.ceil(candidate.unpackedBytes * headroom) && !approved) {
      errors.push(`maxUnpackedBytes exceeds 5% headroom over the candidate; run npm run budget:update -- --approve "<reason>" for ${pkg.version}`);
    }
    if (policy.maxFiles > Math.ceil(candidate.files * headroom) && !approved) {
      errors.push(`maxFiles exceeds 5% headroom over the candidate; run npm run budget:update -- --approve "<reason>" for ${pkg.version}`);
    }
  }
  if (name === 'gate') {
    const readme = packedEntry(tarball, 'package/README.md');
    if (readme == null) errors.push('packed tarball missing package/README.md');
    errors.push(
      ...collectPackedFrontDoorErrors({
        version: pkg.version,
        readme: readme ?? '',
        docsReadme: packedEntry(tarball, 'package/docs/README.md') ?? '',
        // The full history is repo-only; the tarball ships README + docs, not a 160 KB changelog.
        changelog: undefined,
      })
    );
  }
  const component = { type: 'library', name: pkg.name, version: pkg.version, licenses: [{ license: { id: pkg.license || 'NOASSERTION' } }] };
  fs.mkdirSync(path.join(output, name), { recursive: true });
  fs.copyFileSync(tarball, path.join(output, name, report.filename));
  fs.writeFileSync(path.join(output, name, `${report.filename}.sha256`), `${sha256(tarball)}  ${report.filename}\n`);
  fs.writeFileSync(path.join(output, name, 'content-manifest.json'), `${JSON.stringify({ schemaVersion: 1, package: component, packedBytes: report.size, unpackedBytes: report.unpackedSize, files: report.files }, null, 2)}\n`);
  fs.writeFileSync(path.join(output, name, 'sbom.cdx.json'), `${JSON.stringify({ bomFormat: 'CycloneDX', specVersion: '1.5', serialNumber: cyclonedxSerial(`${pkg.name}@${pkg.version}`), version: 1, metadata: { component }, components: Object.entries({ ...pkg.dependencies, ...pkg.peerDependencies }).map(([dep, version]) => ({ type: 'library', name: dep, version })) }, null, 2)}\n`);
  return { name, package: pkg.name, version: pkg.version, packedBytes: report.size, unpackedBytes: report.unpackedSize, files: report.files.length, errors };
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-release-artifacts-'));
try {
  run('npm', ['run', 'build']);
  output = prepareReleaseOutput(output, root);
  const results = Object.entries(budgets.packages).map(([name, policy]) => pack(name, policy, work));
  const report = { schemaVersion: 1, candidateSha: run('git', ['rev-parse', 'HEAD']).trim(), budgets: 'release/package-budgets.v1.json', results, ok: results.every((result) => result.errors.length === 0) };
  fs.writeFileSync(path.join(output, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  if (json) console.log(JSON.stringify(report, null, 2)); else console.log(`release artifacts ${report.ok ? 'verified' : 'failed'}: ${output}`);
  if (!report.ok) process.exitCode = 1;
} finally { fs.rmSync(work, { recursive: true, force: true }); }
