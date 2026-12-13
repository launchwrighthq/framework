import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { type InstanceDeps, instanceState, joinInstance, type JoinOptions, listInstances, removeInstance, renderNodeName, upArgs } from '../../../src/index.mts';
import { rejection } from '../../support/stubs.mts';
import { FakeTailnet } from '../../support/tailnet.mts';

const JOIN: JoinOptions = { loginServer: 'https://control.example.test', hostname: 'shop-bench', tags: ['tag:dev'] };

/** A Linux tailnet root in a temp folder with a state folder per instance, and the fake binaries. */
async function tailnet(...instances: string[]): Promise<{ deps: InstanceDeps; tools: FakeTailnet; root: string; socket(name: string): string }> {
  const root = await tmpDir();
  for (const name of instances) await mkdir(join(root, name));
  const tools = new FakeTailnet();
  return { deps: { platform: 'linux', root, pipePrefix: 'dev-tailscale-', tools }, tools, root, socket: (name) => posix.join(root, name, 'tailscaled.sock') };
}

const exists = (path: string): Promise<boolean> => stat(path).then(
  () => true,
  () => false,
);

describe('renderNodeName', () => {
  it('fills the instance and the machine into the template', () => {
    expect(renderNodeName('{instance}-{machine}', 'shop', 'bench')).toBe('shop-bench');
    expect(renderNodeName('dev-{machine}-{instance}', 'shop-web', 'bench')).toBe('dev-bench-shop-web');
  });

  it('refuses a result that is no DNS label with tunnel.tailnet.node-name', () => {
    expect(() => renderNodeName('{instance}.{machine}', 'shop', 'bench')).toThrow(expect.objectContaining({ code: 'tunnel.tailnet.node-name' }));
    expect(() => renderNodeName('{instance}-{machine}', 'shop', '')).toThrow(expect.objectContaining({ code: 'tunnel.tailnet.node-name' }));
  });
});

describe('upArgs', () => {
  it('sends the login server, the node name, the tags and the path of the auth key file', () => {
    expect(upArgs({ ...JOIN, tags: ['tag:dev', 'tag:web'], authKeyFile: '/cfg/tailnet-authkey' })).toEqual([
      'up',
      '--login-server=https://control.example.test',
      '--hostname=shop-bench',
      '--advertise-tags=tag:dev,tag:web',
      '--auth-key=file:/cfg/tailnet-authkey',
    ]);
  });

  it('sends no tag flag for an empty list and no key flag without a key', () => {
    expect(upArgs({ ...JOIN, tags: [] })).toEqual(['up', '--login-server=https://control.example.test', '--hostname=shop-bench']);
  });
});

describe('instanceState', () => {
  it('reports a stopped daemon when nothing answers on the endpoint', async () => {
    const t = await tailnet('shop');
    expect(await instanceState('shop', t.deps)).toEqual({ name: 'shop', daemon: 'stopped', backendState: undefined, dnsName: undefined, endpoint: t.socket('shop'), tags: [] });
  });

  it('reports an external daemon with its backend state, DNS name and tags', async () => {
    const t = await tailnet('shop');
    t.tools.node(t.socket('shop'), { answers: true, state: 'Running', hostname: 'shop-bench', tags: ['tag:dev'] });
    expect(await instanceState('shop', t.deps)).toEqual({ name: 'shop', daemon: 'external', backendState: 'Running', dnsName: 'shop-bench.tailnet.test', endpoint: t.socket('shop'), tags: ['tag:dev'] });
  });

  it('reports our daemon when the pid file names a live process', async () => {
    const t = await tailnet('shop');
    t.tools.node(t.socket('shop'), { answers: true });
    await writeFile(join(t.root, 'shop', 'lw-daemon.pid'), '4242\n');
    const asked: number[] = [];
    const alive = (pid: number): boolean => asked.push(pid) > 0;
    expect(await instanceState('shop', { ...t.deps, alive })).toMatchObject({ daemon: 'ours', backendState: 'NeedsLogin', dnsName: undefined });
    expect(asked).toEqual([4242]);
    expect(await instanceState('shop', { ...t.deps, alive: () => false })).toMatchObject({ daemon: 'external' });
  });
});

describe('listInstances', () => {
  it('lists each folder with an instance name, in order', async () => {
    const t = await tailnet('web', 'shop', 'Bad_Name');
    await writeFile(join(t.root, 'notes'), '');
    expect((await listInstances(t.deps)).map((i) => [i.name, i.daemon])).toEqual([['shop', 'stopped'], ['web', 'stopped']]);
  });

  it('gives an empty list for a root that does not exist', async () => {
    const t = await tailnet();
    expect(await listInstances({ ...t.deps, root: join(t.root, 'none') })).toEqual([]);
  });
});

describe('joinInstance', () => {
  it('makes the state folder, starts the daemon, runs tailscale up and stops the daemon', async () => {
    const t = await tailnet();
    const lines: string[] = [];
    const result = await joinInstance('shop', { ...JOIN, authKeyFile: '/cfg/tailnet-authkey', upTimeoutMs: 600_000, onLine: (line) => lines.push(line) }, t.deps);
    const socket = t.socket('shop');
    expect(result).toEqual({ dnsName: 'shop-bench.tailnet.test', suffix: 'tailnet.test', joined: true });
    expect(t.tools.started).toEqual([socket]);
    expect(t.tools.stopped).toEqual([socket]);
    expect(t.tools.calls).toContain(`${socket} up --login-server=https://control.example.test --hostname=shop-bench --advertise-tags=tag:dev --auth-key=file:/cfg/tailnet-authkey`);
    expect(t.tools.options.find((o) => o.timeoutMs === 600_000)).toBeDefined();
    expect(lines).toEqual(['To authenticate, visit: https://login.example.test/a/1']);
    expect(await exists(join(t.root, 'shop'))).toBe(true);
    expect(await exists(join(t.root, 'shop', 'lw-daemon.pid'))).toBe(false);
  });

  it('changes nothing for a node that already runs', async () => {
    const t = await tailnet('shop');
    t.tools.node(t.socket('shop'), { answers: true, state: 'Running', hostname: 'old-name' });
    expect(await joinInstance('shop', JOIN, t.deps)).toEqual({ dnsName: 'old-name.tailnet.test', suffix: 'tailnet.test', joined: false });
    expect(t.tools.calls.filter((c) => c.includes(' up '))).toEqual([]);
    expect(t.tools.started).toEqual([]);
  });

  it('removes the new state folder and stops the daemon when tailscale up fails', async () => {
    const t = await tailnet();
    t.tools.upError = 'tailscale up failed with code 1.';
    const err = await rejection(joinInstance('shop', JOIN, t.deps));
    expect(err.code).toBe('tunnel.command.failed');
    expect(t.tools.stopped).toEqual([t.socket('shop')]);
    expect(await exists(join(t.root, 'shop'))).toBe(false);
  });

  it('refuses a bad instance name before any change', async () => {
    const t = await tailnet();
    expect((await rejection(joinInstance('Bad_Name', JOIN, t.deps))).code).toBe('tunnel.tailscale.instance');
    expect(await exists(join(t.root, 'Bad_Name'))).toBe(false);
    expect(t.tools.started).toEqual([]);
  });
});

describe('removeInstance', () => {
  it('logs the node out, stops the daemon and deletes the state folder', async () => {
    const t = await tailnet('shop');
    const socket = t.socket('shop');
    t.tools.node(socket, { state: 'Running' });
    await removeInstance('shop', t.deps);
    expect(t.tools.calls).toContain(`${socket} logout`);
    expect(t.tools.stopped).toEqual([socket]);
    expect(await exists(join(t.root, 'shop'))).toBe(false);
  });

  it('runs no logout for a node with no login', async () => {
    const t = await tailnet('shop');
    await removeInstance('shop', t.deps);
    expect(t.tools.calls.filter((c) => c.endsWith(' logout'))).toEqual([]);
    expect(await exists(join(t.root, 'shop'))).toBe(false);
  });

  it('keeps the state folder under a daemon of another owner and fails with tunnel.tailnet.external', async () => {
    const t = await tailnet('shop');
    const node = t.tools.node(t.socket('shop'), { answers: true, state: 'Running' });
    const err = await rejection(removeInstance('shop', t.deps));
    expect(err.code).toBe('tunnel.tailnet.external');
    expect(node.state).toBe('NeedsLogin');
    expect(await exists(join(t.root, 'shop'))).toBe(true);
  });

  it('fails with tunnel.tailscale.socket and the add command for an instance with no state folder', async () => {
    const t = await tailnet();
    const err = await rejection(removeInstance('shop', t.deps));
    expect(err.code).toBe('tunnel.tailscale.socket');
    expect(err.message).toBe(`tailscale: no dev tailnet instance shop at ${posix.join(t.root, 'shop')}: run "lw dev tailnet add shop".`);
  });
});
