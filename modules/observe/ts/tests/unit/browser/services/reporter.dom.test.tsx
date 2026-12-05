// The browser reporter in jsdom: the queue before start, breadcrumbs, the window listeners and
// the scrub of every event that leaves the page.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readVersionFile } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type BrowserErrorEvent, type BrowserFetch, BrowserErrorReporter, initErrorReporting } from '../../../../src/browser/index.mts';

/** The root `VERSION`: every framework package has it, the client name included. */
const FRAMEWORK_VERSION = readVersionFile(join(dirname(fileURLToPath(import.meta.url)), '../../../../../../..'));

const DSN = 'https://pubkey@errors.example.com/7';
const NOW = 1_800_000_000_000;
const BOT_TOKEN = `123456789:${'Q'.repeat(35)}`;

interface Sent {
  url: string;
  event: BrowserErrorEvent;
}

function transport(status = 200): { fetch: BrowserFetch; sent: Sent[] } {
  const sent: Sent[] = [];
  const fetch: BrowserFetch = async (url, init) => {
    const lines = init.body.split('\n');
    sent.push({ url, event: JSON.parse(lines[2]!) as BrowserErrorEvent });
    return { ok: status < 300, status };
  };
  return { fetch, sent };
}

let ids = 0;
function reporter(extra: Partial<ConstructorParameters<typeof BrowserErrorReporter>[0]> = {}) {
  const t = transport();
  const r = new BrowserErrorReporter({
    dsn: DSN,
    fetch: t.fetch,
    now: () => NOW,
    eventId: () => `${'0'.repeat(31)}${(ids++ % 10).toString()}`,
    page: () => ({ url: 'https://app.example.com/enter?x=1#t=signed', userAgent: 'TestAgent/1' }),
    ...extra,
  });
  return { r, sent: t.sent };
}

const detach: Array<() => void> = [];
afterEach(() => {
  for (const d of detach.splice(0)) d();
  vi.unstubAllEnvs();
});

describe('BrowserErrorReporter', () => {
  it('queues errors until start and then sends them in order', async () => {
    const { r, sent } = reporter();
    r.captureError(new Error('first'));
    r.captureError(new Error('second'));
    expect(sent).toHaveLength(0);
    r.start();
    await r.flush();
    expect(sent.map((s) => s.event.exception.values.at(-1)!.value)).toEqual(['first', 'second']);
    expect(sent[0]!.url).toBe(`https://errors.example.com/api/7/envelope/?sentry_key=pubkey&sentry_version=7&sentry_client=launchwright.observe.browser%2F${FRAMEWORK_VERSION}`);
  });

  it('keeps at most queueMax events before start and counts the rest', () => {
    const { r } = reporter({ queueMax: 2 });
    for (const n of [1, 2, 3, 4]) r.captureError(new Error(`e${n}`));
    expect(r.queued()).toHaveLength(2);
    expect(r.dropped).toBe(2);
  });

  it('attaches the newest breadcrumbs of the capture moment to the event', () => {
    const { r } = reporter({ maxBreadcrumbs: 2 });
    r.leaveBreadcrumb({ category: 'nav', message: 'one' });
    r.leaveBreadcrumb({ category: 'nav', message: 'two' });
    r.leaveBreadcrumb({ category: 'api', message: 'three', data: { url: '/v1/me?token=abc' } });
    r.captureError(new Error('boom'));
    r.leaveBreadcrumb({ category: 'nav', message: 'after' });
    const [event] = r.queued();
    expect(event!.breadcrumbs).toEqual([
      { category: 'nav', message: 'two', level: 'info', timestamp: NOW / 1000 },
      { category: 'api', message: 'three', level: 'info', data: { url: '/v1/me' }, timestamp: NOW / 1000 },
    ]);
  });

  it('scrubs the message, cuts the page URL and keeps only the user agent header', () => {
    const { r } = reporter();
    r.captureError(new Error(`send failed: https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`));
    const [event] = r.queued();
    expect(event!.exception.values[0]!.value).toBe('send failed: https://api.telegram.org/bot[redacted]/sendMessage');
    expect(event!.request).toEqual({ url: 'https://app.example.com/enter', headers: { 'User-Agent': 'TestAgent/1' } });
  });

  it('sends neither a secret key value nor a URL query to the transport', async () => {
    const { r, sent } = reporter();
    const error = new Error('load failed for https://cdn.example.com/a.js?token=abc-query-secret');
    error.stack = 'Error: x\n    at run (https://app.example.com/assets/app.js?token=abc-frame-secret:10:5)';
    r.leaveBreadcrumb({ category: 'api', message: 'GET https://api.example.com/v1/me?session=abc-crumb-secret', data: { token: 'abc-data-secret' } });
    r.captureError(error, { extra: { password: 'abc-extra-secret', detail: 'abc-row-secret', step: 'checkout' } });
    r.start();
    await r.flush();
    const text = JSON.stringify(sent);
    for (const secret of ['abc-query-secret', 'abc-frame-secret', 'abc-crumb-secret', 'abc-data-secret', 'abc-extra-secret', 'abc-row-secret']) {
      expect(text).not.toContain(secret);
    }
    const event = sent[0]!.event;
    expect(event.extra).toEqual({ password: '[redacted]', step: 'checkout' });
    expect(event.exception.values[0]!.stacktrace!.frames[0]!.filename).toBe('https://app.example.com/assets/app.js');
    expect(event.exception.values[0]!.value).toBe('load failed for https://cdn.example.com/a.js');
    expect(event.breadcrumbs[0]!.message).toBe('GET https://api.example.com/v1/me');
  });

  it('cuts the query of absolute and relative URLs in tags and extra', async () => {
    const { r, sent } = reporter({ tags: { origin: 'https://app.example.com/start?token=y-tag-secret' } });
    r.setScope({ page: '/play?ticket=y-scope-secret' });
    r.captureError(new Error('x'), { extra: { link: '/cb?code=x-extra-secret', nested: ['see https://h.example/p#frag-secret'] } });
    r.start();
    await r.flush();
    const text = JSON.stringify(sent);
    for (const secret of ['y-tag-secret', 'y-scope-secret', 'x-extra-secret', 'frag-secret']) expect(text).not.toContain(secret);
    expect(sent[0]!.event.tags).toEqual({ origin: 'https://app.example.com/start', page: '/play' });
    expect(sent[0]!.event.extra).toEqual({ link: '/cb', nested: ['see https://h.example/p'] });
  });

  it('turns an expected failure into a breadcrumb and sends no event', () => {
    const { r } = reporter({ expected: (e) => (e instanceof TypeError ? { category: 'network', message: e.message } : null) });
    r.captureError(new TypeError('Failed to fetch'));
    r.captureError(new Error('real'));
    const queued = r.queued();
    expect(queued).toHaveLength(1);
    expect(queued[0]!.breadcrumbs.map((c) => c.message)).toEqual(['Failed to fetch']);
  });

  it('files an Error that reaches the window and ignores a plain rejection', () => {
    const { r } = reporter();
    detach.push(r.arm(window));
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('from window') }));
    const rejection = new Event('unhandledrejection') as Event & { reason?: unknown };
    rejection.reason = { code: 4001, message: 'wallet said no' };
    window.dispatchEvent(rejection);
    expect(r.queued().map((e) => e.exception.values.at(-1)!.value)).toEqual(['from window']);
  });

  it('keeps a failed send inside the reporter', async () => {
    const t = transport(500);
    const errors: unknown[] = [];
    const r = new BrowserErrorReporter({ dsn: DSN, fetch: t.fetch, onInternalError: (e) => errors.push(e) });
    r.start();
    r.captureError(new Error('x'));
    await r.flush();
    expect((errors[0] as Error).message).toBe('observe/browser: the tracker answered HTTP 500');
  });

  it('sends the release that the build stamped into the bundle', () => {
    vi.stubEnv('LW_RELEASE', '1842-a1b2c3d');
    const { r } = reporter();
    r.captureError(new Error('x'));
    expect(r.queued()[0]!.release).toBe('1842-a1b2c3d');
  });

  it('sends release dev from a bundle with no stamp', () => {
    vi.stubEnv('LW_RELEASE', '');
    const { r } = reporter();
    r.captureError(new Error('x'));
    expect(r.queued()[0]!.release).toBe('dev');
  });

  it('refuses a release option set by hand', () => {
    const opts = { dsn: DSN, release: 'r1' } as ConstructorParameters<typeof BrowserErrorReporter>[0];
    expect(() => new BrowserErrorReporter(opts)).toThrow('the release option is removed');
  });

  it('keeps nothing and sends nothing with an empty DSN', () => {
    const r = new BrowserErrorReporter({ dsn: '' });
    r.captureError(new Error('x'));
    r.start();
    expect(r.queued()).toEqual([]);
    expect(r.started).toBe(false);
  });
});

describe('initErrorReporting', () => {
  it('arms the target and starts in the idle callback', async () => {
    const t = transport();
    let idle: (() => void) | undefined;
    const r = initErrorReporting({ dsn: DSN, fetch: t.fetch, target: window, whenIdle: (fn) => (idle = fn) });
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('early') }));
    expect(r.started).toBe(false);
    idle!();
    await r.flush();
    expect(t.sent.map((s) => s.event.exception.values.at(-1)!.value)).toEqual(['early']);
  });
});
