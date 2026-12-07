import { z } from '@launchwrighthq/kernel';

/** The device that Lighthouse emulates. `mobile` is the Lighthouse default: a mid-range phone on a slow 4G link. */
export const PERF_FORMS = ['mobile', 'desktop'] as const;
export type PerfForm = (typeof PERF_FORMS)[number];

/** Runs per page when neither `--runs` nor `perf.runs` sets a count. The median of 3 is the noise floor. */
export const DEFAULT_RUNS = 3;
/** The most runs per page. Each run takes 10 to 30 seconds. */
export const MAX_RUNS = 20;
/** How long `perf.serve` waits for its `ready` address, in milliseconds. */
export const DEFAULT_SERVE_TIMEOUT_MS = 60_000;

/** A page path of the app, such as `/` or `/pricing?plan=pro`. */
export const pagePath = z.string().regex(/^\/[^\s]*$/, 'a page path that starts with "/", such as /pricing');

/**
 * The limits of one page. Each key is optional. `score` is the lowest performance score (0 to
 * 100). The other keys are the highest median: milliseconds, the unitless layout shift, and KiB
 * (1024 bytes) of total transfer.
 */
export const perfBudget = z.strictObject({
  score: z.number().min(0).max(100).optional(),
  lcpMs: z.number().nonnegative().optional(),
  tbtMs: z.number().nonnegative().optional(),
  cls: z.number().nonnegative().optional(),
  fcpMs: z.number().nonnegative().optional(),
  bytesKb: z.number().nonnegative().optional(),
});
export type PerfBudget = z.infer<typeof perfBudget>;

/** The production server that `lw perf run` starts when it gets no address. */
export const perfServe = z.strictObject({
  /** A shell command that serves the production build, such as `pnpm start`. */
  command: z.string().min(1),
  /** The address that answers 200 when the server is ready. Its origin is the measured origin. */
  ready: z.url({ protocol: /^https?$/ }),
  timeoutMs: z.number().int().positive().default(DEFAULT_SERVE_TIMEOUT_MS),
});
export type PerfServe = z.infer<typeof perfServe>;

/**
 * Config section `perf`. The command `lw perf run` reads it. The app reads nothing of it at run
 * time. `budgets` maps `default` or a page path to a budget, and a page budget overrides the keys
 * of `default` that it sets.
 */
export const perfConfig = z
  .strictObject({
    /** The origin to measure, such as `https://staging.example.com`. `--url` overrides it. */
    url: z.url({ protocol: /^https?$/ }).optional(),
    serve: perfServe.optional(),
    pages: z.array(pagePath).min(1).default(['/']),
    runs: z.number().int().min(1).max(MAX_RUNS).default(DEFAULT_RUNS),
    form: z.enum(PERF_FORMS).default('mobile'),
    budgets: z.record(z.union([z.literal('default'), pagePath]), perfBudget).default({}),
  })
  .prefault({});
export type PerfConfig = z.infer<typeof perfConfig>;

/** The config section as a project writes it, before defaults. */
export type PerfInput = z.input<typeof perfConfig>;
