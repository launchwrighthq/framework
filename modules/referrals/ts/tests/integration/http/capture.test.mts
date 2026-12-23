import { visitors } from '@launchwrighthq/auth';
import { describe, expect, it } from 'vitest';
import { parseCapture } from '../../../src/client/index.mts';
import { LINK_DETAILS } from '../../../src/index.mts';
import { insertLink } from '../../../src/testing/index.mts';
import { routesApp, routesDb } from '../../support/routes.mts';

const { url } = await routesDb();

/** The `name=value` part of a `set-cookie` header. */
const cookiePair = (res: Response): string => (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';

describe('POST /v1/referrals/capture', () => {
  it('holds the referral of a web arrival on a new visitor and sets its cookie', async () => {
    const t = await routesApp(url);
    const link = await insertLink(t.db);
    const res = await t.request('/v1/referrals/capture', { method: 'POST', json: { kind: 'web', url: `/?ref=${link.token}&c=click-1` } });
    const [row] = await t.db.select({ referral: visitors.referral }).from(visitors);
    expect([parseCapture(await res.json()).outcome, cookiePair(res) !== '', row?.referral]).toEqual(['captured', true, expect.objectContaining({ token: link.token, clickId: 'click-1', via: 'web' })]);
  });

  it('keeps the first touch of the visitor of the cookie', async () => {
    const t = await routesApp(url);
    const first = await insertLink(t.db);
    const second = await insertLink(t.db);
    const res = await t.request('/v1/referrals/capture', { method: 'POST', json: { kind: 'telegram', startParam: first.token } });
    // A request with cookies passes the CSRF check of `http` only with the token in cookie and header.
    const headers = { cookie: `${cookiePair(res)}; __Host-lw_csrf=csrf-1`, 'x-csrf-token': 'csrf-1' };
    const again = await t.request('/v1/referrals/capture', { method: 'POST', headers, json: { kind: 'telegram', startParam: second.token } });
    expect(parseCapture(await again.json()).outcome).toBe('taken');
  });

  it('answers the target of the link for a first touch and for a later one', async () => {
    const t = await routesApp(url);
    const target = { kind: 'episode', key: 'ep-7', position: 90 };
    t.app.instance(LINK_DETAILS, { params: async () => [], target: async () => target });
    const link = await insertLink(t.db);
    const post = (headers: Record<string, string> = {}) => t.request('/v1/referrals/capture', { method: 'POST', headers, json: { kind: 'telegram', startParam: link.token } });
    const first = await post();
    const again = await post({ cookie: `${cookiePair(first)}; __Host-lw_csrf=csrf-1`, 'x-csrf-token': 'csrf-1' });
    expect([parseCapture(await first.json()), parseCapture(await again.json())]).toEqual([
      { outcome: 'captured', target },
      { outcome: 'taken', target },
    ]);
  });

  it('answers none for an arrival without a referral', async () => {
    const t = await routesApp(url);
    const res = await t.request('/v1/referrals/capture', { method: 'POST', json: { kind: 'web', url: '/?utm_source=x' } });
    expect(parseCapture(await res.json()).outcome).toBe('none');
  });

  it('refuses an arrival whose kind is not a name with 400', async () => {
    const t = await routesApp(url);
    expect((await t.request('/v1/referrals/capture', { method: 'POST', json: { kind: 'Web Page', url: '/' } })).status).toBe(400);
  });
});
