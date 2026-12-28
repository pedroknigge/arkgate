import { defineConfig } from 'vitest/config';

/**
 * A single shard has partial coverage by design. The CI shard jobs collect
 * coverage for the merge step, but must not enforce the global/per-file floors;
 * only the merged run does.
 */
const coverageShard = process.env.ARK_COVERAGE_SHARD === '1';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Fixture trees under tests/fixtures are dogfood samples, not the product unit suite.
    exclude: ['node_modules', 'dist', 'tests/fixtures/**'],
    setupFiles: ['tests/setup/isolateCodexHome.ts'],
    // This is a CLI test suite: most tests spawn `node bin/*.mjs` via synchronous execFileSync.
    // With many parallel worker forks all blocked in a child process at once, the reporter RPC
    // can't get an ACK in the default window on a slow CI runner → "Timeout calling
    // onTaskUpdate" even though every test passes. One worker with isolation off gives one worker↔main RPC
    // channel, no cross-fork contention, generous timeouts. Slower, but deterministic.
    pool: 'forks',
    maxWorkers: 1,
    isolate: false,
    testTimeout: 60000,
    hookTimeout: 60000,
    teardownTimeout: 60000,
    coverage: {
      // Full product surface under unit test (libs + domain/kernel).
      // Only process-entry shells excluded: V8 does not attribute spawn child coverage.
      include: [
        'src/**/*.{ts,js,mjs}',
        'bin/lib/**/*.mjs',
        'bin/ark-shared.mjs',
      ],
      exclude: [
        '**/node_modules/**',
        'dist/**',
        'eval/**',
        'examples/**',
        'tests/**',
        'scripts/**',
        // Generated from the canonical Kernel engine; drift and parity tests still execute it.
        'bin/lib/analysis-engine.mjs',
        // Generated from Domain pure (deepeningCoach.ts); unit tests cover the canonical source.
        'bin/lib/deepening-coach.mjs',
        // Generated from Domain arkOrder* / configExtras; unit tests cover the canonical TS.
        'bin/lib/config-extras.mjs',
        'bin/lib/ark-order-facts.mjs',
        'bin/lib/ark-order-sensors.mjs',
        'bin/lib/ark-order-types.mjs',
        'bin/lib/first-step.mjs',
        'bin/ark-check.mjs',
        'bin/ark-mcp.mjs',
        'bin/ark-mcp-runtime.mjs',
        'bin/ark.mjs',
      ],
      thresholds: coverageShard ? {} : {
        // vitest 5 V8 remap, full suite on Node 24: 83.85% statements (32223/38426),
        // 75.29% branches (29448/39110), 89.82% functions (5441/6057), 87.33% lines
        // (25527/29228). Floors keep about 1.8 pt of headroom under that measurement.
        statements: 82,
        branches: 73.5,
        functions: 88,
        lines: 85.5,
        'bin/lib/write-path-detect.mjs': {
          // vitest 5 measures 100% statements, lines and functions, 94.36% branches.
          statements: 95,
          lines: 95,
          branches: 90,
          functions: 95,
        },
        'bin/lib/write-path-capabilities.mjs': {
          statements: 55,
          lines: 55,
          branches: 50,
          functions: 50,
        },
        'bin/lib/enforcement-profiles.mjs': {
          statements: 85,
          lines: 85,
          branches: 70,
          functions: 55,
        },
        'bin/lib/auto-patch.mjs': {
          statements: 95,
          lines: 95,
          branches: 95,
        },
        'bin/lib/prepare-write.mjs': {
          statements: 95,
          lines: 95,
          branches: 94,
        },
        'bin/lib/safety-diagnostics.mjs': {
          statements: 95,
          lines: 95,
          branches: 93,
        },
        'bin/lib/baseline-key.mjs': {
          statements: 100,
          lines: 100,
          branches: 95,
          functions: 100,
        },
        'bin/lib/graph-cycles.mjs': {
          statements: 100,
          lines: 100,
          branches: 95,
        },
      },
    },
  },
});
