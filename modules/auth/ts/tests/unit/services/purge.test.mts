import { DB } from '@launchwrighthq/db';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { AUTH_ACTIVITY, emailCodes, LINK_TOKENS, magicLinks, sessions, SESSIONS, trustedBrowsers, USERS, VISITORS } from '../../../src/index.mts';
import { purgeAuth } from '../../../src/services/purge.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

const DAY = 86_400_000;

let t: TestApp;

afterEach(async () => {
  await t.close();
});

describe('purgeAuth', () => {
  it('deletes the expired sessions, links and codes and keeps the fresh ones', async () => {
    const clock = fakeClock('2026-11-13T10:00:00Z');
    t = await testApp({ clock });
    const db = t.app.get(DB);
    const user = await t.app.get(USERS).create(TENANT, { email: 'ada@example.com' });
    const old = await t.app.get(SESSIONS).create({ tenantId: TENANT, userId: user.id, method: 'test', place: {} });
    const past = new Date(old.session.expiresAt.getTime());
    await clock.advance(old.session.expiresAt.getTime() - clock.now() + 2 * DAY);
    const fresh = await t.app.get(SESSIONS).create({ tenantId: TENANT, userId: user.id, method: 'test', place: {} });
    const later = new Date(clock.now() + DAY);
    const email = 'ada@example.com';
    await db.insert(magicLinks).values([
      { tenantId: TENANT, email, tokenHash: 'old-link', expiresAt: past },
      { tenantId: TENANT, email, tokenHash: 'new-link', expiresAt: later },
    ]);
    await db.insert(emailCodes).values([
      { tenantId: TENANT, email, codeHash: 'old-code', expiresAt: past },
      { tenantId: TENANT, email, codeHash: 'new-code', expiresAt: later },
    ]);
    await db.insert(trustedBrowsers).values([
      { userId: user.id, tokenHash: 'old-trust', expiresAt: past },
      { userId: user.id, tokenHash: 'new-trust', expiresAt: later },
    ]);
    const c = t.app;
    const report = await purgeAuth(
      { db, activity: c.get(AUTH_ACTIVITY), visitors: c.get(VISITORS), linkTokens: c.get(LINK_TOKENS), clock },
      { eventsDays: 90, visitorsDays: 30 },
    );
    expect(report).toMatchObject({ sessions: 1, trustedBrowsers: 1, magicLinks: 1, emailCodes: 1 });
    expect((await db.select({ id: sessions.id }).from(sessions)).map((r) => r.id)).toEqual([fresh.session.id]);
    expect((await db.select({ h: magicLinks.tokenHash }).from(magicLinks)).map((r) => r.h)).toEqual(['new-link']);
    expect((await db.select({ h: emailCodes.codeHash }).from(emailCodes)).map((r) => r.h)).toEqual(['new-code']);
    expect((await db.select({ h: trustedBrowsers.tokenHash }).from(trustedBrowsers)).map((r) => r.h)).toEqual(['new-trust']);
  });
});
