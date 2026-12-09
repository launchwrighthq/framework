// The arbiter and its gate, with the Modals check: two candidates at
// one moment show only the higher rank, and a third raise in one page load is refused.
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { ARBITER_DEFAULTS, type ModalCandidate } from '../../../../src/core/index.mts';
import { type ArbiterHarness, arbiterHarness, testCandidate } from '../../../../src/testing/index.mts';

let clock: FakeClock;
let h: ArbiterHarness;

beforeEach(() => {
  clock = fakeClock();
  h = arbiterHarness(clock);
});

/** Arrives at `path` and lets the settle time pass. */
async function arrive(path = '/'): Promise<void> {
  h.arbiter.arriveAt(path);
  await clock.advance(ARBITER_DEFAULTS.settleMs);
}

/** A prepare that answers `answer` after `ms` of the fake clock. */
const after =
  (ms: number, answer: boolean): NonNullable<ModalCandidate['prepare']> =>
  async () => {
    await clock.sleep(ms);
    return answer;
  };

describe('createArbiter', () => {
  it('shows only the higher rank of two candidates at one moment', async () => {
    const low = testCandidate('low', 10);
    const high = testCandidate('high', 40);
    h.arbiter.register(low);
    h.arbiter.register(high);
    await arrive();
    expect(h.arbiter.holder()).toBe('high');
    expect([high.raised, low.raised]).toEqual([1, 0]);
  });

  it('refuses a third raise in one page load', async () => {
    const candidates = ['first', 'second', 'third'].map((id) => testCandidate(id, 10));
    const raisedIds: Array<string | null> = [];
    for (const c of candidates) {
      const withdraw = h.arbiter.register(c);
      await clock.advance(ARBITER_DEFAULTS.cooldownMs);
      raisedIds.push(await h.arbiter.fireMoment('arrival', '/'));
      h.arbiter.release(c.id, 'close');
      withdraw();
    }
    expect(raisedIds).toEqual(['first', 'second', null]);
  });

  it('fires the arrival only after the path stays for the settle time', async () => {
    h.arbiter.register(testCandidate('welcome', 10));
    h.arbiter.arriveAt('/');
    await clock.advance(ARBITER_DEFAULTS.settleMs - 1);
    expect(h.arbiter.holder()).toBeNull();
    await clock.advance(1);
    expect(h.arbiter.holder()).toBe('welcome');
  });

  it('drops the arrival of a path that the reader left before it settled', async () => {
    const first = testCandidate('first-screen', 10, { eligible: (path) => path === '/a' });
    h.arbiter.register(first);
    h.arbiter.arriveAt('/a');
    await clock.advance(ARBITER_DEFAULTS.settleMs - 1);
    await arrive('/b');
    expect(first.raised).toBe(0);
  });

  it('waits for the screen to be ready before the arrival', async () => {
    let ready: () => void = () => undefined;
    h = arbiterHarness(clock, { whenReady: () => new Promise<void>((resolve) => (ready = resolve)) });
    h.arbiter.register(testCandidate('welcome', 10));
    await arrive();
    expect(h.arbiter.holder()).toBeNull();
    ready();
    await clock.advance(0);
    expect(h.arbiter.holder()).toBe('welcome');
  });

  it('raises nothing while an overlay is open', async () => {
    h.arbiter.register(testCandidate('welcome', 10));
    const close = h.overlays.open();
    await arrive();
    expect(h.arbiter.holder()).toBeNull();
    close();
    expect(await h.arbiter.fireMoment('arrival', '/')).toBe('welcome');
  });

  it('raises nothing while a busy source is true', async () => {
    let busy = true;
    h.arbiter.configure({ busy: [() => busy] });
    h.arbiter.register(testCandidate('welcome', 10));
    await arrive();
    expect(h.arbiter.holder()).toBeNull();
    busy = false;
    expect(await h.arbiter.fireMoment('arrival', '/')).toBe('welcome');
  });

  it('keeps the slot quiet for the cooldown after a close', async () => {
    const withdraw = h.arbiter.register(testCandidate('first', 10));
    await arrive();
    h.arbiter.release('first', 'close');
    withdraw();
    h.arbiter.register(testCandidate('second', 5));
    await clock.advance(ARBITER_DEFAULTS.cooldownMs - 1);
    expect(await h.arbiter.fireMoment('arrival', '/')).toBeNull();
    await clock.advance(1);
    expect(await h.arbiter.fireMoment('arrival', '/')).toBe('second');
  });

  it('keeps the cooldown of a close in storage for the next page load', async () => {
    h.arbiter.register(testCandidate('first', 10));
    await arrive();
    h.arbiter.release('first', 'close');
    const next = arbiterHarness(clock, { storage: h.storage });
    next.arbiter.register(testCandidate('second', 10));
    expect(await next.arbiter.fireMoment('arrival', '/')).toBeNull();
  });

  it('keeps a raise of an exempt candidate out of the budget', async () => {
    const withdraw = h.arbiter.register(testCandidate('free', 50, { exempt: true }));
    await arrive();
    h.arbiter.release('free', 'close');
    withdraw();
    // A registration after the arrival joins the settled screen.
    h.arbiter.register(testCandidate('paid', 10));
    await clock.advance(0);
    expect(h.arbiter.holder()).toBe('paid');
  });

  it('shares the prepare time of one moment among the candidates', async () => {
    const slow = testCandidate('slow', 50, { prepare: after(2000, false) });
    const late = testCandidate('late', 40, { prepare: after(1500, true) });
    h.arbiter.register(slow);
    h.arbiter.register(late);
    h.arbiter.arriveAt('/');
    await clock.advance(ARBITER_DEFAULTS.settleMs + ARBITER_DEFAULTS.prepareDeadlineMs + 1000);
    expect(h.arbiter.holder()).toBeNull();
    expect(late.raised).toBe(0);
  });

  it('passes to the next candidate when a prepare says no', async () => {
    h.arbiter.register(testCandidate('empty', 50, { prepare: after(100, false) }));
    h.arbiter.register(testCandidate('ready', 10, { prepare: after(100, true) }));
    h.arbiter.arriveAt('/');
    await clock.advance(ARBITER_DEFAULTS.settleMs + 200);
    expect(h.arbiter.holder()).toBe('ready');
  });

  it('stores no losing candidate for a later moment', async () => {
    const loser = testCandidate('loser', 10);
    h.arbiter.register(testCandidate('winner', 40));
    h.arbiter.register(loser);
    await arrive();
    h.arbiter.release('winner', 'close');
    await clock.advance(ARBITER_DEFAULTS.cooldownMs * 2);
    expect(loser.raised).toBe(0);
  });

  it('closes the holder as left on a route change', async () => {
    const welcome = testCandidate('welcome', 10, { eligible: (path) => path === '/' });
    h.arbiter.register(welcome);
    await arrive('/');
    h.arbiter.arriveAt('/other');
    expect([welcome.dismissed, h.arbiter.holder()]).toEqual([1, null]);
    expect(h.recorder.events.map((e) => [e.event, e.outcome])).toEqual([
      ['shown', undefined],
      ['closed', 'left'],
    ]);
  });

  it('keeps a blocking holder over a route change', async () => {
    h.arbiter.register(testCandidate('gate', 60, { blocking: true }));
    await arrive('/');
    h.arbiter.arriveAt('/other');
    expect(h.arbiter.holder()).toBe('gate');
  });

  it('lets an instant ask replace an ordinary holder', async () => {
    const ordinary = testCandidate('ordinary', 50);
    h.arbiter.register(ordinary);
    h.arbiter.register(testCandidate('linked', 10, { instant: true, moments: [] }));
    await arrive();
    h.arbiter.requestInstant('linked');
    expect([h.arbiter.holder(), ordinary.dismissed]).toEqual(['linked', 1]);
    expect(h.recorder.events.find((e) => e.event === 'closed')?.outcome).toBe('replaced');
  });

  it('never lets an instant ask replace a blocking holder', async () => {
    h.arbiter.register(testCandidate('gate', 10, { blocking: true }));
    h.arbiter.register(testCandidate('linked', 60, { instant: true, moments: [] }));
    await arrive();
    h.arbiter.requestInstant('linked');
    expect(h.arbiter.holder()).toBe('gate');
    h.arbiter.release('gate', 'primary');
    expect(h.arbiter.holder()).toBe('linked');
  });

  it('serves an ask that came before its candidate at the registration', () => {
    h.arbiter.requestInstant('linked');
    expect(h.arbiter.holder()).toBeNull();
    h.arbiter.register(testCandidate('linked', 10, { instant: true, moments: [] }));
    expect(h.arbiter.holder()).toBe('linked');
  });

  it('records the show and its close under one show id', async () => {
    h.arbiter.register(testCandidate('welcome', 10, { track: () => ({ abtest: 'welcome-copy', variant: 'b', proof: 'p1' }) }));
    await arrive();
    h.arbiter.release('welcome', 'primary', { face: 'video' });
    const [shown, closed] = h.recorder.events;
    expect(shown).toEqual({ event: 'shown', showId: shown?.showId, modal: 'welcome', surface: 'web', abtest: 'welcome-copy', variant: 'b', proof: 'p1' });
    expect(closed).toEqual({ event: 'closed', showId: shown?.showId, modal: 'welcome', surface: 'web', outcome: 'primary', face: 'video' });
  });

  it('records nothing for a candidate with record off', async () => {
    h.arbiter.register(testCandidate('quiet', 10, { record: false }));
    await arrive();
    h.arbiter.release('quiet', 'close');
    expect(h.recorder.events).toEqual([]);
  });

  it('keeps the modal when the recorder fails', async () => {
    const failures: string[] = [];
    h = arbiterHarness(clock, {
      recorder: async () => {
        throw new Error('offline');
      },
      onError: (_err, where) => failures.push(`${where.step}:${where.modal}`),
    });
    h.arbiter.register(testCandidate('welcome', 10));
    await arrive();
    await clock.advance(0);
    expect([h.arbiter.holder(), failures]).toEqual(['welcome', ['record:welcome']]);
  });

  it('tells each subscriber the new holder', async () => {
    const seen: Array<string | null> = [];
    h.arbiter.subscribe((id) => seen.push(id));
    h.arbiter.register(testCandidate('welcome', 10));
    await arrive();
    h.arbiter.release('welcome', 'close');
    expect(seen).toEqual(['welcome', null]);
  });
});
