import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ensureDaemon,
  type InstanceDaemon,
  type InstanceDeps,
  instanceRef,
  instanceState,
  joinInstance,
  listInstances,
  removeInstance,
  tailnetTools,
  tailscaleConfig,
} from '../../../src/index.mts';
import { BIN, scratch } from '../../support/stubs.mts';

const running: InstanceDaemon[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((d) => d.stop()));
});

/** The instance services on the stub binaries, with a new tailnet root. */
async function onStubs(env: Record<string, string> = {}): Promise<InstanceDeps> {
  const cfg = tailscaleConfig.parse({ binary: join(BIN, 'tailscale'), daemonBinary: join(BIN, 'tailscaled'), env });
  return { platform: 'linux', root: await tmpDir(), pipePrefix: cfg.pipePrefix, tools: tailnetTools(cfg, 'linux') };
}

describe('joinInstance', () => {
  it('starts the daemon, joins the node with tailscale up and stops the daemon', async () => {
    const s = await scratch();
    const deps = await onStubs({ STUB_MODE: 'needs-login', STUB_ARGS_FILE: s.argsFile, STUB_DAEMON_ARGS_FILE: s.pidFile });
    const lines: string[] = [];
    const result = await joinInstance('shop', { loginServer: 'https://control.example.test', hostname: 'shop-bench', tags: ['tag:dev'], onLine: (line) => lines.push(line) }, deps);
    const stateDir = join(deps.root, 'shop');
    const socket = join(stateDir, 'tailscaled.sock');
    expect(result).toEqual({ dnsName: 'shop-bench.tail1234.ts.net', suffix: 'tail1234.ts.net', joined: true });
    expect((await readFile(s.pidFile, 'utf8')).trim()).toBe(`--tun=userspace-networking --statedir=${stateDir} --socket=${socket} --port=0`);
    expect(await s.args()).toContain(`--socket ${socket} up --login-server=https://control.example.test --hostname=shop-bench --advertise-tags=tag:dev`);
    expect(lines).toContain('\thttps://login.tailscale.com/a/1234abcd5678');
    // The stub daemon removes its socket file at SIGTERM, so no file means the daemon stopped.
    await expect(stat(socket)).rejects.toThrow(/ENOENT/);
    expect(await listInstances(deps)).toEqual([{ name: 'shop', daemon: 'stopped', backendState: undefined, dnsName: undefined, endpoint: socket, tags: [] }]);
  });
});

describe('removeInstance', () => {
  it('logs a joined node out and deletes its state folder', async () => {
    const s = await scratch();
    const deps = await onStubs({ STUB_MODE: 'needs-login', STUB_ARGS_FILE: s.argsFile });
    await joinInstance('shop', { loginServer: 'https://control.example.test', hostname: 'shop-bench', tags: [] }, deps);
    await removeInstance('shop', deps);
    expect(await s.args()).toContain(`--socket ${join(deps.root, 'shop', 'tailscaled.sock')} logout`);
    await expect(stat(join(deps.root, 'shop'))).rejects.toThrow(/ENOENT/);
    expect(await listInstances(deps)).toEqual([]);
  });
});

describe('instanceState', () => {
  it('reports the tags and the DNS name of a node whose daemon answers', async () => {
    const deps = await onStubs({ STUB_MODE: 'needs-login' });
    await joinInstance('shop', { loginServer: 'https://control.example.test', hostname: 'shop-bench', tags: ['tag:dev', 'tag:web'] }, deps);
    const daemon = await ensureDaemon(instanceRef(deps, 'shop'), deps.tools, { platform: 'linux', goal: 'running' });
    running.push(daemon);
    expect(await instanceState('shop', deps)).toMatchObject({ daemon: 'ours', backendState: 'Running', dnsName: 'shop-bench.tail1234.ts.net', tags: ['tag:dev', 'tag:web'] });
  });
});
