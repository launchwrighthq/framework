// The request of a partner broadcast: an approval sends the campaign once, a second approval and a
// second run of the kind send nothing, the cap per UTC day holds, a withdrawal and a rejection give a
// draft back, and the scope says no once the partner turns broadcasts off or loses the bot.
import { APPROVAL_NOTICES, type RequestNotice } from '@launchwrighthq/approvals';
import { requests } from '@launchwrighthq/approvals/schema';
import { AUDIT } from '@launchwrighthq/audit';
import { DB } from '@launchwrighthq/db';
import { OUTBOX } from '@launchwrighthq/queue';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type PartnerRow, partnerBots } from '../../../src/schema.mts';
import { PARTNER_BROADCAST_REQUESTS, PARTNER_BROADCASTS } from '../../../src/services/broadcasts-setup.mts';
import { partnerScope } from '../../../src/services/broadcasts-rules.mts';
import { setBroadcastTerms } from '../../../src/services/broadcasts-terms.mts';
import { PARTNER_REQUEST_QUEUE } from '../../../src/services/payouts-setup.mts';
import { type BroadcastsApp, broadcastsApp, SYSTEM, TENANT } from '../../support/broadcasts.mts';

let t: BroadcastsApp;
let partner: PartnerRow;
let readers: string[];
let operator: string;
beforeEach(async () => {
  t = await broadcastsApp({ perDay: 2 });
  partner = await t.livePartner((await t.signUp('owner')).userId);
  readers = (await t.usersOf(partner, 2)).userIds;
  operator = (await t.signUp('operator')).userId;
  await t.grant(operator, ['approvals.review', 'approvals.read', 'partners.broadcasts']);
});
afterEach(async () => {
  await t.close();
});

const owner = () => ({ ...SYSTEM, userId: partner.ownerId, via: 'session' as const });
const reviewer = () => ({ userId: operator, tenantId: TENANT, via: 'session' as const });
const asked = async (body = 'Tonight') => {
  const row = await t.app.get(PARTNER_BROADCASTS).create(partner, { channel: 'telegram', body }, owner());
  return t.app.get(PARTNER_BROADCAST_REQUESTS).request(partner, row.id, owner());
};

describe('BroadcastRequests', () => {
  it('sends the campaign once when an operator approves the request', async () => {
    const row = await asked();
    const queue = t.app.get(PARTNER_REQUEST_QUEUE);
    await queue.review(row.requestId as string, 'approve', reviewer());
    await expect(queue.review(row.requestId as string, 'approve', reviewer())).rejects.toMatchObject({ code: 'approvals.transition.conflict' });
    const db = t.app.get(DB);
    await db.transaction((tx) => t.app.get(PARTNER_BROADCAST_REQUESTS).approve(tx, { partnerId: partner.id, broadcastId: row.id }, reviewer()));
    expect((await t.app.get(PARTNER_BROADCASTS).get(partner, row.id)).state).toBe('approved');
    expect(t.campaigns.sends.map((s) => [s.id, s.userIds])).toEqual([[row.campaignId, [...readers].sort()]]);
  });

  it('refuses a request over the daily cap and counts a withdrawn one', async () => {
    const first = await asked('One');
    await t.app.get(PARTNER_BROADCAST_REQUESTS).cancel(partner, first.id, owner());
    await asked('Two');
    const third = await t.app.get(PARTNER_BROADCASTS).create(partner, { channel: 'telegram', body: 'Three' }, owner());
    await expect(t.app.get(PARTNER_BROADCAST_REQUESTS).request(partner, third.id, owner())).rejects.toMatchObject({ status: 409, code: 'partners.broadcast.cap' });
  });

  it('frees a place under the cap when a request is rejected', async () => {
    const one = await asked('One');
    await asked('Two');
    await t.app.get(PARTNER_REQUEST_QUEUE).review(one.requestId as string, 'reject', reviewer(), 'Too loud');
    expect(await t.app.get(PARTNER_BROADCAST_REQUESTS).quota(partner)).toEqual({ perDay: 2, used: 1 });
  });

  it('takes the cap of the partner row before the default, and 0 stops requests', async () => {
    const audit = () => t.app.get(AUDIT);
    const closed = await setBroadcastTerms(t.db, { audit }, partner, { perDay: 0 }, SYSTEM);
    const row = await t.app.get(PARTNER_BROADCASTS).create(closed, { channel: 'telegram', body: 'One' }, owner());
    await expect(t.app.get(PARTNER_BROADCAST_REQUESTS).request(closed, row.id, owner())).rejects.toMatchObject({ code: 'partners.broadcast.cap' });
  });

  it('gives a draft back on a withdrawal and on a change after a rejection', async () => {
    const row = await asked();
    const withdrawn = await t.app.get(PARTNER_BROADCAST_REQUESTS).cancel(partner, row.id, owner());
    expect(withdrawn.state).toBe('draft');
    const again = await t.app.get(PARTNER_BROADCAST_REQUESTS).request(partner, row.id, owner());
    await t.app.get(PARTNER_REQUEST_QUEUE).review(again.requestId as string, 'reject', reviewer(), 'Too loud');
    const rejected = await t.app.get(PARTNER_BROADCASTS).get(partner, row.id);
    expect([rejected.state, rejected.reason]).toEqual(['rejected', 'Too loud']);
    const changed = await t.app.get(PARTNER_BROADCASTS).update(partner, row.id, { channel: 'telegram', body: 'Calmer' }, owner());
    expect([changed.state, changed.reason]).toEqual(['draft', null]);
    expect(t.campaigns.sends).toEqual([]);
  });

  it('refuses a request whose audience holds nobody', async () => {
    const row = await t.app.get(PARTNER_BROADCASTS).create(partner, { channel: 'telegram', body: 'Hi', criteria: { locales: ['xx'] } }, owner());
    await expect(t.app.get(PARTNER_BROADCAST_REQUESTS).request(partner, row.id, owner())).rejects.toMatchObject({ status: 409, code: 'partners.broadcast.empty' });
    expect(await t.db.select().from(requests)).toEqual([]);
  });
});

describe('partnerScope.live', () => {
  it('says no once the partner turns broadcasts off or loses the bot', async () => {
    const bot = await t.botOf(partner, readers);
    const live = (value: Record<string, unknown>) => partnerScope.live(partnerScope.schema.parse(value), { db: t.db, tenantId: TENANT });
    expect(await live({ partnerId: partner.id, bot: bot.id })).toBe(true);
    await t.db.update(partnerBots).set({ state: 'suspended' }).where(eq(partnerBots.id, bot.id));
    expect(await live({ partnerId: partner.id, bot: bot.id })).toBe(false);
    await setBroadcastTerms(t.db, { audit: () => t.app.get(AUDIT) }, partner, { on: false }, SYSTEM);
    expect(await live({ partnerId: partner.id })).toBe(false);
  });
});

describe('the staff notice of a broadcast request', () => {
  it('sends one notice to each holder of the operator leaf when a partner files a request', async () => {
    const notices: RequestNotice[] = [];
    t.app.get(APPROVAL_NOTICES).use({ name: 'notify', send: async (n) => (notices.push(n), true) });
    const row = await asked();
    // The outbox relay runs the handler of `approvals.request_created` after the commit.
    await t.app.get(OUTBOX).relay();
    expect(notices.map((n) => [n.requestId, n.kind, n.userId, n.orgId])).toEqual([[row.requestId, 'partners.broadcast', operator, partner.id]]);
    const [stored] = await t.db.select({ sent: requests.noticesSent }).from(requests).where(eq(requests.id, row.requestId as string));
    expect(stored?.sent).toEqual([operator]);
  });
});
