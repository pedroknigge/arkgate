#!/usr/bin/env node
/**
 * One release-surface bump: package.json, package-lock.json, server.json,
 * src/version.ts, and the pinned composite-Action example. Then regenerate the
 * release-truth projection (AGENTS.md, ROADMAP.md, docs/README.md).
 *
 * The CHANGELOG block is authored by hand (release notes are human prose). This
 * script refuses to run until the target block exists and carries a Status line.
 *
 * Usage: node scripts/prepare-release.mjs <version> [--dry-run]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function read(root, relative) {
  return fs.readFileSync(path.join(root, relative), 'utf8');
}

function write(root, relative, text, dryRun, changed) {
  if (!dryRun) fs.writeFileSync(path.join(root, relative), text);
  changed.push(relative);
}

function replaceCount(text, from, to, expected, label) {
  const occurrences = text.split(from).length - 1;
  if (occurrences !== expected) {
    throw new Error(`${label}: expected ${expected} occurrence(s) of ${from}, found ${occurrences}`);
  }
  return text.split(from).join(to);
}

function parseVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version));
  if (!match) throw new Error(`version must be X.Y.Z (got ${JSON.stringify(version)})`);
  return match.slice(1).map(Number);
}

function isNewer(candidate, current) {
  const [a, b, c] = parseVersion(candidate);
  const [x, y, z] = parseVersion(current);
  return a !== x ? a > x : b !== y ? b > y : c > z;
}

function requireChangelogBlock(root, version) {
  const changelog = read(root, 'CHANGELOG.md');
  const heading = changelog.indexOf(`## ${version} —`);
  if (heading < 0) {
    throw new Error(
      `CHANGELOG.md has no "## ${version} — <date>" block; write the release notes first`
    );
  }
  const next = changelog.indexOf('\n## ', heading + 1);
  const block = next < 0 ? changelog.slice(heading) : changelog.slice(heading, next);
  if (!/^\*\*Status:/m.test(block)) {
    throw new Error(`CHANGELOG.md block ${version} has no "**Status:**" line`);
  }
  return block;
}

/**
 * @param {{ root?: string, version: string, dryRun?: boolean, generate?: boolean }} input
 * @returns {{ version: string, previous: string, files: string[], dryRun: boolean }}
 */
export function prepareRelease({
  root = DEFAULT_ROOT,
  version,
  dryRun = false,
  generate = true,
}) {
  const pkg = JSON.parse(read(root, 'package.json'));
  const previous = String(pkg.version);
  parseVersion(version);
  if (version === previous) throw new Error(`version is already ${version}`);
  if (!isNewer(version, previous)) {
    throw new Error(`version ${version} must be greater than ${previous}`);
  }
  requireChangelogBlock(root, version);

  const files = [];
  const from = previous;
  const to = version;

  const packageJson = replaceCount(
    read(root, 'package.json'),
    `"version": "${from}"`,
    `"version": "${to}"`,
    1,
    'package.json'
  );
  write(root, 'package.json', packageJson, dryRun, files);

  const lock = replaceCount(
    read(root, 'package-lock.json'),
    `"version": "${from}"`,
    `"version": "${to}"`,
    2,
    'package-lock.json'
  );
  write(root, 'package-lock.json', lock, dryRun, files);

  const server = replaceCount(
    read(root, 'server.json'),
    `"version": "${from}"`,
    `"version": "${to}"`,
    2,
    'server.json'
  );
  write(root, 'server.json', server, dryRun, files);

  const versionTs = replaceCount(
    read(root, 'src/version.ts'),
    `export const version = '${from}';`,
    `export const version = '${to}';`,
    1,
    'src/version.ts'
  );
  write(root, 'src/version.ts', versionTs, dryRun, files);

  const aiGates = replaceCount(
    read(root, 'docs/ai-gates.md'),
    `arkgate@v${from}`,
    `arkgate@v${to}`,
    1,
    'docs/ai-gates.md'
  );
  write(root, 'docs/ai-gates.md', aiGates, dryRun, files);

  if (!dryRun && generate) {
    execFileSync('npm', ['run', 'generate:release-truth'], { cwd: root, stdio: 'inherit' });
  }

  return { version, previous, files, dryRun };
}

function main(argv) {
  const args = argv.slice(2);
  const version = args.find((arg) => !arg.startsWith('--'));
  const dryRun = args.includes('--dry-run');
  if (!version) {
    console.error('usage: npm run release:prepare -- <X.Y.Z> [--dry-run]');
    process.exitCode = 2;
    return;
  }
  try {
    const result = prepareRelease({ version, dryRun });
    console.log(
      `${dryRun ? 'would bump' : 'bumped'} ${result.previous} -> ${result.version}: ${result.files.join(', ')}`
    );
    if (!dryRun) console.log('release truth regenerated: AGENTS.md, ROADMAP.md, docs/README.md');
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv);
}
