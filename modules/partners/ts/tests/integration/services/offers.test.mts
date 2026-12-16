// The offer caps under two replicas: on the test Postgres, two pools take the last offer under a
// cap at once, and the lock on the partner row lets one of them give it.
import { randomUUID } from 'node:crypto';
import { createDb, type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { z } from '@launchwrighthq/kernel';
import { claims, referralsTables } from '@launchwrighthq/referrals/schema';
import { afterAll, describe, expect, it } from 'vitest';
import { links, partners, partnersTables } from '../../../src/schema.mts';
import { OfferService } from '../../../src/services/offers.mts';
import { type OfferClaim, type OfferKind, partnersRegistry } from '../../../src/services/registries.mts';

const TENANT = DEFAULT_TENANT_ID;
const worker = await committedDb({ tables: [...partnersTables, ...referralsTables] });
const open: Db[] = [];
const granted: OfferClaim[] = [];

afterAll(async () => {
  for (const db of open) await db.close();
});

/** The offer service of one replica: its own pool, the same offer kinds as every replica. */
async function replica(): Promise<OfferService> {
  const db = await createDb({ driver: 'pg', url: worker.url });
  open.push(db);
  const offers = partnersRegistry<OfferKind>('offer_kind');
  offers.register({ name: 'bonus_hours', label: 'Bonus hours', fields: z.object({ hours: z.number().int() }), claim: async (input) => void granted.push(input) });
  return new OfferService(db, { offers });
}

/** A partner with one offer link, its caps, and one claim without an offer per invitee. */
async function seed(caps: { offersMax?: number; offersPerDay?: number }, invitees: number) {
  const ownerId = randomUUID();
  const [partner] = await worker.db.insert(partners).values({ tenantId: TENANT, slug: `p${randomUUID().slice(0, 8)}`, name: 'Acme', ownerId, createdBy: 'test', ...caps }).returning();
  const partnerId = partner?.id as string;
  const [link] = await worker.db
    .insert(links)
    .values({ tenantId: TENANT, partnerId, code: 1, name: 'Offer', token: randomUUID(), createdBy: 'test', offer: { kind: 'bonus_hours', fields: { hours: 1 }, limit: null } })
    .returning();
  const linkId = link?.id as string;
  const rows = await worker.db
    .insert(claims)
    .values(Array.from({ length: invitees }, () => ({ tenantId: TENANT, inviterId: ownerId, inviteeId: randomUUID(), linkToken: link?.token as string, partnerLinkId: linkId })))
    .returning();
  return rows.map((c) => ({ userId: c.inviteeId, found: { partnerId, linkId, claimId: c.id, claimedAt: c.claimedAt, clickId: null, params: null } }));
}

describe('OfferService.take under two replicas', () => {
  it('gives one offer when two replicas take the last offer under the lifetime cap at once', async () => {
    const [a, b] = [await replica(), await replica()];
    const [one, two] = await seed({ offersMax: 1 }, 2);
    if (one === undefined || two === undefined) throw new Error('seed gave no claims');
    granted.length = 0;
    const out = await Promise.all([a.take(TENANT, one.userId, one.found), b.take(TENANT, two.userId, two.found)]);
    expect(out.filter((o) => o !== null)).toHaveLength(1);
    expect(granted).toHaveLength(1);
  });

  it('gives one offer when two replicas take the last offer of the day at once', async () => {
    const [a, b] = [await replica(), await replica()];
    const [one, two] = await seed({ offersPerDay: 1 }, 2);
    if (one === undefined || two === undefined) throw new Error('seed gave no claims');
    granted.length = 0;
    const out = await Promise.all([a.take(TENANT, one.userId, one.found), b.take(TENANT, two.userId, two.found)]);
    expect(out.filter((o) => o !== null)).toHaveLength(1);
    expect(granted).toHaveLength(1);
  });
});
