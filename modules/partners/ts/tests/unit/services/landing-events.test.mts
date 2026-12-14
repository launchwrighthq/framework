// LandingEventService: a visitor writes each step once per placement, and the funnel of a landing
// link counts the steps, the registrations and the payers per variant.
import { claims } from '@launchwrighthq/referrals/schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { facts, type LandingPlacementRow, type LinkRow, type PartnerRow } from '../../../src/schema.mts';
import type { LandingStep } from '../../../src/services/landing-events.mts';
import { LANDING_EVENTS, PARTNER_PLACEMENTS } from '../../../src/services/landings-provider.mts';
import { actorOf, type LandingsApp, landingsApp, TENANT } from '../../support/landings.mts';

let t: LandingsApp;
let partner: PartnerRow;
let link: LinkRow;
let placement: LandingPlacementRow;
let landingId: string;

const ALL = { from: null, to: null };
const step = (visitor: string, kind: LandingStep['kind'], variant = 'a'): LandingStep => ({ tenantId: TENANT, placementId: placement.id, landingId, variant, linkId: link.id, visitor, kind });

beforeEach(async () => {
  t = await landingsApp();
  partner = await t.partner((await t.signUp('owner')).userId);
  landingId = (await t.liveLanding(partner)).id;
  link = await t.landingLink(partner);
  const variants = [
    { landingId, variant: 'a', weight: 50 },
    { landingId, variant: 'b', weight: 50 },
  ];
  placement = await t.app.get(PARTNER_PLACEMENTS).save(partner, link, { variants }, actorOf(partner.ownerId));
});

afterEach(async () => {
  await t.close();
});

describe('LandingEventService.record', () => {
  it('writes a step of a visitor once per placement', async () => {
    const events = t.app.get(LANDING_EVENTS);
    expect(await events.record(step('v1', 'view'))).toBe(true);
    expect(await events.record(step('v1', 'view'))).toBe(false);
    expect(await events.record(step('v1', 'cta'))).toBe(true);
    expect(await events.record(step('v2', 'view'))).toBe(true);
    const [row] = await t.app.get(LANDING_EVENTS).funnel(link.id, ALL);
    expect(row?.steps).toMatchObject({ view: 2, cta: 1, tg: 0 });
  });
});

describe('LandingEventService.funnel', () => {
  it('counts the steps, the registered users and the payers per variant', async () => {
    const events = t.app.get(LANDING_EVENTS);
    for (const [visitor, variant] of [
      ['v1', 'a'],
      ['v2', 'a'],
      ['v3', 'b'],
    ] as const) {
      await events.record(step(visitor, 'view', variant));
      await events.record(step(visitor, 'cta', variant));
    }
    const payer = (await t.signUp('payer')).userId;
    const joiner = (await t.signUp('joiner')).userId;
    for (const invitee of [payer, joiner]) {
      await t.db.insert(claims).values({ tenantId: TENANT, inviterId: partner.ownerId, inviteeId: invitee, linkToken: link.token, partnerLinkId: link.id, landingId, variant: 'a' });
    }
    await t.db.insert(facts).values({ tenantId: TENANT, partnerId: partner.id, userId: payer, kind: 'user.paid_first', subject: 'pay-1', linkId: link.id });
    const rows = await events.funnel(link.id, ALL);
    expect(rows.map((r) => ({ variant: r.variant, view: r.steps.view, cta: r.steps.cta, registered: r.registered, paid: r.paid }))).toEqual([
      { variant: 'a', view: 2, cta: 2, registered: 2, paid: 1 },
      { variant: 'b', view: 1, cta: 1, registered: 0, paid: 0 },
    ]);
  });

  it('leaves out the steps before the window', async () => {
    await t.app.get(LANDING_EVENTS).record(step('v1', 'view'));
    await t.clock.advance(86_400_000);
    expect(await t.app.get(LANDING_EVENTS).funnel(link.id, { from: t.clock.date(), to: null })).toEqual([]);
  });
});
