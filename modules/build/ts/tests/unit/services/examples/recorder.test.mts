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
