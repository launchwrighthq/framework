import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { dirname, join } from 'node:path';
import { connectProbe, localAccessPaths, MACHINE_DEFAULTS } from '@launchwrighthq/tunnel';
import { afterEach, describe, expect, it } from 'vitest';
import { tailnetCommands } from '../../../src/commands/tailnet.command.mts';
import { installModules } from '../../support/modules.mts';
import { tempDir, testProject } from '../../support/project.mts';
import { type FakeTailnet, fakeTailnet, STUB_SUFFIX, stubCalls, stubTailscale, writeMachineFile } from '../../support/tailnet.mts';

/** The machine part of each node name: the host name of the fake machine to its first dot. */
const MACHINE = 'bench';
const dns = (instance: string): string => `${instance}-${MACHINE}.${STUB_SUFFIX}`;
/** An address and an allowed entry of the documentation ranges. */
const LAN = { address: '192.0.2.10', allow: '192.0.2.20' };
const HOOK = '/opt/hooks/dns-record';

const servers: Server[] = [];
const scripts: string[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise((resolve) => server.close(resolve));
  for (const dir of scripts.splice(0)) await rm(dir, { recursive: true, force: true });
});

interface Bench {
  fake: FakeTailnet;
  tailnetDir: string;
  machineDir: string;
  argsFile: string;
  out: string[];
  err: string[];
  run(name: string, args?: string[], opts?: Record<string, unknown>): Promise<number>;
  /** The `tailscale up` calls so far, without the socket argument. */
  ups(): Promise<string[]>;
}

/** A project with a surface on the instance `web` and the fleet broker on the instance `broker`, on the stub binaries. A new node of the stub has no login until `up`. */
async function bench(driver: Record<string, unknown> = {}): Promise<Bench> {
  const t = await testProject();
  await installModules(t.root, ['gpu']);
  const scratch = await tempDir();
  const tailnetDir = join(scratch, 'tailnet');
  const argsFile = join(scratch, 'args');
  const config = {
    modules: { gpu: {} },
    dev: { project: 'fixture', surfaces: { web: { cmd: 'node web.mjs', tunnel: 'always', tunnelInstance: 'web' } }, processes: { 'gpu.broker': { tunnelInstance: 'broker' } } },
    tunnel: { default: 'fake', drivers: { tailscale: { ...stubTailscale(tailnetDir, { STUB_MODE: 'needs-login', STUB_ARGS_FILE: argsFile }), ...driver } } },
  };
  const fake = fakeTailnet(t.configDir);
  const specs = tailnetCommands(async () => t.ctx({ config }), () => fake.deps);
  return {
    fake,
    tailnetDir,
    machineDir: t.configDir,
    argsFile,
    out: t.lines.out,
    err: t.lines.err,
    run: (name, args = [], opts = {}) => specs.find((c) => c.name === `dev tailnet ${name}`)!.run(args, opts),
    ups: async () => (await stubCalls(argsFile)).filter((line) => / up /.test(line)).map((line) => line.slice(line.indexOf(' up ') + 1)),
  };
}

const up = (instance: string, tags: readonly string[], keyFile?: string): string =>
  [`up --login-server=${MACHINE_DEFAULTS.loginServer}`, `--hostname=${instance}-${MACHINE}`, `--advertise-tags=${tags.join(',')}`, ...(keyFile === undefined ? [] : [`--auth-key=file:${keyFile}`])].join(' ');

describe('lw dev tailnet setup', () => {
  it('writes the machine file, prints the policy and joins each instance, and a second run changes nothing', async () => {
    const b = await bench();
    expect(await b.run('setup')).toBe(0);
    const file = join(b.machineDir, 'tailnet.toml');
    const text = await readFile(file, 'utf8');
    expect(text).toContain(`# loginServer = "${MACHINE_DEFAULTS.loginServer}"`);
    expect(text).toContain(`# fleet.keyTtlSeconds = ${MACHINE_DEFAULTS.fleet.keyTtlSeconds}`);
    const policy = JSON.parse(b.out.find((line) => line.startsWith('{'))!) as { tagOwners: Record<string, string[]> };
    expect(Object.keys(policy.tagOwners)).toEqual([...MACHINE_DEFAULTS.tags, ...MACHINE_DEFAULTS.fleet.brokerTags, ...MACHINE_DEFAULTS.fleet.hostTags]);
    expect(b.out.slice(-2)).toEqual([`web\t${dns('web')}`, `broker\t${dns('broker')}`]);
    const joined = await b.ups();
    expect(joined).toHaveLength(2);

    expect(await b.run('setup')).toBe(0);
    expect(await b.ups()).toEqual(joined);
    expect(await readFile(file, 'utf8')).toBe(text);
    expect(b.out.slice(-2)).toEqual([`web\t${dns('web')}\talready joined`, `broker\t${dns('broker')}\talready joined`]);
    expect(b.fake.adminSteps).toEqual([]);
  });
});

describe('lw dev tailnet add', () => {
  it('joins each instance of the project, the broker instance with the broker tags', async () => {
    const b = await bench();
    expect(await b.run('add')).toBe(0);
    expect(await b.ups()).toEqual([up('web', MACHINE_DEFAULTS.tags), up('broker', MACHINE_DEFAULTS.fleet.brokerTags)]);
  });

  it('exits 2 for a bad instance name before any change', async () => {
    const b = await bench();
    expect(await b.run('add', ['web', 'Bad_Name'])).toBe(2);
    expect(b.err.at(-1)).toContain('The instance name "Bad_Name" must match');
    expect(await stubCalls(b.argsFile)).toEqual([]);
    expect(existsSync(b.tailnetDir)).toBe(false);
  });

  it('stops on an auth key file that another account can read, and passes a private file by path with no key in argv', async () => {
    const b = await bench();
    const key = 'fixture-auth-key-0001';
    await mkdir(b.machineDir, { recursive: true });
    const file = join(b.machineDir, MACHINE_DEFAULTS.authKeyFile);
    await writeFile(file, `${key}\n`, { mode: 0o644 });
    await chmod(file, 0o644);
    expect(await b.run('add', ['web'])).toBe(1);
    expect(b.err.at(-1)).toBe(`lw dev tailnet add: dev.tailnet.mode: The auth key file ${file} has mode 0644, so another account can read it. Run "chmod 600 ${file}".`);
    expect(await stubCalls(b.argsFile)).toEqual([]);

    await chmod(file, 0o600);
    expect(await b.run('add', ['web'])).toBe(0);
    expect(await b.ups()).toEqual([up('web', MACHINE_DEFAULTS.tags, file)]);
    expect((await stubCalls(b.argsFile)).join('\n')).not.toContain(key);
    expect(b.err.join('\n')).not.toContain(key);
  });

  it('runs the DNS hook and prints one record per instance while LAN access is on', async () => {
    const b = await bench();
    await writeMachineFile(b.machineDir, `[lan]\naddress = "${LAN.address}"\nallow = ["${LAN.allow}"]\ndnsHook = "${HOOK}"\n`);
    expect(await b.run('add', ['web'])).toBe(0);
    expect(b.fake.runs).toEqual([[HOOK, 'add', dns('web'), LAN.address]]);
    expect(b.out.at(-1)).toBe(`${dns('web')} A ${LAN.address}`);
  });

  it('exits 0 and prints the output and the record of a DNS hook that fails', async () => {
    const b = await bench();
    await writeMachineFile(b.machineDir, `[lan]\naddress = "${LAN.address}"\nallow = ["${LAN.allow}"]\ndnsHook = "${HOOK}"\n`);
    b.fake.answers.run = async () => ({ code: 1, output: 'the gateway refused the record\n' });
    expect(await b.run('add', ['web'])).toBe(0);
    expect(b.err.slice(-3)).toEqual([`The DNS hook ${HOOK} failed with code 1.`, 'the gateway refused the record', `Add the record by hand: ${dns('web')} A ${LAN.address}`]);
  });
});

describe('lw dev tailnet remove', () => {
  it('runs the DNS hook, logs the node out and deletes the state folder', async () => {
    const b = await bench();
    await writeMachineFile(b.machineDir, `[lan]\ndnsHook = "${HOOK}"\n`);
    expect(await b.run('add', ['web'])).toBe(0);
    expect(await b.run('remove', ['web'])).toBe(0);
    expect(b.fake.runs).toEqual([[HOOK, 'remove', dns('web')]]);
    expect((await stubCalls(b.argsFile)).at(-1)).toMatch(/ logout$/);
    expect(existsSync(join(b.tailnetDir, 'web'))).toBe(false);
    expect(b.out.at(-1)).toBe('removed web');
  });
});

describe('lw dev tailnet status', () => {
  it('prints the machine keys, both access states and one line per instance, and the same data as JSON', async () => {
    const b = await bench();
    expect(await b.run('add')).toBe(0);
    // A daemon of another owner answers for web: the stub reads `external` in the socket file so.
    const socket = join(b.tailnetDir, 'web', 'tailscaled.sock');
    await writeFile(socket, 'external');
    b.out.length = 0;
    expect(await b.run('status')).toBe(0);
    expect(b.out[0]).toBe(`machine file ${join(b.machineDir, 'tailnet.toml')} (absent: each key has its default)`);
    expect(b.out).toContain(`loginServer ${MACHINE_DEFAULTS.loginServer}`);
    expect(b.out).toContain(`fleet.hostTags ${MACHINE_DEFAULTS.fleet.hostTags.join(', ')}`);
    expect(b.out.slice(-4)).toEqual([
      'local access off',
      'LAN access off',
      `broker\tstopped\t-\t-\t${join(b.tailnetDir, 'broker', 'tailscaled.sock')}\t-`,
      `web\texternal\tRunning\t${dns('web')}\t${socket}\t${MACHINE_DEFAULTS.tags.join(',')}`,
    ]);

    b.out.length = 0;
    expect(await b.run('status', ['web'], { json: true })).toBe(0);
    const status = JSON.parse(b.out.join('\n')) as { machine: { loginServer: string }; local: { installed: boolean }; lan: { allow: string[] }; instances: unknown[] };
    expect(status.machine.loginServer).toBe(MACHINE_DEFAULTS.loginServer);
    expect(status.local.installed).toBe(false);
    expect(status.lan).toEqual({ allow: [] });
    expect(status.instances).toEqual([{ name: 'web', daemon: 'external', backendState: 'Running', dnsName: dns('web'), endpoint: socket, tags: [...MACHINE_DEFAULTS.tags] }]);
  });
});

describe('lw dev tailnet outside a project', () => {
  it('runs status and doctor with the machine defaults and no instance of a project', async () => {
    const t = await testProject();
    const fake = fakeTailnet(t.configDir);
    const specs = tailnetCommands(async () => t.ctx({ root: await tempDir() }), () => fake.deps);
    const run = (name: string): Promise<number> => specs.find((c) => c.name === `dev tailnet ${name}`)!.run([], {});
    expect(await run('status')).toBe(0);
    expect(t.lines.out.slice(-3)).toEqual(['local access off', 'LAN access off', 'no instances']);
    t.lines.out.length = 0;
    expect(await run('doctor')).toBe(0);
    expect(t.lines.out.slice(0, 3)).toEqual(['ok    platform linux', 'ok    tailscale 1.90.0', 'ok    tailscaled 1.90.0']);
    expect(t.lines.out.filter((line) => line.startsWith('fail'))).toEqual([]);
  });
});

describe('lw dev tailnet local', () => {
  it('runs one administrator step per difference and none when the block and the service match', async () => {
    const b = await bench();
    expect(await b.run('add', ['web'])).toBe(0);
    expect(b.fake.adminSteps).toHaveLength(0);
    expect(await b.run('local', ['on'])).toBe(0);
    expect(b.fake.adminSteps).toHaveLength(1);
    expect(b.fake.adminSteps[0]!.hosts?.block).toContain(`${MACHINE_DEFAULTS.local.address} ${dns('web')}`);
    expect(await b.run('local', ['on'])).toBe(0);
    expect(b.out.at(-1)).toBe(`local access is on at ${MACHINE_DEFAULTS.local.address} (nothing to change)`);
    expect(b.fake.adminSteps).toHaveLength(1);

    expect(await b.run('add', ['api'])).toBe(0);
    expect(b.fake.adminSteps).toHaveLength(2);
    expect(b.fake.adminSteps[1]!.hosts?.block).toContain(`${MACHINE_DEFAULTS.local.address} ${dns('api')}`);
    expect(await b.run('add', ['api'])).toBe(0);
    expect(b.fake.adminSteps).toHaveLength(2);

    expect(await b.run('remove', ['api'])).toBe(0);
    expect(b.fake.adminSteps).toHaveLength(3);
    expect(b.fake.adminSteps[2]!.hosts?.block).not.toContain(dns('api'));
  });

  it('removes the service, the hosts block and the program copy on local off', async () => {
    const b = await bench();
    expect(await b.run('add', ['web'])).toBe(0);
    expect(await b.run('local', ['on'])).toBe(0);
    const paths = localAccessPaths('linux', b.machineDir);
    expect(existsSync(paths.program)).toBe(true);
    expect(await b.run('local', ['off'])).toBe(0);
    const removal = b.fake.adminSteps.at(-1)!;
    expect(removal.hosts).toEqual({ path: removal.hosts!.path, block: undefined });
    expect(removal.parts.length).toBeGreaterThan(0);
    expect(removal.parts.map((part) => part.text)).toEqual(removal.parts.map(() => undefined));
    expect([paths.program, paths.config].map((path) => existsSync(path))).toEqual([false, false]);
  });

  it('refuses an address and a port that a program holds, and names both', async () => {
    const server = createServer();
    servers.push(server);
    const port = await new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port)));
    const b = await bench({ httpsPorts: [port] });
    b.fake.deps.probe = connectProbe();
    await writeMachineFile(b.machineDir, '[local]\naddress = "127.0.0.1"\n');
    expect(await b.run('local', ['on'])).toBe(1);
    expect(b.err.at(-1)).toBe(`lw dev tailnet local: tunnel.tailnet.local.held: A program holds 127.0.0.1 port ${port}, so local access cannot listen there. Stop that program, or change local.address.`);
    expect(b.fake.adminSteps).toEqual([]);
  });

  it('fails with the script path when nothing can ask for the password, and the script stays', async () => {
    const b = await bench();
    b.fake.deps.host = { ...b.fake.deps.host, isTTY: false, env: {} };
    expect(await b.run('local', ['on'])).toBe(1);
    const line = b.err.at(-1)!;
    expect(line).toContain('lw dev tailnet local: tunnel.tailnet.admin: ');
    const script = /sudo sh '?([^']+)'?$/.exec(line)![1]!;
    scripts.push(dirname(script));
    expect(await readFile(script, 'utf8')).toContain('#!/bin/sh');
    expect(b.fake.adminSteps).toEqual([]);
  });
});

describe('lw dev tailnet lan', () => {
  it('exits 2 for a value that is no IPv4 address or CIDR, and writes no machine file', async () => {
    const b = await bench();
    expect(await b.run('lan', ['on', LAN.address, 'not-an-address'])).toBe(2);
    expect(await b.run('lan', ['on', 'gateway.local', LAN.allow])).toBe(2);
    expect(existsSync(join(b.machineDir, 'tailnet.toml'))).toBe(false);
  });

  it('leaves the machine file unchanged when the administrator step fails, and writes it when the step passes', async () => {
    const b = await bench();
    const text = 'machine = "bench"\n';
    const file = await writeMachineFile(b.machineDir, text);
    expect(await b.run('add', ['web'])).toBe(0);
    expect(await b.run('local', ['on'])).toBe(0);
    b.fake.answers.adminCode = 1;
    expect(await b.run('lan', ['on', LAN.address, LAN.allow])).toBe(1);
    const failed = b.err.at(-1)!;
    expect(failed).toContain('tunnel.tailnet.admin.failed');
    scripts.push(dirname(/stays at (.+)\.$/.exec(failed)![1]!));
    expect(await readFile(file, 'utf8')).toBe(text);

    b.fake.answers.adminCode = 0;
    expect(await b.run('lan', ['on', LAN.address, LAN.allow])).toBe(0);
    expect(await readFile(file, 'utf8')).toBe(`${text}lan.address = "${LAN.address}"\nlan.allow = ["${LAN.allow}"]\n`);
    expect(b.out.at(-1)).toBe(`${dns('web')} A ${LAN.address}`);

    expect(await b.run('lan', ['off'])).toBe(0);
    expect(await readFile(file, 'utf8')).not.toContain('address');
  });

  it('prints one line when lan.firewall is auto and the machine has no iptables', async () => {
    const b = await bench();
    expect(await b.run('add', ['web'])).toBe(0);
    expect(await b.run('local', ['on'])).toBe(0);
    // The fake machine has every path but the iptables binaries.
    b.fake.deps.exists = (path) => !path.endsWith('/iptables');
    expect(await b.run('lan', ['on', LAN.address, LAN.allow])).toBe(0);
    expect(b.err.filter((line) => line.includes('iptables'))).toEqual([
      'lw dev tailnet: lan.firewall is "auto", but no iptables is at /usr/sbin/iptables, /sbin/iptables, /usr/bin/iptables, so LAN access gets no firewall rule. Install iptables, or set lan.firewall to "none".',
    ]);
  });

  it('runs the DNS hook with add for each instance on lan on', async () => {
    const b = await bench();
    await writeMachineFile(b.machineDir, `[lan]\ndnsHook = "${HOOK}"\n`);
    expect(await b.run('add', ['web'])).toBe(0);
    expect(await b.run('local', ['on'])).toBe(0);
    expect(await b.run('lan', ['on', LAN.address, LAN.allow])).toBe(0);
    expect(b.fake.runs).toEqual([[HOOK, 'add', dns('web'), LAN.address]]);
  });
});
