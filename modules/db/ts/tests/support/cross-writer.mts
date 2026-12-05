// The TS half of the cross-language test (modules/db/py/tests/test_cross_language.py).
// Usage: node --import tsx cross-writer.mts <postgres url> <out dir> <name suffix>
// Creates the fixture tables under unique names, writes rows through Drizzle, writes
// <out dir>/snapshot.json, and prints the written rows as one JSON line.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { buildSnapshot, createDb, diffSnapshots, EMPTY_SNAPSHOT, scopedQuery, tenantScope } from '../../src/index.mts';
import { users } from './auth-schema.mts';
import { appUsers } from './project-files/extend/auth.mts';
import { articles } from './project-files/schema/articles.mts';

const [url, out, suffix] = process.argv.slice(2);
if (!url || !out || !suffix) throw new Error('usage: cross-writer.mts <postgres url> <out dir> <name suffix>');

const TENANT = '0190f0f0-0000-7000-8000-00000000000a';
const map = { auth: { users: `lwdb_users_${suffix}` }, app: { articles: `lwdb_articles_${suffix}` } };
const snapshot = buildSnapshot([users, appUsers, articles], map);
await writeFile(join(out, 'snapshot.json'), `${JSON.stringify(snapshot, null, 2)}\n`);

const db = await createDb({ driver: 'pg', url, tables: map });
try {
  for (const statement of await diffSnapshots(EMPTY_SNAPSHOT, snapshot)) await db.execute(sql.raw(statement));
  const scope = tenantScope(TENANT);
  const [ann] = await scopedQuery(db, appUsers, scope).insert({
    displayName: 'Ann',
    email: 'ann@example.test',
    credits: 7,
    proUntil: new Date('2030-01-02T03:04:05.000Z'),
  });
  if (!ann) throw new Error('no user row');
  const [intro] = await scopedQuery(db, articles, scope).insert({ ownerId: ann.id, name: 'Intro', price: 1999 });
  if (!intro) throw new Error('no article row');
  process.stdout.write(`${JSON.stringify({ tenantId: TENANT, user: { id: ann.id }, article: { id: intro.id } })}\n`);
} finally {
  await db.close();
}
