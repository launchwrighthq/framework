---
name: lw-lab
description: Use when the task is to try a UI design, a data rule, a model or prompt, or a set of media items before the product builds one. Writes an experiment in lab/ with lw lab new, adds variants, runs it, takes shots and gives the owner the Lab app URL. Also use to list, check, pick, ship or drop an experiment. Not for A/B tests on real users, which are the abtests module.
---

# Experiments in `lab/`

```bash
lw lab new <slug> --type ui|data|model|review [--spec <path>] [--follows <slug>]
lw lab open [slug]                 # serve the Lab app and print its URL
lw lab list [--type t] [--status s] [--json]
lw lab check                       # the gate step: failures, then one notice per custom page or extension
lw lab run <slug> --dry-run        # the units and the estimated USD; calls nothing
lw lab run <slug> [--allow-network] [--rent] [--max-usd <n>] [--concurrency 1,8,32] [--baseline <run id>]
lw lab stop <slug>                 # the run stops at its next unit
lw lab shot <slug>                 # one .webp per frame of a ui experiment
lw lab pick <slug> <variant...> [--note <text>] [--no-shots]
lw lab ship <slug> --ref <commit or version>
lw lab drop <slug> --reason <text>
lw lab unblind <slug>              # show the results of a blind question before the last answer
```

## Rules

1. Start with `lw lab new`. Give `--spec <path>` when a spec uses the experiment.
2. The slug is lowercase words joined by `-`. It holds no date. A second round of one question is
   a new experiment with `--follows <earlier slug>`.
3. Propose two to four variants. Add `current` when the product has the screen, the rule or the
   model today.
4. Write variants and data only. The Lab app shows every experiment. Do not write HTML, CSS or a
   page for an experiment.
5. Build `ui` variants from the product's components. Import them from the app. Never draw a copy
   of a screen.
6. Avoid a custom page (`meta.json` `custom`) and an extension (`extend.tsx`). Use one only when
   no type view fits. Give the reason in `meta.json`, and tell the owner. A second use of one
   extension is a change of the lab module, not a second copy.
7. Run `lw lab check` before you report. Fix each failure line.
8. For a `ui` experiment, run `lw lab shot <slug>`. Give the owner the URL that
   `lw lab open <slug>` prints.
9. Never pick for the owner. Run `pick`, `ship` or `drop` only on the owner's words.
10. Run a paid `model` experiment only with the cap that the owner gives. Run `--dry-run` first
    and show the owner the estimated USD.

## The four types

| Type | You write | The Lab app shows |
|---|---|---|
| `ui` | `variants/<id>.tsx` (default export: a component), optional `fixtures.mts` | Each variant on each device and platform, live |
| `data` | `input/`, `variants/<id>.mts` with `transform(input)`, or `.py` (one language) | Metrics, charts and rows per variant |
| `model` | `cases.jsonl`, `variants.json`, `rubric.md` or `score.py`, optional `task.py` | Score, speed and price per variant, then the outputs per case |
| `review` | `items/<item>/<variant>.<ext>`, `meta.json` `ask` | Blind A and B, the answer controls, then the results |

`lab/` holds the record of each decision: `meta.json`, the answers and `run.json` are tracked.
An experiment folder never moves and is never deleted.
