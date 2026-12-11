import { chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MACHINE_DEFAULTS } from '@launchwrighthq/tunnel';
import { afterEach, describe, expect, it } from 'vitest';
import { devCommands, type DevContext, RunRegistry, runDev, TunnelState } from '../../../src/index.mts';
import { fakeSpawner, WIN32 } from '../../support/host.mts';
import { installModules } from '../../support/modules.mts';
import { freePorts } from '../../support/ports.mts';
import { until } from '../../support/process.mts';
import { report, tempDir, type TestProject, testProject } from '../../support/project.mts';
import { makeInstance, STUB_SUFFIX, stubCalls, stubTailscale, tunnelBin, writeMachineFile } from '../../support/tailnet.mts';

const ENV_FILES = { local: 'fixture.env', named: 'fixture-{name}.env' };
const POOLS = { speech: { shape: 'small', services: ['speech.transcribe'], max: 1 } };
const GPU = { budget: { daily: { USD: 100 } }, plan: { shapes: { small: { vramGb: 24, suppliers: ['runpod'] } }, pools: POOLS } };
const RENT = { rent: { speech: 1 } };

interface FleetReport {
  gpu: { fleet: { brokerUrl?: string; join?: unknown } };
}

const aborts: AbortController[] = [];
afterEach(() => {
  for (const c of aborts.splice(0)) c.abort();
});

function command(ctx: DevContext, name: string) {
  return devCommands(async () => ctx).find((c) => c.name === name)!;
}

interface Bench {
  t: TestProject;
  tailnetDir: string;
  argsFile: string;
  /** Section `tunnel` with each tool driver on its stub binary. `STUB_ARGS_FILE` records each start of a public tool. */
  tunnel: Record<string, unknown>;
  /** The context of a fleet run: no uv, no sleep lock, and a compose runner that records its calls. */
  ctx(config: Record<string, unknown>, extra?: Partial<DevContext>): DevContext;
  composeCalls: string[][];
}

async function bench(): Promise<Bench> {
  const t = await testProject();
  aborts.push(t.controller);
  await installModules(t.root, ['gpu']);
  const scratch = await tempDir();
  const tailnetDir = join(scratch, 'tailnet');
  const argsFile = join(scratch, 'args');
  const tool = (name: string) => ({ binary: join(tunnelBin(), name), readiness: 'off', env: { STUB_ARGS_FILE: argsFile } });
  const composeCalls: string[][] = [];
  return {
    t,
    tailnetDir,
    argsFile,
    tunnel: { default: 'fake', drivers: { tailscale: stubTailscale(tailnetDir), cloudflared: tool('cloudflared'), ngrok: tool('ngrok') } },
    composeCalls,
    ctx: (config, extra = {}) =>
      t.ctx({
        config,
        fleetRunner: async () => ({ code: 0, stdout: '', stderr: '' }),
        sleepLock: fakeSpawner().spawn,
        compose: async (args) => {
          composeCalls.push(args);
          return { code: 0, stdout: '', stderr: '' };
        },
        ...extra,
      }),
  };
}

/** Gives the broker of the installed fixture module the module table driver that the gpu module ships. */
async function brokerOnCloudflared(root: string): Promise<void> {
  const file = join(root, 'node_modules', '@launchwrighthq', 'gpu', 'module.toml');
  const text = await readFile(file, 'utf8');
  await writeFile(file, text.replace('tunnel = "fleet"', 'tunnel = "fleet"\ntunnelDriver = "cloudflared"'));
}

/** A fleet project. `processes` holds the dev keys of the broker. */
function fleetConfig(b: Bench, broker: Record<string, unknown> = {}, surfaces: Record<string, unknown> = {}) {
  return { modules: { gpu: GPU }, dev: { project: 'fixture', envFiles: ENV_FILES, surfaces, processes: { 'gpu.broker': broker } }, tunnel: b.tunnel };
}

async function tunnelDrivers(t: TestProject): Promise<Array<[string, string]>> {
  const list = await new TunnelState(t.root, new RunRegistry(t.configDir)).list();
  return list.map((x): [string, string] => [x.target, x.driver]).sort();
}

describe('the tunnel driver of each consumer of a run', () => {
  it('opens a surface with an instance on tailscale and the broker on its module table driver', async () => {
    const b = await bench();
    await brokerOnCloudflared(b.t.root);
    await makeInstance(b.tailnetDir, 'phone');
    const [brokerPort, webPort] = await freePorts(2);
    const config = fleetConfig(b, {}, { web: { cmd: 'node surfaces/server.mjs', port: webPort, tunnel: 'always', tunnelInstance: 'phone' } });
    const run = runDev(b.ctx(config), { ...RENT, ports: { 'gpu.broker': brokerPort! } });
    const web = await until(() => report<{ tunnelUrl: string }>(b.t.out, 'web'), 'the web report');
    const control = await until(() => report<FleetReport>(b.t.out, 'gpu.control'), 'the gpu.control report');
    expect(web.tunnelUrl).toBe(`https://phone-devbox.${STUB_SUFFIX}`);
    expect(control.gpu.fleet.brokerUrl).toBe(`https://quiet-river-${brokerPort}.trycloudflare.com`);
    expect(control.gpu.fleet.join).toBeUndefined();
    expect(await tunnelDrivers(b.t)).toEqual([
      ['gpu.broker', 'cloudflared'],
      ['web', 'tailscale'],
    ]);
    b.t.controller.abort();
    expect(await run).toBe(0);
  });

  it('fails a required tunnel on an instance with no state folder and starts no public tool', async () => {
    const b = await bench();
    const [webPort] = await freePorts(1);
    const config = {
      dev: { project: 'fixture', envFiles: ENV_FILES, surfaces: { web: { cmd: 'node surfaces/server.mjs', port: webPort, tunnel: 'required', tunnelInstance: 'ghost' } } },
      tunnel: { ...b.tunnel, default: 'cloudflared' },
    };
    expect(await command(b.ctx(config), 'dev').run([], { services: false })).toBe(1);
    expect(b.t.lines.err.at(-1)).toBe(`lw dev: tunnel.tailscale.socket: tailscale: no dev tailnet instance ghost at ${join(b.tailnetDir, 'ghost')}: run "lw dev tailnet add ghost".`);
    expect(await stubCalls(b.argsFile)).toEqual([]);
    expect(await readdir(b.t.out)).toEqual([]);
  });
});

describe('the ngrok limit of a run', () => {
  const surfaces = (ports: number[]) => ({
    api: { cmd: 'node surfaces/server.mjs', port: ports[0], tunnel: 'always', tunnelDriver: 'ngrok' },
    web: { cmd: 'node surfaces/server.mjs', port: ports[1], tunnel: 'always', tunnelDriver: 'ngrok' },
  });

  it('fails two consumers on ngrok before a tool starts', async () => {
    const b = await bench();
    const config = { dev: { project: 'fixture', envFiles: ENV_FILES, surfaces: surfaces(await freePorts(2)) }, tunnel: b.tunnel };
    expect(await command(b.ctx(config), 'dev').run([], { services: false })).toBe(1);
    expect(b.t.lines.err.at(-1)).toContain('lw dev: tunnel.ngrok.limit: 2 tunnels of this run use ngrok (api, web), and tunnel.drivers.ngrok.maxTunnels is 1.');
    expect(await stubCalls(b.argsFile)).toEqual([]);
    expect(await readdir(b.t.out)).toEqual([]);
  });

  it('opens both tunnels when maxTunnels allows two', async () => {
    const b = await bench();
    const drivers = b.tunnel.drivers as Record<string, Record<string, unknown>>;
    const config = { dev: { project: 'fixture', envFiles: ENV_FILES, surfaces: surfaces(await freePorts(2)) }, tunnel: { ...b.tunnel, drivers: { ...drivers, ngrok: { ...drivers.ngrok, maxTunnels: 2 } } } };
    const run = runDev(b.ctx(config), { services: false });
    await until(() => report(b.t.out, 'web'), 'the web report');
    expect(await tunnelDrivers(b.t)).toEqual([
      ['api', 'ngrok'],
      ['web', 'ngrok'],
    ]);
    b.t.controller.abort();
    expect(await run).toBe(0);
  });
});

describe('the broker of a run on the tailnet', () => {
  /** Runs `lw dev --rent` and gives the last error line. No service and no surface may start. */
  async function refused(b: Bench, broker: Record<string, unknown>): Promise<string> {
    expect(await command(b.ctx(fleetConfig(b, broker)), 'dev').run([], { rent: 'speech=1' })).toBe(1);
    expect(b.composeCalls).toEqual([]);
    expect(await readdir(b.t.out)).toEqual([]);
    return b.t.lines.err.at(-1)!;
  }

  const credentialFile = (b: Bench): string => join(b.t.configDir, MACHINE_DEFAULTS.fleet.credentialFile);

  it('refuses a broker on tailscale with no instance', async () => {
    const b = await bench();
    expect(await refused(b, { tunnelDriver: 'tailscale' })).toContain('lw dev: dev.fleet.tailnet: The broker gpu.broker uses the tailscale driver with no instance');
  });

  it('refuses a broker instance with no state folder and names the add command', async () => {
    const b = await bench();
    expect(await refused(b, { tunnelInstance: 'hub' })).toBe(`lw dev: dev.fleet.tailnet: The broker instance hub has no state folder at ${join(b.tailnetDir, 'hub')}. Run "lw dev tailnet add hub".`);
  });

  it('refuses a broker instance with no API credential file', async () => {
    const b = await bench();
    await makeInstance(b.tailnetDir, 'hub');
    expect(await refused(b, { tunnelInstance: 'hub' })).toContain(`lw dev: dev.fleet.tailnet: The API credential file ${credentialFile(b)} of the host join does not exist.`);
  });

  it('refuses an API credential file that another account can read, with its mode', async () => {
    const b = await bench();
    await makeInstance(b.tailnetDir, 'hub');
    await mkdir(b.t.configDir, { recursive: true });
    await writeFile(credentialFile(b), 'fixture-credential\n');
    await chmod(credentialFile(b), 0o644);
    expect(await refused(b, { tunnelInstance: 'hub' })).toBe(
      `lw dev: dev.fleet.tailnet: The API credential file ${credentialFile(b)} has mode 0644, so another account can read it. Run "chmod 600 ${credentialFile(b)}".`,
    );
  });

  it('gives the control process the DNS name of the broker instance and the fleet keys of the machine file', async () => {
    const b = await bench();
    await makeInstance(b.tailnetDir, 'hub');
    const machine = { loginServer: 'https://control.example.test', hostTags: ['tag:rented'], keyTtlSeconds: 900 };
    await writeMachineFile(b.t.configDir, `loginServer = "${machine.loginServer}"\n[fleet]\nhostTags = ["${machine.hostTags[0]}"]\nkeyTtlSeconds = ${machine.keyTtlSeconds}\n`);
    await writeFile(credentialFile(b), 'fixture-credential\n', { mode: 0o600 });
    const [brokerPort] = await freePorts(1);
    const run = runDev(b.ctx(fleetConfig(b, { tunnelInstance: 'hub' })), { ...RENT, ports: { 'gpu.broker': brokerPort! } });
    const control = await until(() => report<FleetReport>(b.t.out, 'gpu.control'), 'the gpu.control report');
    const broker = await until(() => report<FleetReport>(b.t.out, 'gpu.broker'), 'the gpu.broker report');
    expect(control.gpu.fleet.brokerUrl).toBe(`https://hub-devbox.${STUB_SUFFIX}`);
    expect(control.gpu.fleet.join).toEqual({
      default: 'tailscale',
      drivers: { tailscale: { credentialFile: credentialFile(b), loginServer: machine.loginServer, tags: machine.hostTags, keyTtlSeconds: machine.keyTtlSeconds } },
    });
    // The broker never gets the path of the API credential.
    expect(broker.gpu.fleet.join).toBeUndefined();
    b.t.controller.abort();
    expect(await run).toBe(0);
  });
});

describe('a run on Windows', () => {
  it('drains on the stop request file of lw dev stop, with no signal', async () => {
    const b = await bench();
    const [port] = await freePorts(1);
    const config = { dev: { project: 'fixture', envFiles: ENV_FILES, surfaces: { api: { cmd: 'node surfaces/server.mjs', port } }, limits: { requestPollMs: 50 } } };
    const kill = (): void => {
      throw new Error('a run on Windows gets no signal');
    };
    const ctx = b.ctx(config, { host: WIN32, kill });
    const run = runDev(ctx, { services: false });
    await until(() => report(b.t.out, 'api'), 'the api report');
    expect(await command(ctx, 'dev stop').run([], {})).toBe(0);
    expect(await run).toBe(0);
  });
});
