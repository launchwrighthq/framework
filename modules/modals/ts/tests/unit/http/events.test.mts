// `POST /v1/modals/events`: shown and closed rows per user or visitor,
// the rate limit per subject, the proof check of a group, and the same events in `analytics`.
import { analyticsEvents, analyticsProvider, analyticsTables } from '@launchwrighthq/analytics';
import { DB } from '@launchwrighthq/db';
import { asc, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { MODALS_PROOF_CHECK, modalsEvents, type ProofCheck } from '../../../src/index.mts';
import { NOBODY, shownEvent, signedIn, type TestApp, testApp, type TestAppOptions, visitor } from '../../support/app.mts';

let t: TestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

async function boot(opts: TestAppOptions = {}): Promise<TestApp> {
  t = await testApp(opts);
  return t;
}

const rowOf = async (app: TestApp, showId: string) => (await app.app.get(DB).select().from(modalsEvents).where(eq(modalsEvents.showId, showId)))[0];

describe('POST /v1/modals/events', () => {
  it('opens the row of a show and fills its close for a signed-in user', async () => {
    const app = await boot();
    const ada = await signedIn(app);
    const shown = shownEvent('welcome');
    expect(await (await app.post(shown, ada)).json()).toEqual({ recorded: true });
    await app.post({ ...shown, event: 'closed', outcome: 'primary', face: 'video' }, ada);
    const row = await rowOf(app, shown.showId);
    expect([row?.userId, row?.visitorId, row?.modal, row?.outcome, row?.face, row?.shownSeen, row?.closedAt instanceof Date]).toEqual([ada.userId, null, 'welcome', 'primary', 'video', true, true]);
  });

  it('stores the row of a visitor under the visitor', async () => {
    const app = await boot();
    const guest = await visitor(app);
    const shown = shownEvent('welcome');
    await app.post(shown, guest);
    const row = await rowOf(app, shown.showId);
    expect([row?.visitorId, row?.userId]).toEqual([guest.visitorId, null]);
  });

  it('answers a caller with no session and no visitor and stores nothing', async () => {
    const app = await boot();
    const res = await app.post(shownEvent('welcome'), NOBODY);
    expect([res.status, await res.json(), (await app.app.get(DB).select().from(modalsEvents)).length]).toEqual([200, { recorded: false }, 0]);
  });

  it('lets a close that came first open the row for its raise', async () => {
    const app = await boot();
    const ada = await signedIn(app);
    const shown = shownEvent('welcome', { subjectRef: 'item-7' });
    await app.post({ ...shown, event: 'closed', outcome: 'close' }, ada);
    expect((await rowOf(app, shown.showId))?.shownSeen).toBe(false);
    expect(await (await app.post(shown, ada)).json()).toEqual({ recorded: true });
    const row = await rowOf(app, shown.showId);
    expect([row?.shownSeen, row?.outcome, row?.subjectRef]).toEqual([true, 'close', 'item-7']);
  });

  it('writes a resent close only once', async () => {
    const app = await boot();
    const ada = await signedIn(app);
    const closed = { ...shownEvent('welcome'), event: 'closed' as const, outcome: 'close' as const };
    await app.post(closed, ada);
    expect(await (await app.post(closed, ada)).json()).toEqual({ recorded: false });
  });

  it('leaves the show of another subject as it is', async () => {
    const app = await boot();
    const ada = await signedIn(app);
    const bob = await signedIn(app);
    const shown = shownEvent('welcome');
    await app.post(shown, ada);
    expect(await (await app.post({ ...shown, event: 'closed', outcome: 'primary' }, bob)).json()).toEqual({ recorded: false });
    expect((await rowOf(app, shown.showId))?.outcome).toBeNull();
  });

  it('refuses a body with a bad field', async () => {
    const app = await boot();
    const res = await app.post({ ...shownEvent('welcome'), surface: 'tv' as never }, await signedIn(app));
    expect([res.status, ((await res.json()) as { error: { code: string } }).error.code]).toEqual([400, 'modals.event.invalid']);
  });

  it('refuses a modal id outside the configured ids', async () => {
    const app = await boot({ modals: { ids: ['welcome'] } });
    const res = await app.post(shownEvent('other'), await signedIn(app));
    expect([res.status, ((await res.json()) as { error: { code: string } }).error.code]).toEqual([400, 'modals.event.modal']);
  });

  it('limits the events of one subject and not of another', async () => {
    const app = await boot({ modals: { events: { rate: '2/min' } } });
    const ada = await signedIn(app);
    const bob = await signedIn(app);
    const statuses = [];
    for (let i = 0; i < 3; i += 1) statuses.push((await app.post(shownEvent('welcome'), ada)).status);
    statuses.push((await app.post(shownEvent('welcome'), bob)).status);
    expect(statuses).toEqual([200, 200, 429, 200]);
  });

  it('keeps the group of a show only when the proof checks out', async () => {
    const check: ProofCheck = ({ abtest, variant, proof }) => proof === `${abtest}:${variant}:signed`;
    const app = await boot({ register: (a) => a.instance(MODALS_PROOF_CHECK, check) });
    const ada = await signedIn(app);
    const good = shownEvent('welcome', { abtest: 'copy', variant: 'b', proof: 'copy:b:signed' });
    const forged = shownEvent('welcome', { abtest: 'copy', variant: 'b', proof: 'made-up' });
    await app.post(good, ada);
    await app.post(forged, ada);
    expect([(await rowOf(app, good.showId))?.variant, (await rowOf(app, forged.showId))?.variant]).toEqual(['b', null]);
  });

  it('keeps no group when no proof check is bound', async () => {
    const app = await boot();
    const shown = shownEvent('welcome', { abtest: 'copy', variant: 'b', proof: 'copy:b:signed' });
    await app.post(shown, await signedIn(app));
    expect((await rowOf(app, shown.showId))?.variant).toBeNull();
  });

  it('sends the shown and closed events to analytics', async () => {
    const app = await boot({ providers: [analyticsProvider], tables: analyticsTables });
    const ada = await signedIn(app);
    const shown = shownEvent('welcome');
    await app.post(shown, ada);
    await app.post({ ...shown, event: 'closed', outcome: 'secondary' }, ada);
    const rows = await app.app.get(DB).select({ name: analyticsEvents.name, actorId: analyticsEvents.actorId, props: analyticsEvents.props }).from(analyticsEvents).orderBy(asc(analyticsEvents.name));
    expect(rows).toEqual([
      { name: 'modal.closed', actorId: ada.userId, props: { modal: 'welcome', surface: 'web', outcome: 'secondary' } },
      { name: 'modal.shown', actorId: ada.userId, props: { modal: 'welcome', surface: 'web' } },
    ]);
  });
});
