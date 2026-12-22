// The console endpoints of `telegram` through `consoleRoutes`: the route table, the leaves, tenant
// isolation, the writes with their audit rows, and the refusals with the module codes.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AUDIT } from '@launchwrighthq/audit';
import { cacheProvider } from '@launchwrighthq/cache';
import { bootConsoleTest, type ConsoleTest, json, T1, T2 } from '@launchwrighthq/console/testing';
import { i18nProvider } from '@launchwrighthq/i18n/server';
import { CONFIG } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { outboxDeliveries, outboxEvents, queueProvider } from '@launchwrighthq/queue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type BotDetailView, type BotView, telegramConsole } from '../../../src/console/index.mts';
import { TELEGRAM_VAULT, telegramProvider } from '../../../src/index.mts';
import { FAKE_API_URL, FakeBotApi, telegramTestTables } from '../../../src/testing/index.mts';
import { BOT_A, BOT_B, MASTER } from '../../support/harness.mts';
import { fakeApiProvider } from '../../support/fake-api.mts';

const NEW_TOKEN = '333333:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC';
const POLL_TOKEN = '444444:DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD';
const LEAVES = ['telegram.bots.read', 'telegram.bots.write'];
const OP = 'u-op';
const OP2 = { userId: 'u-op2', tenantId: T2 };

let t: ConsoleTest;
let fake: FakeBotApi;
let root: string;

beforeEach(async () => {
  fake = new FakeBotApi();
  root = await tmpDir();
  // The receipts lie in the project of the working folder.
  vi.spyOn(process, 'cwd').mockReturnValue(root);
  t = await bootConsoleTest({
    providers: [cacheProvider, queueProvider, i18nProvider, telegramProvider, fakeApiProvider(fake)],
    tables: [outboxEvents, outboxDeliveries, ...telegramTestTables],
    extensions: [telegramConsole],
    config: {
      queue: { default: 'fake' },
      i18n: { locales: ['en'] },
      telegram: {
        apiUrl: FAKE_API_URL,
        webhook: { secret: MASTER, baseUrl: 'https://api.example.com' },
        vault: { default: 'fake' },
        bots: {
          brand: { id: BOT_A.id, tenantId: T1, checklist: { groups: true, inlineMode: true, privacyLink: true }, setup: { privacyUrl: 'https://acme.example/privacy' } },
          manager: { id: BOT_B.id, tenantId: T2, transport: 'polling' },
        },
      },
    },
    async seed(app) {
      const vault = app.get(TELEGRAM_VAULT).driver();
      await vault.store?.({ id: BOT_A.id, name: 'brand' }, BOT_A.token);
      await vault.store?.({ id: BOT_B.id, name: 'manager' }, BOT_B.token);
    },
  });
  await t.grant(OP, LEAVES);
  await t.grant(OP2.userId, LEAVES, T2);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await t.close();
});

const read = async <T,>(res: Response, status = 200): Promise<T> => {
  expect({ status: res.status, body: await res.clone().text() }).toMatchObject({ status });
  return (await res.json()) as T;
};
const code = async (res: Response): Promise<string> => ((await res.json()) as { error: { code: string } }).error.code;
const auditRows = async () => (await t.app.get(AUDIT).query({ tenantId: T1, limit: 50 })).rows;

async function writeBrandReceipt(text: string): Promise<void> {
  const folder = join(root, 'infra/telegram', t.app.get(CONFIG).env ?? 'local');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'brand.json'), text);
}

describe('telegramConsole', () => {
  it('mounts each route with its id, method and path', () => {
    const table = Object.fromEntries(t.routes.routes.map((r) => [r.id, `${r.method} ${r.path}`]));
    expect(table).toMatchObject({
      'console.telegram.bots.list': 'GET /v1/console/bots',
      'console.telegram.bots.add': 'POST /v1/console/bots',
      'console.telegram.bots.get': 'GET /v1/console/bots/:id',
      'console.telegram.bots.disable': 'POST /v1/console/bots/:id/disable',
      'console.telegram.bots.menu-sync': 'POST /v1/console/bots/:id/menu-sync',
      'console.telegram.bots.webhook': 'POST /v1/console/bots/:id/webhook',
    });
  });

  it('gates each endpoint by its leaf, and answers 401 without an actor', async () => {
    const cases: Array<[string, string, RequestInit | undefined, string]> = [
      ['/bots', 'GET', undefined, 'telegram.bots.read'],
      [`/bots/${BOT_A.id}`, 'GET', undefined, 'telegram.bots.read'],
      ['/bots', 'POST', json('POST', { token: NEW_TOKEN, name: 'extra' }), 'telegram.bots.write'],
      [`/bots/${BOT_A.id}/menu-sync`, 'POST', json('POST', {}), 'telegram.bots.write'],
      [`/bots/${BOT_A.id}/webhook`, 'POST', json('POST', {}), 'telegram.bots.write'],
      [`/bots/333333/disable`, 'POST', json('POST', {}), 'telegram.bots.write'],
    ];
    for (const [path, method, init, leaf] of cases) {
      const user = `u-${leaf}`;
      expect((await t.call('u-nobody', `/v1/console${path}`, init ?? { method })).status, `${method} ${path}`).toBe(403);
      await t.grant(user, [leaf]);
      expect((await t.call(user, `/v1/console${path}`, init ?? { method })).status, `${method} ${path}`).toBeLessThan(300);
    }
    expect((await t.call(null, '/v1/console/bots')).status).toBe(401);
  });

  it('lists the bots of the actor tenant only, with no token', async () => {
    const page = await read<{ rows: BotView[]; total: number }>(await t.call(OP, '/v1/console/bots'));
    expect(page).toEqual({ total: 1, rows: [{ id: BOT_A.id, name: 'brand', username: null, kind: 'static', transport: 'webhook', source: 'config', state: 'active' }] });
    expect(JSON.stringify(page)).not.toContain('AAAA');
    const other = await read<{ rows: BotView[] }>(await t.call(OP2, '/v1/console/bots'));
    expect(other.rows.map((b) => b.name)).toEqual(['manager']);
    expect((await t.call(OP, `/v1/console/bots/${BOT_B.id}`)).status).toBe(404);
  });

  it('reads one bot with its checklist and webhook, and shows a Telegram refusal', async () => {
    fake.on('getWebhookInfo', { url: `https://api.example.com/tg/bots/${BOT_A.id}`, has_custom_certificate: false, pending_update_count: 2 });
    const bot = await read<BotDetailView>(await t.call(OP, `/v1/console/bots/${BOT_A.id}`));
    expect(bot).toMatchObject({ username: `bot${BOT_A.id}_bot`, remoteError: null, webhook: { ok: true, pendingUpdateCount: 2 } });
    expect(bot.checklist.map((c) => `${c.key}:${c.status}`)).toEqual(['inlineMode:todo', 'groups:done', 'privacyLink:manual']);
    fake.fail('getMe', { error_code: 401, description: 'Unauthorized' });
    const refused = await read<BotDetailView>(await t.call(OP, `/v1/console/bots/${BOT_A.id}`));
    expect(refused).toMatchObject({ state: 'active', webhook: null, checklist: [] });
    expect(refused.remoteError).toMatch(/Unauthorized/);
  });

  it('shows a step that the setup receipt proves as done', async () => {
    const steps = { 'privacy-link': { values: { url: 'https://acme.example/privacy' }, files: {}, at: '2026-01-02T03:04:05.000Z' } };
    await writeBrandReceipt(JSON.stringify({ bot: 'brand', username: `bot${BOT_A.id}_bot`, steps }));
    const bot = await read<BotDetailView>(await t.call(OP, `/v1/console/bots/${BOT_A.id}`));
    expect(bot.checklist.map((c) => `${c.key}:${c.status}`)).toEqual(['inlineMode:todo', 'groups:done', 'privacyLink:done']);
  });

  it.each([
    ['cut', '{"bot": "bra'],
    ['of another shape', '{"bot": 1}'],
  ])('shows the state of Telegram beside a receipt that is %s, and no path of the server', async (_what, text) => {
    await writeBrandReceipt(text);
    const bot = await read<BotDetailView>(await t.call(OP, `/v1/console/bots/${BOT_A.id}`));
    expect(bot).toMatchObject({ username: `bot${BOT_A.id}_bot`, webhook: { pendingUpdateCount: 0 } });
    expect(bot.checklist).toHaveLength(3);
    expect(bot.remoteError).toContain('brand.json');
    expect(bot.remoteError).not.toContain(root);
  });

  it('adds a bot, turns it off, and refuses a config bot or a bot of another tenant', async () => {
    const added = await read<BotView>(await t.call(OP, '/v1/console/bots', json('POST', { token: NEW_TOKEN, name: 'extra' })));
    expect(added).toMatchObject({ id: 333333, name: 'extra', source: 'db', state: 'active' });
    expect(JSON.stringify(added)).not.toContain('CCCC');
    const off = await read<BotView>(await t.call(OP, '/v1/console/bots/333333/disable', json('POST', {})));
    expect(off.state).toBe('disabled');
    expect((await read<{ rows: BotView[] }>(await t.call(OP, '/v1/console/bots'))).rows.map((b) => `${b.name}:${b.state}`)).toEqual(['brand:active', 'extra:disabled']);
    const rows = await auditRows();
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(['telegram.bots.add', 'telegram.bots.disable']));
    expect(JSON.stringify(rows)).not.toContain('CCCC');
    expect(rows.find((r) => r.action === 'telegram.bots.disable')).toMatchObject({ entityId: '333333', before: { state: 'active' }, after: { state: 'disabled' } });

    const config = await t.call(OP, `/v1/console/bots/${BOT_A.id}/disable`, json('POST', {}));
    expect(config.status).toBe(409);
    expect(await code(config)).toBe('telegram.bots.static');
    const taken = await t.call(OP2, '/v1/console/bots', json('POST', { token: NEW_TOKEN, name: 'steal' }));
    expect(taken.status).toBe(409);
    expect(await code(taken)).toBe('telegram.bots.taken');
    fake.fail('getMe', { error_code: 401, description: 'Unauthorized' });
    const bad = await t.call(OP, '/v1/console/bots', json('POST', { token: '555555:EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE', name: 'bad' }));
    expect(bad.status).toBe(400);
    expect(await code(bad)).toBe('telegram.api.unauthorized');
  });

  it('syncs the menu and sets the webhook, and refuses the webhook of a polling bot', async () => {
    const synced = await read<{ results: Array<{ scope: string; action: string }> }>(await t.call(OP, `/v1/console/bots/${BOT_A.id}/menu-sync`, json('POST', {})));
    expect(synced.results[0]).toMatchObject({ scope: 'default' });
    const hook = await read<{ url: string }>(await t.call(OP, `/v1/console/bots/${BOT_A.id}/webhook`, json('POST', { dropPendingUpdates: true })));
    expect(hook.url).toBe(`https://api.example.com/tg/bots/${BOT_A.id}`);
    expect(fake.callsOf('setWebhook')[0]).toMatchObject({ url: hook.url, drop_pending_updates: true });
    expect((await auditRows()).map((r) => r.action)).toEqual(expect.arrayContaining(['telegram.bots.menu-sync', 'telegram.bots.webhook-set']));

    await read(await t.call(OP, '/v1/console/bots', json('POST', { token: POLL_TOKEN, name: 'poller', transport: 'polling' })));
    const polling = await t.call(OP, '/v1/console/bots/444444/webhook', json('POST', {}));
    expect(polling.status).toBe(409);
    expect(await code(polling)).toBe('telegram.bots.polling');
  });
});
