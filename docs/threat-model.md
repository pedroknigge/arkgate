# Threat model — ArkGate

**Scope:** architecture write/CI gates, agent hooks/MCP, and the experimental optional **ArkRun** kernel (`arkgate/runtime`).
**Not in scope:** full org identity platforms, browser XSS in consumer apps, or npm registry
infrastructure beyond how this package is published.

## Assets

| Asset | Why it matters |
|-------|----------------|
| `ark.config.json` contract | Defines what agents may import; weaken it → silent architectural debt |
| Write hook (`arkgate-mcp --hook`) | Hard local boundary only for the listed operations of an installed and trusted host hook; see the host matrix |
| Turn-end check (`arkgate-mcp --stop-hook`) | Shows the agent a violation that came in through the shell; not a write boundary |
| CI `ark-check --strict-merge` | Repository check for every host; merge blocking requires a required status |
| Baselines (`.ark-baseline.json`) | Freezes debt; abuse silences real violations |
| Published npm tarball + Action SHA | Supply-chain integrity of the gate itself |
| Experimental runtime kernel | Event/saga state; InMemory is not durable |

## Actors

- **AI agent** (Claude / Cursor / Codex / Grok / Antigravity / OpenCode / fx) with tool write access; see the
  [canonical host support matrix](../README.md#host-enforcement-support)
- **Human developer** editing files outside hooks (IDE, git apply)  
- **CI runner** on PRs / main  
- **Maintainer / attacker** with publish or PR privileges  

## Threats (STRIDE-light)

| ID | Threat | Impact | Mitigations (shipped) |
|----|--------|--------|------------------------|
| T1 | Agent bypasses hook (direct `fs` / alternate tool) | Ungoverned code lands | CI gate; turn-end check of the work tree against the start of the session; best-effort pre-shell check (never complete); optional pre-commit (Q3); doctor ladder never upgrades installed files to active/hard proof |
| T2 | Human commits without agent path | Same as T1 | `templates/hooks/pre-commit-ark`; branch protection + required check (Q3 external) |
| T3 | CI job missing / not required | Merge green without architecture | doctor `enforcement-ci-*` gaps; `--strict-merge`; required-status remains locally `unverified` |
| T4 | Config weakened (`peerIsolation: false`, empty rules) | False green | semantic policy-delta guard in strict merge; hash-bound `--policy-ack`; `--contract-session` required even when `stewards[]` is empty; present-state safety diagnostics |
| T5 | Baseline ratcheted open | Debt reintroduced | `--update-baseline` requires `--contract-session` even with an empty steward list (`--force` is concentration, not parliament); unused/stale signals; occurrence keys |
| T6 | Stale MCP/global CLI or wrong root | Gate points at old package / wrong tree | project identity binding; stale process non-authoritative + `PROCESS_PACKAGE_STALE`; project-local upgrade handoff |
| T7 | Malicious dependency in publish | Compromised gate | annotated tags, npm provenance, dependency-review, CodeQL, Semgrep, `verify-package-files` |
| T8 | Path traversal in hooks/check | Read/write outside project | root resolution + under-root import resolve |
| T9 | Runtime InMemory mistaken for durable | Data loss | durability stance docs + safety InMemory production detector |
| T10 | Repair payload silently applied | Unexpected rewrites | repair never writes; host must re-inject; the write is still denied |
| T11 | Prompt context is mistaken for enforcement | Verdict changes after compaction or missing skills | contract/tree inputs only; no-context eval compares hashes and adapter evidence |
| T12 | Partial multi-file hook validation misses a cross-file edge | Invalid batch reaches disk | complete `apply_patch` events use atomic preflight; incomplete/bypassable paths rely on CI |

## Trust boundaries

```
Host write hook  --PreToolUse--> arkgate-mcp (hard only for observed covered operation; Claude, Cursor, Grok, Antigravity)
Codex apply_patch --PreToolUse--> arkgate-mcp (hard for complete trusted + observed local operation)
Any MCP host     --tool call----> arkgate-mcp (advisory validation)
Human IDE        --disk/git-----> working tree
working tree     --PR-----------> CI ark-check --strict-merge
npm publish <-- annotated tag ---  GitHub Release + provenance
```

Codex hosted tools, specialized hook opt-outs, shell/direct writes, and incomplete patch
reconstruction do not inherit the local `apply_patch` claim; required CI remains the shared
all-path merge boundary.

The turn-end and pre-shell hooks do not change these boundaries. Both let the work continue when
they fail, the turn-end check holds a turn a limited number of times, and an agent with shell access
can edit the hook files. The pre-shell check never asks: it denies one narrow case and else only
advises. Only required CI covers those cases. Details:
[session start, turn end, and shell writes](ai-gates.md#session-start-turn-end-and-shell-writes-every-host).

## Residual risk (accepted)

- On Claude Code, Codex, and Antigravity a write lands when the write hook itself cannot run. The
  generated Cursor and Grok hooks set `failClosed`.
- Grok Build ignores the output of the turn-end hook, so that check cannot hold a turn there.
- A shell write is on disk, or already in a commit, before the turn-end check sees it. Without a
  recorded session start, the check does not see what the first turn committed.
- Branch protection is **external GitHub state** — doctor reports honestly when unavailable.  
- External adoption and independent-audit evidence are release snapshots bound to pinned commits;
  they do not prove every repository layout or future host version.
- Live multi-agent loop-cost remains optional (`ARK_EVAL_LOOP_LIVE`).

## Verification hooks

| Check | Command |
|-------|---------|
| Package allowlist | `node scripts/verify-package-files.mjs` |
| Module budgets | `node scripts/check-module-budgets.mjs` |
| Security CI | `.github/workflows/security.yml` |
| Audit (prod deps) | `npm run security:audit` |
| Architecture | `npm run check:architecture` |
