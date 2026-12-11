import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { connectProbe, localAccessPaths, MACHINE_DEFAULTS } from '../../../src/index.mts';
import { dns, HOOK, LAN, tailnetBench, writeMachineFile } from '../../support/tailnet-bench.mts';

const servers: Server[] = [];
const scripts: string[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise((resolve) => server.close(resolve));
  for (const dir of scripts.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe('localVerb', () => {
  it('runs one administrator step per difference and none when the block and the service match', async () => {
    const b = await tailnetBench();
    expect(await b.run('add', (v, t) => v.add(t, ['web']))).toBe(0);
    expect(b.fake.adminSteps).toHaveLength(0);
    expect(await b.run('local', (v, t) => v.local(t, 'on'))).toBe(0);
    expect(b.fake.adminSteps).toHaveLength(1);
    expect(b.fake.adminSteps[0]!.hosts?.block).toContain(`${MACHINE_DEFAULTS.local.address} ${dns('web')}`);
    expect(await b.run('local', (v, t) => v.local(t, 'on'))).toBe(0);
    expect(b.out.at(-1)).toBe(`local access is on at ${MACHINE_DEFAULTS.local.address} (nothing to change)`);
    expect(b.fake.adminSteps).toHaveLength(1);

    expect(await b.run('add', (v, t) => v.add(t, ['api']))).toBe(0);
    expect(b.fake.adminSteps).toHaveLength(2);
    expect(b.fake.adminSteps[1]!.hosts?.block).toContain(`${MACHINE_DEFAULTS.local.address} ${dns('api')}`);
    expect(await b.run('add', (v, t) => v.add(t, ['api']))).toBe(0);
    expect(b.fake.adminSteps).toHaveLength(2);

    expect(await b.run('remove', (v, t) => v.remove(t, 'api'))).toBe(0);
    expect(b.fake.adminSteps).toHaveLength(3);
    expect(b.fake.adminSteps[2]!.hosts?.block).not.toContain(dns('api'));
  });

  it('removes the service, the hosts block and the program copy on local off', async () => {
    const b = await tailnetBench();
    expect(await b.run('add', (v, t) => v.add(t, ['web']))).toBe(0);
    expect(await b.run('local', (v, t) => v.local(t, 'on'))).toBe(0);
    const paths = localAccessPaths('linux', b.machineDir);
    expect(existsSync(paths.program)).toBe(true);
    expect(await b.run('local', (v, t) => v.local(t, 'off'))).toBe(0);
    const removal = b.fake.adminSteps.at(-1)!;
    expect(removal.hosts).toEqual({ path: removal.hosts!.path, block: undefined });
    expect(removal.parts.length).toBeGreaterThan(0);
    expect(removal.parts.map((part) => part.text)).toEqual(removal.parts.map(() => undefined));
    expect([paths.program, paths.config].map((path) => existsSync(path))).toEqual([false, false]);
  });

  it('exits 2 for a state that is neither on nor off and names the form', async () => {
    const b = await tailnetBench();
    expect(await b.run('local', (v, t) => v.local(t, 'maybe'))).toBe(2);
    expect(b.err.at(-1)).toBe('lw-tailnet local: usage: lw-tailnet local on|off');
  });

  it('refuses an address and a port that a program holds, and names both', async () => {
    const server = createServer();
    servers.push(server);
    const port = await new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port)));
    const b = await tailnetBench({ driver: { httpsPorts: [port] }, instances: [] });
    b.fake.deps.probe = connectProbe();
    await writeMachineFile(b.machineDir, '[local]\naddress = "127.0.0.1"\n');
    expect(await b.run('local', (v, t) => v.local(t, 'on'))).toBe(1);
    expect(b.err.at(-1)).toBe(`lw-tailnet local: tunnel.tailnet.local.held: A program holds 127.0.0.1 port ${port}, so local access cannot listen there. Stop that program, or change local.address.`);
    expect(b.fake.adminSteps).toEqual([]);
  });

  it('fails with the script path when nothing can ask for the password, and the script stays', async () => {
    const b = await tailnetBench();
    b.fake.deps.host = { ...b.fake.deps.host, isTTY: false, env: {} };
    expect(await b.run('local', (v, t) => v.local(t, 'on'))).toBe(1);
    const line = b.err.at(-1)!;
    expect(line).toContain('lw-tailnet local: tunnel.tailnet.admin: ');
    const script = /sudo sh '?([^']+)'?$/.exec(line)![1]!;
    scripts.push(dirname(script));
    expect(await readFile(script, 'utf8')).toContain('#!/bin/sh');
    expect(b.fake.adminSteps).toEqual([]);
  });
});

describe('lanVerb', () => {
  it('exits 2 for a value that is no IPv4 address or CIDR, and writes no machine file', async () => {
    const b = await tailnetBench();
    expect(await b.run('lan', (v, t) => v.lan(t, 'on', [LAN.address, 'not-an-address']))).toBe(2);
    expect(await b.run('lan', (v, t) => v.lan(t, 'on', ['gateway.local', LAN.allow]))).toBe(2);
    expect(existsSync(join(b.machineDir, 'tailnet.toml'))).toBe(false);
  });

  it('leaves the machine file unchanged when the administrator step fails, and writes it when the step passes', async () => {
    const b = await tailnetBench();
    const text = 'machine = "bench"\n';
    const file = await writeMachineFile(b.machineDir, text);
    expect(await b.run('add', (v, t) => v.add(t, ['web']))).toBe(0);
    expect(await b.run('local', (v, t) => v.local(t, 'on'))).toBe(0);
    b.fake.answers.adminCode = 1;
    expect(await b.run('lan', (v, t) => v.lan(t, 'on', [LAN.address, LAN.allow]))).toBe(1);
    const failed = b.err.at(-1)!;
    expect(failed).toContain('tunnel.tailnet.admin.failed');
    scripts.push(dirname(/stays at (.+)\.$/.exec(failed)![1]!));
    expect(await readFile(file, 'utf8')).toBe(text);

    b.fake.answers.adminCode = 0;
    expect(await b.run('lan', (v, t) => v.lan(t, 'on', [LAN.address, LAN.allow]))).toBe(0);
    expect(await readFile(file, 'utf8')).toBe(`${text}lan.address = "${LAN.address}"\nlan.allow = ["${LAN.allow}"]\n`);
    expect(b.out.at(-1)).toBe(`${dns('web')} A ${LAN.address}`);

    expect(await b.run('lan', (v, t) => v.lan(t, 'off', []))).toBe(0);
    expect(await readFile(file, 'utf8')).not.toContain('address');
  });

  it('prints one line when lan.firewall is auto and the machine has no iptables', async () => {
    const b = await tailnetBench();
    expect(await b.run('add', (v, t) => v.add(t, ['web']))).toBe(0);
    expect(await b.run('local', (v, t) => v.local(t, 'on'))).toBe(0);
    // The fake machine has every path but the iptables binaries.
    b.fake.deps.exists = (path) => !path.endsWith('/iptables');
    expect(await b.run('lan', (v, t) => v.lan(t, 'on', [LAN.address, LAN.allow]))).toBe(0);
    expect(b.err.filter((line) => line.includes('iptables'))).toEqual([
      'lw-tailnet: lan.firewall is "auto", but no iptables is at /usr/sbin/iptables, /sbin/iptables, /usr/bin/iptables, so LAN access gets no firewall rule. Install iptables, or set lan.firewall to "none".',
    ]);
  });

  it('runs the DNS hook with add for each instance on lan on', async () => {
    const b = await tailnetBench();
    await writeMachineFile(b.machineDir, `[lan]\ndnsHook = "${HOOK}"\n`);
    expect(await b.run('add', (v, t) => v.add(t, ['web']))).toBe(0);
    expect(await b.run('local', (v, t) => v.local(t, 'on'))).toBe(0);
    expect(await b.run('lan', (v, t) => v.lan(t, 'on', [LAN.address, LAN.allow]))).toBe(0);
    expect(b.fake.runs).toEqual([[HOOK, 'add', dns('web'), LAN.address]]);
  });
});
