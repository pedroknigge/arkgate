# Claims matrix — retired 2026-11-29

The full claims matrix (dated 2026-09-06, tree `arkgate@4.8.13`) is retired: it was
20+ releases stale and the release truth it pinned now lives in exactly one place,
[CHANGELOG.md](../../CHANGELOG.md). The full text is recoverable from git history
(`git log --diff-filter=D -- docs/audit/claims-matrix.md`).

What stays true and current here:

- The skill catalog is closed: Domain `ARK_SKILL_NAMES` closes the list, and the
  ACS05 freeze was opened for `/ark-order` as a first-class door
  ([ADR 0036](../adr/0036-skill-catalog-product-capacity.md)). The old redirect
  names are retired; only first-class doors ship.
- The shipped skill set covers Layers + ArkRules + ArkRun + ArkOrder with
  when / not when / handoff, under the filter **Contener · Guiar · Ordenar** —
  contain the write, guide the next step, order leftover mess. `check:agent-skills`
  fails closed if a plane drops out of skill bodies or living hubs.

`docs/field/` (field-adoption kit and evidence notes) was retired the same day for
the same reason; see [docs/plans/README.md](../plans/README.md) for the plan index.

The next audit is a dated report, not a rolling matrix:
[2026-11-29 deep docs audit](2026-11-29-docs-audit.md).
