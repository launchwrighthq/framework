// LandingService on the queue of `approvals`: a private landing publishes at once, a public one
// and "make public" wait for a `partners.landing` request, and each decision is safe to run twice.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PartnerRow } from '../../../src/schema.mts';
import { LANDING_GALLERY, PARTNER_LANDINGS } from '../../../src/services/landings-provider.mts';
import { LANDING_KIND } from '../../../src/services/landings.mts';
import { actorOf, type LandingsApp, landingsApp, samplePage, TENANT } from '../../support/landings.mts';

let t: LandingsApp;
let partner: PartnerRow;
let reviewer: string;

const owner = () => actorOf(partner.ownerId);
const service = () => t.app.get(PARTNER_LANDINGS);
const draft = (page: unknown = samplePage()) => service().create({ tenantId: TENANT, partnerId: partner.id, subject: { kind: 'podcast', key: 'p1' }, template: 'generic', page }, owner());
const decide = (id: string, decision: 'approve' | 'reject', reason?: string) => t.queue.review(id, decision, actorOf(reviewer), reason);

beforeEach(async () => {
  t = await landingsApp();
  partner = await t.partner((await t.signUp('owner')).userId);
  reviewer = (await t.signUp('reviewer')).userId;
  await t.grant(reviewer, ['approvals.read', 'approvals.review', 'landings.write']);
});

afterEach(async () => {
  await t.close();
});

describe('LandingService.create', () => {
  it('refuses an unknown template, an item without assets and a wrong page', async () => {
    const base = { tenantId: TENANT, partnerId: partner.id, subject: { kind: 'podcast', key: 'p1' } };
    await expect(service().create({ ...base, template: 'nope' }, owner())).rejects.toMatchObject({ status: 400, code: 'partners.landing.template' });
    await expect(service().create({ ...base, subject: { kind: 'podcast', key: 'p9' }, template: 'generic' }, owner())).rejects.toMatchObject({ code: 'partners.landing.subject' });
    await expect(service().create({ ...base, template: 'generic', page: { variants: [] } }, owner())).rejects.toMatchObject({ code: 'partners.landing.page' });
  });
});

describe('LandingService.publish', () => {
  it('publishes a private landing at once with no request', async () => {
    const made = await draft();
    const live = await service().publish(TENANT, made.id, 'private', owner());
    expect(live).toMatchObject({ state: 'live', liveGeneration: 1, public: false, askedFor: null, requestId: null });
    expect(live.livePage).toEqual(made.page);
    expect(await t.queue.list(actorOf(reviewer), { kinds: [LANDING_KIND] })).toEqual([]);
  });

  it('opens one request for a public landing and answers the same row on a second publish', async () => {
    const made = await draft();
    const asked = await service().publish(TENANT, made.id, 'public', owner());
    expect(asked).toMatchObject({ state: 'draft', askedFor: 'public', public: false, liveGeneration: null });
    const again = await service().publish(TENANT, made.id, 'public', owner());
    expect(again.requestId).toBe(asked.requestId);
    const req = await t.queue.get(actorOf(reviewer), asked.requestId ?? '');
    expect(req).toMatchObject({ kind: LANDING_KIND, state: 'pending', orgId: partner.id, subject: made.id, requestedBy: partner.ownerId });
    expect((await t.app.get(LANDING_GALLERY).card(partner, made.id)).pill).toBe('review');
  });

  it('makes the landing live and public on approval', async () => {
    const made = await draft();
    const asked = await service().publish(TENANT, made.id, 'public', owner());
    await decide(asked.requestId ?? '', 'approve');
    expect(await service().get(TENANT, made.id)).toMatchObject({ state: 'live', public: true, liveGeneration: 1, askedFor: null, requestId: null });
  });

  it('rejects a landing that never served, with the reason', async () => {
    const made = await draft();
    const asked = await service().publish(TENANT, made.id, 'public', owner());
    await decide(asked.requestId ?? '', 'reject', 'The hook names a price.');
    expect(await service().get(TENANT, made.id)).toMatchObject({ state: 'rejected', reason: 'The hook names a price.', liveGeneration: null, askedFor: null });
  });

  it('keeps a live private landing serving when "make public" is refused', async () => {
    const made = await draft();
    await service().publish(TENANT, made.id, 'private', owner());
    const asked = await service().publish(TENANT, made.id, 'public', owner());
    expect(asked).toMatchObject({ askedFor: 'public', state: 'live' });
    await decide(asked.requestId ?? '', 'reject', 'Not for every partner.');
    expect(await service().get(TENANT, made.id)).toMatchObject({ state: 'live', public: false, liveGeneration: 1, reason: 'Not for every partner.' });
  });

  it('serves the old generation of a public landing until the new one is approved', async () => {
    const made = await draft();
    await decide((await service().publish(TENANT, made.id, 'public', owner())).requestId ?? '', 'approve');
    await service().saveDraft(TENANT, made.id, 2, samplePage(['a', 'b', 'c']), owner());
    const asked = await service().publish(TENANT, made.id, 'private', owner());
    expect(asked).toMatchObject({ askedFor: 'generation', generation: 2, liveGeneration: 1 });
    await decide(asked.requestId ?? '', 'approve');
    const after = await service().get(TENANT, made.id);
    expect(after).toMatchObject({ liveGeneration: 2, public: true, askedFor: null });
    expect(after.livePage).toEqual(after.page);
  });

  it('makes the generation a draft again when the partner withdraws', async () => {
    const made = await draft();
    const asked = await service().publish(TENANT, made.id, 'public', owner());
    await t.queue.withdraw(asked.requestId ?? '', owner(), { org: partner.id });
    expect(await service().get(TENANT, made.id)).toMatchObject({ state: 'draft', askedFor: null, requestId: null });
  });
});

describe('LandingService.saveDraft', () => {
  it('refuses a page while its generation waits for review and a generation out of turn', async () => {
    const made = await draft();
    await service().publish(TENANT, made.id, 'public', owner());
    await expect(service().saveDraft(TENANT, made.id, 1, samplePage(), owner())).rejects.toMatchObject({ status: 409, code: 'partners.landing.review' });
    await expect(service().saveDraft(TENANT, made.id, 3, samplePage(), owner())).rejects.toMatchObject({ status: 409, code: 'partners.landing.generation' });
  });
});
