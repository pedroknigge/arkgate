# ArkGate diagnostic code catalog

> **Source of truth:** Domain module `src/domain/diagnosticCatalog.ts` (public diagnostic catalog).
> Generated CLI mirror: `bin/lib/diagnostic-catalog.mjs`. Catalog schema `1.0`.
> Enforcement remains CLI / hooks / CI — this page is documentation only.

Every public `ruleId` ArkGate emits is listed below with **why** (contract intent) and **fix** (canonical next step).
Live adapter JSON may specialize `nextAction` for evidence (e.g. type-only layer imports); the catalog fix is the stable docs anchor.

Programmatic API (stable root export):

```ts
import {
  DIAGNOSTIC_CATALOG,
  getDiagnosticCatalogEntry,
  diagnosticDocsPath,
  isKnownDiagnosticCode,
} from "arkgate";
```

Link form for agents: `docs/diagnostics.md#RULE_ID` (exact-case HTML anchors below).

## Index

| ruleId | Category | Title |
|--------|----------|-------|
| [`LAYER_IMPORT_VIOLATION`](#LAYER_IMPORT_VIOLATION) | layer | This import is not allowed |
| [`LAYER_INTENT_REFERENCE_VIOLATION`](#LAYER_INTENT_REFERENCE_VIOLATION) | layer | Intent referenced across a blocked layer edge |
| [`LAYER_REFERENCE_VIOLATION`](#LAYER_REFERENCE_VIOLATION) | layer | Layer reference blocked (snippet / AI gate) |
| [`SHARED_IMPORTS_SLICE`](#SHARED_IMPORTS_SLICE) | layer | A shared root imports a slice |
| [`CIRCULAR_DEPENDENCY`](#CIRCULAR_DEPENDENCY) | layer | Dependency cycle |
| [`CROSS_WALL_DUPLICATE`](#CROSS_WALL_DUPLICATE) | layer | Code copied across a wall |
| [`CROSS_LAYER_DUPLICATE`](#CROSS_LAYER_DUPLICATE) | layer | Code copied in two layers |
| [`FORBIDDEN_GLOBAL`](#FORBIDDEN_GLOBAL) | capability | Forbidden ambient global or dual import |
| [`CAPABILITY_VIOLATION`](#CAPABILITY_VIOLATION) | capability | Denied effect capability |
| [`RAW_EVENT_PUBLISH`](#RAW_EVENT_PUBLISH) | publish | Raw event publish |
| [`PUBLISH_MISSING_SOURCE`](#PUBLISH_MISSING_SOURCE) | publish | Publish missing metadata.source |
| [`PUBLISH_SOURCE_LAYER_MISMATCH`](#PUBLISH_SOURCE_LAYER_MISMATCH) | publish | Publish source layer mismatch |
| [`UNKNOWN_INTENT`](#UNKNOWN_INTENT) | publish | Unknown intent reference |
| [`DYNAMIC_IMPORT_NOT_ALLOWLISTED`](#DYNAMIC_IMPORT_NOT_ALLOWLISTED) | safety | Non-literal dynamic import |
| [`DYNAMIC_REQUIRE_NOT_ALLOWLISTED`](#DYNAMIC_REQUIRE_NOT_ALLOWLISTED) | safety | Non-literal require |
| [`TS_SUPPRESSION_THRESHOLD_EXCEEDED`](#TS_SUPPRESSION_THRESHOLD_EXCEEDED) | safety | @ts-ignore / @ts-nocheck threshold |
| [`ANY_CAST_THRESHOLD_EXCEEDED`](#ANY_CAST_THRESHOLD_EXCEEDED) | safety | Explicit any cast threshold |
| [`IN_MEMORY_STORE_IN_PRODUCTION_SOURCE`](#IN_MEMORY_STORE_IN_PRODUCTION_SOURCE) | safety | In-memory store in production source |
| [`PEER_ISOLATION_DISABLED`](#PEER_ISOLATION_DISABLED) | safety | peerIsolation disabled on a rule |
| [`ARKRULE_STRUCTURE`](#ARKRULE_STRUCTURE) | arkrules | ArkRule structure sensor failed |
| [`ARKRULE_INVARIANT`](#ARKRULE_INVARIANT) | arkrules | ArkRule invariant failed |
| [`ARKRULE_SCOPE_EMPTY`](#ARKRULE_SCOPE_EMPTY) | arkrules | ArkRule appliesTo matched zero files |
| [`ARKRULE_HINT_BUDGET_EXHAUSTED`](#ARKRULE_HINT_BUDGET_EXHAUSTED) | arkrules | Structural-hint budget exhausted |
| [`ARKRULE_FILE_UNREFERENCED`](#ARKRULE_FILE_UNREFERENCED) | arkrules | ArkRules file not referenced |
| [`ARKRULE_DUPLICATE_ID`](#ARKRULE_DUPLICATE_ID) | arkrules | ArkRule id declared more than once |
| [`ARKRULE_SCOPE_ESCAPES_SLICE`](#ARKRULE_SCOPE_ESCAPES_SLICE) | arkrules | Slice ArkRule appliesTo leaves its slice |
| [`INVARIANT_CATALOG_EMPTY`](#INVARIANT_CATALOG_EMPTY) | arkrules | Domain invariant catalog is empty |
| [`INVARIANT_UNCOVERED`](#INVARIANT_UNCOVERED) | arkrules | Invariant without coverage evidence |
| [`INVARIANT_COVERAGE_OUTSIDE_ROOTS`](#INVARIANT_COVERAGE_OUTSIDE_ROOTS) | arkrules | Covering test outside the declared coverage roots |
| [`INVARIANT_COVERAGE_ROOTS_MISSING`](#INVARIANT_COVERAGE_ROOTS_MISSING) | arkrules | Coverage roots missing while an invariant is enforced |
| [`INVARIANT_PROBE_SURVIVED`](#INVARIANT_PROBE_SURVIVED) | arkrules | Covering tests do not pin the invariant |
| [`INVARIANT_TESTS_PATH_MISSING`](#INVARIANT_TESTS_PATH_MISSING) | arkrules | Domain-invariant tests path missing under adopted |
| [`ARKRUN_MISSING_ROOT`](#ARKRUN_MISSING_ROOT) | arkrun | No kernel factory in composition roots |
| [`ARKRUN_KERNEL_IN_DOMAIN`](#ARKRUN_KERNEL_IN_DOMAIN) | arkrun | Domain-role layer imports the kernel |
| [`ARKRUN_DIRECT_NEW`](#ARKRUN_DIRECT_NEW) | arkrun | Managed type constructed with new |
| [`ARKRUN_UNDECLARED_EMIT`](#ARKRUN_UNDECLARED_EMIT) | arkrun | Emit name not in raises/sends |
| [`ARKRUN_UNDECLARED_HANDLE`](#ARKRUN_UNDECLARED_HANDLE) | arkrun | Handle name not in reactsTo |
| [`ARKRUN_UNDECLARED_DEPEND`](#ARKRUN_UNDECLARED_DEPEND) | arkrun | Depend name not in uses |
| [`ARKRUN_TRANSPORT_BYPASS`](#ARKRUN_TRANSPORT_BYPASS) | arkrun | Homemade broker or emitter import |
| [`ARKORDER_MISSING_PLANE`](#ARKORDER_MISSING_PLANE) | arkorder | No createOrderPlane in plane roots |
| [`ARKORDER_KERNEL_IN_DOMAIN`](#ARKORDER_KERNEL_IN_DOMAIN) | arkorder | Domain-role layer imports the order plane |
| [`ARKORDER_GENERIC_UPDATE`](#ARKORDER_GENERIC_UPDATE) | arkorder | Generic update of ξ |
| [`ARKORDER_TOO_MANY_PARAMS`](#ARKORDER_TOO_MANY_PARAMS) | arkorder | Too many slow keys |
| [`ARKORDER_INGEST_WRITES_XI`](#ARKORDER_INGEST_WRITES_XI) | arkorder | ingest assigned into ξ |
| [`ARKORDER_UNVALVED_RELEASE`](#ARKORDER_UNVALVED_RELEASE) | arkorder | Second freeze without the valve |
| [`ARKORDER_STALE_PROPOSAL`](#ARKORDER_STALE_PROPOSAL) | arkorder | Proposal is not bound to the current Release |
| [`INVALID_CHANGE_PATH`](#INVALID_CHANGE_PATH) | preflight | Unsafe change path |
| [`DUPLICATE_CHANGE_PATH`](#DUPLICATE_CHANGE_PATH) | preflight | Duplicate path in change set |
| [`DELETE_TARGET_MISSING`](#DELETE_TARGET_MISSING) | preflight | Delete target missing |
| [`CHANGE_SET_EMPTY`](#CHANGE_SET_EMPTY) | preflight | Empty change set |
| [`FACTS_IDENTITY_MISMATCH`](#FACTS_IDENTITY_MISMATCH) | preflight | Base/candidate facts identity mismatch |
| [`CANDIDATE_DELETE_NOT_APPLIED`](#CANDIDATE_DELETE_NOT_APPLIED) | preflight | Candidate still contains deleted path |
| [`CANDIDATE_CHANGE_MISSING`](#CANDIDATE_CHANGE_MISSING) | preflight | Declared change missing from candidate |
| [`CANDIDATE_CONTENT_HASH_MISMATCH`](#CANDIDATE_CONTENT_HASH_MISMATCH) | preflight | Candidate content hash mismatch |
| [`UNDECLARED_CANDIDATE_CHANGE`](#UNDECLARED_CANDIDATE_CHANGE) | preflight | Undeclared candidate change |
| [`ATOMIC_PREFLIGHT_UNAVAILABLE`](#ATOMIC_PREFLIGHT_UNAVAILABLE) | preflight | Atomic preflight unavailable |
| [`WRITE_GATE_UNAVAILABLE`](#WRITE_GATE_UNAVAILABLE) | preflight | Write gate could not run |
| [`WRITE_GATE_INPUT_TRUNCATED`](#WRITE_GATE_INPUT_TRUNCATED) | preflight | Host truncated the write input |
| [`WRITE_GATE_STALE_GLOBAL`](#WRITE_GATE_STALE_GLOBAL) | preflight | Wrong arkgate version running the gate |
| [`DESIGN_SMELL_REGRESSION`](#DESIGN_SMELL_REGRESSION) | preflight | Design smell regression on base-relative ratchet |
| [`ANALYSIS_PARSE_INCOMPLETE`](#ANALYSIS_PARSE_INCOMPLETE) | analysis | Parse incomplete |
| [`LEXICAL_EVIDENCE_INCOMPLETE`](#LEXICAL_EVIDENCE_INCOMPLETE) | analysis | Lexical evidence incomplete |
| [`ANALYSIS_COVERS_NO_FILES`](#ANALYSIS_COVERS_NO_FILES) | analysis | Analysis covered no files |
| [`ANALYSIS_HOST_UNAVAILABLE`](#ANALYSIS_HOST_UNAVAILABLE) | analysis | Analysis host unavailable |
| [`LITERAL_PATH_DRIFT`](#LITERAL_PATH_DRIFT) | drift | Literal path moved by a rename |
| [`LITERAL_PATH_UNRESOLVED`](#LITERAL_PATH_UNRESOLVED) | drift | Literal path does not resolve |
| [`ORPHAN_MODULE`](#ORPHAN_MODULE) | drift | File nothing imports |
| [`UNUSED_EXPORT`](#UNUSED_EXPORT) | drift | Export nothing imports by name |
| [`ADAPTER_NOT_ALLOWED_FOR_PORT`](#ADAPTER_NOT_ALLOWED_FOR_PORT) | adapter | Adapter not allowed for port |
| [`FORBIDDEN_PATTERN`](#FORBIDDEN_PATTERN) | snippet-policy | Forbidden regex pattern |
| [`FORBIDDEN_SUBSTRING`](#FORBIDDEN_SUBSTRING) | snippet-policy | Forbidden substring |
| [`FORBIDDEN_IMPORT`](#FORBIDDEN_IMPORT) | snippet-policy | Forbidden import target |
| [`POLICY_VIOLATION`](#POLICY_VIOLATION) | snippet-policy | Policy engine violation |
| [`POLICY_WEAKENING_BLOCKED`](#POLICY_WEAKENING_BLOCKED) | config | Law file weakening blocked by write gate |
| [`EXTENSION_ERROR`](#EXTENSION_ERROR) | snippet-policy | AI gate extension error |
| [`AST_ANALYZER_ERROR`](#AST_ANALYZER_ERROR) | snippet-policy | AST analyzer error |
| [`CONFIG_INVALID_DYNAMIC_IMPORT_ALLOWLIST`](#CONFIG_INVALID_DYNAMIC_IMPORT_ALLOWLIST) | config | Invalid dynamicImportAllowlist |
| [`CONFIG_INVALID_SAFETY`](#CONFIG_INVALID_SAFETY) | config | Invalid safety object |
| [`CONFIG_INVALID_SAFETY_THRESHOLD`](#CONFIG_INVALID_SAFETY_THRESHOLD) | config | Invalid safety threshold |
| [`CONFIG_NO_LAYERS`](#CONFIG_NO_LAYERS) | config | No layers configured |
| [`CONFIG_LAYER_WITHOUT_NAME`](#CONFIG_LAYER_WITHOUT_NAME) | config | Layer missing name |
| [`CONFIG_INVALID_FORBIDDEN_GLOBALS`](#CONFIG_INVALID_FORBIDDEN_GLOBALS) | config | Invalid forbiddenGlobals |
| [`CONFIG_LAYER_WITHOUT_PATTERNS`](#CONFIG_LAYER_WITHOUT_PATTERNS) | config | Layer without patterns |
| [`CONFIG_INVALID_LAYER_PATTERN`](#CONFIG_INVALID_LAYER_PATTERN) | config | Invalid layer pattern |
| [`CONFIG_LAYER_PATTERN_NO_MATCHES`](#CONFIG_LAYER_PATTERN_NO_MATCHES) | config | Layer pattern matched no files |
| [`CONFIG_DUPLICATE_LAYER`](#CONFIG_DUPLICATE_LAYER) | config | Duplicate layer name |
| [`CONFIG_RULE_UNKNOWN_FROM_LAYER`](#CONFIG_RULE_UNKNOWN_FROM_LAYER) | config | Rule unknown from layer |
| [`CONFIG_RULE_UNKNOWN_TO_LAYER`](#CONFIG_RULE_UNKNOWN_TO_LAYER) | config | Rule unknown to layer |
| [`CONFIG_AMBIGUOUS_LAYERS`](#CONFIG_AMBIGUOUS_LAYERS) | config | Ambiguous layer classification |
| [`CONFIG_CATCH_ALL_OVERLAP`](#CONFIG_CATCH_ALL_OVERLAP) | config | Catch-all overlaps another layer |
| [`CONFIG_WORKSPACE_OUT_OF_INCLUDE`](#CONFIG_WORKSPACE_OUT_OF_INCLUDE) | config | Declared workspace is out of include |
| [`CONFIG_UNCLASSIFIED_FILES`](#CONFIG_UNCLASSIFIED_FILES) | config | Unclassified included files |
| [`CONFIG_LAYER_MISSING_OWNER`](#CONFIG_LAYER_MISSING_OWNER) | config | Layer missing owner |
| [`CONFIG_SLICE_IDENTITY_COLLISION`](#CONFIG_SLICE_IDENTITY_COLLISION) | config | Starred slice prefixes share one id |
| [`CONFIG_CHILD_SLICES_VERSION`](#CONFIG_CHILD_SLICES_VERSION) | config | Config needs a newer arkgate than a pinned copy |
| [`CONFIG_CHILD_SLICE_EXTENDS`](#CONFIG_CHILD_SLICE_EXTENDS) | config | Child slice id does not extend its universe |
| [`CONFIG_CHILD_SLICE_CROSS_UNIVERSE`](#CONFIG_CHILD_SLICE_CROSS_UNIVERSE) | config | Child slice allowance cannot cross the universe wall |
| [`CONFIG_CHILD_SLICES_INERT`](#CONFIG_CHILD_SLICES_INERT) | config | childSlices on a rule that cannot run it |
| [`CONFIG_SLICE_LEGACY_STARS_ID`](#CONFIG_SLICE_LEGACY_STARS_ID) | config | Slice id written in the 4.8.23 stars form |
| [`ARK_UNKNOWN`](#ARK_UNKNOWN) | meta | Unknown diagnostic |

## Layer and dependency graph

<a id="LAYER_IMPORT_VIOLATION"></a>

### `LAYER_IMPORT_VIOLATION`

**This import is not allowed**

- **Why:** This file imported a folder it may not reach. The write doesn’t land. The same check fails the pull request.
- **Fix:** Branch by import kind: constants/types/pure → adopt into DomainModel or SharedKernel (do not invent a port); kernel/events/bootstrap from Persistence → inject a port or move the map to SharedTypes (Persistence must not emit); define a port only when the target is a real use-case. Type-only edges use `import type`. Then preflight again. Do not weaken the layer rule without a hash-bound policy acknowledgement.
- **Slice reasons:** the ruleId stays `LAYER_IMPORT_VIOLATION`. When a rule sets `childSlices`, the finding may also carry `reasonId` `CROSS_PARENT_SLICE` (this import crosses two universe slices; the child wall cannot allow another universe) or `CROSS_SIBLING_SLICE` (this import crosses two feature slices inside one universe). `siblings` may be `"deny"`, `"advisory"`, or `{ "default", "enforce", "ratchet" }`. An enforced importer (`enforce` entry is that child id or a subtree path of the file) is an error. Every other sibling crossing is a warning. With a baseline in use, a new advisory crossing fails only when the baseline already records an advisory crossing of that rule and that rule's advisory count grows past the recorded count (judged per rule; a recorded key whose crossing was removed still counts), or when `ratchet` is `true`; `ratchet: false` measures only. `default: "deny"` denies every sibling crossing. A `commonFolders` name counts only directly under the universe; the same folder name inside a child belongs to the child. The rule `message` is the universe-wall text; `childSlices.message` is the text for `CROSS_SIBLING_SLICE` and universe common importing a child (absent: ArkGate's default, never the rule message). `childSlices.allowedCrossSlice` may use a whole-segment `*` and clears only a sibling crossing. It does not clear `CROSS_PARENT_SLICE` or `CROSS_PARENT_VIA_SHARED`. The universe `allowedCrossSlice` still treats `*` as a literal. `childSlices.sliceAliases` maps a source path glob onto a child slice id (the universe id plus one child segment). A `from` with no wildcard in its last segment also covers its subtree. An aliased file takes that universe id and that child id for both walls, so an import into another universe is still `CROSS_PARENT_SLICE`. A bare name, a universe id alone, a target outside every universe shape, and a wildcard in `to` are rejected at config load; config load checks only the shape, and doctor flags a target universe no file belongs to (`unknownUniverse`). A glob that overlaps a slice folder is rejected. Two aliases that can match the same file are rejected. Doctor lists each alias as an owed move — the files, the target slice, and the destination folder — and does not count those files as finished. Adding aliases is a strengthening policy delta. Removing them is weakening. Additions and removals together, including a retarget, need a judgment. The baseline key does not include `reasonId`. Without `childSlices`, `reasonId` is absent on a direct edge. The write hook, ESLint, snippet analysis, ark-check, and CI all see this per-edge decision. Adapter diagnostics carry `evidence.reasonId` (plus `evidence.universeFrom` / `universeTo`) and a `nextAction` taken from that reason's own hint (an advisory `CROSS_SIBLING_SLICE` also gets the ratchet note; a blocking one gets only the action). arkgate 4.8.22 and older reject `childSlices`. A build that still types `siblings` as a string enum rejects the object at config load (`must be one of deny, advisory`). A build that still rejects unknown `childSlices` fields rejects `allowedCrossSlice` and `sliceAliases` at config load (`unknown field`). No published release through 4.8.22 accepts `sliceAliases`. Doctor may also suggest moving a flat universe-level file that exactly one child imports (`doctor.flatParentPilot`). That suggestion is not a finding, not a `ruleId`, and not part of the baseline key. A file imported by two children, by none, or by anything outside its one importing child (universe common, a shared root, another universe, tsconfig-alias importers included) is not suggested.
- **`CROSS_PARENT_VIA_SHARED`:** `sharedImportsSlice` is `"deny-cross-parent"`. A slice reaches another universe only through a shared root. The finding's `file` is the slice that imported the shared root and `target` is the file in the other universe. The baseline key stays `ruleId|file|fromLayer|toLayer|target` and does not include `reasonId`. A shared hop that stays inside one universe is not this finding. The direct shared-root hop stays the `SHARED_IMPORTS_SLICE` warning. `"deny"` is unchanged and does not emit this reason. Doctor slice counts stay on `CROSS_PARENT_SLICE` and `CROSS_SIBLING_SLICE`. **ark-check and CI report this path. The write hook and ESLint see one edge at a time and do not block it.** A universe edge the importer's rule declares in `allowedCrossSlice` is not reported through a shared root; `childSlices.allowedCrossSlice` never clears it. A composition root listed in `sharedImportsSlice.stopAt` (object form) stops the walk: a path through it is not a crossing. Config load rejects a stop that covers the whole tree or a whole layer root of the rule. Each finding carries `via` (the shared hops); doctor `sharedWalkHubs` names a shared file on at least half of ten or more such findings. `ark-check --changed` runs this pass full-tree when a changed file sits under such a rule's `sharedRoots`. arkgate 4.8.22 and older reject `"deny-cross-parent"` at config load; 4.8.23 and older reject the object form.

<a id="LAYER_INTENT_REFERENCE_VIOLATION"></a>

### `LAYER_INTENT_REFERENCE_VIOLATION`

**Intent referenced across a blocked layer edge**

- **Why:** A string intent (or intent-like reference) names a layer that the file’s layer may not reach under the contract rules — the same plane as import edges, for event/intent coupling.
- **Fix:** Reference that intent from a layer allowed to know about it (usually an adapter or application layer), or relocate the reference — then preflight again.

<a id="LAYER_REFERENCE_VIOLATION"></a>

### `LAYER_REFERENCE_VIOLATION`

**Layer reference blocked (snippet / AI gate)**

- **Why:** Snippet analysis found an intent or string reference that would couple layers in a direction the architecture profile forbids.
- **Fix:** Move the reference to an allowed layer or introduce a port/event boundary, then re-run the snippet gate.

<a id="SHARED_IMPORTS_SLICE"></a>

### `SHARED_IMPORTS_SLICE`

**A shared root imports a slice**

- **Why:** A declared shared root imports a slice directly. That hop is allowed while `sharedImportsSlice` is unset or `"deny-cross-parent"`, so this is advisory: the universe wall is direct-only.
- **Fix:** Move the code the shared root needs into the shared root, or invert the dependency. Set `sharedImportsSlice: "deny"` to make these edges errors. With `"deny-cross-parent"`, a slice that reaches another universe through a shared root is reported as `LAYER_IMPORT_VIOLATION` with `reasonId` `CROSS_PARENT_VIA_SHARED`. `stopAt` does not silence this warning. Advisory — it does not fail the check.

<a id="CIRCULAR_DEPENDENCY"></a>

### `CIRCULAR_DEPENDENCY`

**Dependency cycle**

- **Why:** Two or more modules import each other in a loop. Cycles make ownership unclear and break stable layer direction.
- **Fix:** Extract the shared dependency into a third module, invert one edge behind a port, or merge units that are truly one — then preflight again.

## Capabilities and ambient globals

<a id="FORBIDDEN_GLOBAL"></a>

### `FORBIDDEN_GLOBAL`

**Forbidden ambient global or dual import**

- **Why:** The file’s layer lists this ambient (or its exact import dual, e.g. process / node:process) in forbiddenGlobals. Pure layers must not reach wall-clock, network, process, or similar effects directly.
- **Fix:** Inject the capability through a small port (Clock, HttpPort, Config, …), bind the implementation outside the walled layer, then preflight again.

<a id="CAPABILITY_VIOLATION"></a>

### `CAPABILITY_VIOLATION`

**Denied effect capability**

- **Why:** The layer denies an effect capability (network, filesystem, clock, randomness, environment, process, persistence) and the candidate uses that effect via ambient or import evidence.
- **Fix:** Define a capability port in the walled layer, bind the implementation in an adapter layer, then preflight again. Never mechanical-safe — port shape is a design decision.

## Publish and intents

<a id="RAW_EVENT_PUBLISH"></a>

### `RAW_EVENT_PUBLISH`

**Raw event publish**

- **Why:** Publish went through a raw string or object instead of a registered intent creator, bypassing Ark intent contracts and tooling.
- **Fix:** Publish through a registered intent creator, then run Ark again.

<a id="PUBLISH_MISSING_SOURCE"></a>

### `PUBLISH_MISSING_SOURCE`

**Publish missing metadata.source**

- **Why:** A strict Ark publish call omitted metadata.source, so the publishing layer cannot be verified.
- **Fix:** Add metadata.source to the publish call, then run Ark again.

<a id="PUBLISH_SOURCE_LAYER_MISMATCH"></a>

### `PUBLISH_SOURCE_LAYER_MISMATCH`

**Publish source layer mismatch**

- **Why:** metadata.source resolves to a different layer than the file performing the publish.
- **Fix:** Use a source intent owned by the same layer as this file, or move the publish call to the owning layer.

<a id="UNKNOWN_INTENT"></a>

### `UNKNOWN_INTENT`

**Unknown intent reference**

- **Why:** Snippet analysis saw an intent string that is not registered in the intent registry / profile under check.
- **Fix:** Register the intent or use a known intent name from the project registry, then re-run the gate.

## Safety thresholds and dynamic loading

<a id="DYNAMIC_IMPORT_NOT_ALLOWLISTED"></a>

### `DYNAMIC_IMPORT_NOT_ALLOWLISTED`

**Non-literal dynamic import**

- **Why:** A dynamic import(expr) cannot be resolved statically and the file is not on dynamicImportAllowlist. Unresolved dynamics can hide layer edges.
- **Fix:** Rewrite to a static import when possible, or add only reviewed files to dynamicImportAllowlist after human sign-off.

<a id="DYNAMIC_REQUIRE_NOT_ALLOWLISTED"></a>

### `DYNAMIC_REQUIRE_NOT_ALLOWLISTED`

**Non-literal require**

- **Why:** A require(expr) cannot be resolved statically and is not allowlisted — same hide-the-edge risk as dynamic import.
- **Fix:** Prefer static import, or allowlist only reviewed files after sign-off.

<a id="TS_SUPPRESSION_THRESHOLD_EXCEEDED"></a>

### `TS_SUPPRESSION_THRESHOLD_EXCEEDED`

**@ts-ignore / @ts-nocheck threshold**

- **Why:** Count of TypeScript suppressions in governed production source exceeds safety.maxTsSuppressions.
- **Fix:** Remove suppressions by fixing types, or raise the threshold only with an explicit production exception in ark.config.json.

<a id="ANY_CAST_THRESHOLD_EXCEEDED"></a>

### `ANY_CAST_THRESHOLD_EXCEEDED`

**Explicit any cast threshold**

- **Why:** Count of explicit any casts exceeds safety.maxAnyCasts.
- **Fix:** Replace any with precise types, or raise the threshold only with a documented exception.

<a id="IN_MEMORY_STORE_IN_PRODUCTION_SOURCE"></a>

### `IN_MEMORY_STORE_IN_PRODUCTION_SOURCE`

**In-memory store in production source**

- **Why:** Governed production source references an Ark InMemory* store without safety.allowInMemory — durable systems should not ship ephemeral stores by accident.
- **Fix:** Provide a durable store implementation, or set safety.allowInMemory only for an explicitly ephemeral service.

<a id="PEER_ISOLATION_DISABLED"></a>

### `PEER_ISOLATION_DISABLED`

**peerIsolation disabled on a rule**

- **Why:** A same-layer or peer rule disables peerIsolation (or omits it where required), which allows cross-slice coupling the contract otherwise blocks.
- **Fix:** Restore peerIsolation: true, or set safety.allowDisabledPeerIsolation only with a documented production exception.

## ArkRules (structure and invariants)

<a id="ARKRULE_STRUCTURE"></a>

### `ARKRULE_STRUCTURE`

**ArkRule structure sensor failed**

- **Why:** An opt-in ArkRules structure sensor (private state, factory shape, event publish, …) failed on a governed file for a declared arkruleId.
- **Fix:** Restore the declared structure for the ArkRule (see arkruleSource), then preflight again. Do not demote the rule without a hash-bound policy acknowledgement.

<a id="ARKRULE_INVARIANT"></a>

### `ARKRULE_INVARIANT`

**ArkRule invariant failed**

- **Why:** Reserved / remediation-recognized code for invariant-plane failures bound to an ArkRule id (coverage path also emits INVARIANT_UNCOVERED).
- **Fix:** Fix the invariant for the ArkRule declared in arkrules/<Layer>.json, then preflight again. Do not demote without acknowledgement.

<a id="ARKRULE_SCOPE_EMPTY"></a>

### `ARKRULE_SCOPE_EMPTY`

**ArkRule appliesTo matched zero files** · often advisory

- **Why:** An ArkRule’s appliesTo globs matched no governed files — the rule cannot observe what it claims to protect.
- **Fix:** Fix appliesTo globs so they match governed files, or remove the rule. Enforced empty scope fails; advisory empty scope warns.

<a id="ARKRULE_HINT_BUDGET_EXHAUSTED"></a>

### `ARKRULE_HINT_BUDGET_EXHAUSTED`

**Structural-hint budget exhausted**

- **Why:** `orchestration-only`, `thin-adapter`, and `writes-via-aggregate` only evaluate files the hint loader preloaded. When eligible governed files exceed that budget (`coverage.maxFiles`, default `400` — there is no `arkrules.hintBudget`), those sensors never saw the rest of their scope. Enforced + unreviewed is not green. The finding names exact hinted/governed counts and per-sensor reviewed N/M of scope.
- **Fix:** Raise `coverage.maxFiles` in ark.config.json (this cap also bounds structural-hint preload; `--doctor` names the coupling) so hinted/governed counts match, then re-run with `--strict-config`. An enforced hint sensor that cannot see its scope fails strict.

<a id="ARKRULE_FILE_UNREFERENCED"></a>

### `ARKRULE_FILE_UNREFERENCED`

**ArkRules file not referenced** · often advisory

- **Why:** A JSON file under `arkrules/`, or a slice file named `arkrules.<Layer>.json` beside governed code, is not in the effective catalog, so none of its rules are enforced. Drift looks like governance until someone notices.
- **Fix:** Reference a central file from `arkRules`, set `childSlices.arkRulesFile` so a slice file is discovered, or delete it. Advisory only: it never fails the check.

<a id="ARKRULE_DUPLICATE_ID"></a>

### `ARKRULE_DUPLICATE_ID`

**ArkRule id declared more than once**

- **Why:** Two ArkRules files in one layer declare the same effective id. Central ids stay bare. A slice file is namespaced as `<childId>#<localId>`, so the same local id in two slices is not a duplicate.
- **Fix:** Rename one id, or split the files onto different slices. Config load fails closed. The catalog is not enforced until the id is unique.

<a id="ARKRULE_SCOPE_ESCAPES_SLICE"></a>

### `ARKRULE_SCOPE_ESCAPES_SLICE`

**Slice ArkRule appliesTo leaves its slice**

- **Why:** A file discovered from `childSlices.arkRulesFile` set `appliesTo` to a glob that can match outside that child slice. The default, when `appliesTo` is omitted, is the slice directory.
- **Fix:** Narrow `appliesTo` to the slice directory, or omit it. Config load fails closed. The escaping rule is not enforced.

<a id="INVARIANT_CATALOG_EMPTY"></a>

### `INVARIANT_CATALOG_EMPTY`

**Domain invariant catalog is empty** · often advisory

- **Why:** ArkRules is on and a Domain-role layer has code, but `invariants[]` has no phrases the code must preserve. Empty looks like “done” until someone fills the catalog.
- **Fix:** Add 1–2 short phrases to `invariants[]` in `arkrules/<Domain>.json` (or the mapped file). Starters show the shape. Advisory unless a domain structure rule is already enforced — then `--strict-merge` can refuse. Do not freeze this finding.

<a id="INVARIANT_UNCOVERED"></a>

### `INVARIANT_UNCOVERED`

**Invariant without coverage evidence**

- **Why:** An ArkRules invariant is under contract but no covering test title or declared symbol evidence was found (or coverage is partial). A title is a `describe` / `it` / `test` / `context` string, also with `.each`, `.only`, or `.concurrent`, and it must hold the whole id: `INV-TOTAL-CAP` does not name `INV-TOTAL`. A custom test function (`const dbIt = it.extend(...)`) also counts when it has a body and its name ends in `Describe`, `It`, or `Test`, or the file makes it from a test function. A disabled test (`it.skip`, `it.todo`, `xit`, or a test inside `describe.skip`) does not count. A comment, string, test body, or import that only mentions the id does not count. `coverage.symbol` is a non-test declaration: `function`, `class`, `const`, `method`, `type`, `interface`, or `enum`; a `Class.member` symbol must be a member of `class Class` (or of a `const Class = class {}`, `namespace Class {}`, or `const Class = {}` object literal). An enforced invariant cannot opt out with `coverage.test: false` unless it names a `coverage.symbol`: that shape is reported here as "enforced but declares no evidence". Kind is `never-had-tests` (adopt residual) vs `tests-disappeared` (suite exists). The message names what the scan found.
- **Fix:** Put the invariant id in a `describe` / `it` title, or declare the `coverage.symbol` name in a non-test file, then preflight again. A comment is not a title — move the id into the `it()` title. Treat never-had-tests as adopt residual; treat tests-disappeared as a regression. Missing test globs report partial — never fake green. When the message reports an exhausted file budget, raise `coverage.maxFiles` (or narrow `coverage.testGlobs`) in ark.config.json. The message also names every file the scan discarded and why (budget, per-file byte cap, unreadable, walk depth limit, symlink resolving outside the project root, no catalogued invariant named) — nothing is dropped in silence.

<a id="INVARIANT_COVERAGE_OUTSIDE_ROOTS"></a>

### `INVARIANT_COVERAGE_OUTSIDE_ROOTS`

**Covering test outside the declared coverage roots** · often advisory

- **Why:** The only test naming this invariant sits outside `coverage.coverageRoots` — the places the project declares its runner executes. ArkGate matches declared text and never executes tests, so it cannot tell whether that file is ever run: coverage there is a test that *exists*, not a test that *runs*.
- **Fix:** Move the test under a declared coverage root, or add its root to `coverage.coverageRoots` in ark.config.json. Advisory: it never fails strict, but promotion to enforced refuses on it.

Declaring nothing is silent unless any catalogued invariant is enforced — then missing roots fail closed (`INVARIANT_COVERAGE_ROOTS_MISSING`). Without `coverage.coverageRoots` there is no second declaration to compare against, and ArkGate makes no claim about where tests run.

<a id="INVARIANT_COVERAGE_ROOTS_MISSING"></a>

### `INVARIANT_COVERAGE_ROOTS_MISSING`

**Coverage roots missing while an invariant is enforced**

- **Why:** A catalogued domain invariant is enforced, but `ark.config.json` does not name `coverage.coverageRoots` — the folders where the project says its test runner actually goes. Without that declaration, `INVARIANT_COVERAGE_OUTSIDE_ROOTS` cannot fire and coverage can certify a test no runner runs.
- **Fix:** Add `coverage.coverageRoots` in `ark.config.json` pointing at the folder the test runner uses, then re-run. `testGlobs` alone is not enough. Fail-closed until that path is present. Not freezable.

No enforced invariant, or roots already declared, stays silent. This is not a new config key. Promotion to enforced also refuses without roots.

<a id="INVARIANT_PROBE_SURVIVED"></a>

### `INVARIANT_PROBE_SURVIVED`

**Covering tests do not pin the invariant** · often advisory

- **Why:** The committed invariant probe (`.ark/invariant-probe.json`, written by `arkgate-check --probe-invariants --write`) shows, for files that have not changed since, that the covering tests still pass with the invariant's `coverage.symbol` broken on purpose (`survived`), or never call it (`not-reached`). The test names the rule but does not pin it.
- **Fix:** Add a test case that fails when the rule is broken — the line names the change that went unnoticed — then re-run `arkgate-check --probe-invariants --write` and commit the file. Promotion to `enforced` refuses while the fresh artifact says `survived` or `not-reached`.

A status (`--doctor`) and `--rules-inventory` line only. It never enters the check, so `valid`, `--strict-merge` and the exit code do not change. A stale row (the symbol file, a covering test or the invariant changed since the run), `killed`, `inconclusive`, `unprobeable`, or no artifact at all changes nothing. The probe is opt-in, runs your own test runner in a temporary copy, and is not a mutation score — see [Probe an invariant](agent-guide.md#probe-an-invariant).

<a id="INVARIANT_TESTS_PATH_MISSING"></a>

### `INVARIANT_TESTS_PATH_MISSING`

**Domain-invariant tests path missing under adopted**

- **Why:** The project is adopted (required CI or explicit advisory) and has domain invariants that want test evidence, but `ark.config.json` does not name where those tests live. Green coverage without a real tests path is an empty checkbox.
- **Fix:** Add `coverage.testGlobs` or `coverage.coverageRoots` in `ark.config.json` pointing at a real tests folder, then re-run. Adopted mode fails closed until that path is present. Not freezable.

Not adopted, no catalogued invariants, or every invariant sets `coverage.test: false`, stays silent. This is not a new config key.

## ArkRun (opt-in extra)

Live adapters specialize `nextAction` with the call-site name or specifier when present
(casual `enthusiastHint` + engineer `nextAction`). Catalog **Fix** is the stable no-target form.

The undeclared-* sensors only count a call whose receiver is **traced to the kernel**: a local
bound from a kernel factory, an identifier imported from a `kernelRoots` / `compositionRoots`
module (resolved through tsconfig `paths`, and through barrels that re-export a root), a plain
alias (`const kernel = ark`) or `typeof ark` binding, a binding typed `ArkKernel` / `EventBus` / `EventPublisher` / `ArkRunPublisher` imported
from `arkgate/runtime` or `arkgate/nestjs` (including `this.ark` constructor injection), its
`.eventBus`, a `publisher(..)` result, or destructured kernel members. `res.send`,
`require.resolve`, `subject.subscribe`, and other same-named methods are not kernel calls — unless
the receiver cannot be traced (an untyped parameter) **and** the literal name is a kernel-valid
intent (`Domain.…`, `Application.…`, the only names a kernel accepts); then it counts.
The call name is a string literal or a same-file `define(..)` / `defineIntent(..)` creator
(or string constant). When an enforced call names neither (for example an imported creator),
analysis reports completeness reason `ARKRUN_INTERACTION_NAME_INCOMPLETE` (partial, never green).
A `publisher(source)` binding without a literal is not incomplete — the emitted name is checked
on the chained `.publish` / `.send`.

<a id="ARKRUN_MISSING_ROOT"></a>

### `ARKRUN_MISSING_ROOT`

**No kernel factory in composition roots**

- **Why:** The ArkRun extra is on but no kernel factory (createArkKernel / createStrictArkKernel / createLenientArkKernel, their *FromConfig variants, or ArkModule.forRoot / forRootAsync imported from arkgate/nestjs) was found in arkRun.compositionRoots, so agents can skip the kernel while the write gate stays green.
- **Fix:** Import createStrictArkKernel from arkgate/runtime (same npm package; @arkgate/runtime is deprecated) and call it in a composition root listed in arkRun.compositionRoots, then preflight again. Never mechanical-safe — factory placement is a design decision.

<a id="ARKRUN_KERNEL_IN_DOMAIN"></a>

### `ARKRUN_KERNEL_IN_DOMAIN`

**Domain-role layer imports the kernel**

- **Why:** A Domain-role layer imports arkgate/runtime, arkgate/nestjs, @arkgate/runtime, or kernel types. Domain stays kernel-free; composition roots and adapters own the factory.
- **Fix:** Move the kernel import out of the Domain-role layer into a composition root or adapter. Import from arkgate/runtime (same npm package; @arkgate/runtime is deprecated), then preflight again. Never mechanical-safe.

<a id="ARKRUN_DIRECT_NEW"></a>

### `ARKRUN_DIRECT_NEW`

**Managed type constructed with new**

- **Why:** A managed non-Domain file constructs an admitted type with new outside an ArkRun composition-root factory, skipping kernel resolve/registration.
- **Fix:** Resolve the type from the kernel instead of constructing it with new, then preflight again. Never mechanical-safe — rewiring construction is a design decision.

<a id="ARKRUN_UNDECLARED_EMIT"></a>

### `ARKRUN_UNDECLARED_EMIT`

**Emit name not in raises/sends**

- **Why:** A publisher / publish / raise / send call on a receiver traced to the kernel names an intent (string literal or same-file define/defineIntent binding) that is not listed in the file’s raises or sends declaration.
- **Fix:** Add the existing call-site name to raises or sends on the managed component, then preflight again. Mechanical-safe only when that literal already exists and the edit is the declaration list; inventing a new emit stays judgment.

<a id="ARKRUN_UNDECLARED_HANDLE"></a>

### `ARKRUN_UNDECLARED_HANDLE`

**Handle name not in reactsTo**

- **Why:** A subscribe / registerHandler call on a receiver traced to the kernel names an intent (string literal or same-file define/defineIntent binding) that is not listed in the file’s reactsTo declaration.
- **Fix:** Add the existing call-site name to reactsTo on the managed component, then preflight again. Mechanical-safe only when that literal already exists and the edit is the declaration list; inventing a new handle stays judgment.

<a id="ARKRUN_UNDECLARED_DEPEND"></a>

### `ARKRUN_UNDECLARED_DEPEND`

**Depend name not in uses**

- **Why:** A resolve / resolveSingleton call on a receiver traced to the kernel names a component that is not listed in the file’s uses declaration.
- **Fix:** Add the existing call-site name to uses on the managed component, then preflight again. Mechanical-safe only when that literal already exists and the edit is the declaration list; inventing a new depend stays judgment.

<a id="ARKRUN_TRANSPORT_BYPASS"></a>

### `ARKRUN_TRANSPORT_BYPASS`

**Homemade broker or emitter import**

- **Why:** A managed layer imports a closed broker/queue/emitter specifier (EventEmitter, queue clients, …) instead of the ArkRun kernel transport.
- **Fix:** Send through the ArkRun kernel transport instead of importing that broker or emitter, then preflight again. Never mechanical-safe — homemade buses stay judgment.

## ArkOrder (opt-in extra)

Haken slaving: few slow keys (ξ) determine derived fast state. Field ingest never mints a pattern.

<a id="ARKORDER_MISSING_PLANE"></a>

### `ARKORDER_MISSING_PLANE`

**No createOrderPlane in plane roots**

- **Why:** The ArkOrder extra is on but no createOrderPlane factory was found in arkOrder.planeRoots, so agents can skip the pattern plane while the write gate stays green.
- **Fix:** Import createOrderPlane from arkgate/order and call it in a plane root listed in arkOrder.planeRoots, then preflight again. Never mechanical-safe — factory placement is a design decision.

<a id="ARKORDER_KERNEL_IN_DOMAIN"></a>

### `ARKORDER_KERNEL_IN_DOMAIN`

**Domain-role layer imports the order plane**

- **Why:** A Domain-role layer imports arkgate/order. Domain stays plane-free; planeRoots own the factory.
- **Fix:** Move the arkgate/order import out of the Domain-role layer into a plane root or adapter, then preflight again. Never mechanical-safe.

<a id="ARKORDER_GENERIC_UPDATE"></a>

### `ARKORDER_GENERIC_UPDATE`

**Generic update of ξ**

- **Why:** A call to update/patch/set on the order plane rewrites the slow pattern. Haken slaving forbids generic ξ mutation. The static sensor only reports a receiver that is a plane on direct evidence: an identifier bound to `createOrderPlane(...)` in the same file, annotated `: OrderPlane`, a `plane` / `*Plane` named import from a declared `planeRoots` module, or a `plane` / `*Plane` name in a file that imports `arkgate/order` (also through `?.`, `!`, or `(x as T)`). A name alone is not evidence: `clipPlane.set(...)` / `controlPlane.update(...)` with no ArkOrder import stay silent, and so do `new Map().set(...)` or `prisma.x.update(...)` in the plane-root file.
- **Fix:** Use release() for the first freeze of ξ. Later pattern change is proposeRelease then apply(ProposeResult). Never update/patch/set. Never mechanical-safe.

<a id="ARKORDER_TOO_MANY_PARAMS"></a>

### `ARKORDER_TOO_MANY_PARAMS`

**Too many slow keys**

- **Why:** ξ has more keys than arkOrder.maxXiKeys. Haken requires a few slow modes, not a dump of microstate.
- **Fix:** Cut ξ to the slow keys that actually slave the rest, then preflight again. Never mechanical-safe.

<a id="ARKORDER_INGEST_WRITES_XI"></a>

### `ARKORDER_INGEST_WRITES_XI`

**ingest assigned into ξ**

- **Why:** An ingest() result is written into a Release or ξ store. ingest may absorb, escalate_up, or hold; it never mints a pattern. Static evidence is a whole-word `xi` / `release` / `pattern` / `house` / `current` holder, an `xi` camelCase head (`xiNext`), or a `…Xi` / `…Release` / `…Pattern` tail (`nextXi`, `currentRelease`), as a binding or a property write such as `store.xi =` / `this.nextXi =`. Names that only start with those words (`currentResidual`, `patternResult`, `releaseState`) and comparisons (`===`) are not evidence — a deliberate false negative.
- **Fix:** Keep ingest results as absorb/escalate_up/hold only. Change ξ with proposeRelease then apply(ProposeResult). Never mechanical-safe.

<a id="ARKORDER_XI_FIELD_WRITE"></a>

### `ARKORDER_XI_FIELD_WRITE`

**Slow key written around the order plane**

- **Why:** A managed-layer file imports a persistence driver and writes a declared arkOrder.xiKeys name. Field events absorb or escalate; they do not PATCH the slow pattern. The write must go through a persistence client: `db` / `tx` / `client` / `prisma` / `drizzle`, an inline `new PrismaClient()` / `drizzle(...)`, a name bound in the file to a driver constructor (`const orm = new PrismaClient()`, a class field, or `this.orm = ...`), a name annotated with a driver client type (`constructor(private readonly orm: PrismaClient)`), or a named import from a local `db` / `database` / `prisma` / `drizzle` / `orm` module. `repo.update(...)` and a client from any other module name are not evidence.
- **Fix:** Keep invoices, seats, hours, and logs on ingest. Change the slow key with proposeRelease then apply(ProposeResult), then preflight again. Never mechanical-safe.

<a id="ARKORDER_INFORMATION_BUDGET"></a>

### `ARKORDER_INFORMATION_BUDGET`

**Projection observes a forbidden kind**

- **Why:** h(ξ) allowedKinds includes a kind listed in informationBudget.cannotObserve. A scale may not look at what it was told not to see. Static sensor (`arkorder-information-budget`): a literal `allowedKinds: [...]` entry that a literal `cannotObserve: [...]` denies, in a file that calls createOrderPlane; computed arrays stay silent. Runtime: release, proposeRelease, apply, refreshSigma, and restore throw before the Release is offered or persisted; project and ingest re-check.
- **Fix:** Cut that kind from the projector or from cannotObserve, then preflight again. Never mechanical-safe.

<a id="ARKORDER_XI_TTL"></a>

### `ARKORDER_XI_TTL`

**Slow key carries a freshness field**

- **Why:** ξ named ttl/freshUntil/maxAge. Freshness belongs on σ. A slow parameter that expires per transaction is not slow. Static sensor (`arkorder-xi-ttl`): such a key (including shorthand `{ plan, ttl }`) in the ξ literal (first argument) of `plane.release({...})` / `plane.proposeRelease({...})` on a plane receiver (same evidence as `ARKORDER_GENERIC_UPDATE`); σ (second argument) may carry freshUntil. The runtime plane throws the same code.
- **Fix:** Move freshness onto σ (freshUntil) and keep ξ stable, then preflight again. Never mechanical-safe.

<a id="ARKORDER_STALE_SIGMA"></a>

### `ARKORDER_STALE_SIGMA`

**σ is stale**

- **Why:** ingest ran after σ.freshUntil (or sigmaMaxAgeMs). ξ does not TTL. A numeric σ.freshUntil is honored on its own and wins over sigmaMaxAgeMs. Runtime only: ingest returns `hold` with reason `stale-sigma`; this is not a static sensor and `arkOrder.mode` does not promote it.
- **Fix:** Call refreshSigma and ingest again, or proposeRelease then apply(ProposeResult) if the pattern changed. Never mechanical-safe.

<a id="ARKORDER_UNVALVED_RELEASE"></a>

### `ARKORDER_UNVALVED_RELEASE`

**Second freeze without the valve**

- **Why:** release() already froze the big choice. A later release() with a different value does not land. First freeze is release(); later change is proposeRelease then apply.
- **Fix:** Change the choice with proposeRelease then apply. release() is only the first freeze. Never mechanical-safe.

`restore()` raises the same code on a live plane when the Release would change ξ or carry a version other than the current one or the next one (no rollback, no jump).

<a id="ARKORDER_STALE_PROPOSAL"></a>

### `ARKORDER_STALE_PROPOSAL`

**Proposal is not bound to the current Release**

- **Why:** apply() got a ProposeResult computed against another Release (another apply landed first), one missing its base binding, or one whose reviewed blast radius is not the transition that would commit. The binding is data, not a capability: a proposal that states the current base and the exact transition applies whoever built it. Runtime only.
- **Fix:** Run proposeRelease again against the current Release, review the new blast radius, then apply that proposal. Never mechanical-safe.

## Atomic preflight and change sets

<a id="INVALID_CHANGE_PATH"></a>

### `INVALID_CHANGE_PATH`

**Unsafe change path**

- **Why:** A change set entry is not a safe, non-empty project-relative path (absolute, escape, empty, or NUL).
- **Fix:** Use canonical project-relative paths only in the atomic change set, then preflight again.

<a id="DUPLICATE_CHANGE_PATH"></a>

### `DUPLICATE_CHANGE_PATH`

**Duplicate path in change set**

- **Why:** The atomic change set lists more than one operation for the same path.
- **Fix:** Collapse to one create/update/delete per path, then preflight again.

<a id="DELETE_TARGET_MISSING"></a>

### `DELETE_TARGET_MISSING`

**Delete target missing**

- **Why:** A delete operation targets a path that is not present in the supplied base tree.
- **Fix:** Remove the delete, or include the file in the base tree facts, then preflight again.

<a id="CHANGE_SET_EMPTY"></a>

### `CHANGE_SET_EMPTY`

**Empty change set**

- **Why:** Atomic preflight was invoked with no create, update, or delete operations.
- **Fix:** Provide at least one change operation, then preflight again.

<a id="FACTS_IDENTITY_MISMATCH"></a>

### `FACTS_IDENTITY_MISMATCH`

**Base/candidate facts identity mismatch**

- **Why:** Base and candidate resolved facts disagree on resolver, compiler, evidence requirements, or package identity — verdicts would not be comparable.
- **Fix:** Regenerate both fact snapshots with the same resolver/compiler/evidence requirements, then preflight again.

<a id="CANDIDATE_DELETE_NOT_APPLIED"></a>

### `CANDIDATE_DELETE_NOT_APPLIED`

**Candidate still contains deleted path**

- **Why:** Facts claim a delete, but the candidate tree still includes the path.
- **Fix:** Ensure the candidate facts apply the delete (path absent), then preflight again.

<a id="CANDIDATE_CHANGE_MISSING"></a>

### `CANDIDATE_CHANGE_MISSING`

**Declared change missing from candidate**

- **Why:** The change set declares a create/update whose path is missing from candidate facts.
- **Fix:** Include the new content in the candidate facts (or drop the operation), then preflight again.

<a id="CANDIDATE_CONTENT_HASH_MISMATCH"></a>

### `CANDIDATE_CONTENT_HASH_MISMATCH`

**Candidate content hash mismatch**

- **Why:** The candidate file content hash does not match the hash expected for the declared change.
- **Fix:** Rebuild candidate facts from the exact proposed content, then preflight again.

<a id="UNDECLARED_CANDIDATE_CHANGE"></a>

### `UNDECLARED_CANDIDATE_CHANGE`

**Undeclared candidate change**

- **Why:** Candidate facts differ from base for a path that was not listed in the explicit change set.
- **Fix:** Declare every path that changes in the atomic change set, then preflight again.

<a id="ATOMIC_PREFLIGHT_UNAVAILABLE"></a>

### `ATOMIC_PREFLIGHT_UNAVAILABLE`

**Atomic preflight unavailable**

- **Why:** The host/MCP path could not run the atomic preflight engine (missing facts, incomplete setup, or unsupported mode).
- **Fix:** Run `npx arkgate preflight --changes <file> --json` with a complete batch, or run ark-check after the files are on disk. Do not treat missing preflight as green.

<a id="WRITE_GATE_UNAVAILABLE"></a>

### `WRITE_GATE_UNAVAILABLE`

**Write gate could not run**

- **Why:** The write gate could not load its own inputs (`ark.config.json` missing, unreadable, or invalid; a referenced ArkRules file missing or invalid; or the built library missing), so it cannot judge this governed source write (existing files included), or a write would leave `ark.config.json` or a referenced ArkRules file unloadable. No checker, no write: the hook blocks instead of letting the write through unchecked.
- **Fix:** Fix the reported input (repair `ark.config.json` or the ArkRules file, or run `npm run build` / reinstall arkgate from npm), then retry the same write. Do not remove the hook to get past it.

<a id="WRITE_GATE_INPUT_TRUNCATED"></a>

### `WRITE_GATE_INPUT_TRUNCATED`

**Host truncated the write input**

- **Why:** The host passed `toolInputTruncated`: this write reached the gate as a fragment, so the gate cannot judge the full content — a denied edge can hide inside the missing tail. A fragment is never validated as if complete; the hook denies fail-closed (#396).
- **Fix:** Re-send the write with the full input — a smaller diff or a split edit — then retry. Do not weaken `ark.config.json` to get past it.

<a id="WRITE_GATE_STALE_GLOBAL"></a>

### `WRITE_GATE_STALE_GLOBAL`

**Wrong arkgate version running the gate**

- **Why:** The running `arkgate-mcp` is not the copy this project expects (a stale global fell through in a worktree without `node_modules`). A gate running the wrong version denies with schema noise instead of enforcing this repo's contract, so the hook refuses fail-closed (#395).
- **Fix:** Install the project's arkgate (the package manager's install command in this worktree) or remove the stale global copy, then retry the same write. Do not remove the hook to get past it.

<a id="DESIGN_SMELL_REGRESSION"></a>

### `DESIGN_SMELL_REGRESSION`

**Design smell regression on base-relative ratchet**

- **Why:** Compared to the base ref, the candidate introduces a created-path `domain-logic-in-ui` file under `--strict-merge`, or introduces or worsens a blocking design-smell class under `--fail-on-new-smells`.
- **Fix:** Move the new UI business rule out of the created file (or revert a `--fail-on-new-smells` regression), then re-run with the same base ref.

## Analysis host and completeness

<a id="ANALYSIS_PARSE_INCOMPLETE"></a>

### `ANALYSIS_PARSE_INCOMPLETE`

**Parse incomplete**

- **Why:** Governed source could not be fully parsed; evidence includes the TypeScript diagnostic (line + message). Incremental mid-edit parse is normal for agents. Contract `exclude` paths skip the write hook.
- **Fix:** Finish the source or fix the reported syntax error, then re-run `npx arkgate-check`. The write hook does not deny solely on mid-edit parse. Partial never means pass.

<a id="LEXICAL_EVIDENCE_INCOMPLETE"></a>

### `LEXICAL_EVIDENCE_INCOMPLETE`

**Lexical evidence incomplete**

- **Why:** This check only saw one file, so it cannot fully prove how the import resolves. The result is provisional — `ark-check` on the project is the authority.
- **Fix:** For a complete verdict, run `npx arkgate-check --root . --config ark.config.json` (or `ark_prepare_change` over MCP with the full candidate batch). Read `lexicalValid` for the one-file result. The write hook adds its own hook-only note to its deny text.

<a id="ANALYSIS_COVERS_NO_FILES"></a>

### `ANALYSIS_COVERS_NO_FILES`

**Analysis covered no files**

- **Why:** No file matched the contract `include` and layer patterns under the analyzed root, so the run had nothing to check. Every rule is vacuously satisfied on an empty set: a green here would read exactly like a green over a governed tree while certifying nothing. Usual causes are a `--root` the contract misses, basename walk-up adopting a parent that governs nothing, or `include` / `exclude` / layer patterns that match nothing. An explicit `--config` path stays a file: the check runs on `--root`.
- **Fix:** Point `--root` at the tree the contract describes, or keep the contract inside that tree, or fix the `include` / `exclude` / layer patterns so they match real files — then re-run `npx arkgate-check --root . --config ark.config.json`. `--plan` and `--coverage` report the empty scope without refusing, and `--adopt-contract --write` proposes an `include` that matches the tree. This is a refusal about ArkGate's own inputs, not a finding about your code; no baseline or policy acknowledgement can suppress it, and `exclude` cannot silence it — the "is there source here" probe deliberately ignores the contract's own `exclude`, skips dot-directories, never follows a symlink, and skips `*.config.*` tooling files so a polyglot repo is not mistaken for a mismatch.

<a id="ANALYSIS_HOST_UNAVAILABLE"></a>

### `ANALYSIS_HOST_UNAVAILABLE`

**Analysis host unavailable**

- **Why:** No usable TypeScript / analysis host was available for this invocation.
- **Fix:** Install a supported TypeScript version visible to the project, then re-run. Unavailable analysis is fail-closed.

## Literal path drift

Reported by `arkgate-check --path-drift` only — this pass is not part of the
architecture verdict. A path written inside a string, a comment or a docstring
is invisible to the rest of the gate: `tsc` resolves imports, not strings, and
ESLint does not either, so a rename compiles green and the reference lies
afterwards. Field data from a 783-rename migration found the drift in four
forms — the tsconfig alias, a relative literal, a path written without the
include-root prefix, and prose (the largest class, and the only one with no
detector anywhere; it turned up in `.ts`, `.tsx` and `.css`).

The pass reads every text format where a repo path is written by hand
(`.ts .tsx .mts .cts .js .jsx .mjs .cjs .css .scss .json .md`), skips generated
files, and reports every file it refused to read, by reason.

<a id="LITERAL_PATH_DRIFT"></a>

### `LITERAL_PATH_DRIFT`

**Literal path moved by a rename**

- **Why:** A repo path written inside a string, a comment or a docstring no longer resolves, and the rename set says where it went. Nothing in the gate sees this class: `tsc` resolves imports, not strings, and ESLint does not either, so the rename compiles green and the reference lies afterwards. It appears in four forms — the tsconfig alias, a relative literal, a path written without the include-root prefix, and prose — and a hand sweep reliably covers one of them.
- **Fix:** Apply the suggested replacement, or re-run `npx arkgate-check --path-drift --base-ref <ref> --write` to apply every writable anchored replacement at once. The rewrite is mechanical and one-directional: the destination comes from the rename, it must itself resolve and be path-shaped, and the token is rewritten in the form the author wrote it in. A destination that leaves the alias root of the literal is reported with the target only and must be rewritten by hand.

Only a rename whose source really is gone and that has exactly one destination
may anchor a finding. A source that maps to two destinations is not a
one-directional fix, so it anchors nothing and its references fall through to
the advisory list below; the count is printed.

<a id="LITERAL_PATH_UNRESOLVED"></a>

### `LITERAL_PATH_UNRESOLVED`

**Literal path does not resolve** · often advisory

- **Why:** A literal that looks like a repo path does not resolve under this root, and no rename explains where it went. Unlike `LITERAL_PATH_DRIFT` this is a candidate, not a verdict: with nothing to anchor it, ArkGate cannot tell a dead reference from an illustrative path in a comment, an example in documentation, or a path belonging to another tree.
- **Fix:** Read the candidate and decide: fix the path, or leave it. Advisory only — it never fails a run and is never rewritten by `--write`, because there is no destination to propose. Run `--path-drift --all` to list the sweep.

The sweep is opt-in for exactly the reason the coverage budget is reported
rather than hidden: on a repository that *writes about* paths it produced 4085
candidates out of 9536 literals, nearly all of them illustrative. Listing that
by default would be ArkGate's inability to resolve a string presented as a fact
about your code. The count is always printed, so opting out of the list is
never opting out of knowing.

## Files nothing imports

Status (`arkgate-check --doctor`) reads the import edges the check already
resolved. A governed file that nothing imports — no governed file, no test,
no project script, no known entry point — is listed in status details
(`--doctor --all`), in `--json` under `doctor.orphanModules`, and in the
HTML report. The compact status prints one count line at most. It is not a
score and never changes the check.

Entry points come from a closed list: `package.json` (`main`, `module`,
`types`, `exports`, `bin`, scripts) and CI workflow run steps, framework
conventions (Next, Vite, Nest, Vercel, Storybook), the arkRun / arkOrder /
slice-wall roots in `ark.config.json`, config and setup files, ambient
declaration files, and `.ark/entry-points.json`:

```json
{
  "schemaVersion": "1",
  "entryPoints": [
    { "glob": "src/plugins/**", "reason": "loaded by name at runtime", "reviewBy": "2027-01-01" }
  ]
}
```

<a id="ORPHAN_MODULE"></a>

### `ORPHAN_MODULE`

**File nothing imports** · often advisory

- **Why:** No governed file, test or entry point imports this module. It is the leftover an agent leaves when a rewrite lands next to the old file. Status reads it from the import facts the check already resolved, so it never changes the verdict. When a dynamic import, an unresolved import or an unmapped entry could reach the file, the item says so (`maybe-dynamic`, `maybe-unresolved`) and the list is `partial`.
- **Fix:** Delete the file through the write gate, one file at a time. If a framework, a script or a runtime loader uses it, add a glob with a reason to `.ark/entry-points.json` (optional `reviewBy`) instead. Advisory only — it never fails a run.

<a id="UNUSED_EXPORT"></a>

### `UNUSED_EXPORT`

**Export nothing imports by name** · often advisory

- **Why:** An export no governed file or test imports by name. Listed only in status details (`--doctor --all`) and the report. Default, namespace, star, dynamic and require use count as using every export, so those files are skipped.
- **Fix:** Drop the export keyword (or the code) if nothing outside the file needs it, or keep it when it is public API an entry point exposes. Advisory only — it never fails a run.

## Copies across a wall

A slice wall denies the import. The cheapest way around it is to copy the
code, and a copy is not an import. Status details (`arkgate-check --doctor --all`)
and the HTML report list near-identical code whose copies sit on two sides of
a wall, or in two layers, with a place the shared code could live. `--json`
carries it under `doctor.crossWallDuplication`; without `--all` it says
`not-run` and names the command. It is not a score and never changes the check.

The copies come from token fingerprints taken while status runs: one parse per
governed file with the TypeScript ArkGate already loaded. Tests, `.d.ts`,
generated files (default globs, or a `@generated` / `GENERATED FILE` /
`DO NOT EDIT` header in the first five lines) and files over 256 KB are never
read for this. A copy is listed only when the import between its two files is
one the check would deny, or when it sits in two layers. Copies inside one
slice are counted, never listed. A path the wall cannot classify is counted,
never listed. The constants are fixed: at least 50 tokens and 5 lines, and at
least 60% of the names matching. When a cap stops the pass, the section says
`partial` and how much was left.

<a id="CROSS_WALL_DUPLICATE"></a>

### `CROSS_WALL_DUPLICATE`

**Code copied across a wall** · often advisory

- **Why:** Near-identical code sits on two sides of a slice wall (`cross-slice`, `cross-parent`, `cross-sibling`) or in two layers that may not import each other (`cross-layer-walled`). The wall would deny the import, so the code was copied instead. Fingerprints are taken at status time and never enter the check, so the verdict does not change.
- **Fix:** Move one copy to a shared home the wall allows — the declared shared root, the universe common folder, or a layer both sides may import — then import it from both sides. One move at a time, through the write gate (`/ark-place` names the destination). Advisory only — it never fails a run.

<a id="CROSS_LAYER_DUPLICATE"></a>

### `CROSS_LAYER_DUPLICATE`

**Code copied in two layers** · often advisory

- **Why:** Near-identical code sits in two layers, and at least one of them may import the other (`cross-layer`).
- **Fix:** Keep one copy in the lower layer both sides may import, and import it from the other. One move at a time, through the write gate. Advisory only — it never fails a run.

## Port adapters

<a id="ADAPTER_NOT_ALLOWED_FOR_PORT"></a>

### `ADAPTER_NOT_ALLOWED_FOR_PORT`

**Adapter not allowed for port**

- **Why:** Runtime/port wiring selected an adapter implementation that the architecture profile does not allow for that port.
- **Fix:** Bind an allowed adapter for the port, or adjust the profile with an explicit policy decision — then re-run.

## Snippet / AICodeGate policy

<a id="FORBIDDEN_PATTERN"></a>

### `FORBIDDEN_PATTERN`

**Forbidden regex pattern**

- **Why:** Snippet content matched a project or profile forbiddenPatterns rule.
- **Fix:** Remove or rewrite the matching code so the pattern no longer matches, then re-run the snippet gate.

<a id="FORBIDDEN_SUBSTRING"></a>

### `FORBIDDEN_SUBSTRING`

**Forbidden substring**

- **Why:** Snippet content contained a forbidden substring from the AI gate options/profile.
- **Fix:** Remove the forbidden substring, then re-run the snippet gate.

<a id="FORBIDDEN_IMPORT"></a>

### `FORBIDDEN_IMPORT`

**Forbidden import target**

- **Why:** Snippet imported or required a module listed as forbidden for the active profile.
- **Fix:** Import an allowed module or inject the dependency behind a port, then re-run.

<a id="POLICY_VIOLATION"></a>

### `POLICY_VIOLATION`

**Policy engine violation**

- **Why:** A registered Policy failed on the snippet or generated code under evaluation.
- **Fix:** Adjust the code to satisfy the named policy, or change the policy only through an explicit contract decision.

<a id="POLICY_WEAKENING_BLOCKED"></a>

### `POLICY_WEAKENING_BLOCKED`

**Law file weakening blocked by write gate**

- **Why:** A direct Write/Edit/MultiEdit/ApplyPatch change weakens ark.config.json or a referenced ArkRules catalog without an active contract session or matching policy acknowledgement.
- **Fix:** Keep the architecture rules intact, or run an explicit contract session (ARK_CONTRACT_SESSION=1) / matching --policy-ack acknowledgement for an intentional weakening.

<a id="EXTENSION_ERROR"></a>

### `EXTENSION_ERROR`

**AI gate extension error**

- **Why:** A registered AICodeGate extension threw while analyzing the snippet.
- **Fix:** Fix or remove the failing extension; do not ignore extension failures as pass.

<a id="AST_ANALYZER_ERROR"></a>

### `AST_ANALYZER_ERROR`

**AST analyzer error**

- **Why:** Built-in AST/symbol analysis failed (host error or unexpected analyzer exception).
- **Fix:** Ensure TypeScript host and snippet are valid; re-run. If the analyzer crashes on valid input, file a bug with a minimal fixture.

## Configuration diagnostics

<a id="CONFIG_INVALID_DYNAMIC_IMPORT_ALLOWLIST"></a>

### `CONFIG_INVALID_DYNAMIC_IMPORT_ALLOWLIST`

**Invalid dynamicImportAllowlist** · often advisory

- **Why:** dynamicImportAllowlist is present but not an array of file globs.
- **Fix:** Set dynamicImportAllowlist to an array of project-relative globs (or omit it).

<a id="CONFIG_INVALID_SAFETY"></a>

### `CONFIG_INVALID_SAFETY`

**Invalid safety object** · often advisory

- **Why:** The safety field is present but not an object.
- **Fix:** Use a safety object with optional maxTsSuppressions, maxAnyCasts, allowInMemory, allowDisabledPeerIsolation.

<a id="CONFIG_INVALID_SAFETY_THRESHOLD"></a>

### `CONFIG_INVALID_SAFETY_THRESHOLD`

**Invalid safety threshold** · often advisory

- **Why:** A safety threshold (maxTsSuppressions / maxAnyCasts) is not a non-negative integer.
- **Fix:** Set each threshold to a non-negative integer.

<a id="CONFIG_NO_LAYERS"></a>

### `CONFIG_NO_LAYERS`

**No layers configured** · often advisory

- **Why:** ark.config.json has no file layers, so import-boundary enforcement cannot classify files.
- **Fix:** Declare at least one layer with name + patterns (or run ark start / a preset).

<a id="CONFIG_LAYER_WITHOUT_NAME"></a>

### `CONFIG_LAYER_WITHOUT_NAME`

**Layer missing name** · often advisory

- **Why:** A configured layer entry has no name.
- **Fix:** Give every layer a unique non-empty name.

<a id="CONFIG_INVALID_FORBIDDEN_GLOBALS"></a>

### `CONFIG_INVALID_FORBIDDEN_GLOBALS`

**Invalid forbiddenGlobals** · often advisory

- **Why:** A layer’s forbiddenGlobals is not an array of strings; the entry is ignored.
- **Fix:** Use an array of strings (e.g. ["fetch", "Date.now"]).

<a id="CONFIG_LAYER_WITHOUT_PATTERNS"></a>

### `CONFIG_LAYER_WITHOUT_PATTERNS`

**Layer without patterns** · often advisory

- **Why:** A named layer has no file patterns and will never classify files.
- **Fix:** Add patterns globs that match the layer’s source tree.

<a id="CONFIG_INVALID_LAYER_PATTERN"></a>

### `CONFIG_INVALID_LAYER_PATTERN`

**Invalid layer pattern** · often advisory

- **Why:** A layer pattern is not a valid glob / failed to compile.
- **Fix:** Fix the pattern syntax for that layer.

<a id="CONFIG_LAYER_PATTERN_NO_MATCHES"></a>

### `CONFIG_LAYER_PATTERN_NO_MATCHES`

**Layer pattern matched no files** · often advisory

- **Why:** A layer pattern matched zero included files (often a typo or include mismatch).
- **Fix:** Adjust the pattern or include roots so governed files match.

<a id="CONFIG_DUPLICATE_LAYER"></a>

### `CONFIG_DUPLICATE_LAYER`

**Duplicate layer name** · often advisory

- **Why:** The same layer name appears more than once in configuration.
- **Fix:** Rename or merge duplicate layer entries.

<a id="CONFIG_RULE_UNKNOWN_FROM_LAYER"></a>

### `CONFIG_RULE_UNKNOWN_FROM_LAYER`

**Rule unknown from layer** · often advisory

- **Why:** A dependency rule references a source layer name that is not declared.
- **Fix:** Fix the rule’s from field to a declared layer name.

<a id="CONFIG_RULE_UNKNOWN_TO_LAYER"></a>

### `CONFIG_RULE_UNKNOWN_TO_LAYER`

**Rule unknown to layer** · often advisory

- **Why:** A dependency rule references a target layer name that is not declared.
- **Fix:** Fix the rule’s to field to a declared layer name.

<a id="CONFIG_AMBIGUOUS_LAYERS"></a>

### `CONFIG_AMBIGUOUS_LAYERS`

**Ambiguous layer classification** · often advisory

- **Why:** Some files match multiple layers at equal specificity; classification falls back to declaration order.
- **Fix:** Disambiguate overlapping patterns so each file has one clear layer owner.

<a id="CONFIG_CATCH_ALL_OVERLAP"></a>

### `CONFIG_CATCH_ALL_OVERLAP`

**Catch-all overlaps another layer**

- **Why:** A directory catch-all (such as `src/**`) matches the same paths as another layer’s pattern, and that pattern does not name a deeper directory. Every overlapping file would otherwise be reported as governed by whichever glob scores higher.
- **Fix:** Remove the catch-all, or give the other layer a deeper directory (`src/domain/**` under `src/**`). An extension-only glob such as `src/**/*.ts` is not a deeper directory.

<a id="CONFIG_WORKSPACE_OUT_OF_INCLUDE"></a>

### `CONFIG_WORKSPACE_OUT_OF_INCLUDE`

**Declared workspace is out of include**

- **Why:** A workspace root from package.json workspaces, pnpm-workspace.yaml, rush.json, or lerna.json is neither covered by include nor listed in workspaceExclusions with a reason. Coverage of the included files is not coverage of the repo.
- **Fix:** Add the workspace root to include, or set workspaceExclusions to `[{ "root": "<root>", "reason": "why it stays out" }]`.

<a id="CONFIG_UNCLASSIFIED_FILES"></a>

### `CONFIG_UNCLASSIFIED_FILES`

**Unclassified included files** · often advisory

- **Why:** Included source files match no layer pattern; import rules will not enforce on them.
- **Fix:** Extend layer patterns or narrow include so every governed file is classified.

<a id="CONFIG_LAYER_MISSING_OWNER"></a>

### `CONFIG_LAYER_MISSING_OWNER`

**Layer missing owner**

- **Why:** `requireLayerOwners` is on and this layer has no owners. Writes to that house fail closed, like a folder with no name on the door.
- **Fix:** Add a GitHub handle or email to that layer’s owners in ark.config.json (`/ark-adopt`), then re-run. Reserved/allowEmpty houses may stay unnamed.

<a id="CONFIG_SLICE_IDENTITY_COLLISION"></a>

### `CONFIG_SLICE_IDENTITY_COLLISION`

**Starred slice prefixes share one id**

- **Why:** `sliceIdentity` is `stars` and two different `sliceFolders` prefixes bind as the same slice id. Parallel trees of one feature do that on purpose; unrelated trees that share the last folder name merge by accident. The warning names both paths.
- **Fix:** Keep `stars` when those prefixes are one feature. Otherwise use `path`, or rename the last literal so the prefixes do not bind as the same id. Advisory — it does not fail the check.

<a id="CONFIG_CHILD_SLICES_VERSION"></a>

### `CONFIG_CHILD_SLICES_VERSION`

**Config needs a newer arkgate than a pinned copy**

- **Why:** `ark.config.json` uses a slice key (`childSlices`, `sharedImportsSlice` `"deny-cross-parent"` or its object form, `sliceIdentity`, `sharedImportsSlice`, `childSlices.message`, `siblings.ratchet`) that an arkgate pinned in this repo rejects at config load. Emitted only with evidence of that pin: an exact `package.json` dependency, the installed `node_modules/arkgate`, `package-lock.json`, a `scripts/*hook*` or host hook command, or a CI workflow. Silent otherwise. The finding's location is that file and line.
- **Fix:** Bump the named file to the version the finding's `nextAction` gives (or newer), then run Ark again. This warning does not fail the check.

<a id="CONFIG_CHILD_SLICE_EXTENDS"></a>

### `CONFIG_CHILD_SLICE_EXTENDS`

**Child slice id does not extend its universe**

- **Why:** A path resolved a child id that is not the universe id plus a further segment. The child wall does not treat that id as a child, so the edge is universe common until the folders line up.
- **Fix:** Point childSlices.sliceFolders at children under the same universe id the outer sliceFolders already names. Doctor names the path. Advisory — it does not fail the check.

<a id="CONFIG_CHILD_SLICE_CROSS_UNIVERSE"></a>

### `CONFIG_CHILD_SLICE_CROSS_UNIVERSE`

**Child slice allowance cannot cross the universe wall**

- **Why:** childSlices.allowedCrossSlice names a pattern that can match two universes. That list clears only a sibling crossing inside one universe. The universe wall still denies the edge.
- **Fix:** Narrow the pattern so both sides share one universe prefix (features/projects/* to features/projects/d2d-item), or remove the entry. This warning does not fail the check.

<a id="CONFIG_CHILD_SLICES_INERT"></a>

### `CONFIG_CHILD_SLICES_INERT`

**childSlices on a rule that cannot run it**

- **Why:** A rule sets childSlices without peerIsolation: true and allowed: false. The child wall runs only inside a universe wall, so on this rule childSlices enforces nothing. Config load still accepts it (arkgate 4.8.23 did too).
- **Fix:** Add "peerIsolation": true and "allowed": false to the same rule so the child wall runs, or remove childSlices. This warning does not fail the check.

<a id="CONFIG_SLICE_LEGACY_STARS_ID"></a>

### `CONFIG_SLICE_LEGACY_STARS_ID`

**Slice id written in the 4.8.23 stars form**

- **Why:** Under sliceIdentity "stars", a sliceAliases target or an allowedCrossSlice entry names the 4.8.23 stars id, which dropped a star binding before the last literal (modules/*/api/* bound api/v1). The id now keeps that binding (orders/api/v1). For one release the entry keeps its 4.8.23 meaning, so verdicts do not change.
- **Fix:** Rewrite the entry with the new id the warning names (for example orders/api/v1/x instead of api/v1/x). A sliceAliases target that maps to more than one universe shape is rejected at config load. This warning does not fail the check.

## Meta

<a id="ARK_UNKNOWN"></a>

### `ARK_UNKNOWN`

**Unknown diagnostic**

- **Why:** A diagnostic lacked a stable ruleId/code; adapters may emit this fallback so agents never see an empty id.
- **Fix:** Resolve the underlying finding without weakening ark.config.json, then run Ark again. Prefer fixing the producer to emit a catalogued ruleId.

## Related

- [Agent guide](agent-guide.md) — CLI / MCP / skills
- [Configuration](configuration.md) — ark.config.json
- [Package surface](package-surface.md) — stable exports
- [Product voice](product-voice.md) — guardrail catalog language
- [AI gates](ai-gates.md) — host install and scanner envelope
