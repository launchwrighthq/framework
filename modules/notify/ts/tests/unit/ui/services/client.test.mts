import { describe, expect, it } from 'vitest';
import { createNotifyClient, type EventSourceLike, NotifyUiError } from '../../../../src/ui/index.mts';

interface Sent {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

function fetcher(answer: Response) {
  const sent: Sent[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, method: String(init.method), headers: init.headers as Record<string, string>, ...(init.body !== undefined ? { body: String(init.body) } : {}) });
    return answer.clone();
  }) as unknown as typeof globalThis.fetch;
  return { sent, fetch };
}

describe('createNotifyClient', () => {
  it('sends a write with the CSRF token and reads the answer', async () => {
    const f = fetcher(Response.json({ read: 2, unread: 0 }));
    const client = createNotifyClient({ baseUrl: 'https://api.example.com/', fetch: f.fetch, csrf: () => 'tok' });
    expect(await client.read(['a', 'b'])).toEqual({ read: 2, unread: 0 });
    expect(f.sent[0]).toMatchObject({ url: 'https://api.example.com/v1/notifications/inbox/read', method: 'POST', headers: { 'x-csrf-token': 'tok' }, body: '{"ids":["a","b"]}' });
  });

  it('builds the inbox query and throws the code of a refusal', async () => {
    const f = fetcher(Response.json({ error: { code: 'notify.input.invalid', message: 'bad' } }, { status: 400 }));
    const client = createNotifyClient({ fetch: f.fetch, csrf: () => undefined });
    const err = await client.inbox({ unread: true, limit: 5 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotifyUiError);
    expect(err).toMatchObject({ status: 400, code: 'notify.input.invalid' });
    expect(f.sent[0]!.url).toBe('/v1/notifications/inbox?unread=1&limit=5');
  });

  it('mutes a type through POST /v1/notifications/mutes and unmutes it by id', async () => {
    const view = { id: 'm1', type: 'shop.news', subject: null, until: null, createdAt: '2026-11-13T09:00:00.000Z' };
    const added = fetcher(Response.json(view, { status: 201 }));
    const client = createNotifyClient({ fetch: added.fetch, csrf: () => 'tok' });
    expect(await client.mute('shop.news', { until: '2026-11-20T09:00:00.000Z' })).toEqual(view);
    expect(added.sent[0]).toMatchObject({ url: '/v1/notifications/mutes', method: 'POST', headers: { 'x-csrf-token': 'tok' }, body: '{"type":"shop.news","until":"2026-11-20T09:00:00.000Z"}' });
    const listed = fetcher(Response.json({ mutes: [view] }));
    expect(await createNotifyClient({ fetch: listed.fetch }).mutes()).toEqual([view]);
    expect(listed.sent[0]).toMatchObject({ url: '/v1/notifications/mutes', method: 'GET' });
    const removed = fetcher(new Response(null, { status: 204 }));
    await createNotifyClient({ fetch: removed.fetch, csrf: () => 'tok' }).unmute('m 1');
    expect(removed.sent[0]).toMatchObject({ url: '/v1/notifications/mutes/m%201', method: 'DELETE' });
  });

  it('passes the unread count and new items of the stream to the handlers', () => {
    const listeners = new Map<string, (e: { data: string }) => void>();
    let closed = false;
    const source: EventSourceLike = { addEventListener: (type, fn) => void listeners.set(type, fn), close: () => void (closed = true) };
    const client = createNotifyClient({ fetch: fetcher(new Response(null, { status: 204 })).fetch, eventSource: () => source });
    const seen: unknown[] = [];
    const stop = client.stream({ onUnread: (n) => seen.push(n), onItem: (i) => seen.push(i.id) });
    listeners.get('unread')!({ data: '{"unread":3}' });
    listeners.get('item')!({ data: '{"id":"x"}' });
    stop();
    expect(seen).toEqual([3, 'x']);
    expect(closed).toBe(true);
  });
});
