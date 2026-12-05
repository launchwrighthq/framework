// The tables of the llm module. `lw db schema` reads them from `@launchwrighthq/llm/schema`.
// The Python side writes the same `llm_calls` rows and reads the same prices and prompts.
import { col, table } from '@launchwrighthq/db';
import { index, integer, numeric, smallint, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

const tz = () => timestamp({ withTimezone: true, mode: 'date' });
const usd = () => numeric({ precision: 14, scale: 6 });

/**
 * The usage ledger: one row per attempt, failures included. Table key `llm.calls`, default name
 * `llm_calls`. Token columns are null when the provider gave no count. `cost_usd` is null when the
 * model has no price row. `status` is `ok` or `error`.
 */
export const llmCalls = table(
  'llm',
  'calls',
  {
    id: col.id(),
    startedAt: tz().notNull().defaultNow(),
    task: text().notNull(),
    modality: text().notNull().default('chat'),
    profile: text().notNull(),
    driver: text().notNull(),
    model: text().notNull(),
    /** 0 is the first link of the chain. */
    chainPosition: smallint().notNull().default(0),
    /** 1 is the first attempt on a link; a retry on the same link adds 1. */
    attempt: smallint().notNull().default(1),
    status: text().notNull(),
    inputTokens: integer(),
    outputTokens: integer(),
    cacheReadTokens: integer(),
    cacheWriteTokens: integer(),
    thinkingTokens: integer(),
    images: integer().notNull().default(0),
    requestChars: integer().notNull().default(0),
    responseChars: integer().notNull().default(0),
    audioMs: integer(),
    latencyMs: integer().notNull(),
    costUsd: numeric({ precision: 18, scale: 9 }),
    promptName: text(),
    /** The prompt_hash of the rendered prompt file: 12 hex characters. */
    promptHash: text(),
    tenantId: uuid(),
    actor: text(),
    jobId: text(),
    httpStatus: smallint(),
    errorKind: text(),
    error: text(),
    /** `end`, `tool_use`, `max_tokens`, `refusal` or `other`. Null for an attempt without an answer. */
    stopReason: text(),
  },
  (t) => [
    index().on(t.startedAt),
    index().on(t.task, t.startedAt),
    index().on(t.profile, t.startedAt),
    index().on(t.driver, t.model, t.startedAt),
    index().on(t.status, t.startedAt),
    index().on(t.promptName, t.startedAt),
  ],
);

/**
 * The price table: one rate of one driver and model from `effective_from`. The newest row at or
 * before a call prices it. Model `*` is the rate of every model of the driver without its own row.
 * Prices are USD. A column that is null does not bill: a token model has no image price.
 */
export const llmPrices = table(
  'llm',
  'prices',
  {
    id: col.id(),
    driver: text().notNull(),
    model: text().notNull(),
    effectiveFrom: tz().notNull().defaultNow(),
    inputUsdPerMtok: usd(),
    outputUsdPerMtok: usd(),
    /** Null: cache reads bill at the input rate. */
    cacheReadUsdPerMtok: usd(),
    /** Null: cache writes bill at the input rate. */
    cacheWriteUsdPerMtok: usd(),
    usdPerImage: usd(),
    /** Per 1,000 characters of text, for text-to-speech. */
    usdPerKchars: usd(),
    /** Per minute of audio, for speech-to-text. */
    usdPerMinute: usd(),
    source: text().notNull().default(''),
    createdAt: col.createdAt(),
  },
  (t) => [unique().on(t.driver, t.model, t.effectiveFrom)],
);

/**
 * Prompt overrides: one row per version of one file of the prompt folder (`chat/reply.prompt`,
 * `chat/tone.yaml`). The newest version of a path replaces the file on disk, and the prompt hash
 * covers the override text, so runs before and after an override group apart. The files stay the
 * source; this table is an optional layer for an operator edit without a deploy.
 */
export const llmPrompts = table(
  'llm',
  'prompts',
  {
    id: col.id(),
    path: text().notNull(),
    version: integer().notNull(),
    body: text().notNull(),
    createdAt: col.createdAt(),
  },
  (t) => [unique().on(t.path, t.version)],
);

/** Every table of the llm module. */
export const llmTables = [llmCalls, llmPrices, llmPrompts];
