// Requests and jobs of two tenants in one app on the test Postgres.
import { asTenant, col, currentTenant, DB, dbProvider, DEFAULT_TENANT_ID, table } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { buildHonoApp, httpProvider, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp, jsonLogger, z } from '@launchwrighthq/kernel';
import { ACTIVE_TENANTS, job, jobs, QUEUE, queueProvider, queueTables } from '@launchwrighthq/queue';
import { type Actor, rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { asc } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { domains, tenancyProvider, TENANTS, tenants } from '../../src/index.mts';

const SYSTEM: Actor = { userId: 'system', tenantId: DEFAULT_TENANT_ID, via: 'system' };
const notes = table('tenancy_test', 'notes', { id: col.id(), text: col.text().unique() }, { tenant: true });
const { db, url } = await committedDb({ tables: [tenants, domains, roles, rolePermissions, userRoles, ...queueTables, notes] });

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

const copyNote = job({
  kind: 'tenancy_test.copy_note',
  schema: z.object({ text: z.string() }),
  async handle({ text }, ctx) {
    await ctx.container.get(DB).insert(notes).values({ text: `${text} copy` });
  },
});

/** The API of the test. No handler names a tenant. */
const api = routes((r) => {
  r.post('/notes', async ({ ctx, input }) => {
    const { text } = input as { text: string };
    await ctx.get(DB).transaction(async (tx) => {
      await tx.insert(notes).values({ text });
      await ctx.get(QUEUE).dispatch(copyNote, { text }, { tx });
    });
    return { tenant: currentTenant() };
  });
  r.get('/notes', async ({ ctx }) => (await ctx.get(DB).select({ text: notes.text }).from(notes).orderBy(asc(notes.text))).map((n) => n.text));
  r.get('/stream', ({ ctx }) => {
    let offset = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const [row] = await ctx.get(DB).select({ text: notes.text }).from(notes).orderBy(asc(notes.text)).limit(1).offset(offset++);
        if (row === undefined) controller.close();
        else controller.enqueue(new TextEncoder().encode(`${row.text}\n`));
      },
    });
    return new Response(body);
  });
});

async function boot() {
  const app = createApp({
    providers: [dbProvider, rbacProvider, httpProvider, fixedSizingProvider, queueProvider, tenancyProvider],
    config: {
      db: { driver: 'pg', url },
      http: { csrf: false },
      tenancy: { resolve: { order: ['host'], drivers: { host: { baseDomains: ['example.com'] } } } },
    },
    env: 'test',
    logger: jsonLogger({ write: () => undefined }),
  });
  apps.push(app);
  await app.boot();
  const acme = await app.get(TENANTS).create(SYSTEM, { slug: 'acme', name: 'Acme' });
  const beta = await app.get(TENANTS).create(SYSTEM, { slug: 'beta', name: 'Beta' });
  const hono = buildHonoApp(app, [api]);
  const ask = (slug: string, path: string, body?: object) =>
    hono.request(`https://${slug}.example.com${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { app, ids: { acme: acme.id, beta: beta.id }, ask };
}

const SLUGS = ['acme', 'beta'] as const;
const TEXTS = ['a', 'b', 'c', 'd', 'e'];

describe('one app with two tenants on Postgres', () => {
  it('keeps parallel requests, their streams and their jobs in the tenant of the host', async () => {
    const { app, ids, ask } = await boot();
    const writes = TEXTS.flatMap((text) => SLUGS.map(async (slug) => (await ask(slug, '/notes', { text })).json()));
    expect(await Promise.all(writes)).toEqual(TEXTS.flatMap(() => SLUGS.map((slug) => ({ tenant: ids[slug] }))));
    await ask('beta', '/notes', { text: 'only beta' });

    // Two workers take the jobs at once, each with several slots.
    const workers = [1, 2].map(() => app.get(QUEUE).worker({ kinds: [copyNote.kind], concurrency: 6 }));
    const taken = await Promise.all(workers.map((w) => w.runOnce()));
    expect(taken.reduce((a, b) => a + b, 0)).toBe(TEXTS.length * 2 + 1);

    const acme = TEXTS.flatMap((text) => [text, `${text} copy`]);
    const wanted = { acme, beta: [...acme, 'only beta', 'only beta copy'] };
    const reads = Array.from({ length: 20 }, (_, i) => SLUGS[i % 2] ?? 'acme');
    expect(await Promise.all(reads.map(async (slug) => (await ask(slug, '/notes')).json()))).toEqual(reads.map((slug) => wanted[slug]));
    expect(await Promise.all(reads.map(async (slug) => (await ask(slug, '/stream')).text()))).toEqual(reads.map((slug) => wanted[slug].map((t) => `${t}\n`).join('')));
  });

  it('writes the tenant of a request into the job row', async () => {
    const { ids, ask } = await boot();
    await ask('acme', '/notes', { text: 'x' });
    expect(await db.select({ tenantId: jobs.tenantId }).from(jobs)).toEqual([{ tenantId: ids.acme }]);
    expect(await asTenant(ids.beta, () => db.$count(notes))).toBe(0);
  });

  it('gives the queue the active tenants, and a suspended tenant leaves the list', async () => {
    const { app, ids } = await boot();
    const active = app.get(ACTIVE_TENANTS);
    expect(await active()).toEqual([ids.acme, ids.beta, DEFAULT_TENANT_ID]);
    await app.get(TENANTS).setStatus(SYSTEM, ids.beta, 'suspended');
    expect(await active()).toEqual([ids.acme, DEFAULT_TENANT_ID]);
  });
});
