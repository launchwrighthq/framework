import { mkdir, readdir } from 'node:fs/promises';
import { basename } from 'node:path';
import { systemClock } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { daemonArgs, ensureDaemon, instanceRef } from '../../../src/index.mts';
import { FakeTailnet } from '../../support/tailnet.mts';

describe('ensureDaemon', () => {
  it('starts one daemon when two processes start the same instance', async () => {
    const ref = instanceRef({ platform: 'linux', root: await tmpDir(), pipePrefix: 'dev-tailscale' }, 'shop');
    await mkdir(ref.stateDir, { recursive: true });
    const fake = new FakeTailnet();
    fake.node(ref.endpoint, { state: 'Running' });
    // The first start answers once a second start begins, or once the second caller waits for the lock.
    // The clock does not wait, so the second caller polls the lock until the first start ends.
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    fake.startGate = async () => {
      if (fake.started.length >= 2) release();
      await gate;
    };
    const clock = {
      ...systemClock,
      sleep: async () => release(),
    };
    const opts = { platform: 'linux' as const, goal: 'running' as const, clock };
    const daemons = await Promise.all([ensureDaemon(ref, fake, opts), ensureDaemon(ref, fake, opts)]);
    expect(fake.started).toEqual([ref.endpoint]);
    expect(daemons.map((d) => d.owner).sort()).toEqual(['external', 'ours']);
    expect(await readdir(ref.stateDir)).toEqual([basename(ref.pidFile)]);
  });

  it('uses a named pipe that answers on win32 with no state folder', async () => {
    const ref = instanceRef({ platform: 'win32', root: await tmpDir(), pipePrefix: 'dev-tailscale' }, 'shop');
    const fake = new FakeTailnet();
    fake.node(ref.endpoint, { answers: true, state: 'Running' });
    const daemon = await ensureDaemon(ref, fake, { platform: 'win32', goal: 'running' });
    expect(daemon.owner).toBe('external');
    expect(fake.started).toEqual([]);
  });

  it('refuses a win32 instance with no state folder and no named pipe', async () => {
    const ref = instanceRef({ platform: 'win32', root: await tmpDir(), pipePrefix: 'dev-tailscale' }, 'shop');
    const fake = new FakeTailnet();
    await expect(ensureDaemon(ref, fake, { platform: 'win32', goal: 'running' })).rejects.toMatchObject({ code: 'tunnel.tailscale.socket' });
    expect(fake.started).toEqual([]);
  });
});

describe('daemonArgs', () => {
  it('adds the Windows dev mode only on win32', () => {
    // tailscaled on Windows refuses a pipe outside the administrator prefix unless it runs in dev mode.
    const linux = instanceRef({ platform: 'linux', root: '/home/dev/tailnet', pipePrefix: 'dev-tailscale-' }, 'shop');
    const win = instanceRef({ platform: 'win32', root: 'C:\\Users\\dev\\tailnet', pipePrefix: 'dev-tailscale-' }, 'shop');
    expect(daemonArgs(linux, 'linux')).not.toContain('--windows-mode=dev');
    expect(daemonArgs(linux, 'darwin')).not.toContain('--windows-mode=dev');
    expect(daemonArgs(win, 'win32')).toEqual(['--tun=userspace-networking', `--statedir=${win.stateDir}`, `--socket=${win.endpoint}`, '--port=0', '--windows-mode=dev']);
  });
});
