import { z } from '@launchwrighthq/kernel';

/** The largest page of the console price table: the default of `llm.prices.pageMax`. */
export const PRICE_PAGE_MAX = 500;
/** The most rows that the total of a ledger page counts: the default of `llm.ledger.countCap`. */
export const COUNT_CAP = 10_000;
/** The `max_tokens` of a call when neither the request nor its profile sets one: the default of `llm.maxTokensDefault`. */
export const MAX_TOKENS_DEFAULT = 4096;

const providerOptions = z.record(z.string(), z.record(z.string(), z.unknown()));

// `envProfiles` of the kernel gives every field as a string. Only a string of digits becomes a
// number, and only exactly "true" or "false" becomes a boolean. Any other string fails.
const count = z.preprocess((v) => (typeof v === 'string' && /^[0-9]+$/.test(v) ? Number(v) : v), z.number().int().positive());
const flag = z.preprocess((v) => (v === 'true' ? true : v === 'false' ? false : v), z.boolean());

/**
 * One profile: a driver with its endpoint, key reference and limits.
 * - `driver`: `anthropic`, `openai`, `openai-compatible`, `gemini`, `fake`, or a driver that a project adds.
 * - `baseUrl`: the API base URL. Required for `openai-compatible`, except for the profile names
 *   `deepseek`, `groq` and `openrouter`, which have a known URL.
 * - `keyRef`: the name of the API key in the key reader of the service: the secrets store, or the
 *   `keys` option. The key is read per call, never kept.
 * - `defaultModel`: the chat model when a link names none.
 * - `bindsSchema`, `alwaysThinks`, `noTemperature`: capability flags (see the README).
 * - `noForcedTool`, `noDisabledThinking`: true or false replaces the answer of the model lists of
 *   `fixtures/models.json` for every model of the profile. Absent: the lists decide.
 * - `maxInflight`: the most calls of this profile at once across all processes (needs `cache`).
 */
export const profileConfig = z.strictObject({
  driver: z.string().min(1),
  baseUrl: z.string().url().optional(),
  keyRef: z.string().min(1).optional(),
  defaultModel: z.string().min(1).optional(),
  timeoutMs: count.default(60_000),
  maxTokens: count.optional(),
  bindsSchema: flag.optional(),
  alwaysThinks: flag.default(false),
  noTemperature: flag.default(false),
  noForcedTool: flag.optional(),
  noDisabledThinking: flag.optional(),
  maxInflight: count.optional(),
  providerOptions: providerOptions.optional(),
});
export type ProfileConfig = z.infer<typeof profileConfig>;

const tokenRates = {
  inputPerMTok: z.number().min(0),
  outputPerMTok: z.number().min(0),
  cacheReadPerMTok: z.number().min(0).optional(),
  cacheWritePerMTok: z.number().min(0).optional(),
  cacheWrite1hPerMTok: z.number().min(0).optional(),
};

/** One token rate: `llm.prices.rates` and the rates of `fixtures/models.json`. */
export const rateConfig = z.strictObject({
  driver: z.string().min(1),
  model: z.string().min(1),
  ...tokenRates,
  tiers: z.array(z.strictObject({ abovePromptTokens: z.number().int().min(0), ...tokenRates })).optional(),
});

const chain = z.string();
const tasks = z.record(z.string(), chain);

/**
 * Config section `llm`.
 * - `profiles.<name>`: see `profileConfig`.
 * - `tasks`, `overrides`: the routing of contracts/llm-routing.schema.json.
 * - `fallback`: the chain of a task that has no chain of its own.
 * - `limits.<task>`: the attempt timeout, the retries of one link, the budget of the task,
 *   `onInvalid` (`next` sends a 400 or 422 to the next link) and `onTruncated` (`accept` keeps an
 *   answer that stopped at `max_tokens`). `CallOptions.limits` replaces them for one call.
 * - `effort.<task>`: the effort of a call of the task that sets no `effort` of its own.
 * - `maxTokensDefault`: the `max_tokens` of a call when neither the request nor its profile sets one.
 * - `retry`: the retries of one link on a 429, a 5xx, a timeout or a network error.
 * - `concurrency`: how long a call waits for a free slot of a capped profile.
 * - `hold`: the tasks that throw `llm.capacity.held` on a full profile and try no next link.
 * - `ledger.enabled`: write one `llm_calls` row per attempt to `LLM_LEDGER`.
 * - `ledger.retentionDays`: the daily job `llm.ledger.purge` deletes the rows older than this.
 * - `ledger.countCap`: the most rows that the total of a console ledger page counts. A larger
 *   total is an estimate.
 * - `prices.cacheMs`: how long a price of the table stays in memory.
 * - `prices.pageMax`: the largest page of the console price table.
 * - `prices.rates`: token rates in USD per million tokens, for a model without a row in the price
 *   table. A model id takes the rate of the longest listed id that it contains. `knownRates` comes
 *   after them. The cache rates are optional: an absent one bills at the input rate, and an absent
 *   `cacheWrite1hPerMTok` at `cacheWritePerMTok`. `tiers` replace the rates when the prompt has more
 *   tokens than `abovePromptTokens`.
 * - `prompts`: the prompt folder and the override layer.
 */
export const llmConfig = z.strictObject({
  profiles: z.record(z.string(), profileConfig).default({}),
  tasks: tasks.default({}),
  overrides: z
    .array(
      z.strictObject({
        when: z.strictObject({ locale: z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/).optional(), tenant: z.string().min(1).optional() }),
        tasks,
      }),
    )
    .default([]),
  fallback: chain.optional(),
  limits: z
    .record(
      z.string(),
      z
        .strictObject({
          timeoutMs: z.number().int().positive().optional(),
          attempts: z.number().int().min(0).optional(),
          budgetMs: z.number().int().positive().optional(),
          onInvalid: z.enum(['stop', 'next']).optional(),
          onTruncated: z.enum(['fail', 'accept']).optional(),
        })
        // `minProperties: 1` of the contract: an entry with no limit is a mistake, not a default.
        .refine((l) => Object.values(l).some((v) => v !== undefined), { message: 'needs at least one of timeoutMs, attempts, budgetMs, onInvalid, onTruncated' }),
    )
    .default({}),
  effort: z.record(z.string(), z.enum(['low', 'medium', 'high', 'xhigh', 'max'])).default({}),
  maxTokensDefault: z.number().int().positive().default(MAX_TOKENS_DEFAULT),
  retry: z
    .strictObject({
      /** Retries after the first attempt on the same link. */
      attempts: z.number().int().min(0).default(2),
      baseMs: z.number().int().positive().default(500),
      /** The longest wait. A `retry-after` above it ends the link at once. */
      maxMs: z.number().int().positive().default(30_000),
    })
    .prefault({}),
  concurrency: z
    .strictObject({
      waitMs: z.number().int().positive().default(30_000),
      pollMs: z.number().int().positive().default(100),
    })
    .prefault({}),
  hold: z.array(z.string().min(1)).default([]),
  ledger: z
    .strictObject({
      enabled: z.boolean().default(true),
      retentionDays: z.number().int().positive().default(90),
      countCap: z.number().int().positive().default(COUNT_CAP),
    })
    .prefault({}),
  prices: z
    .strictObject({
      cacheMs: z.number().int().min(0).default(60_000),
      pageMax: z.number().int().positive().default(PRICE_PAGE_MAX),
      rates: z.array(rateConfig).default([]),
    })
    .prefault({}),
  /**
   * `dir`: the prompt folder (absolute, or relative to the project root). `dirs`: the folder of one
   * app by app name, which that app reads in place of `dir`. Boot checks every file of the folder of
   * its app against the format. `overrides`: read `llm_prompts` rows over the files.
   */
  prompts: z
    .strictObject({
      dir: z.string().min(1).optional(),
      dirs: z.record(z.string().min(1), z.string().min(1)).default({}),
      overrides: z.boolean().default(false),
      cacheMs: z.number().int().min(0).default(30_000),
    })
    .prefault({}),
});
export type LlmConfig = z.infer<typeof llmConfig>;
