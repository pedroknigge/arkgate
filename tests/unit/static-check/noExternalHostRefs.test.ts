/**
 * Guard: shipped arkgate tree must not encode named external probe hosts/repos.
 * Generic frameworks (Nest, Next) and first-party product URLs remain allowed.
 *
 * Scans only git-tracked files. A local untracked folder (for example `site/`)
 * must never fail the suite.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SELF = 'tests/unit/static-check/noExternalHostRefs.test.ts';

/** Tokens that identify one-off field-probe hosts (not generic frameworks). */
const FORBIDDEN = [
  'meiridan',
  'house-proposal',
  'dcouplr',
  'deer-flow',
  'deer_flow',
  'deerflow',
];

describe('no external field-probe host identity in shipped tree', () => {
  it('git-tracked files contain zero forbidden host tokens', () => {
    const hits = trackedFileHits();
    expect(hits, hits.slice(0, 20).join('\n')).toEqual([]);
  });
});

function trackedFileHits(): string[] {
  const listed = spawnSync('git', ['ls-files', '-z'], {
    cwd: REPO,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  if (listed.status !== 0) {
    throw new Error(`git ls-files failed: ${listed.stderr || listed.error}`);
  }
  const hits: string[] = [];
  const lowerTokens = FORBIDDEN.map((token) => token.toLowerCase());
  for (const relative of listed.stdout.split('\0')) {
    if (!relative || relative === SELF) continue;
    let text: string;
    try {
      text = fs.readFileSync(path.join(REPO, relative), 'utf8');
    } catch {
      continue;
    }
    const lower = text.toLowerCase();
    for (const token of lowerTokens) {
      if (lower.includes(token)) hits.push(`${relative}: contains ${token}`);
    }
  }
  return hits;
}
