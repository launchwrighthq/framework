import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { TailscaleTunnelDriver } from '../../../../src/index.mts';
import { closeDrivers, closing } from '../../../support/drivers.mts';
import { BIN, rejection, scratch } from '../../../support/stubs.mts';

const binary = join(BIN, 'tailscale');

afterEach(closeDrivers);

/** A dev tailnet folder that holds a socket file for each instance. */
async function tailnet(...instances: string[]): Promise<string> {
  const dir = await tmpDir();
  for (const i of instances) {
    await mkdir(join(dir, i), { recursive: true });
    await writeFile(join(dir, i, 'tailscaled.sock'), '');
  }
  return dir;
}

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
        'The tailnet control server does not offer HTTPS certificates. Tailscale serve and funnel need them, and a self-hosted control server may not have them. Turn on HTTPS certificates on the tailnet, or use another driver.',
    );
    expect(err.context).toMatchObject({ stdout: ['error enabling https feature: error 501 Not Implemented'], stderr: [], hint: 'no-https-certificates' });
    expect(await d.status()).toEqual([]);
  });

  it('rejects with tunnel.tailscale.down when the backend is not running', async () => {
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', env: { STUB_MODE: 'stopped' } }));
    const err = await rejection(d.open(41036));
    expect(err.code).toBe('tunnel.tailscale.down');
  });

  it('passes the instance socket on every call and serves on 443 of each instance', async () => {
    const s = await scratch();
    const dir = await tailnet('shop', 'shop-web');
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', tailnetDir: dir, env: { STUB_ARGS_FILE: s.argsFile } }));
    const tg = await d.open(41050, { name: 'shop-tg', instance: 'shop' });
    const web = await d.open(41051, { name: 'shop-web', instance: 'shop-web' });
    expect([tg.url, web.url]).toEqual(['https://shop-devbox.tail1234.ts.net', 'https://shop-web-devbox.tail1234.ts.net']);
    await d.closeAll();
    const tgSocket = join(dir, 'shop', 'tailscaled.sock');
    const webSocket = join(dir, 'shop-web', 'tailscaled.sock');
    expect((await s.args()).sort()).toEqual(
      [
        `--socket ${tgSocket} status --json`,
        `--socket ${tgSocket} serve --bg --https=443 http://127.0.0.1:41050`,
        `--socket ${tgSocket} serve --https=443 off`,
        `--socket ${webSocket} status --json`,
        `--socket ${webSocket} serve --bg --https=443 http://127.0.0.1:41051`,
        `--socket ${webSocket} serve --https=443 off`,
      ].sort(),
    );
  });

  it('takes a socket path in place of an instance name', async () => {
    const s = await scratch();
    const socket = join(await tailnet('box'), 'box', 'tailscaled.sock');
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', env: { STUB_ARGS_FILE: s.argsFile } }));
    const t = await d.open(41052, { socket });
    expect(t.url).toBe('https://box-devbox.tail1234.ts.net');
    expect(await s.args()).toEqual([`--socket ${socket} status --json`, `--socket ${socket} serve --bg --https=443 http://127.0.0.1:41052`]);
  });

  it('skips the readiness check of an instance, which this machine cannot reach', async () => {
    const d = closing(new TailscaleTunnelDriver({ binary, tailnetDir: await tailnet('shop'), readiness: { timeoutMs: 1 } }));
    const t = await d.open(41053, { instance: 'shop' });
    expect(t.readiness).toBeUndefined();
  });

  it('rejects with tunnel.tailscale.socket and runs no tailscale call when the instance has no socket', async () => {
    const s = await scratch();
    const dir = await tailnet();
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', tailnetDir: dir, env: { STUB_ARGS_FILE: s.argsFile } }));
    const err = await rejection(d.open(41054, { instance: 'shop-web' }));
    expect(err.code).toBe('tunnel.tailscale.socket');
    expect(err.message).toBe(`tailscale: no dev tailnet instance shop-web at ${join(dir, 'shop-web', 'tailscaled.sock')}: start the tailscaled of instance shop-web.`);
    await expect(s.args()).rejects.toThrow(/ENOENT/);
    expect(await d.status()).toEqual([]);
  });

  it('names the instance to log in when the backend of an instance is not running', async () => {
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', tailnetDir: await tailnet('shop'), env: { STUB_MODE: 'stopped' } }));
    const err = await rejection(d.open(41055, { instance: 'shop' }));
    expect(err.code).toBe('tunnel.tailscale.down');
    expect(err.message).toBe('tailscale is not connected (state Stopped). Log in the tailscaled of instance shop with tailscale up.');
  });
});
