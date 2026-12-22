// The TS half of the GPU fleet check. It boots the playground app on the migrated test Postgres
// database of the URL. Then it saves the settings of the second argument through the console API, and
// prints the answer of `GET /v1/console/gpu/state`.
// Usage: node --import tsx ts-gpu.mts <database url> <JSON object of setting key to value>
import { randomUUID } from 'node:crypto';
import { playgroundSections } from '../../apps/api/src/main.mts';
import { bootPlayground, request, signedInGlobally } from './playground.mts';

const [url, given] = process.argv.slice(2);
if (!url || !given) throw new Error('usage: ts-gpu.mts <database url> <JSON object of setting key to value>');

const sections = playgroundSections();
const { app, hono } = await bootPlayground({ sections: { ...sections, db: { ...(sections['db'] as object), driver: 'pg', url } } });
try {
  const { cookie } = await signedInGlobally(app, ['console.enter', 'gpu.read', 'console.settings.write']);
  const changes = Object.entries(JSON.parse(given) as Record<string, unknown>).map(([key, value]) => ({ key, value }));
  if (changes.length > 0) {
    const token = randomUUID();
    const headers = { 'content-type': 'application/json', cookie: `${cookie}; __Host-lw_csrf=${token}`, 'x-csrf-token': token };
    const saved = await request(hono, '/v1/console/gpu/changes', { method: 'POST', headers, body: JSON.stringify({ environment: 'local', changes, reason: 'Fleet check' }) });
    if (!saved.ok) throw new Error(`the save answered ${saved.status}: ${await saved.text()}`);
  }
  const state = await request(hono, '/v1/console/gpu/state', { headers: { cookie } });
  process.stdout.write(`${JSON.stringify(await state.json())}\n`);
} finally {
  await app.shutdown();
}
