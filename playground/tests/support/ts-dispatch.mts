// The TS half of the cross-language checks. It applies the playground migrations to the test
// Postgres database of the URL (a new one per run) and creates a user with an email and the
// extension column `nickname`. Then it dispatches `playground.greet` and `playground.transcribe`
// through QUEUE as remote jobs: the kind contracts of contracts/jobs/kinds/ name the app `ai` as
// owner, so TS has no handler. With `--user-only` it creates the user and dispatches nothing.
// Usage: node --import tsx ts-dispatch.mts <database url> [--user-only]
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb, DB, DEFAULT_TENANT_ID, migrate } from '@launchwrighthq/db';
import { createContainer } from '@launchwrighthq/kernel';
import { QueueManager, queueConfig, remoteJob } from '@launchwrighthq/queue';
import { appUsers } from '@playground/db/extend/auth';

const [url, mode] = process.argv.slice(2);
if (!url) throw new Error('usage: ts-dispatch.mts <database url> [--user-only]');

const PLAYGROUND = join(dirname(fileURLToPath(import.meta.url)), '../..');
const greet = remoteJob<{ user_id: string }>('playground.greet');
const transcribe = remoteJob<{ voice_id: string; user_id: string }>('playground.transcribe');

const db = await createDb({ driver: 'pg', url });
try {
  await migrate(db, join(PLAYGROUND, 'packages/db/migrations'));
  const [user] = await db.insert(appUsers).values({ tenantId: DEFAULT_TENANT_ID, email: 'ada@playground.test', displayName: 'Ada', nickname: 'Nick' }).returning();
  if (!user) throw new Error('no user row');
  const out: Record<string, string> = { userId: user.id };
  if (mode !== '--user-only') {
    const container = createContainer();
    container.instance(DB, db);
    const queue = new QueueManager(queueConfig.parse({ default: 'postgres', kinds: { root: PLAYGROUND } }), container);
    out['greetId'] = await queue.dispatch(greet, { user_id: user.id }, { tenantId: DEFAULT_TENANT_ID });
    out['transcribeId'] = await queue.dispatch(transcribe, { voice_id: 'v1', user_id: user.id }, { tenantId: DEFAULT_TENANT_ID });
  }
  process.stdout.write(`${JSON.stringify(out)}\n`);
} finally {
  await db.close();
}
