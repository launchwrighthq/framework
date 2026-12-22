// The entitlement store on PGlite: the audit row of an actor's change commits with the change, a
// grant that follows the running rows, and a grant that runs once per source reference.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import type { Actor } from '@launchwrighthq/rbac';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EntitlementService, type Subject } from '../../../src/index.mts';
import { createPaymentsTestDb } from '../../../src/testing/index.mts';

const TENANT = '0190f0f0-0000-7000-8000-0000000000aa';
const USER: Subject = { tenantId: TENANT, type: 'user', id: 'u1' };
const ADMIN: Actor = { userId: 'admin', tenantId: TENANT };

/** An audit log that refuses every row while `down` is true. */
const audit = {
  down: false,
  async record() {
    if (this.down) throw new Error('the audit store is down');
    return {};
  },
};

let db: Db;
let service: EntitlementService;

beforeEach(async () => {
  db = await createPaymentsTestDb();
  audit.down = false;
  service = new EntitlementService({ db, audit: audit as unknown as AuditLog });
});

afterEach(async () => {
  await db.close();
});

describe('EntitlementService', () => {
  it('stores no grant when its audit row fails', async () => {
    audit.down = true;
    await expect(service.grant({ subject: USER, feature: 'pro', actor: ADMIN })).rejects.toMatchObject({ code: 'payments.audit.failed' });
    expect(await service.has(USER, 'pro')).toBe(false);
  });

  it('keeps the entitlement when the audit row of its revoke fails', async () => {
    await service.grant({ subject: USER, feature: 'pro', actor: ADMIN });
    audit.down = true;
    await expect(service.revoke({ subject: USER, feature: 'pro', actor: ADMIN })).rejects.toMatchObject({ code: 'payments.audit.failed' });
    expect(await service.has(USER, 'pro')).toBe(true);
  });
});

const DAY_MS = 86_400_000;
const START = new Date('2026-03-01T00:00:00Z');
const day = (n: number): Date => new Date(START.getTime() + n * DAY_MS);

describe('grant with after: running', () => {
  let clock: ReturnType<typeof fakeClock>;

  beforeEach(() => {
    clock = fakeClock(START.toISOString());
    service = new EntitlementService({ db, clock });
  });

  /** Grants `days` (null: no end) after the running rows, and gives the stored start and end. */
  async function follow(days: number | null): Promise<[Date, Date | null]> {
    const now = clock.date();
    const e = await service.grant({ subject: USER, feature: 'pro', after: 'running', validFrom: now, validUntil: days === null ? null : new Date(now.getTime() + days * DAY_MS) });
    return [e.validFrom, e.validUntil];
  }

  it('starts now when no row runs, else after the running row and each row that waits', async () => {
    expect(await follow(30)).toEqual([day(0), day(30)]);
    clock.advance(10 * DAY_MS);
    expect(await follow(30)).toEqual([day(30), day(60)]);
    expect(await follow(7)).toEqual([day(60), day(67)]);
    expect(await follow(null)).toEqual([day(67), null]);
  });

  it('starts now when the running row has no end', async () => {
    await service.grant({ subject: USER, feature: 'pro' });
    expect(await follow(30)).toEqual([day(0), day(30)]);
  });

  it('follows no ended or revoked row, no other feature and no other subject', async () => {
    await service.grant({ subject: USER, feature: 'pro', validFrom: day(-9), validUntil: day(-1) });
    await service.grant({ subject: USER, feature: 'pro', validUntil: day(50) });
    await service.revoke({ subject: USER, feature: 'pro' });
    await service.grant({ subject: USER, feature: 'export', validUntil: day(50) });
    await service.grant({ subject: { ...USER, id: 'u2' }, feature: 'pro', validUntil: day(50) });
    await service.grant({ subject: { ...USER, type: 'org' }, feature: 'pro', validUntil: day(50) });
    expect(await follow(30)).toEqual([day(0), day(30)]);
  });

  it('takes a gap before a later row only when all its days fit', async () => {
    await service.grant({ subject: USER, feature: 'pro', validFrom: day(20), validUntil: day(50) });
    expect(await follow(20)).toEqual([day(0), day(20)]);
    expect(await follow(1)).toEqual([day(50), day(51)]);
  });

  it('is revoked before its start', async () => {
    await follow(30);
    await follow(30);
    expect(await service.revoke({ subject: USER, feature: 'pro' })).toBe(2);
    expect(await service.has(USER, 'pro', day(40))).toBe(false);
  });
});

describe('grant with once', () => {
  const GIFT = { subject: USER, feature: 'pro', sourceRef: 'gift-1', once: true };

  it('returns the first row of the source reference, a revoked one too', async () => {
    const first = await service.grant({ ...GIFT, metadata: { campaign: 'spring' } });
    expect(await service.grant({ ...GIFT, metadata: { campaign: 'autumn' } })).toEqual(first);
    await service.revoke({ subject: USER, feature: 'pro' });
    const again = await service.grant(GIFT);
    expect(again).toMatchObject({ id: first.id, metadata: { campaign: 'spring' } });
    expect(again.revokedAt).not.toBeNull();
    expect(await service.has(USER, 'pro')).toBe(false);
  });

  it('grants again for another reference, feature, source or tenant', async () => {
    const rows = [
      await service.grant(GIFT),
      await service.grant({ ...GIFT, sourceRef: 'gift-2' }),
      await service.grant({ ...GIFT, feature: 'export' }),
      await service.grant({ ...GIFT, source: 'order' }),
      await service.grant({ ...GIFT, subject: { ...USER, tenantId: '0190f0f0-0000-7000-8000-0000000000bb' } }),
    ];
    expect(new Set(rows.map((r) => r.id)).size).toBe(5);
  });

  it('refuses a grant with no source reference', async () => {
    await expect(service.grant({ subject: USER, feature: 'pro', once: true })).rejects.toMatchObject({ code: 'payments.entitlement.once' });
  });

  it('writes one audit row for two calls', async () => {
    const first = await service.grant({ ...GIFT, actor: ADMIN });
    audit.down = true;
    expect((await service.grant({ ...GIFT, actor: ADMIN })).id).toBe(first.id);
  });
});

describe('grant with no metadata', () => {
  it('gives null in the stored row', async () => {
    expect((await service.grant({ subject: USER, feature: 'pro' })).metadata).toBeNull();
  });
});
