import { describe, expect, it } from 'vitest';
import { FakeTunnelDriver } from '../../../../src/index.mts';

/** A port that the fake driver only names in its URL. */
const PORT = 41020;

describe('FakeTunnelDriver', () => {
  it('drop ends the tunnels of a port as an exiting tool does', async () => {
    const d = new FakeTunnelDriver();
    const t = await d.open(PORT, { name: 'web' });
    d.drop(PORT);
    await t.closed;
    expect(await d.status()).toEqual([]);
  });

  it('gives a new URL to each open after a drop', async () => {
    const d = new FakeTunnelDriver();
    expect((await d.open(PORT, { name: 'web' })).url).toBe(`https://web-${PORT}.tunnel.test`);
    d.drop(PORT);
    expect((await d.open(PORT, { name: 'web' })).url).toBe(`https://web-${PORT}-1.tunnel.test`);
    d.drop(PORT);
    expect((await d.open(PORT, { name: 'web' })).url).toBe(`https://web-${PORT}-2.tunnel.test`);
  });
});
