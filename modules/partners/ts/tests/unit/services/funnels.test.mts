import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PartnerRow } from '../../../src/schema.mts';
import { PARTNER_FACTS, PARTNER_FUNNELS, PARTNER_GOALS } from '../../../src/services/registries-tokens.mts';
import { type GrowthApp, growthApp, SYSTEM, TENANT } from '../../support/growth.mts';

let t: GrowthApp;
let partner: PartnerRow;
beforeEach(async () => {
  t = await growthApp();
  partner = await t.partner((await t.signUp('owner')).userId);
});
afterEach(async () => {
  await t.close();
});

const fact = (userId: string | null, kind: string, subject = '', at?: Date) =>
  t.app.get(PARTNER_FACTS).record({ tenantId: TENANT, partnerId: partner.id, userId, kind, subject, ...(at !== undefined ? { at } : {}) });
const counts = async (funnel: string, opts: { goals?: boolean; from?: Date } = {}) =>
  (await t.app.get(PARTNER_FUNNELS).read(partner.id, { funnel, window: { from: opts.from ?? null, to: null }, goals: opts.goals ?? false })).steps.map((s) => [s.key, s.people]);

describe('FunnelService.read', () => {
  it('counts each person at a step, also without the earlier steps', async () => {
    const [a, b] = [randomUUID(), randomUUID()];
    await fact(null, 'link.clicked', 'k:ad-1');
    await fact(a, 'link.clicked', 'k:ad-2');
    await fact(a, 'user.registered');
    await fact(b, 'user.paid_first');
    await fact(b, 'user.paid', 'p1');
    await fact(b, 'user.paid', 'p2');
    await fact(a, 'user.paid', 'p3');
    expect(await counts('link')).toEqual([
      ['opened', 2],
      ['registered', 1],
      ['checkout', 0],
      ['paid', 1],
      ['paid_again', 1],
    ]);
  });

  it('adds one step per live goal and reads a product funnel', async () => {
    await t.app.get(PARTNER_GOALS).create(partner, { name: 'Email', condition: { kind: 'email_added' } }, SYSTEM);
    const a = randomUUID();
    await fact(a, 'goal.1');
    await fact(a, 'content.started_first');
    expect((await counts('link', { goals: true })).at(-1)).toEqual(['goal.1', 1]);
    expect(await counts('listening')).toEqual([['started', 1]]);
  });

  it('counts only the facts of the window', async () => {
    await fact(randomUUID(), 'user.registered', '', new Date('2026-01-01T00:00:00Z'));
    await fact(randomUUID(), 'user.registered', '', new Date('2026-06-01T00:00:00Z'));
    expect((await counts('link', { from: new Date('2026-03-01T00:00:00Z') }))[1]).toEqual(['registered', 1]);
  });

  it('refuses an unknown funnel', async () => {
    await expect(counts('watching')).rejects.toMatchObject({ code: 'partners.funnel.unknown' });
  });
});
