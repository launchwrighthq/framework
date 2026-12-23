# lab

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)). Python has the run surface: the run API and the models of the lab files that a `task.py` imports.

The `lab` module keeps the offline experiments of a project in `lab/`, one folder per experiment.
An experiment answers one question before the team builds something. It holds two or more
variants and the data to compare them. A person looks, answers, and picks one variant.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/lab` | `import { labMeta, answerInput, runRecord, labConfig, loadStoryCatalogue } from '@launchwrighthq/lab'` |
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

## Static Kit frames

`lw lab kit build --kit react|solid [--base PATH] [--out DIR]` builds the Kit frame page of one
kit with `vite build`, for a static host such as the docs site. It takes the first app of
`lab.client` and `lab.apps` whose Vite config renders the kit, with the project stories in
`lab/kit/<kit>/`, the theme CSS of section `ui` and `lab.kit.css`.

- The output folder (default `dist/kit/<kit>`) gets `~kit/index.html` and `assets/`. The build
  empties the folder first and refuses a folder that holds the project (`lab.kit.out`).
- Every URL of the page is under `--base` (default `/`).
- The build leaves out the app plugins that write the app's own document and bundle: the generated
  entries, the document budget, the source map upload and the console OCR files.
- A frame URL is `<base>~kit/index.html?story=<id>&preset=<name>&theme=<light|dark>` for one story,
  or `<base>~kit/index.html?gallery=group:<Group>&theme=<light|dark>` for a group.
  `kitPageUrl(base, query)` of `services/kit-protocol.mts` writes it. A `props` JSON goes over the
  preset. A preset that the story does not have shows an error in the frame.
- The dev server of the Lab serves the same page at `<base>~kit`, `<base>~kit/` and
  `<base>~kit/index.html`. A static frame has no reload on an error, and with no parent window it
  renders from its query alone. The height messages stay the same.

## Story catalogue

`loadStoryCatalogue({ root, kit, apps? })` of `@launchwrighthq/lab` gives the stories of a kit as
plain data, for a docs generator: the framework stories of the kit first, then the project stories.
The framework stories are those of `@launchwrighthq/ui/<kit>/stories`, and for React also those of
`@launchwrighthq/console/react/stories` when the app or the project resolves that package.
Each entry is the `storyEntry` of a story (`id`, `group`, `title`, `name`, `about`, `from`,
`layout`, `controls`, `presets`) with `defaults`, the props of the controls before an edit. It
loads the story files through the Vite SSR loader with the plugins of the app that renders the kit,
then closes the Vite server. `apps` defaults to the default `lab.client` and `lab.apps`. No app of
the kit fails with `lab.kit.app`, and a story file that does not load fails with
`lab.kit.catalogue`.

## Story check

`lw lab check` runs `checkStories` of `@launchwrighthq/ui/stories` on each kit that has a project
story in `lab/kit/<kit>/`. It loads the framework stories and the project stories of the kit with
`loadStoryCatalogue`, through the apps of `lab.client` and `lab.apps` (`client` and `apps` of
`CheckOptions`). A repeated id, an empty group, or a default or a preset value outside its control
fails with the folder `lab/kit/<kit>`, the story id and the fix. A project story of a kit that no app
renders fails with the `lab.kit.app` message, which names `lab.apps`. A kit with no project story
loads nothing.

## Intervals

The results of a question use `wilson` and `newcombe` from `@launchwrighthq/kernel`.
