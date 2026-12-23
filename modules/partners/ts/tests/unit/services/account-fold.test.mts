// A merge of two accounts through the merger of `auth`, with the rows that `partners` holds on each side.
import { randomUUID } from 'node:crypto';
import { apiOauthGrants, apiOauthTokens } from '@launchwrighthq/api';
import { ACCOUNT_MERGER } from '@launchwrighthq/auth';
import { identities } from '@launchwrighthq/auth/schema';
import { ACCOUNT_FOLD_HOOKS, type Db, type FoldHookRegistry } from '@launchwrighthq/db';
import { foldTwice } from '@launchwrighthq/db/testing';
import { fakeClock } from '@launchwrighthq/testing';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  appPixels,
  botReaders,
  browserIds,
  deliveries,
  facts,
  landingEvents,
  landingHolds,
  ledger,
  members,
  partnerApiConfirmations,
  partnerApiKeys,
  type PartnerRow,
  partners,
  unearned,
} from '../../../src/schema.mts';
import { PARTNERS } from '../../../src/tokens.mts';
import { type GrowthApp, growthApp, SYSTEM, TENANT } from '../../support/growth.mts';

const NOW = '2026-12-13T09:00:00Z';
const at = (day: number): Date => new Date(Date.UTC(2026, 10, day));

let t: GrowthApp;
let from: string;
let into: string;
beforeEach(async () => {
  t = await growthApp({ clock: fakeClock(NOW) });
  from = (await t.signUp('closed')).userId;
  into = (await t.signUp('kept')).userId;
});
afterEach(async () => {
  await t.close();
});

const merge = () => t.app.get(ACCOUNT_MERGER).merge({ tenantId: TENANT, from, into, origin: 'console', actor: 'system' });
const standing = (userId: string) => t.app.get(PARTNERS).ofUser(TENANT, userId);
const outsider = async (slug = 'acme'): Promise<PartnerRow> => t.partner((await t.signUp(`owner-${slug}`)).userId, slug);

describe('a merge of a partner person', () => {
  it('gives the partner of the closed account to the kept account', async () => {
    const partner = await t.partner(from);
    await merge();
    expect(await standing(into)).toMatchObject({ role: 'owner', partner: { id: partner.id } });
    expect(await standing(from)).toBeNull();
  });

  it('moves the membership with its leaves', async () => {
    const partner = await outsider();
    await t.member(partner, from, ['links.read']);
    await merge();
    expect(await standing(into)).toMatchObject({ role: 'member', permissions: ['links.read'], partner: { id: partner.id } });
  });

  it('keeps one membership with the leaves of both accounts', async () => {
    const partner = await outsider();
    await t.member(partner, from, ['links.read', 'users.read']);
    await t.member(partner, into, ['links.read', 'goals.read']);
    await merge();
    const live = await t.db.select().from(members).where(and(eq(members.partnerId, partner.id), isNull(members.removedAt)));
    expect(live.map((m) => [m.userId, [...m.permissions].sort()])).toEqual([[into, ['goals.read', 'links.read', 'users.read']]]);
  });

  it('makes a member of a partner its owner when the closed account owned it', async () => {
    const partner = await t.partner(from);
    await t.member(partner, into, ['links.read']);
    await merge();
    expect(await standing(into)).toMatchObject({ role: 'owner', partner: { id: partner.id } });
    expect(await t.db.select().from(members).where(isNull(members.removedAt))).toEqual([]);
  });

  it('refuses a merge of people of two partners before anything moves', async () => {
    await t.partner(from, 'first');
    await t.member(await outsider('second'), into, ['links.read']);
    // Both test accounts hold the fake provider, and `auth` refuses that pair before it asks a hook.
    await t.db.delete(identities).where(eq(identities.userId, into));
    expect(await t.app.get(ACCOUNT_MERGER).decide(TENANT, from, into, into)).toEqual({ action: 'refuse', reason: 'partners.two_partners', module: 'partners' });
    await expect(merge()).rejects.toMatchObject({ cause: { code: 'partners.merge.two_partners' } });
    expect((await standing(from))?.partner.slug).toBe('first');
    expect((await standing(into))?.partner.slug).toBe('second');
  });

  it('moves the keys, the open confirmations and the connected partner apps, and leaves the other apps', async () => {
    const partner = await t.partner(from);
    await t.db.insert(partnerApiKeys).values({ tenantId: TENANT, partnerId: partner.id, createdBy: from, name: 'Sheet', prefix: 'lwp_12345678', hash: 'h1' });
    await t.db.insert(partnerApiConfirmations).values({ tenantId: TENANT, partnerId: partner.id, personId: from, tool: 'payout', kind: 'code', hash: 'h2', expiresAt: at(30) });
    const grant = { tenantId: TENANT, clientId: 'c1', userId: from };
    await t.db.insert(apiOauthGrants).values([{ ...grant, scopes: ['partner.read'] }, { ...grant, scopes: ['reports.read'] }, { ...grant, scopes: null }]);
    await t.db.insert(apiOauthTokens).values({ ...grant, family: 'f1', kind: 'refresh', hash: 'h3', scopes: ['partner.write'], expiresAt: at(30) });
    await merge();
    expect((await t.db.select().from(partnerApiKeys)).map((k) => k.createdBy)).toEqual([into]);
    expect((await t.db.select().from(partnerApiConfirmations)).map((k) => k.personId)).toEqual([into]);
    const grants = await t.db.select().from(apiOauthGrants);
    expect(grants.filter((g) => g.userId === into).map((g) => g.scopes)).toEqual([['partner.read']]);
    expect((await t.db.select().from(apiOauthTokens)).map((x) => x.userId)).toEqual([into]);
  });
});

describe('a merge of a user of a partner', () => {
  let partner: PartnerRow;
  beforeEach(async () => {
    partner = await outsider();
  });
  const fact = (userId: string, kind: string, subject: string, day: number) => ({ id: randomUUID(), tenantId: TENANT, partnerId: partner.id, userId, kind, subject, createdAt: at(day) });
  const cpa = (userId: string, goalNumber: number, amountMinor: number, day: number) => ({ tenantId: TENANT, partnerId: partner.id, kind: 'cpa', amountMinor, currency: 'USD', goalNumber, userId, earnedAt: at(day), availableAt: at(day) });
  const linesOf = async () =>
    (await t.db.select().from(ledger).orderBy(asc(ledger.goalNumber), asc(ledger.kind), asc(ledger.earnedAt))).map((l) => [l.kind, l.goalNumber, l.amountMinor, l.userId === into ? 'into' : 'from']);

  it('keeps a fact that both accounts hold once, the earliest', async () => {
    const early = fact(from, 'goal.1', '', 1);
    const late = fact(into, 'goal.1', '', 5);
    const paid = fact(from, 'user.paid', 'p1', 3);
    await t.db.insert(facts).values([early, late, paid, fact(into, 'content.completed', 'podcast:p1', 2), fact(from, 'content.completed', 'podcast:p1', 4)]);
    await merge();
    const rows = await t.db.select().from(facts).orderBy(asc(facts.createdAt));
    expect(rows.map((f) => [f.kind, f.subject, f.userId, f.createdAt])).toEqual([
      ['goal.1', '', into, at(1)],
      ['content.completed', 'podcast:p1', into, at(2)],
      ['user.paid', 'p1', into, at(3)],
    ]);
  });

  it('keeps the deliveries of a dropped fact with the kept fact, one per target', async () => {
    const early = fact(from, 'user.registered', '', 1);
    const late = fact(into, 'user.registered', '', 5);
    await t.db.insert(facts).values([early, late]);
    const [both, one] = [randomUUID(), randomUUID()];
    const delivery = (factId: string, integrationId: string) => ({ tenantId: TENANT, partnerId: partner.id, factId, integrationId, event: 'user.registered', nextAttemptAt: at(6) });
    await t.db.insert(deliveries).values([delivery(early.id, both), delivery(late.id, both), delivery(late.id, one)]);
    await t.db.insert(appPixels).values([{ tenantId: TENANT, partnerId: partner.id, integrationId: one, factId: late.id, userId: into }]);
    await merge();
    const rows = await t.db.select().from(deliveries).where(eq(deliveries.factId, early.id));
    expect(rows.map((d) => d.integrationId).sort()).toEqual([both, one].sort());
    expect((await t.db.select().from(appPixels)).map((p) => [p.factId, p.userId])).toEqual([[early.id, into]]);
  });

  it('moves the browser ids, so a later event of the kept account carries them', async () => {
    await t.db.insert(browserIds).values({ tenantId: TENANT, visitorId: randomUUID(), userId: from, ids: { fbp: 'fb.1.1.1' } });
    await merge();
    expect((await t.db.select().from(browserIds)).map((b) => [b.userId, b.ids])).toEqual([[into, { fbp: 'fb.1.1.1' }]]);
  });

  it('moves the money lines and takes the second line of one goal back', async () => {
    await t.db.insert(ledger).values([cpa(from, 1, 600, 1), cpa(into, 1, 500, 5), cpa(into, 2, 300, 2), cpa(from, 3, 200, 4)]);
    await merge();
    expect(await linesOf()).toEqual([
      ['cpa', 1, 600, 'into'],
      ['cpa', 1, 500, 'from'],
      ['cpa_reversal', 1, -500, 'from'],
      ['cpa', 2, 300, 'into'],
      ['cpa', 3, 200, 'into'],
    ]);
  });

  it('changes nothing when the fold runs twice', async () => {
    await t.db.insert(facts).values([fact(from, 'goal.1', '', 1), fact(into, 'goal.1', '', 5)]);
    await t.db.insert(ledger).values([cpa(from, 1, 600, 1), cpa(into, 1, 500, 5)]);
    const hook = (t.app.get(ACCOUNT_FOLD_HOOKS) as FoldHookRegistry<Db>).list().find((h) => h.module === 'partners');
    if (hook === undefined) throw new Error('partners has no fold hook');
    const read = async () => ({ lines: await linesOf(), facts: (await t.db.select().from(facts)).map((f) => [f.id, f.userId]) });
    const { once, twice } = await foldTwice(hook, { db: t.db, tenantId: TENANT, from, into, read });
    expect(once.lines).toHaveLength(3);
    expect(twice).toEqual(once);
  });

  it('holds the reversing line as long as the line that it takes back', async () => {
    await t.db.insert(ledger).values([cpa(from, 1, 600, 1), { ...cpa(into, 1, 500, 5), availableAt: new Date('2027-01-05T00:00:00Z') }]);
    await merge();
    const [line] = await t.db.select().from(ledger).where(eq(ledger.kind, 'cpa_reversal'));
    expect(line?.availableAt).toEqual(new Date('2027-01-05T00:00:00Z'));
  });

  it('writes one reversing line per closed account when two accounts merge into one', async () => {
    const third = (await t.signUp('third')).userId;
    await t.db.insert(ledger).values([cpa(into, 1, 600, 1), cpa(from, 1, 500, 5), cpa(third, 1, 400, 6)]);
    await merge();
    await t.app.get(ACCOUNT_MERGER).merge({ tenantId: TENANT, from: third, into, origin: 'console', actor: 'system' });
    const rows = await t.db.select().from(ledger);
    expect(rows.reduce((sum, l) => sum + l.amountMinor, 0)).toBe(600);
  });

  it('moves the bot starts, the landing rows and the payments that wait for a rate', async () => {
    const [placementId, landingId, linkId] = [randomUUID(), randomUUID(), randomUUID()];
    const step = (visitor: string, kind: string) => ({ tenantId: TENANT, placementId, landingId, variant: 'a', linkId, visitor, kind });
    await t.db.insert(botReaders).values({ tenantId: TENANT, botId: randomUUID(), tgUserId: '77', userId: from });
    await t.db.insert(landingHolds).values({ tenantId: TENANT, placementId, landingId, variant: 'a', linkId, visitorId: randomUUID(), userId: from, offer: { kind: 'free_month', fields: { days: 7 }, limit: null } });
    await t.db.insert(landingEvents).values([step(`u:${from}`, 'view'), step(`u:${from}`, 'cta'), step(`u:${into}`, 'view')]);
    await t.db.insert(unearned).values({ tenantId: TENANT, partnerId: partner.id, userId: from, paymentId: 'p1', amountMinor: 100n, priceMinor: 100n, currency: 'XTR', baseKind: 'price', reason: 'no_rate', settledAt: at(1) });
    await merge();
    expect((await t.db.select().from(botReaders)).map((r) => r.userId)).toEqual([into]);
    expect((await t.db.select().from(landingHolds)).map((r) => r.userId)).toEqual([into]);
    expect((await t.db.select().from(unearned)).map((r) => r.userId)).toEqual([into]);
    expect((await t.db.select().from(landingEvents).orderBy(asc(landingEvents.kind))).map((r) => [r.visitor, r.kind])).toEqual([
      [`u:${into}`, 'cta'],
      [`u:${into}`, 'view'],
    ]);
  });
});

it('leaves the owner of another partner as it is', async () => {
  const partner = await outsider();
  await merge();
  const [row] = await t.db.select().from(partners).where(eq(partners.id, partner.id));
  expect(row?.ownerId).toBe(partner.ownerId);
  expect(SYSTEM.userId).not.toBe(row?.ownerId);
});
