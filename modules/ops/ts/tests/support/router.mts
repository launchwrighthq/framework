import type { Db } from '@launchwrighthq/db';
import { jsonLogger } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/kernel/testing';
import {
  opsStatusConfig,
  type StatusEvent,
  StatusChatStore,
  StatusEventStore,
  StatusMuteStore,
  StatusRouter,
} from '../../src/status/index.mts';
import type { FetchLike } from '../../src/index.mts';
import { FakeBotApi } from './bot-api.mts';

export const HOME = '-1001000000001';
export const GROUP = '-1001000000002';
export const BOT_TOKEN = '7000000001:AAH-fake-token-0123456789abcdefXYZ';

/** One router on `db` with its stores, a fake Bot API and the log lines it wrote. */
export interface RouterRig {
  router: StatusRouter;
  bot: FakeBotApi;
  clock: FakeClock;
  events: StatusEventStore;
  chats: StatusChatStore;
  mutes: StatusMuteStore;
  lines: string[];
}

/** A router on `db`. `opsStatus` adds to the config `{ chatId: HOME, botToken }`. `fetch` wraps the transport of `bot`. */
export function routerRig(db: Db, opsStatus: Record<string, unknown> = {}, opts: { clock?: FakeClock; bot?: FakeBotApi; fetch?: FetchLike } = {}): RouterRig {
  const config = opsStatusConfig.parse({ chatId: HOME, botToken: { secret: 'TG_STATUS_TOKEN' }, ...opsStatus });
  const clock = opts.clock ?? fakeClock('2026-12-13T12:00:00Z');
  const bot = opts.bot ?? new FakeBotApi();
  const lines: string[] = [];
  const events = new StatusEventStore(db, clock);
  const chats = new StatusChatStore(db, clock);
  const mutes = new StatusMuteStore(db);
  const router = new StatusRouter({
    config,
    db,
    events,
    chats,
    mutes,
    token: async () => BOT_TOKEN,
    log: jsonLogger({ write: (l) => lines.push(l) }),
    clock,
    api: { fetch: opts.fetch ?? bot.fetch, sleep: async () => undefined },
  });
  return { router, bot, clock, events, chats, mutes, lines };
}

/** A firing event. `overrides` replaces any field. */
export function makeEvent(overrides: Partial<StatusEvent> = {}): StatusEvent {
  return { source: 'probe', key: 'probe.vast/main.balance', severity: 'warning', state: 'firing', title: 'vast: balance below 20', ...overrides };
}
