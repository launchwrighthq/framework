# lab

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)). Python has the run surface: the run API and the models of the lab files that a `task.py` imports.

The `lab` module keeps the offline experiments of a project in `lab/`, one folder per experiment.
An experiment answers one question before the team builds something. It holds two or more
variants and the data to compare them. A person looks, answers, and picks one variant.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/lab` | `import { labMeta, answerInput, runRecord, labConfig } from '@launchwrighthq/lab'` |
| Python | `launchwright-lab` | `from launchwright.lab import LabMeta, AnswerRecord, RunRecord, LabProvider` |

TS owns the Lab app, the server, the checks, the `ui` type and the TS `data` runs. Python owns the
`model` runs and the Python `data` runs, through the command `lw-lab`. Both write one run record.

The submodule `app` is the subpath `@launchwrighthq/lab/app` (`appRoot` and the extension types),
and `ui` is `@launchwrighthq/lab/ui` (the devices, the live mount and the shots). The Python root
also exports the run API: `TaskOutput`, which a `task.py` returns, and `RunFlags` and
`run_experiment`.

## Types

| Type | Question | The experiment holds |
|---|---|---|
| `ui` | Which screen design do we build? | One `.tsx` file per variant and fake data. |
| `data` | Which rule or query gives the better result? | One input and one `transform` file per variant. |
| `model` | Which model, prompt or setting do we use? | Test cases and a list of variants. |
| `review` | What do people think of these items? | Items, one per variant, and the question. |

## Schemas

Three zod schemas define the files of an experiment. The Python package has pydantic models of the
same shapes, and both runtimes pass the golden cases in `fixtures/golden/`.

| Schema | TS | Python | Contract |
|---|---|---|---|
| `meta.json` | `labMeta`, `LabMeta` | `LabMeta` | `contracts/lab/meta.schema.json` |
| An answer | `answerInput` (what the browser posts), `answerRecord` (what the server stores) | `AnswerInput`, `AnswerRecord` | `contracts/lab/answer.schema.json` |
| `run.json` | `runRecord`, `RunRecord` | `RunRecord` | `contracts/lab/run.schema.json` |

`meta.json` rules:

- An unknown field fails. There is no `date` field.
- The slug of a folder, `follows` and every variant id match `SLUG_RE`
  (`^[a-z0-9]+(-[a-z0-9]+)*$`). A slug has 48 characters at most.
- `type` is one of `EXPERIMENT_TYPES` (`ui`, `data`, `model`, `review`), and `status` one of
  `STATUSES` (`open`, `picked`, `shipped`, `dropped`).
- `picked` needs a non-empty `picked` list, `shipped` needs `picked` and `ref`, and `dropped` needs
  `reason`.
- `variants` is required, except in a `ui` experiment, which reads `variants/`.
- A `review` experiment needs `ask`. A `model` experiment needs `scorer` (`exact`, `judge` or
  `script`).
- `custom` (`{page, reason}`) and `extend` (`{reason, tab?}`) need a non-empty `reason`.

An answer has `item`, `kind` (`choice`, `pair`, `label` or `rating`, the list `ANSWER_KINDS`),
`value`, an optional `note` and `person`. A `pair` value is `a`, `b` or `tie`, and a `rating` is an
integer from 1 to 5. The stored record adds `at` (an ISO time) and `files`, the sha256 of each file
that the person saw.

`pnpm lab-contracts` writes the three files of `contracts/lab/` from the zod schemas.
`ts/tests/guards/contracts.test.mts` fails when a committed file differs from the writer.

## Config

Section `lab` of `launchwright.config.ts`. The Python settings `LabSettings` hold the same keys.

| Key | Default | Meaning |
|---|---|---|
| `devices` | `{}` | Devices by name, `{width, height, scale}`. They join `phone` (390 x 844 at 3), `tablet` (820 x 1180 at 2) and `desktop` (1440 x 900 at 1), and replace a default of the same name. `labDevices(cfg)` gives the merged list. |
| `serve` | `['lab/', 'apps/*/src/', 'brand/', 'docs/specs/', 'node_modules/@fontsource*/']` | The repository paths that the Lab server serves under `/lab/files/`. |
| `maxFileBytes` | `5000000` | The largest tracked file in `lab/`. |
| `judgeProfile` | none | The `llm` profile of the `judge` scorer. |
| `client` | `'apps/client/vite.config.ts'` | The Vite config of the project's client, for the live frames of a `ui` experiment. |
| `port` | `4801` | The port of `lw lab open`. |
| `bodyMaxBytes` | `1000000` | The largest request body that the Lab server takes. A larger body gets 413 `lab.request.size`. |
| `apps` | `['apps/console/vite.config.ts']` | More Vite configs whose kit renders stories in the Kit section, after `client`. A missing file is left out. |
| `kit.css` | `[]` | Project CSS files that every Kit frame loads after the theme CSS. |

## Intervals

The results of a question use `wilson` and `newcombe` from `@launchwrighthq/kernel`.
