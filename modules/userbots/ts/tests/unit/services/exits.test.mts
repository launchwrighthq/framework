import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { Exits, type PeerAssignment, type PeerProxyPool } from '../../../src/services/exits.mts';

const EXIT: PeerAssignment = { exit: { url: () => 'socks5://u:p@192.0.2.1:1080' } };

function pool(assign: PeerProxyPool['assign']): PeerProxyPool & { seen: unknown[][] } {
  const seen: unknown[][] = [];
  return {
    seen,
    assign: (...args) => {
      seen.push(['assign', ...args]);
      return assign(...args);
    },
    async release(...args) {
      seen.push(['release', ...args]);
      return true;
    },
    async report(...args) {
      seen.push(['report', ...args]);
    },
  };
}

describe('Exits', () => {
  it('asks no pool when the proxy is off', async () => {
    const p = pool(async () => EXIT);
    expect(await new Exits('off', p).of('x', 'GB')).toBeUndefined();
    expect(p.seen).toEqual([]);
  });

  it('holds the exit of the task telegram in the country of the phone, reports it and gives it back', async () => {
    const p = pool(async () => EXIT);
    const exits = new Exits('required', p);
    const exit = await exits.of('x', 'GB');
    await exit?.failed();
    await exits.release('x');
    expect(exit?.url).toBe('socks5://u:p@192.0.2.1:1080');
    expect(p.seen).toEqual([
      ['assign', 'userbots:x', 'telegram', { country: 'GB' }],
      ['report', EXIT, 'SESSION', { reason: expect.any(String) }],
      ['release', 'userbots:x', 'telegram'],
    ]);
  });

  it('connects direct with no exit when the proxy is optional, and refuses when it is required', async () => {
    const none = pool(async () => null);
    expect(await new Exits('optional', none).of('x', null)).toBeUndefined();
    await expect(new Exits('required', none).of('x', null)).rejects.toMatchObject({ code: 'userbots.exit.none' });
    const down = pool(async () => {
      throw new LaunchwrightError('proxy.unavailable', 'no exit');
    });
    expect(await new Exits('optional', down).of('x', null)).toBeUndefined();
    await expect(new Exits('required', down).of('x', null)).rejects.toMatchObject({ code: 'userbots.exit.none' });
  });
});
