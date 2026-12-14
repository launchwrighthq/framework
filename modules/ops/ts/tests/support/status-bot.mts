// A telegram runtime over the fake Bot API of the telegram module, with the status bot attached
// and its feature added, as the status bot provider does in an app.
import type { Db } from '@launchwrighthq/db';
import { type FakeClock, fakeClock } from '@launchwrighthq/kernel/testing';
import {
  type BotRef,
  CallbackCodec,
  ConfigRoleProvider,
  DefaultAccessPolicy,
  FakeRateGate,
  FakeSessionStore,
  FakeStateStore,
  FeatureRegistry,
  MemoryInboundDedupe,
  PlainTranslator,
  Sender,
  TelegramRuntime,
  type TgUpdate,
  type TgUser,
} from '@launchwrighthq/telegram';
import { BotRegistry, FakeTokenVault } from '@launchwrighthq/telegram/bots';
import { FAKE_API_URL, FakeBotApi } from '@launchwrighthq/telegram/testing';
import {
  type ErrorLogs,
  opsStatusConfig,
  STATUS_BOT,
  type StatusBotFeature,
  StatusChatStore,
  StatusMuteStore,
  type StatusRun,
  statusBotFeature,
} from '../../src/status/index.mts';
import { GROUP, HOME } from './router.mts';

export const OWNER: TgUser = { id: 5001, is_bot: false, first_name: 'Grace' };
export const STRANGER: TgUser = { id: 5002, is_bot: false, first_name: 'Mallory' };
export const STATUS_BOT_TOKEN = '7100000001:StatusBotTokenAAAAAAAAAAAAAAAAAAAAAAA';
export const STATUS_BOT_ID = 7100000001;
const BOT_USER: TgUser = { id: STATUS_BOT_ID, is_bot: true, first_name: 'Status', username: 'status_test_bot' };

/** The board and the sweep of the status app. A sweep waits for `release` when `hold` is set. */
export class FakeStatusApp {
  readonly boards: string[] = [];
  sweeps = 0;
  hold = false;
  private running = false;
  private releaseRun: (() => void) | undefined;
  private startedRun: (() => void) | undefined;
  /** Resolves when a held sweep has started. */
  started: Promise<void> = new Promise((resolve) => {
    this.startedRun = resolve;
  });

  async board(chatId: string | number): Promise<number> {
    this.boards.push(String(chatId));
    return this.boards.length;
  }

  async sweep(): Promise<StatusRun> {
    if (this.running) return { action: 'busy', messageId: null, results: [], events: [], routed: [] };
    this.running = true;
    try {
      this.sweeps += 1;
      if (this.hold) {
        const released = new Promise<void>((resolve) => {
          this.releaseRun = resolve;
        });
        this.startedRun?.();
        await released;
      }
      return { action: 'edited', messageId: 1, results: [], events: [], routed: [] };
    } finally {
      this.running = false;
    }
  }

  release(): void {
    this.releaseRun?.();
  }
}

export interface StatusBotRig {
  api: FakeBotApi;
  runtime: TelegramRuntime;
  registry: BotRegistry;
  features: FeatureRegistry;
  bot: BotRef;
  chats: StatusChatStore;
  mutes: StatusMuteStore;
  status: FakeStatusApp;
  clock: FakeClock;
  /** What `/errors` reads. */
  logs: { current: ErrorLogs };
}

/** The runtime parts, with no bot and no feature. */
export function telegramParts(): Pick<StatusBotRig, 'api' | 'runtime' | 'registry' | 'features'> {
  const api = new FakeBotApi();
  const sessions = new FakeSessionStore();
  const gate = new FakeRateGate();
  const features = new FeatureRegistry();
  const registry = new BotRegistry({ static: [], vault: () => new FakeTokenVault(), api: { apiUrl: FAKE_API_URL, fetch: api.fetch } });
  const runtime = new TelegramRuntime({
    bots: registry,
    features,
    policy: new DefaultAccessPolicy(),
    roles: new ConfigRoleProvider({ defaultRoles: ['user'], roles: {}, permissions: {} }, []),
    sessions: () => sessions,
    state: () => new FakeStateStore(),
    sender: new Sender({ gate: () => gate, limits: { perChatPerSec: 1000, perBotPerSec: 1000, perGroupPerMin: 100_000 } }),
    codec: new CallbackCodec(() => sessions),
    translator: () => new PlainTranslator(),
    dedupe: () => new MemoryInboundDedupe(),
    webhook: { path: '/tg/bots' },
    sessionTtlMs: 3_600_000,
  });
  return { api, runtime, registry, features };
}

/** The status bot on `db` with the owners of `opsStatus`. */
export function statusBotRig(db: Db, opsStatus: Record<string, unknown> = { owners: [OWNER.id] }): StatusBotRig {
  const parts = telegramParts();
  const config = opsStatusConfig.parse({ chatId: HOME, botToken: { secret: 'TG_STATUS_TOKEN' }, ...opsStatus });
  const clock = fakeClock('2026-12-13T12:00:00Z');
  const chats = new StatusChatStore(db, clock);
  const mutes = new StatusMuteStore(db);
  const status = new FakeStatusApp();
  const logs: { current: ErrorLogs } = { current: 'no logs in this rig' };
  const bot = parts.registry.attach({ name: STATUS_BOT, id: STATUS_BOT_ID, transport: 'webhook', manager: false }, async () => STATUS_BOT_TOKEN);
  const feature: StatusBotFeature = statusBotFeature({ config, chats, mutes, status, logs: async () => logs.current, clock });
  parts.features.add(feature);
  return { ...parts, bot, chats, mutes, status, clock, logs };
}

let nextUpdate = 1;

/** A command from `from` in the chat `chat` (a group by default). */
export function command(text: string, from: TgUser, chat: string = GROUP): TgUpdate {
  const id = Number(chat);
  return {
    update_id: nextUpdate++,
    message: { message_id: nextUpdate + 1000, date: 1_700_000_000, chat: { id, type: id < 0 ? 'supergroup' : 'private', title: 'ops' }, from, text },
  };
}

/** A `my_chat_member` update: the bot has `status` in the chat now. */
export function membership(status: string, chat: string = GROUP): TgUpdate {
  return {
    update_id: nextUpdate++,
    my_chat_member: {
      chat: { id: Number(chat), type: 'supergroup', title: 'ops' },
      from: OWNER,
      date: 1_700_000_000,
      old_chat_member: { status: status === 'left' ? 'member' : 'left', user: BOT_USER },
      new_chat_member: { status, user: BOT_USER },
    },
  };
}

/** The texts that the status bot sent to `chat`. */
export function replies(rig: Pick<StatusBotRig, 'api'>, chat: string = GROUP): string[] {
  return rig.api
    .callsOf('sendMessage')
    .filter((c) => String(c.chat_id) === chat)
    .map((c) => String(c.text));
}
