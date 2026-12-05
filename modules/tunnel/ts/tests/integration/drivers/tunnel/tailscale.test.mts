import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TailscaleTunnelDriver } from '../../../../src/index.mts';
import { closeDrivers, closing } from '../../../support/drivers.mts';
import { BIN, rejection, scratch } from '../../../support/stubs.mts';

const binary = join(BIN, 'tailscale');

afterEach(closeDrivers);

describe('tailscale driver', () => {
  it('reads the DNS name, serves the port in the background, and turns it off on close', async () => {
    const s = await scratch();
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', env: { STUB_ARGS_FILE: s.argsFile } }));
    const t = await d.open(41030);
    expect(t.url).toBe('https://devbox.tail1234.ts.net');
    await t.close();
    expect(await s.args()).toEqual(['status --json', 'serve --bg --https=443 http://127.0.0.1:41030', 'serve --https=443 off']);
  });

  it('gives a second tunnel the next HTTPS port and frees the port on close', async () => {
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', httpsPorts: [443, 8443] }));
    const a = await d.open(41031);
    const b = await d.open(41032);
    expect(b.url).toBe('https://devbox.tail1234.ts.net:8443');
    const err = await rejection(d.open(41033));
    expect(err.code).toBe('tunnel.tailscale.ports');
    await a.close();
    const c = await d.open(41033);
    expect(c.url).toBe('https://devbox.tail1234.ts.net');
    await d.closeAll();
    expect(b.url).not.toBe(a.url);
  });

  it('uses tailscale funnel when funnel is true', async () => {
    const s = await scratch();
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', funnel: true, env: { STUB_ARGS_FILE: s.argsFile } }));
    await (await d.open(41034)).close();
    expect(await s.args()).toEqual(['status --json', 'funnel --bg --https=443 http://127.0.0.1:41034', 'funnel --https=443 off']);
  });

  it('rejects with tunnel.command.failed and the stderr lines when serve is refused', async () => {
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', env: { STUB_MODE: 'fail' } }));
    const err = await rejection(d.open(41035));
    expect(err.code).toBe('tunnel.command.failed');
    expect(err.message).toContain('Serve is not enabled on your tailnet.');
    expect(err.context?.stderr).toHaveLength(3);
    expect(await d.status()).toEqual([]);
  });

  it('names the stdout lines and the HTTPS certificate cause when serve gets a 501', async () => {
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', env: { STUB_MODE: 'no-https' } }));
    const err = await rejection(d.open(41037));
    expect(err.code).toBe('tunnel.command.failed');
    expect(err.message).toBe(
      'tailscale serve --bg --https=443 http://127.0.0.1:41037 failed with code 1. Last stdout lines:\n' +
        'error enabling https feature: error 501 Not Implemented\n' +
        'The tailnet control server does not offer HTTPS certificates. Tailscale serve and funnel need them, and a self-hosted control server may not have them. Use the caddy-tailscale driver or another driver.',
    );
    expect(err.context).toMatchObject({ stdout: ['error enabling https feature: error 501 Not Implemented'], stderr: [], hint: 'no-https-certificates' });
    expect(await d.status()).toEqual([]);
  });

  it('rejects with tunnel.tailscale.down when the backend is not running', async () => {
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', env: { STUB_MODE: 'stopped' } }));
    const err = await rejection(d.open(41036));
    expect(err.code).toBe('tunnel.tailscale.down');
  });
});
