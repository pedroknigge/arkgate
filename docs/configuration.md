# Versioned `ark.config.json`

ArkGate treats `ark.config.json` as a versioned product contract, not an untyped settings bag.
The CLI, MCP server, and ESLint plugin all use the same parser, migration, defaults, and validator.

## Start a config

`arkgate start`, `arkgate init`, and every preset emit the current metadata:

```json
{
  "$schema": "https://unpkg.com/arkgate@4/schemas/ark.config.schema.json",
  "schemaVersion": "1.3",
  "include": ["src"],
  "layers": [],
  "rules": []
}
```

`$schema` is for editor completion. `schemaVersion` controls ArkGate's runtime contract and is
independent from the npm package version. Schema **`1.1`** is additive over `1.0` and adds the
optional top-level **`arkRules`** map (ADR 0012). Schema **`1.2`** is additive over `1.1` and
adds the optional top-level **`arkRun`** extra (ADR 0020). Schema **`1.3`** is additive over
`1.2` and adds the optional top-level **`arkOrder`** extra (ADR 0027). Absence of `arkRules`,
`arkRun`, or `arkOrder` changes no Layers / ArkRules verdict. Per-layer structure/invariant
files use sibling schema `arkgate/schema/arkrules` (`schemas/ark.arkrules.schema.json`).
ArkRun and ArkOrder v1 stay **inline** (no sibling file). The plane factory is
`arkgate/order` in the same npm package — not a second install.

For offline editor completion, point `$schema` at the installed file instead:

```json
{
  "$schema": "./node_modules/arkgate/schemas/ark.config.schema.json",
  "schemaVersion": "1.0"
}
```

The same schema is exported through the stable package subpaths `arkgate/schema` and
`arkgate/schema/ark.config.schema.json`. Node tooling can locate it with
`require.resolve('arkgate/schema')`.

## Compatibility and migration

Configs without `schemaVersion` are the legacy shape shipped through ArkGate 1.x and early 2.x.
The loader deterministically projects them through `unversioned → 1.0 → 1.1 → 1.2 → 1.3` in memory by adding
contract metadata and the established defaults. It never rewrites the user's file during a check.
Newly generated
configs always contain the metadata, and unsupported future versions fail at
`$.schemaVersion` instead of being guessed.

Current defaults are:

| Field | Default |
|---|---|
| `include` | `["src"]` |
| `layers` | `[]` |
| `rules` | ArkGate's strict 11-layer deny matrix |
| `exclude` | `[]` |
| `excludeGenerated` | `true` |
| `cyclePolicy` | `"strict"` |
| `dynamicImportAllowlist` | `[]` |
| safety thresholds | zero; opt-ins disabled |

JSON Schema `default` values document the effective behavior. Optional defaults are not written
back to disk.

## Unknown and invalid fields

Unknown fields fail closed at every object level. Diagnostics name the exact JSON path:

```text
Invalid ArkGate config (/repo/ark.config.json):
- $.layers[0].forbiddenGlobal: unknown field
```

The same input cannot pass CI while being silently ignored by MCP or ESLint. In ESLint an
invalid contract (root config or a referenced ArkRules file) is one `configInvalid` error per
linted file with the same validator text; it does not crash the lint run. Invalid JSON, wrong
types, empty required strings, duplicate string-array entries, negative safety thresholds, and
unsupported schema versions also fail before scanning begins.

## Supported fields

Top-level fields:

- `$schema`, `schemaVersion`, `name`
- `include`, `exclude`, `excludeGenerated`, `frameworkOverlay`, **`workspaceExclusions`**
- `layers`, `rules`, `cyclePolicy`
- `dynamicImportAllowlist`, `safety`
- **`stewards`**, **`requireLayerOwners`** — team parliament and layer owners (see
  `layers[].owners` / `requireLayerOwners` below and
  [Team parliament](#team-parliament-law-vs-feature))
- **`workspaceExclusions`** (optional) — declared workspace roots left out of `include` on
  purpose: `[{ "root": "packages/legacy", "reason": "frozen" }]`. Both fields are required.
  A workspace root found through `package.json`, pnpm, Rush, or Lerna that is neither covered
  by `include` nor listed here emits `CONFIG_WORKSPACE_OUT_OF_INCLUDE`; silence would let
  coverage of the included files read as coverage of the repo.
- **`coverage`** (optional) — invariant-coverage scan controls: `testGlobs` (globs that decide
  which files count as tests, in the glob dialect of `layers[].patterns`, replacing the built-in `*.test.*` / `tests/` name heuristic;
  a backslash is a path separator, except before `{`, `}`, `,` or another backslash),
  `maxFiles` (evidence file budget, default `400`) and `coverageRoots` (path prefixes where the
  project declares its runner actually executes tests). Absence is silent unless the tree is
  **adopted** (required CI or `.ark/adoption-stance.json` advisory-only) **and** the catalog
  has domain invariants that want test evidence (`coverage.test` is not `false`) —
  then a missing or empty tests path fails closed
  (`INVARIANT_TESTS_PATH_MISSING`). Either `testGlobs` or `coverageRoots` satisfies the path.
  When any catalogued invariant is **enforced**, `coverage.coverageRoots` is required
  (`INVARIANT_COVERAGE_ROOTS_MISSING`) — `testGlobs` alone is not enough. Silent when no
  invariant is enforced.
  Unknown keys fail closed. **`maxFiles` also bounds structural-hint preload** for
  `orchestration-only`, `thin-adapter`, and `writes-via-aggregate` (the hint loader reuses
  coverage contents when present). There is no separate `arkrules.hintBudget`. When eligible
  governed files exceed that budget, the loader emits `ARKRULE_HINT_BUDGET_EXHAUSTED` with
  exact hinted/governed counts and per-sensor reviewed N/M of scope; `--strict-config` fails
  if an enforced hint sensor cannot see its scope. `--doctor` names this coupling.
  When the coverage budget is hit, `INVARIANT_UNCOVERED` reports the numbers
  (files loaded, tests retained, files discarded at the cap) and names `coverage.maxFiles` as
  the knob that raises it — coverage never claims "never had tests" because of our own cap.
  `maxFiles` is clamped to a hard ceiling of 20000 (the config validator has no
  `maximum` keyword, so a schema bound would be accepted and then ignored). The cap
  bounds files **retained as evidence**, not files opened: a test is read before it can
  be judged for naming an invariant, so the diagnostic reports files read alongside
  files retained.
  Nothing is dropped in silence: files past the budget, files over the 256KB per-file cap,
  unreadable files or directories (permissions, broken symlinks), directories past the walk depth
  limit (8), symlinks whose target resolves outside the project root, and tests naming no
  catalogued invariant are each counted and named in the diagnostic. Those same counts are printed
  on a green doctor ArkRules line and on `--rules-inventory`, not only inside a failing
  `INVARIANT_UNCOVERED` sentence. The walk-depth and per-file byte caps stay internal — they are
  not config keys. A symlinked test is read only
  when its target is inside the root: a file that is not in this repo never proves an invariant
  covered.

  `coverageRoots` closes a false green ArkGate could otherwise produce. Coverage is proven by
  matching an invariant id in the title of a test that is not disabled — a filesystem walk plus a
  text match. The whole id must be there: write `INV-TOTAL: cap`, not `INV-TOTAL-cap`. **ArkGate never
  executes tests and never reads a runner config**, so a test in a folder no runner runs certifies
  the invariant just as well as one that runs. Declaring `coverageRoots` gives ArkGate a second
  declaration to compare the first against: when the only covering test falls outside them, it
  reports `INVARIANT_COVERAGE_OUTSIDE_ROOTS` (advisory) and refuses to promote that invariant to
  `enforced`. Declaring nothing stays silent unless any invariant is already enforced — then
  missing roots fail closed (`INVARIANT_COVERAGE_ROOTS_MISSING`), because otherwise coverage can
  certify a test the project never declared a runner root for.

  ArkGate never executes tests — except the opt-in `arkgate-check --probe-invariants`, which
  you run yourself: it breaks an invariant's `coverage.symbol` on purpose in a temporary copy
  and runs only its covering tests with your own runner. Its committed result
  (`.ark/invariant-probe.json`) can only **refuse** a promotion, never grant one, and it is
  never part of a check or the merge gate. No config key. See
  [Probe an invariant](agent-guide.md#probe-an-invariant).
- **`arkRules`** (optional, schema `1.1+`) — map of layer name → one project-relative path, or a
  list of paths merged into that layer's catalog (`"DomainModel": "arkrules/DomainModel.json"`
  or `"DomainModel": ["arkrules/DomainModel.json", "arkrules/DomainModel.shared.json"]`). A
  string keeps today's behaviour. Keys must match a declared layer. The same effective id in
  two files is `ARKRULE_DUPLICATE_ID` and config load fails closed. Missing or invalid
  referenced files **fail closed**. A `arkrules/*.json` file the map does not reference, and a
  slice file named `arkrules.<Layer>.json` beside governed code that discovery did not read,
  is advisory drift: `ARKRULE_FILE_UNREFERENCED` in check `warnings`,
  `rulesUnderContract.unreferencedFiles` in doctor, and `arkRulesCatalog.unreferencedFiles` in
  MCP `ark_manifest`. It never fails the check. Doctor `rulesUnderContract.bySlice` lists the
  rules a child slice contributed. `ark_place` shows those ids as `sliceRules` next to the layer.
- **`arkRun`** (optional, schema `1.2+`) — inline ArkRun extra (`mode`, `kernelRoots`
  (`compositionRoots` alias), `managedLayers`, `requireDeclarations`). Absence is silent. Unknown keys fail closed.
  `managedLayers` must name existing `layers[].name` values. Empty `compositionRoots` in
  `enforced` mode fails closed (`ARKRUN_MISSING_ROOT`); empty `managedLayers` in `enforced`
  mode also fails closed (direct-new / undeclared / transport-bypass would otherwise no-op).
  Compact starters do not enable this extra. Demotion (`enforced` → `advisory`) or deletion
  is a policy-delta **weakening**. Enforced extra teeth share the CLI / MCP / hook /
  preflight / CI verdict and arm only when the layer plane is classified (same ≥50%
  governed and ≥1 populated-layer floor as ArkRules).
  Kernel factories in a root: `createArkKernel` / `createStrictArkKernel` /
  `createLenientArkKernel`, their `*FromConfig` variants, or `ArkModule.forRoot()` /
  `forRootAsync()` imported from `arkgate/nestjs`. Undeclared-* sensors count only calls
  whose receiver is traced to the kernel (factory-bound local, import from a root module —
  resolved through tsconfig `paths` and barrels that re-export it — a plain alias
  `const kernel = ark`, a `typeof ark` binding, a binding typed `ArkKernel` / `EventBus` /
  publisher from `arkgate/runtime` or `arkgate/nestjs`, its `.eventBus`, a `publisher(..)`
  result), or whose receiver cannot be traced but whose literal name is a kernel-valid
  intent (`Domain.…`, `Application.…`) — `res.send('ok')` or `require.resolve('pkg')` never
  count. Call names are a string literal or a same-file
  `define(..)` / `defineIntent(..)` creator (or string constant); anything else in
  `enforced` mode reports `ARKRUN_INTERACTION_NAME_INCOMPLETE` (partial). See
  [diagnostics](diagnostics.md#ARKRUN_MISSING_ROOT).
- **`arkOrder`** (optional, schema `1.3+`) — inline ArkOrder extra (`mode`, `planeRoots`,
  `managedLayers`, `maxXiKeys`, **`xiKeys`**, optional **`appliesTo`**). Absence is silent.
  Unknown keys fail closed. Import `createOrderPlane` from `arkgate/order` (same package).
  Empty `planeRoots` in `enforced` mode fails closed (`ARKORDER_MISSING_PLANE`).
  `xiKeys` is a repo-wide watchlist of slow names the product already knows (plan,
  protocol, cost-code bound). Empty `xiKeys` leaves `ARKORDER_XI_FIELD_WRITE` silent.
  `maxXiKeys` (default 7) is the Haken cap on one `release()` / `assertXiKeyCap`, not
  a cap on watchlist length: eight named `xiKeys` with `maxXiKeys` 7 is valid.
  `ARKORDER_TOO_MANY_PARAMS` fires when `release()` `keyCount` exceeds `maxXiKeys`.
  Optional `appliesTo` uses the same glob engine as `layers[].patterns`. Absence or
  empty keeps current behavior (every file in `managedLayers`). Non-empty emits
  `ARKORDER_XI_FIELD_WRITE` only when the layer is managed **and** the file matches
  at least one glob. Membership ids and recomputable statuses such as `paid` /
  `overdue` are not keys. Factory options `informationBudget`, `sigmaMaxAgeMs`,
  `store` (`ReleaseStore`), and capacity packs belong on `createOrderPlane`, not this
  extra object. Literal evidence of either still reports statically: a ttl/freshUntil/maxAge
  key in a plane `release` / `proposeRelease` ξ literal (`ARKORDER_XI_TTL`), and a literal
  `allowedKinds` entry denied by a literal `cannotObserve` (`ARKORDER_INFORMATION_BUDGET`).
  Later ξ is `proposeRelease` then `apply` (a stale proposal fails
  `ARKORDER_STALE_PROPOSAL`); `refreshSigma`; ingest
  residual `absorb | escalate_up | hold`. Demotion or deletion is a policy-delta
  **weakening**. Field ingest never mints a pattern.

**Activation is one shape.** ArkRun and ArkOrder both use `mode` + `managedLayers`.
Absence of either extra is silent. They keep different *root* names because they
name different factories: `arkRun.kernelRoots` (`compositionRoots` alias) vs
`arkOrder.planeRoots`. Do not fold them. Canonical: [arkorder.md](arkorder.md#activation-same-shape-as-arkrun).

Layer fields:

- `name`, `patterns`, `exclude`
- **`layers[].description`** (optional) — **app-context caption**: one product sentence for what
  this folder is *in the app*, not architecture jargon. `/ark-place` prints it next to
  the layer name and globs; doctor, coverage, and the HTML report show the same text.
  Changing the sentence does **not** change `policyHash` (same strip as `stewards`) and
  does **not** need a weakening ack. Absence is silent: never fails `--strict-config`,
  never invents a doctor residual, never flips `valid`. Empty string is invalid JSON for
  the field (`minLength: 1`). Compact starters may omit it. `/ark-adopt` writes it when
  the product map or glossary names the house; it does not invent captions. No
  `/ark-describe`.

```json
"layers": [
  {
    "name": "Application",
    "patterns": ["src/application/**"],
    "description": "Purchase requests — from asked to received."
  }
]
```

That sentence is product copy. Not “Rich domain model, business rules, and domain events.”
- **`layers[].trustBoundary`** (optional) — who this folder is for: `public` |
  `auth` | `admin` | `internal`. Anyone, signed-in users, operators, or only
  other code. `/ark-place` prints `trust: public` next to the layer name;
  doctor, coverage, and the HTML report show the same tag. Changing the tag
  does **not** change `policyHash` (same strip as `stewards` and
  `layers[].description`) and does **not** need a weakening ack. Absence is
  silent: never fails `--strict-config`, never invents a doctor residual, never
  flips `valid`. A wrong value (`"trusted"`, empty string) fails the schema.
  Compact starters may omit it. `/ark-adopt` writes it when the product map
  already names that door; it does not invent tags. No `/ark-trust`. This is
  **not** host/CI TLS and does **not** add import-rule teeth.
- **`layers[].owners`** (optional) — who owns this folder: GitHub handles or
  emails (same identity as `stewards`). `/ark-place` prints `owner: @handle`
  next to the layer name; doctor, coverage, and the HTML report show the same
  names. Changing the list does **not** change `policyHash` and does **not**
  need a weakening ack. Absence is silent unless **`requireLayerOwners`** is
  `true`. A display name (`Pedro Knigge`), empty array, or empty string fails
  the schema. Compact starters may omit it. `/ark-adopt` writes it when the
  product map already names who owns the house; it does not invent people.
  No `/ark-owners`. This is **not** import-rule teeth.
- **`requireLayerOwners`** (optional) — when `true`, every live (non-reserved)
  layer must name `owners`. Doctor names the first missing house and the next
  step. `--strict-config` / `--strict-merge` refuse. The write gate denies a
  write into an unowned house (same idea as a folder with no name on the door).
  Absence or `false` is silent. This flag **is** policy teeth (it stays in
  `policyHash`). Flip it on after you have named owners incrementally.

```json
"layers": [
  {
    "name": "Presentation",
    "patterns": ["src/app/**"],
    "description": "Storefront checkout — what shoppers see.",
    "trustBoundary": "public",
    "owners": ["pedroknigge"]
  }
]
```

- **`layers[].entrypoints`** (optional) — public entrypoints for the layer (for
  example `["src/infrastructure/index.ts"]`). When present and non-empty, external
  layers that are permitted to import this layer may only import files matching
  `entrypoints`; importing an internal file outside `entrypoints` is rejected as
  `LAYER_IMPORT_VIOLATION` across `ark-check`, `arkgate/eslint`, `AICodeGate`, and
  `ark-mcp`. Same-layer imports remain allowed. Enabling or narrowing `entrypoints`
  is a `strengthening` policy delta; removing or widening `entrypoints` is a
  `weakening` policy delta. Invalid or zero-match globs emit
  `CONFIG_INVALID_LAYER_PATTERN` / `CONFIG_LAYER_PATTERN_NO_MATCHES`. `ark_place`
  and `ark_prepare_write` project `entrypoints` and `targetEntrypoints` so agents
  know which public surface to import before writing.
- `intentPrefixes`, `forbiddenGlobals`, `mayImportInfrastructure`, `optional`
  — `intentPrefixes` is how the ArkRun kernel maps an intent name to a layer at runtime.
  A layer with a canonical 11-layer name (`DomainModel`, `ApplicationOrchestration`,
  `PersistenceAdapters`, … — what `ark init` writes) and no `intentPrefixes` gets the
  built-in prefixes (`Domain.`, `Application.`, `Adapter.Persistence.`, …), so default configs
  enforce hard observed-layer-flow as-is. A custom-named layer in an `allowed: false` rule
  with no `intentPrefixes` cannot map any intent: `createStrictArkKernelFromConfig` /
  `createArkKernelFromConfig` still build (strict default) and record one
  `layer.observedFlowUnresolvable` audit record (`ARKRUN_LAYER_FLOW_UNRESOLVABLE`), and
  `ark-check --doctor` lists those layers when the `arkRun` extra is on. Passing
  `enforceObservedLayerFlow: 'hard'` explicitly throws `ArkKernelConfigError` instead.
  `peerIsolation` rules are file-path slice walls; runtime flow (producer/intent names only)
  does not evaluate them.
- `reserved` / `allowEmpty` — future houses whose globs match nothing yet. `--strict-config` does not fail; `CONFIG_LAYER_PATTERN_NO_MATCHES` (typo warning) is skipped. A typo warning fires only when the glob is not reserved.
- `capabilities: { deny: [...] }` — opt-in effect walls over the seven capability ids
  (`network`, `filesystem`, `clock`, `randomness`, `environment`, `process`, `persistence`);
  `pure: true` is the shorthand that denies all seven. Absence changes no verdict.

**Day-to-day maintenance:** new modules that land under an existing layer `patterns` glob need **no**
config edit. Edit `ark.config.json` when you add a layer, change who may import whom, cover an
ungoverned path under `include`, or adjust capabilities / forbidden globals. Optional ArkRules
`invariants[].appliesTo` globs only narrow *which files* a named invariant considers inside that
layer — they do not replace Layers placement. Empty `appliesTo: []` fails closed; zero-match globs
warn or fail by mode (`ARKRULE_SCOPE_EMPTY`). Product path: [use.md — New modules vs config edits](use.md#new-modules-vs-config-edits).

`forbiddenGlobals: ["process"]` covers the ambient binding plus exact runtime imports from
`process` and `node:process`. It does not imply the broader `process` capability wall: subpaths
and `child_process` remain outside this narrow dual, and statement-level `import type` /
`export type` declarations are excluded. Declare `capabilities.deny: ["process"]` when the whole
process module-capability family must be denied.

Rule fields:

- `from`, `to`, `allowed`, `message`, `peerIsolation`, `sliceFolders`, `sliceIdentity`,
  `sharedRoots`, `allowedCrossSlice`, `sharedImportsSlice`, `childSlices`
- `peerIsolation: true` + `allowed: false`: deny only when slice ids differ; same-slice allows
  when both paths classify. Applies to **any** declared `from`→`to` pair, not only self-edges.
  Missing paths, empty slice folders, or unclassifiable slices **fail closed** (deny — cannot
  prove same-slice).
  The wall denies imports; status details (`--doctor --all`) list code copied across it
  (`doctor.crossWallDuplication`, advisory, no config key).
- `sliceFolders` is a bare name or a starred prefix. A bare name (`features`) stays an
  unanchored one-segment match: `src/lib/features/projects/rfi/x.ts` with `["features"]` is
  `features/projects`. The next segment is never a filename, so
  `src/components/features/projects/rfi-status-pill.tsx` with `["projects"]` is not a slice.
  A starred prefix (`lib/features/*/*`) is anchored like `sharedRoots` — it starts the
  repo-relative path, or sits one segment in after `src/` or `app/`. Each `*` binds one
  directory and never the filename. With `sliceIdentity` `path` (the default, also
  when the key is absent) the slice id includes the literal prefix plus those
  star bindings (`lib/features/projects/rfi`), so parallel trees get different ids.
  A file directly under `lib/features/projects/` stays `lib/features/projects`. A path
  off that prefix (`src/app/api/projects/...`) is not that slice.
- `sliceIdentity` is `path` or `stars`. Absent and `path` are the same: today's ids,
  byte for byte, so baselines and `allowedCrossSlice` keep working with no migration.
  `stars` names a starred prefix as the last literal plus every star binding. It
  drops only the literals before the last literal; a star before it is kept, so
  `modules/*/api/*` binds `orders/api/v1` and `users/api/v1`, never one shared `api/v1`.
  arkgate 4.8.23 dropped that star too (`api/v1`). A `sliceAliases`
  `to`, an `allowedCrossSlice` entry, or a `childSlices.allowedCrossSlice` entry written
  against the 4.8.23 id still loads and keeps its 4.8.23 verdict: a legacy alias target
  (`api/v1/x`) joins the universe whose 4.8.23 id it names on each edge, and a legacy
  allowance still clears the edges it cleared. ark-check warns `CONFIG_SLICE_LEGACY_STARS_ID`
  (`failsStrict: false`) and names the new id to write (`orders/api/v1/x`, or one entry
  per module when several modules share that old id). A legacy alias target is rejected at
  config load only when it maps to more than one universe shape of the rule
  (`maps to more than one universe shape`). Rewrite these entries: a later release can
  drop the legacy form.
  `lib/features/*/*` and `lib/repositories/features/*/*` both yield
  `features/projects/rfi`, so one feature has one id across parallel trees. Bare names
  (`features`) are unchanged. Doctor warns when two different prefixes bind as the
  same id, and the warning names both paths (`admin/features/*` and `public/features/*`
  both bind as `features/*`). That warning is advisory. Unrelated trees that share a
  last folder name should stay on `path`.
- `childSlices` is an optional inner wall on a `peerIsolation` rule. It runs only with
  `peerIsolation: true` and `allowed: false` on the same rule. Elsewhere it is inert: config
  load still accepts it (4.8.23 did), and ark-check warns `CONFIG_CHILD_SLICES_INERT`
  (`failsStrict: false`) with the fix — add both flags to the rule, or remove `childSlices`.
  Absent means today's
  universe wall, byte for byte: no `reasonId`, same messages, same doctor output.
  `sliceFolders` names the children. `sliceIdentity` is the same `path` | `stars` choice, and
  the child id must extend the universe id. With `"sliceIdentity": "stars"`, `lib/features/*/*`
  yields child ids like `features/projects/rfi` under the universe id `features/projects`. Under
  the default `path` identity the child id keeps the full prefix (`lib/features/projects/rfi`),
  which does not extend a bare-name universe id such as `features/projects`: the check warns
  `CONFIG_CHILD_SLICE_EXTENDS` and the child wall stays off. Pair a bare-name universe with
  `"sliceIdentity": "stars"` on `childSlices`. A flat file whose child id does not grow
  past the universe id is universe common. So is a `commonFolders` directory (a name such as
  `domain`) **directly under the universe**: `lib/features/projects/domain/**`. A folder of
  that name inside a child (`lib/features/projects/rfi/domain/**`) belongs to that child, so a
  sibling that imports it is `CROSS_SIBLING_SLICE` and the child's own `domain/` may import
  its own feature. A child may import universe common code. Common code may import a child only when
  `parentMayImportChild` is true (default false). `siblings` is `deny` (default, also when the
  key is omitted), `advisory`, or `{ "default": "deny" | "advisory", "enforce": [...] }`.
  The universe wall runs first. A denied cross-universe edge is
  `reasonId` `CROSS_PARENT_SLICE` and is never advisory. A denied sibling edge is
  `CROSS_SIBLING_SLICE`: an error when `siblings` is `deny` or `{ "default": "deny" }`,
  a warning (`failsStrict: false`) when `advisory`. With `{ "default": "advisory", "enforce" }`,
  a crossing whose importer is listed is an error. Every other sibling crossing stays a warning.
  `enforce` entries are child slice ids (`features/projects/rfi`) or subtree paths
  (`lib/features/projects/rfi` or `src/lib/features/projects/rfi`). A child id matches that
  importer's child id. A path matches when the importer file sits in that directory.
  Bare names do not match. `*` is not a wildcard on this list. `default: "deny"` denies every
  sibling crossing; the list cannot loosen it. Advisory is advisory on day 1: with
  `--baseline` (or an `--against` base), the anti-growth ratchet is judged **per rule** and
  only over advisory crossings. `siblings.ratchet` on the object form picks it:
  absent — on only when the baseline in use already records at least one advisory
  crossing of that rule, and then only a crossing past that recorded count fails (an empty
  baseline, or one frozen before the child wall, promotes nothing). The recorded count is
  what the baseline holds for that rule: a key whose crossing was removed still counts when
  the rule still classifies that edge as an advisory sibling crossing, so swapping one
  recorded crossing for a new one keeps the count and stays a warning; `true` — any unrecorded
  advisory crossing fails whenever a baseline is in use (the durable lock); `false` — measure
  only, never fails (doctor `slices.crossSibling` still counts). A recorded enforced crossing
  never switches the advisory ratchet on. A promoted finding says why and names
  `ratchet: false`. `enforce` importers and `default: "deny"` stay errors either way. Doctor
  `productHonesty` applies the same ratchet as `ark-check --baseline`. `ratchet: false` is a
  weakening policy delta and `ratchet: true` a strengthening one. arkgate 4.8.23 and older
  reject `ratchet` (`unknown field` at `$.rules[n].childSlices.siblings.ratchet`).
  `childSlices.message` is the text for inner-wall findings (`CROSS_SIBLING_SLICE` and
  universe common importing a child). The rule `message` stays the universe-wall text
  (`CROSS_PARENT_SLICE` and the fail-closed denies). Without `childSlices.message`, an
  inner-wall finding gets ArkGate's own default text; it never reuses the rule message.
  Every surface uses the same choice: ark-check / CI, the write hook, MCP `validate_code`,
  ESLint, and `analyzeProject` / prepare-change. Editing it is not a policy delta. arkgate
  4.8.23 and older reject it (`unknown field` at `$.rules[n].childSlices.message`). The baseline key stays `ruleId|file|fromLayer|toLayer|target` and does
  not include `reasonId`. `productHonesty.finished` stays false while any child wall is
  advisory, including `{ "default": "advisory", "enforce": [...] }`. The list does not finish
  the house. Doctor `slices` is `{ crossParent, crossSibling, pairs }` for the directed universe
  pairs that occur. A child id that does not extend its universe id warns
  `CONFIG_CHILD_SLICE_EXTENDS` and is treated as universe common. arkgate 4.8.22 and older
  reject `childSlices`. Ark warns `CONFIG_CHILD_SLICES_VERSION` only when the repo pins such
  an older arkgate: an exact `package.json` dependency, the installed `node_modules/arkgate`,
  `package-lock.json`, a `scripts/*hook*` / `.husky` / host hook command, or a CI workflow
  (`pedroknigge/arkgate@vX.Y.Z` or its `version:` input). The finding points at that file and
  line and says which version to bump to. Without such evidence it is silent. Ranges
  (`^4.8.0`) are not evidence; pnpm/yarn lockfiles are read through the installed copy. The
  same check covers `sliceIdentity` (4.8.21), `sharedImportsSlice` (4.8.20),
  `"deny-cross-parent"` (4.8.23), and the keys added after 4.8.23 (`stopAt`,
  `childSlices.message`, `siblings.ratchet`). A build that still types `siblings` as
  the string enum `deny | advisory` rejects the object at config load
  (`must be one of deny, advisory` at `$.rules[n].childSlices.siblings`). It does not ignore
  the object. No published release through 4.8.22 accepts `{ default, enforce }`. Ship that
  form only on a release that includes it.
  `childSlices.allowedCrossSlice` is a directed list on the child block only:
  `{ "from": "features/projects/*", "to": "features/projects/d2d-item" }`.
  `*` matches one whole path segment. `**` and a partial segment (`feat*`) are
  rejected at config load. A bare name (no `/`) is rejected, because it is
  ambiguous across universes. The list clears only a `CROSS_SIBLING_SLICE`,
  and only after the universe wall has allowed the edge. It never clears
  `CROSS_PARENT_SLICE` or `CROSS_PARENT_VIA_SHARED`. A pattern that can name
  two universes (`features/*/*` to `features/management/eos`) leaves the
  cross-parent finding in place and warns `CONFIG_CHILD_SLICE_CROSS_UNIVERSE`
  (`failsStrict: false`). The universe `allowedCrossSlice` does not read this
  list and still treats `*` as a literal slice id, byte for byte with 4.8.22.
  Adding an entry is a weakening policy delta. Removing one is strengthening.
  Additions and removals together need a judgment. A wildcard that widens a
  literal entry is weakening and needs the same acknowledgement. A build that
  accepts `childSlices` and still rejects unknown fields fails at config load
  (`unknown field` at `$.rules[n].childSlices.allowedCrossSlice`). It does not
  ignore the key. No published release through 4.8.22 accepts the wildcard.
  Ship it only on a release that includes this field.
  `childSlices.sliceAliases` maps files that sit outside every slice folder onto
  a child that already exists: `{ "from": "lib/compliance/**", "to": "features/projects/compliance" }`.
  A `from` without a wildcard in its last segment is a folder form and also covers
  everything under it, as `sharedRoots` does (`lib/compliance` equals `lib/compliance/**`).
  `to` must match a universe `sliceFolders` shape of the rule, plus one child segment.
  A bare name, a universe id alone, a target outside every universe shape, and a
  wildcard in `to` are rejected at config load (`child of a universe shape`); under
  `"sliceIdentity": "stars"` a target written against the 4.8.23 id loads with a
  `CONFIG_SLICE_LEGACY_STARS_ID` warning (see `sliceIdentity` above). Config
  load cannot see the tree, so it checks only the shape: doctor marks an alias move
  whose target universe no scanned file belongs to (`unknownUniverse`, "check for a
  typo"). The source glob may cover only files the slice folders do not already classify. Overlap with a
  universe `sliceFolders` entry or a child `sliceFolders` entry is rejected
  (`overlaps a slice folder`). Two aliases that can match one file are rejected
  (`two slice aliases match the same file`). An aliased file takes the target
  universe id and the target child id for both walls, so an import into another
  universe is `CROSS_PARENT_SLICE` and an import into another child of the same
  universe is `CROSS_SIBLING_SLICE`. Same-child imports and imports into that
  universe's common folders follow the existing child wall. Doctor lists every
  unpinned alias as an owed move: the source glob, the target slice, the destination
  folder, and the files. The section says those files are not finished.
  `"pinned": true` lists the alias under pinned instead. `reason` (for example
  `"framework-route"`) is the label doctor prints. A reason alone does not pin.
  A pinned route is not `slice-alias-debt` and does not clear any other honesty
  reason, so `productHonesty.finished` stays false while real debt remains.
  `childSlices.arkRulesFile` is a filename at each child root the wall already
  resolved (`"arkrules.<Layer>.json"`). `<Layer>` is the only token. The file is
  law: it enters `policyHash`, and a path added or removed is one
  `arkrules-ref-added` or `arkrules-ref-removed`. The effective id is
  `<childId>#<localId>`. Omitting `appliesTo` scopes the rule to the slice
  directory. An explicit `appliesTo` outside that directory is
  `ARKRULE_SCOPE_ESCAPES_SLICE` and config load fails closed. A filename
  `arkrules.<Layer>.json` is a law path for mixed-law classification. An older
  build rejects the array form, `arkRulesFile`, `pinned`, and `reason` at config
  load. Aliases
  are debt while any unpinned alias remains. `productHonesty.finished` stays false while that debt, or any other honesty reason, remains.
  Adding aliases is a strengthening policy delta (unclassified files come under
  the walls). Removing them is weakening (those files leave the walls) and needs
  the same hash-bound acknowledgement as any other weakening. Additions and
  removals in one change, including a retarget, are judgment-required. A folder
  edit already asks for a judgment and covers the alias list. The baseline key
  stays `ruleId|file|fromLayer|toLayer|target` and does not include `reasonId`.
  The write hook, ESLint, snippet analysis, ark-check, and CI all see the alias
  through one resolver. There is no skip flag. arkgate 4.8.22 and older reject
  `childSlices`. A build that accepts `childSlices` and still rejects unknown
  fields fails at config load (`unknown field` at `$.rules[n].childSlices.sliceAliases`).
  It does not ignore the key. No published release through 4.8.22 accepts
  `sliceAliases`. Ship a config that sets it only on a release that includes
  this field. The write hook, ESLint, snippet analysis, ark-check, and CI all
  see the per-edge decision. In ESLint an error-level crossing reports on
  `ark/no-domain-infra-imports` and an advisory (warning) crossing reports on the
  warn-level `ark/architecture-advisory`, because ESLint severity is per rule id
  ([ai-gates — ESLint](ai-gates.md#eslint-editor-feedback--bounded-parity-envelope)).

  Doctor may suggest moving a flat file that sits at universe level when
  exactly one child slice imports it. The card names the file, that child, and
  a destination folder inside the child that keeps the file's layer. It is a
  suggestion. It is not a config field, not a finding, and not an ark-check
  result. The importers come from the same resolved graph ark-check uses (tsconfig
  path aliases included). A file two children import stays where it is, and so
  does a file that anything outside that one child imports (universe common, a
  shared root, another universe, another layer). A move that the walls would deny
  for any recorded importer is never suggested.

```jsonc
{
  "from": "ApplicationOrchestration",
  "to": "PersistenceAdapters",
  "allowed": false,
  "peerIsolation": true,
  "sliceFolders": ["lib/features/*/*", "lib/repositories/features/*/*"],
  "sliceIdentity": "stars"
}
```

#### Cross-layer slice walls (already in the engine)

A slice wall on a cross-layer edge is a `peerIsolation` rule on that `from`/`to` pair
(`allowed: false`). There is no slice-wide engine mode and no new skill name.
`sliceIdentity` only changes how a starred prefix is named. `findDeniedEdgeDecision`
already applies `peerIsolation` to any declared pair
(same-layer or cross-layer) — locked on `EdgeRule` and `findDeniedEdgeDecision` in
[`src/domain/layerMatch.ts`](../src/domain/layerMatch.ts). There is no dedicated ADR to add.

A feature slice is often cross-layer. Classic Application→Domain is allowed by omission, so
`ApplicationOrchestration/management` importing `DomainModel/projects` is invisible to an
Application→Application wall. Declare the cross-layer pair with the same `sliceFolders` /
`sharedRoots` as the same-layer wall:

```jsonc
{
  "from": "ApplicationOrchestration",
  "to": "DomainModel",
  "allowed": false,
  "peerIsolation": true,
  "sliceFolders": ["features"],
  "sharedRoots": ["ui", "hooks"]
}
```

Domain files that do not resolve to a slice **fail closed** unless they sit under a declared
`sharedRoots` entry. Do not invent a sixth rule shape for this.

#### Declared peerIsolation exceptions (4.8.4)

Fail-closed denies on **absence of evidence**, so in a repo that legitimately keeps shared code
outside `features/<slice>/` (a `ui/`, `hooks/`, `lib/permissions/` tree) every shared file reads as
a violation — thousands of them, none a real cross-slice import. That is ArkGate reporting *our*
inability to place a file as a fact about *your* code. Two declarations fix it, and a declaration
is evidence:

```jsonc
{
  "from": "Features", "to": "Features", "allowed": false, "peerIsolation": true,
  "sliceFolders": ["features"],
  // Roots this repo keeps shared on purpose — no longer "unclassifiable".
  "sharedRoots": ["ui", "layout", "providers", "hooks", "lib/permissions"],
  // Directed slice→slice edges this repo wants. One entry = one direction.
  "allowedCrossSlice": [{ "from": "features/checkout", "to": "features/catalog" }]
}
```

- `sharedRoots` is **anchored**: the root must start the repo-relative path, optionally after a
  single conventional source folder (`src/`, `app/`). So `ui` covers `ui/button.tsx` and
  `src/ui/button.tsx` but **not** `modules/a/ui/x.tsx` — an unanchored root would exempt a whole
  tree you never declared. Write a deeper or monorepo root out (`packages/web/src/ui`) or glob it
  (`packages/*/src/ui`). Matching is case-insensitive; a bare `*` or `**` is refused, because one
  character must not disable fail-closed. A path that still resolves to a slice keeps its slice —
  `features/auth/ui/form.tsx` stays `features/auth`. Shared roots are a sink: a slice may import
  a shared root, and a shared root may import a slice unless the rule sets `sharedImportsSlice`
  to `"deny"`. That hop is direct only — `allowedCrossSlice` does not excuse it. A green
  `ark-check` prints one line per layer edge (the count and three examples) and says the
  wall is direct-only. Every edge stays in `ark-check --json` and `ark-check --doctor`.
  `"deny-cross-parent"` does not change that direct hop: it stays a `SHARED_IMPORTS_SLICE`
  warning. It adds a whole-graph finding when a slice reaches a **different** universe
  only through a shared root (`reasonId` `CROSS_PARENT_VIA_SHARED` on
  `LAYER_IMPORT_VIOLATION`). A shared hop that stays inside one universe is not a finding.
  That pass runs in `ark-check` and CI. The write hook and ESLint see one edge at a time
  and do not block it. arkgate 4.8.22 and older reject the value at config load (`must be
  one of deny`). They do not ignore it and they do not treat it as `"deny"`.
  A universe edge the importer's rule declares in `allowedCrossSlice` (directed) is not
  reported through a shared root either: it is the same dependency the direct wall
  already allows. `childSlices.allowedCrossSlice` still never clears it.
  In a DI app the composition root (bootstrap, registrations) has to sit under
  `sharedRoots`, and every slice that asks the root for a service then "reaches" every
  universe the root registers. Name those files in the object form:
  `"sharedImportsSlice": { "mode": "deny-cross-parent", "stopAt": ["kernel/bootstrap.ts",
  "kernel/registrations/**", "lib/feature-registrations.ts"] }`. The walk never starts at
  or passes through a stop file, so a path through it is not a crossing. A `stopAt` entry
  matches like a shared root (anchored, optional leading `src/` or `app/`, a plain folder
  covers its subtree) or like an alias glob (`kernel/registrations/**` against
  `src/kernel/registrations/x.ts`). Config load rejects an entry that covers the whole
  tree (`*`, `**`, `src`, `src/**`, `app/**`, `*/**`) or a whole layer root of that rule
  (layer `src/lib/**` with `lib/**`), since it would stop every shared node and silence
  the walk: `must not cover the whole tree` / `must not cover a whole layer root of this
  rule`. A stop file must still
  sit under `sharedRoots`; `stopAt` does not classify files and does not silence the direct
  `SHARED_IMPORTS_SLICE` warning. A slice destination that matches a stop is still reported.
  Each finding carries `via` (the shared hops). Doctor `sharedWalkHubs` names a shared file
  that sits on at least half of ten or more such findings — a likely composition root. That
  is advisory, not a finding. Adding stops is a weakening policy delta
  (`shared-walk-stop-added`), removing them strengthens, both together need a judgment. The
  string forms are unchanged. arkgate 4.8.23 and older reject the object at config load
  (`must be one of deny, deny-cross-parent`).
- `allowedCrossSlice` entries match a full slice id (`features/catalog`) or a bare slice name
  (`catalog`), and only in the direction written. The reverse edge still denies. A bare name
  matches that name under **any** slice folder, so in a repo with several slice parents
  (`features/auth` and `modules/auth`) write the full id — `features/auth` — or the
  declaration allows more edges than you meant.
- Everything else is unchanged: two different slices with nothing declared still deny, and a file
  that is neither in a slice nor under a declared shared root still **fails closed**.
- The denial now names which reason fired — `cross-slice edge features/a → features/b` (a fact
  about your code) versus `unclassifiable path (src/widgets/x.tsx)` (a fact about our evidence).
  `no slice folders` and `no path evidence` are the two remaining evidence reasons. A rule-level
  `message` override no longer hides it: the reason is appended to your text, not replaced by it.
  The write hook and MCP `validate_code` say the same, and for an evidence reason their fix
  asks you to move the file into a slice or declare its root in `sharedRoots`.
- Both declarations are **weakening** changes in the policy delta (`arkgate-check --strict-merge`
  with `--policy-base <file>` / `--policy-base-ref <ref>`, or MCP `ark_policy_delta`)
  (`shared-roots-added`, `cross-slice-allowance-added`), so a policy review sees them. Both are
  inert on a rule without `peerIsolation: true`, and policy-delta stays silent about them until
  the wall exists.

**The recommended model is still to promote a genuinely shared slice to its own layer** and let
the layer edges carry it: a one-way peer import between slices is a DAG the layer graph cannot
see. `sharedRoots` and `allowedCrossSlice` exist so ArkGate can enforce a design that made the
other choice deliberately, not so slices can drift into a mesh.

### Type-only edges (placement debt)

`import type` / `export type` and pure type-only named bindings are **type placement debt**, not
runtime coupling. They still appear on the **violations** list with `typeOnly: true`,
`failsStrict: false`, and adapter diagnostic **severity: warning** so doctor/HTML keep
`violations.typeOnly` / `typeEdgePolicy` honest — but they **do not** fail merge/exit, library
`valid`, or preflight the way **value** edges do. ESLint reports them as warnings on
`ark/architecture-advisory`, not as errors. **Exception:** `peerIsolation` slice
boundaries stay hard even for type-only. A value import of a pure-type barrel is still a value
edge (not soft-skipped). Prefer placing shared types in a **SharedTypes** (or owning) layer
both sides may import. Optional starter: [`templates/layers/shared-types.starter.json`](../templates/layers/shared-types.starter.json)
(layer globs + allow rules). Doctor always emits `violations.typeEdgePolicy`; plan groups type-only
steps under `plan.typeOnlyGroup` when volume is high.

### Next.js API shell (framework overlay / presets)

When Next is detected, **`app/api/**` and `pages/api/**` classify as Application
orchestration**, not Presentation. UI routes stay Presentation. More-specific Application
globs win over broad `**/app/**` Presentation patterns. Reserved `app/api` globs may still
appear on `ui-surface` / monorepo presets so a later Next route classifies correctly;
**layer captions** mention Next App Router / Pages API / `app/api` only when Next is
actually present. Library and package-monorepo start keep library-native captions.
An app-local `auth/` directory under a UI source root is Application, so an App Router
route can import `src/auth/server.ts`. The monorepo preset allows Application → Persistence
and Presentation → Persistence. Domain still must not import Persistence.
See [brownfield adoption](brownfield-adoption.md#nextjs-honesty-default-overlays--ui-surface--monorepo).

### ArkRules dual plane (when `arkRules` is present)

| Plane | What it is | Merge teeth |
|-------|------------|-------------|
| **Layers** | Inter-layer import graph | Always on |
| **Structure sensors** | Intra-layer heuristics | Only `mode: "enforced"` |
| **Invariants** | Catalog + coverage evidence (not a business runtime) | Only enforced + proven-uncovered |
| **ArkRun** (opt-in extra) | Kernel usage + complete declarations | Only `arkRun.mode: "enforced"` when classified |
| **ArkOrder** (opt-in extra) | Frozen pattern; first freeze `release()`, later ξ is `proposeRelease` then `apply` (no `update`) | Only `arkOrder.mode: "enforced"` when classified |

Absence of `arkRules`, `arkRun`, or `arkOrder` adds **no** extra merge teeth. **Advisory** structure sensors, advisory
invariants, advisory ArkRun, and advisory ArkOrder also add **no** merge teeth (FG-ARKRULES-ADVISORY-ONLY / ADR 0020 / ADR 0027) — packing every starter
`arkrules/*` file does not make merge fail structure alone. Enforced structure/invariants/ArkRun/ArkOrder arm
`mergePlanes.extraMergeTeeth` only when the layer plane is honestly classified
(governed ≥ 50% and ≥ 1 populated layer); empty classification never gets extra-plane teeth
(P1M-EXTRATEETH-EMPTY-GRAPH). Extra planes **never** merge into one architecture
score. Doctor exposes `rulesUnderContract.mergePlanes` (including `mergePlanes.arkRun`) for which plane can fail,
and a dedicated `doctor.arkRun` section that is always `notAScore`. ArkOrder skip findings are
`ARKORDER_*` diagnostics on that same extra-teeth floor.

Safety fields:

- `maxTsSuppressions`, `maxAnyCasts`
- `allowInMemory`, `allowDisabledPeerIsolation`

The packaged JSON Schema is authoritative for types, constraints, defaults, and the unknown-key
policy.

## ArkRules (intra-layer, opt-in)

Sibling schema export: `arkgate/schema/arkrules` (`schemas/ark.arkrules.schema.json`).

**Two planes (never one score):**

| Plane | Question | Where |
|-------|----------|--------|
| **[Layer]** (inter-layer) | Who may import whom? Pure / forbidden globals / capabilities? | `layers[]` + `rules[]` |
| **[ArkRules]** (intra-layer, opt-in) | How is code shaped *inside* a layer, and which named business policies are catalogued with coverage evidence? | `arkRules` map + `arkrules/<ExactLayerName>.json` |

Absence of `arkRules` is valid: only the Layers plane runs; inter-layer verdict is unchanged.

Each `arkrules/<Layer>.json` may declare:

| Section | Purpose | Modes | What it really enforces |
|---------|---------|--------|-------------------------|
| `structure[]` | Closed sensor ids (e.g. `orchestration-only`, `thin-adapter`, `writes-via-aggregate`, `aggregate-private-state`, `always-valid-factory`, `domain-event-on-mutation`, `no-anemic-model`) | `advisory` (default) or `enforced` | **Heuristics of module shape** — not proof that logic was extracted to Domain. `writes-via-aggregate` is a driver import plus a write token, or a SQL write head inside a tagged template, in the declaring layer (ADR 0032). A public parameter property (`constructor(public total: number)`) is public state, a `#name` member is private, and `this.n++` and `this[key] = v` are mutations. `domain-event-on-mutation` evaluates public/protected entrypoints through `this.<helper>()` calls: a private helper is covered by its caller, and the finding points at the public method that must record or guard. Tier-2 sensors (`no-anemic-model`) stay advisory-only (cannot promote to enforced). Class shapes come from a tokenizer that skips strings, comments, template literals and regex literals; a class it cannot walk to its end is reported as `shape analysed until character N` (an error under an enforced sensor), never passed in silence. |
| `invariants[]` | Stable ids + description + `coverage` (`test` / `symbol`) + optional `appliesTo` globs | `advisory` or `enforced` | **Named policy + evidence.** `coverage.symbol` means a declaration of that identifier in a non-test file (witness path `symbolEvidenceFile`, project-relative; additive `shape`: `function`, `class`, `const`, `method`, `type`, `interface`, or `enum`). A `Class.member` symbol (e.g. `Order.ensureInvariants`) requires a member with that name inside the body of `class Class`, a `const Class = class { … }` expression, a `namespace Class { … }` (function or const), or a top-level key of a `const Class = { … }` object literal; a member of another container, a nested object key, a free function, or a file that only mentions the class name does not count. The search is not restricted to the invariant's layer. `coverage.test: false` without a `coverage.symbol` declares no evidence: it is advisory-only (an enforced invariant with that shape reports `INVARIANT_UNCOVERED` and fails strict; the rest of the catalog still evaluates) and cannot be promoted. Imports and test calls do not count. A `describe` / `it` / `test` / `context` title may also name the whole invariant id; a disabled test (`it.skip`, `xit`, a test inside `describe.skip`) proves nothing. A comment, string, or other bare mention does not. Does **not** execute tests or business logic and does **not** replace behavior/property tests. Doctor and `--rules-inventory` print the witness path and discard counts on green runs too. A declaration match is not “the tests pass.” |

**Reporting:** diagnostics carry `evidence.arkruleId` + `evidence.arkruleSource`. Label residual
**`[Layer]`** vs **`[ArkRules]`** in agent output. Doctor / HTML: `rulesUnderContract` (catalog +
counts, **never a score**). Showcase HTML lists per-layer totals, structure sensors, uncovered
invariants, and a covered sample when the map is active.

**Promotion:** advisory→enforced is strengthening when coverage evidence exists; demote/delete is
a hash-bound policy weakening. Empty `appliesTo: []` fails closed; zero-match globs emit
`ARKRULE_SCOPE_EMPTY` (advisory warn / enforced fail). Enforced + proven uncovered →
`INVARIANT_UNCOVERED` with `failsStrict` (partial evidence stays honest, never fake-green).
When `arkRules` is on and a Domain-role layer has code, empty `invariants[]` is doctor residual
`INVARIANT_CATALOG_EMPTY` (not “done”). Advisory unless a domain structure rule is already
`enforced` — then `--strict-merge` can refuse. Absence of `arkRules` stays silent.

**What they do not do:** prove business semantics end-to-end; replace Layers import edges;
make “green” mean elegant Shape. Promoting structure to enforced can force rename-to-pass
heuristics — prefer judgment extraction via `/ark-autopilot` when the real goal is
Domain ownership.

```bash
# Brownfield candidates (not a score)
npx arkgate-check --rules-inventory --json
```

Edit ArkRules through `/ark-adopt` (session 0) or `/ark-autopilot`; extract/implement via `/ark-autopilot`.

## Contract transitions

`ark-check --strict-merge` protects the transition into a new contract, not only the resulting
file. In a Git checkout it compares the candidate `ark.config.json` with the merge base when that
base is available. CI can bind the comparison explicitly:

```bash
ARK_POLICY_BASE_REF="$BASE_SHA" npx ark-check --strict-merge
```

For local or non-Git automation, supply a committed config file or Git ref:

```bash
npx ark-check --strict-config --policy-base ./before.ark.config.json --json
npx ark-check --strict-merge --policy-base-ref origin/main
```

ArkRules are part of the policy. With a Git ref, the base `arkrules/*.json` files are read from
that same ref (a file the base config references but the ref does not contain yet counts as an
empty layer). With `--policy-base <file>`, the base ArkRules paths resolve next to that file (keep
a copy of the base `arkrules/` beside it; the error names that directory and the
`--policy-base-ref` alternative). A base ArkRules file that cannot be read or parsed fails
closed, because comparing the candidate catalog with itself would read every demotion or
deletion as neutral.

The additive JSON result includes `policyDelta`: both policy hashes, the overall classification,
stable findings, and `blockingFindingIds`. Supported comparisons cover governed include/exclude
roots, layer patterns/exclusions/forbidden globals, deny rules, same-layer peer isolation,
cycle policy, dynamic-import allowlists, and safety thresholds. Ambiguous ownership changes are
`judgment-required` rather than guessed. Reordering layers is neutral only when no two layers
share a pattern; with a shared pattern the same path scores equal for both, so declaration order
decides ownership and the reorder is `judgment-required`.

Weakening and judgment-required transitions fail closed. An intentional exception is an explicit
JSON artifact passed with `--policy-ack`:

```json
{
  "schemaVersion": "1.0",
  "basePolicyHash": "fnv1a-...",
  "candidatePolicyHash": "fnv1a-...",
  "findingIds": ["weakening:$.dynamicImportAllowlist:added"],
  "reason": "Temporary loader while the static registry is migrated.",
  "adrPath": "docs/adr/0001-temporary-loader.md"
}
```

The acknowledgement must list every blocking finding exactly and name a short
decision note as `adrPath` (under `docs/adr/` or `docs/decisions/`). A reason
alone is not enough. It is not a permanent allowlist: changing either contract
changes its hash and invalidates the acknowledgement.

## Team parliament (law vs feature)

Optional `stewards` lists **GitHub handles or emails** who may **loosen** the contract or
**grow** the baseline (`pedroknigge` or `pedroknigge@users.noreply.github.com` — not
`Pedro Knigge`). The field is metadata — it does not change the policy hash. `layers[].description`, `layers[].trustBoundary`, and `layers[].owners` are stripped the same way (caption-only, tag-only, or owner-list edits do not change `policyHash` and do not need a weakening ack; `contractHash` still fingerprints the raw config). `requireLayerOwners` stays in the hash. The lock
matches `--author`, then `GITHUB_ACTOR` / `ARK_STEWARD`, then `GIT_AUTHOR_EMAIL`. A
noreply GitHub mail and the handle are the same person. Git `user.name` is not identity.

`--contract-session` is required to loosen the contract (T4) or grow the baseline
(`--update-baseline`, T5) **even when `stewards` is empty**. `--policy-ack` remains the
hash tooth on a weakening; session is the change-type tooth. An empty list cannot print
Healthy ENFORCE: doctor treats it as unfinished residual (`empty-stewards`) after a
30-day grace from the git first-add of `ark.config.json`, or immediately when that age
is unknown. `operatingMode` stays `enforce` (contract-fit). `/ark-adopt` asks; it does
not invent names.

Doctor detects several recent authors or a CODEOWNERS file (`doctor.stewardNudge`).
When `stewards` is empty it **asks** who owns the law and proposes handles or emails.
When the list exists but CODEOWNERS is ahead, or you started with one steward and git
now shows more authors, it shows the **gap** and asks whether to update. `/ark-adopt`
writes only after you confirm — it does not invent names or remove entries.

```json
"stewards": ["you", "your-co-steward"]
```

Law files (`ark.config.json`, `arkrules/*`, `.ark-baseline.json`) are a different change
type than product source:

| Check | What it does |
|-------|----------------|
| `ark-check --local --base origin/dev` | Opt-in local / multi-worktree cheap check. Same engine as `--changed`. Refused with `--strict-merge` and with `--update-baseline`. `ARK_CHECK_LOCAL=1` is the same unless CI, a full-tree report mode, or `--update-baseline` is on. |
| `ark-check --changed --base origin/dev` | Layer check on touched sources only. A CSS/i18n PR pays almost nothing. A change of module resolution checks the whole tree. |
| `ark-check --against origin/dev` | New violation keys vs **that ref's** baseline (not only HEAD). |
| `ark-check --contract-diff --base origin/dev` | Classifies tighten / loosen / reclassify / baseline-grow. |
| `--contract-session --author <id>` | Law-only PR. Mixed law+product still fails. Loosen/grow need a session even with an empty `stewards[]`; a non-empty list also needs a matching listed author. A session always classifies the law change against the team base (`--base`, or the discovered `main`/`dev`), including under `--strict-merge`. If that base has no contract yet (the adoption PR that adds `ark.config.json`), there is nothing to loosen, so the session proceeds and the mixed law+product rule does not apply. A contract in a directory above the root in that base counts as a contract; an explicit `--policy-base-ref` without a contract at that ref still exits 2. |
| `--persona touch\|contributor\|agent\|steward` | Budget presets for the same teeth. |
| `ark status --vs origin/dev` | One line: pin / contract / baseline drift vs that ref. |

How the changed-file set is computed (`--changed`, `--local`, `--against`, `--persona`):

- Paths are relative to `--root`, even when that root is a package inside a monorepo
  (`git diff --relative`; base-ref files are read as `<ref>:./<path>`). Changes outside the
  root are not part of that package's diff.
- Committed changes since the merge base, staged, unstaged, and untracked files all count.
  File names with spaces, quotes, or non-ASCII characters are kept exactly.
- Without `--base` / `--against`, the base is the one that the CI job names:
  `ARK_POLICY_BASE_REF`, or else `origin/<target branch>` of the pull request (`GITHUB_BASE_REF`).
  A named base that is not in the checkout stops with **exit 2**; use `fetch-depth: 0`.
- In CI, when `HEAD` is already in the base (a push to `main`), the diff is empty and shows nothing.
  `--changed` says so and checks the whole tree.
- A changed `tsconfig*.json`, `jsconfig*.json`, or resolution field of `package.json` (`name`,
  `imports`, `exports`, `main`, `module`, `types`), in the root or in a directory above it, can move
  the imports of unchanged files. `--changed` then names the file and checks the whole tree. A base
  config with another name does not do this.
- When nothing names a base, it is the first of `origin/dev`, `origin/main`,
  `origin/master`, `dev`, `main`, `master` that exists. When none exists (or the root is
  not a git repository), `--changed` and a non-steward `--persona` stop with **exit 2**
  (`reasonId: changed-needs-base`; `--local` uses `local-needs-base`). `--contract-diff`
  and `--persona steward` (which implies it) also stop with **exit 2**
  (`reasonId: contract-diff-needs-base`): the contract and baseline diff has nothing to
  compare against. Pass `--base <ref>` or run a plain full check. A diff that could not be
  computed never counts as "no changes".
- Any failed git listing (bad ref, timeout, output too large) is exit 2
  (`reasonId: changed-paths-unavailable`), never a pass.
- `--report` applies the committed `.ark-baseline.json` implicitly, except under
  `--strict` / `--strict-merge` / `--contract-diff` / `--against`: a merge verdict uses a
  baseline only when `--baseline` is passed.
- `--update-baseline` always freezes the whole tree: it refuses `--changed` / `--local`
  (exit 2) and ignores `ARK_CHECK_LOCAL=1`, so a partial scan can never truncate
  `.ark-baseline.json`.
- Layer-pattern typo warnings (`CONFIG_LAYER_PATTERN_NO_MATCHES`) under `--changed` are
  judged against the full governed tree, so an untouched layer is not reported as a typo.

Write-gate ApplyPatch denies a batch that mixes law files with product source. Humans who
never hit PreToolUse are unchanged. Local `pnpm` gates should call `--local --base` or
`--changed --base`, not only full-tree `--strict-merge`. Write hooks stay on the lexical
snippet path — they do not run a full-tree check. Analysis is per `--root` (each git
worktree has its own root); there is no machine-wide analysis lock.

`--changed` resolves the touched sources plus their import closure — not the whole
include tree. File-local ArkRules sensors (class shape, orchestration-only, thin-adapter,
writes-via-aggregate) and hint preload stay on the touched set. Layer and cycle sensors
see that closure, so a new illegal import or a cycle the change can complete still
fails. When a touched file sits under the `sharedRoots` of a `"deny-cross-parent"` rule,
the graph runs full-tree: the finding belongs to the slice that imports the shared root,
which may be outside the closure. A `CROSS_PARENT_VIA_SHARED` path counts as part of the
change when any file on it changed, and an import cycle when any file in it changed. Untouched files outside the closure are left to the full-tree CI check. Same
engine; not a second analysis path. A `--changed` pass is not a full-tree structural
verdict.

MCP clients can call `ark_policy_delta` with the previous `baseConfig`, an optional candidate
contract (the current project contract is the default), and the same optional acknowledgement.
When `baseConfig` maps `arkRules`, pass the base catalog as data in `baseArkRuleFiles`
(`{ "<path from baseConfig.arkRules>": <ArkRules file JSON> }`); without it the call is refused
instead of returning a config-only verdict. When `childSlices.arkRulesFile` is set, include each
discovered slice file in that same map, keyed by its project-relative path. The candidate catalog is read from disk when the
candidate is omitted or maps the same `arkRules` files as the project contract (after the loader's
normalisation, so the project `ark.config.json` passed verbatim counts); otherwise pass
`candidateArkRuleFiles` in the same shape.
It invokes the public classifier directly, is read-only, and marks a blocking result as an MCP
error without maintaining separate adapter policy.
