// The lease side of partner bots: suspension when the owner of the bot leaves the allowed set or
// the partner goes off, and the end of every lease when the partner is removed.
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { botReaders, type PartnerRow, partnerBots } from '../../../src/schema.mts';
import { PARTNER_OFF } from '../../../src/services/bots-lease.mts';
import { PARTNER_BOT_LEASES, PARTNER_BOTS } from '../../../src/services/bots-setup.mts';
import { PARTNER_REQUEST_QUEUE } from '../../../src/services/payouts-setup.mts';
import { type BotsApp, botsApp, face, SYSTEM, TENANT } from '../../support/bots.mts';

const OPERATOR = { userId: 'operator-1', tenantId: TENANT, via: 'system' as const };
const OPERATOR_TG = 777001;
const BOT = { id: 444444, username: 'night_stories_bot' };

let t: BotsApp;
let partner: PartnerRow;

/** A live bot: requested, approved, created by the operator and activated. */
async function liveBot(): Promise<string> {
  const bot = await t.app.get(PARTNER_BOTS).request(partner, { face: face(), suggestedUsername: BOT.username }, { ...SYSTEM, userId: partner.ownerId });
  const [req] = await t.app.get(PARTNER_REQUEST_QUEUE).list(OPERATOR, { kinds: ['partners.bot'] });
  await t.app.get(PARTNER_REQUEST_QUEUE).review(req?.id as string, 'approve', OPERATOR);
  t.manager.telegramIds.set(OPERATOR.userId, OPERATOR_TG);
  await t.app.get(PARTNER_BOT_LEASES).creating(TENANT, bot.id, OPERATOR);
  await t.manager.created(OPERATOR_TG, BOT);
  return bot.id;
}

const stateOf = async (id: string) => (await t.db.select().from(partnerBots).where(eq(partnerBots.id, id)))[0];

beforeEach(async () => {
  t = await botsApp();
  partner = await t.partner((await t.signUp('owner')).userId);
});

afterEach(async () => {
  await t.close();
});

describe('BotLeaseService profile and sync', () => {
  it('gives the profile step the name and the custom welcome of the bot', async () => {
    const id = await liveBot();
    await t.db.update(partnerBots).set({ name: 'Night Tales', welcomeText: 'New stories every night' }).where(eq(partnerBots.id, id));
    const row = await stateOf(id);
    expect(await t.app.get(PARTNER_BOT_LEASES).refreshProfile(row as NonNullable<typeof row>)).toBe(true);
    expect(t.manager.profiles.map((p) => p.profile)).toEqual([{ name: 'Night Tales', description: 'New stories every night', shortDescription: 'New stories every night' }]);
  });

  it('sets the new face in Telegram when an operator edits a live bot', async () => {
    const id = await liveBot();
    await t.app.get(PARTNER_BOT_LEASES).edit(TENANT, id, { ...face('Night Tales'), welcomeText: null, welcomeButton: null, art: null }, OPERATOR);
    expect(t.manager.profiles.map((p) => p.profile)).toEqual([{ name: 'Night Tales' }]);
  });

  it('copies the username that the getMe sync read', async () => {
    const id = await liveBot();
    await t.manager.synced(BOT.id, 'night_tales_bot');
    expect(await stateOf(id)).toMatchObject({ username: 'night_tales_bot', syncedAt: t.clock.date() });
  });
});

describe('BotLeaseService', () => {
  it('suspends a live bot whose owner left the allowed set, and activation lifts it', async () => {
    const id = await liveBot();
    await t.manager.ownerOutside(BOT.id);
    expect(await stateOf(id)).toMatchObject({ state: 'suspended', reason: 'owner_outside' });
    await t.app.get(PARTNER_BOT_LEASES).retry(TENANT, id, OPERATOR);
    expect((await stateOf(id))?.state).toBe('active');
  });

  it('suspends the live bots of a partner that goes off and lifts it when on again', async () => {
    const id = await liveBot();
    const leases = t.app.get(PARTNER_BOT_LEASES);
    await leases.partnerSwitched(partner.id, { on: false });
    expect(await stateOf(id)).toMatchObject({ state: 'suspended', reason: PARTNER_OFF });
    await leases.partnerSwitched(partner.id, { on: false });
    await leases.partnerSwitched(partner.id, { on: true });
    expect(await stateOf(id)).toMatchObject({ state: 'active', reason: null });
  });

  it('keeps a suspension for another reason when the partner comes on', async () => {
    const id = await liveBot();
    await t.manager.ownerOutside(BOT.id);
    await t.app.get(PARTNER_BOT_LEASES).partnerSwitched(partner.id, { on: true });
    expect((await stateOf(id))?.state).toBe('suspended');
  });

  it('deletes the bots of a removed partner and ends their leases', async () => {
    const id = await liveBot();
    const leaseId = (await stateOf(id))?.leaseId as string;
    await t.app.get(PARTNER_BOT_LEASES).partnerRemoved(partner.id);
    expect((await stateOf(id))?.state).toBe('deleted');
    expect(t.manager.ended).toEqual([leaseId]);
  });

  it('records no start of a suspended bot', async () => {
    const id = await liveBot();
    await t.app.get(PARTNER_BOT_LEASES).partnerSwitched(partner.id, { on: false });
    const bot = await stateOf(id);
    const lease = await t.manager.lease(bot?.leaseId as string);
    await t.app.get(PARTNER_BOT_LEASES).started(lease as NonNullable<typeof lease>, { userId: 9001, payload: '' });
    expect(await t.db.select().from(botReaders).where(eq(botReaders.botId, id))).toEqual([]);
  });
});
