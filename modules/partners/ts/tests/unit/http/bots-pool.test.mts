// The operator Bots page: the list with leases and steps, the pool, and the steps of an operator
// (create in one step, cancel, assign, edit, delete).
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type PartnerRow, partnerBots } from '../../../src/schema.mts';
import { type BotsApp, botsApp, face, PARTNER_HOST } from '../../support/bots.mts';

const OPERATOR_TG = 777001;

let t: BotsApp;
let owner: string;
let partner: PartnerRow;
let token: string;

const op = (path: string, init: { json?: unknown; method?: string } = {}) => t.call(`/v1/console${path}`, { token, ...init });

async function requested(name = 'Night Stories', username = 'night_stories_bot'): Promise<string> {
  const res = await t.call('/v1/partner-console/bots', { host: PARTNER_HOST, jar: await t.session(owner), json: face(name, username) });
  return (await res.json()).id as string;
}

beforeEach(async () => {
  t = await botsApp();
  owner = (await t.signUp('owner')).userId;
  partner = await t.partner(owner);
  const operator = await t.signUp('operator');
  await t.grant(operator.userId, ['approvals.read', 'approvals.review', 'partners.bots', 'partners.read']);
  t.manager.telegramIds.set(operator.userId, OPERATOR_TG);
  token = operator.token;
});

afterEach(async () => {
  await t.close();
});

describe('POST /v1/console/partner-bots/:id/create', () => {
  it('approves the open request and gives the creation link in one step', async () => {
    const id = await requested();
    const res = await op(`/partner-bots/${id}/create`, { json: {} });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.link).toBe('https://t.me/newbot/brand_manager_bot/night_stories_bot?name=Night%20Stories');
    expect(body.review).toMatchObject({ bot: { state: 'approved' }, partner: { slug: 'acme' }, lease: { state: 'creating', creatingBy: String(OPERATOR_TG) } });
    // The bot request kind keeps its request open until the lease activates.
    const queue = await (await op('/partner-requests?state=all')).json();
    expect(queue.rows.map((r: { state: string; reviewedBy: string | null }) => [r.state, r.reviewedBy !== null])).toEqual([['pending', true]]);
  });

  it('refuses an operator who linked no Telegram account', async () => {
    const other = await t.signUp('other-operator');
    await t.grant(other.userId, ['approvals.read', 'approvals.review', 'partners.bots']);
    const res = await t.call(`/v1/console/partner-bots/${await requested()}/create`, { token: other.token, json: {} });
    expect([res.status, (await res.json()).error.code]).toEqual([409, 'partners.bot.no_telegram']);
  });
});

describe('POST /v1/console/partner-bots/:id/cancel', () => {
  it('sends a creating bot back to wait, so a late creation goes to the pool', async () => {
    const id = await requested();
    await op(`/partner-bots/${id}/create`, { json: {} });
    const res = await op(`/partner-bots/${id}/cancel`, { json: {} });
    expect((await res.json()).lease.state).toBe('waiting');
    expect(await t.manager.created(OPERATOR_TG, { id: 555, username: 'night_stories_bot' })).toBe('pooled');
  });
});

describe('POST /v1/console/partner-bots/:id/assign', () => {
  it('gives a pooled bot to an approved bot and activates it', async () => {
    t.manager.bots.push({ botId: 555, username: 'spare_bot', ownerUserId: OPERATOR_TG });
    const id = await requested();
    await op(`/partner-bots/${id}/create`, { json: {} });
    const pool = await (await op('/partner-bots/pool')).json();
    expect(pool.rows).toEqual([{ telegramBotId: '555', username: 'spare_bot', ownerTgId: String(OPERATOR_TG), freeSince: null }]);
    const res = await op(`/partner-bots/${id}/assign`, { json: { telegramBotId: '555' } });
    expect((await res.json()).bot).toMatchObject({ state: 'active', username: 'spare_bot' });
    expect((await (await op('/partner-bots/pool')).json()).rows).toEqual([]);
    const again = await op(`/partner-bots/${await requested('Second bot', 'second_one_bot')}/create`, { json: {} });
    expect(again.status).toBe(200);
  });

  it('refuses a bot that another partner bot holds', async () => {
    t.manager.bots.push({ botId: 555, username: 'spare_bot', ownerUserId: OPERATOR_TG });
    const first = await requested();
    await op(`/partner-bots/${first}/create`, { json: {} });
    await op(`/partner-bots/${first}/assign`, { json: { telegramBotId: '555' } });
    const second = await requested('Second bot', 'second_one_bot');
    await op(`/partner-bots/${second}/create`, { json: {} });
    const res = await op(`/partner-bots/${second}/assign`, { json: { telegramBotId: '555' } });
    expect([res.status, (await res.json()).error.code]).toEqual([409, 'partners.bot.not_in_pool']);
  });
});

describe('GET /v1/console/partner-bots', () => {
  it('lists the open bots with their partner and lease', async () => {
    const id = await requested();
    await op(`/partner-bots/${id}/create`, { json: {} });
    const body = await (await op('/partner-bots?filter=open')).json();
    expect(body).toMatchObject({ total: 1, manager: true, rows: [{ id, state: 'approved', partner: { slug: 'acme' }, lease: { state: 'creating' } }] });
    expect((await (await op('/partner-bots?filter=live')).json()).total).toBe(0);
  });

  it('refuses an operator without the bots leaf', async () => {
    const other = await t.signUp('reader');
    await t.grant(other.userId, ['partners.read']);
    expect((await t.call('/v1/console/partner-bots', { token: other.token })).status).toBe(403);
  });
});

describe('PATCH /v1/console/partner-bots/:id', () => {
  it('changes the face of a requested bot at once', async () => {
    const id = await requested();
    const res = await op(`/partner-bots/${id}`, { method: 'PATCH', json: { ...face('Fixed name'), welcomeText: 'Hi' } });
    expect((await res.json()).bot).toMatchObject({ name: 'Fixed name', welcomeText: 'Hi', state: 'requested' });
    const [row] = await t.db.select().from(partnerBots).where(eq(partnerBots.id, id));
    expect(row?.partnerId).toBe(partner.id);
  });
});
