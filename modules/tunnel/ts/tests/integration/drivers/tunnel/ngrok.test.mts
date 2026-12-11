import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NgrokTunnelDriver } from '../../../../src/index.mts';
import { closeDrivers, closing, HOST } from '../../../support/drivers.mts';
import { BIN, rejection, scratch } from '../../../support/stubs.mts';

const binary = join(BIN, 'ngrok');

afterEach(closeDrivers);

describe('ngrok driver', () => {
  it('spawns ngrok http <host>:<port> with the JSON log on stdout and parses the started tunnel URL', async () => {
    const s = await scratch();
    const d = closing(new NgrokTunnelDriver({ binary, readiness: 'off', env: { STUB_ARGS_FILE: s.argsFile } }, { host: HOST }));
    const t = await d.open(41020);
    expect(t.url).toBe('https://1a2b-203-0-113-7-41020.ngrok-free.app');
    expect(await s.args()).toEqual(['http 127.0.0.1:41020 --log stdout --log-format json']);
  });

  it('points the tunnel at the target host of the config', async () => {
    const s = await scratch();
    const d = closing(new NgrokTunnelDriver({ binary, readiness: 'off', targetHost: '192.0.2.10', env: { STUB_ARGS_FILE: s.argsFile } }, { host: HOST }));
    const t = await d.open(41024);
    expect(t.url).toBe('https://1a2b-203-0-113-7-41024.ngrok-free.app');
    expect(await s.args()).toEqual(['http 192.0.2.10:41024 --log stdout --log-format json']);
  });

  it('passes a hostname as --url', async () => {
    const s = await scratch();
    const d = closing(new NgrokTunnelDriver({ binary, readiness: 'off', hostname: 'lw.ngrok.app', env: { STUB_ARGS_FILE: s.argsFile } }, { host: HOST }));
    const t = await d.open(41021);
    expect(t.url).toBe('https://lw.ngrok.app');
    expect(await s.args()).toEqual(['http 127.0.0.1:41021 --log stdout --log-format json --url https://lw.ngrok.app']);
  });

  it('gives the authtoken as NGROK_AUTHTOKEN and redacts it from the error of an early exit', async () => {
    const token = '2abcDEFghiJKLmnoPQRstuVWXyz_1234567890';
    const d = closing(new NgrokTunnelDriver({ binary, readiness: 'off', authtoken: token, env: { STUB_MODE: 'fail' } }, { host: HOST }));
    const err = await rejection(d.open(41022));
    expect(err.code).toBe('tunnel.exited');
    expect(err.message).toContain('ERR_NGROK_105');
    expect(err.message).toContain('failed to reconnect session: authentication failed');
    expect(err.message).toContain('Your authtoken: [redacted]');
    expect(err.message).not.toContain(token);
    expect(JSON.stringify(err.context)).not.toContain(token);
  });

  it('rejects with tunnel.timeout when ngrok gives no URL', async () => {
    const d = closing(new NgrokTunnelDriver({ binary, readiness: 'off', timeoutMs: 300, env: { STUB_MODE: 'silent' } }, { host: HOST }));
    const err = await rejection(d.open(41023));
    expect(err.code).toBe('tunnel.timeout');
  });

  it('prints that the local server is public at each open', async () => {
    const lines: string[] = [];
    const d = closing(new NgrokTunnelDriver({ binary, readiness: 'off', hostname: 'lw.ngrok.app' }, { host: HOST, warn: (l) => lines.push(l) }));
    await (await d.open(41022)).close();
    await d.open(41022);
    expect(lines).toEqual(Array(2).fill('ngrok: the local server on port 41022 is public at https://lw.ngrok.app'));
  });
});
