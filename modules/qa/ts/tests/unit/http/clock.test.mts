import { CLOCK, type Token } from '@launchwrighthq/kernel';
import { ShiftClock } from '@launchwrighthq/qa-engine/world';
import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { moveClock } from '../../../src/http/clock.mts';

const HOUR_MS = 3_600_000;

/** The handler arguments of one request on an app whose CLOCK is `clock`. */
function args(clock: unknown, shift: unknown) {
  const ctx = {
    req: new Request('http://127.0.0.1/__qa/clock'),
    url: new URL('http://127.0.0.1/__qa/clock'),
    params: {},
    get: <T,>(t: Token<T>): T => {
      if (t !== CLOCK) throw new Error(`unexpected token ${t.name}`);
      return clock as T;
    },
  };
  return { ctx, input: { shift } };
}

describe('moveClock', () => {
  it('moves the shift clock by a duration and answers the new time', async () => {
    const clock = new ShiftClock(fakeClock('2026-03-01T00:00:00Z'));
    expect(await moveClock(args(clock, '+2h'))).toEqual({ now: '2026-03-01T02:00:00.000Z', offsetMs: 2 * HOUR_MS });
  });

  it('answers 400 with the library code for a shift it cannot read', async () => {
    const clock = new ShiftClock(fakeClock('2026-03-01T00:00:00Z'));
    const failure = await moveClock(args(clock, 'soon')).then(
      () => null,
      (err: unknown) => err,
    );
    expect(failure).toMatchObject({ name: 'HttpError', status: 400, code: 'qa.clock.shift' });
  });

  it('answers 409 when the bound clock is not the shift clock', async () => {
    await expect(moveClock(args(fakeClock('2026-03-01T00:00:00Z'), '+1h'))).rejects.toMatchObject({ status: 409, code: 'qa.clock.fixed' });
  });
});
