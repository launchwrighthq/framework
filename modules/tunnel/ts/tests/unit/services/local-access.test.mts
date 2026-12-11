import { createServer, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { Platform } from '../../../src/index.mts';
import {
  checkPortsFree,
  connectProbe,
  hasSystemd,
  heldPort,
  holderLookup,
  holderPid,
  HOSTS_BEGIN,
  HOSTS_END,
  type LocalAccessInput,
  localAccessPaths,
  localInstances,
  localUnsupported,
  planLocalAccess,
  programConfig,
  recordedInstances,
  serviceListeners,
  serviceParts,
  serviceSettings,
} from '../../../src/services/local-access-api.mts';
import { makeMachine, makeService, makeSettings } from '../../support/local-access.mts';
import { rejection } from '../../support/stubs.mts';

const INSTANCES = [
  { name: 'shop', dnsName: 'shop-bench.tailnet.test', endpoint: '/state/shop/tailscaled.sock' },
  { name: 'api', dnsName: 'api-bench.tailnet.test', endpoint: '/state/api/tailscaled.sock' },
];
const BLOCK = [HOSTS_BEGIN, '127.0.0.2 api-bench.tailnet.test', '127.0.0.2 shop-bench.tailnet.test', HOSTS_END].join('\n');
const HOSTS = '127.0.0.1 localhost\n';
const PLATFORMS = ['linux', 'darwin', 'win32'] as const;

/** The input of a sync on `platform` with nothing installed. */
function makeInput(platform: Platform, overrides: Partial<LocalAccessInput> = {}): LocalAccessInput {
  return { goal: 'on', settings: makeSettings(platform), machine: makeMachine(platform), instances: INSTANCES, hosts: HOSTS, installed: {}, ...overrides };
}

/** The installed files as the administrator script of `input` leaves them. */
function installedBy(input: LocalAccessInput): Record<string, string | null> {
  const parts = serviceParts(serviceSettings(input.machine, input.settings));
  return Object.fromEntries(parts.map((part) => [part.path, part.text ?? null]));
}

describe('planLocalAccess', () => {
  it.each(PLATFORMS)('asks for the hosts block and each service file on %s when nothing is installed', (platform) => {
    const plan = planLocalAccess(makeInput(platform));
    const wanted = serviceParts(serviceSettings(makeMachine(platform), makeSettings(platform)));
    expect(plan?.platform).toBe(platform);
    expect(plan?.hosts?.block).toBe(BLOCK);
    expect(plan?.parts).toEqual(wanted.filter((part) => part.text !== undefined));
  });

  it.each(PLATFORMS)('gives nothing to do on %s when the block and the service match', (platform) => {
    const input = makeInput(platform, { hosts: `${HOSTS}${BLOCK}\n` });
    expect(planLocalAccess({ ...input, installed: installedBy(input) })).toBeUndefined();
  });

  it('reads a file with Windows line ends and a byte order mark as the same text', () => {
    const input = makeInput('win32', { hosts: `${HOSTS}${BLOCK}\n`.replaceAll('\n', '\r\n') });
    const installed = Object.fromEntries(Object.entries(installedBy(input)).map(([path, text]) => [path, text === null ? null : `\uFEFF${text.replaceAll('\n', '\r\n')}`]));
    expect(planLocalAccess({ ...input, installed })).toBeUndefined();
  });

  it('asks for the hosts block only when an instance is new', () => {
    const input = makeInput('linux', { hosts: `${HOSTS}${HOSTS_BEGIN}\n127.0.0.2 shop-bench.tailnet.test\n${HOSTS_END}\n` });
    expect(planLocalAccess({ ...input, installed: installedBy(input), goal: 'sync' })).toEqual({ platform: 'linux', hosts: { path: '/etc/hosts', block: BLOCK }, parts: [] });
  });

  it('asks for the unit only when the allowlist changes', () => {
    const input = makeInput('linux', { hosts: `${HOSTS}${BLOCK}\n` });
    const next = { ...input, installed: installedBy(input), machine: makeMachine('linux', { allow: ['192.0.2.21'] }) };
    const plan = planLocalAccess(next);
    expect(plan?.hosts).toBeUndefined();
    expect(plan?.parts.map((part) => part.path)).toEqual(['/etc/systemd/system/launchwright-tailnet.service']);
    expect(plan?.parts[0]?.text).toContain('-s 192.0.2.21 ');
  });

  it('gives nothing to do for a sync on a machine where local access is not installed', () => {
    expect(planLocalAccess(makeInput('darwin', { goal: 'sync' }))).toBeUndefined();
  });

  it.each(PLATFORMS)('asks for the removal of the block and each installed file on %s for off', (platform) => {
    const input = makeInput(platform, { hosts: `${HOSTS}${BLOCK}\n` });
    const installed = installedBy(input);
    const plan = planLocalAccess({ ...input, installed, goal: 'off' });
    expect(plan?.hosts).toEqual({ path: platform === 'win32' ? 'C:\\Windows\\System32\\drivers\\etc\\hosts' : '/etc/hosts', block: undefined });
    expect(plan?.parts.map((part) => [part.path, part.text])).toEqual(Object.keys(installed).map((path) => [path, undefined]));
  });

  it('gives nothing to do for off when nothing is installed', () => {
    expect(planLocalAccess(makeInput('linux', { goal: 'off' }))).toBeUndefined();
  });
});

describe('localInstances', () => {
  it('takes the name of a stopped instance from the record and leaves out one with no name', () => {
    const states = [
      { name: 'shop', dnsName: undefined, endpoint: '/state/shop/tailscaled.sock' },
      { name: 'api', dnsName: 'api-bench.tailnet.test.', endpoint: '/state/api/tailscaled.sock' },
      { name: 'new', dnsName: undefined, endpoint: '/state/new/tailscaled.sock' },
    ];
    expect(localInstances(states, [INSTANCES[0] as (typeof INSTANCES)[number]])).toEqual(INSTANCES);
  });
});

describe('programConfig', () => {
  it('gives the JSON config with the instances and LAN access, which reads back as the record', () => {
    const paths = localAccessPaths('linux', '/machine');
    const text = programConfig('tailscale', paths, makeMachine('linux'), INSTANCES);
    expect(JSON.parse(text)).toEqual({
      tailscale: 'tailscale',
      certDir: '/machine/local-access-certs',
      certMaxAgeHours: 12,
      instances: INSTANCES,
      lan: { address: '192.0.2.10', allow: ['192.0.2.20', '198.51.100.0/24'] },
    });
    expect(recordedInstances(text)).toEqual(INSTANCES);
  });

  it('leaves LAN access out when lan.address is not set', () => {
    const text = programConfig('tailscale', localAccessPaths('linux', '/machine'), makeMachine('linux', { address: undefined, allow: [] }), []);
    expect(JSON.parse(text)).not.toHaveProperty('lan');
  });
});

describe('recordedInstances', () => {
  it('gives no instance for an absent file', () => {
    expect(recordedInstances(null)).toEqual([]);
  });

  it.each(['not json', '{"instances": "shop"}'])('refuses the text %j with tunnel.tailnet.local.config', (text) => {
    expect(() => recordedInstances(text)).toThrow(expect.objectContaining({ code: 'tunnel.tailnet.local.config' }));
  });
});

describe('localAccessPaths', () => {
  it('gives the files in the machine folder with the separator of the platform', () => {
    expect(localAccessPaths('darwin', '/machine').program).toBe('/machine/local-access.mjs');
    expect(localAccessPaths('win32', 'C:\\machine')).toEqual({
      program: 'C:\\machine\\local-access.mjs',
      config: 'C:\\machine\\local-access.json',
      certDir: 'C:\\machine\\local-access-certs',
      log: 'C:\\machine\\local-access.log',
    });
  });
});

describe('checkPortsFree', () => {
  const servers: Server[] = [];

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
  });

  /** A listener on a free port of 127.0.0.1. */
  async function listener(): Promise<number> {
    const server = createServer();
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return (server.address() as { port: number }).port;
  }

  it('refuses an address and a port that a program holds, and names both with the pid', async () => {
    const port = await listener();
    const service = makeService('linux', { address: '127.0.0.1', ports: [port], lan: { address: undefined, allow: [], firewall: 'auto' } });
    const err = await rejection(checkPortsFree(service, connectProbe(async () => 4242)));
    expect(err.code).toBe('tunnel.tailnet.local.held');
    expect(err.message).toContain(`The program with pid 4242 holds 127.0.0.1 port ${port}`);
    expect(err.context).toEqual({ address: '127.0.0.1', port, pid: 4242 });
  });

  it('names the address and the port without a pid when the platform gives none', async () => {
    const port = await listener();
    const service = makeService('linux', { address: '127.0.0.1', ports: [port], lan: { address: undefined, allow: [], firewall: 'auto' } });
    const err = await rejection(checkPortsFree(service, connectProbe()));
    expect(err.message).toContain(`A program holds 127.0.0.1 port ${port}`);
    expect(err.context).toEqual({ address: '127.0.0.1', port });
  });

  it('passes when no program listens on a port of the service', async () => {
    const port = await listener();
    await new Promise((resolve) => servers[0]?.close(resolve));
    const service = makeService('linux', { address: '127.0.0.1', ports: [port], lan: { address: undefined, allow: [], firewall: 'auto' } });
    await expect(checkPortsFree(service, connectProbe())).resolves.toBeUndefined();
  });
});

describe('heldPort', () => {
  it('asks the probe for each address and port in order and gives the first held one', async () => {
    const listeners = serviceListeners(makeService('linux', { ports: [443, 8443] }));
    const asked: string[] = [];
    const holder = await heldPort(listeners, async (address, port) => {
      asked.push(`${address}:${port}`);
      return { held: address === '192.0.2.10' };
    });
    expect(asked).toEqual(['127.0.0.2:443', '127.0.0.2:8443', '192.0.2.10:443']);
    expect(holder).toEqual({ ...listeners[2], pid: undefined });
  });
});

describe('holderPid', () => {
  it.each([
    ['linux', 'LISTEN 0      511        127.0.0.2:443       0.0.0.0:*    users:(("node",pid=3120,fd=21))\n', 3120],
    ['linux', 'LISTEN 0      511        127.0.0.2:443       0.0.0.0:*\n', undefined],
    ['darwin', 'p811\nf7\nn127.0.0.9:443\np3120\nf21\nn127.0.0.2:443\n', 3120],
    ['darwin', 'p811\nf7\nn*:443\n', 811],
    ['win32', '  TCP    127.0.0.9:443    0.0.0.0:0    LISTENING    811\r\n  TCP    127.0.0.2:443    0.0.0.0:0    LISTENING    3120\r\n', 3120],
    ['win32', '  TCP    127.0.0.2:443    192.0.2.20:50111    ESTABLISHED    811\r\n', undefined],
  ] as const)('reads the listener of 127.0.0.2:443 on %s from %j', (platform, out, pid) => {
    expect(holderPid(platform, out, '127.0.0.2', 443)).toBe(pid);
  });
});

describe('holderLookup', () => {
  it('gives the lookup command of each platform', () => {
    expect(holderLookup('linux', 443)).toEqual({ file: 'ss', args: ['-H', '-ltnp', 'sport = :443'] });
    expect(holderLookup('darwin', 443)).toEqual({ file: 'lsof', args: ['-nP', '-iTCP:443', '-sTCP:LISTEN', '-Fpn'] });
    expect(holderLookup('win32', 443)).toEqual({ file: 'netstat', args: ['-ano', '-p', 'TCP'] });
  });
});

describe('localUnsupported', () => {
  it('gives tunnel.tailnet.local.unsupported with the command that starts the program by hand', () => {
    const err = localUnsupported(makeService('linux'));
    const command = "'/usr/bin/node' '/machine/local-access.mjs' '--config' '/machine/local-access.json' '--listen' '127.0.0.2:443' '--listen' '192.0.2.10:443'";
    expect(err.code).toBe('tunnel.tailnet.local.unsupported');
    expect(err.message).toContain(command);
    expect(err.context).toEqual({ command });
  });
});

describe('hasSystemd', () => {
  it('reads the folder that exists while systemd runs the machine', () => {
    expect(hasSystemd((path) => path === '/run/systemd/system')).toBe(true);
    expect(hasSystemd(() => false)).toBe(false);
  });
});
