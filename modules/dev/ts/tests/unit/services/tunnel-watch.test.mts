import { LaunchwrightError } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { FakeTunnelDriver, type Tunnel, type TunnelOpenOptions } from '@launchwrighthq/tunnel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type HeldTunnel, REOPEN_BACKOFF, watchTunnels } from '../../../src/index.mts';

/** A port that the fake driver only names in its URL. */
const PORT = 47500;

/** The fake driver, failing its next `failures` opens. */
class FlakyDriver extends FakeTunnelDriver {
  failures = 0;

  override async open(port: number, opts?: TunnelOpenOptions): Promise<Tunnel> {
    if (this.failures > 0) {
      this.failures -= 1;
      throw new LaunchwrightError('tunnel.exited', 'the tool exited before it gave a URL');
    }
    return super.open(port, opts);
  }
}

const runs: AbortController[] = [];
afterEach(() => {
  for (const r of runs.splice(0)) r.abort();
});

async function start(driver: FakeTunnelDriver) {
  const clock = fakeClock();
  const run = new AbortController();
  runs.push(run);
  const log: string[] = [];
  const urls: string[] = [];
  const held: HeldTunnel = { surface: 'web', port: PORT, driver, tunnel: await driver.open(PORT, { name: 'shop-web' }) };
  const done = watchTunnels([held], { project: 'shop', clock, log: (l) => log.push(l), signal: run.signal, reopened: async (h) => void urls.push(h.tunnel.url) });
  return { clock, run, log, urls, held, done };
}

describe('watchTunnels', () => {
  it('opens a dropped tunnel again after 1 s with a new URL', async () => {
    const driver = new FakeTunnelDriver();
    const w = await start(driver);
    driver.drop(PORT);
    await vi.waitFor(() => expect(w.log).toEqual(['tunnel for web closed; opening it again in 1.0 s']));
    await w.clock.advance(REOPEN_BACKOFF.initialMs - 1);
    expect(w.urls).toEqual([]);
    await w.clock.advance(1);
    await vi.waitFor(() => expect(w.urls).toEqual([`https://shop-web-${PORT}-1.tunnel.test`]));
    expect(w.held.tunnel.url).toBe(`https://shop-web-${PORT}-1.tunnel.test`);
    expect(w.log.at(-1)).toBe(`tunnel for web open again at https://shop-web-${PORT}-1.tunnel.test`);
    w.run.abort();
    await w.done;
  });

  it('doubles the wait after each failed open', async () => {
    const driver = new FlakyDriver();
    const w = await start(driver);
    driver.failures = 2;
    driver.drop(PORT);
    await vi.waitFor(() => expect(w.log).toHaveLength(1));
    await w.clock.advance(1000);
    await vi.waitFor(() => expect(w.log.at(-1)).toBe('tunnel for web did not open: the tool exited before it gave a URL; next try in 2.0 s'));
    await w.clock.advance(2000);
    await vi.waitFor(() => expect(w.log.at(-1)).toBe('tunnel for web did not open: the tool exited before it gave a URL; next try in 4.0 s'));
    await w.clock.advance(4000);
    await vi.waitFor(() => expect(w.urls).toHaveLength(1));
    w.run.abort();
    await w.done;
  });

  it('opens nothing after the run drains', async () => {
    const driver = new FakeTunnelDriver();
    const w = await start(driver);
    w.run.abort();
    await w.held.tunnel.close();
    await w.done;
    expect(w.log).toEqual([]);
    expect(await driver.status()).toEqual([]);
  });
});
