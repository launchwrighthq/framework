// The TS half of the cross-language test (modules/auth/py/tests/integration/test_cross_language.py).
// Usage: node --import tsx cross-writer.mts <postgres url> <out dir> <name suffix>
// Creates the auth tables under unique names, writes users and sessions through SessionService,
// writes <out dir>/snapshot.json, and prints each token with what TS `verify` gives, as one JSON line.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import type { AuditLog } from '@launchwrighthq/audit';
import { buildSnapshot, createDb, diffSnapshots, EMPTY_SNAPSHOT } from '@launchwrighthq/db';
import type { RbacService } from '@launchwrighthq/rbac';
import { type AuthActivity, authTables, devices, SessionService, sessions, UserRepository, users as usersTable } from '../../src/index.mts';

const [url, out, suffix] = process.argv.slice(2);
if (!url || !out || !suffix) throw new Error('usage: cross-writer.mts <postgres url> <out dir> <name suffix>');

const TENANT = '0190f0f0-0000-7000-8000-00000000000a';
const keys = ['users', 'identities', 'visitors', 'devices', 'sessions', 'magic_links', 'email_codes', 'totp', 'recovery_codes', 'trusted_browsers', 'link_tokens', 'merges', 'events'];
const map = { auth: Object.fromEntries(keys.map((k) => [k, `lwauth_${k}_${suffix}`])) };
const snapshot = buildSnapshot(authTables, map);
await writeFile(join(out, 'snapshot.json'), `${JSON.stringify(snapshot, null, 2)}\n`);

const db = await createDb({ driver: 'pg', url, tables: map });
try {
  for (const statement of await diffSnapshots(EMPTY_SNAPSHOT, snapshot)) await db.execute(sql.raw(statement));
  const users = new UserRepository(db);
  const store = new SessionService(
    db,
    { cookie: '__Host-lw_session', idleMs: 7 * 86_400_000, absoluteMs: 30 * 86_400_000, touchMs: 60_000, shortMs: 86_400_000, impersonationIdleMs: 30 * 60_000, impersonationAbsoluteMs: 8 * 3_600_000 },
    { rbac: {} as RbacService, audit: {} as AuditLog, activity: {} as AuthActivity },
  );
  const ada = await users.create(TENANT, { email: 'ada@example.com' });
  const admin = await users.create(TENANT, { email: 'admin@example.com' });
  const blocked = await users.create(TENANT, { email: 'blocked@example.com' });
  const make = (userId: string, kind: 'user' | 'impersonation' = 'user') =>
    store.create({ tenantId: TENANT, userId, method: 'test', place: {}, kind, ...(kind === 'impersonation' ? { impersonatorId: admin.id } : {}) });
  const shift = (id: string, set: Partial<typeof sessions.$inferInsert>) => db.update(sessions).set(set).where(eq(sessions.id, id));
  const ago = (ms: number) => new Date(Date.now() - ms);

  const live = await make(ada.id);
  const imp = await make(ada.id, 'impersonation');
  const revoked = await make(ada.id);
  await shift(revoked.session.id, { revokedAt: new Date() });
  const idle = await make(ada.id);
  await shift(idle.session.id, { lastSeenAt: ago(8 * 86_400_000) });
  const impIdle = await make(ada.id, 'impersonation');
  await shift(impIdle.session.id, { lastSeenAt: ago(31 * 60_000) });
  const impFresh = await make(ada.id, 'impersonation');
  await shift(impFresh.session.id, { lastSeenAt: ago(29 * 60_000) });
  const old = await make(ada.id);
  await shift(old.session.id, { expiresAt: ago(1000) });
  const gone = await make(blocked.id);
  await users.setStatus(TENANT, blocked.id, 'blocked');

  const named = { live, imp, revoked, idle, impIdle, impFresh, old, gone };
  const cases = [];
  for (const [name, { token }] of Object.entries(named)) {
    const s = await store.verify(token);
    cases.push({ name, token, ts: s === null ? null : { userId: s.userId, tenantId: s.tenantId, impersonatorId: s.impersonatorId } });
  }
  cases.push({ name: 'malformed', token: 'not-a-token', ts: null });

  // A bearer session, a merged tombstone, and the time zone of a device report.
  const bearer = await store.create({ tenantId: TENANT, userId: ada.id, method: 'test', place: {}, transport: 'bearer' });
  const folded = await users.create(TENANT, { email: 'folded@example.com' });
  await db.update(usersTable).set({ status: 'merged', mergedIntoId: ada.id, email: null }).where(eq(usersTable.id, folded.id));
  await db.insert(devices).values({ tenantId: TENANT, userId: ada.id, deviceKey: 'cross-key-0001', timezone: 'Europe/Lisbon', tzSource: 'client', firstSeenAt: new Date(), lastSeenAt: new Date() });
  const extra = { bearer: bearer.token, bearerTs: (await store.verify(bearer.token, { transport: 'bearer' }))?.userId ?? null, folded: folded.id, zone: 'Europe/Lisbon' };
  process.stdout.write(`${JSON.stringify({ cases, ada: ada.id, admin: admin.id, tenant: TENANT, ...extra })}\n`);
} finally {
  await db.close();
}
