# How to pick your application shape

## Terminal

```bash
npx ark-check --recommend
npx ark-check --recommend --json
npx ark-check --recommend --write-plan   # also writes ark-adoption-plan.json
```

## MCP (only when you registered the optional server)

Call tool **`ark_recommend`** — same JSON as `--recommend --json`.

## Skill

Run **`/ark-adopt`** on a greenfield or early-adoption repo (the old `/ark-architect` name is retired).

## What to read in the output

| Field | Meaning |
|-------|---------|
| `archetype` | Application shape id (`crud-product`, `api-backend`, …) |
| `preset` | Named Ark layout (`hexagonal`, `layered`, `feature-sliced`, `monorepo`, …) |
| `confidence` | How sure the scorer is from repo signals |
| `adoptInOrder.phase1` | Folders to create first |
| `analogy` | Plain-language mental model |
| `antiPatterns` | What Ark will block later |
| `firstCommand` | Thin tree: `ark start --apply --archetype <id>`. Mature: `ark-check --init` |

Framework names appear only as secondary `toolHints` in JSON — never as the archetype label.

## Low confidence?

If `confidence < 0.5`, ask:

1. Will this app save data between sessions?
2. Is this one app or several in one repository?

Then re-run `--recommend` or continue with `/ark-adopt`.

## Reference

Full archetype table: [reference-archetypes.md](reference-archetypes.md). Source of truth:
`templates/architecture-playbook.json`.