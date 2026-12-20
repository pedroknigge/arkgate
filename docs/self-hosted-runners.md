# Self-hosted runners for ArkGate

Field notes for teams that run `arkgate-check --strict-merge` on **per-author** or
steward-owned machines instead of (or as a fallback from) hosted GitHub Actions runners.

Pair this with the [CI backstop](ai-gates.md#ci-backstop) section in `ai-gates.md`.

## Why bother

On a large tree, a cold `--strict-merge` can take minutes. With the facts cache warm on a
persistent runner, the same check often drops to tens of seconds (measured ~370 s → 50 s cold
with cache → 16 s warm). Hosted CI starts empty every time unless you restore `.ark/cache`.

## Facts cache (default)

ArkGate defaults the per-file facts cache to `$XDG_CACHE_HOME/ark-facts` or `~/.cache/ark-facts`
when `ARK_CACHE_DIR` is unset. The second local or self-hosted run is typically much faster.

| Setting | Effect |
|---------|--------|
| unset | default home cache |
| `ARK_CACHE_DIR=/path` | use that directory |
| `ARK_CACHE_DIR=` (empty) | disable disk cache |
| `--no-cache` / `ARK_NO_CACHE=1` | bypass for one run |

Generated workflows and the composite Action still set `ARK_CACHE_DIR=.ark/cache` and restore it
with `actions/cache` so hosted jobs stay incremental across SHAs.

## Fail-closed CI without a job-level `if:`

`--strict-merge` rejects an Ark job with a conditional `if:` (except `true` / `always()`) or
`continue-on-error`. Legitimate skips (draft PRs, tree-cache hits) belong **inside the step
script** with a visible log line and `exit 0`. The job always runs and always reports a status.

Generated workflows already skip draft PRs that way. Do not add `if: github.event.pull_request.draft == false` on the job.

## Per-author `runs-on` map

Compatible with `--strict-merge` (no job `if:`):

```yaml
runs-on: ${{ fromJSON('{"alice":["self-hosted","ci-alice"],"bob":["self-hosted","ci-bob"]}')[github.event.pull_request.user.login || github.actor] || 'ubuntu-latest' }}
```

Each steward’s PRs land on their machine; everyone else falls back to hosted. The generated
workflow comments this optional variant above `runs-on: ubuntu-latest`.

## Tree cache (opt-in)

`ark-check --tree-cache <dir>` keys on `git rev-parse HEAD^{tree}` plus the check name. On a
hit it logs and exits 0. It records a marker only on success, and never for draft PRs.

**Security:** safe only on runners owned by contract stewards. Keep `<dir>` **outside** the
repo so a PR cannot write the cache. Do **not** trust tree-cache on hosted or shared runners.

## Policy base ref on persistent checkouts

Self-hosted checkouts can keep a stale base. Generated PR steps fetch
`origin/${{ github.base_ref }}` and **fail closed** if the policy base SHA is still missing.
Push events keep the EH04 soft path for first-push all-zero `before` SHAs.

## JSON output: redirect, do not pipe

Prefer:

```bash
ark-check --strict-merge --json-out /tmp/ark.json
# then read the file
```

over `ark-check --json | jq …`, which can lose the exit code under pipe misuse.

## Shell portability (macOS bash 3.2)

When you author companion CI scripts:

1. Empty arrays under `set -u`: use `${ARR[@]+"${ARR[@]}"}` (not bare `"${ARR[@]}"`).
2. Checksums: prefer `shasum -a 256 -c -` (present on Linux and macOS); do not rely on `sha256sum`.
3. `playwright install --with-deps` is Linux-only — guard it with `$RUNNER_OS`.

The composite Action uses the empty-array-safe expansion and redirects output to a file instead
of piping through `tee`.

## Security boundary

A self-hosted runner executes PR code. Recommended checks:

1. Run the runner as a **separate OS user** that cannot read the developer’s home (no `.env*`,
   no SSH keys).
2. Only schedule steward PRs onto that machine (the runner map above).
3. Refuse to start the runner if that user can read the repo checkout’s `.env.local` or other
   secrets you care about.

Hosted `ubuntu-latest` remains the safe default for non-steward authors.
