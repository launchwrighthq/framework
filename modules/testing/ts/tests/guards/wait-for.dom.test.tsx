import { waitFor } from '@testing-library/dom';
import { beforeAll, describe, expect, it } from 'vitest';
import { type FakeClock, fakeClock } from '../../src/services/fake-clock.mts';
import { fakeTimers } from '../../src/services/fake-timers.mts';

describe('waitFor with the fake clock', () => {
  it('advances the fake clock one frame per step', async () => {
    fakeTimers();
    const clock = fakeClock();
    const start = clock.now();
    let ready = false;
    void clock.sleep(48).then(() => {
      ready = true;
    });
    await waitFor(() => expect(ready).toBe(true));
    expect(clock.now() - start).toBe(48);
  });

  it('moves the fake timers by the same frames', async () => {
    fakeTimers();
    let fired = false;
    setTimeout(() => {
      fired = true;
    }, 32);
    const start = Date.now();
    await waitFor(() => expect(fired).toBe(true));
    expect(Date.now() - start).toBe(32);
  });
});

describe('waitFor with a clock from beforeAll', () => {
  let shared: FakeClock;

  beforeAll(() => {
    shared = fakeClock();
  });

  for (const round of [1, 2]) {
    it(`moves the shared clock in round ${round} as well`, async () => {
      fakeTimers();
      const start = shared.now();
      let ready = false;
      void shared.sleep(32).then(() => {
        ready = true;
      });
      await waitFor(() => expect(ready).toBe(true));
      expect(shared.now() - start).toBe(32);
    });
  }
});
