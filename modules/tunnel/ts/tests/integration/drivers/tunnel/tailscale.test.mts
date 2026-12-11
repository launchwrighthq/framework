import { type ChildProcess, spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { TailscaleTunnelDriver } from '../../../../src/index.mts';
import { closeDrivers, closing, HOST } from '../../../support/drivers.mts';
import { alive, BIN, ended, pidIn, rejection, scratch } from '../../../support/stubs.mts';

const binary = join(BIN, 'tailscale');
const daemonBinary = join(BIN, 'tailscaled');

const servers: Server[] = [];
const daemons: ChildProcess[] = [];

afterEach(async () => {
  await closeDrivers();
  for (const s of servers.splice(0)) s.close();
  // SIGTERM lets the stub daemon end its child process.
  for (const d of daemons.splice(0)) d.kill('SIGTERM');
});

/** A dev tailnet folder with a state folder per instance. `socket` is the content of each socket file, or none. */
async function tailnet(instances: string[], socket?: string): Promise<string> {
  const dir = await tmpDir();
  for (const i of instances) {
    await mkdir(join(dir, i), { recursive: true });
    if (socket !== undefined) await writeFile(join(dir, i, 'tailscaled.sock'), socket);
  }
  return dir;
}

/** A dev tailnet folder where a daemon of another owner answers for each instance. */
const external = (...instances: string[]): Promise<string> => tailnet(instances, 'external');

/** A loopback server on a free port: a live target of a Serve handler. */
async function listener(): Promise<number> {
  const server = createServer();
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as { port: number }).port;
}

/** A free loopback port with no listener: the target of a run that died. */
async function deadPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** A file with the `serve status --json` answer of one proxy handler on 443. */
async function handlerOn(target: number): Promise<string> {
  const file = join(await tmpDir(), 'serve.json');
  await writeFile(file, JSON.stringify({ TCP: { 443: { HTTPS: true } }, Web: { 'devbox.tail1234.ts.net:443': { Handlers: { '/': { Proxy: `http://127.0.0.1:${target}` } } } } }));
  return file;
}

describe('tailscale driver', () => {
  it('reads the DNS name and the handler, serves the port in the background, and turns it off on close', async () => {
    const s = await scratch();
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', env: { STUB_ARGS_FILE: s.argsFile } }, { host: HOST }));
    const t = await d.open(41030);
    expect(t.url).toBe('https://devbox.tail1234.ts.net');
    expect(t.pid).toBeUndefined();
    await t.close();
    expect(await s.args()).toEqual(['status --json', 'serve status --json', 'serve --bg --https=443 http://127.0.0.1:41030', 'serve --https=443 off']);
  });

  it('points the handler at the target host of the config', async () => {
    const s = await scratch();
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', targetHost: '192.0.2.10', env: { STUB_ARGS_FILE: s.argsFile } }, { host: HOST }));
    await d.open(41038);
    expect(await s.args()).toContain('serve --bg --https=443 http://192.0.2.10:41038');
  });

  it('gives a second tunnel the next HTTPS port and frees the port on close', async () => {
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', httpsPorts: [443, 8443] }, { host: HOST }));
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
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', funnel: true, env: { STUB_ARGS_FILE: s.argsFile } }, { host: HOST }));
    await (await d.open(41034)).close();
    expect(await s.args()).toEqual(['status --json', 'serve status --json', 'funnel --bg --https=443 http://127.0.0.1:41034', 'funnel --https=443 off']);
  });

  it('rejects with tunnel.command.failed and the stderr lines when serve is refused', async () => {
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', env: { STUB_MODE: 'fail' } }, { host: HOST }));
    const err = await rejection(d.open(41035));
    expect(err.code).toBe('tunnel.command.failed');
    expect(err.message).toContain('Serve is not enabled on your tailnet.');
    expect(err.context?.stderr).toHaveLength(3);
    expect(await d.status()).toEqual([]);
  });

  it('names the stdout lines and the HTTPS certificate cause when serve gets a 501', async () => {
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', env: { STUB_MODE: 'no-https' } }, { host: HOST }));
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
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', env: { STUB_MODE: 'stopped' } }, { host: HOST }));
    const err = await rejection(d.open(41036));
    expect(err.code).toBe('tunnel.tailscale.down');
  });

  it('takes a socket path in place of an instance name and starts no daemon', async () => {
    const s = await scratch();
    const socket = join(await external('box'), 'box', 'tailscaled.sock');
    const d = closing(new TailscaleTunnelDriver({ binary, daemonBinary, readiness: 'off', env: { STUB_ARGS_FILE: s.argsFile, STUB_DAEMON_ARGS_FILE: s.pidFile } }, { host: HOST }));
    const t = await d.open(41052, { socket });
    expect(t.url).toBe('https://box-devbox.tail1234.ts.net');
    expect(await s.args()).toEqual([`--socket ${socket} status --json`, `--socket ${socket} serve status --json`, `--socket ${socket} serve --bg --https=443 http://127.0.0.1:41052`]);
    await expect(readFile(s.pidFile, 'utf8')).rejects.toThrow(/ENOENT/);
  });

  it('refuses a socket path with no file on Linux before it calls tailscale', async () => {
    const socket = join(await tailnet([]), 'box', 'tailscaled.sock');
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off' }, { host: { ...HOST, platform: 'linux' } }));
    const err = await rejection(d.open(41053, { socket }));
    expect(err.code).toBe('tunnel.tailscale.socket');
  });

  it('gives a named pipe with no file to tailscale on win32', async () => {
    // A named pipe is no file, so the driver leaves the check to the CLI.
    const socket = join(await tailnet([]), 'box', 'tailscaled.sock');
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off' }, { host: { ...HOST, platform: 'win32' } }));
    const err = await rejection(d.open(41054, { socket }));
    expect(err.code).toBe('tunnel.command.failed');
    expect(err.context?.stderr).toContain("failed to connect to local tailscaled; it doesn't appear to be running (sudo systemctl start tailscaled ?)");
  });
});

describe('tailscale driver on an instance', () => {
  it('uses a daemon that already answers, and close leaves it running', async () => {
    const s = await scratch();
    const dir = await tailnet(['shop']);
    const socket = join(dir, 'shop', 'tailscaled.sock');
    const outside = spawn(daemonBinary, [`--statedir=${join(dir, 'shop')}`, `--socket=${socket}`], { stdio: 'ignore' });
    daemons.push(outside);
    await pidIn(socket);
    const d = closing(new TailscaleTunnelDriver({ binary, daemonBinary, readiness: 'off', tailnetDir: dir, env: { STUB_ARGS_FILE: s.argsFile, STUB_DAEMON_ARGS_FILE: s.pidFile } }, { host: HOST }));
    const t = await d.open(41050, { name: 'shop-tg', instance: 'shop' });
    expect(t.url).toBe('https://shop-devbox.tail1234.ts.net');
    expect(t.pid).toBeUndefined();
    await t.close();
    expect(await s.args()).toEqual([
      `--socket ${socket} status --json`,
      `--socket ${socket} status --json`,
      `--socket ${socket} serve status --json`,
      `--socket ${socket} serve --bg --https=443 http://127.0.0.1:41050`,
      `--socket ${socket} serve --https=443 off`,
    ]);
    await expect(readFile(s.pidFile, 'utf8')).rejects.toThrow(/ENOENT/);
    expect(alive(outside.pid as number)).toBe(true);
  });

  it('starts the daemon of a state folder with no daemon, and close stops it', async () => {
    const s = await scratch();
    const dir = await tailnet(['shop']);
    const stateDir = join(dir, 'shop');
    const socket = join(stateDir, 'tailscaled.sock');
    const d = closing(new TailscaleTunnelDriver({ binary, daemonBinary, readiness: 'off', tailnetDir: dir, env: { STUB_DAEMON_ARGS_FILE: s.argsFile } }, { host: HOST }));
    const t = await d.open(41056, { instance: 'shop' });
    expect(await s.args()).toEqual([`--tun=userspace-networking --statedir=${stateDir} --socket=${socket} --port=0`]);
    expect(t.url).toBe('https://shop-devbox.tail1234.ts.net');
    expect(t.pid).toBe(await pidIn(socket));
    expect((await d.status())[0]).toMatchObject({ pid: t.pid });
    expect((await readFile(join(stateDir, 'lw-daemon.pid'), 'utf8')).trim()).toBe(String(t.pid));
    await t.close();
    expect(await ended(t.pid as number)).toBe(true);
    await expect(readFile(join(stateDir, 'lw-daemon.pid'), 'utf8')).rejects.toThrow(/ENOENT/);
  });

  it('refuses an instance of another tailnet with tunnel.tailnet.other before it serves', async () => {
    const s = await scratch();
    const dir = await external('shop');
    const socket = join(dir, 'shop', 'tailscaled.sock');
    const d = closing(new TailscaleTunnelDriver({ binary, daemonBinary, readiness: 'off', tailnetDir: dir, tailnet: 'example-tailnet.ts.net', env: { STUB_ARGS_FILE: s.argsFile } }, { host: HOST }));
    const err = await rejection(d.open(41070, { instance: 'shop' }));
    expect(err.code).toBe('tunnel.tailnet.other');
    expect(err.message).toBe(
      'Instance shop is on the tailnet tail1234.ts.net, and the machine file names the tailnet example-tailnet.ts.net. Run "lw-tailnet remove shop", then "lw-tailnet add shop".',
    );
    expect(await s.args()).toEqual([`--socket ${socket} status --json`, `--socket ${socket} status --json`]);
    expect(await d.status()).toEqual([]);
  });

  it('serves an instance on the tailnet that the machine file names', async () => {
    const dir = await external('shop');
    const d = closing(new TailscaleTunnelDriver({ binary, daemonBinary, readiness: 'off', tailnetDir: dir, tailnet: 'tail1234.ts.net' }, { host: HOST }));
    expect((await d.open(41071, { instance: 'shop' })).url).toBe('https://shop-devbox.tail1234.ts.net');
  });

  it('starts a daemon over a socket file that no daemon answers', async () => {
    const dir = await tailnet(['shop'], 'stale');
    const d = closing(new TailscaleTunnelDriver({ binary, daemonBinary, readiness: 'off', tailnetDir: dir }, { host: HOST }));
    const t = await d.open(41057, { instance: 'shop' });
    expect(t.pid).toBe(await pidIn(join(dir, 'shop', 'tailscaled.sock')));
  });

  it('waits until the backend of a new daemon runs', async () => {
    const dir = await tailnet(['shop']);
    const d = closing(new TailscaleTunnelDriver({ binary, daemonBinary, readiness: 'off', tailnetDir: dir, env: { STUB_STARTING_CALLS: '2' } }, { host: HOST }));
    const t = await d.open(41058, { instance: 'shop' });
    expect(t.url).toBe('https://shop-devbox.tail1234.ts.net');
    expect(Number(await readFile(join(dir, 'shop', 'status-calls'), 'utf8'))).toBeGreaterThanOrEqual(3);
  });

  it('shares one daemon between two tunnels of an instance and stops it after the last close', async () => {
    const s = await scratch();
    const dir = await tailnet(['shop']);
    const d = closing(new TailscaleTunnelDriver({ binary, daemonBinary, readiness: 'off', tailnetDir: dir, env: { STUB_DAEMON_ARGS_FILE: s.argsFile } }, { host: HOST }));
    const a = await d.open(41059, { instance: 'shop' });
    const b = await d.open(41060, { instance: 'shop' });
    expect(await s.args()).toHaveLength(1);
    expect(b.pid).toBe(a.pid);
    expect(b.url).toBe('https://shop-devbox.tail1234.ts.net:8443');
    await a.close();
    expect(alive(a.pid as number)).toBe(true);
    await b.close();
    expect(await ended(a.pid as number)).toBe(true);
  });

  it('rejects with tunnel.tailscale.socket and the add command when the instance has no state folder', async () => {
    const s = await scratch();
    const dir = await tailnet([]);
    const d = closing(new TailscaleTunnelDriver({ binary, daemonBinary, readiness: 'off', tailnetDir: dir, env: { STUB_ARGS_FILE: s.argsFile, STUB_DAEMON_ARGS_FILE: s.pidFile } }, { host: HOST }));
    const err = await rejection(d.open(41054, { instance: 'shop-web' }));
    expect(err.code).toBe('tunnel.tailscale.socket');
    expect(err.message).toBe(`tailscale: no dev tailnet instance shop-web at ${join(dir, 'shop-web')}: run "lw dev tailnet add shop-web".`);
    await expect(s.args()).rejects.toThrow(/ENOENT/);
    await expect(readFile(s.pidFile, 'utf8')).rejects.toThrow(/ENOENT/);
    expect(await d.status()).toEqual([]);
  });

  it('rejects with tunnel.tailscale.down and the add command when the node of a new daemon has no login', async () => {
    const dir = await tailnet(['shop']);
    const d = closing(new TailscaleTunnelDriver({ binary, daemonBinary, readiness: 'off', tailnetDir: dir, env: { STUB_MODE: 'needs-login' } }, { host: HOST }));
    const err = await rejection(d.open(41055, { instance: 'shop' }));
    expect(err.code).toBe('tunnel.tailscale.down');
    expect(err.message).toBe('tailscale: the dev tailnet instance shop is not connected (state NeedsLogin): run "lw dev tailnet add shop".');
    // The SIGTERM of the failed open removes the socket file of the stub daemon.
    await expect(readFile(join(dir, 'shop', 'tailscaled.sock'), 'utf8')).rejects.toThrow(/ENOENT/);
  });

  it('names the add command when the node of an external daemon is stopped', async () => {
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', tailnetDir: await external('shop'), env: { STUB_MODE: 'stopped' } }, { host: HOST }));
    const err = await rejection(d.open(41061, { instance: 'shop' }));
    expect(err.code).toBe('tunnel.tailscale.down');
    expect(err.message).toBe('tailscale is not connected (state Stopped). Run "lw dev tailnet add shop".');
  });

  it('rejects with tunnel.exited and the stderr line when the daemon exits at once', async () => {
    const dir = await tailnet(['shop']);
    const d = closing(new TailscaleTunnelDriver({ binary, daemonBinary, readiness: 'off', tailnetDir: dir, env: { STUB_DAEMON_MODE: 'fail' } }, { host: HOST }));
    const err = await rejection(d.open(41062, { instance: 'shop' }));
    expect(err.code).toBe('tunnel.exited');
    expect(err.message).toContain('tailscaled: cannot open the state folder');
  });

  it('rejects with tunnel.timeout and stops a daemon that never answers', async () => {
    const s = await scratch();
    const dir = await tailnet(['shop']);
    const d = closing(new TailscaleTunnelDriver({ binary, daemonBinary, daemonTimeoutMs: 300, readiness: 'off', tailnetDir: dir, env: { STUB_DAEMON_MODE: 'mute', STUB_DAEMON_ARGS_FILE: s.argsFile } }, { host: HOST }));
    const err = await rejection(d.open(41063, { instance: 'shop' }));
    expect(err.code).toBe('tunnel.timeout');
    expect(err.message).toContain('was not ready within 300 ms');
    expect(await s.args()).toHaveLength(1);
  });

  it('names key daemonBinary when the daemon binary does not exist', async () => {
    const dir = await tailnet(['shop']);
    const d = closing(new TailscaleTunnelDriver({ binary, daemonBinary: join(BIN, 'no-such-daemon'), readiness: 'off', tailnetDir: dir }, { host: HOST }));
    const err = await rejection(d.open(41064, { instance: 'shop' }));
    expect(err.code).toBe('tunnel.binary.missing');
    expect(err.message).toContain('tunnel.drivers.tailscale.daemonBinary');
  });

  it('passes the instance socket on every call and serves on 443 of each instance', async () => {
    const dir = await external('shop', 'shop-web');
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', tailnetDir: dir }, { host: HOST }));
    const tg = await d.open(41065, { name: 'shop-tg', instance: 'shop' });
    const web = await d.open(41066, { name: 'shop-web', instance: 'shop-web' });
    expect([tg.url, web.url]).toEqual(['https://shop-devbox.tail1234.ts.net', 'https://shop-web-devbox.tail1234.ts.net']);
  });

  it('skips the readiness check of an instance, which this machine cannot reach', async () => {
    const d = closing(new TailscaleTunnelDriver({ binary, tailnetDir: await external('shop'), readiness: { timeoutMs: 1 } }, { host: HOST }));
    const t = await d.open(41053, { instance: 'shop' });
    expect(t.readiness).toBeUndefined();
  });
});

describe('tailscale driver and the Serve handler of the port', () => {
  it('serves again over a handler that points at our port', async () => {
    const s = await scratch();
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', env: { STUB_ARGS_FILE: s.argsFile, STUB_SERVE_FILE: await handlerOn(41067) } }, { host: HOST }));
    await d.open(41067);
    expect(await s.args()).toEqual(['status --json', 'serve status --json', 'serve --bg --https=443 http://127.0.0.1:41067']);
  });

  it('turns a handler off when nothing listens on its port, then serves', async () => {
    const s = await scratch();
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', env: { STUB_ARGS_FILE: s.argsFile, STUB_SERVE_FILE: await handlerOn(await deadPort()) } }, { host: HOST }));
    await d.open(41068);
    expect(await s.args()).toEqual(['status --json', 'serve status --json', 'serve --https=443 off', 'serve --bg --https=443 http://127.0.0.1:41068']);
  });

  it('rejects with tunnel.tailscale.busy when a program listens on the port of the handler', async () => {
    const s = await scratch();
    const live = await listener();
    const dir = await external('shop');
    const d = closing(new TailscaleTunnelDriver({ binary, readiness: 'off', tailnetDir: dir, env: { STUB_ARGS_FILE: s.argsFile, STUB_SERVE_FILE: await handlerOn(live) } }, { host: HOST }));
    const err = await rejection(d.open(41069, { instance: 'shop' }));
    expect(err.code).toBe('tunnel.tailscale.busy');
    expect(err.message).toBe(`tailscale: HTTPS port 443 of instance shop already serves the local port ${live}, and a program listens there. Stop that run, or close its tunnel.`);
    expect((await s.args()).filter((a) => a.includes('--bg'))).toEqual([]);
    expect(await d.status()).toEqual([]);
    // The failed open frees the HTTPS port, so the next open of the driver gets 443 again.
    const next = await rejection(d.open(41069, { instance: 'shop' }));
    expect(next.code).toBe('tunnel.tailscale.busy');
  });
});
