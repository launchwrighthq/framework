// The reads of the show records for the console, and the prune of old rows.
import { DB } from '@launchwrighthq/db';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { MODAL_EVENTS, modalsEvents } from '../../../src/index.mts';
import { shownEvent, signedIn, TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp | undefined;
let clock: FakeClock;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

async function boot(modals: Record<string, unknown> = {}): Promise<TestApp> {
  clock = fakeClock('2026-03-01T00:00:00Z');
  t = await testApp({ modals, clock });
  return t;
}

/** Records the raise of `modal` for `userId`, as the record route does. */
async function show(userId: string, modal: string): Promise<void> {
  await t?.app.get(MODAL_EVENTS).recordShown(TENANT, { userId }, shownEvent(modal));
}

describe('ModalEvents', () => {
  it('counts the shows of each modal and each outcome', async () => {
    const app = await boot({ ids: ['welcome', 'offer', 'spare'] });
    const ada = await signedIn(app);
    for (const outcome of ['primary', 'close'] as const) {
      const shown = shownEvent('welcome');
      await app.post(shown, ada);
      await app.post({ ...shown, event: 'closed', outcome }, ada);
    }
    await app.post(shownEvent('offer'), ada);
    const rows = await app.app.get(MODAL_EVENTS).totals(TENANT, { from: null, to: new Date('2026-03-02T00:00:00Z') });
    expect(rows).toEqual([
      { modal: 'welcome', shown: 2, primary: 1, secondary: 0, close: 1, left: 0, replaced: 0, none: 0 },
      { modal: 'offer', shown: 1, primary: 0, secondary: 0, close: 0, left: 0, replaced: 0, none: 1 },
      { modal: 'spare', shown: 0, primary: 0, secondary: 0, close: 0, left: 0, replaced: 0, none: 0 },
    ]);
  });

  it('counts only the shows inside the span', async () => {
    const app = await boot();
    const ada = await signedIn(app);
    await show(ada.userId, 'welcome');
    await clock.advance(86_400_000);
    await show(ada.userId, 'welcome');
    const rows = await app.app.get(MODAL_EVENTS).totals(TENANT, { from: new Date('2026-03-02T00:00:00Z'), to: new Date('2026-03-03T00:00:00Z') });
    expect(rows.map((r) => [r.modal, r.shown])).toEqual([['welcome', 1]]);
  });

  it('lists the shows of one user newest first', async () => {
    const app = await boot();
    const ada = await signedIn(app);
    const bob = await signedIn(app);
    await show(ada.userId, 'first');
    await clock.advance(1000);
    await show(ada.userId, 'second');
    await show(bob.userId, 'other');
    expect((await app.app.get(MODAL_EVENTS).ofUser(TENANT, ada.userId)).map((r) => r.modal)).toEqual(['second', 'first']);
  });

  it('prunes the rows older than the kept days', async () => {
    const app = await boot();
    const ada = await signedIn(app);
    await show(ada.userId, 'old');
    await clock.advance(10 * 86_400_000);
    await show(ada.userId, 'new');
    await clock.advance(86_400_000);
    const deleted = await app.app.get(MODAL_EVENTS).prune(5, 1);
    const left = await app.app.get(DB).select({ modal: modalsEvents.modal }).from(modalsEvents);
    expect([deleted, left]).toEqual([1, [{ modal: 'new' }]]);
  });
});
