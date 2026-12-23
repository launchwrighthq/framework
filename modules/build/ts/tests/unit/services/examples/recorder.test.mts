import { fakeClock } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { failedCalls, recordCaptures, recordExample, type RecordOptions } from '../../../../src/services/examples/recorder.mts';
import { type FakeAnswer, fakeBrowser, makeExampleEntry } from '../../../support/examples.mts';

const ORIGIN = 'http://127.0.0.1:4999';
const fileName = (method: string, path: string, query: string): string => `${method}${path.replaceAll('/', '_')}${query === '' ? '' : `__${query}`}.json`;

/** The options of one record run on a fake server and `browser`, with the calls of the server in `log`. */
function options(browser: ReturnType<typeof fakeBrowser>, overrides: Partial<RecordOptions> = {}): RecordOptions & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    root: '/project',
    entry: makeExampleEntry({ signIn: '/__e2e/sign-in' }),
    routes: ['/', '/users'],
    async startServer(opts) {
      log.push(`start ${opts.command} in ${opts.cwd} ready ${opts.readyPath}`);
      return { url: ORIGIN, stop: async () => void log.push('stop') };
    },
    launchBrowser: async () => browser,
    fileName,
    clock: fakeClock('2026-12-16T12:00:00Z'),
    ...overrides,
  };
}

const ME: FakeAnswer = { url: `${ORIGIN}/v1/console/me`, body: '{"id":"u1","seenAt":"2026-03-01T10:00:00Z"}' };

describe('recordCaptures', () => {
  it('opens the sign-in path, then each route, and keeps only the API answers', async () => {
    const browser = fakeBrowser({
      [`${ORIGIN}/__e2e/sign-in`]: [{ url: `${ORIGIN}/__e2e/sign-in`, body: '{"token":"t"}' }],
      [`${ORIGIN}/`]: [ME, { url: `${ORIGIN}/assets/app.js`, contentType: 'text/javascript' }],
      [`${ORIGIN}/users`]: [{ url: `${ORIGIN}/v1/users?pageSize=25&page=1`, body: '{"items":[]}' }],
    });
    const opts = options(browser);
    const { captures, screenshot } = await recordCaptures(opts);
    expect(browser.visits).toEqual([`${ORIGIN}/__e2e/sign-in`, `${ORIGIN}/`, `${ORIGIN}/users`]);
    expect(new TextDecoder().decode(screenshot)).toBe(`png of ${ORIGIN}/`);
    expect(captures).toEqual([
      { method: 'GET', path: '/v1/console/me', query: '', status: 200, body: { id: 'u1', seenAt: '2026-03-01T10:00:00Z' }, route: '/' },
      { method: 'GET', path: '/v1/users', query: 'page=1&pageSize=25', status: 200, body: { items: [] }, route: '/users' },
    ]);
    expect(opts.log).toEqual(['start node serve.mts in /project ready /v1/console/me', 'stop']);
    expect(browser.closed).toBe(true);
  });

  it('loads the second page of a list that shows a pager', async () => {
    const browser = fakeBrowser(
      { [`${ORIGIN}/users`]: [{ url: `${ORIGIN}/v1/users?page=1`, body: '{"items":[1]}' }] },
      { [`${ORIGIN}/users`]: [{ url: `${ORIGIN}/v1/users?page=2`, body: '{"items":[2]}' }] },
    );
    const { captures } = await recordCaptures(options(browser, { entry: makeExampleEntry(), routes: ['/users'] }));
    expect(captures.map((c) => `${c.path}?${c.query}`)).toEqual(['/v1/users?page=1', '/v1/users?page=2']);
  });

  it('reads the last answer of a page before it opens the next route', async () => {
    const browser = fakeBrowser({
      [`${ORIGIN}/`]: [{ url: `${ORIGIN}/v1/online`, body: '{"count":1}' }],
      [`${ORIGIN}/users`]: [{ url: `${ORIGIN}/v1/users`, body: '{"items":[]}' }],
    });
    const { captures } = await recordCaptures(options(browser, { entry: makeExampleEntry() }));
    expect(captures.map((c) => c.body)).toEqual([{ count: 1 }, { items: [] }]);
  });

  it('keeps a non-JSON API answer without a body', async () => {
    const browser = fakeBrowser({ [`${ORIGIN}/`]: [{ method: 'post', url: `${ORIGIN}/v1/ping`, status: 204, contentType: '' }] });
    const { captures } = await recordCaptures(options(browser, { entry: makeExampleEntry(), routes: ['/'] }));
    expect(captures).toEqual([{ method: 'POST', path: '/v1/ping', query: '', status: 204, body: undefined, route: '/' }]);
  });

  it('stops the server and the browser when a JSON answer does not parse', async () => {
    const browser = fakeBrowser({ [`${ORIGIN}/`]: [{ url: `${ORIGIN}/v1/broken`, body: '{"a":' }] });
    const opts = options(browser, { entry: makeExampleEntry(), routes: ['/'] });
    await expect(recordCaptures(opts)).rejects.toMatchObject({ code: 'build.example.body' });
    expect(opts.log.at(-1)).toBe('stop');
    expect(browser.closed).toBe(true);
  });

  it('stops the server when the browser does not start', async () => {
    const browser = fakeBrowser({});
    const opts = options(browser, {
      launchBrowser: async () => {
        throw new Error('no chromium');
      },
    });
    await expect(recordCaptures(opts)).rejects.toThrow('no chromium');
    expect(opts.log).toEqual(['start node serve.mts in /project ready /v1/console/me', 'stop']);
  });
});

describe('recordCaptures actions', () => {
  const domains: FakeAnswer = { url: `${ORIGIN}/v1/console/domains`, body: '{"rows":[{"id":"d1","host":"shop.example.com","state":"pending"}]}' };
  const add = { page: '/domains', label: 'Add domain', method: 'POST' as const, path: '/v1/console/domains', body: { host: 'docs.example.com' } };
  const verify = { page: '/domains', label: 'Verify', method: 'POST' as const, path: '/v1/console/domains/:id/verify', row: { list: '/v1/console/domains', where: { state: 'pending' }, key: 'id' } };
  const answers = {
    [`POST ${ORIGIN}/v1/console/domains`]: { url: `${ORIGIN}/v1/console/domains`, status: 201, body: '{"id":"d2","host":"docs.example.com","record":{"type":"TXT"}}' },
    [`POST ${ORIGIN}/v1/console/domains/d1/verify`]: { url: `${ORIGIN}/v1/console/domains/d1/verify`, body: '{"id":"d1","state":"verified"}' },
  };

  it('sends each action once after the visits with the row id of a recorded list', async () => {
    const browser = fakeBrowser({ [`${ORIGIN}/domains`]: [domains] }, {}, answers);
    await recordCaptures(options(browser, { entry: makeExampleEntry(), routes: ['/domains'], actions: [add, verify] }));
    expect(browser.sent).toEqual([
      { method: 'POST', url: `${ORIGIN}/v1/console/domains`, body: { host: 'docs.example.com' } },
      { method: 'POST', url: `${ORIGIN}/v1/console/domains/d1/verify` },
    ]);
  });

  it('captures each action answer once under the action path with :id', async () => {
    const browser = fakeBrowser({ [`${ORIGIN}/domains`]: [domains] }, {}, answers);
    const { captures } = await recordCaptures(options(browser, { entry: makeExampleEntry(), routes: ['/domains'], actions: [add, verify] }));
    expect(captures.slice(1)).toEqual([
      { method: 'POST', path: '/v1/console/domains', query: '', status: 201, body: { id: 'd2', host: 'docs.example.com', record: { type: 'TXT' } }, route: '/domains' },
      { method: 'POST', path: '/v1/console/domains/:id/verify', query: '', status: 200, body: { id: 'd1', state: 'verified' }, route: '/domains' },
    ]);
  });

  it('sends each read before the actions and captures it under its own path', async () => {
    const open = { page: '/domains', label: 'Open domain', path: '/v1/console/domains/:id', row: { list: '/v1/console/domains', where: {}, key: 'id' } };
    const withRead = { ...answers, [`GET ${ORIGIN}/v1/console/domains/d1`]: { url: `${ORIGIN}/v1/console/domains/d1`, body: '{"id":"d1","records":[]}' } };
    const browser = fakeBrowser({ [`${ORIGIN}/domains`]: [domains] }, {}, withRead);
    const { captures } = await recordCaptures(options(browser, { entry: makeExampleEntry(), routes: ['/domains'], reads: [open], actions: [verify] }));
    expect(browser.sent.map((s) => `${s.method} ${s.url}`)).toEqual([`GET ${ORIGIN}/v1/console/domains/d1`, `POST ${ORIGIN}/v1/console/domains/d1/verify`]);
    expect(captures[1]).toEqual({ method: 'GET', path: '/v1/console/domains/d1', query: '', status: 200, body: { id: 'd1', records: [] }, route: '/domains' });
  });

  it('fails the record when an action answers 400 or above', async () => {
    const browser = fakeBrowser({ [`${ORIGIN}/domains`]: [domains] });
    await expect(recordExample(options(browser, { entry: makeExampleEntry(), routes: ['/domains'], actions: [add] }))).rejects.toMatchObject({
      code: 'build.example.api',
      message: 'Example admin: 1 API calls failed:\nPOST /v1/console/domains answered 404 on route /domains',
    });
  });

  it('writes a fixture file of each action answer', async () => {
    const browser = fakeBrowser({ [`${ORIGIN}/domains`]: [domains] }, {}, answers);
    const { files } = await recordExample(options(browser, { entry: makeExampleEntry(), routes: ['/domains'], actions: [verify] }));
    expect(JSON.parse(files.get('POST_v1_console_domains_:id_verify.json') ?? '{}')).toEqual({ method: 'POST', path: '/v1/console/domains/:id/verify', query: '', status: 200, body: { id: 'd1', state: 'verified' } });
  });
});

describe('recordExample with a lost body', () => {
  const me = { url: `${ORIGIN}/v1/console/me`, body: '{"id":"u1"}' };

  it('keeps the recorded answer of the same call', async () => {
    const browser = fakeBrowser({ [`${ORIGIN}/users`]: [me, { ...me, lost: true }] });
    const { files } = await recordExample(options(browser, { entry: makeExampleEntry(), routes: ['/users'] }));
    expect([...files.values()].map((text) => (JSON.parse(text) as { body: unknown }).body)).toEqual([{ id: 'u1' }]);
  });

  it('asks again for a read when no other answer has its body', async () => {
    const browser = fakeBrowser({ [`${ORIGIN}/users`]: [{ ...me, lost: true }] }, {}, { [`GET ${me.url}`]: me });
    const { captures } = await recordCaptures(options(browser, { entry: makeExampleEntry(), routes: ['/users'] }));
    expect(browser.sent).toEqual([{ method: 'GET', url: me.url }]);
    expect(captures).toEqual([{ method: 'GET', path: '/v1/console/me', query: '', status: 200, body: { id: 'u1' }, route: '/users' }]);
  });

  it('fails and names a write that lost its body', async () => {
    const browser = fakeBrowser({ [`${ORIGIN}/users`]: [{ ...me, method: 'POST', lost: true }] });
    await expect(recordExample(options(browser, { entry: makeExampleEntry(), routes: ['/users'] }))).rejects.toMatchObject({
      code: 'build.example.lost',
      message: 'The page went on before the body of POST /v1/console/me (200) arrived on route /users.',
    });
    expect(browser.sent).toEqual([]);
  });
});

describe('failedCalls', () => {
  it('names each answer of 400 or above with its route', () => {
    const ok = { method: 'GET', path: '/v1/a', query: '', status: 200, body: {}, route: '/' };
    expect(failedCalls([ok, { ...ok, path: '/v1/b', query: 'x=1', status: 404, route: '/users' }])).toEqual(['GET /v1/b?x=1 answered 404 on route /users']);
  });
});

describe('recordExample', () => {
  it('gives the fixture files with the dates moved to the clock time', async () => {
    const browser = fakeBrowser({ [`${ORIGIN}/`]: [ME] });
    const { files, screenshot } = await recordExample(options(browser, { entry: makeExampleEntry(), routes: ['/'] }));
    expect([...files.keys()]).toEqual(['GET_v1_console_me.json']);
    expect(new TextDecoder().decode(screenshot)).toBe(`png of ${ORIGIN}/`);
    expect(JSON.parse(files.get('GET_v1_console_me.json') ?? '').body).toEqual({ id: 'u1', seenAt: '2026-12-16T12:00:00Z' });
  });

  it('throws build.example.api with each failed call', async () => {
    const browser = fakeBrowser({ [`${ORIGIN}/users`]: [{ url: `${ORIGIN}/v1/users`, status: 500, body: '{"error":"boom"}' }] });
    await expect(recordExample(options(browser, { entry: makeExampleEntry(), routes: ['/users'] }))).rejects.toMatchObject({
      code: 'build.example.api',
      message: 'Example admin: 1 API calls failed:\nGET /v1/users answered 500 on route /users',
    });
  });

  it('throws build.example.routes when there is no route to visit', async () => {
    await expect(recordExample(options(fakeBrowser({}), { routes: [] }))).rejects.toMatchObject({ code: 'build.example.routes' });
  });
});
