import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { StopStep } from '@launchwrighthq/tunnel';
import { afterEach, describe, expect, it } from 'vitest';
import { devCommands, type DevContext, RunRegistry, tunnelManager, TunnelState } from '../../../src/index.mts';
import { type SurfaceHost, surfaceHost } from '../../../src/services/surface-host.mts';
import { TUNNEL_MACHINE, WIN32 } from '../../support/host.mts';
import { freePorts } from '../../support/ports.mts';
import { alive, DEAD_PID, until } from '../../support/process.mts';
import { tempDir, type TestProject, testProject } from '../../support/project.mts';
import { makeInstance, STUB_SUFFIX, stubTailscale } from '../../support/tailnet.mts';

const aborts: AbortController[] = [];
const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of aborts.splice(0)) c.abort();
  for (const close of closers.splice(0)) await close();
});

function command(ctx: DevContext, name: string) {
  return devCommands(async () => ctx).find((c) => c.name === name)!;
}

/** A held tunnel on a stub tailscaled. `die()` makes its holder pid name no process. */
async function heldTunnel(t: TestProject): Promise<{ daemon: number; port: number; registry: RunRegistry; die: () => Promise<void> }> {
  const tailnetDir = join(await tempDir(), 'tailnet');
  await makeInstance(tailnetDir, 'phone');
  const [port] = await freePorts(1);
  const manager = tunnelManager({ tunnel: { default: 'tailscale', drivers: { tailscale: stubTailscale(tailnetDir) } } }, undefined, TUNNEL_MACHINE);
  const tunnel = await manager.driver().open(port!, { instance: 'phone' });
  const daemon = tunnel.pid!;
  // A failed test must not leave the stub daemon: it leads its own process group.
  closers.push(async () => {
    if (alive(daemon)) process.kill(-daemon, 'SIGKILL');
    await until(() => (alive(daemon) ? undefined : true), 'the daemon to end');
  });
  const registry = new RunRegistry(t.configDir);
  await new TunnelState(t.root, registry).add({ target: 'web', port: port!, url: tunnel.url, driver: 'tailscale', holder: 'dev' }, daemon);
  // The holder dies with no teardown: its registry entry stays, and its pid names no process.
  const die = async (): Promise<void> => {
    const data = JSON.parse(await readFile(registry.file, 'utf8')) as { tunnels: Array<{ pid: number }> };
    data.tunnels[0]!.pid = DEAD_PID;
    await writeFile(registry.file, JSON.stringify(data));
  };
  return { daemon, port: port!, registry, die };
}

describe('lw dev tunnel close', () => {
  it('lists the tailscaled of a run that died as an orphan, and --orphans stops it', async () => {
    const t = await testProject();
    const { daemon, port, registry, die } = await heldTunnel(t);
    expect(await registry.orphans()).toEqual([]);
    await die();
    const data = JSON.parse(await readFile(registry.file, 'utf8')) as { tunnels: Array<{ tool: { argv: string[] } }> };
    expect(data.tunnels[0]!.tool.argv).toContain('--tun=userspace-networking');

    expect(await command(t.ctx(), 'dev tunnel status').run([], {})).toBe(0);
    expect(t.lines.out.at(-2)).toBe(`orphan\t${port}\thttps://phone-devbox.${STUB_SUFFIX}\ttailscale\ttool pid ${daemon}\t${t.root}`);
    expect(await command(t.ctx(), 'dev tunnel close').run([], { orphans: true })).toBe(0);
    expect(t.lines.out.at(-1)).toBe(`stopped orphan tailscale pid ${daemon} https://phone-devbox.${STUB_SUFFIX} (${t.root} port ${port})`);
    await until(() => (alive(daemon) ? undefined : true), 'the daemon to end');
    expect(await registry.orphans()).toEqual([]);
  });

  it('stops an orphan on Windows with taskkill and never with a signal', async () => {
    const t = await testProject();
    const { daemon, die } = await heldTunnel(t);
    await die();
    const kill = (): void => {
      throw new Error('an orphan on Windows gets no signal');
    };
    // The surface host records each step and runs none, so the orphan stays up and the wait ends.
    const steps: StopStep[] = [];
    const host: SurfaceHost = { ...surfaceHost('win32'), stop: (step) => void steps.push(step) };
    const ctx = t.ctx({ host: WIN32, kill, surfaceHost: host, stopWaitMs: 200 });
    expect(await command(ctx, 'dev tunnel close').run([], { orphans: true })).toBe(1);
    expect(steps).toEqual([{ kind: 'run', file: 'taskkill', args: ['/PID', String(daemon), '/T'] }]);
    expect(t.lines.err).toEqual([`lw dev tunnel close: tailscale pid ${daemon} still runs 200 ms after taskkill`]);
  });

  it('closes a held tunnel on Windows through a request file, with no signal', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const kill = (): void => {
      throw new Error('a holder on Windows gets no signal');
    };
    const config = { dev: { project: 'fixture', surfaces: { web: { cmd: 'node surfaces/server.mjs', port: (await freePorts(1))[0], tunnel: 'always' } }, limits: { requestPollMs: 50 } }, tunnel: { default: 'fake' } };
    const ctx = t.ctx({ config, host: WIN32, kill });
    const opening = command(ctx, 'dev tunnel open').run(['web'], {});
    await until(async () => ((await new TunnelState(t.root, new RunRegistry(t.configDir)).list()).length > 0 ? true : undefined), 'the tunnel');
    expect(await command(ctx, 'dev tunnel close').run(['web'], {})).toBe(0);
    expect(await opening).toBe(0);
    expect(t.lines.out.at(-1)).toMatch(/^closed web https:\/\//);
  });
});
