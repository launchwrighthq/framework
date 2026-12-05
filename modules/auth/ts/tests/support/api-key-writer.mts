// The TS half of the API key cross-language test (modules/auth/py/tests/integration/services/test_api_keys.py).
// Usage: node --import tsx api-key-writer.mts <postgres url> <out dir> <name suffix>
// Creates the `api_keys` table under a unique name, creates keys through `ApiKeyService` of `api`,
// revokes one, writes <out dir>/snapshot.json, and prints each key with what TS `verify` gives.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ApiKeyService, apiKeys } from '@launchwrighthq/api';
import { buildSnapshot, createDb, diffSnapshots, EMPTY_SNAPSHOT } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';

const [url, out, suffix] = process.argv.slice(2);
if (!url || !out || !suffix) throw new Error('usage: api-key-writer.mts <postgres url> <out dir> <name suffix>');

const TENANT = '0190f0f0-0000-7000-8000-00000000000b';
const USER = '0190f0f0-0000-7000-8000-0000000000aa';
const map = { api: { keys: `lwapi_keys_${suffix}` } };
const snapshot = buildSnapshot([apiKeys], map);
await writeFile(join(out, 'snapshot.json'), `${JSON.stringify(snapshot, null, 2)}\n`);

const db = await createDb({ driver: 'pg', url, tables: map });
try {
  for (const statement of await diffSnapshots(EMPTY_SNAPSHOT, snapshot)) await db.execute(sql.raw(statement));
  const keys = new ApiKeyService(db, { can: () => Promise.resolve(true) });
  const actor = { userId: USER, tenantId: TENANT, via: 'session' as const };
  const live = await keys.create(actor, { name: 'live', scopes: ['notes.read', 'notes.publish'] });
  const revoked = await keys.create(actor, { name: 'revoked', scopes: ['notes.read'] });
  await keys.revoke(TENANT, revoked.record.id);
  const expired = await keys.create(actor, { name: 'expired', scopes: ['notes.read'], expiresAt: new Date(Date.now() - 1000) });
  const named = { live: live.key, revoked: revoked.key, expired: expired.key, wrongSecret: `${live.key.slice(0, -1)}${live.key.endsWith('A') ? 'B' : 'A'}` };
  const cases = [];
  for (const [name, key] of Object.entries(named)) {
    const r = await keys.verify(key);
    cases.push({ name, key, ts: r === undefined ? null : { id: r.id, userId: r.userId, tenantId: r.tenantId, scopes: r.scopes } });
  }
  cases.push({ name: 'malformed', key: 'lw_short', ts: null });
  process.stdout.write(`${JSON.stringify({ cases, tenant: TENANT, user: USER })}\n`);
} finally {
  await db.close();
}
