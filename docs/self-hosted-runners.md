# Self-hosted runners for ArkGate

Field notes for teams that run `arkgate-check --strict-merge` on **per-author** or
steward-owned machines instead of (or as a fallback from) hosted GitHub Actions runners.

Pair this with the [CI backstop](ai-gates.md#ci-backstop) section in `ai-gates.md`.

## Why bother

On a large tree, a cold `--strict-merge` can take minutes. With the facts cache warm on a
persistent runner, the same check often drops to tens of seconds (measured ~370 s → 50 s cold
with cache → 16 s warm). Hosted CI starts empty every time unless you
restore the cache directory.

## Facts cache (default)

ArkGate defaults the per-file facts cache to `$XDG_CACHE_HOME/ark-facts` or `~/.cache/ark-facts`
when `ARK_CACHE_DIR` is unset. The second local or self-hosted run is typically much faster.
Each contract (rules, compiler options, ArkGate and TypeScript version) has its own
`facts-v1-<key>.json.gz`, so several projects or branches on one runner stay warm together. The
directory keeps the 8 most recently used files.

| Setting | Effect |
|---------|--------|
| unset | default home cache |
| `ARK_CACHE_DIR=/path` | use that directory |
| `ARK_CACHE_DIR=` (empty) | disable disk cache |
| `--no-cache` / `ARK_NO_CACHE=1` | bypass for one run |

The same directory keeps the base side of `--fail-on-new-smells --base-ref` and of the
`--strict-merge` created-path check (`design-base-v2/`, the 8 newest base trees). The key is the
base tree of the project directory, the base config, the current config, the golden pattern, and
the ArkGate and TypeScript versions. A corrupt entry is ignored and the base is analyzed again.
The settings above also bypass this cache.

Generated workflows and the composite Action set `ARK_CACHE_DIR` to
`${{ runner.temp }}/arkgate-cache` and restore that directory with `actions/cache`, so hosted jobs
stay incremental across SHAs. The runner empties its temp directory for each job. On a steward-owned
persistent runner you can delete the restore step and the `ARK_CACHE_DIR` line: the default home
cache then stays warm between jobs.

**Keep the cache outside the checkout.** The cache holds facts, not source, so a commit that can
write a cache file can hide a violation. When `ARK_CACHE_DIR` is inside the checkout, `ark-check`,
`ark preflight`, and the write hook ask Git whether it tracks a file there. If it does, or if Git
gives no answer, they use no disk cache for that run and do the full check. `ark-check` also prints
`Disk cache ignored`. An older workflow
with `ARK_CACHE_DIR: .ark/cache` thus stays safe, and fast while no file in `.ark/cache` is
committed. To move it, put `${{ runner.temp }}/arkgate-cache` in both the `actions/cache` `path` and
`ARK_CACHE_DIR`. A pull request job can still write to its own `actions/cache` scope: code that
runs in the job before `ark-check` is part of your trust boundary.

Two more files sit in the same directory and obey the same switches:

- `scan-v1.json.gz` holds the last complete full-tree result and the state of every path that
  scan looked at: size, inode, mtime, and ctime of files, entries of directories, targets of
  links, and paths that were missing. When all of them, the contract, the options, and the
  ArkGate and TypeScript files are the same, `ark-check` reuses the result. One difference and
  it does the full scan. A partial result is never stored. `--changed`, `--doctor`, and
  `--report` never reuse it.
- `evidence-v1.json.gz` holds, for each file, the structural hint flags and whether the text
  names a declared invariant or coverage symbol. An unchanged file is not read again.

Both depend on inode or change time, so they help on a tree that stays on disk. A fresh checkout
starts them again. The facts cache still works there, because it also compares content hashes.

## Fail-closed CI without a job-level `if:`

`--strict-merge` rejects an Ark job with a conditional `if:` (except `true` / `always()`) or
`continue-on-error`. Legitimate skips (draft PRs, tree-cache hits) belong **inside the step
script** with a visible log line and `exit 0`. The job always runs and always reports a status.

Generated workflows already skip draft PRs that way, and list `ready_for_review` in
`on.pull_request.types` so that "Ready for review" starts a real check. If you write your own draft
skip, add that type too: GitHub does not include it by default. Do not add `if: github.event.pull_request.draft == false` on the job.

## Per-author `runs-on` map

Compatible with `--strict-merge` (no job `if:`):

```yaml
runs-on: ${{ fromJSON('{"alice":["self-hosted","ci-alice"],"bob":["self-hosted","ci-bob"]}')[github.event.pull_request.user.login || github.actor] || 'ubuntu-latest' }}
```

Each steward’s PRs land on their machine; everyone else falls back to hosted. The generated
workflow comments this optional variant above `runs-on: ubuntu-latest`.

## Tree cache (opt-in)

`ark-check --tree-cache <dir>` keys on `git rev-parse HEAD^{tree}`, the check name and arguments,
the base commits, the project path inside the repository, the arkgate build, and what the
environment adds: a changed-files scope (`ARK_CHECK_LOCAL`), the author, and the contract session.
On a hit it logs and exits 0. With `--json` or `--json-out` the hit is a JSON document:
`{ "ok": true, "treeCacheHit": true, "treeSha": "…", "message": "…" }`. A run with `--report` is
never skipped, because it must write its file. It records a marker only on success, never for draft
PRs, and never when the work tree differs from `HEAD`: a changed or untracked file, or an ignored
source file outside `node_modules`, `dist`, and `coverage`. A commit or a checkout during the check
also records nothing.

The marker also keeps the state of each input that Git does not track: an ignored or external
tsconfig, an ignored baseline or policy file, the packages and workspace links that the resolver
read, and the paths that it looked for and did not find. One difference and the full check runs
again. The state is content, not times, so a new checkout and install of the same versions still
hits.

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
