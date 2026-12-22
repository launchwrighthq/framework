import type { Db } from '@launchwrighthq/db';
import { createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { CONTENT_NOW, type ContentNowProvider, contentNowOf, type OnlineUser } from '../../../src/services/content-now.mts';
import { registerRealtime } from '../../../src/services/realtime-provider.mts';
import { partnersRegistry } from '../../../src/services/registries.mts';

const db = {} as Db;
const TENANT = '0190f0f0-0000-7000-8000-00000000000a';
const USERS: OnlineUser[] = [
  { userId: 'u-1', meta: { item: 's-1' } },
  { userId: 'u-2', meta: { item: 's-2' } },
];

const provider = (name: string, items: Awaited<ReturnType<ContentNowProvider['now']>>): ContentNowProvider => ({ name, label: name === 'show' ? 'Show' : 'Episode', now: () => Promise.resolve(items) });

function bareApp() {
  const app = createApp({ providers: [], config: {} });
  registerRealtime(app);
  return app;
}

describe('CONTENT_NOW', () => {
  it('takes a provider of the product', () => {
    const app = bareApp();
    app.get(CONTENT_NOW).register(provider('show', []));
    expect(app.get(CONTENT_NOW).list().map((p) => p.name)).toEqual(['show']);
  });

  it('refuses a second provider of one kind', () => {
    const app = bareApp();
    app.get(CONTENT_NOW).register(provider('show', []));
    expect(() => app.get(CONTENT_NOW).register(provider('show', []))).toThrow(expect.objectContaining({ code: 'partners.content_now.duplicate' }));
  });
});

describe('contentNowOf', () => {
  it('merges the rows of every provider with the most users first', async () => {
    const registry = partnersRegistry<ContentNowProvider>('content_now');
    registry.register(provider('show', [{ key: 's-1', title: 'Midnight Files', art: null, count: 2 }, { key: 's-9', title: 'Empty show', art: null, count: 0 }]));
    registry.register(provider('episode', [{ key: 'e-4', title: 'Episode 4', art: 'https://cdn.podcasts.example/e4.jpg', count: 5 }]));
    const rows = await contentNowOf(registry, { db, tenantId: TENANT, users: USERS }, 10);
    expect(rows.map((r) => [r.kind, r.key, r.count])).toEqual([
      ['episode', 'e-4', 5],
      ['show', 's-1', 2],
    ]);
    expect(rows[0]?.kindLabel).toBe('Episode');
  });

  it('asks no provider when nobody is online', async () => {
    const registry = partnersRegistry<ContentNowProvider>('content_now');
    let asked = 0;
    registry.register({ name: 'show', label: 'Show', now: () => ((asked += 1), Promise.resolve([])) });
    expect(await contentNowOf(registry, { db, tenantId: TENANT, users: [] }, 10)).toEqual([]);
    expect(asked).toBe(0);
  });

  it('names the provider that failed', async () => {
    const registry = partnersRegistry<ContentNowProvider>('content_now');
    registry.register({ name: 'show', label: 'Show', now: () => Promise.reject(new Error('catalogue down')) });
    await expect(contentNowOf(registry, { db, tenantId: TENANT, users: USERS }, 10)).rejects.toMatchObject({ code: 'partners.content_now.failed', context: { provider: 'show' } });
  });
});
