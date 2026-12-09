import { z } from '@launchwrighthq/kernel';
import { DEFAULT_BUDGET } from './services/document-budget.mts';

/** The default cap on the page payload JSON of one server render, in KiB (1024 bytes). */
export const DEFAULT_PAYLOAD_KB = 64;

const BUDGET_DEFAULTS = { payloadKb: DEFAULT_PAYLOAD_KB, ...DEFAULT_BUDGET };

/**
 * Config section `build`. The presets and plugins take their options as code in `vite.config.ts`.
 * The section holds the values that the server and `lw build` read: the page renderer reads
 * `budget.payloadKb`, and `lw build` measures each page document against the other three keys.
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
  })
  .strict()
  .default({ budget: BUDGET_DEFAULTS });
export type BuildConfig = z.infer<typeof buildConfig>;
