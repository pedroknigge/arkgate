# ArkGate documentation

**Write. Check. Ship.**

**When the agent writes a bad import, the write doesn’t land. The same check fails the pull request.**
Not an API Gateway. Not a folder linter. If the check is not required on the PR, the config
is just documentation.

AI can build fast—and make a mess just as fast.

Keep the product easy to understand, change, and trust.

Contain what the AI may write, and in what shape. Guide you with proven patterns and one next step. Order leftover mess toward a clean tree, a little at a time.

Safer changes, fewer surprises, and extra protection only when you choose it.

That is **Contener · Guiar · Ordenar**.

Pick your path. Skip everything else.

| You are… | Start here |
|----------|------------|
| **Anyone** using AI to build a TypeScript app | [Use ArkGate](use.md) |
| **A developer** wiring agents, CI, brownfield, or config | [Develop with ArkGate](develop.md) |
| **Contributing** to the library itself | [Contribute](../CONTRIBUTING.md) |

Product site: [arkgate.online](https://www.arkgate.online/) · npm: [`arkgate`](https://www.npmjs.com/package/arkgate) · Source: [GitHub](https://github.com/pedroknigge/arkgate)

---

## Quick map

### Use (product)
| Doc | What it is |
|-----|------------|
| [use.md](use.md) | One flow: install → doctor → day-to-day |
| [enthusiast/](enthusiast/README.md) | Tutorials and plain-language track |
| [demos/](demos/) | Short end-to-end demos |
| [product-voice.md](product-voice.md) | How ArkGate should sound (Write. Check. Ship. · Contener · Guiar · Ordenar) |

### Develop (integrate)
| Doc | What it is |
|-----|------------|
| [develop.md](develop.md) | Gates, hosts, config, brownfield, power tools |
| [ai-gates.md](ai-gates.md) | Install hooks / MCP / CI per host |
| [self-hosted-runners.md](self-hosted-runners.md) | Per-author self-hosted CI: facts cache, draft skip, runner map, tree-cache, portability |
| [agent-guide.md](agent-guide.md) | Agent, CLI, and MCP reference (incl. `ark status --json` / MCP `ark_status`) |
| [diagnostics.md](diagnostics.md) | Public diagnostic `ruleId` catalog (why / fix anchors) |
| [configuration.md](configuration.md) | `ark.config.json` contract |
| [arkorder.md](arkorder.md) | Optional ArkOrder extra: library + sensors, not a service. Proof: [billing gallery](https://github.com/pedroknigge/arkgate/tree/main/examples/arkorder-billing) (GitHub, not in the npm tarball) |
| [brownfield-adoption.md](brownfield-adoption.md) | Existing messy repos |
| [package-surface.md](package-surface.md) | Stable vs experimental package surface |
| [typescript-support.md](typescript-support.md) | TS 5 / 6 / 7 analysis boundary |

### Contribute (library)
| Doc | What it is |
|-----|------------|
| [CONTRIBUTING.md](../CONTRIBUTING.md) | Setup, rules, thin publish |
| [ROADMAP.md](../ROADMAP.md) | Live implementation queue (one `doing` at a time). Superseded history: git + [CHANGELOG.md](https://github.com/pedroknigge/arkgate/blob/main/CHANGELOG.md) |
| [adr/](adr/README.md) | Architecture decisions ([0032](adr/0032-writes-via-aggregate-sensor.md) writes-via-aggregate · [0033](adr/0033-arkorder-runtime-half-is-arkrun.md) ArkOrder runtime half · [0034](adr/0034-arkorder-valved-loop.md) valved loop · [0036](adr/0036-skill-catalog-product-capacity.md) skill catalog capacity) |
| [SECURITY.md](../SECURITY.md) · [threat-model.md](threat-model.md) | Security |

---

## History and maintainer material

These are **not** the day-to-day product path. They stay in the repo for evidence and maintainers:

| Area | Path |
|------|------|
| Release notes (by version) | [releases/](releases/) · npm [CHANGELOG.md](https://github.com/pedroknigge/arkgate/blob/main/CHANGELOG.md) (current + recent, 4.6+) · [pre-4.6 archive](archive/CHANGELOG-pre-4.6.md) |
| Epic plans | [plans/ index](plans/README.md) — one page for plan status; open-work and live-surface plan bodies kept, fully retired bodies in git history. Live: [alive-in-six-months](plans/alive-in-six-months/README.md) (`AL01`–`AL04` done; `AL05` parked). |
| Claims audit | [2026-11-29 deep docs audit](audit/2026-11-29-docs-audit.md) · [retirement note](audit/claims-matrix.md) (full old matrix in git history) |
| Runtime hardening (experimental) | [production-hardening.md](production-hardening.md) |

<!-- BEGIN GENERATED: release-truth (npm run generate:release-truth) -->
Current release: [CHANGELOG](https://github.com/pedroknigge/arkgate/blob/main/CHANGELOG.md) (`arkgate@4.10.2`; confirm npm with `npm view arkgate@4.10.2 version`; does not close `K01`).
<!-- END GENERATED: release-truth -->
Release history: [CHANGELOG.md](https://github.com/pedroknigge/arkgate/blob/main/CHANGELOG.md) (current truth) · [releases/](releases/) (per-version notes) · [pre-4.6 archive](archive/CHANGELOG-pre-4.6.md). Plain-English history: [arkgate.online/changelog](https://www.arkgate.online/changelog/). Config: [configuration.md](configuration.md).

---

## Principles for these docs

1. **Audience first** — every page should be use, develop, or contribute.
2. **One primary flow** — `start` → doctor → optional guided work.
3. **Honest hardness** — host write guarantees differ; a **required GitHub status context** running the merge CLI is the shared hard boundary.
4. **History is not the product** — version archaeology lives under `releases/` and `plans/`, not the front door.
5. **Common language** — first-contact copy uses ordinary software words (import rules, the write doesn’t land, required CI). ArkGate is import rules; ArkRules is policies; ArkRun is an experimental runtime; ArkOrder stops rewriting a big product choice (like billing plan) as if it were a seat count. Voice: [product-voice.md](product-voice.md).
