import { T1 } from '@launchwrighthq/console/testing';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACQUISITIONS, AUDIENCE_SOURCES, audienceAcquisitions, type SourceInput, type SourceRule, SourceRuleRegistry } from '../../../src/index.mts';
import { type AudienceTest, ago, bootAudience, seedUser } from '../../support/app.mts';

const partnerRule: SourceRule = { name: 'partner', source: 'partner', match: (input) => input.referral?.linkKind === 'partner' };

describe('SourceRuleRegistry', () => {
  it('refuses a second rule of one name', () => {
    const registry = new SourceRuleRegistry().register(partnerRule);
    expect(() => registry.register({ ...partnerRule, source: 'other' })).toThrow(expect.objectContaining({ code: 'audience.source.duplicate' }));
  });
});

describe('AcquisitionService.record with a registered rule', () => {
  let t: AudienceTest;
  beforeEach(async () => {
    t = await bootAudience({ audience: { sources: [{ name: 'promo', source: 'promo', match: (input: SourceInput) => input.utmSource === 'promo' }] } });
  });
  afterEach(async () => {
    await t.close();
  });

  it('classifies an arrival by a rule that a module registers after boot', async () => {
    t.app.get(AUDIENCE_SOURCES).register(partnerRule);
    const id = await seedUser(t.db, { tenantId: T1, createdAt: ago(1), visitor: { referral: { token: 'r_0123456789', linkKind: 'partner' } } });
    await t.app.get(ACQUISITIONS).record(T1, id);
    const [row] = await t.db.select().from(audienceAcquisitions).where(eq(audienceAcquisitions.userId, id));
    expect(row).toMatchObject({ source: 'partner', channel: 'partner', rule: 'partner' });
  });

  it('runs the config rules before the registered rules', async () => {
    t.app.get(AUDIENCE_SOURCES).register({ name: 'late', source: 'late', match: () => true });
    const id = await seedUser(t.db, { tenantId: T1, createdAt: ago(1), visitor: { touch: { utm: { utm_source: 'promo' } } } });
    await t.app.get(ACQUISITIONS).record(T1, id);
    const [row] = await t.db.select().from(audienceAcquisitions).where(eq(audienceAcquisitions.userId, id));
    expect(row).toMatchObject({ source: 'promo', rule: 'promo' });
  });
});
