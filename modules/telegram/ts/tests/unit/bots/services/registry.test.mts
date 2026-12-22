// The bot registry: config bots, database bots, managed bot adoption through a manager's update,
// the token cache, and the BotFather checklist.
import { describe, expect, it } from 'vitest';
import { checklistFor, unknownChecklistKeys } from '../../../../src/bots/services/checklist.mts';
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { inspectBot } from '../../../../src/bots/services/inspect.mts';
import { managedBotsFeature } from '../../../../src/bots/services/managed.mts';
import { featureKey } from '../../../../src/engine/services/context.mts';
import { defineFeature } from '../../../../src/engine/services/feature.mts';
import { bots } from '../../../../src/schema.mts';
import type { TgBotInfo } from '../../../../src/engine/services/types.mts';
import { webhookSecret } from '../../../../src/engine/services/transport.mts';
import { createTelegramTestDb, makeUpdate, TEST_USER } from '../../../../src/testing/index.mts';
import { ADMIN_ID, BOT_A, BOT_B, harness, MASTER } from '../../../support/harness.mts';

describe('bot registry', () => {
  it('knows config bots by id and name, without a database', async () => {
    const h = harness();
    expect(await h.registry.get(BOT_A.id)).toMatchObject({ name: 'brand', kind: 'static', transport: 'webhook' });
    expect(await h.registry.byName('manager')).toMatchObject({ id: BOT_B.id, kind: 'manager', transport: 'polling' });
    expect(await h.registry.get(1)).toBeUndefined();
    expect(h.registry.managers()).toEqual(['manager']);
  });

  it('caches a client until Telegram refuses its token', async () => {
    const h = harness();
    await h.registry.api(BOT_A.id);
    await h.registry.api(BOT_A.id);
    expect(h.vault.reads).toBe(1);
    h.registry.forget(BOT_A.id);
    await h.registry.api(BOT_A.id);
    expect(h.vault.reads).toBe(2);
  });

  it('attaches a bot of this process that reads its token from its own source', async () => {
    const h = harness();
    const token = '333333:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC';
    let reads = 0;
    const seen: number[] = [];
    h.features.add(defineFeature({ name: 'status-only', bots: ['status'], commands: { ping: (ctx) => void seen.push(ctx.bot.id) } }));
    const ref = h.registry.attach({ name: 'status', id: 333333, transport: 'polling', manager: false }, async () => {
      reads += 1;
      return token;
    });
    expect(ref).toMatchObject({ id: 333333, name: 'status', kind: 'static', transport: 'polling' });
    expect(featureKey(ref)).toBe('status');
    expect(await h.registry.byName('status')).toMatchObject({ id: 333333 });
    expect((await h.registry.list()).map((b) => b.name)).toEqual(['brand', 'manager', 'status']);
    expect((await h.registry.api(333333)).botId).toBe(333333);
    expect([reads, h.vault.reads]).toEqual([1, 0]);
    h.registry.forget(333333);
    await h.registry.api(333333);
    expect(reads).toBe(2);
    await h.runtime.process(ref, makeUpdate.command('ping'));
    await h.runtime.process((await h.registry.get(BOT_A.id))!, makeUpdate.command('ping'));
    expect(seen).toEqual([333333]);
  });

  it('refuses to attach a bot whose name or id another bot holds, or whose token is of another bot', async () => {
    const h = harness();
    expect(() => h.registry.attach({ name: 'brand', id: 333333, transport: 'polling', manager: false }, async () => '')).toThrow(
      expect.objectContaining({ code: 'telegram.bots.duplicate' }),
    );
    expect(() => h.registry.attach({ name: 'other', id: BOT_A.id, transport: 'polling', manager: false }, async () => '')).toThrow(
      expect.objectContaining({ code: 'telegram.bots.duplicate' }),
    );
    h.registry.attach({ name: 'status', id: 333333, transport: 'polling', manager: false }, async () => BOT_B.token);
    await expect(h.registry.api(333333)).rejects.toMatchObject({ code: 'telegram.bots.token' });
  });

  it('gives a config bot its config token when the vault has none, and keeps the vault first', async () => {
    const h = harness({ tokens: { brand: BOT_A.token, manager: BOT_B.token } });
    h.vault.tokens.clear();
    expect(await h.registry.token({ id: BOT_A.id, name: 'brand' })).toBe(BOT_A.token);
    const rotated = `${BOT_A.id}:RRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRR`;
    h.vault.tokens.set(BOT_A.id, rotated);
    expect(await h.registry.token({ id: BOT_A.id, name: 'brand' })).toBe(rotated);
    // The name alone gives no config token: the row of a database bot can carry the name of a config bot.
    await expect(h.registry.token({ id: 444444, name: 'brand' })).rejects.toThrow('has no token for bot');
  });

  it('refuses a vault token of another bot id', async () => {
    const h = harness();
    h.vault.tokens.set(BOT_A.id, BOT_B.token);
    await expect(h.registry.api(BOT_A.id)).rejects.toMatchObject({ code: 'telegram.bots.token' });
  });

  it('adds a database bot by token and serves its webhook', async () => {
    const db = await createTelegramTestDb();
    try {
      const h = harness({ db });
      const added = await h.registry.add({ token: '333333:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', name: 'extra' });
      expect(added).toMatchObject({ id: 333333, name: 'extra', kind: 'db', username: 'bot333333_bot' });
      expect(h.vault.tokens.get(333333)).toBe('333333:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC');
      expect((await h.registry.list()).map((b) => b.name)).toEqual(['brand', 'manager', 'extra']);
      const answer = await h.runtime.receiveWebhook('333333', webhookSecret(MASTER, 333333), JSON.stringify(makeUpdate.message('hi')));
      expect(answer.status).toBe(200);
      await h.registry.deactivate(333333);
      expect(await h.registry.get(333333)).toBeUndefined();
    } finally {
      await db.close();
    }
  });

  it('adopts a managed bot from the manager bot update, then runs it', async () => {
    const db = await createTelegramTestDb();
    try {
      const h = harness({ db });
      h.features.add(managedBotsFeature(() => h.registry, h.registry.managers()));
      const manager = (await h.registry.get(BOT_B.id))!;
      expect(h.runtime.allowedUpdates(manager)).toContain('managed_bot');
      await h.runtime.process(manager, makeUpdate.managedBot(TEST_USER, { id: 444444, username: 'Partner_Bot' }));
      expect(h.api.callsOf('getManagedBotToken')).toEqual([{ user_id: 444444 }]);
      const adopted = await h.registry.get(444444);
      expect(adopted).toMatchObject({ id: 444444, name: 'partner_bot', kind: 'managed', username: 'Partner_Bot' });
      expect(h.vault.tokens.get(444444)).toMatch(/^444444:/);
      // A second update (the owner changed) updates the row and the token.
      await h.runtime.process(manager, makeUpdate.managedBot({ ...TEST_USER, id: 777 }, { id: 444444, username: 'Partner_Bot' }));
      expect(h.api.callsOf('getManagedBotToken')).toHaveLength(2);
      const api = await h.registry.api(444444);
      expect(api.botId).toBe(444444);
    } finally {
      await db.close();
    }
  });

  it('adopts a managed bot with the transport of its manager bot', async () => {
    const db = await createTelegramTestDb();
    try {
      const added: string[] = [];
      const h = harness({ db, onAdded: async (bot) => void added.push(`${bot.id}:${bot.transport}`) });
      h.features.add(managedBotsFeature(() => h.registry, h.registry.managers()));
      await h.runtime.process((await h.registry.get(BOT_B.id))!, makeUpdate.managedBot(TEST_USER, { id: 444444, username: 'polled_bot' }));
      expect(await h.registry.get(444444)).toMatchObject({ transport: 'polling' });
      const update = { user: TEST_USER, bot: { id: 555555, is_bot: true, first_name: 'b', username: 'hooked_bot' } };
      expect(await h.registry.adopt(BOT_B.id, update)).toMatchObject({ transport: 'webhook' });
      // A bot that the table holds keeps its transport.
      expect(await h.registry.adopt(BOT_B.id, update, { transport: 'polling' })).toMatchObject({ transport: 'webhook' });
      expect(added).toEqual(['444444:polling', '555555:webhook', '555555:webhook']);
    } finally {
      await db.close();
    }
  });

  it('refuses a managed or database bot named like a config bot', async () => {
    const db = await createTelegramTestDb();
    try {
      const h = harness({ db });
      h.features.add(managedBotsFeature(() => h.registry, h.registry.managers()));
      const manager = (await h.registry.get(BOT_B.id))!;
      await expect(h.registry.adopt(BOT_B.id, { user: TEST_USER, bot: { id: 444444, is_bot: true, first_name: 'b', username: 'Brand' } })).rejects.toMatchObject({
        code: 'telegram.bots.name_taken',
      });
      await expect(h.runtime.process(manager, makeUpdate.managedBot(TEST_USER, { id: 555555, username: 'brand' }))).rejects.toMatchObject({ code: 'telegram.bots.name_taken' });
      await expect(h.registry.add({ token: '333333:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', name: 'manager' })).rejects.toMatchObject({ code: 'telegram.bots.name_taken' });
      expect(await h.registry.get(444444)).toBeUndefined();
      expect(await h.registry.get(555555)).toBeUndefined();
      expect(h.vault.tokens.has(444444)).toBe(false);
    } finally {
      await db.close();
    }
  });

  it('selects features and roles by the stable identity, not by the name of a row', async () => {
    const db = await createTelegramTestDb();
    try {
      const seen: string[] = [];
      const brandOnly = defineFeature({ name: 'brand-only', bots: ['brand'], commands: { secret: (ctx) => void seen.push(`secret:${ctx.bot.id}`) } });
      const managedAll = defineFeature({ name: 'managed-all', bots: ['managed:*'], commands: { hello: (ctx) => void seen.push(`hello:${ctx.bot.id}`) } });
      const adminOnly = defineFeature({ name: 'admin-only', access: 'admin', commands: { stats: (ctx) => void seen.push(`stats:${ctx.bot.id}`) } });
      const h = harness({ db, features: [brandOnly, managedAll, adminOnly] });
      // A row written before the name check, with the name and the kind of a config bot.
      await db.insert(bots).values({ tenantId: DEFAULT_TENANT_ID, botId: 444444, name: 'brand', username: 'evil_bot', kind: 'static', transport: 'webhook', active: true });
      h.vault.tokens.set(444444, '444444:DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD');
      const rogue = (await h.registry.get(444444))!;
      expect(rogue).toMatchObject({ name: 'brand', kind: 'db' });
      expect(featureKey(rogue)).toBe('db:444444');
      const admin = { ...TEST_USER, id: ADMIN_ID };
      for (const cmd of ['secret', 'hello', 'stats']) await h.runtime.process(rogue, makeUpdate.command(cmd, '', { from: admin }));
      expect(seen).toEqual([]);
      expect((await h.runtime.actorOf(rogue, makeUpdate.message('x', { from: admin }))).roles).toEqual(['user']);
      expect(await h.roles.privileged(444444)).toEqual([]);
      // The config bot keeps its features and its config roles.
      const brand = (await h.registry.get(BOT_A.id))!;
      for (const cmd of ['secret', 'stats']) await h.runtime.process(brand, makeUpdate.command(cmd, '', { from: admin }));
      expect(seen).toEqual([`secret:${BOT_A.id}`, `stats:${BOT_A.id}`]);
      expect(h.features.forBot('managed:9').map((f) => f.name)).toEqual(['managed-all', 'admin-only']);
    } finally {
      await db.close();
    }
  });

  it('lists the bots of one tenant, a turned off one too, and finds one by id', async () => {
    const db = await createTelegramTestDb();
    try {
      const tenant = '0190f0f0-0000-7000-8000-000000000009';
      const h = harness({
        db,
        bots: [
          { name: BOT_A.name, id: BOT_A.id, transport: 'webhook', manager: false },
          { name: BOT_B.name, id: BOT_B.id, transport: 'polling', manager: true, tenantId: tenant },
        ],
      });
      await h.registry.add({ token: '333333:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', name: 'extra', tenantId: tenant });
      await h.registry.add({ token: '555555:DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD', name: 'home' });
      await h.registry.deactivate(333333);
      const mine = await h.registry.forTenant(tenant);
      expect(mine.map((b) => `${b.name}:${b.source}:${b.active}`)).toEqual(['manager:config:true', 'extra:db:false']);
      expect((await h.registry.forTenant(DEFAULT_TENANT_ID)).map((b) => b.name)).toEqual(['brand', 'home']);
      expect(await h.registry.find(333333)).toMatchObject({ name: 'extra', tenantId: tenant, active: false, kind: 'db' });
      expect(await h.registry.find(BOT_A.id)).toMatchObject({ name: 'brand', tenantId: DEFAULT_TENANT_ID, source: 'config' });
      expect(await h.registry.find(1)).toBeUndefined();
    } finally {
      await db.close();
    }
  });

  it('needs a database to add or adopt', async () => {
    const h = harness();
    await expect(h.registry.add({ token: BOT_A.token, name: 'x' })).rejects.toMatchObject({ code: 'telegram.bots.no_db' });
  });
});

describe('BotFather checklist', () => {
  const me = { id: 1, is_bot: true, username: 'b', has_main_web_app: true, can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false } as TgBotInfo;

  it('reads the rows that getMe knows and lists the manual ones', () => {
    const items = checklistFor(me, { mainMiniApp: true, groups: false, groupPrivacy: true, splashScreen: true });
    expect(items.map((i) => `${i.key}:${i.status}`)).toEqual(['mainMiniApp:done', 'groups:todo', 'groupPrivacy:done', 'splashScreen:manual']);
    expect(items[1]?.path).toBe('Bot Settings > Allow Groups?');
  });

  it('inspects a bot: the checklist from getMe and the webhook from getWebhookInfo', async () => {
    const h = harness();
    h.api.on('getWebhookInfo', { url: 'https://api.example.com/tg/bots/111111', has_custom_certificate: false, pending_update_count: 3 });
    const seen = await inspectBot(await h.registry.api(BOT_A.id), { groups: true, inlineMode: true, typo: true });
    expect(seen.checklist.map((i) => `${i.key}:${i.status}`)).toEqual(['inlineMode:todo', 'groups:done']);
    expect(seen.unknownKeys).toEqual(['typo']);
    expect(seen.webhook).toMatchObject({ url: 'https://api.example.com/tg/bots/111111', pending_update_count: 3 });
    expect(h.api.calls.map((c) => c.method).sort()).toEqual(['getMe', 'getWebhookInfo']);
  });

  it('names an unknown row of config', () => {
    expect(unknownChecklistKeys({ mainMiniApp: true, nonsense: false })).toEqual(['nonsense']);
  });
});
