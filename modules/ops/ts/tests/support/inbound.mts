import { DB, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { buildHonoApp, httpProvider } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, CLOCK, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/kernel/testing';
import { queueProvider } from '@launchwrighthq/queue';
import { inbound } from '@launchwrighthq/queue/schema';
import { secretsProvider } from '@launchwrighthq/secrets';
import { opsProvider } from '../../src/index.mts';
import { opsTables } from '../../src/schema.mts';
import { OPS_STATUS_ROUTER, opsStatusProvider, statusRouterFrom, statusTables } from '../../src/status/index.mts';
import { signLwHeader } from '../../src/status/services/edge-http.mts';
import { FakeBotApi } from './bot-api.mts';
import { BOT_TOKEN, HOME } from './router.mts';

export const EDGE_SECRET = 'test-edge-secret-0123456789abcdef';
export const AM_TOKEN = 'test-alertmanager-token-0123456789';

/** A booted status app with the inbound routes, a fake Bot API and a fake clock. */
export interface InboundRig {
  app: App;
  hono: ReturnType<typeof buildHonoApp>;
  bot: FakeBotApi;
  clock: FakeClock;
}

/** Boots the status app with `opsStatus` added to the home chat, the bot token, the edge secret and the Alertmanager token. */
export async function inboundApp(opsStatus: Record<string, unknown> = {}, apps: App[] = []): Promise<InboundRig> {
  const bot = new FakeBotApi();
  const clock = fakeClock('2026-12-13T12:00:00Z');
  const fakes = provider({
    name: 'test-fakes',
    requires: ['opsStatus'],
    register(a) {
      a.instance(CLOCK, clock);
      a.singleton(OPS_STATUS_ROUTER, (c) => statusRouterFrom(c, { api: { fetch: bot.fetch, sleep: async () => undefined } }));
    },
  });
  const app = createApp({
    providers: [httpProvider, fixedSizingProvider, dbProvider, queueProvider, secretsProvider, opsProvider, opsStatusProvider, fakes],
    config: {
      db: { driver: 'pglite' },
      queue: { default: 'fake' },
      secrets: { default: 'fake', drivers: { fake: { values: { TG_STATUS_TOKEN: BOT_TOKEN, STATUS_EDGE_SECRET: EDGE_SECRET, STATUS_ALERTMANAGER_TOKEN: AM_TOKEN } } } },
      ops: { alerts: { default: 'fake' } },
      opsStatus: {
        chatId: HOME,
        botToken: { secret: 'TG_STATUS_TOKEN' },
        edge: { secret: { secret: 'STATUS_EDGE_SECRET' } },
        alertmanager: { token: { secret: 'STATUS_ALERTMANAGER_TOKEN' } },
        discover: false,
        ...opsStatus,
      },
    },
    env: 'local',
    logger: jsonLogger({ write: () => undefined }),
  });
  apps.push(app);
  await app.boot();
  await createTables(app.get(DB), [...statusTables, ...opsTables, inbound]);
  return { app, hono: buildHonoApp(app, []), bot, clock };
}

/** A POST with a JSON body signed with `Lw-Signature` v2, as the status Worker sends it. */
export async function signedPost(body: unknown, clock: FakeClock, opts: { secret?: string; delivery?: string } = {}): Promise<RequestInit> {
  const text = JSON.stringify(body);
  const delivery = opts.delivery ?? `d-${clock.now()}-${text.length}`;
  const signature = await signLwHeader(opts.secret ?? EDGE_SECRET, Math.floor(clock.now() / 1000), delivery, text);
  return { method: 'POST', headers: { 'content-type': 'application/json', 'Lw-Signature': signature, 'Lw-Delivery': delivery }, body: text };
}

/** A POST of an Alertmanager notification with a bearer token. */
export function alertmanagerPost(body: unknown, token = AM_TOKEN): RequestInit {
  return { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) };
}
