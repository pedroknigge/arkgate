/**
 * Public diagnostic code catalog (ACS02).
 *
 * Closed vocabulary of stable `ruleId` values emitted by ArkGate adapters with
 * human/agent `why` / `fix` anchors and docs fragment ids. Cataloguing only —
 * no new rule semantics, no LLM verdict, no enforcement from prose.
 *
 * **Canonical** for docs, agent projection (ACS04), and finding refs (ACS06).
 * Runtime remediation remains in `remediation.ts`; parity tests bind the two.
 *
 * Zero Node I/O. Optional CLI surface: generated `bin/lib/diagnostic-catalog.mjs`.
 *
 * @see docs/diagnostics.md
 * @see docs/plans/agent-contract-surface-4.3/README.md
 */

/** Product-relative docs path (shipped in the npm tarball when listed in package files). */
export const DIAGNOSTIC_DOCS_RELATIVE_PATH = 'docs/diagnostics.md' as const;

/** Schema id for serializing the catalog snapshot (agents / install projection). */
export const DIAGNOSTIC_CATALOG_SCHEMA_VERSION = '1.0' as const;

export type DiagnosticCategory =
  | 'layer'
  | 'capability'
  | 'publish'
  | 'safety'
  | 'arkrules'
  | 'arkrun'
  | 'arkorder'
  | 'preflight'
  | 'analysis'
  | 'drift'
  | 'snippet-policy'
  | 'config'
  | 'adapter'
  | 'meta';

export type DiagnosticCatalogEntry = {
  /** Stable public violation / diagnostic id. */
  ruleId: string;
  /** Short title for indexes and agent projection. */
  title: string;
  /** Why this finding exists (contract intent). */
  why: string;
  /**
   * Canonical fix guidance (agent + human). Contextual nextAction on live
   * findings may specialize this (e.g. type-only vs value layer import).
   */
  fix: string;
  /** Markdown fragment id for docs/diagnostics.md (without leading #). */
  docsAnchor: string;
  category: DiagnosticCategory;
  /**
   * When true, finding is commonly advisory / non-blocking in default profiles
   * (doctor/config warnings, type-only placement debt, empty ArkRule scope).
   * Not a severity bit for the engine — documentation only.
   */
  oftenAdvisory?: boolean;
};

function entry(
  ruleId: string,
  category: DiagnosticCategory,
  title: string,
  why: string,
  fix: string,
  extras?: { oftenAdvisory?: boolean }
): DiagnosticCatalogEntry {
  return {
    ruleId,
    title,
    why,
    fix,
    docsAnchor: ruleId,
    category,
    ...(extras?.oftenAdvisory ? { oftenAdvisory: true } : {}),
  };
}

/**
 * Closed public catalog. Order is stable (category groups, then ruleId) for
 * deterministic serialization and docs generation.
 *
 * Every production-emitted `ruleId` must appear here. Remediation switch cases
 * and adapter nextAction branches are parity-tested against this list.
 */
export const DIAGNOSTIC_CATALOG: readonly DiagnosticCatalogEntry[] = Object.freeze([
  // ── layer / graph ────────────────────────────────────────────────────────
  entry(
    'LAYER_IMPORT_VIOLATION',
    'layer',
    'This import is not allowed',
    'This file imported a folder it may not reach. The write doesn’t land. The same check fails the pull request.',
    'Branch by import kind: constants/types/pure → adopt into DomainModel or SharedKernel (do not invent a port); kernel/events/bootstrap from Persistence → inject a port or move the map to SharedTypes (Persistence must not emit); define a port only when the target is a real use-case. Type-only edges use `import type`. Then preflight again. Do not weaken the layer rule without a hash-bound policy acknowledgement.'
  ),
  entry(
    'LAYER_INTENT_REFERENCE_VIOLATION',
    'layer',
    'Intent referenced across a blocked layer edge',
    'A string intent (or intent-like reference) names a layer that the file’s layer may not reach under the contract rules — the same plane as import edges, for event/intent coupling.',
    'Reference that intent from a layer allowed to know about it (usually an adapter or application layer), or relocate the reference — then preflight again.'
  ),
  entry(
    'LAYER_REFERENCE_VIOLATION',
    'layer',
    'Layer reference blocked (snippet / AI gate)',
    'Snippet analysis found an intent or string reference that would couple layers in a direction the architecture profile forbids.',
    'Move the reference to an allowed layer or introduce a port/event boundary, then re-run the snippet gate.'
  ),
  entry(
    'SHARED_IMPORTS_SLICE',
    'layer',
    'A shared root imports a slice',
    'A declared shared root imports a slice directly. That hop is allowed while sharedImportsSlice is unset or "deny-cross-parent", so this is advisory: the universe wall is direct-only.',
    'Move the code the shared root needs into the shared root, or invert the dependency. Set sharedImportsSlice: "deny" to make these edges errors. With "deny-cross-parent", a slice that reaches another universe through a shared root is reported as LAYER_IMPORT_VIOLATION with reasonId CROSS_PARENT_VIA_SHARED. This warning does not fail the check.',
    { oftenAdvisory: true }
  ),
  entry(
    'CIRCULAR_DEPENDENCY',
    'layer',
    'Dependency cycle',
    'Two or more modules import each other in a loop. Cycles make ownership unclear and break stable layer direction.',
    'Extract the shared dependency into a third module, invert one edge behind a port, or merge units that are truly one — then preflight again.'
  ),
  entry(
    'CROSS_WALL_DUPLICATE',
    'layer',
    'Code copied across a wall',
    'Near-identical code sits on two sides of a slice wall (or in two layers that may not import each other). The wall would deny the import, so the code was copied instead. Status details (`--doctor --all`) and the report list it from token fingerprints taken at status time; they never enter the check, so the verdict does not change. Same-slice copies are counted, never listed.',
    'Move one copy to a shared home the wall allows — a declared shared root, the universe common folder, or a layer both sides may import — then import it from both sides. One move at a time, through the write gate (/ark-place names the destination). Advisory only — it never fails a run.',
    { oftenAdvisory: true }
  ),
  entry(
    'CROSS_LAYER_DUPLICATE',
    'layer',
    'Code copied in two layers',
    'Near-identical code sits in two layers, and at least one of them may import the other. Status details (`--doctor --all`) and the report list it from token fingerprints taken at status time; the verdict does not change.',
    'Keep one copy in the lower layer both sides may import, and import it from the other. One move at a time, through the write gate. Advisory only — it never fails a run.',
    { oftenAdvisory: true }
  ),

  // ── capability / ambient ─────────────────────────────────────────────────
  entry(
    'FORBIDDEN_GLOBAL',
    'capability',
    'Forbidden ambient global or dual import',
    'The file’s layer lists this ambient (or its exact import dual, e.g. process / node:process) in forbiddenGlobals. Pure layers must not reach wall-clock, network, process, or similar effects directly.',
    'Inject the capability through a small port (Clock, HttpPort, Config, …), bind the implementation outside the walled layer, then preflight again.'
  ),
  entry(
    'CAPABILITY_VIOLATION',
    'capability',
    'Denied effect capability',
    'The layer denies an effect capability (network, filesystem, clock, randomness, environment, process, persistence) and the candidate uses that effect via ambient or import evidence.',
    'Define a capability port in the walled layer, bind the implementation in an adapter layer, then preflight again. Never mechanical-safe — port shape is a design decision.'
  ),

  // ── publish / intents ────────────────────────────────────────────────────
  entry(
    'RAW_EVENT_PUBLISH',
    'publish',
    'Raw event publish',
    'Publish went through a raw string or object instead of a registered intent creator, bypassing Ark intent contracts and tooling.',
    'Publish through a registered intent creator, then run Ark again.'
  ),
  entry(
    'PUBLISH_MISSING_SOURCE',
    'publish',
    'Publish missing metadata.source',
    'A strict Ark publish call omitted metadata.source, so the publishing layer cannot be verified.',
    'Add metadata.source to the publish call, then run Ark again.'
  ),
  entry(
    'PUBLISH_SOURCE_LAYER_MISMATCH',
    'publish',
    'Publish source layer mismatch',
    'metadata.source resolves to a different layer than the file performing the publish.',
    'Use a source intent owned by the same layer as this file, or move the publish call to the owning layer.'
  ),
  entry(
    'UNKNOWN_INTENT',
    'publish',
    'Unknown intent reference',
    'Snippet analysis saw an intent string that is not registered in the intent registry / profile under check.',
    'Register the intent or use a known intent name from the project registry, then re-run the gate.'
  ),

  // ── safety thresholds / dynamic ──────────────────────────────────────────
  entry(
    'DYNAMIC_IMPORT_NOT_ALLOWLISTED',
    'safety',
    'Non-literal dynamic import',
    'A dynamic import(expr) cannot be resolved statically and the file is not on dynamicImportAllowlist. Unresolved dynamics can hide layer edges.',
    'Rewrite to a static import when possible, or add only reviewed files to dynamicImportAllowlist after human sign-off.'
  ),
  entry(
    'DYNAMIC_REQUIRE_NOT_ALLOWLISTED',
    'safety',
    'Non-literal require',
    'A require(expr) cannot be resolved statically and is not allowlisted — same hide-the-edge risk as dynamic import.',
    'Prefer static import, or allowlist only reviewed files after sign-off.'
  ),
  entry(
    'TS_SUPPRESSION_THRESHOLD_EXCEEDED',
    'safety',
    '@ts-ignore / @ts-nocheck threshold',
    'Count of TypeScript suppressions in governed production source exceeds safety.maxTsSuppressions.',
    'Remove suppressions by fixing types, or raise the threshold only with an explicit production exception in ark.config.json.'
  ),
  entry(
    'ANY_CAST_THRESHOLD_EXCEEDED',
    'safety',
    'Explicit any cast threshold',
    'Count of explicit any casts exceeds safety.maxAnyCasts.',
    'Replace any with precise types, or raise the threshold only with a documented exception.'
  ),
  entry(
    'IN_MEMORY_STORE_IN_PRODUCTION_SOURCE',
    'safety',
    'In-memory store in production source',
    'Governed production source references an Ark InMemory* store without safety.allowInMemory — durable systems should not ship ephemeral stores by accident.',
    'Provide a durable store implementation, or set safety.allowInMemory only for an explicitly ephemeral service.'
  ),
  entry(
    'PEER_ISOLATION_DISABLED',
    'safety',
    'peerIsolation disabled on a rule',
    'A same-layer or peer rule disables peerIsolation (or omits it where required), which allows cross-slice coupling the contract otherwise blocks.',
    'Restore peerIsolation: true, or set safety.allowDisabledPeerIsolation only with a documented production exception.'
  ),

  // ── ArkRules ─────────────────────────────────────────────────────────────
  entry(
    'ARKRULE_STRUCTURE',
    'arkrules',
    'ArkRule structure sensor failed',
    'An opt-in ArkRules structure sensor (private state, factory shape, event publish, persistence write outside an aggregate, …) failed on a governed file for a declared arkruleId.',
    'Restore the declared structure for the ArkRule (see arkruleSource), then preflight again. Do not demote the rule without a hash-bound policy acknowledgement.'
  ),
  entry(
    'ARKRULE_INVARIANT',
    'arkrules',
    'ArkRule invariant failed',
    'Reserved / remediation-recognized code for invariant-plane failures bound to an ArkRule id (coverage path also emits INVARIANT_UNCOVERED).',
    'Fix the invariant for the ArkRule declared in arkrules/<Layer>.json, then preflight again. Do not demote without acknowledgement.'
  ),
  entry(
    'ARKRULE_SCOPE_EMPTY',
    'arkrules',
    'ArkRule appliesTo matched zero files',
    'An ArkRule’s appliesTo globs matched no governed files — the rule cannot observe what it claims to protect.',
    'Fix appliesTo globs so they match governed files, or remove the rule. Enforced empty scope fails; advisory empty scope warns.',
    { oftenAdvisory: true }
  ),
  entry(
    'ARKRULE_HINT_BUDGET_EXHAUSTED',
    'arkrules',
    'Structural-hint budget exhausted',
    'orchestration-only, thin-adapter, and writes-via-aggregate only evaluate files the hint loader preloaded. When eligible governed files exceed that budget (coverage.maxFiles, default 400 — there is no arkrules.hintBudget), those sensors never saw the rest of their scope. Enforced + unreviewed is not green. The finding names exact hinted/governed counts and per-sensor reviewed N/M of scope.',
    'Raise coverage.maxFiles in ark.config.json (this cap also bounds structural-hint preload; --doctor names the coupling) so hinted/governed counts match, then re-run with --strict-config. An enforced hint sensor that cannot see its scope fails strict.'
  ),
  entry(
    'ARKRULE_FILE_UNREFERENCED',
    'arkrules',
    'ArkRules file not referenced',
    'A JSON file under arkrules/, or a slice file named arkrules.<Layer>.json beside governed code, is not in the effective catalog, so none of its rules are enforced. Drift looks like governance until someone notices.',
    'Reference a central file from arkRules, set childSlices.arkRulesFile so a slice file is discovered, or delete it. Advisory only: it never fails the check.',
    { oftenAdvisory: true }
  ),
  entry(
    'ARKRULE_DUPLICATE_ID',
    'arkrules',
    'ArkRule id declared more than once',
    'Two ArkRules files in one layer declare the same effective id. Central ids stay bare. A slice file is namespaced as <childId>#<localId>, so the same local id in two slices is not a duplicate.',
    'Rename one id, or split the files onto different slices. Config load fails closed. The catalog is not enforced until the id is unique.'
  ),
  entry(
    'ARKRULE_SCOPE_ESCAPES_SLICE',
    'arkrules',
    'Slice ArkRule appliesTo leaves its slice',
    'A file discovered from childSlices.arkRulesFile set appliesTo to a glob that can match outside that child slice. The default, when appliesTo is omitted, is the slice directory.',
    'Narrow appliesTo to the slice directory, or omit it. Config load fails closed. The escaping rule is not enforced.'
  ),
  entry(
    'INVARIANT_CATALOG_EMPTY',
    'arkrules',
    'Domain invariant catalog is empty',
    'ArkRules is on and a Domain-role layer has code, but invariants[] has no phrases the code must preserve. Empty looks like “done” until someone fills the catalog.',
    'Add 1–2 short phrases to invariants[] in arkrules/<Domain>.json (or the mapped file). Starters show the shape. Advisory unless a domain structure rule is already enforced — then --strict-merge can refuse. Do not freeze this finding.',
    { oftenAdvisory: true }
  ),
  entry(
    'INVARIANT_UNCOVERED',
    'arkrules',
    'Invariant without coverage evidence',
    'An ArkRules invariant is under contract but no covering test title or declared symbol evidence was found (or coverage is partial). Kind is never-had-tests (adopt residual) vs tests-disappeared (suite exists).',
    'Add a test title or declared symbol covering the arkruleId, then preflight again. Treat never-had-tests as adopt residual; treat tests-disappeared as a regression. Missing test globs report partial — never fake green. When the message reports an exhausted file budget, raise coverage.maxFiles (or narrow coverage.testGlobs) in ark.config.json.'
  ),
  entry(
    'INVARIANT_COVERAGE_OUTSIDE_ROOTS',
    'arkrules',
    'Covering test outside the declared coverage roots',
    'The only test naming this invariant sits outside coverage.coverageRoots — the places the project declares its runner executes. ArkGate matches declared text and never executes tests, so it cannot tell whether that file is ever run: coverage there is a test that exists, not a test that runs.',
    'Move the test under a declared coverage root, or add its root to coverage.coverageRoots in ark.config.json. Advisory: it never fails strict, but promotion to enforced refuses on it.',
    { oftenAdvisory: true }
  ),
  entry(
    'INVARIANT_PROBE_SURVIVED',
    'arkrules',
    'Covering tests do not pin the invariant',
    'The committed invariant probe (.ark/invariant-probe.json, written by arkgate-check --probe-invariants --write) shows, for files that have not changed since, that the covering tests still pass with the invariant\'s symbol broken on purpose (survived) or never call it (not reached). The test names the rule but does not pin it. A status and inventory line only: it never enters the check, so the verdict does not change.',
    'Add a test case that fails when the rule is broken (the line names the change that went unnoticed), then re-run arkgate-check --probe-invariants --write and commit the file. Promotion to enforced refuses while the fresh artifact says survived or not reached; a stale, killed, inconclusive or missing result changes nothing.',
    { oftenAdvisory: true }
  ),
  entry(
    'INVARIANT_TESTS_PATH_MISSING',
    'arkrules',
    'Domain-invariant tests path missing under adopted',
    'The project is adopted (required CI or explicit advisory) and has domain invariants that want test evidence, but ark.config.json does not name where those tests live. Green coverage without a real tests path is an empty checkbox.',
    'Add coverage.testGlobs or coverage.coverageRoots in ark.config.json pointing at a real tests folder, then re-run. Adopted mode fails closed until that path is present. Not freezable.'
  ),
  entry(
    'INVARIANT_COVERAGE_ROOTS_MISSING',
    'arkrules',
    'Coverage roots missing while an invariant is enforced',
    'A catalogued domain invariant is enforced, but ark.config.json does not name coverage.coverageRoots — the folders where the project says its test runner actually goes. Without that declaration, INVARIANT_COVERAGE_OUTSIDE_ROOTS cannot fire and coverage can certify a test no runner runs.',
    'Add coverage.coverageRoots in ark.config.json pointing at the folder the test runner uses, then re-run. testGlobs alone is not enough. Fail-closed until that path is present. Not freezable.'
  ),

  // ── ArkRun (opt-in extra; RN05 dual-depth nextAction) ────────────────────
  entry(
    'ARKRUN_MISSING_ROOT',
    'arkrun',
    'No kernel factory in composition roots',
    'The ArkRun extra is on but no kernel factory (createArkKernel / createStrictArkKernel / createLenientArkKernel, their *FromConfig variants, or ArkModule.forRoot / forRootAsync imported from arkgate/nestjs) was found in arkRun.compositionRoots, so agents can skip the kernel while the write gate stays green.',
    'Import createStrictArkKernel from arkgate/runtime (same npm package; @arkgate/runtime is deprecated) and call it in a composition root listed in arkRun.compositionRoots, then preflight again. Never mechanical-safe — factory placement is a design decision.'
  ),
  entry(
    'ARKRUN_KERNEL_IN_DOMAIN',
    'arkrun',
    'Domain-role layer imports the kernel',
    'A Domain-role layer imports arkgate/runtime, arkgate/nestjs, @arkgate/runtime, or kernel types. Domain stays kernel-free; composition roots and adapters own the factory.',
    'Move the kernel import out of the Domain-role layer into a composition root or adapter. Import from arkgate/runtime (same npm package; @arkgate/runtime is deprecated), then preflight again. Never mechanical-safe.'
  ),
  entry(
    'ARKRUN_DIRECT_NEW',
    'arkrun',
    'Managed type constructed with new',
    'A managed non-Domain file constructs an admitted type with new outside an ArkRun composition-root factory, skipping kernel resolve/registration.',
    'Resolve the type from the kernel instead of constructing it with new, then preflight again. Never mechanical-safe — rewiring construction is a design decision.'
  ),
  entry(
    'ARKRUN_UNDECLARED_EMIT',
    'arkrun',
    'Emit name not in raises/sends',
    'A publisher / publish / raise / send call on a receiver traced to the kernel names an intent (string literal or same-file define/defineIntent binding) that is not listed in the file’s raises or sends declaration.',
    'Add the existing call-site name to raises or sends on the managed component, then preflight again. Mechanical-safe only when that literal already exists and the edit is the declaration list; inventing a new emit stays judgment.'
  ),
  entry(
    'ARKRUN_UNDECLARED_HANDLE',
    'arkrun',
    'Handle name not in reactsTo',
    'A subscribe / registerHandler call on a receiver traced to the kernel names an intent (string literal or same-file define/defineIntent binding) that is not listed in the file’s reactsTo declaration.',
    'Add the existing call-site name to reactsTo on the managed component, then preflight again. Mechanical-safe only when that literal already exists and the edit is the declaration list; inventing a new handle stays judgment.'
  ),
  entry(
    'ARKRUN_UNDECLARED_DEPEND',
    'arkrun',
    'Depend name not in uses',
    'A resolve / resolveSingleton call on a receiver traced to the kernel names a component that is not listed in the file’s uses declaration.',
    'Add the existing call-site name to uses on the managed component, then preflight again. Mechanical-safe only when that literal already exists and the edit is the declaration list; inventing a new depend stays judgment.'
  ),
  entry(
    'ARKRUN_TRANSPORT_BYPASS',
    'arkrun',
    'Homemade broker or emitter import',
    'A managed layer imports a closed broker/queue/emitter specifier (EventEmitter, queue clients, …) instead of the ArkRun kernel transport.',
    'Send through the ArkRun kernel transport instead of importing that broker or emitter, then preflight again. Never mechanical-safe — homemade buses stay judgment.'
  ),

  entry(
    'ARKORDER_MISSING_PLANE',
    'arkorder',
    'No createOrderPlane in plane roots',
    'The ArkOrder extra is on but no createOrderPlane factory was found in arkOrder.planeRoots, so agents can skip the pattern plane while the write gate stays green.',
    'Import createOrderPlane from arkgate/order and call it in a plane root listed in arkOrder.planeRoots, then preflight again. Never mechanical-safe — factory placement is a design decision.'
  ),
  entry(
    'ARKORDER_KERNEL_IN_DOMAIN',
    'arkorder',
    'Domain-role layer imports the order plane',
    'A Domain-role layer imports arkgate/order. Domain stays plane-free; planeRoots own the factory.',
    'Move the arkgate/order import out of the Domain-role layer into a plane root or adapter, then preflight again. Never mechanical-safe.'
  ),
  entry(
    'ARKORDER_GENERIC_UPDATE',
    'arkorder',
    'Generic update of a big product choice',
    'A call to update/patch/set rewrites a named product choice (like billing plan) as if it were a seat count.',
    'Don\'t use a generic update. First freeze with release(). Later, propose the change, then apply it.'
  ),
  entry(
    'ARKORDER_TOO_MANY_PARAMS',
    'arkorder',
    'Too many slow keys',
    'ξ has more keys than arkOrder.maxXiKeys. Haken requires a few slow modes, not a dump of microstate.',
    'Cut ξ to the slow keys that actually slave the rest, then preflight again. Never mechanical-safe.'
  ),
  entry(
    'ARKORDER_INGEST_WRITES_XI',
    'arkorder',
    'ingest assigned into ξ',
    'An ingest() result is written into a Release or ξ store. ingest may absorb, escalate_up, or hold; it never mints a pattern.',
    'Keep ingest results as absorb/escalate_up/hold only. Change ξ with proposeRelease then apply(ProposeResult). Never mechanical-safe.'
  ),
  entry(
    'ARKORDER_XI_FIELD_WRITE',
    'arkorder',
    'Big product choice written like a seat count',
    'A use-case writes a named product choice (like billing plan) through a database update. Invoices and seats can flow. That choice cannot.',
    'Keep invoices and seats as events. Change the choice through the valve (proposeRelease then apply), not a generic update.'
  ),
  entry(
    'ARKORDER_INFORMATION_BUDGET',
    'arkorder',
    'Projection observes a forbidden kind',
    'h(ξ) allowedKinds includes a kind listed in informationBudget.cannotObserve. A scale may not look at what it was told not to see.',
    'Cut that kind from the projector or from cannotObserve, then preflight again. Never mechanical-safe.'
  ),
  entry(
    'ARKORDER_XI_TTL',
    'arkorder',
    'Slow key carries a freshness field',
    'ξ named ttl/freshUntil/maxAge. Freshness belongs on σ. A slow parameter that expires per transaction is not slow.',
    'Move freshness onto σ (freshUntil) and keep ξ stable, then preflight again. Never mechanical-safe.'
  ),
  entry(
    'ARKORDER_STALE_SIGMA',
    'arkorder',
    'σ is stale',
    'ingest ran after σ.freshUntil (or sigmaMaxAgeMs). ξ does not TTL.',
    'Call refreshSigma and ingest again, or proposeRelease then apply(ProposeResult) if the pattern changed. Never mechanical-safe.'
  ),
  entry(
    'ARKORDER_UNVALVED_RELEASE',
    'arkorder',
    'Second freeze without the valve',
    'release() already froze the big choice. A later release() with a different value does not land. First freeze is release(); later change is proposeRelease then apply.',
    'Change the choice with proposeRelease then apply. release() is only the first freeze. Never mechanical-safe.'
  ),
  entry(
    'ARKORDER_STALE_PROPOSAL',
    'arkorder',
    'Proposal is not bound to the current Release',
    'apply() got a ProposeResult computed against another Release (another apply landed first), one missing its base binding, or one whose reviewed blast radius is not the transition that would commit. The binding is data, not a capability: a proposal that states the current base and the exact transition applies whoever built it.',
    'Run proposeRelease again against the current Release, review the new blast radius, then apply that proposal. Never mechanical-safe.'
  ),

  // ── atomic preflight / change set ────────────────────────────────────────
  entry(
    'INVALID_CHANGE_PATH',
    'preflight',
    'Unsafe change path',
    'A change set entry is not a safe, non-empty project-relative path (absolute, escape, empty, or NUL).',
    'Use canonical project-relative paths only in the atomic change set, then preflight again.'
  ),
  entry(
    'DUPLICATE_CHANGE_PATH',
    'preflight',
    'Duplicate path in change set',
    'The atomic change set lists more than one operation for the same path.',
    'Collapse to one create/update/delete per path, then preflight again.'
  ),
  entry(
    'DELETE_TARGET_MISSING',
    'preflight',
    'Delete target missing',
    'A delete operation targets a path that is not present in the supplied base tree.',
    'Remove the delete, or include the file in the base tree facts, then preflight again.'
  ),
  entry(
    'CHANGE_SET_EMPTY',
    'preflight',
    'Empty change set',
    'Atomic preflight was invoked with no create, update, or delete operations.',
    'Provide at least one change operation, then preflight again.'
  ),
  entry(
    'FACTS_IDENTITY_MISMATCH',
    'preflight',
    'Base/candidate facts identity mismatch',
    'Base and candidate resolved facts disagree on resolver, compiler, evidence requirements, or package identity — verdicts would not be comparable.',
    'Regenerate both fact snapshots with the same resolver/compiler/evidence requirements, then preflight again.'
  ),
  entry(
    'CANDIDATE_DELETE_NOT_APPLIED',
    'preflight',
    'Candidate still contains deleted path',
    'Facts claim a delete, but the candidate tree still includes the path.',
    'Ensure the candidate facts apply the delete (path absent), then preflight again.'
  ),
  entry(
    'CANDIDATE_CHANGE_MISSING',
    'preflight',
    'Declared change missing from candidate',
    'The change set declares a create/update whose path is missing from candidate facts.',
    'Include the new content in the candidate facts (or drop the operation), then preflight again.'
  ),
  entry(
    'CANDIDATE_CONTENT_HASH_MISMATCH',
    'preflight',
    'Candidate content hash mismatch',
    'The candidate file content hash does not match the hash expected for the declared change.',
    'Rebuild candidate facts from the exact proposed content, then preflight again.'
  ),
  entry(
    'UNDECLARED_CANDIDATE_CHANGE',
    'preflight',
    'Undeclared candidate change',
    'Candidate facts differ from base for a path that was not listed in the explicit change set.',
    'Declare every path that changes in the atomic change set, then preflight again.'
  ),
  entry(
    'ATOMIC_PREFLIGHT_UNAVAILABLE',
    'preflight',
    'Atomic preflight unavailable',
    'The host/MCP path could not run the atomic preflight engine (missing facts, incomplete setup, or unsupported mode).',
    'Run `npx arkgate preflight --changes <file> --json` with a complete batch, or run ark-check after the files are on disk. Do not treat missing preflight as green.'
  ),
  entry(
    'WRITE_GATE_UNAVAILABLE',
    'preflight',
    'Write gate could not run',
    'The write gate could not load its own inputs (ark.config.json missing, unreadable, or invalid; a referenced ArkRules file missing or invalid; or the built library missing), so it cannot judge this governed source write (existing files included), or a write would leave ark.config.json or a referenced ArkRules file unloadable. No checker, no write: the hook blocks instead of letting the write through unchecked.',
    'Fix the reported input (repair ark.config.json or the ArkRules file, or run `npm run build` / reinstall arkgate from npm), then retry the same write. Do not remove the hook to get past it.'
  ),
  entry(
    'WRITE_GATE_INPUT_TRUNCATED',
    'preflight',
    'Host truncated the write input',
    'The host passed toolInputTruncated: this write reached the gate as a fragment, so the gate cannot judge the full content — a denied edge can hide inside the missing tail. A fragment is never validated as if complete; the hook denies fail-closed (#396).',
    'Re-send the write with the full input — a smaller diff or a split edit — then retry. Do not weaken ark.config.json to get past it.'
  ),
  entry(
    'WRITE_GATE_STALE_GLOBAL',
    'preflight',
    'Wrong arkgate version running the gate',
    'The running arkgate-mcp is not the copy this project expects (a stale global fell through in a worktree without node_modules). A gate running the wrong version denies with schema noise instead of enforcing this repo\'s contract, so the hook refuses fail-closed (#395).',
    'Install the project\'s arkgate (the package manager\'s install command in this worktree) or remove the stale global copy, then retry the same write. Do not remove the hook to get past it.'
  ),
  entry(
    'DESIGN_SMELL_REGRESSION',
    'preflight',
    'Design smell regression on base-relative ratchet',
    'Compared to the base ref, the candidate introduces a created-path domain-logic-in-ui file under --strict-merge, or introduces or worsens a blocking design-smell class under --fail-on-new-smells.',
    'Move the new UI business rule out of the created file (or revert a --fail-on-new-smells regression), then re-run with the same base ref.'
  ),

  // ── analysis completeness / host ─────────────────────────────────────────
  entry(
    'ANALYSIS_PARSE_INCOMPLETE',
    'analysis',
    'Parse incomplete',
    'Governed source could not be fully parsed; evidence includes the TypeScript diagnostic (line + message). Incremental mid-edit parse is normal for agents. Contract exclude paths skip the write hook.',
    'Finish the source or fix the reported syntax error, then re-run `npx arkgate-check`. The write hook does not deny solely on mid-edit parse. Partial never means pass.'
  ),
  entry(
    'LEXICAL_EVIDENCE_INCOMPLETE',
    'analysis',
    'Lexical evidence incomplete',
    'This check only saw one file, so it cannot fully prove how the import resolves. The result is provisional — `ark-check` on the project is the authority.',
    'For a complete verdict, run `npx arkgate-check --root . --config ark.config.json` (or ark_prepare_change over MCP with the full candidate batch). Read lexicalValid for the one-file result.'
  ),
  entry(
    'ANALYSIS_COVERS_NO_FILES',
    'analysis',
    'Analysis covered no files',
    'No file matched the contract include and layer patterns under the analyzed root, so the run had nothing to check. Every rule is vacuously satisfied on an empty set: a green here would read exactly like a green over a governed tree while certifying nothing. Usual causes are a --root that is not the tree the contract describes (including a contract found outside the requested root, whose directory is then adopted as the project root), include / exclude patterns that match nothing, or layer patterns written for a different layout.',
    'Point --root at the tree the contract describes, or keep the contract inside that tree, or fix the include / exclude / layer patterns so they match real files — then re-run `npx arkgate-check --root . --config ark.config.json`. This is a refusal about ArkGate\u2019s own inputs, not a finding about your code; no baseline or policy acknowledgement can suppress it.'
  ),
  entry(
    'ANALYSIS_HOST_UNAVAILABLE',
    'analysis',
    'Analysis host unavailable',
    'No usable TypeScript / analysis host was available for this invocation.',
    'Install a supported TypeScript version visible to the project, then re-run. Unavailable analysis is fail-closed.'
  ),
  entry(
    'ADAPTER_NOT_ALLOWED_FOR_PORT',
    'adapter',
    'Adapter not allowed for port',
    'Runtime/port wiring selected an adapter implementation that the architecture profile does not allow for that port.',
    'Bind an allowed adapter for the port, or adjust the profile with an explicit policy decision — then re-run.'
  ),

  // ── AI snippet gate policy surface ───────────────────────────────────────
  entry(
    'FORBIDDEN_PATTERN',
    'snippet-policy',
    'Forbidden regex pattern',
    'Snippet content matched a project or profile forbiddenPatterns rule.',
    'Remove or rewrite the matching code so the pattern no longer matches, then re-run the snippet gate.'
  ),
  entry(
    'FORBIDDEN_SUBSTRING',
    'snippet-policy',
    'Forbidden substring',
    'Snippet content contained a forbidden substring from the AI gate options/profile.',
    'Remove the forbidden substring, then re-run the snippet gate.'
  ),
  entry(
    'FORBIDDEN_IMPORT',
    'snippet-policy',
    'Forbidden import target',
    'Snippet imported or required a module listed as forbidden for the active profile.',
    'Import an allowed module or inject the dependency behind a port, then re-run.'
  ),
  entry(
    'POLICY_VIOLATION',
    'snippet-policy',
    'Policy engine violation',
    'A registered Policy failed on the snippet or generated code under evaluation.',
    'Adjust the code to satisfy the named policy, or change the policy only through an explicit contract decision.'
  ),
  entry(
    'POLICY_WEAKENING_BLOCKED',
    'config',
    'Law file weakening blocked by write gate',
    'A direct Write/Edit/MultiEdit/ApplyPatch change weakens ark.config.json or a referenced ArkRules catalog without an active contract session or matching policy acknowledgement.',
    'Keep the architecture rules intact, or run an explicit contract session (ARK_CONTRACT_SESSION=1) / matching --policy-ack acknowledgement for an intentional weakening.'
  ),
  entry(
    'EXTENSION_ERROR',
    'snippet-policy',
    'AI gate extension error',
    'A registered AICodeGate extension threw while analyzing the snippet.',
    'Fix or remove the failing extension; do not ignore extension failures as pass.'
  ),
  entry(
    'AST_ANALYZER_ERROR',
    'snippet-policy',
    'AST analyzer error',
    'Built-in AST/symbol analysis failed (host error or unexpected analyzer exception).',
    'Ensure TypeScript host and snippet are valid; re-run. If the analyzer crashes on valid input, file a bug with a minimal fixture.'
  ),

  // ── config diagnostics ───────────────────────────────────────────────────
  entry(
    'CONFIG_INVALID_DYNAMIC_IMPORT_ALLOWLIST',
    'config',
    'Invalid dynamicImportAllowlist',
    'dynamicImportAllowlist is present but not an array of file globs.',
    'Set dynamicImportAllowlist to an array of project-relative globs (or omit it).',
    { oftenAdvisory: true }
  ),
  entry(
    'CONFIG_INVALID_SAFETY',
    'config',
    'Invalid safety object',
    'The safety field is present but not an object.',
    'Use a safety object with optional maxTsSuppressions, maxAnyCasts, allowInMemory, allowDisabledPeerIsolation.',
    { oftenAdvisory: true }
  ),
  entry(
    'CONFIG_INVALID_SAFETY_THRESHOLD',
    'config',
    'Invalid safety threshold',
    'A safety threshold (maxTsSuppressions / maxAnyCasts) is not a non-negative integer.',
    'Set each threshold to a non-negative integer.',
    { oftenAdvisory: true }
  ),
  entry(
    'CONFIG_NO_LAYERS',
    'config',
    'No layers configured',
    'ark.config.json has no file layers, so import-boundary enforcement cannot classify files.',
    'Declare at least one layer with name + patterns (or run ark start / a preset).',
    { oftenAdvisory: true }
  ),
  entry(
    'CONFIG_LAYER_WITHOUT_NAME',
    'config',
    'Layer missing name',
    'A configured layer entry has no name.',
    'Give every layer a unique non-empty name.',
    { oftenAdvisory: true }
  ),
  entry(
    'CONFIG_INVALID_FORBIDDEN_GLOBALS',
    'config',
    'Invalid forbiddenGlobals',
    'A layer’s forbiddenGlobals is not an array of strings; the entry is ignored.',
    'Use an array of strings (e.g. ["fetch", "Date.now"]).',
    { oftenAdvisory: true }
  ),
  entry(
    'CONFIG_LAYER_WITHOUT_PATTERNS',
    'config',
    'Layer without patterns',
    'A named layer has no file patterns and will never classify files.',
    'Add patterns globs that match the layer’s source tree.',
    { oftenAdvisory: true }
  ),
  entry(
    'CONFIG_INVALID_LAYER_PATTERN',
    'config',
    'Invalid layer pattern',
    'A layer pattern is not a valid glob / failed to compile.',
    'Fix the pattern syntax for that layer.',
    { oftenAdvisory: true }
  ),
  entry(
    'CONFIG_LAYER_PATTERN_NO_MATCHES',
    'config',
    'Layer pattern matched no files',
    'A layer pattern matched zero included files (often a typo or include mismatch). Reserved/allowEmpty houses do not emit this.',
    'Adjust the pattern or include roots, or mark the layer reserved/allowEmpty if the glob is a future house.',
    { oftenAdvisory: true }
  ),
  entry(
    'CONFIG_DUPLICATE_LAYER',
    'config',
    'Duplicate layer name',
    'The same layer name appears more than once in configuration.',
    'Rename or merge duplicate layer entries.',
    { oftenAdvisory: true }
  ),
  entry(
    'CONFIG_RULE_UNKNOWN_FROM_LAYER',
    'config',
    'Rule unknown from layer',
    'A dependency rule references a source layer name that is not declared.',
    'Fix the rule’s from field to a declared layer name.',
    { oftenAdvisory: true }
  ),
  entry(
    'CONFIG_RULE_UNKNOWN_TO_LAYER',
    'config',
    'Rule unknown to layer',
    'A dependency rule references a target layer name that is not declared.',
    'Fix the rule’s to field to a declared layer name.',
    { oftenAdvisory: true }
  ),
  entry(
    'CONFIG_AMBIGUOUS_LAYERS',
    'config',
    'Ambiguous layer classification',
    'Some files match multiple layers at equal specificity; classification falls back to declaration order.',
    'Disambiguate overlapping patterns so each file has one clear layer owner.',
    { oftenAdvisory: true }
  ),
  entry(
    'CONFIG_CATCH_ALL_OVERLAP',
    'config',
    'Catch-all overlaps another layer',
    'A directory catch-all (such as src/**) matches the same paths as another layer’s pattern, and that pattern does not name a deeper directory. Every overlapping file would otherwise be reported as governed by whichever glob scores higher.',
    'Remove the catch-all, or give the other layer a deeper directory (src/domain/** under src/**). An extension-only glob such as src/**/*.ts is not a deeper directory.'
  ),
  entry(
    'CONFIG_WORKSPACE_OUT_OF_INCLUDE',
    'config',
    'Declared workspace is out of include',
    'A workspace root from package.json workspaces, pnpm-workspace.yaml, rush.json, or lerna.json is neither covered by include nor listed in workspaceExclusions with a reason. Coverage of the included files is not coverage of the repo.',
    'Add the workspace root to include, or set workspaceExclusions to [{ "root": "<root>", "reason": "why it stays out" }].'
  ),
  entry(
    'CONFIG_UNCLASSIFIED_FILES',
    'config',
    'Unclassified included files',
    'Included source files match no layer pattern; import rules will not enforce on them.',
    'Extend layer patterns or narrow include so every governed file is classified.',
    { oftenAdvisory: true }
  ),
  entry(
    'CONFIG_LAYER_MISSING_OWNER',
    'config',
    'Layer missing owner',
    'requireLayerOwners is on and this layer has no owners. Writes to that house fail closed, like a folder with no name on the door.',
    'Add a GitHub handle or email to that layer’s owners in ark.config.json (/ark-adopt), then re-run. Reserved/allowEmpty houses may stay unnamed. Turn the flag off only if you no longer want owners required.'
  ),
  entry(
    'CONFIG_SLICE_IDENTITY_COLLISION',
    'config',
    'Starred slice prefixes share one id',
    'sliceIdentity is stars and two different sliceFolders prefixes bind as the same slice id. Parallel trees of one feature do that on purpose; unrelated trees that share the last folder name merge by accident.',
    'Keep stars when those prefixes are one feature. Otherwise use path, or rename the last literal so the prefixes do not bind as the same id. Doctor names both paths.',
    { oftenAdvisory: true }
  ),
  entry(
    'CONFIG_CHILD_SLICES_VERSION',
    'config',
    'Config needs a newer arkgate than a pinned copy',
    'ark.config.json uses a slice key (childSlices, sharedImportsSlice "deny-cross-parent" or its object form, sliceIdentity, sharedImportsSlice, childSlices.message, siblings.ratchet) that an arkgate pinned in this repo rejects at config load. Emitted only with evidence of that pin: an exact package.json dependency, the installed node_modules/arkgate, package-lock.json, a scripts/*hook* or host hook command, or a CI workflow. Silent otherwise.',
    'Bump the named file to the version the finding gives (or newer), then run Ark again. This warning does not fail the check.',
    { oftenAdvisory: true }
  ),
  entry(
    'CONFIG_CHILD_SLICE_EXTENDS',
    'config',
    'Child slice id does not extend its universe',
    'A path resolved a child id that is not the universe id plus a further segment. The child wall does not treat that id as a child, so the edge is universe common until the folders line up.',
    'Point childSlices.sliceFolders at children under the same universe id the outer sliceFolders already names. Doctor names the path.',
    { oftenAdvisory: true }
  ),
  entry(
    'CONFIG_CHILD_SLICE_CROSS_UNIVERSE',
    'config',
    'Child slice allowance cannot cross the universe wall',
    'childSlices.allowedCrossSlice names a pattern that can match two universes. That list clears only a sibling crossing inside one universe. The universe wall still denies the edge.',
    'Narrow the pattern so both sides share one universe prefix (features/projects/* to features/projects/d2d-item), or remove the entry. This warning does not fail the check.',
    { oftenAdvisory: true }
  ),

  entry(
    'CONFIG_CHILD_SLICES_INERT',
    'config',
    'childSlices on a rule that cannot run it',
    'A rule sets childSlices without peerIsolation: true and allowed: false. The child wall runs only inside a universe wall, so on this rule childSlices enforces nothing. Config load still accepts it (arkgate 4.8.23 did too).',
    'Add "peerIsolation": true and "allowed": false to the same rule so the child wall runs, or remove childSlices. This warning does not fail the check.',
    { oftenAdvisory: true }
  ),
  entry(
    'CONFIG_SLICE_LEGACY_STARS_ID',
    'config',
    'Slice id written in the 4.8.23 stars form',
    'Under sliceIdentity "stars", a sliceAliases target or an allowedCrossSlice entry names the 4.8.23 stars id, which dropped a star binding before the last literal (modules/*/api/* bound api/v1). The id now keeps that binding (orders/api/v1). For one release the entry keeps its 4.8.23 meaning, so verdicts do not change.',
    'Rewrite the entry with the new id the warning names (for example orders/api/v1/x instead of api/v1/x). A sliceAliases target that maps to more than one universe shape is rejected at config load. This warning does not fail the check.',
    { oftenAdvisory: true }
  ),

  // ── literal path drift ───────────────────────────────────────────────────
  entry(
    'LITERAL_PATH_DRIFT',
    'drift',
    'Literal path moved by a rename',
    'A repo path written inside a string, a comment or a docstring no longer resolves, and the rename set says where it went. Nothing in the gate sees this class: `tsc` resolves imports, not strings, and ESLint does not either, so the rename compiles green and the reference lies afterwards. It appears in four forms — the tsconfig alias, a relative literal, a path written without the include-root prefix, and prose — and a hand sweep reliably covers one of them.',
    'Apply the suggested replacement, or re-run `npx arkgate-check --path-drift --base-ref <ref> --write` to apply every writable anchored replacement at once. The rewrite is mechanical and one-directional: the destination comes from the rename, it must itself resolve and be path-shaped, and the token is rewritten in the form the author wrote it in. A destination that leaves the alias root of the literal is reported with the target only and must be rewritten by hand.'
  ),
  entry(
    'LITERAL_PATH_UNRESOLVED',
    'drift',
    'Literal path does not resolve',
    'A literal that looks like a repo path does not resolve under this root, and no rename explains where it went. Unlike LITERAL_PATH_DRIFT this is a candidate, not a verdict: with nothing to anchor it, ArkGate cannot tell a dead reference from an illustrative path in a comment, an example in documentation, or a path belonging to another tree.',
    'Read the candidate and decide: fix the path, or leave it. Advisory only — it never fails a run and is never rewritten by --write, because there is no destination to propose. Run `--path-drift --all` to list the sweep.',
    { oftenAdvisory: true }
  ),
  entry(
    'ORPHAN_MODULE',
    'drift',
    'File nothing imports',
    'No governed file, test or entry point imports this module. It is the leftover an agent leaves when a rewrite lands next to the old file. Status reads it from the import facts the check already resolved, so it never changes the verdict. When a dynamic import, an unresolved import or an unmapped entry could reach the file, the item says so (maybe-dynamic, maybe-unresolved) and the list is partial.',
    'Delete the file through the write gate, one file at a time. If a framework, a script or a runtime loader uses it, add a glob with a reason to .ark/entry-points.json (optional reviewBy) instead. Advisory only — it never fails a run.',
    { oftenAdvisory: true }
  ),
  entry(
    'UNUSED_EXPORT',
    'drift',
    'Export nothing imports by name',
    'An export no governed file or test imports by name. Listed only in status details (`--doctor --all`) and the report. Default, namespace, star, dynamic and require use count as using every export, so those files are skipped.',
    'Drop the export keyword (or the code) if nothing outside the file needs it, or keep it when it is public API an entry point exposes. Advisory only — it never fails a run.',
    { oftenAdvisory: true }
  ),

  // ── meta ─────────────────────────────────────────────────────────────────
  entry(
    'ARK_UNKNOWN',
    'meta',
    'Unknown diagnostic',
    'A diagnostic lacked a stable ruleId/code; adapters may emit this fallback so agents never see an empty id.',
    'Resolve the underlying finding without weakening ark.config.json, then run Ark again. Prefer fixing the producer to emit a catalogued ruleId.'
  ),
]);

const BY_ID: ReadonlyMap<string, DiagnosticCatalogEntry> = new Map(
  DIAGNOSTIC_CATALOG.map((item) => [item.ruleId, item])
);

/** All public ruleIds in catalog order. */
export const DIAGNOSTIC_RULE_IDS: readonly string[] = Object.freeze(
  DIAGNOSTIC_CATALOG.map((item) => item.ruleId)
);

export function isKnownDiagnosticCode(ruleId: string | null | undefined): boolean {
  return typeof ruleId === 'string' && ruleId.length > 0 && BY_ID.has(ruleId);
}

/**
 * True when the code is catalogued or is an ArkRule-family id handled by the
 * ARKRULE_* prefix fallback in remediation (structure sensors may add members later
 * only via catalog + ROADMAP — prefix alone is not a license for free-form ids).
 */
export function isCataloguedOrArkRuleFamily(ruleId: string | null | undefined): boolean {
  if (typeof ruleId !== 'string' || ruleId.length === 0) return false;
  if (BY_ID.has(ruleId)) return true;
  return ruleId.startsWith('ARKRULE_');
}

export function getDiagnosticCatalogEntry(
  ruleId: string | null | undefined
): DiagnosticCatalogEntry | undefined {
  if (typeof ruleId !== 'string' || ruleId.length === 0) return undefined;
  return BY_ID.get(ruleId);
}

/** Fragment for docs links, e.g. `#LAYER_IMPORT_VIOLATION`. */
export function diagnosticDocsFragment(ruleId: string): string {
  const entryOrId = getDiagnosticCatalogEntry(ruleId)?.docsAnchor ?? ruleId;
  return `#${entryOrId}`;
}

/**
 * Repo-relative docs path with fragment (for agents and JSON).
 * Package consumers resolve against the installed package root or GitHub tree.
 */
export function diagnosticDocsPath(ruleId: string): string {
  return `${DIAGNOSTIC_DOCS_RELATIVE_PATH}${diagnosticDocsFragment(ruleId)}`;
}

/** Catalog snapshot for JSON export / agent projection (stable field order). */
export function serializeDiagnosticCatalog(): {
  schemaVersion: typeof DIAGNOSTIC_CATALOG_SCHEMA_VERSION;
  docsPath: typeof DIAGNOSTIC_DOCS_RELATIVE_PATH;
  codes: readonly DiagnosticCatalogEntry[];
} {
  return {
    schemaVersion: DIAGNOSTIC_CATALOG_SCHEMA_VERSION,
    docsPath: DIAGNOSTIC_DOCS_RELATIVE_PATH,
    codes: DIAGNOSTIC_CATALOG,
  };
}

/**
 * Static catalog fix for a ruleId when no live violation context is available.
 * Live adapters should still use deterministicNextAction for specialized edges.
 */
export function catalogFixForRuleId(ruleId: string | null | undefined): string | undefined {
  return getDiagnosticCatalogEntry(ruleId)?.fix;
}

/**
 * Static catalog why for a ruleId (agent “why” surface).
 */
export function catalogWhyForRuleId(ruleId: string | null | undefined): string | undefined {
  return getDiagnosticCatalogEntry(ruleId)?.why;
}

/**
 * Hints for slice reasonIds. The finding ruleId stays LAYER_IMPORT_VIOLATION.
 * reasonId is not a second catalog code and is not part of the baseline key.
 */
export type SliceReasonHint = {
  reasonId: 'CROSS_PARENT_SLICE' | 'CROSS_SIBLING_SLICE' | 'CROSS_PARENT_VIA_SHARED';
  ruleId: 'LAYER_IMPORT_VIOLATION';
  title: string;
  why: string;
  /** Action for the finding in front of the reader. Same on every surface. */
  fix: string;
  /** Appended only when the finding is advisory (`failsStrict: false`). */
  advisoryNote?: string;
};

export const SLICE_REASON_HINTS: readonly SliceReasonHint[] = Object.freeze([
  Object.freeze({
    reasonId: 'CROSS_PARENT_SLICE',
    ruleId: 'LAYER_IMPORT_VIOLATION',
    title: 'Cross-universe slice',
    why: 'This import crosses two universe slices. The child wall cannot allow another universe.',
    fix: 'Keep the import inside one universe, or move the shared code into a folder both universes may use.',
  }),
  Object.freeze({
    reasonId: 'CROSS_SIBLING_SLICE',
    ruleId: 'LAYER_IMPORT_VIOLATION',
    title: 'Cross-sibling slice',
    why: 'This import crosses two feature slices inside one universe.',
    fix: 'Import universe-common code, or move the shared piece into the feature that owns it.',
    advisoryNote:
      'This crossing is a warning (siblings advisory). With a baseline in use, a new one fails only when the baseline already records an advisory crossing of this rule and the count grows, or when siblings.ratchet is true; ratchet false measures only.',
  }),
  Object.freeze({
    reasonId: 'CROSS_PARENT_VIA_SHARED',
    ruleId: 'LAYER_IMPORT_VIOLATION',
    title: 'Cross-universe through a shared root',
    why: 'A slice reaches another universe only through a shared root. ark-check and CI report this path. The write hook and ESLint see one edge at a time and do not block it.',
    fix: 'Stop the shared root from importing the other universe, or move that import into the universe that owns it. A shared hop that stays inside one universe is allowed. If the shared hop is a composition root (bootstrap, DI registrations), list it in sharedImportsSlice.stopAt; a path through a stop is not a crossing.',
  }),
]);

const SLICE_REASON_BY_ID: ReadonlyMap<string, SliceReasonHint> = new Map(
  SLICE_REASON_HINTS.map((hint) => [hint.reasonId, hint])
);

export function sliceReasonHint(
  reasonId: string | null | undefined
): SliceReasonHint | undefined {
  if (typeof reasonId !== 'string' || reasonId.length === 0) return undefined;
  return SLICE_REASON_BY_ID.get(reasonId);
}
