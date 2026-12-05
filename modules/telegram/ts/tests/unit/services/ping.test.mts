// The `telegram-ping` feature: `/ping` replies `pong` and the round-trip time of one send, measured
// with the injected clock.
import { describe, expect, it } from 'vitest';
import { pingFeature } from '../../../src/services/ping.mts';
import { makeUpdate } from '../../../src/testing/index.mts';
import { BOT_A, harness } from '../../support/harness.mts';

/** A clock whose `now` steps by `stepMs` on each read, so the second read is `stepMs` after the first. */
function steppingClock(startMs: number, stepMs: number): { now(): number } {
  let t = startMs;
  return {
    now() {
      const value = t;
      t += stepMs;
      return value;
    },
  };
}

async function run(clock: { now(): number }) {
  const h = harness({ features: [pingFeature({ clock })], dict: { en: {} } });
  const bot = (await h.registry.get(BOT_A.id))!;
  await h.runtime.process(bot, makeUpdate.message('/ping'));
  return h;
}

describe('pingFeature', () => {
  it('replies pong with the measured round-trip in milliseconds', async () => {
    const h = await run(steppingClock(1000, 12));
    const text = (h.api.callsOf('editMessageText').at(-1) as { text: string }).text;
    expect(text).toMatch(/^pong \d+ ms$/);
    expect(text).toBe('pong 12 ms');
  });

  it('sends a plain pong before the timed edit', async () => {
    const h = await run(steppingClock(0, 5));
    expect((h.api.callsOf('sendMessage').at(-1) as { text: string }).text).toBe('pong');
  });
});
