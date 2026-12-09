import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { buildSnapshot, DB, diffSnapshots, type Snapshot } from '@launchwrighthq/db';
import { afterEach, describe, expect, it } from 'vitest';
import { authTables, SESSIONS, USERS } from '../../../src/index.mts';
import { randomToken, sha256Hex } from '../../../src/services/crypto.mts';
import { closeApps, TENANT, testApp } from '../../support/app.mts';

afterEach(closeApps);

/** The schema of `auth` as it was without column `sessions.audience`. */
function withoutAudience(current: Snapshot): Snapshot {
  return {
    ...current,
    tables: current.tables.map((t) => (t.identifier === 'auth_sessions' ? { ...t, columns: t.columns.filter((c) => c.name !== 'audience') } : t)),
  };
}

describe('sessions', () => {
  it('keeps a session made before the audience column live in the audience default', async () => {
    const t = await testApp({ auth: { sessions: { audiences: { operator: { cookie: '__Host-lw_operator' } } } } });
    const db = t.app.get(DB);
    const user = await t.app.get(USERS).create(TENANT, { email: 'ada@example.com' });
    const current = buildSnapshot(authTables);
    const migration = await diffSnapshots(withoutAudience(current), current);
    expect(migration).toEqual(['ALTER TABLE "auth_sessions" ADD COLUMN "audience" text DEFAULT \'default\' NOT NULL;']);

    await db.execute(sql.raw('ALTER TABLE "auth_sessions" DROP COLUMN "audience"'));
    const token = randomToken(32);
    await db.execute(
      sql`insert into auth_sessions (id, tenant_id, user_id, token_hash, method, last_seen_at, expires_at)
          values (${randomUUID()}, ${TENANT}, ${user.id}, ${sha256Hex(token)}, 'magic-link', now(), now() + interval '1 day')`,
    );
    for (const statement of migration) await db.execute(sql.raw(statement));

    const sessions = t.app.get(SESSIONS);
    expect(await sessions.verify(token)).toMatchObject({ userId: user.id, audience: 'default', revokedAt: null });
    expect(await sessions.verify(token, { audience: 'operator' })).toBeNull();
  });
});
