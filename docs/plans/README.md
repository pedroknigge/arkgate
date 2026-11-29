# Plan index

One page for plan status. Plan bodies are not kept here once a plan closes:
the release record lives in [CHANGELOG.md](../../CHANGELOG.md), the decision record
in [docs/adr/](../adr/README.md), and the full text of every removed plan body in
git history (see rollback commands at the bottom).

Bodies are kept for open work, and for shipped plans whose evidence still explains a
live surface.

## Plans with bodies kept

Bodies stay for open work and for shipped evidence that still explains a live surface.

| Plan | Status |
|------|--------|
| [enforcement-truth-at-speed](enforcement-truth-at-speed/README.md) | In progress — engineering slices closed; residual claim gate only (Z09 / RB-11) |
| [arkrules-evolution](arkrules-evolution/README.md) | Shipped in **4.0.0** (`AR01`–`AR19` done); field train progressive |
| [alive-in-six-months](alive-in-six-months/README.md) | `AL01`–`AL04` done on `main` (#147); `AL05` parked field |
| [local-check-worktree-dx](local-check-worktree-dx/README.md) | `LC01` done (#251); slice 2 (dogfood honesty) done in **4.8.15** |
| [orphan-module-advisory](orphan-module-advisory/README.md) | Released in **4.8.25** (`OM01`–`OM07` done) |
| [cross-wall-duplication](cross-wall-duplication/README.md) | Released in **4.8.25** (`DU01`–`DU05` done); `DU06` parked |
| [invariant-mutation-probe](invariant-mutation-probe/README.md) | Released in **4.8.25** (`IP01`–`IP06` done) |

## Shipped / superseded plans (bodies removed 2026-11-29)

Full plan text: `git log --diff-filter=D -- docs/plans/<name>/` in git history.

| Plan | Outcome | Authority |
|------|---------|-----------|
| power-simple-shape | Shipped | [CHANGELOG.md](../../CHANGELOG.md) |
| change-integrity-loop | Shipped 3.1.0 | [CHANGELOG.md](../../CHANGELOG.md) |
| understandable-execution | Closed — shipped 3.4.0 | [CHANGELOG.md](../../CHANGELOG.md) |
| reshape-copilot | Shipped 3.6.0 | [CHANGELOG.md](../../CHANGELOG.md) |
| enforcement-evidence-and-docs-truth | Shipped 4.1.1 (`EH01`–`EH08`) | [CHANGELOG.md](../../CHANGELOG.md) |
| field-gap-closure | Closed 4.1.0 ship window (15/15 critical assertions) | [CHANGELOG.md](../../CHANGELOG.md) |
| workspace-identity-activation-truth | Shipped 4.2.0 (`WI01`) | [CHANGELOG.md](../../CHANGELOG.md) |
| agent-contract-surface-4.3 | Shipped 4.3.0 (`ACS01`–`ACS08`) | [CHANGELOG.md](../../CHANGELOG.md) · [ADR 0036](../adr/0036-skill-catalog-product-capacity.md) |
| improvement-compass | Shipped 4.4.0 (`IC01`–`IC07`) | [CHANGELOG.md](../../CHANGELOG.md) |
| domain-fitness-session-truth | Shipped 4.5.0 (`DF01`–`DF06`) | [CHANGELOG.md](../../CHANGELOG.md) |
| deep-module-coach | Shipped 4.5.5 (`DC01`–`DC04`) | [CHANGELOG.md](../../CHANGELOG.md) |
| field-upgrade-mcp-truth | Shipped 4.5.6 (`FX01`–`FX12`) | [CHANGELOG.md](../../CHANGELOG.md) |
| understandable-ark-4.6 | Shipped 4.6.0 (`PL01`–`PL09`) | [CHANGELOG.md](../../CHANGELOG.md) |
| five-door-autonomy | Shipped 4.6.1 (`SK01`–`SK07`) | [CHANGELOG.md](../../CHANGELOG.md) |
| team-parliament | Shipped 4.6.1 (`TW01`–`TW08`) | [CHANGELOG.md](../../CHANGELOG.md) |
| shared-home-skills-truth | Superseded — absorbed into 4.6.0 (`PL06`–`PL07`) | [CHANGELOG.md](../../CHANGELOG.md) |
| arkrun | Shipped 4.7.0 (`RN01`–`RN17`) | [CHANGELOG.md](../../CHANGELOG.md) · [ADRs 0020–0024](../adr/0020-arkrun-gated-extra-plane.md) |
| one-catalog-one-root | Shipped 4.7.1 (`HS01`–`HS05`) | [CHANGELOG.md](../../CHANGELOG.md) |
| arkorder | Shipped 4.8.0 (`OR01`–`OR07`) | [CHANGELOG.md](../../CHANGELOG.md) · [ADRs 0027–0031](../adr/0027-arkorder-gated-extra-plane.md) |
| arkorder-arkrun | Shipped 4.8.5 (`XP01`–`XP08`) | [CHANGELOG.md](../../CHANGELOG.md) · [ADR 0033](../adr/0033-arkorder-runtime-half-is-arkrun.md) |
| arkorder-valve-loop | Shipped 4.8.6 (`LV01`–`LV09`) | [CHANGELOG.md](../../CHANGELOG.md) · [ADR 0034](../adr/0034-arkorder-valved-loop.md) |
| layer-description-projection | Shipped 4.8.7 (`LD01`–`LD06`) | [CHANGELOG.md](../../CHANGELOG.md) · [ADR 0035](../adr/0035-layer-description-projection.md) |
| observability-tui | Shipped 4.8.8 (`OD01`–`OD04`) | [CHANGELOG.md](../../CHANGELOG.md) |

## Removed evidence, 2026-11-29

`docs/audit/claims-matrix.md` (dated 2026-09-06, tree 4.8.13) and `docs/field/` were
stale maintainer evidence; the surviving note is [docs/audit/claims-matrix.md](../audit/claims-matrix.md).
`docs/archive/roadmap-history.md` was removed; [ROADMAP.md](../../ROADMAP.md) and
[CHANGELOG.md](../../CHANGELOG.md) hold current truth. All are recoverable from git history.

Restore one removed plan body, if ever needed:

```bash
git checkout <merge-base> -- docs/plans/<name>/
```
