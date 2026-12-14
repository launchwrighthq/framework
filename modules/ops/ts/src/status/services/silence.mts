// A watch on a sender that must post on a schedule: the status Worker (one uptime batch per
// minute) and the Alertmanager `Watchdog` alert. A gap longer than the limit raises a critical
// event, and the next receipt resolves it.
import type { Db } from '@launchwrighthq/db';
import type { Clock } from '@launchwrighthq/kernel';
import { type AlertRecord, DbAlertStore } from '../../services/alert-store.mts';
import type { StatusEvent, StatusEventSink } from './event.mts';

/** The prefix of the receipt records in `ops_alert_log`. */
export const SILENCE_PREFIX = 'ops.status.beat.';

/** What one watch watches, and the event of its silence. */
export interface SilenceSpec {
  /** The record name, for example `edge`. */
  name: string;
  source: string;
  /** The event key, for example `uptime.edge.silent`. */
  key: string;
  /** The title of the critical event. The body names the gap. */
  title: string;
  /** The title of the resolved event. */
  resolvedTitle: string;
}

export interface SilenceDeps {
  db: Db;
  router: StatusEventSink;
  clock: Clock;
  spec: SilenceSpec;
  /** The longest gap between two receipts, in ms. */
  silentMs: number;
}

// The record keeps the last receipt in `at`. Severity `critical` marks a silence that went out.
const quiet = (at: number): AlertRecord => ({ at, severity: 'info', held: 0 });

/**
 * One silence watch. The receipt time sits in `ops_alert_log` under `ops.status.beat.<name>`, and
 * each change locks that row, so two replicas agree. A routing failure puts the mark back, so the
 * next check or receipt sends the event again.
 */
export class SilenceWatch {
  private readonly store: DbAlertStore;
  private readonly recordKey: string;

  constructor(private readonly deps: SilenceDeps) {
    this.store = new DbAlertStore(deps.db);
    this.recordKey = `${SILENCE_PREFIX}${deps.spec.name}`;
  }

  /** Records a receipt. After a silence that went out, it routes the resolved event. Gives true then. */
  async beat(): Promise<boolean> {
    const at = this.deps.clock.now();
    const prev = await this.store.update(this.recordKey, (p) => ({ next: quiet(at), result: p }));
    if (prev?.severity !== 'critical') return false;
    await this.send(this.resolved(), () => this.store.update(this.recordKey, (p) => ({ next: p && { ...p, severity: 'critical' }, result: undefined })));
    return true;
  }

  /**
   * Checks the gap since the last receipt. The first check starts the clock, so a new install
   * alerts only after a full gap. Gives the critical event when it went out now.
   */
  async check(): Promise<StatusEvent | undefined> {
    const now = this.deps.clock.now();
    const silentMs = this.deps.silentMs;
    const raised = await this.store.update(this.recordKey, (p) => {
      if (p === undefined) return { next: quiet(now), result: undefined };
      if (p.severity === 'critical' || now - p.at < silentMs) return { next: p, result: undefined };
      return { next: { ...p, severity: 'critical' }, result: p.at };
    });
    if (raised === undefined) return undefined;
    const event = this.firing(now - raised);
    await this.send(event, () => this.store.update(this.recordKey, (p) => ({ next: p && p.at === raised ? quiet(raised) : p, result: undefined })));
    return event;
  }

  private async send(event: StatusEvent, undo: () => Promise<unknown>): Promise<void> {
    try {
      await this.deps.router.route(event);
    } catch (err) {
      await undo();
      throw err;
    }
  }

  private firing(gapMs: number): StatusEvent {
    const { spec } = this.deps;
    const minutes = Math.floor(gapMs / 60_000);
    return { source: spec.source, key: spec.key, severity: 'critical', state: 'firing', title: spec.title, body: `Nothing came for ${minutes} minutes.` };
  }

  private resolved(): StatusEvent {
    const { spec } = this.deps;
    return { source: spec.source, key: spec.key, severity: 'critical', state: 'resolved', title: spec.resolvedTitle };
  }
}

/** The watch of the status Worker: no uptime batch within `opsStatus.uptime.silentMs`. */
export const EDGE_SILENCE: SilenceSpec = {
  name: 'edge',
  source: 'uptime',
  key: 'uptime.edge.silent',
  title: 'The status Worker sent no uptime batch',
  resolvedTitle: 'The status Worker sends uptime batches again',
};

/** The watch of the monitoring stack: no `Watchdog` alert within `opsStatus.alertmanager.watchdogMs`. */
export const WATCHDOG_SILENCE: SilenceSpec = {
  name: 'watchdog',
  source: 'alertmanager',
  key: 'alertmanager.watchdog.silent',
  title: 'Alertmanager sent no Watchdog alert: the monitoring stack or its path to the status app is down',
  resolvedTitle: 'Alertmanager sends the Watchdog alert again',
};
