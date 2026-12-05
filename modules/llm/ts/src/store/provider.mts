import { CACHE } from '@launchwrighthq/cache';
import { DB } from '@launchwrighthq/db';
import { type App, CLOCK, CONFIG, type Container, type EventBus, EVENTS, LOGGER, provider } from '@launchwrighthq/kernel';
import { SECRETS } from '@launchwrighthq/secrets';
import { type LlmConfig, llmConfig } from '../config.mts';
import { checkLlm, llmManagerOf } from '../provider.mts';
import { ConcurrencyCap } from '../services/concurrency.mts';
import type { LlmManager } from '../services/manager.mts';
import { defaultAnswerCheck, defaultChainWalk, defaultFailover } from '../services/policies.mts';
import { LLM, LLM_ANSWER_CHECK, LLM_CHAIN_WALK, LLM_FAILOVER, LLM_LEDGER } from '../tokens.mts';
import { LEDGER_PURGE_CRON, LEDGER_PURGE_SCHEDULE, ledgerPurgeJob } from './jobs/ledger-purge.job.mts';
import { CallLog } from './services/calls.mts';
import { DbLedger } from './services/ledger.mts';
import { queuePeer } from './services/peers.mts';
import { PriceBook } from './services/prices.mts';
import { PromptOverrides } from './services/prompt-store.mts';
import { LLM_CALLS, LLM_PRICES, LLM_PROMPT_OVERRIDES } from './tokens.mts';

/** Builds the service from the container: keys from SECRETS, the cap on CACHE, the ledger, prices and overrides on DB. */
function build(c: Container): LlmManager {
  const cfg = c.get(CONFIG).section<LlmConfig>('llm');
  const clock = c.get(CLOCK);
  const log = c.get(LOGGER).child({ module: 'llm' });
  return llmManagerOf(c, {
    ...(c.has(SECRETS) ? { keys: (ref: string) => c.get(SECRETS).driver().get(ref) } : {}),
    ...(cfg.ledger.enabled ? { ledger: c.get(LLM_LEDGER) } : {}),
    prices: c.get(LLM_PRICES),
    ...(c.has(CACHE) ? { cap: new ConcurrencyCap(c.get(CACHE), { ...cfg.concurrency, log, now: () => clock.now(), sleep: (ms) => clock.sleep(ms) }) } : {}),
    ...(cfg.prompts.overrides ? { overrides: c.get(LLM_PROMPT_OVERRIDES) } : {}),
  });
}

/** The kernel event bus as the `events` option of a store, or no option in a container without one. */
function busOf(c: Container): { events?: EventBus } {
  return c.has(EVENTS) ? { events: c.get(EVENTS) } : {};
}

/** The schedule of job `llm.ledger.purge` per app, removed at the shutdown of that app. */
const unschedulePurge = new WeakMap<App, () => void>();

/**
 * Binds `LLM`, `LLM_LEDGER`, `LLM_PRICES`, `LLM_PROMPT_OVERRIDES`, `LLM_CALLS`, and the default
 * policies on `LLM_FAILOVER`, `LLM_ANSWER_CHECK` and `LLM_CHAIN_WALK`. `SECRETS` and
 * `CACHE` are optional: without SECRETS the service has no key reader, and a profile with a key
 * reference fails its call with `llm.keys.missing`. Boot checks every profile, chain and prompt
 * file, so a bad config fails with the key named, never at the first call. With the `queue`
 * module and the ledger on, boot schedules job `llm.ledger.purge` daily.
 */
export const llmProvider = provider({
  name: 'llm',
  requires: ['kernel', 'db'],
  config: { section: 'llm', schema: llmConfig },
  register(app) {
    const cfg = app.get(CONFIG).section<LlmConfig>('llm');
    app.singleton(LLM_LEDGER, (c) => new DbLedger(c.get(DB)));
    app.singleton(LLM_PRICES, (c) => new PriceBook(c.get(DB), { cacheMs: cfg.prices.cacheMs, ...busOf(c) }));
    app.singleton(LLM_PROMPT_OVERRIDES, (c) => new PromptOverrides(c.get(DB), { cacheMs: cfg.prompts.cacheMs, ...busOf(c) }));
    app.singleton(LLM_CALLS, (c) => new CallLog(c.get(DB), cfg.ledger.countCap));
    app.instance(LLM_FAILOVER, defaultFailover);
    app.instance(LLM_ANSWER_CHECK, defaultAnswerCheck);
    app.instance(LLM_CHAIN_WALK, defaultChainWalk);
    app.singleton(LLM, build);
  },
  async boot(app) {
    checkLlm(app, app.get(LLM));
    const queue = await queuePeer();
    if (queue === undefined || !app.has(queue.QUEUE) || !app.get(CONFIG).section<LlmConfig>('llm').ledger.enabled) return;
    unschedulePurge.set(app, queue.schedule(LEDGER_PURGE_SCHEDULE, LEDGER_PURGE_CRON, ledgerPurgeJob));
  },
  shutdown(app) {
    unschedulePurge.get(app)?.();
    unschedulePurge.delete(app);
  },
});
