// A magic link works once, expires after 15 minutes, and a second use gives 410.
// The GET only shows a confirm page; the POST of its form spends the link.
import { DB } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SESSIONS } from '../../../../src/index.mts';
import { formFields, Jar, lastLinkToken, type TestApp, testApp } from '../../../support/app.mts';

let t: TestApp;
let clock: FakeClock;

beforeEach(async () => {
  clock = fakeClock('2026-11-11T10:00:01Z');
  t = await testApp({ clock });
});

afterEach(async () => {
  await t.close();
});

describe('magic link', () => {
  it('sends a link, signs in once on the POST, and gives 410 on the second use', async () => {
    const jar = new Jar();
    const sent = await jar.post(t, '/auth/magic-link', { email: 'Ada@Example.com' });
    expect(sent.status).toBe(202);
    expect(await sent.json()).toEqual({ sent: true });
    const message = t.mail().last().message;
    expect(message.to[0]?.email).toBe('ada@example.com');
    expect(message.text).toContain('https://app.example.com/auth/magic-link/');
    const token = lastLinkToken(t);

    const first = await jar.openLink(t, token);
    expect(first.status).toBe(303);
    expect(first.headers.get('location')).toBe('/');
    const cookie = first.headers.getSetCookie().find((c) => c.startsWith('__Host-lw_session='));
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Path=\//);

    const second = await new Jar().openLink(t, token);
    expect(second.status).toBe(410);
    expect(await second.json()).toEqual({ error: { code: 'auth.link.used', message: 'The sign-in link was used already' } });

    const me = await jar.get(t, '/auth/session');
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ kind: 'user', banner: false, impersonatorId: null });
  });

  it('GET gives a confirm page with strict headers and never spends the link', async () => {
    await new Jar().post(t, '/auth/magic-link', { email: 'scan@example.com' });
    const token = lastLinkToken(t);
    const jar = new Jar();
    const page = await jar.get(t, `/auth/magic-link/${token}`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(page.headers.get('cache-control')).toBe('no-store');
    expect(page.headers.get('referrer-policy')).toBe('no-referrer');
    expect(page.headers.get('x-robots-tag')).toContain('noindex');
    const csp = page.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toMatch(/https?:/);
    const csrfCookie = page.headers.getSetCookie().find((c) => c.startsWith('__Host-lw_link='));
    expect(csrfCookie).toMatch(/HttpOnly/);
    expect(csrfCookie).toMatch(/SameSite=Strict/);
    const html = await page.text();
    expect(html).toContain('<form method="post">');
    expect(html).not.toMatch(/\b(src|href)=/);
    expect(html).not.toMatch(/https?:\/\//);
    expect(formFields(html)).toEqual({ token, csrf: jar.cookies.get('__Host-lw_link') });

    // A mail scanner opens the link twice: the link still works after that.
    await new Jar().get(t, `/auth/magic-link/${token}`);
    await new Jar().get(t, `/auth/magic-link/${token}`);
    const rows = (await t.app.get(DB).execute(sql`select used_at from auth_magic_links`)).rows as Array<{ used_at: unknown }>;
    expect(rows.every((r) => r.used_at === null)).toBe(true);
    expect((await jar.form(t, `/auth/magic-link/${token}`, formFields(html))).status).toBe(303);
  });

  it('shows the same page for a valid and an invalid token', async () => {
    await new Jar().post(t, '/auth/magic-link', { email: 'same@example.com' });
    const valid = lastLinkToken(t);
    const invalid = 'x'.repeat(valid.length);
    const jar = new Jar();
    const a = await jar.get(t, `/auth/magic-link/${valid}`);
    const b = await jar.get(t, `/auth/magic-link/${invalid}`);
    expect(b.status).toBe(a.status);
    expect([...b.headers.keys()].sort()).toEqual([...a.headers.keys()].sort());
    expect((await b.text()).replace(invalid, 'T')).toBe((await a.text()).replace(valid, 'T'));
  });

  it('escapes the token in the page', async () => {
    const page = await new Jar().get(t, `/auth/magic-link/${encodeURIComponent('"><script>x</script>')}`);
    expect(await page.text()).not.toContain('<script>');
  });

  it('refuses a POST without the CSRF cookie or with another CSRF value, and keeps the link', async () => {
    await new Jar().post(t, '/auth/magic-link', { email: 'csrf@example.com' });
    const token = lastLinkToken(t);
    const noCookie = await t.request(`/auth/magic-link/${token}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token, csrf: 'y'.repeat(43) }).toString(),
    });
    expect(noCookie.status).toBe(403);
    expect(((await noCookie.json()) as { error: { code: string } }).error.code).toBe('auth.csrf.invalid');

    const jar = new Jar();
    await jar.get(t, `/auth/magic-link/${token}`);
    const wrong = await jar.form(t, `/auth/magic-link/${token}`, { token, csrf: 'y'.repeat(43) });
    expect(wrong.status).toBe(403);

    expect((await jar.openLink(t, token)).status).toBe(303);
  });

  it('accepts the link at 14 minutes and gives 410 after 15 minutes', async () => {
    const start = new Date('2026-11-11T10:00:00Z');
    clock.set(new Date(start).toISOString());
    await new Jar().post(t, '/auth/magic-link', { email: 'late@example.com' });
    const late = lastLinkToken(t);
    await new Jar().post(t, '/auth/magic-link', { email: 'early@example.com' });
    const early = lastLinkToken(t);

    clock.set(new Date(new Date(start.getTime() + 14 * 60_000)).toISOString());
    expect((await new Jar().openLink(t, early)).status).toBe(303);

    clock.set(new Date(new Date(start.getTime() + 15 * 60_000)).toISOString());
    const page = await new Jar().get(t, `/auth/magic-link/${late}`);
    expect(page.status).toBe(200);
    const expired = await new Jar().openLink(t, late);
    expect(expired.status).toBe(410);
    expect(((await expired.json()) as { error: { code: string } }).error.code).toBe('auth.link.expired');
  });

  it('lets exactly one of three parallel POSTs pass', async () => {
    await new Jar().post(t, '/auth/magic-link', { email: 'race@example.com' });
    const token = lastLinkToken(t);
    const jars = [new Jar(), new Jar(), new Jar()];
    const fields = await Promise.all(jars.map(async (j) => formFields(await (await j.get(t, `/auth/magic-link/${token}`)).text())));
    const results = await Promise.all(jars.map((j, i) => j.form(t, `/auth/magic-link/${token}`, fields[i] ?? {})));
    expect(results.map((r) => r.status).sort()).toEqual([303, 410, 410]);
  });

  it('stores only the hash of the link and session tokens', async () => {
    const jar = new Jar();
    await jar.post(t, '/auth/magic-link', { email: 'hash@example.com' });
    const token = lastLinkToken(t);
    await jar.openLink(t, token);
    const session = jar.cookies.get('__Host-lw_session') ?? '';
    expect(session).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const live = await t.app.get(SESSIONS).verify(session);
    expect(live).not.toBeNull();
    const dump = JSON.stringify((await t.app.get(DB).execute(sql`select * from auth_sessions, auth_magic_links`)).rows);
    expect(dump).not.toContain(token);
    expect(dump).not.toContain(session);
  });

  it('gives 401 for an unknown token on the POST and 400 for a malformed email', async () => {
    expect((await new Jar().openLink(t, 'x'.repeat(43))).status).toBe(401);
    const bad = await new Jar().post(t, '/auth/magic-link', { email: 'not-an-email' });
    expect(bad.status).toBe(400);
  });

  it('limits link requests per email', async () => {
    const jar = new Jar();
    for (let i = 0; i < 5; i++) expect((await jar.post(t, '/auth/magic-link', { email: 'many@example.com' })).status).toBe(202);
    const sixth = await jar.post(t, '/auth/magic-link', { email: 'many@example.com' });
    expect(sixth.status).toBe(429);
    expect(Number(sixth.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});
