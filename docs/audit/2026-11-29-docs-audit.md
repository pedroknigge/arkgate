# Deep documentation audit — 2026-11-29

> Hub: [AGENTS.md](../../AGENTS.md) · Code is source of truth. Docs never override implementation.
> Living-claims note: [claims-matrix.md](claims-matrix.md) (retired 2026-11-29).

- **Date:** 2026-11-29
- **Scope:** project
- **Audit-scope:** full-tree (opt-in) — docs universe = `docs/` + root markdown, `examples/**` excluded
- **Intent:** audit → sync
- **Out:** root
- **Tree:** `8f54cc62` · package `arkgate@4.9.6` · npm `latest` 4.9.6
- **Auditor:** documentation-manager

## Summary

| Verdict | Count |
|---------|------:|
| OK | 20 |
| Partial | 0 |
| Missing | 0 |
| Contradicted | 0 |
| Unverifiable | 0 |

Contradictions and gaps were found and repaired in this pass; the matrix below records the
post-sync verdict. Link sweep at freeze: 124 Markdown files, 733 relative links, 0 broken
(remeasure with the checker in “Method” below).

| Severity | Count |
|----------|------:|
| critical | 5 |
| normal | 15 |

**Top risks (pre-fix):**

1. Front-page release drift: README named 4.9.5 while the tree and npm were 4.9.6.
2. Two hand-kept release indexes (`docs/README.md`, `docs/package-surface.md`) stopped at 4.9.3 / 4.8.11.
3. Three shipped plans still said “not yet released” after 4.8.25.
4. ROADMAP, archive, and ADR 0036 linked to plan bodies and evidence removed on 2026-11-29.

**Recommended next Intent:** none — keep release truth generated and reject new hand indexes.

## Method

- Diff-first helpers plus an explicit full-tree opt-in for the docs universe (captain request: “deep audit”).
- Relative-link sweep over every Markdown file in the universe.
- Structural claims checked against `package.json`, `src/domain/agentSkillsPackage.ts`, `bin/ark-check.mjs --help --all`, `.github/workflows/`, and `CHANGELOG.md` `4.8.25`.
- Commands: `npm run check:release-truth`; `node bin/ark-check.mjs --help --all`; `npm view arkgate version`.

## Code inventory (high level)

| Kind | Evidence (paths / symbols) | Notes |
|------|----------------------------|-------|
| Release truth | `package.json`, `CHANGELOG.md`, `scripts/generate-release-truth.mjs` | 4.9.6 current and published |
| Skill catalog | `src/domain/agentSkillsPackage.ts` → `ARK_SKILL_NAMES` | 14 names |
| CLI flags | `bin/ark-check.mjs` (`--help --all`) | All documented `arkgate-check` flags exist |
| Package surface | `package.json` `exports` / `bin` | Documented exports and bins exist; no missing current surface |
| Plan inventory | `docs/plans/*/README.md` | 7 bodies kept; shipped bodies retired 2026-11-29 |
| Docs links | `docs/**/*.md`, root `*.md` | 733 relative links, 0 broken |

## Claims matrix

| ID | Claim (quote or paraphrase) | Source doc | Code evidence | Anchor path | Anchor symbol | Severity | Verdict | Action |
|----|----------------------------|------------|---------------|-------------|---------------|----------|---------|--------|
| C-001 | Front page points at the current release without a hand version, with a runnable command | `README.md` | npm badge + `npx arkgate start` | `README.md` | — | critical | OK | fixed |
| C-002 | Current release is `arkgate@4.9.6` | `docs/README.md` | `package.json:3`, CHANGELOG head | `docs/README.md` | release-truth block | critical | OK | generated |
| C-003 | Last published is 4.9.6 | `AGENTS.md` | `npm view arkgate version` → 4.9.6 | `AGENTS.md` | release-truth block | critical | OK | generated |
| C-004 | npm `latest` is 4.9.6 and 4.9.6 shipped | `ROADMAP.md` | CHANGELOG `## 4.9.6` + Status line | `ROADMAP.md` | Status date | critical | OK | fixed |
| C-005 | Package surface points to release history, not a stale “current published 4.8.11” | `docs/package-surface.md` | CHANGELOG + `docs/releases/` | `docs/package-surface.md` | Release notes | critical | OK | fixed |
| C-006 | Orphan-module advisory is released in 4.8.25 | `docs/plans/orphan-module-advisory/README.md` | CHANGELOG 4.8.25 “files nothing imports” | `docs/plans/orphan-module-advisory/README.md` | Status | normal | OK | fixed |
| C-007 | Cross-wall duplication is released in 4.8.25; `DU06` parked | `docs/plans/cross-wall-duplication/README.md` | CHANGELOG 4.8.25 “copied across a wall” | `docs/plans/cross-wall-duplication/README.md` | Status | normal | OK | fixed |
| C-008 | Invariant probe is released in 4.8.25 | `docs/plans/invariant-mutation-probe/README.md` | CHANGELOG 4.8.25 `--probe-invariants` | `docs/plans/invariant-mutation-probe/README.md` | Status | normal | OK | fixed |
| C-009 | The skill catalog has 14 names | `docs/develop.md` | `ARK_SKILL_NAMES` length 14 | `src/domain/agentSkillsPackage.ts` | `ARK_SKILL_NAMES` | normal | OK | fixed |
| C-010 | ADR 0036 amends ACS05 from the 4.3.0 train | `docs/adr/0036-skill-catalog-product-capacity.md` | `docs/releases/4.3.0.md` exists | `docs/adr/0036-skill-catalog-product-capacity.md` | Amends | normal | OK | fixed |
| C-011 | ROADMAP links resolve after plan bodies were retired | `ROADMAP.md` | link sweep 0 broken | `ROADMAP.md` | Current queue | normal | OK | fixed |
| C-012 | Archive links resolve to live files | `docs/archive/README.md` | link sweep 0 broken | `docs/archive/README.md` | table | normal | OK | fixed |
| C-013 | Pre-4.6 archive relative links resolve | `docs/archive/CHANGELOG-pre-4.6.md` | `../releases/`, `../use.md`, etc. exist | `docs/archive/CHANGELOG-pre-4.6.md` | — | normal | OK | fixed |
| C-014 | Documented `arkgate-check` flags exist | `docs/*.md`, `README.md` | `arkgate-check --help --all` | `bin/ark-check.mjs` | help | normal | OK | keep |
| C-015 | Documented package exports and bins exist | `docs/package-surface.md` | `package.json` `exports` / `bin` | `package.json` | `exports`, `bin` | normal | OK | keep |
| C-016 | Config fields documented match top-level schema keys | `docs/configuration.md` | `schemas/ark.config.schema.json` | `schemas/ark.config.schema.json` | `properties` | normal | OK | keep |
| C-017 | Surface coverage table names 16 bounded rows | `AGENTS.md` | table rows 16 | `AGENTS.md` | Surface coverage | normal | OK | keep |
| C-018 | Feature-map recipes live at `.cursor/skills/verify-arkgate/` | `docs/feature-map.md` | directory exists | `.cursor/skills/verify-arkgate/` | — | normal | OK | keep |
| C-019 | Plans index statuses agree with ROADMAP/CHANGELOG | `docs/plans/README.md` | 4.8.25 block + ROADMAP `done` rows | `docs/plans/README.md` | status table | normal | OK | fixed |
| C-020 | Retired evidence stays retired, with a live pointer | `docs/audit/claims-matrix.md` | retirement note + git history | `docs/audit/claims-matrix.md` | — | normal | OK | keep |

### Out of scope

- Historical release notes (`docs/releases/*.md`) and `docs/archive/CHANGELOG-pre-4.6.md`
  are date-scoped records. A 4.6.0 note that says “13 names” was true then; it is not a
  current claim.
- `examples/**` gallery fixtures (excluded unless opted in).

## Follow-on plan

- [x] Remove hand-kept release lists from `docs/README.md` and `docs/package-surface.md`.
- [x] Correct shipped-plan status in `AGENTS.md`, plan index, and plan headers.
- [x] Repair retired-body links in `ROADMAP.md`, `docs/archive/`, and ADR 0036.
- [x] Replace the README hard version with the npm badge + `npx arkgate start`.
- [x] Update `q06ReleaseSurfaces` and `layerDescriptionDocs` pins so they assert the one release truth, not stale lists.
- [ ] Captain: archive the shipped `orphan-module-advisory` / `invariant-mutation-probe`
      bodies when their evidence value is spent (`cross-wall-duplication` keeps `DU06` parked).
