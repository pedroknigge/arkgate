# ADR 0040: Retire three dead generated-domain patterns

- **Status:** Accepted
- **Date:** 2026-12-06
- **Owner:** ArkGate maintainers
- **Decision scope:** `ark.config.json` DomainModel pattern list

## Context

The DomainModel layer lists three generated CLI artifacts that no longer exist:

- `bin/lib/ark-order-invariants.mjs`
- `bin/lib/ark-order-error.mjs`
- `bin/lib/stable-hash.mjs`

They were retired when the ArkOrder kernel moved into the main package and the CLI
mirror set stopped shipping them (ADR 0031 and the later jscpd/knip cleanup). Every
`ark-check` run now emits three `CONFIG_LAYER_PATTERN_NO_MATCHES` advisories. The
patterns match no included file, so they govern nothing.

## Decision

Remove the three patterns. DomainModel keeps its live patterns, including
`bin/lib/ark-order-types.mjs`, `bin/lib/ark-order-facts.mjs`,
`bin/lib/ark-order-sensors.mjs`, and `bin/lib/persistence-write-hint.mjs`.

Removing a layer pattern is classified as a contract weakening by the team gate,
even when the pattern matches no file. This is therefore a **law-only** change and
requires a contract session, not a mixed product PR.

## Consequences

- `ark-check --strict` runs with zero `CONFIG_LAYER_PATTERN_NO_MATCHES` advisories.
- No file becomes ungoverned: the removed patterns had no matching file.
- If a future file is created at one of those paths, add a fresh pattern then. Do
  not reserve empty houses in the live contract.
- The DomainModel layer is not marked `reserved` or `allowEmpty`; real domain
  sources still classify normally.
