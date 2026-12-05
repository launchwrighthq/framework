import { readFileSync } from 'node:fs';
import { DEV_RELEASE, LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { type FetchLike, SentryErrorTracker, sentryConfig } from '../../../../src/index.mts';
import { recorded } from '../../../support/recorded.mts';

const CONFIG = {
  dsn: 'https://0123456789abcdef0123456789abcdef@errors.example.com/42',
  apiToken: 'fixture-api-token',
  organization: 'acme',
  project: 'api',
};

describe('SentryErrorTracker issue reads', () => {
  it('lists the unresolved issues with their counts', async () => {
    const d = new SentryErrorTracker(CONFIG, { fetch: recorded('sentry/issues.json') });
    expect(await d.listIssues({ limit: 20 })).toEqual([
      {
        id: '1042',
        title: "TypeError: cannot read properties of undefined (reading 'id')",
        culprit: 'renderOrder(src/orders/view.mts)',
        count: 37,
        level: 'error',
        status: 'unresolved',
        firstSeen: '2027-01-14T10:00:00Z',
        lastSeen: '2027-01-15T07:55:00Z',
      },
    ]);
  });

  it('shows one issue with its newest event and gives undefined for a missing one', async () => {
    const d = new SentryErrorTracker(CONFIG, { fetch: recorded('sentry/issues.json') });
    const issue = await d.getIssue('1042');
    expect(issue?.latest).toEqual({
      eventId: '9f2c0e3b7a514d6c8e1f2a3b4c5d6e7f',
      exception: [{ type: 'TypeError', value: "cannot read properties of undefined (reading 'id')" }],
      tags: { environment: 'production', release: 'api@1.2.3' },
    });
    expect(await d.getIssue('9999')).toBeUndefined();
  });

  it('finds a stored event after a 404 and returns only the public DSN of each key', async () => {
    const d = new SentryErrorTracker(CONFIG, { fetch: recorded('sentry/issues.json') });
    expect(await d.hasEvent('0123456789abcdef0123456789abcdef')).toBe(false);
    expect(await d.hasEvent('0123456789abcdef0123456789abcdef')).toBe(true);
    expect(await d.projectKeys()).toEqual([{ id: 'c1d2', name: 'Default', active: true, dsn: CONFIG.dsn }]);
  });

  it('refuses an API read without a token and names the key', async () => {
    const d = new SentryErrorTracker({ dsn: CONFIG.dsn, organization: 'acme', project: 'api' });
    const error = await d.listIssues({ limit: 5 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect((error as LaunchwrightError).context.key).toBe('observe.errors.drivers.sentry.apiToken');
  });
});

describe('SentryErrorTracker release', () => {
  const stamp = { version: '1.4.0', release: '1842-a1b2c3d' };

  function capturing(): { fetch: FetchLike; sent: Array<{ headers: Record<string, string>; body: string }> } {
    const sent: Array<{ headers: Record<string, string>; body: string }> = [];
    const fetch: FetchLike = async (_url, init) => {
      sent.push({ headers: init.headers, body: init.body });
      return new Response('{}', { status: 200 });
    };
    return { fetch, sent };
  }

  it('sends the release id of the stamp and names the package version as the client', async () => {
    const http = capturing();
    await new SentryErrorTracker({ dsn: CONFIG.dsn }, { fetch: http.fetch, stamp }).capture(new Error('boom'));
    const pkg = JSON.parse(readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8')) as { version: string };
    const event = JSON.parse(http.sent[0]?.body.split('\n')[2] ?? '') as { release: string; sdk: { version: string } };
    expect(event.release).toBe(stamp.release);
    expect(event.sdk.version).toBe(pkg.version);
    expect(http.sent[0]?.headers['x-sentry-auth']).toContain(`sentry_client=launchwright.observe/${pkg.version},`);
  });

  it('sends release dev when the driver gets no stamp', async () => {
    const http = capturing();
    await new SentryErrorTracker({ dsn: CONFIG.dsn }, { fetch: http.fetch }).capture(new Error('boom'));
    expect((JSON.parse(http.sent[0]?.body.split('\n')[2] ?? '') as { release: string }).release).toBe(DEV_RELEASE);
  });

  it('refuses the removed release option and names the stamp', () => {
    const result = sentryConfig.safeParse({ dsn: CONFIG.dsn, release: 'api@1.2.3' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['release']);
    expect(result.error?.issues[0]?.message).toContain('config section stamp');
  });
});
