// The entitlement store on PGlite: the audit row of an actor's change commits with the change.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import type { Actor } from '@launchwrighthq/rbac';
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
