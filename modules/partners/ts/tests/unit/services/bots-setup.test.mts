// The registration of custom bots: the request kinds on the queue, and the listener of partner
// state changes that the outbox runs after the commit.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PartnerStatePayload } from '../../../src/events.mts';
import type { PartnerRow } from '../../../src/schema.mts';
import { bootBots, PARTNER_BOT_LEASES, PARTNER_BOTS } from '../../../src/services/bots-setup.mts';
import type { FactEnvelope, FactOutbox } from '../../../src/services/facts-hooks.mts';
import { PARTNER_REQUEST_KINDS, PARTNER_REQUEST_QUEUE } from '../../../src/services/payouts-setup.mts';
import { type BotsApp, botsApp, face, SYSTEM, TENANT } from '../../support/bots.mts';

let t: BotsApp;
let partner: PartnerRow;

beforeEach(async () => {
  t = await botsApp();
  partner = await t.partner((await t.signUp('owner')).userId);
});

afterEach(async () => {
  await t.close();
});

describe('registerBots', () => {
  it('adds the bot and bot edit kinds with the bots leaf', () => {
    const kinds = t.app.get(PARTNER_REQUEST_KINDS);
    expect([kinds.find('partners.bot'), kinds.find('partners.bot_update')]).toEqual([
      { name: 'partners.bot', label: 'Bot', operatorLeaf: 'partners.bots', partnerLeaf: 'links.write', withdraw: true },
      { name: 'partners.bot_update', label: 'Bot edit', operatorLeaf: 'partners.bots', partnerLeaf: 'links.write', withdraw: true },
    ]);
  });
});

describe('bootBots', () => {
  it('routes each partner state change to the lease service', async () => {
    const handlers = new Map<string, (env: FactEnvelope<PartnerStatePayload>) => Promise<void>>();
    const outbox: FactOutbox = {
      on: (event, handler) => {
        handlers.set(event, handler as (env: FactEnvelope<PartnerStatePayload>) => Promise<void>);
        return () => undefined;
      },
    };
    const calls: string[] = [];
    const leases = t.app.get(PARTNER_BOT_LEASES);
    leases.partnerSwitched = async (_id, state) => void calls.push(state.on ? 'on' : 'off');
    leases.partnerRemoved = async () => void calls.push('removed');
    bootBots(t.app, outbox);
    const send = (from: PartnerStatePayload['from'], to: PartnerStatePayload['to']) =>
      handlers.get('partners.state_changed')?.({ tenant_id: partner.tenantId, occurred_at: '2026-03-02T10:00:00Z', payload: { partnerId: partner.id, tenantId: partner.tenantId, slug: 'acme', ownerId: partner.ownerId, actorId: 'op', from, to } });
    await send('active', 'inactive');
    await send('inactive', 'active');
    await send('inactive', 'removed');
    expect(calls).toEqual(['off', 'on', 'removed']);
  });
});

describe('bootBots on an approved bot edit', () => {
  it('sets the approved face in Telegram and ignores the other kinds', async () => {
    const handlers = new Map<string, (env: FactEnvelope<unknown>) => Promise<void>>();
    const outbox: FactOutbox = {
      on: (event, handler) => {
        handlers.set(event, handler as (env: FactEnvelope<unknown>) => Promise<void>);
        return () => undefined;
      },
    };
    bootBots(t.app, outbox);
    const owner = { ...SYSTEM, userId: partner.ownerId };
    const bot = await t.app.get(PARTNER_BOTS).request(partner, { face: face(), suggestedUsername: 'night_stories_bot' }, owner);
    const operator = { userId: 'operator-1', tenantId: TENANT, via: 'system' as const };
    const queue = t.app.get(PARTNER_REQUEST_QUEUE);
    const [filed] = await queue.list(operator, { kinds: ['partners.bot'] });
    await queue.review(filed?.id as string, 'approve', operator);
    t.manager.telegramIds.set(operator.userId, 777001);
    await t.app.get(PARTNER_BOT_LEASES).creating(TENANT, bot.id, operator);
    await t.manager.created(777001, { id: 444444, username: 'night_stories_bot' });
    const edit = await t.app.get(PARTNER_BOTS).edit(partner, bot.id, { face: { ...face('Night Tales'), welcomeText: null, welcomeButton: null, art: null } }, owner);
    await queue.review(edit.requestId as string, 'approve', operator);
    const approved = (kind: string, requestId: string) => handlers.get('approvals.request_approved')?.({ tenant_id: TENANT, occurred_at: '2026-03-02T10:00:00Z', payload: { requestId, tenantId: TENANT, kind } });
    await approved('partners.bot', filed?.id as string);
    await approved('partners.bot_update', edit.requestId as string);
    expect(t.manager.profiles.map((p) => p.profile)).toEqual([{ name: 'Night Tales' }]);
  });
});
