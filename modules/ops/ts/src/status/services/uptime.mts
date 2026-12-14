// The uptime side of the status app: each Worker batch updates one row per target, a failed
// Worker result gets one own check from the app, and a change becomes an event.
import type { Db } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, type Logger, messageOf } from '@launchwrighthq/kernel';
import type { ProviderFetch } from '@launchwrighthq/kernel/fetch';
import type { OpsStatusConfig } from '../config.mts';
import { checkTarget } from './edge-uptime.mts';
import type { StatusEvent, StatusEventSink } from './event.mts';
import { EDGE_SILENCE, SilenceWatch } from './silence.mts';
import { nextTarget, type TargetCounts, targetEvents } from './uptime-state.mts';
import { StatusTargetStore } from './uptime-store.mts';
import type { UptimeBatch, UptimeResult } from './wire.mts';

export interface UptimeDeps {
  config: OpsStatusConfig;
  db: Db;
  router: StatusEventSink;
  clock: Clock;
  log: Logger;
  /** The fetch of the own checks. Default: the runtime fetch. */
  fetch?: ProviderFetch;
}

type Target = OpsStatusConfig['uptime']['targets'][number];

/** The default count of failed minutes in a row before a target is down. */
const CONFIRMATIONS = 2;

/**
 * A Worker result whose name `opsStatus.uptime.targets` lacks. The deploy of the Worker adds the
 * health URL of each deploy environment as `<app>-<env>`, which expects 200 and no body text.
 */
const deployTarget = (r: UptimeResult): Target => ({ name: r.name, url: r.url, expect: 200, confirmations: CONFIRMATIONS });

/** What one batch did. */
export interface UptimeTake {
  /** The targets whose row took this batch. A stale or unknown result changes no row. */
  targets: string[];
  events: StatusEvent[];
}

/** One target after the batch: the row before it and the events of its changes. */
interface Stepped {
  name: string;
  prev: TargetCounts;
  events: StatusEvent[];
}

/**
 * Takes the uptime batches of the status Worker. A target of `opsStatus.uptime.targets` keeps its
 * expected status, body text and confirmations; a deploy health target expects 200 and needs 2
 * failed minutes. Each batch also records the Worker receipt, so the silence check knows the
 * Worker is alive.
 */
export class StatusUptime {
  private readonly targets: StatusTargetStore;
  private readonly fetchFn: ProviderFetch;

  constructor(private readonly deps: UptimeDeps) {
    this.targets = new StatusTargetStore(deps.db);
    this.fetchFn = deps.fetch ?? ((url, init) => fetch(url, init));
  }

  /** The watch of the Worker batches. */
  silence(): SilenceWatch {
    const { db, router, clock, config } = this.deps;
    return new SilenceWatch({ db, router, clock, spec: EDGE_SILENCE, silentMs: config.uptime.silentMs });
  }

  /** Updates the target rows from one batch and routes the events. A routing failure puts the rows back and throws. */
  async take(batch: UptimeBatch): Promise<UptimeTake> {
    const [beat, stepped] = await Promise.allSettled([this.silence().beat(), this.stepAll(batch)]);
    if (stepped.status === 'rejected') throw stepped.reason;
    if (beat.status === 'rejected') throw beat.reason;
    const events = stepped.value.flatMap((s) => s.events);
    if (events.length > 0) {
      try {
        await this.deps.router.routeMany(events);
      } catch (err) {
        await this.restore(stepped.value.filter((s) => s.events.length > 0), new Date(batch.at));
        throw new LaunchwrightError('ops.status.uptime.route', `status uptime: ${events.length} event(s) not routed: ${messageOf(err)}`, {
          cause: err,
          context: { keys: events.map((e) => e.key) },
        });
      }
    }
    return { targets: stepped.value.map((s) => s.name), events };
  }

  private async stepAll(batch: UptimeBatch): Promise<Stepped[]> {
    const known = new Map(this.deps.config.uptime.targets.map((t) => [t.name, t]));
    const at = new Date(batch.at);
    const steps = batch.results.map((r) => this.stepOne(known.get(r.name) ?? deployTarget(r), r, at));
    return (await Promise.all(steps)).flatMap((s) => (s === undefined ? [] : [s]));
  }

  /** The own check of a failed Worker result, then the row change under its lock. */
  private async stepOne(target: Target, result: UptimeResult, at: Date): Promise<Stepped | undefined> {
    const own = result.ok ? undefined : await checkTarget(this.fetchFn, this.deps.clock, { name: target.name, url: target.url, expect: target.expect, ...(target.body === undefined ? {} : { body: target.body }) });
    const checkedAt = own === undefined ? undefined : this.deps.clock.date();
    let changes: ReturnType<typeof nextTarget>['changes'] = [];
    const prev = await this.targets.step(target.name, target.url, (p) => {
      if (p.lastBatchAt !== null && p.lastBatchAt.getTime() >= at.getTime()) return undefined;
      const minute = { at, edgeOk: result.ok, ...(own === undefined ? {} : { appOk: own.ok }), ...(checkedAt === undefined ? {} : { checkedAt }) };
      const step = nextTarget(p, minute, target.confirmations);
      changes = step.changes;
      return step.next;
    });
    if (prev === undefined) return undefined;
    const events = targetEvents({ name: target.name, url: target.url, edgeError: result.error, appError: own?.error }, changes);
    return { name: target.name, prev, events };
  }

  private async restore(stepped: Stepped[], at: Date): Promise<void> {
    for (const s of stepped) await this.targets.restore(s.name, s.prev, at);
  }
}
