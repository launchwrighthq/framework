import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { CloudflaredTunnelDriver } from '../../../../src/index.mts';
import { closeDrivers, closing, HOST } from '../../../support/drivers.mts';
import { alive, BIN, ended, pidIn, rejection, scratch } from '../../../support/stubs.mts';

const binary = join(BIN, 'cloudflared');
/** The port of the named quick tunnel test: an argument of the stub, which binds nothing. */
const NAMED_PORT = 41019;

function driver(cfg: Record<string, unknown> = {}, env: Record<string, string> = {}): CloudflaredTunnelDriver {
  return closing(new CloudflaredTunnelDriver({ binary, readiness: 'off', timeoutMs: 5000, ...cfg, env }, { host: HOST }));
}

afterEach(closeDrivers);

describe('cloudflared driver', () => {
  it('spawns a quick tunnel to 127.0.0.1 and parses the trycloudflare.com URL', async () => {
    const s = await scratch();
    const d = driver({}, { STUB_ARGS_FILE: s.argsFile });
    const t = await d.open(41010);
    expect(t.url).toBe('https://quiet-river-41010.trycloudflare.com');
    expect(await s.args()).toEqual(['tunnel --url http://127.0.0.1:41010']);
  });

  it('points the tunnel at the target host of the config', async () => {
    const s = await scratch();
    const d = driver({ targetHost: '192.0.2.10' }, { STUB_ARGS_FILE: s.argsFile });
    await d.open(41009);
    expect(await s.args()).toEqual(['tunnel --url http://192.0.2.10:41009']);
  });

  it('refuses a hostname with tunnel.hostname.unsupported before running the tool', async () => {
    const s = await scratch();
    const d = driver({}, { STUB_ARGS_FILE: s.argsFile });
    const err = await rejection(d.open(41011, { hostname: 'dev.example.test', name: 'lw-dev' }));
    expect(err.code).toBe('tunnel.hostname.unsupported');
    expect(d.supports('hostname')).toBe(false);
    await expect(s.args()).rejects.toThrow(/ENOENT/);
  });

  it('keeps the name of a quick tunnel in status', async () => {
    const d = driver();
    await d.open(NAMED_PORT, { name: 'web' });
    expect(await d.status()).toEqual([expect.objectContaining({ port: NAMED_PORT, name: 'web' })]);
  });

  it('close() kills the whole process group, also the child of the tool', async () => {
    const s = await scratch();
    const d = driver({}, { STUB_PIDFILE: s.pidFile });
    const t = await d.open(41012);
    const pid = (await d.status())[0]?.pid;
    const child = await pidIn(s.pidFile);
    expect(pid).toBeGreaterThan(0);
    expect(alive(child)).toBe(true);
    await t.close();
    expect(await ended(pid as number)).toBe(true);
    expect(await ended(child)).toBe(true);
  });

  it('rejects with tunnel.exited and the last 20 stderr lines when the tool exits early', async () => {
    const d = driver({}, { STUB_MODE: 'fail', STUB_SECRET: 'sk-very-secret-value' });
    const err = await rejection(d.open(41013));
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect(err.code).toBe('tunnel.exited');
    expect(err.message).toContain('exited with code 1');
    const tail = err.context?.stderr as string[];
    expect(tail).toHaveLength(20);
    expect(tail[0]).toContain('stub failure line 12');
    expect(tail[19]).toContain('token in output [redacted]');
    expect(err.message).toContain('stub failure line 30');
    expect(err.message).not.toContain('stub failure line 11\n');
    expect(err.message).not.toContain('sk-very-secret-value');
    expect(JSON.stringify(err.context)).not.toContain('sk-very-secret-value');
    expect(await d.status()).toEqual([]);
  });

  it('does not take the api.trycloudflare.com host of an error line as the URL', async () => {
    const err = await rejection(driver({}, { STUB_MODE: 'apierror' }).open(41014));
    expect(err.code).toBe('tunnel.exited');
    expect(err.message).toContain('failed to request quick Tunnel');
  });

  it('rejects with tunnel.timeout and stops the tool when no URL comes', async () => {
    const s = await scratch();
    const d = driver({ timeoutMs: 3000 }, { STUB_MODE: 'silent', STUB_PIDFILE: s.pidFile });
    const err = await rejection(d.open(41015));
    expect(err.code).toBe('tunnel.timeout');
    expect(err.message).toContain('Requesting new quick Tunnel');
    const child = await pidIn(s.pidFile);
    expect(await ended(child)).toBe(true);
  });

  it('drops a tunnel from status when the tool exits by itself', async () => {
    const d = driver();
    const t = await d.open(41016);
    const pid = (await d.status())[0]?.pid as number;
    process.kill(pid, 'SIGKILL');
    await expect(t.closed).resolves.toBeUndefined();
    await expect.poll(async () => (await d.status()).length).toBe(0);
    // close() of a tunnel that ended by itself waits for its output to close, then gives no error.
    await t.close();
    expect(await d.status()).toEqual([]);
  });

  it('rejects with tunnel.binary.missing when the binary does not exist', async () => {
    const err = await rejection(new CloudflaredTunnelDriver({ binary: join(BIN, 'no-such-tool') }, { host: HOST }).open(41017));
    expect(err.code).toBe('tunnel.binary.missing');
    expect(err.message).toContain('tunnel.drivers.cloudflared.binary');
  });

  it('prints that the local server is public at each open', async () => {
    const lines: string[] = [];
    const d = closing(new CloudflaredTunnelDriver({ binary, readiness: 'off', timeoutMs: 5000 }, { host: HOST, warn: (l) => lines.push(l) }));
    const a = await d.open(41018);
    await a.close();
    const b = await d.open(41018);
    expect(lines).toEqual([`cloudflared: the local server on port 41018 is public at ${a.url}`, `cloudflared: the local server on port 41018 is public at ${b.url}`]);
  });
});
