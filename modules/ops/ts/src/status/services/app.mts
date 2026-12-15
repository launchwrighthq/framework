// The status app: one board message per chat, edited in place, and one event per level change of
// a probe, sent through the event router.
import { LaunchwrightError, type Logger, messageOf, systemClock } from '@launchwrighthq/kernel';
import type { ProbeFloors } from '../../services/levels.mts';
import type { StatusMonitor, StatusResult } from '../../services/monitor.mts';
import type { OpsStatusConfig } from '../config.mts';
import type { RouteResult, StatusEvent, StatusEventSink } from './event.mts';
import { type BoardRow, type BoardTarget, boardMark, renderStatus } from './message.mts';
import { nextState, type ProbeState, probeEvents, storedState } from './states.mts';
import type { StatusRecord, StatusStore } from './store.mts';
import { type BotApiOptions, isMessageGone, isNotModified, TelegramBotApi } from './telegram.mts';
import type { StatusTargetStore } from './uptime-store.mts';

export interface StatusAppDeps {
  config: OpsStatusConfig;
  monitor: StatusMonitor;
  /** Where the probe events go. The provider passes OPS_STATUS_ROUTER; a test passes a fake. */
  router: StatusEventSink;
  store: StatusStore;
  /** The uptime target rows of the Worker batches. Without it, the board has no uptime line. */
  targets?: Pick<StatusTargetStore, 'seenSince'>;
  /** Reads the bot token from the secrets store at each run, so a rotated token needs no restart. */
  token: () => Promise<string>;
  log: Logger;
  /** The Bot API transport and the 429 wait. Tests pass a fake Bot API. */
  api?: Omit<BotApiOptions, 'maxRetryWaitMs'>;
  now?: () => Date;
}

/** What one run did. */
export interface StatusRun {
  /** `posted` (first run), `edited`, `reposted` (the old message was gone), `unchanged` (same text), or `busy` (another run holds the claim). */
  action: 'posted' | 'edited' | 'reposted' | 'unchanged' | 'busy';
  /** The board message that the next run edits. Null when the run was `busy`. */
  messageId: number | null;
  /** The probes that ran: the ones whose interval passed, or every probe for a sweep. */
  results: StatusResult[];
  /** The events of the level changes, in probe order. */
  events: StatusEvent[];
  /** What the router did with each event. */
  routed: RouteResult[];
}

/** The claim key of a run in the `alerts` column of the home chat row. */
export const RUN_CLAIM = 'claim.run';
/** A run that stops without a release frees its claim after this time. */
export const RUN_CLAIM_MS = 600_000;
/** The board shows an uptime target whose last Worker batch is newer than this, so a target that left the Worker list drops off. */
export const TARGET_SEEN_MS = 86_400_000;

const BUSY: StatusRun = { action: 'busy', messageId: null, results: [], events: [], routed: [] };

/**
 * The status app. run() probes each account whose interval passed, edits the board in the home
 * chat (or posts it on the first run, or again when the message is gone), and sends one event
 * per level change through the router. sweep() does the same for every account now. One run at
 * a time holds a claim in the database, so two replicas never probe or send twice.
 */
export class StatusApp {
  private readonly now: () => Date;

  constructor(private readonly deps: StatusAppDeps) {
    this.now = deps.now ?? systemClock.date;
  }

  /** The scheduled run: probes the accounts whose interval passed. */
  run(): Promise<StatusRun> {
    return this.claimed(false);
  }

  /** Probes every account now, past its interval. A sweep while a run holds the claim is `busy`. */
  sweep(): Promise<StatusRun> {
    return this.claimed(true);
  }

  /** Posts the board from the last readings to `chatId` as a new message, and gives its id. */
  async board(chatId: string | number): Promise<number> {
    const { config: cfg, store } = this.deps;
    const states = this.statesOf(await store.load(cfg.chatId));
    const now = this.now();
    return (await this.api()).sendMessage(String(chatId), renderStatus(cfg.title, this.rows(states), now, await this.uptime(now)));
  }

  private async claimed(sweep: boolean): Promise<StatusRun> {
    const { config: cfg, store, log } = this.deps;
    const at = this.now().getTime();
    const until = at + RUN_CLAIM_MS;
    if (!(await store.claim(cfg.chatId, RUN_CLAIM, at, until))) {
      log.info('ops.status.busy', { chatId: cfg.chatId, sweep });
      return BUSY;
    }
    try {
      return await this.cycle(sweep);
    } finally {
      await store.release(cfg.chatId, RUN_CLAIM, until);
    }
  }

  private async cycle(sweep: boolean): Promise<StatusRun> {
    const { config: cfg, monitor, store, log } = this.deps;
    const now = this.now();
    const at = now.getTime();
    const before: StatusRecord = (await store.load(cfg.chatId)) ?? { chatId: cfg.chatId, messageId: null, states: {}, alerts: {} };
    const prev = this.statesOf(before);
    const names = this.names();
    const lastReadAt = Object.fromEntries(names.map((n) => [n, prev[n]?.lastReadAt]));
    const due = sweep ? names : monitor.due(names, lastReadAt, at);
    const results = due.length > 0 ? await monitor.read(due) : [];

    const next: Record<string, ProbeState> = {};
    for (const n of names) if (prev[n]) next[n] = prev[n];
    const events: StatusEvent[] = [];
    for (const r of results) {
      const floors = this.floors(r.supplier);
      const state = nextState(r, floors, prev[r.supplier], at);
      events.push(...probeEvents(r.supplier, prev[r.supplier], state, floors));
      next[r.supplier] = state;
    }

    const { messageId, action } = await this.publish(before.messageId, renderStatus(cfg.title, this.rows(next), now, await this.uptime(now)));
    const { routed, saved, failure } = await this.route(events, prev, next);
    const claims = Object.fromEntries(Object.entries(before.alerts).filter(([k]) => k.startsWith('claim.')));
    await store.save({ chatId: cfg.chatId, messageId, states: saved, alerts: claims });
    log.info('ops.status.run', {
      chatId: cfg.chatId,
      messageId,
      action,
      sweep,
      probed: results.map((r) => r.supplier),
      attention: names.filter((n) => boardMark(next[n]) !== 'OK'),
      events: events.map((e) => `${e.key} ${e.state} ${e.severity}`),
    });
    if (failure !== undefined) {
      throw new LaunchwrightError('ops.status.route', `status app: ${events.length} probe event(s) not routed: ${messageOf(failure)}`, {
        cause: failure,
        context: { chatId: cfg.chatId, keys: events.map((e) => e.key) },
      });
    }
    return { messageId, action, results, events, routed };
  }

  /**
   * Sends the events through the router. When the router fails, each probe with an event keeps
   * its earlier state, so the next run reads it again and sends the change again.
   */
  private async route(
    events: StatusEvent[],
    prev: Record<string, ProbeState | undefined>,
    next: Record<string, ProbeState>,
  ): Promise<{ routed: RouteResult[]; saved: Record<string, ProbeState>; failure?: unknown }> {
    if (events.length === 0) return { routed: [], saved: next };
    try {
      return { routed: await this.deps.router.routeMany(events), saved: next };
    } catch (failure) {
      const changed = new Set(events.map((e) => e.labels?.probe));
      const saved: Record<string, ProbeState> = {};
      for (const [name, state] of Object.entries(next)) {
        const kept = changed.has(name) ? prev[name] : state;
        if (kept !== undefined) saved[name] = kept;
      }
      return { routed: [], saved, failure };
    }
  }

  /** Edits the board message, or posts it when there is none or it is gone. */
  private async publish(messageId: number | null, text: string): Promise<{ messageId: number; action: StatusRun['action'] }> {
    const { chatId } = this.deps.config;
    const api = await this.api();
    if (messageId === null) return { messageId: await api.sendMessage(chatId, text), action: 'posted' };
    try {
      await api.editMessageText(chatId, messageId, text);
      return { messageId, action: 'edited' };
    } catch (err) {
      if (isNotModified(err)) return { messageId, action: 'unchanged' };
      if (isMessageGone(err)) return { messageId: await api.sendMessage(chatId, text), action: 'reposted' };
      throw err;
    }
  }

  private async api(): Promise<TelegramBotApi> {
    return new TelegramBotApi(await this.deps.token(), { ...this.deps.api, maxRetryWaitMs: this.deps.config.maxRetryWaitMs });
  }

  /** The uptime targets on the board: the rows that a Worker batch reached in the last `TARGET_SEEN_MS`. */
  private async uptime(now: Date): Promise<BoardTarget[]> {
    const rows = (await this.deps.targets?.seenSince(new Date(now.getTime() - TARGET_SEEN_MS))) ?? [];
    return rows.map((r) => ({ name: r.name, state: r.state }));
  }

  /** The probes on the board: `opsStatus.suppliers`, else every configured probe. */
  private names(): string[] {
    return this.deps.config.suppliers ?? this.deps.monitor.names();
  }

  /** The floors of a probe. `opsStatus.thresholds` gives `warnBelow` when the probe sets none. */
  private floors(name: string): ProbeFloors {
    const plan = this.deps.monitor.plan(name);
    const warnBelow = plan.warnBelow ?? this.deps.config.thresholds[name];
    return {
      ...(warnBelow === undefined ? {} : { warnBelow }),
      ...(plan.criticalBelow === undefined ? {} : { criticalBelow: plan.criticalBelow }),
      ownFloor: plan.ownFloor,
    };
  }

  private statesOf(record: StatusRecord | undefined): Record<string, ProbeState | undefined> {
    return Object.fromEntries(Object.entries(record?.states ?? {}).map(([n, s]) => [n, storedState(s)]));
  }

  private rows(states: Record<string, ProbeState | undefined>): BoardRow[] {
    return this.names().map((name) => ({ name, state: states[name], floors: this.floors(name) }));
  }
}
