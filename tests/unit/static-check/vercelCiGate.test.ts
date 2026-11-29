import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inspectVercelCiGate } from '../../../bin/lib/vercel-ci.mjs';
import {
  ciNotFailClosed,
  hasArkWorkflow,
  inspectArkCiGate,
  missingGates,
  REQUIRED_GATE_WORKFLOW,
} from '../../../bin/lib/gate-files.mjs';
import { collectWeakestLinkGaps, detectCiEnforcement } from '../../../bin/lib/weakest-link.mjs';
import { detectEnforcement } from '../../../bin/lib/html-report.mjs';

const tempDirs: string[] = [];

function makeTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-vercel-ci-'));
  tempDirs.push(dir);
  return dir;
}

function writeAdoptedFiles(root: string): void {
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# Agents\n\narkgate\n');
  fs.writeFileSync(
    path.join(root, '.mcp.json'),
    JSON.stringify({ mcpServers: { ark: { command: 'node', args: ['node_modules/arkgate/bin/ark-mcp.mjs'] } } })
  );
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Vercel CI (turbo.json) gate support', () => {
  it('recognizes fail-closed //#check:architecture task with tags: ["ci"] without .github/workflows', () => {
    const root = makeTempRepo();
    writeAdoptedFiles(root);
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        name: 'vercel-ci-app',
        scripts: {
          'check:architecture': 'ark-check --root . --config ark.config.json --strict-merge',
        },
      })
    );
    fs.writeFileSync(
      path.join(root, 'turbo.json'),
      JSON.stringify({
        tasks: {
          '//#check:architecture': {
            tags: ['ci'],
            inputs: ['ark.config.json', 'src/**'],
          },
        },
      })
    );

    expect(inspectVercelCiGate(root)).toMatchObject({
      present: true,
      failClosed: true,
      hasStrictConfigOnly: false,
      hasStrictFlag: true,
      file: 'turbo.json',
      tasks: [{ task: '//#check:architecture', scriptName: 'check:architecture', failClosed: true }],
    });
    expect(inspectArkCiGate(root)).toMatchObject({
      present: true,
      failClosed: true,
      presentFiles: ['turbo.json'],
      failClosedFiles: ['turbo.json'],
    });
    expect(hasArkWorkflow(root)).toBe(true);
    expect(ciNotFailClosed(root)).toBeNull();
    expect(missingGates(root)).not.toContain(REQUIRED_GATE_WORKFLOW);
    expect(detectCiEnforcement(root)).toMatchObject({
      hasArkCheckWorkflow: true,
      failClosed: true,
      hasFailClosedFlag: true,
      arkWorkflowFiles: ['turbo.json'],
    });
    const { gaps } = collectWeakestLinkGaps(root, { adopted: true, isProducer: false });
    expect(gaps.some((g) => g.id.startsWith('enforcement-ci-'))).toBe(false);
    const ciSurface = detectEnforcement(root).find((item) => item.name === 'CI check');
    expect(ciSurface).toMatchObject({ on: true, where: 'turbo.json' });
  });

  it('flags --strict-config only in turbo.json as present but not fail-closed', () => {
    const root = makeTempRepo();
    writeAdoptedFiles(root);
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        name: 'vercel-ci-non-strict',
        scripts: {
          'check:architecture': 'arkgate-check --root . --config ark.config.json --strict-config',
        },
      })
    );
    fs.writeFileSync(
      path.join(root, 'turbo.json'),
      JSON.stringify({
        tasks: {
          '//#check:architecture': {
            tags: ['ci'],
          },
        },
      })
    );

    expect(inspectVercelCiGate(root)).toMatchObject({
      present: true,
      failClosed: false,
      hasStrictConfigOnly: true,
      hasStrictFlag: true,
    });
    expect(hasArkWorkflow(root)).toBe(false);
    expect(missingGates(root)).not.toContain(REQUIRED_GATE_WORKFLOW);
    expect(ciNotFailClosed(root)).toMatchObject({
      error: 'ci-not-fail-closed',
      workflowFile: 'turbo.json',
    });
    const { gaps } = collectWeakestLinkGaps(root, { adopted: true, isProducer: false });
    expect(gaps.some((g) => g.id === 'enforcement-ci-not-fail-closed')).toBe(true);
  });

  it('ignores tasks without "ci" tag or with "!ci" opt-out', () => {
    const root = makeTempRepo();
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        scripts: {
          a: 'ark-check --strict-merge',
          b: 'ark-check --strict-merge',
        },
      })
    );
    fs.writeFileSync(
      path.join(root, 'turbo.json'),
      JSON.stringify({
        tasks: {
          '//#a': { tags: ['ci', '!ci'] },
          '//#b': { tags: ['nightly'] },
        },
      })
    );

    expect(inspectVercelCiGate(root)).toMatchObject({
      present: false,
      failClosed: false,
      tasks: [],
      file: null,
    });
  });

  it('parses JSONC comments and trailing commas in turbo.json and supports bare task names', () => {
    const root = makeTempRepo();
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        scripts: {
          'check:architecture': 'pnpm exec ark-check --root . --strict',
        },
      })
    );
    fs.writeFileSync(
      path.join(root, 'turbo.json'),
      `{
        // Vercel CI task with URL-like string "https://vercel.com/ci"
        "$schema": "https://turborepo.org/schema.json",
        /* block comment */
        "tasks": {
          "check:architecture": {
            "tags": ["ci"],
          },
        },
      }`
    );

    expect(inspectVercelCiGate(root)).toMatchObject({
      present: true,
      failClosed: true,
      file: 'turbo.json',
      tasks: [{ task: 'check:architecture', scriptName: 'check:architecture', failClosed: true }],
    });
  });
});
