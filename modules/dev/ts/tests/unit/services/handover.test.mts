import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { clearHandover, markHandover, takeHandover } from '../../../src/services/handover.mts';

describe('takeHandover', () => {
  it('finds the mark of its own run once', async () => {
    const dir = await tmpDir();
    await markHandover(dir, 'nonce-a');
    expect([await takeHandover(dir, 'nonce-b'), await takeHandover(dir, 'nonce-a'), await takeHandover(dir, 'nonce-a')]).toEqual([false, true, false]);
  });

  it('finds no mark after the replacing run cleared it', async () => {
    const dir = await tmpDir();
    await markHandover(dir, 'nonce-a');
    await clearHandover(dir, 'nonce-a');
    expect(await takeHandover(dir, 'nonce-a')).toBe(false);
  });
});
