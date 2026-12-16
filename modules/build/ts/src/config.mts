import { z } from '@launchwrighthq/kernel';
import { DEFAULT_BUDGET } from './services/document-budget.mts';

/** The default cap on the page payload JSON of one server render, in KiB (1024 bytes). */
export const DEFAULT_PAYLOAD_KB = 64;

const BUDGET_DEFAULTS = { payloadKb: DEFAULT_PAYLOAD_KB, ...DEFAULT_BUDGET };

/** The API paths that the example recorder captures when an entry sets no `apiPattern`. */
export const DEFAULT_API_PATTERN = '^/(v1|account|auth)/';

/** An example name: the folder name under `examples/` and under the build output. */
export const EXAMPLE_NAME = /^[a-z][a-z0-9-]*$/;

/** A URL path that starts and ends with `/`, such as `/` or `/framework/examples/admin/`. */
export const BASE_PATH = /^\/(?:[^/?#\s]+\/)*$/;

/** A URL path of the app, such as `/users`. */
const APP_PATH = z.string().regex(/^\/\S*$/, 'a path that starts with /');

function validRegex(source: string): boolean {
  try {
    new RegExp(source);
    return true;
  } catch (cause) {
    if (cause instanceof SyntaxError) return false;
    throw cause;
  }
}

/** One entry of `build.examples`: a static example build of one app on recorded API answers. */
export const exampleConfig = z
  .object({
    title: z.string().min(1),
    /** The build adapter: `@launchwrighthq/<kind>/example`. */
    kind: z.enum(['console', 'client']),
    /** The app folder, relative to the project root. */
    app: z.string().min(1),
    kit: z.enum(['react', 'solid']),
    frame: z.enum(['desktop', 'phone']),
    platforms: z.array(z.enum(['web', 'telegram', 'pwa'])).nonempty().optional(),
    /** The URL base path of the build. */
    base: z.string().regex(BASE_PATH, 'a path that starts and ends with /').default('/'),
    /** The server that the recorder starts with env `PORT`. It serves the app and the API on one origin. */
    server: z.object({ command: z.string().min(1), readyPath: APP_PATH }).strict(),
    /** A path that the recorder opens first to get a session. */
    signIn: APP_PATH.optional(),
    /** Routes that the recorder visits after the routes of the adapter. */
    routes: z.array(APP_PATH).default([]),
    /** The regex source of the API paths that the recorder captures. */
    apiPattern: z.string().refine(validRegex, 'a valid regular expression').default(DEFAULT_API_PATTERN),
    /** The fixture folder, relative to the project root. Default `examples/<name>/fixtures`. */
    fixtures: z.string().min(1).optional(),
  })
  .strict();
export type ExampleConfig = z.infer<typeof exampleConfig>;

/**
 * Config section `build`. The presets and plugins take their options as code in `vite.config.ts`.
 * The section holds the values that the server and `lw build` read: the page renderer reads
 * `budget.payloadKb`, and `lw build` measures each page document against the other three keys.
 * `examples` is the example registry of `lw example`.
 * The section is strict, so a typo fails boot instead of being ignored.
 */
export const buildConfig = z
  .object({
    budget: z
      .object({
        /** The cap on the payload JSON of one page render, in KiB. */
        payloadKb: z.number().positive().default(BUDGET_DEFAULTS.payloadKb),
        /** The cap on the brotli bytes of the entry scripts and module preloads of one page document, in KiB. */
        scriptKbBrotli: z.number().positive().default(BUDGET_DEFAULTS.scriptKbBrotli),
        /** The most `<link rel="modulepreload">` tags of one page document. */
        maxPreloads: z.number().int().nonnegative().default(BUDGET_DEFAULTS.maxPreloads),
        /** The most `<link rel="stylesheet">` tags of one page document. */
        maxStylesheets: z.number().int().nonnegative().default(BUDGET_DEFAULTS.maxStylesheets),
      })
      .strict()
      .default(BUDGET_DEFAULTS),
    /** The example registry: `lw example record`, `lw example build` and the docs read it. */
    examples: z.record(z.string().regex(EXAMPLE_NAME), exampleConfig).default({}),
  })
  .strict()
  .default({ budget: BUDGET_DEFAULTS, examples: {} });
export type BuildConfig = z.infer<typeof buildConfig>;
