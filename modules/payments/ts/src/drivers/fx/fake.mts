import { BaseDriver, type Clock, systemClock, z } from '@launchwrighthq/kernel';
import { FX_BASE, findFxCurrency } from '../../services/fx-currencies.mts';
import { FX_SPEC_VERSION, fetchError, type FxQuote, type FxQuoted, type FxSource, fxDay, positiveDecimal } from './contract.mts';

/** A rate of the fake source: units per USD for fiat, USD per unit for crypto. */
const rate = z.string().refine(positiveDecimal, 'is not a positive decimal');

export const fakeFxConfig = z.strictObject({
  /** The rate of each currency on every day, by code. A code outside the fx list fails the parse. */
  rates: z
    .record(
      z.string().refine((code) => findFxCurrency(code) !== undefined && code !== FX_BASE, 'is not a code of the fx list'),
      rate,
    )
    .default({ EUR: '0.92', GBP: '0.78', JPY: '150', BTC: '50000', TON: '2.5' }),
});
export type FakeFxConfig = z.infer<typeof fakeFxConfig>;

/**
 * The fake fx source: one rate per currency for every day, from config or `set()`. Helpers for
 * tests: `set(code, value, day?)` sets a rate (on one day, or every day), `fail()` makes each call
 * fail until `recover()`, `hold()` stops the next `latest` call, and `calls` records each call.
 */
export class FakeFxSource extends BaseDriver implements FxSource {
  private readonly every = new Map<string, string>();
  private readonly onDay = new Map<string, string>();
  private failing = false;
  private held: { enter: () => void; gate: Promise<void> } | undefined;
  private readonly clock: Clock;
  readonly calls: Array<{ op: 'latest' | 'history'; currencies: string[]; from?: string; to?: string }> = [];

  constructor(cfg: Record<string, unknown> = {}, deps: { clock?: Clock } = {}) {
    super('fake', FX_SPEC_VERSION, ['history']);
    for (const [code, value] of Object.entries(fakeFxConfig.parse(cfg).rates)) this.every.set(code, value);
    this.clock = deps.clock ?? systemClock;
  }

  get currencies(): ReadonlySet<string> {
    return new Set([...this.every.keys(), ...[...this.onDay.keys()].map((k) => k.split(':')[0] as string)]);
  }

  /** Sets the rate of `code` on `day`, or on every day without one. */
  set(code: string, value: string, day?: string): void {
    if (day === undefined) this.every.set(code, value);
    else this.onDay.set(`${code}:${day}`, value);
  }

  fail(): void {
    this.failing = true;
  }

  recover(): void {
    this.failing = false;
  }

  /**
   * Makes the next `latest` call wait until `release()`. `entered` resolves when that call starts,
   * so a test can run a second caller while the first one is inside the source.
   */
  hold(): { entered: Promise<void>; release: () => void } {
    let enter: () => void = () => undefined;
    let release: () => void = () => undefined;
    const entered = new Promise<void>((resolve) => (enter = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    this.held = { enter, gate };
    return { entered, release };
  }

  async latest(currencies: readonly string[]): Promise<FxQuote[]> {
    this.calls.push({ op: 'latest', currencies: [...currencies] });
    const held = this.held;
    this.held = undefined;
    if (held) {
      held.enter();
      await held.gate;
    }
    if (this.failing) throw fetchError('fake', 'latest', undefined, 'fake failure');
    const today = fxDay(this.clock.date());
    return currencies.flatMap((code) => this.quote(code, today));
  }

  async history(currencies: readonly string[], from: string, to: string): Promise<FxQuote[]> {
    this.calls.push({ op: 'history', currencies: [...currencies], from, to });
    if (this.failing) throw fetchError('fake', 'history', undefined, 'fake failure');
    const out: FxQuote[] = [];
    for (let day = from; day <= to; day = nextDay(day)) out.push(...currencies.flatMap((code) => this.quote(code, day)));
    return out;
  }

  private quote(code: string, day: string): FxQuote[] {
    const value = this.onDay.get(`${code}:${day}`) ?? this.every.get(code);
    const currency = findFxCurrency(code);
    if (value === undefined || !currency) return [];
    const quoted: FxQuoted = currency.kind === 'crypto' ? 'usd_per_unit' : 'per_usd';
    return [{ currency: currency.code, day, value, quoted }];
  }
}

function nextDay(day: string): string {
  return fxDay(new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000));
}
