// The Bots tab through its twin routes: a request, the review on the operator queue, the creation
// by the managed bot manager, an edit of a live bot, a delete, and the bot page.
import { APPROVAL_NOTICES, type RequestNotice } from '@launchwrighthq/approvals';
import { auditLog } from '@launchwrighthq/audit';
import { OUTBOX } from '@launchwrighthq/queue';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { botLinks, facts, links, type PartnerRow, partnerBots, partners } from '../../../src/schema.mts';
import { PARTNER_BRAND_ARTS } from '../../../src/services/bots-arts.mts';
import { PARTNER_BOTS } from '../../../src/services/bots-setup.mts';
import { PARTNER_FACTS } from '../../../src/services/registries-tokens.mts';
import { BOTS_MAX } from '../../../src/services/bots-rules.mts';
import { type BotsApp, botsApp, face, PARTNER_HOST, SYSTEM } from '../../support/bots.mts';

const OPERATOR_TG = 777001;
const BOT = { id: 444444, username: 'night_stories_bot' };

let t: BotsApp;
let owner: string;
let partner: PartnerRow;
let reviewer: string;

const kind = async (path: string, init: { json?: unknown; method?: string } = {}) => t.call(`/v1/partner-console${path}`, { host: PARTNER_HOST, jar: await t.session(owner), ...init });
const op = (path: string, init: { json?: unknown; method?: string } = {}) => t.call(`/v1/console${path}`, { token: reviewer, ...init });

beforeEach(async () => {
  t = await botsApp();
  owner = (await t.signUp('owner')).userId;
  partner = await t.partner(owner);
  const r = await t.signUp('reviewer');
  await t.grant(r.userId, ['approvals.read', 'approvals.review', 'partners.bots', 'partners.read', 'partners.write']);
  t.manager.telegramIds.set(r.userId, OPERATOR_TG);
  reviewer = r.token;
});

afterEach(async () => {
  await t.close();
});

/** Files a bot and approves its request on the operator queue. */
async function approved(): Promise<string> {
  const id = (await (await kind('/bots', { json: face() })).json()).id as string;
  const queue = await (await op('/partner-requests?kind=partners.bot')).json();
  const res = await op(`/partner-requests/${queue.rows[0].id}/approve`, { json: {} });
  expect(res.status).toBe(200);
  return id;
}

/** An approved bot that the operator created in Telegram and the manager activated. */
async function live(): Promise<string> {
  const id = await approved();
  expect((await op(`/partner-bots/${id}/creating`, { json: {} })).status).toBe(200);
  expect(await t.manager.created(OPERATOR_TG, BOT)).toBe('matched');
  return id;
}

describe('POST /v1/partner-console/bots', () => {
  it('files a bot request that the operator queue lists with its review', async () => {
    const res = await kind('/bots', { json: { ...face(), welcomeText: 'Hello', welcomeButton: 'Watch', note: 'For my channel' } });
    expect(res.status).toBe(200);
    const bot = await res.json();
    expect(bot).toMatchObject({ state: 'requested', suggestedUsername: 'night_stories_bot', welcomeText: 'Hello', welcomeButton: 'Watch', note: 'For my channel', editMode: 'direct', link: null });
    expect(bot.requestId).toEqual(expect.any(String));
    const queue = await (await op('/partner-requests')).json();
    expect(queue.rows).toEqual([expect.objectContaining({ kind: 'partners.bot', label: 'Bot', partner: expect.objectContaining({ slug: 'acme' }) })]);
    const detail = await (await op(`/partner-requests/${queue.rows[0].id}`)).json();
    expect(detail.detail).toMatchObject({ bot: { id: bot.id, state: 'requested' }, lease: null, pooledMatch: null });
  });

  it('sends the staff notice of the new request to each holder of the bots leaf', async () => {
    const notices: RequestNotice[] = [];
    t.app.get(APPROVAL_NOTICES).use({ name: 'notify', send: async (n) => (notices.push(n), true) });
    const bot = await (await kind('/bots', { json: face() })).json();
    // The outbox relay runs the handler of `approvals.request_created` after the commit.
    await t.app.get(OUTBOX).relay();
    const queue = await (await op('/partner-requests?kind=partners.bot')).json();
    expect(notices.map((n) => [n.requestId, n.kind, n.orgId])).toEqual([[bot.requestId, 'partners.bot', partner.id]]);
    expect(queue.rows[0].id).toBe(bot.requestId);
  });

  it('refuses a request past the bot cap of the partner', async () => {
    for (let i = 0; i < BOTS_MAX; i += 1) expect((await kind('/bots', { json: face(`Bot number ${i}`, `bot_number_${i}_bot`) })).status).toBe(200);
    const res = await kind('/bots', { json: face('One more', 'one_more_bot') });
    expect([res.status, (await res.json()).error.code]).toEqual([409, 'partners.bot.cap']);
  });

  it('refuses a username that another open request names', async () => {
    await kind('/bots', { json: face() });
    const res = await kind('/bots', { json: face('Other name', 'NIGHT_STORIES_BOT') });
    expect([res.status, (await res.json()).error.code]).toEqual([409, 'partners.bot.username_taken']);
  });

  it('answers 404 to the partner while the bots switch is off', async () => {
    await t.app.get(PARTNER_BOTS).setTerms(partner, { enabled: false, maxBots: null }, SYSTEM);
    expect((await kind('/bots')).status).toBe(404);
    expect((await op('/partners/acme/bots')).status).toBe(200);
  });
});

describe('GET /v1/partner-console/bots/username', () => {
  it('reads a pooled username as free to the partner and as ours to the operator', async () => {
    t.manager.bots.push({ botId: 9, username: 'pooled_bot', ownerUserId: OPERATOR_TG });
    t.manager.usernames.set('taken_name_bot', 'taken');
    const states = async (path: string, call: typeof kind) => (await (await call(path)).json()).state;
    expect(await states('/bots/username?u=no', kind)).toBe('invalid');
    expect(await states('/bots/username?u=taken_name_bot', kind)).toBe('taken');
    expect(await states('/bots/username?u=pooled_bot', kind)).toBe('free');
    expect(await states('/partners/acme/bots/username?u=pooled_bot', op)).toBe('ours');
  });
});

describe('the bot request on the operator queue', () => {
  it('rejects a request with its reason and a direct edit files it again', async () => {
    const id = (await (await kind('/bots', { json: face() })).json()).id as string;
    const queue = await (await op('/partner-requests?kind=partners.bot')).json();
    await op(`/partner-requests/${queue.rows[0].id}/reject`, { json: { reason: 'Pick another name' } });
    const rejected = await (await kind(`/bots/${id}?range=all`)).json();
    expect(rejected.bot).toMatchObject({ state: 'rejected', reason: 'Pick another name', editMode: 'direct' });
    const refiled = await (await kind(`/bots/${id}`, { method: 'PATCH', json: { id, ...face('Night Tales', 'night_tales_bot') } })).json();
    expect(refiled).toMatchObject({ state: 'requested', name: 'Night Tales', suggestedUsername: 'night_tales_bot' });
    expect(refiled.requestId).toEqual(expect.any(String));
  });

  it('keeps the approved request open until the activation of the bot closes it', async () => {
    const id = await approved();
    const open = await (await op('/partner-requests?kind=partners.bot')).json();
    expect(open.rows.map((r: { state: string }) => r.state)).toEqual(['pending']);
    const again = await op(`/partner-requests/${open.rows[0].id}/approve`, { json: {} });
    expect([again.status, (await again.json()).error.code]).toEqual([409, 'approvals.held.conflict']);
    const rejected = await op(`/partner-requests/${open.rows[0].id}/reject`, { json: { reason: 'late' } });
    expect([rejected.status, (await rejected.json()).error.code]).toEqual([409, 'partners.bot.moved']);
    expect((await (await kind(`/bots/${id}?range=all`)).json()).bot.requestId).toBeNull();
    await op(`/partner-bots/${id}/creating`, { json: {} });
    await t.manager.created(OPERATOR_TG, BOT);
    const all = await (await op('/partner-requests?state=all&kind=partners.bot')).json();
    expect(all.rows.map((r: { state: string }) => r.state)).toEqual(['approved']);
  });

  it('withdraws the open request when the partner deletes a requested bot', async () => {
    const id = (await (await kind('/bots', { json: face() })).json()).id as string;
    const res = await kind(`/bots/${id}`, { method: 'DELETE' });
    expect((await res.json()).state).toBe('deleted');
    const queue = await (await op('/partner-requests?state=all&kind=partners.bot')).json();
    expect(queue.rows.map((r: { state: string }) => r.state)).toEqual(['cancelled']);
  });
});

describe('a bot that the manager creates', () => {
  it('goes live with its default bot link once activation runs', async () => {
    const id = await live();
    const [row] = await t.db.select().from(partnerBots).where(eq(partnerBots.id, id));
    expect(row).toMatchObject({ state: 'active', telegramBotId: String(BOT.id), username: BOT.username });
    const [link] = await t.db.select().from(links).where(eq(links.id, row?.linkId as string));
    expect(link).toMatchObject({ kind: 'bot', name: 'Night Stories' });
    const page = await (await kind(`/bots/${id}?range=all`)).json();
    expect(page.bot.link.urls.map((u: { kind: string }) => u.kind)).toEqual(['start', 'startapp', 'bare']);
    expect(page.bot.link.urls[0].url).toBe(`https://t.me/${BOT.username}?start=${link?.token}`);
    expect(page.lease).toBeNull();
    const audited = await t.db.select({ action: auditLog.action }).from(auditLog).where(eq(auditLog.entityId, id));
    expect(audited.map((a) => a.action)).toEqual(expect.arrayContaining(['partners.bot.request', 'partners.bot.approve', 'partners.bot.creating', 'partners.bot.active']));
  });

  it('makes one default link when activation runs again after a failed step', async () => {
    t.manager.failOnce.add('activate');
    const id = await approved();
    await op(`/partner-bots/${id}/creating`, { json: {} });
    await t.manager.created(OPERATOR_TG, BOT);
    const leaseId = (await t.db.select().from(partnerBots).where(eq(partnerBots.id, id)))[0]?.leaseId as string;
    expect(t.manager.leases.get(leaseId)?.steps.failed?.step).toBe('activate');
    expect((await op(`/partner-bots/${id}/retry`, { json: {} })).status).toBe(200);
    expect((await op(`/partner-bots/${id}/retry`, { json: {} })).status).toBe(200);
    expect(await t.db.select().from(botLinks).where(eq(botLinks.botId, id))).toHaveLength(1);
    expect((await t.db.select().from(partnerBots).where(eq(partnerBots.id, id)))[0]?.state).toBe('active');
  });

  it('files an edit request for a live bot and applies the face on approval', async () => {
    const id = await live();
    const res = await kind(`/bots/${id}`, { method: 'PATCH', json: { id, ...face('Night Tales'), welcomeText: 'Welcome back' } });
    const filed = await res.json();
    expect(filed).toMatchObject({ name: 'Night Stories', pendingEdit: { name: 'Night Tales', welcomeText: 'Welcome back' } });
    const deleted = await kind(`/bots/${id}`, { method: 'DELETE' });
    expect([deleted.status, (await deleted.json()).error.code]).toEqual([409, 'partners.bot.request_open']);
    await op(`/partner-requests/${filed.requestId}/approve`, { json: {} });
    const page = await (await kind(`/bots/${id}?range=all`)).json();
    expect(page.bot).toMatchObject({ name: 'Night Tales', welcomeText: 'Welcome back', pendingEdit: null });
  });

  it('ends the lease and archives the links when the partner deletes a live bot', async () => {
    const id = await live();
    const leaseId = (await t.db.select().from(partnerBots).where(eq(partnerBots.id, id)))[0]?.leaseId as string;
    expect((await (await kind(`/bots/${id}`, { method: 'DELETE' })).json()).state).toBe('deleted');
    expect(t.manager.ended).toEqual([leaseId]);
    const archived = await t.db.select({ at: links.archivedAt }).from(links).where(eq(links.partnerId, partner.id));
    expect(archived.every((l) => l.at !== null)).toBe(true);
  });
});

describe('GET /v1/partner-console/bots/:id', () => {
  it('counts the starts and the links of the bot on its page', async () => {
    const id = await live();
    const added = await (await kind(`/bots/${id}/links`, { json: { id, name: 'Channel post' } })).json();
    const [link] = await t.db.select().from(links).where(eq(links.id, added.id));
    await t.manager.start(BOT.id, 9001, link?.token as string);
    await t.manager.start(BOT.id, 9002, '');
    const page = await (await kind(`/bots/${id}?range=all`)).json();
    expect(page.figures).toMatchObject({ starts: 2, blocked: 0 });
    expect(page.links.map((l: { name: string; isDefault: boolean }) => [l.name, l.isDefault])).toEqual([
      ['Night Stories', true],
      ['Channel post', false],
    ]);
    const started = await t.db.select().from(facts).where(and(eq(facts.partnerId, partner.id), eq(facts.kind, 'bot.started')));
    expect(started.map((f) => f.linkId).sort()).toEqual([link?.id, page.bot.link.id].sort());
  });

  it('gives the users per day and the played-first people of the bot links, and the paying ones with the payments switch on', async () => {
    const id = await live();
    const linkId = (await t.db.select().from(partnerBots).where(eq(partnerBots.id, id)))[0]?.linkId as string;
    const reader = (await t.signUp('reader')).userId;
    const facts = t.app.get(PARTNER_FACTS);
    for (const kind of ['user.registered', 'user.paid_first', 'content.started_first']) await facts.record({ tenantId: partner.tenantId, partnerId: partner.id, userId: reader, kind, subject: '', linkId, payload: {}, at: t.clock.date() });
    const page = await (await kind(`/bots/${id}?range=all`)).json();
    expect(page.usersPerDay).toEqual([{ day: t.clock.date().toISOString().slice(0, 10), new: 1, returning: 0 }]);
    expect(page.playedFirst).toBe(1);
    expect(page).not.toHaveProperty('paying');
    await t.db.update(partners).set({ paymentsVisible: true }).where(eq(partners.id, partner.id));
    expect((await (await kind(`/bots/${id}?range=all`)).json()).paying).toBe(1);
  });

  it('shows the checklist, or an empty list when Telegram does not answer', async () => {
    const id = await live();
    expect((await (await kind(`/bots/${id}/checklist`)).json()).answered).toBe(true);
    // The partner answer stays in the twin cache for 60 s, so the operator route reads Telegram again.
    t.manager.checklistDown = true;
    expect(await (await op(`/partners/acme/bots/${id}/checklist`)).json()).toEqual({ rows: [], answered: false });
  });
});

describe('POST /v1/partner-console/bots/art', () => {
  it('gives an upload address for a cropped picture and refuses an uncropped one', async () => {
    const bad = await kind('/bots/art', { json: { media: 'photo', contentType: 'image/png', bytes: 1000, width: 1000, height: 720 } });
    expect([bad.status, (await bad.json()).error.code]).toEqual([400, 'partners.bot.art_crop']);
    const ok = await (await kind('/bots/art', { json: { media: 'photo', contentType: 'image/png', bytes: 1000, width: 1280, height: 720 } })).json();
    expect(ok.art).toMatchObject({ kind: 'upload', media: 'photo', bytes: 1000 });
    expect(ok.art.key.startsWith(`partners/${partner.id}/bot-art/`)).toBe(true);
    const missing = await kind('/bots', { json: { ...face(), art: ok.art } });
    expect([missing.status, (await missing.json()).error.code]).toEqual([400, 'partners.bot.art']);
    t.art.objects.set(ok.art.key, 1000);
    expect((await kind('/bots', { json: { ...face(), art: ok.art } })).status).toBe(200);
  });

  it('refuses a video longer than 60 seconds', async () => {
    const res = await kind('/bots/art', { json: { media: 'video', contentType: 'video/mp4', bytes: 1000, seconds: 61 } });
    expect([res.status, (await res.json()).error.code]).toEqual([400, 'partners.bot.art_length']);
  });
});

describe('GET /v1/partner-console/bots/brand-arts', () => {
  it('lists the brand arts of the product and takes only a known key on a request', async () => {
    const art = { key: 'night-sky', title: 'Night sky', imageUrl: 'https://cdn.example.com/night-sky.jpg' };
    t.app.get(PARTNER_BRAND_ARTS).register(art);
    expect(await (await kind('/bots/brand-arts')).json()).toEqual({ rows: [art] });
    const unknown = await kind('/bots', { json: { ...face(), art: { kind: 'brand', key: 'gone' } } });
    expect([unknown.status, (await unknown.json()).error.code]).toEqual([400, 'partners.bot.art']);
    const filed = await (await kind('/bots', { json: { ...face(), art: { kind: 'brand', key: art.key } } })).json();
    expect(filed.art).toEqual({ kind: 'brand', key: art.key });
  });
});

describe('PUT /v1/partner-console/bots/terms', () => {
  it('lets the operator set the cap and refuses the partner', async () => {
    expect((await kind('/bots/terms', { method: 'PUT', json: { enabled: true, maxBots: 9 } })).status).toBe(403);
    const res = await op('/partners/acme/bots/terms', { method: 'PUT', json: { enabled: true, maxBots: 1 } });
    expect(await res.json()).toEqual({ enabled: true, maxBots: 1, defaultMax: BOTS_MAX });
    await kind('/bots', { json: face() });
    expect((await kind('/bots', { json: face('Second bot', 'second_bot') })).status).toBe(409);
  });
});
