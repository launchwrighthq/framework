import { LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { type Alert, type AlertInput, type AlertSink, SEVERITIES, type Severity } from '../drivers/alerts/contract.mts';
import { type AlertRecord, type AlertStore, MemoryAlertStore } from './alert-store.mts';

export interface RelayOptions {
  /** A key that was delivered is held back for this long, unless its severity rises. */
  windowMs: number;
  now?: () => Date;
  /** Where the repeat state lives. Default: process memory. The provider gives the database store when the app has `db`. */
  store?: AlertStore;
}

/** What raise() did: delivered the alert, or held it back as one more suppressed raise. */
export interface RaiseResult {
  delivered: boolean;
  /** Delivered: the raises held back before it. Held back: the raises held back so far, this one included. */
  suppressed: number;
}

const rank = (s: Severity): number => SEVERITIES.indexOf(s);

type Claim = { deliver: true; prev: AlertRecord | undefined } | { deliver: false; held: number };

/**
 * The alert relay. raise() delivers through the sink at most once per key per window. A raise
 * inside the window is held back and counted, unless its severity is higher than the last one
 * delivered for that key. The next delivery of the key carries the count in `suppressed`.
 * clear() forgets a key, so the next raise of a recovered condition delivers at once. The state
 * lives in the store: with the database store, a restart and a second replica see the same
 * window.
 */
export class AlertRelay {
  private readonly now: () => Date;
  private readonly store: AlertStore;

  constructor(
    private readonly sink: () => AlertSink,
    private readonly opts: RelayOptions,
  ) {
    this.now = opts.now ?? systemClock.date;
    this.store = opts.store ?? new MemoryAlertStore();
  }

  /**
   * Delivers or holds back one alert. A bad key or severity throws `ops.alerts.input`. A failed
   * delivery rejects with `ops.alerts.deliver` and puts the old state back, so the next raise tries again.
   */
  async raise(input: AlertInput): Promise<RaiseResult> {
    if (!input.key || !SEVERITIES.includes(input.severity)) {
      throw new LaunchwrightError('ops.alerts.input', `an alert needs a key and a severity of ${SEVERITIES.join(', ')}`, {
        context: { key: input.key, severity: input.severity },
      });
    }
    const at = this.now();
    const claim = await this.store.update<Claim>(input.key, (prev) => {
      if (prev && at.getTime() - prev.at < this.opts.windowMs && rank(input.severity) <= rank(prev.severity)) {
        const held = prev.held + 1;
        return { next: { ...prev, held }, result: { deliver: false, held } };
      }
      return { next: { at: at.getTime(), severity: input.severity, held: 0 }, result: { deliver: true, prev } };
    });
    if (!claim.deliver) return { delivered: false, suppressed: claim.held };
    const alert: Alert = { key: input.key, severity: input.severity, message: input.message, at, suppressed: claim.prev?.held ?? 0 };
    const sink = this.sink();
    try {
      await sink.deliver(alert);
    } catch (cause) {
      await this.store.update(input.key, () => ({ next: claim.prev, result: undefined }));
      if (cause instanceof LaunchwrightError && cause.code === 'ops.alerts.deliver') throw cause;
      throw new LaunchwrightError('ops.alerts.deliver', `alert sink "${sink.name}" could not deliver ${input.key}`, {
        cause,
        context: { sink: sink.name, key: input.key },
      });
    }
    return { delivered: true, suppressed: alert.suppressed };
  }

  /**
   * Forgets a key: the condition is over. When the key has a delivered alert and the sink has
   * `resolve`, the sink gets the resolve. A failed resolve puts the record back and rejects with
   * `ops.alerts.deliver`, so the next clear tries again.
   */
  async clear(key: string): Promise<void> {
    const prev = await this.store.update<AlertRecord | undefined>(key, (record) => ({ next: undefined, result: record }));
    if (prev === undefined) return;
    const sink = this.sink();
    if (sink.resolve === undefined) return;
    try {
      await sink.resolve(key, this.now());
    } catch (cause) {
      await this.store.update(key, (record) => ({ next: record ?? prev, result: undefined }));
      if (cause instanceof LaunchwrightError && cause.code === 'ops.alerts.deliver') throw cause;
      throw new LaunchwrightError('ops.alerts.deliver', `alert sink "${sink.name}" could not resolve ${key}`, { cause, context: { sink: sink.name, key } });
    }
  }
}
