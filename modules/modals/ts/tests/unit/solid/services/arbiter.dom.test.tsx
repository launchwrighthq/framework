// The Solid adapter: a candidate registers with its owner, the holder is a signal, and the shell
// wiring arrives on each path and serves a waiting ask when the busy source ends.
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { createRoot, createSignal } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ARBITER_DEFAULTS } from '../../../../src/core/index.mts';
import { useCandidate, useSlotHolder, wireArbiter } from '../../../../src/solid/index.mts';
import { type ArbiterHarness, arbiterHarness, testCandidate } from '../../../../src/testing/index.mts';

let clock: FakeClock;
let h: ArbiterHarness;
let dispose: (() => void) | undefined;
beforeEach(() => {
  clock = fakeClock();
  h = arbiterHarness(clock);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
});

/** Runs `fn` in a new reactive root that the test disposes. */
function mount<T>(fn: () => T): T {
  return createRoot((d) => {
    dispose = d;
    return fn();
  });
}

describe('Solid adapter', () => {
  it('registers a candidate until its owner is disposed', async () => {
    const holder = mount(() => {
      useCandidate(testCandidate('welcome', 10), h.arbiter);
      return useSlotHolder(h.arbiter);
    });
    await h.arbiter.fireMoment('arrival', '/');
    expect(holder()).toBe('welcome');
    dispose?.();
    dispose = undefined;
    expect(h.arbiter.holder()).toBeNull();
  });

  it('arrives again when the bare path changes', async () => {
    const shown = testCandidate('welcome', 10, { eligible: (path) => path === '/b' });
    h.arbiter.register(shown);
    const setPath = mount(() => {
      const [path, set] = createSignal('/a');
      wireArbiter(path, { arbiter: h.arbiter });
      return set;
    });
    await clock.advance(ARBITER_DEFAULTS.settleMs);
    expect(h.arbiter.holder()).toBeNull();
    setPath('/b');
    await clock.advance(ARBITER_DEFAULTS.settleMs);
    expect(h.arbiter.holder()).toBe('welcome');
  });

  it('serves a waiting ask when the busy source ends', () => {
    h.arbiter.register(testCandidate('linked', 10, { instant: true, moments: [] }));
    const setBusy = mount(() => {
      const [busy, set] = createSignal(true);
      wireArbiter(() => '/', { arbiter: h.arbiter, busy: [busy] });
      return set;
    });
    h.arbiter.requestInstant('linked');
    expect(h.arbiter.holder()).toBeNull();
    setBusy(false);
    expect(h.arbiter.holder()).toBe('linked');
  });

  it('runs the hold call while the slot is held', async () => {
    const log: string[] = [];
    mount(() =>
      wireArbiter(() => '/', {
        arbiter: h.arbiter,
        onHeld: () => {
          log.push('pause');
          return () => log.push('play');
        },
      }),
    );
    h.arbiter.register(testCandidate('welcome', 10));
    await clock.advance(ARBITER_DEFAULTS.settleMs);
    h.arbiter.release('welcome', 'close');
    expect(log).toEqual(['pause', 'play']);
  });
});
