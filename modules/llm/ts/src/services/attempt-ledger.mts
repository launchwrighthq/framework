// The ledger row of each attempt of the llm service, with its cost from the price sources.
import type { Logger } from '@launchwrighthq/kernel';
import type { LlmConfig } from '../config.mts';
import type { AttemptPlace, Outcome, RowBase } from './attempt-types.mts';
import { errorSummary, type LlmError } from './errors.mts';
import { KNOWN_RATES_DATE, knownRates } from './model-data.mts';
import type { LedgerRow, LedgerSink } from './ledger.mts';
import { costOf, type Metered, type Price, type PriceSource, staticPrices } from './prices.mts';

export interface AttemptLedgerDeps {
  ledger?: LedgerSink | undefined;
  prices?: PriceSource | undefined;
  log?: Logger | undefined;
  now: () => number;
}

export class AttemptLedger {
  private readonly configured: PriceSource;
  private readonly known = staticPrices(knownRates, `known ${KNOWN_RATES_DATE}`);
  /** The driver and model pairs with no price that this process logged: a log dedupe only. */
  private readonly unpriced = new Set<string>();

  constructor(
    config: LlmConfig,
    private readonly deps: AttemptLedgerDeps,
  ) {
    this.configured = staticPrices(config.prices.rates);
  }

  /** The rate of a call: the price table when bound, then `llm.prices.rates`, then `knownRates`. */
  private async priceFor(driver: string, model: string, at: Date): Promise<Price | undefined> {
    return (await this.deps.prices?.priceFor(driver, model, at)) ?? (await this.configured.priceFor(driver, model, at)) ?? (await this.known.priceFor(driver, model, at));
  }

  /**
   * The cost of an outcome, or null without one. A failed price lookup is logged and gives null.
   * A model with no price in any source logs one warning per process.
   */
  private async costOf(at: AttemptPlace, startedAt: Date, outcome: Outcome<unknown> | undefined): Promise<number | null> {
    let cost: number | null = null;
    if (!outcome) return cost;
    const metered: Metered = { usage: outcome.usage };
    try {
      const price = await this.priceFor(at.profile.driver, at.model, startedAt);
      if (price === undefined) this.warnUnpriced(at.profile.driver, at.model);
      cost = costOf(price, metered);
    } catch (e) {
      this.deps.log?.error('llm price lookup failed; the ledger row has no cost', { driver: at.profile.driver, model: at.model, error: errorSummary(e) });
    }
    return cost;
  }

  /** The `fake` driver has no price by design, so it logs nothing. */
  private warnUnpriced(driver: string, model: string): void {
    const key = `${driver}\n${model}`;
    if (driver === 'fake' || this.unpriced.has(key)) return;
    this.unpriced.add(key);
    this.deps.log?.warn('llm model has no price; its ledger rows have no cost', { driver, model });
  }

  /** Writes the row of one attempt. A failed write is logged; the answer stands. */
  async record(base: RowBase, at: AttemptPlace, started: number, outcome: Outcome<unknown> | undefined, err: LlmError | undefined): Promise<void> {
    if (!this.deps.ledger) return;
    const startedAt = new Date(started);
    const cost = await this.costOf(at, startedAt, outcome);
    const u = outcome?.usage ?? {};
    const row: LedgerRow = {
      startedAt,
      task: base.task,
      modality: 'chat',
      profile: at.profile.name,
      driver: at.profile.driver,
      model: outcome?.model ?? at.model,
      chainPosition: at.position,
      attempt: at.attempt,
      status: err ? 'error' : 'ok',
      inputTokens: u.inputTokens ?? null,
      outputTokens: u.outputTokens ?? null,
      cacheReadTokens: u.cacheReadTokens ?? null,
      cacheWriteTokens: u.cacheWriteTokens ?? null,
      thinkingTokens: u.thinkingTokens ?? null,
      images: 0,
      requestChars: base.requestChars,
      responseChars: outcome?.responseChars ?? 0,
      audioMs: null,
      latencyMs: Math.max(0, Math.round(this.deps.now() - started)),
      costUsd: cost,
      promptName: base.prompt?.name ?? null,
      promptHash: base.prompt?.hash ?? null,
      tenantId: base.opts.tenant ?? null,
      actor: base.opts.actor ?? null,
      jobId: base.opts.jobId ?? null,
      httpStatus: err?.status ?? null,
      errorKind: err?.kind ?? null,
      error: err ? errorSummary(err) : null,
      stopReason: outcome?.stopReason ?? null,
    };
    try {
      await this.deps.ledger.record(row);
    } catch (e) {
      this.deps.log?.error('llm ledger write failed', { task: row.task, profile: row.profile, model: row.model, status: row.status, error: errorSummary(e) });
    }
  }
}
