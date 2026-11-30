# ArkGate audit — 2026-11-29 (Musk algorithm, read-only)

> **Status:** actions 1–5 are applied in **4.9.7** (PR #432). The numbers below are the **4.9.6 baseline** this audit measured. The applied state is in `CHANGELOG.md` §4.9.7.

Tree: `/Users/pedroknigge/Desktop/ARK/v1` @ `3fb6e708` (main, clean).
Mode: **Audit**. No code, test, schema, or config change.
Target: 4 asks — 100× speed, delete 50%, property test every fixed bug, prove or falsify implicit invariants.

---

## 0. Preflight and baseline

| Check | Result |
|---|---|
| Git state | Clean, main, `3fb6e708` |
| CI at HEAD | Green. Full run 28 min. Build job 26 min 19 s. Test step 24 min 42 s. |
| Local full suite | **Not completed.** First run failed after a Homebrew Node upgrade (`libsimdutf.37` missing). Second run (Node 22.16) exceeded 45 min and was stopped. CI is the correctness baseline. |
| Property + fuzz suite | Green: 12 files, 27 tests, 11 s. |
| `knip` (dead code/deps) | Exit 0. No unused file, export, or dependency reported. |
| `jscpd` (copy/paste) | 0 clones, 0 duplicated lines over 323 files / 109 230 lines. |
| Published payload | 314 files, 1.54 MB tarball, 5.40 MB unpacked. `eval/` is not shipped. |

Measured on this Mac (Node 22.16, Darwin arm64):

| Path | Size | p50 | p95 |
|---|---|---|---|
| `ark-check` cold | 1 000 files | 855 ms | 925 ms |
| `ark-check` cold | 10 000 files | 4 007 ms | 4 070 ms |
| canonical resolved analysis | 10 000 files | 123 ms | 141 ms (budget 185) |
| hook cold fallback | 10 000 files | — | 570 ms |
| hook resident warm | 10 000 files | — | 137 ms |
| doctor cold | 10 000 files | — | 3 429 ms |
| doctor resident warm | 10 000 files | — | 997 ms |

Code mass (tracked lines):

| Area | Lines | Share |
|---|---:|---:|
| tests | 133 052 | 41% |
| bin | 55 259 | 17% |
| src | 47 539 | 15% |
| eval | 33 116 | 10% |
| docs | 17 758 | 5% |
| scripts | 7 133 | 2% |
| templates | 7 425 | 2% |
| schemas + examples + packages | 5 950 | 2% |
| other (root docs, changelog) | ~24 000 | 7% |
| **total** | **324 404** | 100% |

---

## 1. “Make this 100× faster”

### Verdict

A 100× gain is **not available on any measured axis** without removing a guarantee.

- Hook cold 570 ms → 5.7 ms is below Node process start.
- Doctor cold 3.4 s → 34 ms is below a full TypeScript parse of 10 000 files.
- CI 24.7 min → 15 s would need 100 parallel runners and zero setup.
- The 4.9.5 release already took cold check from 75.7 s to 21.9 s (3.45×) and warm to 9.1 s (8.36×) on 10 934 files.

The real 10× is the **feedback loop**, not one process.

### Ranked actions

| # | Action | Baseline | Target | Gain | Ease |
|---|---|---|---:|---|---|
| F1 | Shard the test suite and remove test-time rebuilds of `dist/` | 24 min 42 s | 4–5 min | **5–6×** | Medium |
| F2 | PR fast path: `vitest related` + a fixed critical subset; full suite on main/nightly | 24 min 42 s | ~2 min | **12×** | Medium |
| F3 | Build `dist/` once per job; make tests read-only | 8+ rebuilds | 1 build | ~2 min + removes races | Low |
| F4 | Default the resident doctor where a host process exists | 3.4 s | 1.0 s | **3.4×** (already built) | Policy |
| F5 | Per-file parse worker pool for cold check | 4.0 s | ~1.5 s | 2–3× | High |
| F6 | Replace the full TS program in import-only checks with the lexical scanner | 4.0 s | <0.5 s | 8× | **Reject** — drops the resolved-evidence guarantee |

### F1 evidence (measured)

I ran the suite as 8 parallel `vitest --shard=i/8` processes:

- Wall time: **329 s** (5 min 29 s), down from >45 min locally and 24 min 42 s on CI.
- 4 of 8 shards failed: 10 tests. Cause: tests rebuild the shared `dist/` in the repo root while other shards read it. Example failures: `dist/nestjs/index.js` missing, `.d.ts` missing, hook exit status not 2.
- The repo has a cross-process lock (`tests/helpers/distLock.ts`), but reader tests do not take it. A single worker hides this race.
- `o03CompactStart.test.ts` alone takes 60 s. Shard-by-file-count is unbalanced (127–329 s).

Required before sharding:

1. `npm run build` once in the job, before shards.
2. Remove or gate every test-time `npm run build` (8 files) behind `ARK_TEST_SKIP_BUILD=1`.
3. Make dist readers take the same lock, or accept a read-only dist invariant.
4. Weight shards by recorded per-file time, not file count.

### F2 evidence

`test:z07:pr` already gives a 62 s PR-relevant signal on CI. The full suite still gates every PR. A two-tier gate keeps correctness and cuts wait time:

- PR: related tests + critical subset + typecheck (target < 3 min).
- `main`/release: full sharded suite (target < 5 min).

---

## 2. “Delete half the codebase without breaking anything”

### Verdict

**Not supported by evidence. Reject the 50% target.**

- `knip` finds no dead code. `jscpd` finds no duplication.
- Tests are 41% of tracked lines. Eval and docs add 15%. A 50% cut is only possible by deleting tests, eval evidence, or product planes. The first two violate the audit hard rules. The third breaks the contract.
- Product source (`src` + `bin`) is only 32% of tracked lines. Deleting **all** product code does not reach 50%.

### Safe cuts (measured)

| Cut | Lines | Share | Risk |
|---|---:|---:|---|
| `packages/runtime` (deprecated `@arkgate/runtime`) | 233 | 0.07% | Breaking for a deprecated package. Needs a major and owner approval. |
| 4.8.23 `stars` legacy id path (promised “one release”; now 3 releases old) | ~200 + tests | 0.1% | Existing configs with old ids change meaning. Needs a migration note. |
| Move `eval/` and `examples/` to a separate evidence repo | 36k | 11% | Removes release evidence from this tree. Needs owner approval. |
| **Total without approval** | **<0.2%** | | |
| **Maximum with approval** | **~11%** | | Still not 50%. |

### Better target: cut the change surface, not the line count

The expensive part is not code size. It is repeated edits to the same surfaces:

| Hot surface | Commits (2026) | Root cause |
|---|---:|---|
| `package.json` + `src/version.ts` + `server.json` + q06 test + docs | 201 / 155 / 148 / 156 | Release version is written by hand in 8 files per release |
| `src/domain/layerMatch.ts` | 15 fix commits | Start/monorepo classification patched fixture by fixture |
| `src/domain/diagnosticCatalog.ts` | 17 fix commits | New diagnostic ids added by hand |
| `src/domain/configContract.ts` / `configTypes.ts` | 27 fix commits | Config keys added in several places |

Recommended cuts:

1. One `npm run release:prepare <version>` script. It writes all 8 surfaces and regenerates release truth. Today a release bump touches 8 files and has produced at least 3 truth bugs (4.9.5 status, stale Action pin, README “latest”).
2. One generated diagnostic catalog table from the source constants. Stop hand-editing docs + catalog + tests.
3. Delete the legacy `stars` path at the next release, as already promised.

---

## 3. “Turn every bug we’ve ever fixed into a property test”

### Evidence

Since 2025-06: **116** commits whose subject starts with `fix`.

| Measure | Count |
|---|---:|
| Fix commits that add or update a test | 100 (86%) |
| Fix commits with no test change | 16 |
| — of those, dependency/CI/release/docs only | 11 |
| — product behavior left without a test | ~5 |
| Fix commits that touch `tests/property` or `tests/fuzz` | **1** |

The repo already locks almost every fix with an example test. The gap is that **properties are not fed by bugs**. Converting 116 example tests to properties is not useful. Add properties at the class level.

### Existing property surface

- 7 property files, 5 fuzz files, 27 tests, 11 s.
- 24 deterministic fuzz campaigns, 100 runs each (20–25 for hook payloads).
- Covered: layer match, peer isolation, policy delta, baseline keys, clone detection, invariant coverage/probe, config parse, glob, paths, module resolution, hook payload.

### Proposed properties (10, ordered by value)

| Id | Invariant | Would catch | Status |
|---|---|---|---|
| P01 | Warm facts after config A equal no-cache facts for config B, for **any** A→B | The cache defect in §4 (C3) | **New, fails today** |
| P02 | For any generated workspace config, every included source file has exactly one owner; no catch-all overlap; strict config is green | 9 monorepo-start fixes (#366–#414) | New |
| P03 | Effective root/config resolution is idempotent and never reads outside the effective root | #352, #354, #397 | New |
| P04 | Classification and reporting use one tie-break; a reorder that changes an owner is not “neutral” in policy delta | C1/C2 | New |
| P05 | Slice id is deterministic and never uses the filename; `stars` collisions are reported | #300, #303, #341 | Extend |
| P06 | Every emitted diagnostic id is in the catalog, has a docs anchor, and a non-empty `nextAction` | 17 catalog fixes; 11 remediation fixes | New |
| P07 | Baseline occurrence keys are unique, permutation-stable, and suppress exactly the frozen debt | Existing | Keep |
| P08 | Policy delta is order-invariant only when effective enforcement is unchanged; ack round-trip is exact | Existing (narrow) | Extend |
| P09 | All release surfaces carry one version; CHANGELOG head status matches npm latest | 3 release-truth bugs | New static test |
| P10 | Hook never allows a forbidden write for malformed, truncated, traversal, or outside-root input | Existing fuzz | Keep + truncated host |

P01 is the one to write first. It is small and it fails on current `main`.

---

## 4. “Find implicit invariants, prove them or find counterexamples”

### Verdict

No formal proof is practical here. The gate is a 100k-line TypeScript program with filesystem and Git inputs. A proof assistant (TLA+/Lean) would cost more than the risk it removes. Encode the decidable subset as properties and run them at high volume. Falsification is the deliverable.

### Counterexample C3 — facts cache key is incomplete (high severity)

The disk cache claims: “Never affects semantics or completeness.” That is false for the optional extra planes.

`resolvedFactsEvidenceRequirementsHash(config)` hashes include, exclude, layers, safety, and `arkRun`. It **does not hash `arkRules` or `arkOrder`**. But both gate extraction:

- `classShapes` is extracted only when `arkRulesActive || arkRunActive`.
- ArkOrder plane calls, xi keys, and budget facts are extracted only when `arkOrderActive`.

Reproduction (real resolver, real fixture tree, `cacheDir`):

```text
config absent            evidenceRequirementsHash = fnv1a-96d944ef
arkRules on              evidenceRequirementsHash = fnv1a-96d944ef
arkOrder on              evidenceRequirementsHash = fnv1a-96d944ef
```

Warm the cache with the extra off, then turn the extra on:

| Fact | Warm cache | No cache |
|---|---:|---:|
| `classShapes` (ArkRules on) | 0 | 1 |
| `arkOrderPlaneCalls` (ArkOrder on) | 0 | 1 |
| ArkOrder findings, `domain-import` tree | extra `ARKORDER_MISSING_PLANE` (false positive) | correct set |

Impact: verdicts depend on cache history. A finding derived only from omitted facts can disappear (false green). The action’s cache key includes `ark.config.json`, but its `restore-keys` fallback restores an older cache, and the in-process evidence hash then accepts it. Local `ARK_CACHE_DIR` has the same problem.

Fix: hash the **extraction capability set**, not a hand-picked subset. Include `arkRules` presence/map and the full `arkOrder` extraction inputs (`mode`, `planeRoots`, `managedLayers`, `xiKeys`, `maxXiKeys`, budget/ttl keys). Add P01.

### Counterexample C2 — layer reorder is “neutral” but changes enforcement (low/medium)

`bestLayerName` uses `score > bestScore`, so the first declared layer wins a tie.
`matchingLayersForRelativePath` sorts by score, then layer name.

```text
declared Zeta, Alpha: enforced = Zeta, reporter top = Alpha
declared Alpha, Zeta: enforced = Alpha, reporter top = Alpha
```

Policy delta for the same reorder: `classification = neutral`, `valid = true`, 0 findings, hashes differ (`5eca5abc` → `2ac611b4`). A policy change that moves files between layers needs no acknowledgement.

Mitigation today: `CONFIG_AMBIGUOUS_LAYERS` warns, and `--strict-config` exits 1. So the gate is not silently wrong under the recommended profile. But the two exported functions disagree, and policy delta does not model the change. Fix: one comparator (score desc, then name asc), and a policy-delta finding when a reorder changes an owner.

### Invariants that hold (property probes, 2 000 runs each)

| Invariant | Result |
|---|---|
| A returned layer matches the path and is not excluded (unique names) | Pass |
| `**` matches zero directories for the tested patterns | Pass |
| A bare slice id never uses the filename | Pass |
| `dedupeIncludeEntries` preserves include coverage | Pass |
| `includeCoversWorkspace` follows prefix semantics | Pass |
| Hook payloads fail closed for traversal/malformed shapes | Existing fuzz pass |
| Invariant promotion refuses partial coverage | Existing fuzz + property pass |
| Clone detection finds a planted ≥50-token run and is order-independent | Existing property pass |
| Non-freezable findings never suppress debt | Existing property pass |
| Policy ack matches exact hashes and set-equal finding ids | Existing property pass |

### Unproven, needs a harness

- Symlink/junction escape under every host (partly covered).
- Cache purity for every config pair (C3 disproves it today).
- Layer partition on generated configs (P02).
- Release truth across 8 surfaces (P09).

---

## 5. Ranked actions (impact × ease)

| Rank | Action | Type | Effort | Payoff |
|---:|---|---|---|---|
| 1 | Fix the facts cache key + add P01 | Correctness | 0.5–1 day | Stops history-dependent verdicts |
| 2 | Build once per job; remove test-time rebuilds; shard 8–12 ways | Speed | 1–2 days | 5–6× CI wall; 12× PR signal |
| 3 | One release-prepare script + P09 | Process | 1 day | Cuts 8-file churn and truth bugs |
| 4 | P02 workspace partition property | Quality | 1–2 days | Ends the 8-fix monorepo-start loop |
| 5 | One comparator + policy-delta reorder finding (P04) | Consistency | 0.5 day | Removes order-dependent ownership |
| 6 | Catalog/remediation closure property (P06) | Quality | 1 day | Catches missing id/docs/action |
| 7 | Delete deprecated runtime + legacy stars at next major | Size | 1 day | ~0.2% lines, less maintenance |
| 8 | Parse worker pool (2–3× cold check) | Speed | 3–5 days | Only if cold check is the bottleneck |

Rejected: 100× single-process speed, 50% deletion, “every fix becomes a property”, formal proof.

---

## 6. Before / after (measured vs projected)

| Metric | Before | After actions 1–3 (projected) |
|---|---|---|
| CI test step | 24 min 42 s | 4–5 min |
| PR feedback | 24 min 42 s | ~2 min |
| Shard flakiness | 10 failures in 8-shard test | 0 after build-once |
| Test-time `dist` rebuilds | 8+ | 1 |
| Cold doctor 10k | 3.43 s | 3.43 s (no change in this batch) |
| Resident doctor 10k | 1.00 s | 1.00 s (make it the default where possible) |
| Published files | 314 | 314 (the deprecated package is separate and not in this tarball) |
| Release files per bump | 8 | 1 command |
| Cache verdict | history-dependent | pure |

## 7. Residual risks

- The full local suite was not completed. CI is green at HEAD, but local runtime is unverified (>45 min).
- The 8-shard experiment is not a green baseline. It proves the race, not the final design.
- The cache defect is opt-in (`ARK_CACHE_DIR`, Action `cache: true`). Default runs are not affected.
- Deleting the deprecated runtime or legacy stars needs a major release and owner approval.
- Moving `eval/` or `examples/` out of the tree weakens release evidence. Do not do it without the maintainer.

## 8. Verification done

- `git status`: clean before the audit. This report is the only added file. No product file changed.
- `npx knip --reporter compact`: exit 0.
- `npx jscpd --config .jscpd.json`: 0 clones.
- `vitest run tests/property tests/fuzz`: 27 passed, 11 s.
- 8-shard run: wall 329 s; failures traced to concurrent `dist` rebuilds.
- `scripts/ark-scale-bench.mjs --sizes 1000,10000 --runs 3`: ok, no budget failures.
- `scripts/hook-path-bench.mjs --sizes 1000,10000 --runs 5`: ok, parity true.
- Cache repro scripts: `/tmp/ark-cache-repro.mjs`, `/tmp/ark-cache-e2e.mjs`, `/tmp/ark-cache-hash.mjs`, `/tmp/ark-cache-rules2.mjs`.
- Invariant probes: `/tmp/ark-probe.mjs`, `/tmp/tie.mjs`, `/tmp/pd.mjs`.

No process was left running. No file was deleted. Add-back ratio: not applicable (0 cuts).
