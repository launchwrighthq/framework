// Roles in the database: the provider reads the rows on every update, and /grant and /revoke of the
// admin role change them.
import { type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import type { EventBus } from '@launchwrighthq/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DbRoleProvider, rolesFeature } from '../../../src/services/roles.mts';
import { BotUserStore } from '../../../src/services/users.mts';
import { createTelegramTestDb, makeUpdate, TEST_USER } from '../../../src/testing/index.mts';
import { ADMIN_ID, BOT_A, harness } from '../../support/harness.mts';

const OTHER = 4242;

let db: Db;
let provider: DbRoleProvider;

beforeEach(async () => {
  db = await createTelegramTestDb();
  provider = new DbRoleProvider(() => db, { defaultRoles: ['user'], roles: { superadmin: [ADMIN_ID] }, permissions: { operator: ['orders.read'] } }, async () => DEFAULT_TENANT_ID);
});

afterEach(async () => {
  await db.close();
});

describe('DbRoleProvider', () => {
  it('gives a granted role and its permissions on the next resolve', async () => {
    await provider.grant(DEFAULT_TENANT_ID, OTHER, 'operator', ADMIN_ID);
    expect(await provider.resolve(BOT_A.id, OTHER)).toEqual({ roles: ['user', 'operator'], permissions: ['orders.read'] });
  });

  it('drops a revoked role on the next resolve', async () => {
    await provider.grant(DEFAULT_TENANT_ID, OTHER, 'operator', ADMIN_ID);
    expect(await provider.revoke(DEFAULT_TENANT_ID, OTHER, 'operator')).toBe(true);
    expect((await provider.resolve(BOT_A.id, OTHER)).roles).toEqual(['user']);
  });

  it('emits an event for each grant and revoke that changes a row', async () => {
    const seen: Array<[string, unknown]> = [];
    const events: Pick<EventBus, 'emit'> = { emit: async (e, payload) => void seen.push([e.name, payload]) };
    const withEvents = new DbRoleProvider(() => db, { defaultRoles: [], roles: {}, permissions: {} }, async () => DEFAULT_TENANT_ID, () => events);
    await withEvents.grant(DEFAULT_TENANT_ID, OTHER, 'operator', ADMIN_ID);
    await withEvents.grant(DEFAULT_TENANT_ID, OTHER, 'operator', ADMIN_ID);
    await withEvents.revoke(DEFAULT_TENANT_ID, OTHER, 'operator');
    await withEvents.revoke(DEFAULT_TENANT_ID, OTHER, 'operator');
    expect(seen).toEqual([
      ['telegram.bot_role_granted', { tenantId: DEFAULT_TENANT_ID, tgUserId: OTHER, role: 'operator', grantedBy: ADMIN_ID }],
      ['telegram.bot_role_revoked', { tenantId: DEFAULT_TENANT_ID, tgUserId: OTHER, role: 'operator' }],
    ]);
  });

  it('lists the config seed and the granted users as privileged', async () => {
    await provider.grant(DEFAULT_TENANT_ID, OTHER, 'operator', null);
    expect(await provider.privileged(BOT_A.id)).toEqual([{ userId: OTHER }, { userId: ADMIN_ID }]);
  });
});

describe('rolesFeature', () => {
  function setup() {
    const users = new BotUserStore(() => db);
    const feature = rolesFeature({ provider: () => provider, users: () => users, adminRole: 'superadmin', grantable: ['operator'] });
    const h = harness({ db, features: [feature], roles: provider });
    return { h, users };
  }

  async function command(h: ReturnType<typeof setup>['h'], text: string, from = { ...TEST_USER, id: ADMIN_ID }) {
    const bot = (await h.registry.get(BOT_A.id))!;
    await h.runtime.process(bot, makeUpdate.message(text, { from, chat: { id: from.id, type: 'private' } }));
    return h.api.callsOf('sendMessage').at(-1) as { text: string } | undefined;
  }

  it('grants a role by user id for the admin role', async () => {
    const { h } = setup();
    expect((await command(h, `/grant ${OTHER} operator`))?.text).toBe(`Granted operator for ${OTHER}.`);
    expect((await provider.resolve(BOT_A.id, OTHER)).roles).toContain('operator');
  });

  it('grants a role by the username of a user who wrote to the bot', async () => {
    const { h, users } = setup();
    await users.record({ botId: BOT_A.id, tgUserId: OTHER, chatId: OTHER, username: 'Grace' });
    await command(h, '/grant @grace operator');
    expect((await provider.resolve(BOT_A.id, OTHER)).roles).toContain('operator');
  });

  it('refuses a role outside the grantable list', async () => {
    const { h } = setup();
    expect((await command(h, `/grant ${OTHER} superadmin`))?.text).toContain('cannot be given');
    expect((await provider.resolve(BOT_A.id, OTHER)).roles).toEqual(['user']);
  });

  it('treats /grant from a user without the admin role as an unknown command', async () => {
    const { h } = setup();
    await command(h, `/grant ${OTHER} operator`, { ...TEST_USER, id: OTHER });
    expect((await provider.resolve(BOT_A.id, OTHER)).roles).toEqual(['user']);
  });
});
