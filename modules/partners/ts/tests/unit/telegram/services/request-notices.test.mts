// The telegram channel of the staff notice: the brand bot writes to each holder of the operator leaf
// of a partner request, in the chat that names the user or its Telegram identity, once per request.
import { APPROVAL_NOTICES, requests } from '@launchwrighthq/approvals';
import { identities } from '@launchwrighthq/auth';
import { createTables } from '@launchwrighthq/db/testing';
import { TELEGRAM_BOTS, TELEGRAM_SENDER } from '@launchwrighthq/telegram';
import { botUsers } from '@launchwrighthq/telegram/schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { telegramNoticeChannel } from '../../../../src/telegram/index.mts';
import { type PartnersApp, partnersApp, TENANT } from '../../../support/app.mts';

const BRAND = 7001;
const LINKED_TG = 5101;
const IDENTITY_TG = 5102;

let t: PartnersApp;
let sent: Array<{ chatId: number | string; text: string }>;
let linked: string;
let byIdentity: string;
let requester: string;

beforeEach(async () => {
  t = await partnersApp();
  await createTables(t.db, [botUsers]);
  sent = [];
  t.app.instance(TELEGRAM_BOTS, { byName: async (name: string) => (name === 'brand' ? { id: BRAND, name } : undefined), api: async () => ({}) } as never);
  t.app.instance(TELEGRAM_SENDER, { sendMessage: async (_api: unknown, chatId: number | string, text: string) => void sent.push({ chatId, text }) } as never);
  linked = (await t.signUp('staff-linked')).userId;
  byIdentity = (await t.signUp('staff-identity')).userId;
  requester = (await t.signUp('requester')).userId;
  for (const userId of [linked, byIdentity, requester]) await t.grant(userId, ['partners.settlement']);
  await t.db.insert(identities).values({ tenantId: TENANT, userId: byIdentity, provider: 'telegram', subject: String(IDENTITY_TG) });
  await t.db.insert(botUsers).values([
    { tenantId: TENANT, botId: BRAND, tgUserId: LINKED_TG, chatId: LINKED_TG, userId: linked },
    { tenantId: TENANT, botId: BRAND, tgUserId: IDENTITY_TG, chatId: IDENTITY_TG },
  ]);
  t.app.get(APPROVAL_NOTICES).use(telegramNoticeChannel(t.app));
});

afterEach(async () => {
  await t.close();
});

async function payoutRequest(): Promise<string> {
  const [row] = await t.db.insert(requests).values({ tenantId: TENANT, kind: 'partners.payout', payload: {}, requestedBy: requester, orgId: 'acme-org' }).returning({ id: requests.id });
  if (row === undefined) throw new Error('no request row');
  return row.id;
}

describe('telegramNoticeChannel', () => {
  it('writes to each holder through the brand bot once, and a replay writes nothing', async () => {
    const id = await payoutRequest();
    const created = { requestId: id, tenantId: TENANT, kind: 'partners.payout', requestedBy: requester };
    const first = await t.app.get(APPROVAL_NOTICES).send(created);
    const replay = await t.app.get(APPROVAL_NOTICES).send(created);
    expect([first.sort(), replay]).toEqual([[linked, byIdentity].sort(), []]);
    expect(sent.map((m) => m.chatId).sort()).toEqual([LINKED_TG, IDENTITY_TG]);
    expect(sent[0]?.text).toBe(`New request partners.payout of acme-org waits for review (request ${id}). Open Requests in the console.`);
  });

  it('records no holder who blocked the bot, so a later run can reach them', async () => {
    await t.db.update(botUsers).set({ blockedAt: new Date() });
    const id = await payoutRequest();
    expect(await t.app.get(APPROVAL_NOTICES).send({ requestId: id, tenantId: TENANT, kind: 'partners.payout', requestedBy: requester })).toEqual([]);
    expect(sent).toEqual([]);
  });
});
