// The playground mounts the end-user routes of notify and the campaign routes
// of broadcasts. A campaign that an operator sends reaches the in-app inbox of a reader, and the
// signed unsubscribe link of the config turns the campaign type off.
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { NOTIFY } from '@launchwrighthq/notify';
import { QUEUE } from '@launchwrighthq/queue';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import projectConfig from '../../launchwright.config.ts';
import { type Booted, bootPlayground, request, signedIn } from '../support/playground.mts';

const TYPE = 'broadcasts.message';
const CSRF = 'c'.repeat(32);

let booted: Booted;
beforeAll(async () => {
  booted = await bootPlayground();
});
afterAll(async () => booted?.app.shutdown());

/** A JSON write of a signed-in user, with the CSRF cookie and header. */
function write(path: string, cookie: string, method: string, body: unknown): Promise<Response> {
  return request(booted.hono, path, {
    method,
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', cookie: `${cookie}; __Host-lw_csrf=${CSRF}`, 'x-csrf-token': CSRF },
  });
}

/** Runs the due jobs of the queue until none is due. */
async function pump(): Promise<void> {
  const worker = booted.app.get(QUEUE).worker({ scheduler: false, concurrency: 1 });
  for (let i = 0; i < 50 && (await worker.runOnce()) > 0; i += 1);
}

describe('GET /v1/notifications/inbox/unread-count', () => {
  it('refuses a guest and answers a signed-in user', async () => {
    expect((await request(booted.hono, '/v1/notifications/inbox/unread-count')).status).toBe(401);
    const { cookie } = await signedIn(booted.app, []);
    const res = await request(booted.hono, '/v1/notifications/inbox/unread-count', { headers: { cookie } });
    expect([res.status, await res.json()]).toEqual([200, { unread: 0 }]);
  });
});

describe('POST /v1/broadcasts/:id/send', () => {
  it('puts the campaign text in the inbox of a reader', async () => {
    const reader = await signedIn(booted.app, []);
    const operator = await signedIn(booted.app, ['broadcasts.read', 'broadcasts.write', 'broadcasts.send']);
    const text = 'Release notes are out';
    const created = await write('/v1/broadcasts', operator.cookie, 'POST', { name: 'Release', channels: ['in-app'], words: { fallback: 'en', byLocale: { en: { text } } } });
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    expect((await write(`/v1/broadcasts/${id}/send`, operator.cookie, 'POST', {})).status).toBe(200);

    await pump();

    const inbox = await request(booted.hono, '/v1/notifications/inbox', { headers: { cookie: reader.cookie } });
    const { items } = (await inbox.json()) as { items: Array<{ type: string; body: string }> };
    expect(items.map((i) => [i.type, i.body])).toEqual([[TYPE, text]]);
  });
});

describe('POST /v1/unsubscribe/:token', () => {
  it('refuses a token with a wrong signature', async () => {
    const res = await request(booted.hono, '/v1/unsubscribe/not-a-token', { method: 'POST' });
    expect([res.status, ((await res.json()) as { error: { code: string } }).error.code]).toEqual([404, 'notify.unsubscribe.invalid']);
  });

  it('turns off every channel of the type for the user of the link', async () => {
    const reader = await signedIn(booted.app, []);
    const url = booted.app.get(NOTIFY).unsubscribeUrl(reader.userId, DEFAULT_TENANT_ID, TYPE);
    const { baseUrl } = projectConfig.modules.notify.unsubscribe;
    expect(url?.startsWith(`${baseUrl}/v1/unsubscribe/`)).toBe(true);
    const path = new URL(url as string).pathname;

    const shown = await request(booted.hono, path, { headers: { accept: 'application/json' } });
    expect(await shown.json()).toEqual({ type: TYPE, done: false });
    const done = await request(booted.hono, path, { method: 'POST', headers: { accept: 'application/json' } });
    expect(await done.json()).toEqual({ type: TYPE, done: true, channels: projectConfig.modules.broadcasts.channels });

    const prefs = await request(booted.hono, '/v1/notifications/preferences', { headers: { cookie: reader.cookie } });
    const { cells } = (await prefs.json()) as { cells: Array<{ type: string; channel: string; mode: string }> };
    expect(cells.filter((c) => c.type === TYPE).map((c) => [c.channel, c.mode])).toEqual(projectConfig.modules.broadcasts.channels.map((c) => [c, 'off']));
  });
});
