// The managed bot manager over the fake Bot API: a creation in Telegram to an active lease, the
// pool and assign, an owner outside the allowed set, the end of a lease and the send path.
import { randomBytes } from 'node:crypto';
import { type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { BaseDriver } from '@launchwrighthq/kernel';
import { SealedBox } from '@launchwrighthq/secrets';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VAULT_SPEC_VERSION, type TokenVault, type VaultBot } from '../../../../src/bots/drivers/vault/contract.mts';
import { SealedTokenVault } from '../../../../src/bots/drivers/vault/sealed.mts';
import { Activation, ownerOutside } from '../../../../src/bots/services/activation.mts';
import { LeaseStore } from '../../../../src/bots/services/leases.mts';
import { ManagedBotRegistry } from '../../../../src/bots/services/managed-hooks.mts';
import { ManagedBotManager } from '../../../../src/bots/services/manager.mts';
import { BotRegistry } from '../../../../src/bots/services/registry.mts';
import { Sender } from '../../../../src/engine/services/sender.mts';
import { webhookSecret } from '../../../../src/engine/services/transport.mts';
import { bots, LEASE_STEPS } from '../../../../src/schema.mts';
import { createTelegramTestDb, FAKE_API_URL, FakeBotApi, makeUpdate, TEST_USER } from '../../../../src/testing/index.mts';
import { BOT_B, MASTER } from '../../../support/harness.mts';
import { createdLease, managedStack, MINI_APP, OPERATOR, PARTNER_BOT, READER, sendCreation, VIP } from '../../../support/managed.mts';

let db: Db;

beforeEach(async () => {
  db = await createTelegramTestDb();
});

afterEach(async () => {
  await db.close();
});

describe('ManagedBotManager', () => {
  it('takes a bot created in Telegram to an active lease through every step', async () => {
    const s = managedStack(db, { commands: [VIP] });
    const lease = await createdLease(s);
    expect(lease).toMatchObject({ state: 'active', botId: PARTNER_BOT.id, linkRef: 'link-1', steps: { done: [...LEASE_STEPS], failed: null } });
    expect(s.log.activated).toEqual([lease.id]);
    expect(await s.h.registry.find(PARTNER_BOT.id)).toMatchObject({ kind: 'managed', username: PARTNER_BOT.username, active: true });
    expect(s.h.vault.tokens.get(PARTNER_BOT.id)).toBe(`${PARTNER_BOT.id}:MANAGED-${PARTNER_BOT.id}-token-abcdefghijklmnop`);
    // The adoption reads the token once and the token step once more; the same token is not stored again.
    expect(s.h.api.callsOf('getManagedBotToken')).toEqual([{ user_id: PARTNER_BOT.id }, { user_id: PARTNER_BOT.id }]);
    expect(s.h.api.callsOf('setWebhook')).toEqual([
      { url: `https://api.example.com/tg/bots/${PARTNER_BOT.id}`, secret_token: webhookSecret(MASTER, PARTNER_BOT.id), allowed_updates: ['callback_query', 'message', 'my_chat_member'] },
    ]);
    expect(s.h.api.callsOf('setMyName')).toEqual([{ name: 'Pod Bot' }]);
    expect(s.h.api.callsOf('setMyCommands')[0]).toMatchObject({ commands: [{ command: 'vip', description: 'cmd.vip' }] });
    expect(s.h.api.callsOf('setChatMenuButton')).toEqual([{ menu_button: { type: 'web_app', text: 'Open', web_app: { url: `${MINI_APP}?bot=${PARTNER_BOT.id}` } } }]);
  });

  it('runs no step again when an active lease is activated a second time', async () => {
    const s = managedStack(db);
    const lease = await createdLease(s);
    const calls = s.h.api.calls.length;
    expect(await s.manager.activate(lease.id)).toEqual({ outcome: 'not_attached', steps: lease.steps });
    expect(s.h.api.calls.length).toBe(calls);
    expect(s.log.links).toEqual([lease.id]);
  });

  it('refuses a bot whose creator may not own bots and writes no row', async () => {
    const s = managedStack(db);
    await sendCreation(s, { ...TEST_USER, id: 999 }, PARTNER_BOT);
    expect(await s.h.registry.find(PARTNER_BOT.id)).toBeUndefined();
    expect(s.h.api.callsOf('getManagedBotToken')).toEqual([]);
  });

  it('matches the only creating lease of the creator when no username matches', async () => {
    const s = managedStack(db);
    const lease = await s.manager.open({ tenantId: DEFAULT_TENANT_ID, ownerKind: 'partner', ownerId: 'p1', name: 'Pod Bot', suggestedUsername: 'other_name_bot' });
    await s.leases.markCreating(lease.id, OPERATOR);
    await sendCreation(s, TEST_USER, PARTNER_BOT);
    expect(await s.leases.get(lease.id)).toMatchObject({ state: 'active', botId: PARTNER_BOT.id });
  });

  it('keeps a bot that matches no lease in the pool, then assigns it to a waiting lease', async () => {
    const s = managedStack(db);
    await sendCreation(s, TEST_USER, PARTNER_BOT);
    expect(await s.manager.pool(DEFAULT_TENANT_ID)).toEqual([{ botId: PARTNER_BOT.id, username: PARTNER_BOT.username, ownerUserId: OPERATOR }]);
    const first = await s.manager.open({ tenantId: DEFAULT_TENANT_ID, ownerKind: 'partner', ownerId: 'p1', name: 'Pod Bot' });
    const second = await s.manager.open({ tenantId: DEFAULT_TENANT_ID, ownerKind: 'partner', ownerId: 'p2', name: 'Other Bot' });
    expect(await s.manager.assign(first.id, PARTNER_BOT.id)).toMatchObject({ outcome: 'assigned', activation: { outcome: 'ran', steps: { failed: null } } });
    expect(await s.leases.get(first.id)).toMatchObject({ state: 'active' });
    expect(await s.manager.pool(DEFAULT_TENANT_ID)).toEqual([]);
    expect(await s.manager.assign(second.id, PARTNER_BOT.id)).toEqual({ outcome: 'not_in_pool' });
    expect(await s.manager.assign(first.id, PARTNER_BOT.id)).toEqual({ outcome: 'not_waiting' });
  });

  it('suspends the lease when the bot passes to an account outside the allowed set', async () => {
    const s = managedStack(db);
    const lease = await createdLease(s);
    const stranger = { ...TEST_USER, id: 777 };
    await sendCreation(s, stranger, PARTNER_BOT);
    const suspended = await s.leases.get(lease.id);
    expect(suspended).toMatchObject({ state: 'attached', steps: { done: [], failed: { step: 'token', message: ownerOutside(777) } } });
    expect(s.log.suspended).toEqual([{ ids: [lease.id], reason: ownerOutside(777) }]);
    expect(await s.manager.activate(lease.id)).toMatchObject({ outcome: 'owner_outside' });
    s.allowed.add(777);
    expect(await s.manager.activate(lease.id)).toMatchObject({ outcome: 'ran', steps: { done: [...LEASE_STEPS], failed: null } });
    expect(s.log.links).toEqual([lease.id]);
  });

  it('suspends the leases of every bot that an account owns when the account leaves the allowed set', async () => {
    const s = managedStack(db);
    const lease = await createdLease(s);
    s.allowed.delete(OPERATOR);
    expect((await s.manager.suspendOwnedBy(DEFAULT_TENANT_ID, OPERATOR)).map((l) => l.id)).toEqual([lease.id]);
    expect(await s.leases.get(lease.id)).toMatchObject({ state: 'attached', steps: { failed: { step: 'token' } } });
    expect(await s.manager.activeLease(PARTNER_BOT.id)).toBeUndefined();
  });

  it('lets the Mini App of a bot sign in only while its lease of that tenant is active', async () => {
    const s = managedStack(db);
    const lease = await createdLease(s);
    expect(await s.manager.serves(DEFAULT_TENANT_ID, PARTNER_BOT.id)).toBe(true);
    expect(await s.manager.serves('00000000-0000-4000-8000-000000000001', PARTNER_BOT.id)).toBe(false);
    expect(await s.manager.serves(DEFAULT_TENANT_ID, PARTNER_BOT.id + 1)).toBe(false);
    await s.manager.end(lease.id);
    expect(await s.manager.serves(DEFAULT_TENANT_ID, PARTNER_BOT.id)).toBe(false);
  });

  it('ends a lease, clears the menu button and puts the bot back in the pool', async () => {
    const s = managedStack(db);
    const lease = await createdLease(s);
    expect(await s.manager.end(lease.id)).toBe(true);
    expect(s.h.api.callsOf('setChatMenuButton').at(-1)).toEqual({ menu_button: { type: 'default' } });
    expect(await s.leases.get(lease.id)).toMatchObject({ state: 'ended' });
    expect((await s.manager.pool(DEFAULT_TENANT_ID)).map((b) => b.botId)).toEqual([PARTNER_BOT.id]);
    expect(await s.manager.end(lease.id)).toBe(false);
  });

  it('sends through the bot of an active lease and refuses an ended lease', async () => {
    const s = managedStack(db);
    const lease = await createdLease(s);
    expect(await s.manager.deliver(lease.id, 'sendMessage', { chat_id: READER.id, text: 'news' })).toEqual({ status: 'ok', messageId: expect.any(Number), message: expect.objectContaining({ text: 'news' }) });
    expect(s.h.api.calls.filter((c) => c.method === 'sendMessage').map((c) => c.botId)).toEqual([PARTNER_BOT.id]);
    await s.manager.end(lease.id);
    expect(await s.manager.deliver(lease.id, 'sendMessage', { chat_id: READER.id, text: 'news' })).toEqual({ status: 'permanent', reason: 'lease_inactive' });
  });

  it('gives the creation link of a lease for the manager bot of its tenant', async () => {
    const s = managedStack(db);
    const lease = await s.manager.open({ tenantId: DEFAULT_TENANT_ID, ownerKind: 'partner', ownerId: 'p1', name: 'Pod Bot', suggestedUsername: PARTNER_BOT.username });
    expect(await s.manager.creationLink(lease)).toBe(`https://t.me/newbot/manager_bot/${PARTNER_BOT.username}?name=Pod%20Bot`);
  });
});

/** Config bot tokens from memory, every other token sealed in its `telegram_bots` row. */
class SplitVault extends BaseDriver implements TokenVault {
  constructor(
    private readonly config: Map<number, string>,
    private readonly sealed: SealedTokenVault,
  ) {
    super('split', VAULT_SPEC_VERSION, ['write']);
  }

  get(bot: VaultBot): Promise<string | undefined> {
    return this.config.has(bot.id) ? Promise.resolve(this.config.get(bot.id)) : this.sealed.get(bot);
  }

  store(bot: VaultBot, token: string): Promise<void> {
    return this.sealed.store(bot, token);
  }

  remove(bot: VaultBot): Promise<void> {
    return this.sealed.remove(bot);
  }
}

describe('ManagedBotManager with the sealed vault', () => {
  it('seals the token of an adopted bot in its row', async () => {
    const api = new FakeBotApi();
    const box = new SealedBox({ key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') });
    const vault = new SplitVault(new Map([[BOT_B.id, BOT_B.token]]), new SealedTokenVault(() => db, () => box));
    const registry = new BotRegistry({
      static: [{ name: BOT_B.name, id: BOT_B.id, username: 'manager_bot', transport: 'polling', manager: true }],
      vault: () => vault,
      db: () => db,
      api: { apiUrl: FAKE_API_URL, fetch: api.fetch },
    });
    const hooks = new ManagedBotRegistry();
    const leases = new LeaseStore(() => db);
    const noop = async () => undefined;
    const activation = new Activation({ db: () => db, leases, registry, vault: () => vault, hooks, duties: { webhook: noop, profile: async () => [], commands: noop, menu: noop }, defaultProfile: () => ({}) });
    const manager = new ManagedBotManager({ db: () => db, registry, leases, activation, hooks, sender: new Sender({ gate: () => undefined as never }), vault: () => vault });
    const update = makeUpdate.managedBot(TEST_USER, PARTNER_BOT).managed_bot;
    expect(await manager.onManagedBot((await registry.get(BOT_B.id))!, update!)).toBe('pooled');
    const [row] = await db.select({ sealed: bots.tokenSealed }).from(bots).where(eq(bots.botId, PARTNER_BOT.id));
    expect(row?.sealed).toEqual(expect.any(String));
    expect(row?.sealed).not.toContain('MANAGED');
    expect(await registry.token({ id: PARTNER_BOT.id, name: PARTNER_BOT.username })).toBe(`${PARTNER_BOT.id}:MANAGED-${PARTNER_BOT.id}-token-abcdefghijklmnop`);
  });
});
