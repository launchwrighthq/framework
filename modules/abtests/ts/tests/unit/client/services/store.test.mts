import { VISITORS } from '@launchwrighthq/auth';
import { afterEach, describe, expect, it } from 'vitest';
import { type AbtestEventBody, createAbtests, type LaunchAnswer } from '../../../../src/client/index.mts';
import { ABTESTS } from '../../../../src/index.mts';
import { TENANT, type TestApp, testApp } from '../../../support/app.mts';
import { clientHarness, launchServer } from '../../../support/client.mts';

const LAUNCH = { groups: { 'home.hero': 'bold' }, proofs: { 'home.hero': '1.proof-hero', 'pricing.page': '1.proof-pricing' } };

const apps: TestApp[] = [];
afterEach(async () => {
  for (const t of apps.splice(0)) await t.close();
});

describe('createAbtests refresh', () => {
  it('loads the launch answer of the user after sign-in and posts with a proof that the server takes', async () => {
    const t = await testApp();
    apps.push(t);
    const abtests = t.app.get(ABTESTS);
    await abtests.writeSplit('home.hero', { enabled: true, weights: { plain: 0, bold: 100 } }, 'admin:ann', 'start');
    const first = await t.request('/v1/abtests/launch');
    let auth: Record<string, string> = { cookie: (first.headers.getSetCookie().find((c) => c.startsWith('__Host-lw_visitor=')) ?? '').split(';')[0] ?? '' };
    const visitorCookie = auth['cookie'] as string;
    const statuses: number[] = [];
    const errors: unknown[] = [];
    const client = createAbtests({
      surface: 'web',
      controls: { 'home.hero': 'plain', 'pricing.page': 'a' },
      storage: null,
      load: async () => (await (await t.request('/v1/abtests/launch', { headers: auth })).json()) as LaunchAnswer,
      post: async (body) => {
        const res = await t.request('/v1/abtests/events', {
          method: 'POST',
          body: JSON.stringify(body),
          headers: { ...auth, 'content-type': 'application/json', 'x-csrf-token': 'csrf', cookie: [auth['cookie'], '__Host-lw_csrf=csrf'].filter(Boolean).join('; ') },
        });
        statuses.push(res.status);
        if (!res.ok) throw new Error(`abtests ${body.kind} answered ${res.status}`);
      },
      onError: (error: unknown, _body: AbtestEventBody | null) => void errors.push(error),
    });
    client.setLaunch((await first.json()) as LaunchAnswer);
    const visitorProof = client.proof('home.hero');
    client.expose('home.hero');
    await expect.poll(() => statuses.length).toBe(1);
    const visitors = t.app.get(VISITORS);
    const visitor = await visitors.find(TENANT, visitorCookie.split('=')[1] as string);
    const { userId, token } = await t.signIn();
    await visitors.attach(TENANT, visitor?.id as string, userId);
    await abtests.writeSplit('home.hero', { enabled: true, weights: { plain: 100, bold: 0 } }, 'admin:ann', 'move');
    auth = { authorization: `Session ${token}` };
    const loaded = client.refresh();
    expect(client.proof('home.hero')).toBeUndefined();
    client.expose('home.hero');
    await loaded;
    await expect.poll(() => statuses.length).toBe(2);
    expect([statuses, errors]).toEqual([[200, 200], []]);
    expect(client.group('home.hero')).toBe('bold');
    expect(client.proof('home.hero')).not.toBe(visitorProof);
    expect(abtests.proven('home.hero', userId, 'bold', client.proof('home.hero'))).toBe(true);
  });

  it('keeps the answer of the latest refresh when an older load arrives later', async () => {
    const answers: Array<(a: LaunchAnswer) => void> = [];
    const { client } = clientHarness({ load: () => new Promise((resolve) => answers.push(resolve)) });
    const older = client.refresh();
    const newer = client.refresh();
    answers[1]?.({ groups: { 'home.hero': 'bold' }, proofs: { 'home.hero': '1.new' } });
    answers[0]?.({ groups: { 'home.hero': 'plain' }, proofs: { 'home.hero': '1.old' } });
    await Promise.all([older, newer]);
    expect([client.group('home.hero'), client.proof('home.hero')]).toEqual(['bold', '1.new']);
  });

  it('gives a failed load to onError and keeps exposures waiting for the next answer', async () => {
    const errors: Array<[unknown, unknown]> = [];
    const posts: AbtestEventBody[] = [];
    const server = launchServer('bold');
    let fail = true;
    const client = createAbtests({
      surface: 'web',
      controls: { 'home.hero': 'plain' },
      storage: null,
      load: () => (fail ? Promise.reject(new Error('offline')) : server.load()),
      post: async (body) => void posts.push(body),
      onError: (error, body) => void errors.push([error, body]),
    });
    await client.refresh();
    expect(errors).toEqual([[new Error('offline'), null]]);
    client.expose('home.hero');
    await new Promise((r) => setImmediate(r));
    expect(posts).toEqual([]);
    fail = false;
    await client.refresh();
    const proof = client.proof('home.hero');
    expect([posts.length, server.accepts('visitor-1', 'bold', proof)]).toEqual([1, true]);
    expect(posts[0]).toMatchObject({ kind: 'exposed', group: 'bold', proof });
  });
});

describe('createAbtests', () => {
  it('serves the control before a launch and paints nothing until a launch was remembered', () => {
    const { client, storage } = clientHarness();
    expect(client.group('home.hero')).toBe('plain');
    expect(client.shown('home.hero')).toBeNull();
    client.setLaunch(LAUNCH);
    expect(client.group('home.hero')).toBe('bold');
    expect(JSON.parse(storage.get('lw.abtests.groups') ?? '{}')).toEqual({ 'home.hero': 'bold', 'pricing.page': 'a' });
    const next = clientHarness({ storage });
    expect(next.client.shown('home.hero')).toBe('bold');
    expect(next.client.group('home.hero')).toBe('plain');
    next.client.forget();
    expect(clientHarness({ storage }).client.shown('home.hero')).toBeNull();
  });

  it('posts an exposure with the launch group and proof, then an action after it settled', async () => {
    const { client, posts } = clientHarness();
    client.act('home.hero', 'click');
    client.setLaunch(LAUNCH);
    const id = client.expose('home.hero', { subjectRef: 'article-7' });
    client.act('home.hero', 'click');
    await new Promise((r) => setImmediate(r));
    expect(posts).toEqual([
      { kind: 'exposed', exposureId: id, test: 'home.hero', group: 'bold', proof: '1.proof-hero', subjectRef: 'article-7', surface: 'web' },
      { kind: 'action', exposureId: id, test: 'home.hero', action: 'click', surface: 'web' },
    ]);
  });

  it('holds the exposed group through a launch refresh until the hold ends', () => {
    const { client } = clientHarness();
    client.setLaunch(LAUNCH);
    const seen: number[] = [];
    client.subscribe(() => seen.push(client.version()));
    const id = client.expose('home.hero', { hold: true });
    client.setLaunch({ groups: { 'home.hero': 'plain' }, proofs: {} });
    expect(client.group('home.hero')).toBe('bold');
    client.release('home.hero', 'another-id');
    expect(client.group('home.hero')).toBe('bold');
    client.release('home.hero', id);
    expect(client.group('home.hero')).toBe('plain');
    expect(seen).toHaveLength(3);
  });

  it('holds an exposure before the launch and posts it with the launch proof', async () => {
    const { client, posts } = clientHarness();
    const id = client.expose('home.hero', { hold: true });
    client.act('home.hero', 'click');
    await new Promise((r) => setImmediate(r));
    expect(posts).toEqual([]);
    client.setLaunch(LAUNCH);
    await new Promise((r) => setImmediate(r));
    expect(client.shown('home.hero')).toBe('bold');
    expect(posts).toEqual([
      { kind: 'exposed', exposureId: id, test: 'home.hero', group: 'bold', proof: '1.proof-hero', surface: 'web' },
      { kind: 'action', exposureId: id, test: 'home.hero', action: 'click', surface: 'web' },
    ]);
  });

  it('never rejects into the app when a post fails', async () => {
    const { client, posts } = clientHarness({ fail: true });
    client.setLaunch(LAUNCH);
    expect(() => client.expose('home.hero')).not.toThrow();
    client.act('home.hero', 'click');
    await new Promise((r) => setImmediate(r));
    expect(posts.map((p) => p.kind)).toEqual(['exposed', 'action']);
  });
});
