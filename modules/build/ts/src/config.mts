import { z } from '@launchwrighthq/kernel';

/** The default cap on the page payload JSON of one server render, in KiB (1024 bytes). */
export const DEFAULT_PAYLOAD_KB = 64;

/**
 * Config section `build`. The presets and plugins take their options as code in `vite.config.ts`.
 * The section holds the values that the server reads at run time: the page renderer reads
 * `budget.payloadKb`. The section is strict, so a typo fails boot instead of being ignored.
 */
export const buildConfig = z
  .object({
    budget: z
      .object({
        /** The cap on the payload JSON of one page render, in KiB. */
        payloadKb: z.number().positive().default(DEFAULT_PAYLOAD_KB),
      })
      .strict()
      .default({ payloadKb: DEFAULT_PAYLOAD_KB }),
  })
  .strict()
  .default({ budget: { payloadKb: DEFAULT_PAYLOAD_KB } });
export type BuildConfig = z.infer<typeof buildConfig>;
