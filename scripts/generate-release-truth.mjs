#!/usr/bin/env node
/**
 * Release truth — one generated projection of CHANGELOG.md + package.json.
 *
 * Truth: package.json version is the tree version and must equal the newest
 * CHANGELOG heading; the newest CHANGELOG block whose body carries
 * `**Status:** released` / `**Status:** published` is the version on npm
 * `latest`. Everything else (AGENTS.md releases row, ROADMAP.md npm-latest,
 * docs/README.md current-release line) is stamped between generated markers
 * so a release edits CHANGELOG + package.json only, then regenerates.
 *
 * `npm run generate:release-truth` stamps; `npm run check:release-truth`
 * (via scripts/check-release-truth.mjs) exits 1 on drift.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const RELEASE_TRUTH_BEGIN = '<!-- BEGIN GENERATED: release-truth (npm run generate:release-truth) -->';
export const RELEASE_TRUTH_END = '<!-- END GENERATED: release-truth -->';

const HEADING_RE = /^## (\d+\.\d+\.\d+) —/gm;
const PUBLISHED_RE = /^\*\*Status:\s*(?:released|published)\b/m;

/**
 * @param {{ changelog: string, packageVersion: string }} input
 * @returns {{ current: string, publishedLatest: string, publishedCount: number }}
 */
export function computeReleaseTruth({ changelog, packageVersion }) {
  if (typeof changelog !== 'string' || !packageVersion) {
    throw new Error('computeReleaseTruth needs changelog and packageVersion');
  }
  const headings = [];
  for (const match of changelog.matchAll(HEADING_RE)) {
    headings.push({ version: match[1], index: match.index });
  }
  if (headings.length === 0) throw new Error('CHANGELOG.md has no `## X.Y.Z —` headings');
  const blocks = headings.map((heading, i) => ({
    version: heading.version,
    published: PUBLISHED_RE.test(changelog.slice(heading.index, i + 1 < headings.length ? headings[i + 1].index : changelog.length)),
  }));
  const current = blocks[0].version;
  if (current !== packageVersion) {
    throw new Error(`CHANGELOG head ${current} != package.json ${packageVersion} — bump both together`);
  }
  const publishedLatest = blocks.find((block) => block.published)?.version;
  if (!publishedLatest) {
    throw new Error('no CHANGELOG block carries `**Status:** released` / `**Status:** published`');
  }
  return { current, publishedLatest, publishedCount: blocks.filter((block) => block.published).length };
}

function fence(lines) {
  return ['```text', ...lines, '```'].join('\n');
}

/** Stamp bodies, one per surface. */
function stampBodies({ current, publishedLatest }) {
  const confirm = `confirm with \`npm view arkgate@${publishedLatest} version\`; does not close \`K01\``;
  return {
    'AGENTS.md': fence([
      `current release (tree): ${current} — package.json + CHANGELOG head`,
      `last published (npm \`latest\`): ${publishedLatest} — ${confirm}`,
    ]),
    'ROADMAP.md': fence([
      `npm \`latest\`: ${publishedLatest} — newest CHANGELOG block with \`Status: released\`/\`published\`; truth: CHANGELOG.md + package.json`,
    ]),
    'docs/README.md': [
      `Current release: [CHANGELOG](https://github.com/pedroknigge/arkgate/blob/main/CHANGELOG.md) (\`arkgate@${publishedLatest}\`; confirm npm with \`npm view arkgate@${publishedLatest} version\`; does not close \`K01\`).`,
    ].join('\n'),
  };
}

function replaceRegion(text, rel, body) {
  const begin = text.indexOf(RELEASE_TRUTH_BEGIN);
  const end = text.indexOf(RELEASE_TRUTH_END);
  if (begin === -1 || end === -1 || end < begin) {
    throw new Error(`${rel}: release-truth markers missing — add ${RELEASE_TRUTH_BEGIN} / ${RELEASE_TRUTH_END} around the generated region once`);
  }
  return `${text.slice(0, begin)}${RELEASE_TRUTH_BEGIN}\n${body}\n${text.slice(end)}`;
}

/**
 * Stamp every surface in place. Returns the changed relative paths.
 * @param {{ check?: boolean }} options
 * @returns {string[]}
 */
export function stampReleaseTruth(options = {}) {
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  const truth = computeReleaseTruth({ changelog, packageVersion: packageJson.version });
  const bodies = stampBodies(truth);
  const changed = [];
  for (const [rel, body] of Object.entries(bodies)) {
    const file = path.join(root, rel);
    const stamped = replaceRegion(fs.readFileSync(file, 'utf8'), rel, body);
    if (stamped !== fs.readFileSync(file, 'utf8')) {
      if (options.check) {
        throw new Error(`${rel}: release truth drifted from CHANGELOG.md + package.json — run \`npm run generate:release-truth\``);
      }
      fs.writeFileSync(file, stamped);
      changed.push(rel);
    }
  }
  return changed;
}

/** @returns {Promise<number>} exit code */
export async function runReleaseTruth(options = {}) {
  try {
    const changed = stampReleaseTruth(options);
    if (options.check) {
      console.log('release truth in sync: AGENTS.md, ROADMAP.md, docs/README.md');
    } else {
      console.log(`stamped release truth: ${changed.length === 0 ? 'no change (already current)' : changed.join(', ')}`);
    }
    return 0;
  } catch (error) {
    console.error(`release-truth: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href;
if (invokedDirectly) {
  process.exit(await runReleaseTruth({ check: process.argv.includes('--check') }));
}
