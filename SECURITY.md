# Security Policy

**ArkGate** (`arkgate`) runs on developer machines, in CI, and in agent tooling paths, so
security reports are treated as high priority.

## Supported Versions

Security fixes target the latest published minor version. If a fix needs a new release,
the changelog will call out the affected versions and the patched version.

## Reporting A Vulnerability

Please do not open a public issue for a suspected vulnerability.

Preferred path: use GitHub's private vulnerability reporting for this repository. Include:

- affected version or commit
- reproduction steps
- expected impact
- whether the issue affects `arkgate-check` / `ark-check`, `arkgate-mcp` / `ark-mcp`,
  generated agent gates, the GitHub Action, or the optional ArkRun kernel

If private vulnerability reporting is unavailable, open a minimal public issue asking for
a private security contact without including exploit details.

## Release Verification

ArkGate releases are GitHub-first:

1. Changes land on GitHub and must pass CI plus the dedicated security workflow.
2. A GitHub Release is created from an **annotated** `vX.Y.Z` tag (`git tag -a` is
   enough). The publish workflow checks that the tag matches `package.json` and is
   annotated. Unsigned annotated tags are allowed. Signed tags still verify when
   present. Set `ARK_REQUIRE_SIGNED_RELEASE_TAG=true` on the publish job only if
   you want signed-only again.
3. The `Publish npm` workflow starts when the GitHub Release is published (or by a manual
   run). It verifies the tag, requires the GitHub Release to exist, reruns release checks, publishes npm with provenance, and uploads a SHA-256
   checksum for the npm tarball to the GitHub Release.

Consumers in sensitive environments should still pin exact npm versions and GitHub
Action SHAs/tags, then verify npm provenance and the release checksum before upgrading.
