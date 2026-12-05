// The status app: one Telegram status message per chat, edited in place, and
// one alert message per state change.
import { LaunchwrightError, type Logger, messageOf, systemClock } from '@launchwrighthq/kernel';
import type { Severity } from '../../drivers/alerts/contract.mts';
import type { StatusMonitor, StatusResult } from '../../services/monitor.mts';
import type { AlertRelay } from '../../services/relay.mts';
import type { OpsStatusConfig } from '../config.mts';
import type { SupplierState } from '../schema.mts';
import { alertText, changeKey, changes, renderAlert, renderStatus, type StateChange, stateOf } from './message.mts';
import type { StatusRecord, StatusStore } from './store.mts';
import { type BotApiOptions, isMessageGone, isNotModified, TelegramBotApi } from './telegram.mts';

export interface StatusAppDeps {
  config: OpsStatusConfig;
  monitor: StatusMonitor;
  relay: AlertRelay;
  store: StatusStore;
  /** Reads the bot token from the secrets store at each run, so a rotated token needs no restart. */
  token: () => Promise<string>;
  log: Logger;
  /** The Bot API transport and the 429 wait. Tests pass a fake Bot API. */
  api?: Omit<BotApiOptions, 'maxRetryWaitMs'>;
  now?: () => Date;
}

/** What one run did. */
export interface StatusRun {
  /** The status message that the next run edits. */
  messageId: number;
  /** `posted` (first run), `edited`, `reposted` (the old message was gone) or `unchanged` (same text). */
  action: 'posted' | 'edited' | 'reposted' | 'unchanged';
  results: StatusResult[];
  /** The changes that sent an alert. */
  alerted: StateChange[];
  /** The changes held back, because the same alert went out inside `alertWindowMs`. */
  held: StateChange[];
}

const SEVERITY: Record<StateChange['to'], Severity> = { fail: 'critical', low: 'warning', ok: 'info' };

/**
 * The status app. run() probes the suppliers, posts the status message to the chat on the first
 * run and edits that message on each later run. When the message is gone, it posts a new one.
 * Each state change (a probe goes from ok to fail or back, a balance crosses its threshold) sends
 * one alert message and raises the alert through the `ops` alert relay, at most once per supplier
 * and state per `alertWindowMs`.
 */
export class StatusApp {
  private readonly now: () => Date;

  constructor(private readonly deps: StatusAppDeps) {
    this.now = deps.now ?? systemClock.date;
  }

  async run(): Promise<StatusRun> {
    const { config: cfg, monitor, store, log } = this.deps;
    const now = this.now();
    const api = new TelegramBotApi(await this.deps.token(), { ...this.deps.api, maxRetryWaitMs: cfg.maxRetryWaitMs });
    const results = await monitor.read(cfg.suppliers ?? monitor.names());
    const before: StatusRecord = (await store.load(cfg.chatId)) ?? { chatId: cfg.chatId, messageId: null, states: {}, alerts: {} };
    const states: Record<string, SupplierState> = Object.fromEntries(
      results.map((r) => [r.supplier, stateOf(r, cfg.thresholds[r.supplier], before.states[r.supplier])]),
    );
    const text = renderStatus(cfg.title, results, states, cfg.thresholds, now);

    let messageId: number;
    let action: StatusRun['action'];
    if (before.messageId === null) {
      messageId = await api.sendMessage(cfg.chatId, text);
      action = 'posted';
    } else {
      messageId = before.messageId;
      try {
        await api.editMessageText(cfg.chatId, messageId, text);
        action = 'edited';
      } catch (err) {
        if (isNotModified(err)) {
          action = 'unchanged';
        } else if (isMessageGone(err)) {
          messageId = await api.sendMessage(cfg.chatId, text);
          action = 'reposted';
        } else {
          throw err;
        }
      }
    }

    const window = cfg.alertWindowMs;
    const alerts = Object.fromEntries(Object.entries(before.alerts).filter(([, at]) => now.getTime() - at < window));
    const saved = { ...states };
    const alerted: StateChange[] = [];
    const held: StateChange[] = [];
    const failures: string[] = [];
    for (const change of changes(before.states, states)) {
      const key = changeKey(change);
      const last = alerts[key];
      if (last !== undefined && now.getTime() - last < window) {
        held.push(change);
        continue;
      }
      const threshold = cfg.thresholds[change.supplier];
      const alert = alertText(change, results.find((r) => r.supplier === change.supplier), threshold);
      try {
        await api.sendMessage(cfg.chatId, renderAlert(alert));
      } catch (err) {
        // Keeps the old state of this part, so the next run sees the change and tries again.
        const old = before.states[change.supplier] ?? { ok: true, low: false };
        const part = change.kind === 'probe' ? { ok: old.ok } : { low: old.low };
        saved[change.supplier] = { ...(saved[change.supplier] as SupplierState), ...part };
        failures.push(`${key}: ${messageOf(err)}`);
        continue;
      }
      alerts[key] = now.getTime();
      alerted.push(change);
      try {
        await this.deps.relay.raise({ key: `ops.status.change.${key}`, severity: SEVERITY[change.to], message: `${alert.mark} ${alert.text}` });
      } catch (err) {
        failures.push(`relay ${key}: ${messageOf(err)}`);
      }
    }

    await store.save({ chatId: cfg.chatId, messageId, states: saved, alerts });
    log.info('ops.status.run', {
      chatId: cfg.chatId,
      messageId,
      action,
      suppliers: results.length,
      failing: results.filter((r) => !r.ok).map((r) => r.supplier),
      alerted: alerted.map(changeKey),
      held: held.map(changeKey),
    });
    if (failures.length > 0) {
      throw new LaunchwrightError('ops.status.alert', `status app: ${failures.length} alert(s) not delivered: ${failures.join('; ')}`, {
        context: { chatId: cfg.chatId, failures },
      });
    }
    return { messageId, action, results, alerted, held };
  }
}
