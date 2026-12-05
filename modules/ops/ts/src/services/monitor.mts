import { type Clock, LaunchwrightError, messageOf, systemClock } from '@launchwrighthq/kernel';
import type { Severity } from '../drivers/alerts/contract.mts';
import type { Quota } from '../drivers/status/contract.mts';
import type { StatusManager } from './managers.mts';
import type { Money } from './money.mts';
import type { AlertRelay } from './relay.mts';

/** The reading of one supplier as the monitor reports it. */
export interface StatusResult {
  supplier: string;
  ok: boolean;
  balance?: Money;
  quota?: Quota;
  detail: string;
  /** The error code when the probe could not read the account, for example `ops.status.auth`. */
  error?: string;
  /** The alert relay delivered an alert for this result. */
  alerted: boolean;
  /** The alert could not be delivered: the message of that failure. */
  alertError?: string;
}

/** A probe error that means a person must act now: the key or the payment. Other errors may pass. */
const CRITICAL = new Set(['ops.status.auth', 'ops.status.billing']);


export interface MonitorOptions {
  /** The deadline of one probe. A probe that runs longer gives the error `ops.status.timeout`. */
  timeoutMs: number;
  /** The number of probes that run at the same time. */
  concurrency: number;
  clock: Clock;
}

/**
 * Settles with the probe, or rejects with `ops.status.timeout` after `ms`. The race makes the
 * deadline hold for a probe that hangs outside `fetch`. A late answer of a lost race is dropped.
 */
async function withDeadline<T>(work: Promise<T>, ms: number, clock: Clock, supplier: string): Promise<T> {
  const stop = new AbortController();
  const timer = clock.sleep(ms, stop.signal).then(() => {
    throw new LaunchwrightError('ops.status.timeout', `${supplier}: the probe gave no answer within ${ms} ms`, { context: { supplier, timeoutMs: ms } });
  });
  try {
    return await Promise.race([work, timer]);
  } finally {
    stop.abort();
  }
}

/**
 * The provider balance and health monitor. read() runs every configured probe, at most
 * `concurrency` at a time, each under the deadline `timeoutMs`. check() also raises alerts: a
 * reading that is not ok, or a probe that fails, raises an alert with key `ops.status.<name>`:
 * `critical` for a reading that is not ok or a rejected key or payment, `warning` for a supplier
 * that did not answer in time or sent a body the probe cannot read. A supplier that reads ok
 * again clears its key in the relay.
 */
export class StatusMonitor {
  constructor(
    private readonly probes: StatusManager,
    private readonly relay: AlertRelay,
    private readonly opts: MonitorOptions = { timeoutMs: 20_000, concurrency: 4, clock: systemClock },
  ) {}

  /** The names the monitor probes: every name under `ops.status.drivers` and every account name. */
  names(): string[] {
    return this.probes.configured();
  }

  /** Runs every probe and returns the results in the order of `names`. It raises no alert. */
  async read(names: string[] = this.names()): Promise<StatusResult[]> {
    const results: StatusResult[] = new Array<StatusResult>(names.length);
    let next = 0;
    const one = async (supplier: string): Promise<StatusResult> => {
      try {
        const work = Promise.resolve().then(() => this.probes.driver(supplier).probe());
        const r = await withDeadline(work, this.opts.timeoutMs, this.opts.clock, supplier);
        return { supplier, ...r, detail: r.detail ?? (r.ok ? 'ok' : 'needs attention'), alerted: false };
      } catch (e) {
        const code = e instanceof LaunchwrightError ? e.code : 'ops.status.error';
        return { supplier, ok: false, detail: messageOf(e), error: code, alerted: false };
      }
    };
    const worker = async (): Promise<void> => {
      while (next < names.length) {
        const i = next++;
        results[i] = await one(names[i] as string);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(this.opts.concurrency, names.length)) }, worker));
    return results;
  }

  async check(names: string[] = this.names()): Promise<StatusResult[]> {
    const results: StatusResult[] = [];
    for (const result of await this.read(names)) {
      const { supplier } = result;
      let severity: Severity | null = null;
      if (result.error !== undefined) severity = CRITICAL.has(result.error) ? 'critical' : 'warning';
      else if (!result.ok) severity = 'critical';
      const key = `ops.status.${supplier}`;
      if (severity === null) {
        await this.relay.clear(key);
      } else {
        try {
          result.alerted = (await this.relay.raise({ key, severity, message: `${supplier}: ${result.detail}` })).delivered;
        } catch (e) {
          result.alertError = messageOf(e);
        }
      }
      results.push(result);
    }
    return results;
  }
}
