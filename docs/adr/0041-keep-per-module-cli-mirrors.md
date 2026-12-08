# ADR 0041: Keep per-module CLI mirrors; do not bundle the Domain for startup

- **Status:** Accepted
- **Date:** 2026-12-08
- **Owner:** ArkGate maintainers
- **Decision scope:** zero-build CLI generated artifacts and cold-start latency

## Context

The 2026-12 audit proposed collapsing the 43 generated Domain mirrors into one
`bin/lib/domain-engine.mjs` bundle (plus thin shims) to reduce generated files
and duplicated bytes. The pilot was implemented and measured against the
hook/doctor path:

- cold hook fallback: ~148 ms → ~314 ms
- resident hook warm: ~51 ms → ~100 ms
- doctor cold: ~385 ms → ~983 ms
- `ark-check --version`: ~0.07 s → ~0.16 s

The measurements ran while the host was under heavy external load, so they are
not a clean runner baseline. They are still directionally consistent with the
cause: a single bundle makes every CLI load and parse the whole Domain, while
the per-module mirrors load only what the entry point imports.

The pilot was rolled back. The current `domain-engine`-style bundle
(`bin/lib/analysis-engine.mjs`) is different: it is the scanner Kernel bundle
used by the analysis path, not a replacement for every Domain mirror.

## Decision

Keep the per-module generated mirrors. Do not ship a single Domain bundle for
CLI startup. Revisit only with:

1. a clean idle-host benchmark of the same hook/doctor scenarios;
2. a cold-start budget that the bundle can meet;
3. a pilot on one CLI entry, with a kill-switch if cold start regresses.

The 45 generated files remain protected by `generate:cli-pure` /
`check:cli-pure`; the file count is a maintainability cost, not a reason to
regress the write gate.

## Consequences

- The zero-build CLI keeps its current cold-start profile.
- Generated artifacts stay per module and tree-shakable by the Node loader.
- Any future bundle proposal must show a measured cold-start win before it lands.
