// The registration of custom bots: the request kinds on the queue, and the listener of partner
// state changes that the outbox runs after the commit.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PartnerStatePayload } from '../../../src/events.mts';
import type { PartnerRow } from '../../../src/schema.mts';
import { bootBots, PARTNER_BOT_LEASES } from '../../../src/services/bots-setup.mts';
import type { FactEnvelope, FactOutbox } from '../../../src/services/facts-hooks.mts';
import { PARTNER_REQUEST_KINDS } from '../../../src/services/payouts-setup.mts';
import { type BotsApp, botsApp } from '../../support/bots.mts';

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
