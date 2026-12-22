import { sweep } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { checkGpuWrite, knowsKey } from '../../../src/services/write-check.mts';
import { makeState, withLimit } from '../../support/fleet.mts';

const state = makeState();

function codeOf(key: string, value: unknown): string | undefined {
  try {
    checkGpuWrite(state, key, value);
    return undefined;
  } catch (err) {
    return (err as { code: string }).code;
  }
}

describe('checkGpuWrite', () => {
  const refused: Array<[string, string, unknown, string]> = [
    ['an unknown group', 'gpu.group.music.daily', { USD: 100 }, 'gpu.group.unknown'],
    ['an unknown pool', 'gpu.pool.music.max', 1, 'gpu.pool.unknown'],
    ['an unknown card type', 'gpu.card.b200.daily', { USD: 100 }, 'gpu.card.unknown'],
    ['an unknown supplier', 'gpu.supplier.acme.daily', { USD: 100 }, 'gpu.supplier.unknown'],
    ['an unknown service', 'gpu.service.music.copies', 1, 'gpu.service.unknown'],
    ['a negative amount of money', 'gpu.group.video.daily', { USD: -1 }, 'gpu.value.invalid'],
    ['a negative count', 'gpu.group.video.max_gpus', -1, 'gpu.value.invalid'],
    ['a currency that is no code', 'gpu.group.video.daily', { dollars: 1 }, 'gpu.value.invalid'],
    ['a pool min above its max', 'gpu.pool.chat.min', 4, 'gpu.value.invalid'],
    ['a pool max below its min', 'gpu.pool.chat.max', 0, 'gpu.value.invalid'],
    ['an empty card list', 'gpu.group.video.cards', [], 'gpu.group.no_cards'],
    ['a card type that the plan does not have', 'gpu.group.video.cards', ['b200'], 'gpu.card.unknown'],
    ['a pool card outside the list of its group', 'gpu.pool.video-long.cards', ['rtx-4090'], 'gpu.card.invalid'],
    ['a supplier list with an unknown name', 'gpu.defaults.suppliers', ['acme'], 'gpu.supplier.unknown'],
    ['a total below the shares', 'gpu.limit.daily', { USD: 4999 }, 'gpu.limit.shares'],
    ['a share above the limit of its own group', 'gpu.group.chat.share_daily', { USD: 4001 }, 'gpu.limit.shares'],
    ['a group limit below its own share', 'gpu.group.chat.daily', { USD: 2999 }, 'gpu.limit.shares'],
    ['a GPU limit below the share of the group', 'gpu.group.chat.max_gpus', 0, 'gpu.limit.shares'],
  ];

  it('refuses each value that the fleet cannot use, with its own code', async () => {
    await sweep(refused, ([, key, value, code]) => {
      expect(codeOf(key, value)).toBe(code);
    });
  });

  it.each([
    ['a total equal to the shares', 'gpu.limit.daily', { USD: 5000 }],
    ['a limit of a card type', 'gpu.card.a100-80.daily', { USD: 100 }],
    ['a card set of the plan', 'gpu.group.video.cards', ['large']],
    ['no limit at all', 'gpu.group.chat.daily', 'none'],
    ['a reset of a group that left the plan', 'gpu.group.music.daily', null],
    ['a key of another module', 'feed.banner', -1],
  ])('saves %s without a refusal', (_what, key, value) => {
    expect(codeOf(key, value)).toBeUndefined();
  });

  it('refuses a share that puts the shares above the total', () => {
    const tight = withLimit(state, 'production', { daily: { USD: 5500 } });
    expect(() => checkGpuWrite(tight, 'gpu.group.livestream.share_daily', { USD: 600 })).toThrow('The shares would add up to $56.00, above the daily limit of $55.00 of production.');
  });

  // A plan can hold more shares than its total: 5000 in the shares, 4000 in the total.
  const above = withLimit(state, 'production', { daily: { USD: 4000 }, maxGpus: 0 });

  it.each([
    ['a share that goes down but stays above', 'gpu.group.chat.share_daily', { USD: 2500 }],
    ['a total that goes up but stays below the shares', 'gpu.limit.daily', { USD: 4500 }],
    ['a limit of a group that is not part of the excess', 'gpu.group.livestream.daily', { USD: 1000 }],
    ['a GPU limit that leaves the excess as it is', 'gpu.group.video.max_gpus', 2],
  ])('saves %s next to an older excess',(_what, key, value) => {
    expect(() => checkGpuWrite(above, key, value)).not.toThrow();
  });

  it('refuses a change that makes an excess larger', () => {
    expect(() => checkGpuWrite(above, 'gpu.group.video.share_daily', { USD: 2100 })).toThrow('The shares would add up to $51.00, above the daily limit of $40.00 of production.');
    expect(() => checkGpuWrite(above, 'gpu.group.video.share_gpus', 1)).toThrow('The shares would add up to 2 GPUs, above the limit of 0 GPUs of production.');
  });

  it('names the amounts in the message of a share refusal', () => {
    expect(() => checkGpuWrite(state, 'gpu.limit.daily', { USD: 4000 })).toThrow('The shares would add up to $50.00, above the daily limit of $40.00 of production.');
  });
});

describe('knowsKey', () => {
  it('knows the names of the plan and every key without a name', () => {
    expect(['gpu.group.video.daily', 'gpu.limit.daily', 'gpu.group.music.daily', 'feed.banner'].map((key) => knowsKey(state, key))).toEqual([true, true, false, false]);
  });
});
