// The event router of the status app: rules, mutes, dedupe and chats decide where each event
// goes, and the Bot API sends it.
import { type Db, withTx } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, type Logger, messageOf } from '@launchwrighthq/kernel';
import { type AlertRecord, DbAlertStore } from '../../services/alert-store.mts';
import type { OpsStatusConfig } from '../config.mts';
import type { EventRouting } from '../schema.mts';
import { chatTakes, inQuietHours, type StatusChat, type StatusChatStore, type StatusMuteStore, severityRank } from './chats.mts';
import { formatEvent, planChat, resolvedReply } from './deliver.mts';
import type { RouteResult, StatusEvent, StatusEventSink } from './event.mts';
import { NO_ROUTING, type StatusEventStore, type StoredEvent } from './events.mts';
import { applyRules, keyMatches } from './rules.mts';
import { type BotApiOptions, isMessageGone, isNotModified, TelegramBotApi } from './telegram.mts';

/** The prefix of the dedupe keys of the router in `ops_alert_log`. */
export const EVENT_DEDUPE_PREFIX = 'ops.status.event.';

export interface StatusRouterDeps {
  config: OpsStatusConfig;
  db: Db;
  events: StatusEventStore;
  chats: StatusChatStore;
  mutes: StatusMuteStore;
  /** Reads the bot token from the secrets store, only when a run has a message to send. */
  token: () => Promise<string>;
  log: Logger;
  clock: Clock;
  /** The Bot API transport and the 429 wait. Tests pass a fake Bot API. */
  api?: Omit<BotApiOptions, 'maxRetryWaitMs'>;
}

/** One chat that gets an event: a reply to `replyTo`, and an edit of the firing message. */
interface Target {
  chatId: string;
  replyTo?: number;
  edit?: { messageId: number; html: string };
}

/** What the transaction of one event decided, and what puts it back when no send works. */
interface Decision {
  id: string;
  event: StatusEvent;
  routing: EventRouting;
  targets: Target[];
  result: RouteResult;
  messages: Record<string, number>;
  /** The dedupe record before this event. */
  prev: AlertRecord | undefined;
  /** The firing rows that this resolved event closed. */
  closed: string[];
  /** The text of the message, when it is not `formatEvent` of the event: the reply to a resolved alert. */
  html?: string;
}

interface Item {
  decision: Decision;
  target: Target;
  event: StatusEvent;
  html?: string;
}

const isDecision = (d: Decision | RouteResult): d is Decision => 'targets' in d;
const dedupeKey = (key: string): string => `${EVENT_DEDUPE_PREFIX}${key}`;

/**
 * Routes status events. Each event is one transaction: it stores the row, applies the rules and
 * the mutes, claims the dedupe record of its key in `ops_alert_log` (a row lock, so a second
 * replica waits and then sees the claim) and picks the chats. The sends run after the commit.
 * An event that reaches none of its chats is undone, and the call throws `ops.status.deliver`,
 * so a retry sends it again.
 */
export class StatusRouter implements StatusEventSink {
  private home: Promise<unknown> | undefined;

  constructor(private readonly deps: StatusRouterDeps) {}

  async route(event: StatusEvent): Promise<RouteResult> {
    const [result] = await this.routeMany([event]);
    return result as RouteResult;
  }

  async routeMany(events: StatusEvent[]): Promise<RouteResult[]> {
    await this.ensureHome();
    const now = this.deps.clock.date();
    const decided: Array<Decision | RouteResult> = [];
    for (const event of events) decided.push(await this.decide(event, now));
    const decisions = decided.filter(isDecision);
    const failures: string[] = [];
    let sendError: unknown;
    if (decisions.some((d) => d.targets.length > 0)) {
      try {
        await this.send(decisions, failures);
      } catch (err) {
        sendError = err;
        failures.push(messageOf(err));
      }
    }
    await this.settle(decisions, failures, sendError);
    return decided.map((d) => (isDecision(d) ? d.result : d));
  }

  /** The home chat row exists before the first event of this process. */
  private ensureHome(): Promise<unknown> {
    this.home ??= this.deps.chats.ensureHome(this.deps.config.chatId).catch((err: unknown) => {
      this.home = undefined;
      throw err;
    });
    return this.home;
  }

  private async decide(input: StatusEvent, now: Date): Promise<Decision | RouteResult> {
    const { event, dropped } = applyRules(this.deps.config.rules, input);
    const { events, mutes, chats } = this.deps;
    return this.deps.db.transaction(async (tx) => {
      const routing: EventRouting = { ...NO_ROUTING, dropped, chats: [], quiet: [], folded: [] };
      const id = await events.insert(event, routing, { tx });
      if (id === undefined) {
        const existing = (await withTx(events, tx).idOfMail(event.mail?.messageId ?? '')) ?? '';
        return { eventId: existing, delivered: [], dropped: false, muted: false, held: false, duplicate: true };
      }
      const result: RouteResult = { eventId: id, delivered: [], dropped, muted: false, held: false, duplicate: false };
      const d: Decision = { id, event, routing, targets: [], result, messages: {}, prev: undefined, closed: [] };
      if (dropped) return d;
      const muted = (await withTx(mutes, tx).active(now)).some((m) => keyMatches(m.pattern, event.key));
      d.routing.muted = d.result.muted = muted;
      const list = await withTx(chats, tx).list();
      if (event.state === 'resolved') await this.resolve(d, list, tx, now);
      else if (!muted) await this.fire(d, list, tx, now);
      await events.setRouting(id, d.routing, { tx });
      return d;
    });
  }

  /** Claims the dedupe record of a firing event and picks its chats. */
  private async fire(d: Decision, chats: StatusChat[], tx: Db, now: Date): Promise<void> {
    const { alertWindowMs: window, timezone } = this.deps.config;
    const at = now.getTime();
    const severity = d.event.severity;
    const claim = await new DbAlertStore(tx).update(dedupeKey(d.event.key), (prev) => {
      if (prev && at - prev.at < window && severityRank(severity) <= severityRank(prev.severity)) {
        return { next: { ...prev, held: prev.held + 1 }, result: { held: true, prev } };
      }
      return { next: { at, severity, held: 0 }, result: { held: false, prev } };
    });
    d.prev = claim.prev;
    if (claim.held) {
      d.routing.held = d.result.held = true;
      return;
    }
    for (const chat of chats) {
      if (!chatTakes(chat, d.event)) continue;
      if (severity !== 'critical' && inQuietHours(chat, now, timezone)) {
        d.routing.quiet.push(chat.chatId);
        continue;
      }
      d.routing.chats.push(chat.chatId);
      d.targets.push({ chatId: chat.chatId });
    }
  }

  /**
   * Closes the open firing rows of the key and clears its dedupe record. The newest firing row
   * that went out gets a reply in each of its chats that is still on, with how long the fault
   * lasted, and an edit that keeps the alert text under a resolved head.
   */
  private async resolve(d: Decision, chats: StatusChat[], tx: Db, now: Date): Promise<void> {
    const { events } = this.deps;
    const open = await events.openFiring(d.event.key, { tx });
    d.closed = open.map((r) => r.id);
    await events.setResolved(d.closed, now, { tx });
    d.prev = await new DbAlertStore(tx).update(dedupeKey(d.event.key), (prev) => ({ next: undefined, result: prev }));
    // A firing row with chats and no message id is in its send: its sender answers it after the send.
    const inFlight = open.filter((r) => Object.keys(r.messages).length === 0 && r.routing.chats.length > 0).map((r) => r.id);
    if (inFlight.length > 0) d.routing.inFlight = inFlight;
    const source = open.find((r) => Object.keys(r.messages).length > 0);
    if (source === undefined) return;
    d.routing.resolves = source.id;
    if (d.routing.muted) return;
    d.html = resolvedReply(d.event, { since: source.createdAt, at: now });
    this.answer(d, source, chats, now);
  }

  /** Adds a reply to the message of `source` in each of its chats that is still on, and an edit to its resolved text. */
  private answer(d: Decision, source: StoredEvent, chats: StatusChat[], at: Date): void {
    const on = new Set(chats.filter((c) => c.state === 'on').map((c) => c.chatId));
    const html = formatEvent(source.event, { since: source.createdAt, at });
    for (const [chatId, messageId] of Object.entries(source.messages)) {
      if (!on.has(chatId)) continue;
      d.routing.chats.push(chatId);
      const folded = source.routing.folded?.includes(chatId) === true;
      d.targets.push({ chatId, replyTo: messageId, ...(folded ? {} : { edit: { messageId, html } }) });
    }
  }

  /**
   * Sends the resolved reply and the edit of a firing row that `closer` closed while its send ran.
   * Only the sender of the firing row gets here, so one replica sends them once. A failure is
   * logged: the firing event went out, so a retry would send it again.
   */
  private async answerLate(firing: StoredEvent, closer: StoredEvent): Promise<void> {
    if (closer.routing.muted) return;
    const d: Decision = {
      id: closer.id,
      event: closer.event,
      routing: { ...NO_ROUTING, chats: [], quiet: [], folded: [] },
      targets: [],
      result: { eventId: closer.id, delivered: [], dropped: false, muted: false, held: false, duplicate: false },
      messages: {},
      prev: undefined,
      closed: [],
      html: resolvedReply(closer.event, { since: firing.createdAt, at: closer.createdAt }),
    };
    this.answer(d, firing, await this.deps.chats.list(), closer.createdAt);
    if (d.targets.length === 0) return;
    const failures: string[] = [];
    try {
      await this.send([d], failures);
    } catch (err) {
      failures.push(messageOf(err));
    }
    await this.deps.events.addDelivered(closer.id, d.result.delivered, d.messages);
    if (failures.length > 0) this.deps.log.warn('ops.status.deliver.late', { failures, key: closer.event.key, eventId: closer.id });
  }

  /** Sends the messages of each chat: at most 10 alone, the rest folded. Collects each failure. */
  private async send(decisions: Decision[], failures: string[]): Promise<void> {
    const api = new TelegramBotApi(await this.deps.token(), { ...this.deps.api, maxRetryWaitMs: this.deps.config.maxRetryWaitMs });
    const byChat = new Map<string, Item[]>();
    for (const decision of decisions) {
      for (const target of decision.targets) {
        const items = byChat.get(target.chatId) ?? [];
        items.push({ decision, target, event: decision.event, ...(decision.html === undefined ? {} : { html: decision.html }) });
        byChat.set(target.chatId, items);
      }
    }
    for (const [chatId, items] of byChat) {
      for (const msg of planChat(items)) {
        let messageId: number;
        try {
          messageId = await api.sendMessage(chatId, msg.html, msg.folded ? undefined : msg.items[0]?.target.replyTo);
        } catch (err) {
          failures.push(`send to ${chatId}: ${messageOf(err)}`);
          continue;
        }
        for (const { decision } of msg.items) {
          decision.messages[chatId] = messageId;
          decision.result.delivered.push(chatId);
          if (msg.folded) decision.routing.folded.push(chatId);
        }
      }
      for (const { target } of items) await this.edit(api, chatId, target, failures);
    }
  }

  /** Edits the firing message to its resolved text. A message that is gone or already says so needs no edit. */
  private async edit(api: TelegramBotApi, chatId: string, target: Target, failures: string[]): Promise<void> {
    if (target.edit === undefined) return;
    try {
      await api.editMessageText(chatId, target.edit.messageId, target.edit.html);
    } catch (err) {
      if (isNotModified(err) || isMessageGone(err)) return;
      failures.push(`edit in ${chatId}: ${messageOf(err)}`);
    }
  }

  /**
   * Stores the message ids, undoes each event that reached none of its chats, and reports. A
   * firing event that a resolve closed during its send gets the resolved reply and edit now.
   */
  private async settle(decisions: Decision[], failures: string[], sendError: unknown): Promise<void> {
    const undone: string[] = [];
    for (const d of decisions) {
      if (d.targets.length === 0) continue;
      if (d.result.delivered.length === 0) {
        if (await this.undo(d)) undone.push(d.event.key);
      } else if (d.event.state === 'firing') {
        const late = await this.deps.events.deliveredFiring(d.id, d.routing, d.messages);
        if (late !== undefined) await this.answerLate(late.firing, late.closer);
      } else {
        await this.deps.events.delivered(d.id, d.routing, d.messages);
      }
    }
    if (failures.length > 0) this.deps.log.warn('ops.status.deliver', { failures, undone });
    if (undone.length === 0) return;
    throw new LaunchwrightError('ops.status.deliver', `status router: ${undone.length} event(s) reached no chat: ${failures.join('; ')}`, {
      ...(sendError === undefined ? {} : { cause: sendError }),
      context: { keys: undone, failures },
    });
  }

  /**
   * Deletes the row, puts the dedupe record back and opens the firing rows again. Gives false and
   * changes nothing for a firing row that a resolve closed during its send: the fault is over, so
   * no retry sends it.
   */
  private async undo(d: Decision): Promise<boolean> {
    return this.deps.db.transaction(async (tx) => {
      if (d.event.state === 'firing' && (await this.deps.events.closed(d.id, { tx }))) return false;
      await new DbAlertStore(tx).update(dedupeKey(d.event.key), () => ({ next: d.prev, result: undefined }));
      await this.deps.events.setResolved(d.closed, null, { tx });
      await this.deps.events.delete(d.id, { tx });
      return true;
    });
  }
}
