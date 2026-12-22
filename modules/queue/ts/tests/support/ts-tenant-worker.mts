// One worker process of the tenant test. It writes one note per job, and holds each job until a
// second process wrote a note too. It stops on SIGTERM.
// Usage: node --import tsx ts-tenant-worker.mts <database url>
import { acrossTenants, createDb, DB } from '@launchwrighthq/db';
import { createContainer, systemClock, z } from '@launchwrighthq/kernel';
import { job, QueueManager } from '../../src/index.mts';
import { NOTE_KIND, notes } from './tenant-notes.mts';

const [url] = process.argv.slice(2);
if (!url) throw new Error('usage: ts-tenant-worker.mts <database url>');

const db = await createDb({ driver: 'pg', url });
const container = createContainer();
container.instance(DB, db);
const queue = new QueueManager({ default: 'postgres', scheduler: { enabled: false } }, container);
queue.register(
  job({
    kind: NOTE_KIND,
    schema: z.object({ text: z.string() }),
    async handle({ text }) {
      await db.insert(notes).values({ text, pid: process.pid });
      const processes = () => acrossTenants('count the worker processes', () => db.selectDistinct({ pid: notes.pid }).from(notes));
      while ((await processes()).length < 2) await systemClock.sleep(20);
      return { texts: (await db.select({ text: notes.text }).from(notes)).map((n) => n.text) };
    },
  }),
);
const worker = queue.worker({ concurrency: 3, pollMs: 20 });
process.once('SIGTERM', () => {
  void worker.stop().then(() => db.close());
});
worker.start();
