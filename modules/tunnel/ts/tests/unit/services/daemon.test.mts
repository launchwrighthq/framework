import { describe, expect, it } from 'vitest';
import { DaemonLeases, type HeldDaemon } from '../../../src/services/daemon.mts';

/** A daemon that counts its starts and stops, and starts no process. */
function counted(): { starts: number; stops: number; start(): Promise<HeldDaemon> } {
  const state = {
    starts: 0,
    stops: 0,
    async start(): Promise<HeldDaemon> {
      state.starts += 1;
      return {
        pid: 100 + state.starts,
        stop: async () => {
          state.stops += 1;
        },
      };
    },
  };
  return state;
}

describe('DaemonLeases', () => {
  it('starts one daemon for two uses of an endpoint and stops it after the last release', async () => {
    const daemon = counted();
    const leases = new DaemonLeases();
    const [a, b] = await Promise.all([leases.acquire('/s/shop.sock', daemon.start), leases.acquire('/s/shop.sock', daemon.start)]);
    expect([daemon.starts, a.pid, b.pid]).toEqual([1, 101, 101]);
    await a.release();
    expect(daemon.stops).toBe(0);
    await b.release();
    expect(daemon.stops).toBe(1);
  });

  it('stops the daemon once when a use releases twice', async () => {
    const daemon = counted();
    const leases = new DaemonLeases();
    const a = await leases.acquire('/s/shop.sock', daemon.start);
    const b = await leases.acquire('/s/shop.sock', daemon.start);
    await a.release();
    await a.release();
    expect(daemon.stops).toBe(0);
    await b.release();
    expect(daemon.stops).toBe(1);
  });

  it('starts a new daemon after the last release and for another endpoint', async () => {
    const daemon = counted();
    const leases = new DaemonLeases();
    await (await leases.acquire('/s/shop.sock', daemon.start)).release();
    const again = await leases.acquire('/s/shop.sock', daemon.start);
    const other = await leases.acquire('/s/web.sock', daemon.start);
    expect([daemon.starts, again.pid, other.pid]).toEqual([3, 102, 103]);
  });

  it('forgets an endpoint whose start fails, so the next use starts again', async () => {
    const daemon = counted();
    const leases = new DaemonLeases();
    await expect(leases.acquire('/s/shop.sock', () => Promise.reject(new Error('no daemon')))).rejects.toThrow('no daemon');
    expect((await leases.acquire('/s/shop.sock', daemon.start)).pid).toBe(101);
  });
});
