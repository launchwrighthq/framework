// The TS half of the result path. It boots the playground app on the test Postgres database of
// the URL, so the providers of the domain modules add their outbox listeners, and runs the outbox
// relay until no row is due. The events that the Python app wrote then reach the TS listeners.
// Usage: node --import tsx ts-relay.mts <database url>
import { jsonLogger } from '@launchwrighthq/kernel';
import { OUTBOX } from '@launchwrighthq/queue';
import { createPlaygroundApp, playgroundSections } from '../../apps/api/src/main.mts';
import { withoutClientBuild } from './playground.mts';

const [url] = process.argv.slice(2);
if (!url) throw new Error('usage: ts-relay.mts <database url>');

const sections = playgroundSections();
const app = await createPlaygroundApp({ sections: withoutClientBuild({ ...sections, db: { ...(sections['db'] as object), driver: 'pg', url } }), logger: jsonLogger({ write: (line: string) => void process.stderr.write(`${line}\n`) }) });
await app.boot();
try {
  let delivered = 0;
  for (let taken = await app.get(OUTBOX).relay(); taken > 0; taken = await app.get(OUTBOX).relay()) delivered += taken;
  process.stdout.write(`${JSON.stringify({ delivered })}\n`);
} finally {
  await app.shutdown();
}
