// The events of `auth` go through the queue outbox in the transaction of the change.
import { DB } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { outboxEvents, queueProvider, queueTables } from '@launchwrighthq/queue';
import { fakeClock } from '@launchwrighthq/testing';
import { asc } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { AUTH_ACTIVITY, AUTH_SESSION_ENDED, SESSIONS, USERS } from '../../../src/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;

afterEach(async () => {
  await t.close();
});

describe('AuthActivity', () => {
  it('writes the kernel events of a change into the queue outbox', async () => {
    t = await testApp({ providers: [queueProvider], queue: { default: 'fake', outbox: { relay: false }, retention: { enabled: false }, metrics: { enabled: false } } });
    await createTables(t.app.get(DB), queueTables);
    const user = await t.app.get(USERS).create(TENANT, { email: 'ada@example.com' });
    const sessions = t.app.get(SESSIONS);
    const made = await sessions.create({ tenantId: TENANT, userId: user.id, method: 'test', place: {} });
    await sessions.end(made.session.id, 'signed-out', { userId: user.id, tenantId: TENANT, via: 'session' });
    const rows = await t.app.get(DB).select({ name: outboxEvents.name, tenantId: outboxEvents.tenantId, payload: outboxEvents.payload }).from(outboxEvents).orderBy(asc(outboxEvents.occurredAt));
    expect(rows).toEqual([{ name: AUTH_SESSION_ENDED.name, tenantId: TENANT, payload: { userId: user.id, sessionId: made.session.id, reason: 'signed-out', deviceId: made.session.deviceId } }]);
  });

  it('purges the events older than the retention', async () => {
    const clock = fakeClock('2026-11-13T10:00:00Z');
    t = await testApp({ clock });
    const activity = t.app.get(AUTH_ACTIVITY);
    await activity.record(t.app.get(DB), { tenantId: TENANT, kind: 'sign-in', at: clock.date(), userId: 'u1' });
    await clock.advance(91 * 86_400_000);
    await activity.record(t.app.get(DB), { tenantId: TENANT, kind: 'sign-in', at: clock.date(), userId: 'u1' });
    expect(await activity.purge(new Date(clock.now() - 90 * 86_400_000))).toBe(1);
    expect(await activity.list(TENANT, 'u1', { limit: 10 })).toHaveLength(1);
  });
});
