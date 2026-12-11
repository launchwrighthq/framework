import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeTunnelDriver, type Tunnel, type TunnelOpenOptions } from '@launchwrighthq/tunnel';
import { checkWebhookPort, devCommands, type DevContext, type HostFacts, newNonce, parseDevConfig, PortRegistry, portsFile, readRun, RunRegistry, runDev, tunnelManager, TunnelState } from '../../../src/index.mts';
import { entryPath, processArgs, processStart } from '../../../src/services/process.mts';
import { pidFile } from '../../../src/services/runs.mts';
import { driveUntil } from '../../support/clock.mts';
import { fakeSpawner, TUNNEL_MACHINE, WSL2 } from '../../support/host.mts';
import { freePorts } from '../../support/ports.mts';
import { alive, DEAD_PID, rejection, until } from '../../support/process.mts';
import { installModules } from '../../support/modules.mts';
import { report, SURFACES, testProject } from '../../support/project.mts';

/** A port in a record that nothing binds. */
const UNBOUND_PORT = 47200;

interface Report {
  pid: number;
  port: number;
  has: Record<string, boolean>;
  webTitle: string | null;
  envFile: string;
  env: string;
  appEnv: string | null;
  tunnelUrl: string | null;
  tunnelUrls: Record<string, string>;
  tunnelHosts: string | null;
  remoteDb: string | null;
  rentMark: string | null;
  forwardTargets: string | null;
  replica: string | null;
  pathHead: string;
  cwd: string;
  postgres: { user: string; database: string } | null;
}

const aborts: AbortController[] = [];
const children: ChildProcess[] = [];
afterEach(() => {
  for (const c of aborts.splice(0)) c.abort();
  for (const c of children.splice(0)) if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL');
});

/** A live process of this user that is not lw: `sleep 30`, with its start time known. */
async function bystander(): Promise<ChildProcess> {
  const child = spawn('sleep', ['30'], { stdio: 'ignore' });
  children.push(child);
  await until(() => (processStart(child.pid!) === null ? undefined : true), 'sleep to start');
  return child;
}

/** A run record of `pid` for the checkout `root`, env local. */
function runOf(root: string, pid: number, extra: Record<string, unknown> = {}) {
  return { pid, start: processStart(pid), nonce: newNonce(), entry: entryPath(), project: 'fixture', commonDir: join(root, '.git'), checkout: root, env: 'local', startedAt: 'now', surfaces: [], ...extra };
}

/** Runs a command spec by name with a fixed context. */
function command(ctx: DevContext, name: string) {
  const spec = devCommands(async () => ctx).find((c) => c.name === name);
  if (!spec) throw new Error(`no command ${name}`);
  return spec;
}

describe('lw dev', () => {
  it('starts the surfaces with ports, env slices and tunnels, lists the run, and drains on lw stop', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const composeCalls: string[][] = [];
    const ctx = t.ctx({
      env: { PATH: process.env.PATH, LW_TEST_OUT: t.out, API_SECRET: 'exported-in-shell', FOREIGN_EXPORT: 'kept' },
      compose: async (args) => {
        composeCalls.push(args);
        return { code: 0, stdout: '', stderr: '' };
      },
    });
    // The surfaces bind their ports, so the test takes free ones instead of the preferred 47100 and 47200.
    const [apiPort, webPort] = await freePorts(2);
    const run = runDev(ctx, { ports: { api: apiPort!, web: webPort! } });

    const api = await until(() => report<Report>(t.out, 'api'), 'the api report');
    const web = await until(() => report<Report>(t.out, 'web'), 'the web report');

    // Ports from the registry, the asked ones when free.
    expect([api.port, web.port]).toEqual([apiPort, webPort]);
    const leases = await new PortRegistry(portsFile(t.configDir)).list();
    expect(leases.map((l) => [l.owner.split('#').at(-1), l.port, l.pid])).toEqual([
      ['postgres', 5432, 0],
      ['api', apiPort, process.pid],
      ['web', webPort, process.pid],
    ]);

    // Env slices: each surface gets its own keys only, and a foreign exported key is removed.
    expect(api.has).toEqual({ DATABASE_URL: true, API_SECRET: true, WEB_TITLE: false, SHARED_FLAG: true, FOREIGN_EXPORT: true });
    expect(web.has).toEqual({ DATABASE_URL: false, API_SECRET: false, WEB_TITLE: true, SHARED_FLAG: true, FOREIGN_EXPORT: true });
    expect(web.webTitle).toBe('Fixture web');
    expect((await stat(web.envFile)).mode & 0o777).toBe(0o600);
    expect(await readFile(web.envFile, 'utf8')).toBe('WEB_TITLE="Fixture web"\nSHARED_FLAG=true\n');
    expect(api.env).toBe('local');

    // The tunnel of web (tunnel: always), through the fake driver of config section tunnel.
    expect(web.tunnelUrl).toBe(`https://fixture-web-${webPort}.tunnel.test`);
    expect(api.tunnelUrl).toBeNull();
    expect((await new TunnelState(t.root, new RunRegistry(t.configDir)).list()).map((x) => [x.target, x.holder])).toEqual([['web', 'dev']]);

    // Postgres started because DATABASE_URL is loopback.
    expect(composeCalls).toEqual([['-f', join(t.root, '.lw', 'compose.yml'), '-p', 'fixture', 'up', '-d', '--wait', 'postgres']]);

    // The pid file and lw ps.
    const file = pidFile(t.root, 'local');
    const pidRecord = await until(async () => {
      const r = await readRun(file);
      return r && r.surfaces.every((s) => s.pid !== undefined) ? r : undefined;
    }, 'the surface pids in the pid file');
    expect(pidRecord.surfaces.map((s) => [s.name, s.port, s.url ?? null])).toEqual([
      ['api', apiPort, null],
      ['web', webPort, `https://fixture-web-${webPort}.tunnel.test`],
    ]);
    expect(await command(ctx, 'ps').run([], {})).toBe(0);
    expect(t.lines.out.at(-1)).toMatch(new RegExp(`^fixture\\tlocal\\t${process.pid}\\t${t.root}\\tapi:${apiPort}\\(\\d+\\) web:${webPort}\\(\\d+\\)$`));

    // A second run of this checkout is refused.
    expect(await command(ctx, 'dev').run([], {})).toBe(1);
    expect(t.lines.err.at(-1)).toMatch(/^lw dev: dev.run.exists: This checkout already runs lw dev as pid \d+/);

    // lw stop: SIGTERM to the run (here: the abort of the run's own signal), then wait for it.
    const stopCtx = t.ctx({ kill: () => t.controller.abort(), stopWaitMs: 8000 });
    expect(await command(stopCtx, 'stop').run([], {})).toBe(0);
    expect(await run).toBe(0);
    expect(t.lines.out.at(-1)).toBe(`stopped fixture local pid ${process.pid}`);

    // Everything is undone.
    expect(alive(api.pid)).toBe(false);
    expect(alive(web.pid)).toBe(false);
    expect(await readRun(file)).toBeNull();
    expect(await new RunRegistry(t.configDir).list()).toEqual([]);
    expect(await new TunnelState(t.root, new RunRegistry(t.configDir)).list()).toEqual([]);
    await expect(stat(api.envFile)).rejects.toThrow();
    expect((await new PortRegistry(portsFile(t.configDir)).list()).filter((l) => l.kind === 'surface').every((l) => l.pid === 0)).toBe(true);

    // No value of the env file reached any log line.
    const logged = [...t.lines.out, ...t.lines.err].join('\n');
    for (const secret of ['test-secret-value-api', 'exported-in-shell', 'postgres://lw:lw@127.0.0.1:5432/fixture']) expect(logged).not.toContain(secret);
  });

  it('gives every surface the tunnel URL of each surface and the tunnel host list', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const [apiPort, webPort] = await freePorts(2);
    const run = runDev(t.ctx(), { ports: { api: apiPort!, web: webPort! }, services: false });
    const api = await until(() => report<Report>(t.out, 'api'), 'the api report');
    const web = await until(() => report<Report>(t.out, 'web'), 'the web report');
    const url = `https://fixture-web-${webPort}.tunnel.test`;
    expect(api.tunnelUrl).toBeNull();
    expect(api.tunnelUrls).toEqual({ LW_TUNNEL_URL_WEB: url });
    expect(api.tunnelHosts).toBe(new URL(url).host);
    expect(web.tunnelUrls).toEqual({ LW_TUNNEL_URL_WEB: url });
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('refuses a run on a shared database without the key, and starts nothing', async () => {
    const t = await testProject();
    await writeFile(join(t.root, 'fixture-staging.env'), 'DATABASE_URL=postgres://app:pw-sekret@db.example.test:5432/shop\n');
    const config = { db: { driver: 'pg' }, dev: { envFiles: { local: 'fixture.env', named: 'fixture-{name}.env' }, surfaces: { api: { cmd: 'node surfaces/server.mjs', port: UNBOUND_PORT } } } };
    const err = await rejection(runDev(t.ctx({ config }), { env: 'staging' }));
    expect(err.code).toBe('dev.db.shared');
    expect(err.message).not.toContain('pw-sekret');
    expect(await readdir(t.out)).toEqual([]);
    expect(await readRun(pidFile(t.root, 'staging'))).toBeNull();
  });

  it('runs on a shared database with the key, without migrations or database creation', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    await writeFile(join(t.root, 'fixture-staging.env'), 'DATABASE_URL=postgres://app:pw-sekret@db.example.test:5432/shop\nREMOTE_DB=true\n');
    const [apiPort] = await freePorts(1);
    const config = { db: { driver: 'pg' }, dev: { envFiles: { local: 'fixture.env', named: 'fixture-{name}.env' }, services: { postgres: { migrate: true } }, surfaces: { api: { cmd: 'node surfaces/server.mjs', port: apiPort } } } };
    const calls: string[] = [];
    const loadDb = async () => {
      const real = await import('@launchwrighthq/db');
      return {
        ...real,
        createDb: async (cfg: { url?: string }) => {
          calls.push(`connect ${new URL(cfg.url ?? '').host}`);
          return { close: async () => undefined };
        },
        migrate: async () => {
          calls.push('migrate');
          return { applied: [] };
        },
        pendingMigrations: async () => [],
      } as unknown as typeof real;
    };
    const run = runDev(t.ctx({ config, loadDb }), { env: 'staging' });
    const api = await until(() => report<Report>(t.out, 'api'), 'the api report');
    expect(api.remoteDb).toBe('1');
    expect(calls).toEqual(['connect db.example.test:5432']);
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('restarts the surfaces whose env slice changes when the env file changes', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const [apiPort, webPort] = await freePorts(2);
    const run = runDev(t.ctx({ envDebounceMs: 50 }), { ports: { api: apiPort!, web: webPort! }, services: false });
    const api = await until(() => report<Report>(t.out, 'api'), 'the api report');
    const web = await until(() => report<Report>(t.out, 'web'), 'the web report');
    await rm(join(t.out, 'web.json'));
    const envFile = join(t.root, 'fixture.env');
    await writeFile(envFile, (await readFile(envFile, 'utf8')).replace('WEB_TITLE="Fixture web"', 'WEB_TITLE="Changed web"'));
    const again = await until(() => report<Report>(t.out, 'web'), 'the web report after the change');
    expect(again.webTitle).toBe('Changed web');
    expect(again.pid).not.toBe(web.pid);
    expect(alive(api.pid)).toBe(true);
    expect(t.lines.err).toContain('env file changed; restarting web');
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('starts no surface while a migration is pending', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    await writeFile(join(t.root, '0001_init.sql'), 'create table x (id int);\n');
    const config = {
      db: { driver: 'pglite', dataDir: '.lw/db', migrations: '.' },
      dev: { envFiles: { local: 'fixture.env', named: 'fixture-{name}.env' }, surfaces: { api: { cmd: 'node surfaces/server.mjs', port: UNBOUND_PORT } } },
    };
    const err = await rejection(runDev(t.ctx({ config }), {}));
    expect(err.code).toBe('dev.db.pending');
    expect(await readdir(t.out)).toEqual([]);
    expect(await readRun(pidFile(t.root, 'local'))).toBeNull();
  });

  it('refuses a surface that needs a tunnel when tunnels are off', async () => {
    const t = await testProject();
    const code = await command(t.ctx(), 'dev').run(['admin'], { tunnel: 'none', services: false });
    expect(code).toBe(1);
    expect(t.lines.err.at(-1)).toBe('lw dev: dev.tunnel.required: Surface admin needs a tunnel, and --tunnel none turns tunnels off.');
  });

  it('prints the plan with --dry-run and starts nothing, without values', async () => {
    const t = await testProject();
    expect(await command(t.ctx(), 'dev').run([], { dryRun: true, with: 'admin', port: 'api=48000' })).toBe(0);
    expect(t.lines.out).toEqual([
      `project fixture (${t.root}), env local, env file ${join(t.root, 'fixture.env')}`,
      'service postgres (dev.services.postgres, port 5432, image postgres:17)',
      'tunnel web (tunnel always via fake)',
      'tunnel admin (tunnel required via fake)',
      'surface api (dev.surfaces.api, port 48000, tunnel never, env slice api): node surfaces/server.mjs',
      'surface web (dev.surfaces.web, port 47200, tunnel always, env slice web): node --env-file={envFile} surfaces/server.mjs',
      'surface admin (dev.surfaces.admin, port 47300, tunnel required): node surfaces/server.mjs',
      'fleet off',
    ]);
    expect(await readdir(t.out)).toEqual([]);
  });

  it('gives each surface the variable of env.selector with the env name', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    await writeFile(join(t.root, 'fixture-staging.env'), await readFile(join(t.root, 'fixture.env'), 'utf8'));
    const [apiPort] = await freePorts(1);
    const config = { env: { selector: 'APP_ENV' }, dev: { envFiles: { local: 'fixture.env', named: 'fixture-{name}.env' }, surfaces: { api: { cmd: 'node surfaces/server.mjs', port: apiPort } } } };
    const run = runDev(t.ctx({ config }), { env: 'staging', services: false });
    const api = await until(() => report<Report>(t.out, 'api'), 'the api report');
    expect([api.env, api.appEnv]).toEqual(['staging', 'staging']);
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('fails a named env whose file does not exist', async () => {
    const t = await testProject();
    expect(await command(t.ctx(), 'dev').run([], { env: 'staging' })).toBe(1);
    expect(t.lines.err.at(-1)).toBe(`lw dev: dev.env.missing: The env file ${join(t.root, 'fixture-staging.env')} does not exist.`);
  });

  it('--replace stops the earlier run of this checkout and starts again', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const [apiPort, webPort] = await freePorts(2);
    const first = runDev(t.ctx({ config: { dev: { surfaces: { api: { cmd: 'node surfaces/server.mjs', port: apiPort } } } } }), { services: false });
    await until(() => report<Report>(t.out, 'api'), 'the first api');
    const second = new AbortController();
    aborts.push(second);
    const ctx2 = { ...t.ctx({ config: { dev: { surfaces: { web: { cmd: 'node surfaces/server.mjs', port: webPort } } } } }), signal: second.signal, kill: () => t.controller.abort() };
    const run2 = runDev(ctx2, { replace: true, services: false });
    expect(await first).toBe(0);
    await until(() => report<Report>(t.out, 'web'), 'the web of the second run');
    expect(t.lines.err).toContain(`stopping lw dev pid ${process.pid} (${t.root}, env local)`);
    second.abort();
    expect(await run2).toBe(0);
  });
});

describe('lw tunnel', () => {
  it('opens a tunnel to a port, lists it, and closes it through lw tunnel close', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const ctx = t.ctx({ kill: () => t.controller.abort() });
    const opening = command(ctx, 'tunnel open').run(['web'], {});
    await until(async () => ((await new TunnelState(t.root, new RunRegistry(t.configDir)).list()).length > 0 ? true : undefined), 'the tunnel');
    expect(t.lines.out).toEqual(['https://fixture-web-47200.tunnel.test']);
    expect(await command(ctx, 'tunnel status').run([], {})).toBe(0);
    expect(t.lines.out.at(-1)).toBe(`web\t47200\thttps://fixture-web-47200.tunnel.test\tfake\ttunnel pid ${process.pid}`);
    expect(await command(ctx, 'tunnel close').run(['47200'], {})).toBe(0);
    expect(await opening).toBe(0);
    expect(t.lines.out.at(-1)).toBe('closed web https://fixture-web-47200.tunnel.test');
    expect(await command(ctx, 'tunnel status').run([], {})).toBe(0);
    expect(t.lines.out.at(-1)).toBe('no open tunnels');
  });

  it('opens with another driver and refuses an unknown target', async () => {
    const t = await testProject();
    expect(await command(t.ctx({ config: { dev: {} } }), 'tunnel open').run(['nope'], {})).toBe(1);
    expect(t.lines.err.at(-1)).toBe('lw tunnel open: dev.surface.unknown: Unknown surface nope. Surfaces: none.');
    expect(await command(t.ctx({ config: { dev: {} } }), 'tunnel open').run(['5000'], { driver: 'frp' })).toBe(1);
    expect(t.lines.err.at(-1)).toMatch(/kernel.driver.unknown: Unknown tunnel driver "frp"/);
  });

  it('says so when there is nothing to close', async () => {
    const t = await testProject();
    expect(await command(t.ctx(), 'tunnel close').run([], {})).toBe(1);
    expect(t.lines.err.at(-1)).toBe('lw tunnel close: no open tunnel in this checkout');
  });
});

describe('run files from the checkout', () => {
  it('lw stop, lw stop --all and lw ps never signal a forged pid file, and list it as stale', async () => {
    const t = await testProject();
    const victim = await bystander();
    const file = pidFile(t.root, 'local');
    await mkdir(join(t.root, '.lw', 'run'), { recursive: true });
    await writeFile(file, JSON.stringify(runOf(t.root, victim.pid!, { entry: 'sleep' })));
    const kills: number[] = [];
    const ctx = t.ctx({ kill: (pid) => kills.push(pid), stopWaitMs: 300 });

    expect(await command(ctx, 'stop').run([], {})).toBe(0);
    expect(t.lines.err.at(-1)).toBe('lw stop: no lw dev run in this checkout');
    expect(await command(ctx, 'stop').run([], { all: true })).toBe(0);
    expect(t.lines.err.at(-1)).toBe('lw stop: no lw dev runs');

    // A registry entry with the pid but another start time does not make it live either.
    await new RunRegistry(t.configDir).put({ ...runOf(t.root, victim.pid!), start: processStart(victim.pid!)! + 1 });
    expect(await command(ctx, 'stop').run([], { all: true })).toBe(0);
    expect(await command(ctx, 'stop').run([], {})).toBe(0);

    expect(await command(ctx, 'ps').run([], {})).toBe(0);
    expect(t.lines.out.slice(-2)).toEqual(['no lw dev runs', `stale\t${file}\tnot in the run registry; lw never signals it`]);
    expect(kills).toEqual([]);

    // Without a kill hook the real process.kill is the path: the bystander still runs.
    expect(await command(t.ctx({ stopWaitMs: 300 }), 'stop').run([], {})).toBe(0);
    expect(alive(victim.pid!)).toBe(true);
  });

  it('lw tunnel close never signals a forged tunnels.json entry', async () => {
    const t = await testProject();
    const victim = await bystander();
    await mkdir(join(t.root, '.lw', 'run'), { recursive: true });
    const forged = { target: 'web', port: UNBOUND_PORT, url: 'https://x.test', driver: 'fake', holder: 'tunnel', pid: victim.pid, start: processStart(victim.pid!), nonce: newNonce(), entry: 'sleep', openedAt: 'now' };
    await writeFile(join(t.root, '.lw', 'run', 'tunnels.json'), JSON.stringify({ tunnels: [forged] }));
    expect(await command(t.ctx(), 'tunnel close').run([], {})).toBe(1);
    expect(t.lines.err.at(-1)).toBe('lw tunnel close: no open tunnel in this checkout');
    expect(await command(t.ctx(), 'tunnel close').run(['47200'], {})).toBe(1);
    expect(await command(t.ctx(), 'tunnel status').run([], {})).toBe(0);
    expect(t.lines.out.at(-1)).toBe('no open tunnels');
    expect(alive(victim.pid!)).toBe(true);
  });

  it('lw stop sends SIGTERM to a registered run with a matching nonce and start time', async () => {
    const t = await testProject();
    const file = pidFile(t.root, 'local');
    await mkdir(join(t.root, '.lw', 'run'), { recursive: true });
    const nonce = newNonce();
    const script = join(SURFACES, 'holder.mjs');
    const run = spawn(process.execPath, [script, file, t.root, 'local', nonce], { stdio: ['ignore', 'pipe', 'inherit'] });
    children.push(run);
    await once(run.stdout!, 'data');
    await new RunRegistry(t.configDir).put(runOf(t.root, run.pid!, { nonce, entry: script }));
    expect(await command(t.ctx({ stopWaitMs: 5000 }), 'stop').run([], {})).toBe(0);
    expect(t.lines.out.at(-1)).toBe(`stopped fixture local pid ${run.pid}`);
    await until(() => (run.exitCode === 0 ? true : undefined), 'the run to exit');
    expect(await readRun(file)).toBeNull();
  });
});

/** A fake driver whose URLs use the public port `publicPort`, as tailscale gives `:10000`. */
class PortDriver extends FakeTunnelDriver {
  constructor(private readonly publicPort: number) {
    super();
  }

  override async open(port: number, opts?: TunnelOpenOptions): Promise<Tunnel> {
    const t = await super.open(port, opts);
    return { url: `https://hook.test:${this.publicPort}`, closed: t.closed, close: () => t.close() };
  }
}

/** The tunnel manager of `config` with two more drivers: `public` (domain public.test) and `port10000`. */
function managerOf(config: Record<string, unknown>) {
  return (driver?: string) =>
    tunnelManager(config, driver, TUNNEL_MACHINE)
      .extend('public', () => new FakeTunnelDriver({ domain: 'public.test' }))
      .extend('port10000', () => new PortDriver(10000));
}

interface SurfacePorts {
  web: number;
  admin: number;
}

/** Two free loopback ports for the web and admin surfaces. */
async function surfacePorts(): Promise<SurfacePorts> {
  const [web, admin] = await freePorts(2);
  return { web: web!, admin: admin! };
}

describe('tunnel driver per surface and webhook ports', () => {
  const config = (ports: SurfacePorts, surfaces: Record<string, Record<string, unknown>>) => ({
    dev: {
      project: 'fixture',
      envFiles: { local: 'fixture.env', named: 'fixture-{name}.env' },
      surfaces: {
        web: { cmd: 'node surfaces/server.mjs', port: ports.web, tunnel: 'always', ...surfaces.web },
        admin: { cmd: 'node surfaces/server.mjs', port: ports.admin, tunnel: 'required', ...surfaces.admin },
      },
    },
    tunnel: { default: 'fake' },
  });

  it('dev.surfaces.<s>.tunnelDriver overrides tunnel.default and --tunnel for that surface only', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const ports = await surfacePorts();
    const cfg = config(ports, { web: { tunnelDriver: 'public', webhook: true } });
    const run = runDev(t.ctx({ config: cfg, tunnels: managerOf(cfg) }), { services: false, tunnel: 'fake' });
    const web = await until(() => report<Report>(t.out, 'web'), 'the web report');
    const admin = await until(() => report<Report>(t.out, 'admin'), 'the admin report');
    expect(web.tunnelUrl).toBe(`https://fixture-web-${ports.web}.public.test`);
    expect(admin.tunnelUrl).toBe(`https://fixture-admin-${ports.admin}.tunnel.test`);
    const list = await new TunnelState(t.root, new RunRegistry(t.configDir)).list();
    expect(list.map((x) => [x.target, x.driver]).sort()).toEqual([
      ['admin', 'fake'],
      ['web', 'fake'],
    ]);
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('lists the surface driver and the webhook mark in --dry-run', async () => {
    const t = await testProject();
    const ports = await surfacePorts();
    const cfg = config(ports, { web: { tunnelDriver: 'public', webhook: true } });
    expect(await command(t.ctx({ config: cfg }), 'dev').run([], { dryRun: true, services: false })).toBe(0);
    expect(t.lines.out).toContain(`surface web (dev.surfaces.web, port ${ports.web}, tunnel always via public, webhook): node surfaces/server.mjs`);
  });

  it('fails lw dev with tunnel.webhook.port when a webhook surface gets a port Telegram refuses, and starts no surface', async () => {
    const t = await testProject();
    const cfg = config(await surfacePorts(), { web: { tunnelDriver: 'port10000', webhook: true } });
    expect(await command(t.ctx({ config: cfg, tunnels: managerOf(cfg) }), 'dev').run([], { services: false })).toBe(1);
    expect(t.lines.err.at(-1)).toBe(
      'lw dev: tunnel.webhook.port: Surface web is a webhook surface, and its tunnel https://hook.test:10000 (driver fake) uses port 10000. Telegram accepts ports 443, 80, 88, 8443 only. Set dev.surfaces.web.tunnelDriver to a driver that gives one of them.',
    );
    expect(await readdir(t.out)).toEqual([]);
    expect(await new TunnelState(t.root, new RunRegistry(t.configDir)).list()).toEqual([]);
  });

  it('a surface that is not a webhook surface takes any port', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const cfg = config(await surfacePorts(), { web: { tunnelDriver: 'port10000' } });
    const run = runDev(t.ctx({ config: cfg, tunnels: managerOf(cfg) }), { services: false });
    const web = await until(() => report<Report>(t.out, 'web'), 'the web report');
    expect(web.tunnelUrl).toBe('https://hook.test:10000');
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('checkWebhookPort accepts 443, 80, 88 and 8443 only', () => {
    for (const url of ['https://a.test', 'http://a.test', 'https://a.test:88', 'https://a.test:8443', 'https://a.test:443/hook']) {
      expect(() => checkWebhookPort('bot', 'fake', url)).not.toThrow();
    }
    for (const url of ['https://a.test:10000', 'https://a.test:8080']) {
      expect(() => checkWebhookPort('bot', 'fake', url)).toThrow(expect.objectContaining({ code: 'tunnel.webhook.port' }));
    }
  });

  it('lw tunnel open <surface> uses the surface driver, and --driver names the driver of a surface that has none', async () => {
    const t = await testProject();
    const ports = await surfacePorts();
    const cfg = config(ports, { web: { tunnelDriver: 'public' } });
    for (const [target, opts, url] of [
      ['web', {}, `https://fixture-web-${ports.web}.public.test`],
      ['web', { driver: 'fake' }, `https://fixture-web-${ports.web}.public.test`],
      ['admin', { driver: 'public' }, `https://fixture-admin-${ports.admin}.public.test`],
    ] as const) {
      const controller = new AbortController();
      aborts.push(controller);
      const ctx = t.ctx({ config: cfg, tunnels: managerOf(cfg), signal: controller.signal });
      const opening = command(ctx, 'tunnel open').run([target], opts);
      await until(() => (t.lines.out.includes(url) ? true : undefined), url);
      controller.abort();
      expect(await opening).toBe(0);
    }
  });
});

/** Ports in the tunnel records of the orphan tests. Nothing binds them. */
const RECORD = { orphan: 47200, held: 47201, otherStart: 47202, otherArgs: 47203, victim: 47204, ngrok: 47300 };

/** A detached `sleep 30` in its own process group, as a tunnel tool runs. */
async function fakeTool(): Promise<ChildProcess> {
  const child = spawn('sleep', ['30'], { stdio: 'ignore', detached: true });
  children.push(child);
  // The start time exists from the fork; the command line is empty until the exec ends.
  await until(() => (processStart(child.pid!) !== null && processArgs(child.pid!)?.join(' ') === 'sleep 30' ? true : undefined), 'sleep to exec');
  return child;
}

describe('orphan tunnel processes', () => {
  it('lw tunnel status lists only the unheld tool processes that lw recorded, and close --orphans stops only them', async () => {
    const t = await testProject();
    const registry = new RunRegistry(t.configDir);
    const holder = { nonce: '', pid: DEAD_PID, start: 1, entry: entryPath(), checkout: t.root };
    const toolOf = (p: ChildProcess, extra: Record<string, unknown> = {}) => ({
      pid: p.pid!,
      start: processStart(p.pid!),
      argv: processArgs(p.pid!)!,
      driver: 'cloudflared',
      url: `https://${p.pid}.trycloudflare.com`,
      ...extra,
    });

    // The orphan: its holder ended without a teardown, the tool still runs.
    const orphan = await fakeTool();
    await registry.putTunnel({ ...holder, nonce: newNonce(), port: RECORD.orphan, tool: toolOf(orphan) });
    // A tool that this live process holds (lw tunnel open records it so).
    const held = await fakeTool();
    await new TunnelState(t.root, registry).add({ target: 'web', port: RECORD.held, url: 'https://held.test', driver: 'cloudflared', holder: 'tunnel' }, held.pid);
    // Forged tool records: another start time, another command line, a process that is not a tool.
    const otherStart = await fakeTool();
    await registry.putTunnel({ ...holder, nonce: newNonce(), port: RECORD.otherStart, tool: toolOf(otherStart, { start: processStart(otherStart.pid!)! + 1 }) });
    const otherArgs = await fakeTool();
    await registry.putTunnel({ ...holder, nonce: newNonce(), port: RECORD.otherArgs, tool: toolOf(otherArgs, { argv: ['sleep', '31'] }) });
    const victim = await bystander();
    await registry.putTunnel({ ...holder, nonce: newNonce(), port: RECORD.victim, tool: toolOf(victim, { argv: ['cloudflared', 'tunnel'] }) });

    expect(await command(t.ctx(), 'tunnel status').run([], {})).toBe(0);
    expect(t.lines.out.slice(-3)).toEqual([
      `web\t${RECORD.held}\thttps://held.test\tcloudflared\ttunnel pid ${process.pid}`,
      `orphan\t${RECORD.orphan}\thttps://${orphan.pid}.trycloudflare.com\tcloudflared\ttool pid ${orphan.pid}\t${t.root}`,
      '1 orphan tunnel process: lw tunnel close --orphans stops them',
    ]);

    expect(await command(t.ctx(), 'tunnel close').run(['web'], { orphans: true })).toBe(2);
    expect(await command(t.ctx(), 'tunnel close').run([], { orphans: true })).toBe(0);
    expect(t.lines.out.at(-1)).toBe(`stopped orphan cloudflared pid ${orphan.pid} https://${orphan.pid}.trycloudflare.com (${t.root} port ${RECORD.orphan})`);
    await until(() => (orphan.exitCode !== null || orphan.signalCode !== null ? true : undefined), 'the orphan to end');
    expect(orphan.signalCode).toBe('SIGTERM');
    for (const p of [held, otherStart, otherArgs, victim]) expect(alive(p.pid!)).toBe(true);
    expect(await registry.orphans()).toEqual([]);

    expect(await command(t.ctx(), 'tunnel close').run([], { orphans: true })).toBe(0);
    expect(t.lines.out.at(-1)).toBe('no orphan tunnel processes');
    await new TunnelState(t.root, registry).remove();
  });

  it('a held tunnel becomes an orphan when its holder ends, and the registry keeps it until the tool stops', async () => {
    const t = await testProject();
    const registry = new RunRegistry(t.configDir);
    const tool = await fakeTool();
    const entry = { nonce: newNonce(), pid: DEAD_PID, start: 1, entry: entryPath(), checkout: t.root, port: RECORD.ngrok };
    await registry.putTunnel({ ...entry, tool: { pid: tool.pid!, start: processStart(tool.pid!), argv: processArgs(tool.pid!)!, driver: 'ngrok', url: 'https://x.ngrok-free.app' } });
    // Another change of the registry drops ended holders, and keeps this one for its tool.
    await registry.put(runOf(t.root, process.pid));
    expect((await registry.orphans()).map((o) => o.port)).toEqual([RECORD.ngrok]);
    const kills: number[] = [];
    // The kill hook records the signal and does not send it: the tool then still runs after the wait.
    const code = await command(t.ctx({ kill: (pid) => kills.push(pid), stopWaitMs: 200 }), 'tunnel close').run([], { orphans: true });
    expect(kills).toEqual([-tool.pid!]);
    expect(code).toBe(1);
    expect(t.lines.err.at(-1)).toBe(`lw tunnel close: ngrok pid ${tool.pid} still runs 200 ms after SIGTERM`);
  });
});

describe('lw services', () => {
  it('runs docker compose through the runner of the context', async () => {
    const t = await testProject();
    const calls: string[][] = [];
    const ctx = t.ctx({
      compose: async (args, opts) => {
        calls.push(args);
        return { code: 0, stdout: opts.capture ? 'fixture-postgres-1 running\n' : '', stderr: '' };
      },
    });
    expect(await command(ctx, 'services up').run([], {})).toBe(0);
    expect(t.lines.out.at(-1)).toBe('services up: postgres on 127.0.0.1:5432');
    expect(await command(ctx, 'services status').run([], {})).toBe(0);
    expect(t.lines.out.at(-1)).toBe('fixture-postgres-1 running');
    expect(await command(ctx, 'services logs').run(['postgres'], { follow: true })).toBe(0);
    expect(await command(ctx, 'services down').run([], {})).toBe(0);
    expect(calls.map((a) => a.slice(4).join(' '))).toEqual(['up -d --wait postgres', 'ps --all postgres', 'logs --tail 200 --follow postgres', 'down']);
    expect(await command(ctx, 'services up').run(['mysql'], {})).toBe(1);
  });
});

describe('lw dev with the three', () => {
  const aborts: AbortController[] = [];
  afterEach(() => {
    for (const c of aborts.splice(0)) c.abort();
  });

  it('sets git config, polls on a Windows drive under WSL, and holds the sleep lock until the handover', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const git = { calls: [] as string[][] };
    const lock = fakeSpawner();
    const config = {
      dev: {
        project: 'fixture',
        envFiles: { local: 'fixture.env', named: 'fixture-{name}.env' },
        surfaces: { renter: { cmd: 'node surfaces/renter.mjs' } },
        git: { 'core.hooksPath': '.githooks' },
      },
    };
    const host: HostFacts = { ...WSL2, mounts: `C:\\134 ${t.root} 9p rw 0 0` };
    const run = runDev(
      t.ctx({
        config,
        host,
        rentPollMs: 20,
        sleepLock: lock.spawn,
        git: async (args) => {
          git.calls.push(args);
          return { code: args[2] === '--get' ? 1 : 0, stdout: '', stderr: '' };
        },
      }),
      { services: false },
    );
    const renter = await until(() => report<{ polling: string | null }>(t.out, 'renter'), 'the renter report');
    expect(renter.polling).toBe('1');
    expect(git.calls).toEqual([
      ['config', '--local', '--get', 'core.hooksPath'],
      ['config', '--local', 'core.hooksPath', '.githooks'],
      ['check-ignore', '-q', join('.lw', 'run', 'logs')],
    ]);
    await until(() => (lock.spawned.length === 1 ? true : undefined), 'the sleep lock');
    expect(lock.spawned[0]!.cmd).toBe('powershell.exe');
    await writeFile(join(t.out, 'handover'), '');
    await until(() => (lock.spawned[0]!.child.killed.length === 1 ? true : undefined), 'the lock release');
    t.controller.abort();
    expect(await run).toBe(0);
    expect(lock.spawned).toHaveLength(1);
    expect(t.lines.err).toEqual(
      expect.arrayContaining([
        'git config core.hooksPath set to .githooks',
        expect.stringMatching(/^warning: the checkout is on the Windows drive .* under WSL/),
        'sleep lock held: renter rents machines',
        'sleep lock released: no surface rents machines now',
      ]),
    );
  });
});

describe('lw dev with section apps', () => {
  // DATABASE_URL names app api, WEB_TITLE names one process of admin, API_SECRET has no apps list
  // and module queue declares it, SHARED_FLAG has no apps list and no module declares it.
  const ENV_TOML = [
    '[keys.DATABASE_URL]\ntype = "url"\nsecret = true\nblock = "Database"\napps = ["api"]\nsummary = "Postgres connection URL"\n',
    '[keys.API_SECRET]\ntype = "string"\nsecret = true\nblock = "Api"\nsummary = "A key of module queue"\n',
    '[keys.WEB_TITLE]\ntype = "string"\nsecret = false\nblock = "Web"\napps = ["admin.beat"]\nsummary = "A key of one process"\n',
    '[keys.SHARED_FLAG]\ntype = "bool"\nsecret = false\nblock = "Shared"\nsummary = "A key of no app"\n',
  ].join('\n');
  const config = {
    modules: { queue: {} },
    apps: {
      api: { runtime: 'node', path: 'surfaces', modules: [], processes: { serve: { command: 'node server.mjs', port: true } } },
      admin: { runtime: 'python', path: '.', modules: ['queue'], processes: { serve: { command: 'node surfaces/server.mjs', port: true }, beat: { command: 'node surfaces/server.mjs' } } },
    },
    dev: { project: 'fixture', envFiles: { local: 'fixture.env', named: 'fixture-{name}.env' } },
  };

  it('runs one surface per app process with its env slice, and gives node processes the forward targets', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    await writeFile(join(t.root, 'env.toml'), ENV_TOML);
    const queueEnv = join(t.root, 'queue.env.toml');
    await writeFile(queueEnv, '[keys.API_SECRET]\ntype = "string"\nsecret = true\nblock = "Api"\nsummary = "A key of module queue"\n');
    const ctx = t.ctx({ config, moduleEnv: async (m) => (m === 'queue' ? queueEnv : null) });
    const [apiPort, adminPort] = await freePorts(2);
    const run = runDev(ctx, { ports: { 'api.serve': apiPort!, 'admin.serve': adminPort! }, services: false });

    const api = await until(() => report<Report>(t.out, 'api.serve'), 'the api.serve report');
    const serve = await until(() => report<Report>(t.out, 'admin.serve'), 'the admin.serve report');
    const beat = await until(() => report<Report>(t.out, 'admin.beat'), 'the admin.beat report');
    expect([api.port, serve.port]).toEqual([apiPort, adminPort]);
    expect(api.has).toEqual({ DATABASE_URL: true, API_SECRET: false, WEB_TITLE: false, SHARED_FLAG: false, FOREIGN_EXPORT: false });
    expect(serve.has).toEqual({ DATABASE_URL: false, API_SECRET: true, WEB_TITLE: false, SHARED_FLAG: false, FOREIGN_EXPORT: false });
    expect(beat.has).toEqual({ DATABASE_URL: false, API_SECRET: true, WEB_TITLE: true, SHARED_FLAG: false, FOREIGN_EXPORT: false });
    expect(JSON.parse(api.forwardTargets!)).toEqual({ 'api.serve': `http://127.0.0.1:${apiPort}`, 'admin.serve': `http://127.0.0.1:${adminPort}` });
    expect([serve.forwardTargets, beat.forwardTargets]).toEqual([null, null]);
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('gives a process with its own modules list only the keys of those modules', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    await writeFile(join(t.root, 'env.toml'), ENV_TOML);
    const queueEnv = join(t.root, 'queue.env.toml');
    await writeFile(queueEnv, '[keys.API_SECRET]\ntype = "string"\nsecret = true\nblock = "Api"\nsummary = "A key of module queue"\n');
    const admin = { ...config.apps.admin, processes: { ...config.apps.admin.processes, beat: { ...config.apps.admin.processes.beat, modules: [] } } };
    const ctx = t.ctx({ config: { ...config, apps: { ...config.apps, admin } }, moduleEnv: async (m) => (m === 'queue' ? queueEnv : null) });
    const [apiPort, adminPort] = await freePorts(2);
    const run = runDev(ctx, { ports: { 'api.serve': apiPort!, 'admin.serve': adminPort! }, services: false });

    const serve = await until(() => report<Report>(t.out, 'admin.serve'), 'the admin.serve report');
    const beat = await until(() => report<Report>(t.out, 'admin.beat'), 'the admin.beat report');
    expect(serve.has).toEqual({ DATABASE_URL: false, API_SECRET: true, WEB_TITLE: false, SHARED_FLAG: false, FOREIGN_EXPORT: false });
    expect(beat.has).toEqual({ DATABASE_URL: false, API_SECRET: false, WEB_TITLE: true, SHARED_FLAG: false, FOREIGN_EXPORT: false });
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('gives a python app without a modules list no key of a TS-only module', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    await writeFile(join(t.root, 'env.toml'), ENV_TOML);
    // Module queue (ts and py) declares API_SECRET. Module telegram (ts only) declares SHARED_FLAG.
    const pkg = async (name: string, languages: string, key: string): Promise<void> => {
      const dir = join(t.root, 'node_modules', '@launchwrighthq', name);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'package.json'), '{}\n');
      await writeFile(join(dir, 'module.toml'), `name = "${name}"\nsummary = "A module"\nlanguages = ${languages}\n`);
      await writeFile(join(dir, 'env.toml'), `[keys.${key}]\ntype = "string"\nsecret = true\nblock = "Module"\nsummary = "A key of module ${name}"\n`);
    };
    await pkg('queue', '["ts", "py"]', 'API_SECRET');
    await pkg('telegram', '["ts"]', 'SHARED_FLAG');
    const ai = { modules: { queue: {}, telegram: {} }, apps: { ai: { runtime: 'python', path: '.', processes: { serve: { command: 'node surfaces/server.mjs', port: true } } } }, dev: config.dev };
    const [port] = await freePorts(1);
    const run = runDev(t.ctx({ config: ai }), { ports: { 'ai.serve': port! }, services: false });

    const serve = await until(() => report<Report>(t.out, 'ai.serve'), 'the ai.serve report');
    expect(serve.has).toEqual({ DATABASE_URL: false, API_SECRET: true, WEB_TITLE: false, SHARED_FLAG: false, FOREIGN_EXPORT: false });
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('runs an app process in its dev.processes cwd, and one without it in the app folder', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const apps = { jobs: { runtime: 'node', path: 'surfaces', modules: [], processes: { home: { command: 'node server.mjs' }, root: { command: 'node surfaces/server.mjs' } } } };
    const run = runDev(t.ctx({ config: { apps, dev: { ...config.dev, processes: { 'jobs.root': { cwd: '.' } } } } }), { services: false });
    const home = await until(() => report<Report>(t.out, 'jobs.home'), 'the jobs.home report');
    const root = await until(() => report<Report>(t.out, 'jobs.root'), 'the jobs.root report');
    expect([home.cwd, root.cwd]).toEqual([join(t.root, apps.jobs.path), t.root]);
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('runs only the processes of the app that --only names', async () => {
    const t = await testProject();
    await writeFile(join(t.root, 'env.toml'), ENV_TOML);
    expect(await command(t.ctx({ config }), 'dev').run([], { dryRun: true, only: 'admin', services: false })).toBe(0);
    const base = parseDevConfig({}).appPortBase;
    expect(t.lines.out.filter((l) => l.startsWith('surface '))).toEqual([
      `surface admin.serve (app admin, port ${base + 1}, tunnel never, env slice admin.serve): node surfaces/server.mjs`,
      'surface admin.beat (app admin, tunnel never, env slice admin.beat): node surfaces/server.mjs',
    ]);
  });
});

describe('lw dev with module processes and services of any image', () => {
  interface ModuleReport {
    port: number;
    has: Record<string, boolean>;
    mailUrl: string | null;
    config: string;
    configMode: number;
    configSections: string[];
    dbUrlSet: boolean;
  }
  const config = {
    modules: { echo: {}, base: { region: 'eu' }, queue: { lanes: { mail: ['mail.*'], video: ['video.*'] } } },
    dev: { project: 'fixture', envFiles: { local: 'fixture.env', named: 'fixture-{name}.env' } },
  };

  it('starts a module process with its env slice, a private config file and the env of a module service', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    await installModules(t.root, ['echo', 'base']);
    await appendFile(join(t.root, 'fixture.env'), 'ECHO_TOKEN=echo-test-token\nBASE_URL=http://127.0.0.1:9\nMAIL_PASSWORD=mail-test-pass\n');
    const composeCalls: string[][] = [];
    const ctx = t.ctx({
      config,
      compose: async (args) => {
        composeCalls.push(args);
        return { code: 0, stdout: '', stderr: '' };
      },
    });
    const [port] = await freePorts(1);
    const run = runDev(ctx, { ports: { 'echo.echo': port! } });

    const echo = await until(() => report<ModuleReport>(t.out, 'echo.echo'), 'the echo.echo report');
    const smtp = (await new PortRegistry(portsFile(t.configDir)).list()).find((l) => l.owner.endsWith('#service#mailpit.smtp'))?.port;
    expect(echo.port).toBe(port);
    expect(echo.has).toEqual({ ECHO_TOKEN: true, BASE_URL: true, API_SECRET: false, MAIL_URL: true });
    expect(echo.mailUrl).toBe(`smtp://127.0.0.1:${smtp}`);
    expect([echo.configMode, echo.configSections, echo.dbUrlSet]).toEqual([0o600, ['echo', 'base', 'stamp'], false]);
    expect(composeCalls.map((a) => [a[0], ...a.slice(2)])).toEqual([['--env-file', '-f', join(t.root, '.lw', 'compose.yml'), '-p', 'fixture', 'up', '-d', '--wait', 'mailpit']]);
    expect(t.lines.err.filter((l) => l.startsWith('dev.lane.'))).toEqual(['dev.lane.unconsumed: lane video has no consumer in this run']);
    t.controller.abort();
    expect(await run).toBe(0);
    await expect(stat(echo.config)).rejects.toThrow();
    const logged = [...t.lines.out, ...t.lines.err].join('\n');
    for (const secret of ['echo-test-token', 'mail-test-pass']) expect(logged).not.toContain(secret);
  });
});

describe('lw dev before, tunnels, counts and services', () => {
  const ENV_FILES = { local: 'fixture.env', named: 'fixture-{name}.env' };

  it('stops the run with dev.before.failed before any surface starts', async () => {
    const t = await testProject();
    const before = [
      { name: 'seed', cmd: 'echo seeded > "$LW_TEST_OUT/seed.txt"' },
      { name: 'check', cmd: 'exit 3' },
      { name: 'never', cmd: 'echo never > "$LW_TEST_OUT/never.txt"' },
    ];
    const config = { dev: { project: 'fixture', envFiles: ENV_FILES, before, surfaces: { api: { cmd: 'node surfaces/server.mjs', port: UNBOUND_PORT } } } };
    const err = await rejection(runDev(t.ctx({ config }), { services: false }));
    expect(err.code).toBe('dev.before.failed');
    expect(err.context).toMatchObject({ name: 'check', code: 3 });
    expect(await readdir(t.out)).toEqual(['seed.txt']);
    expect(await readRun(pidFile(t.root, 'local'))).toBeNull();
  });

  it('gives a dev.before command the variable of env.selector with the env name', async () => {
    const t = await testProject();
    const before = [
      { name: 'env', cmd: 'echo "$APP_ENV $LW_ENV" > "$LW_TEST_OUT/env.txt"' },
      { name: 'stop', cmd: 'exit 3' },
    ];
    const config = { env: { selector: 'APP_ENV' }, dev: { project: 'fixture', envFiles: ENV_FILES, before, surfaces: { api: { cmd: 'node surfaces/server.mjs', port: UNBOUND_PORT } } } };
    await rejection(runDev(t.ctx({ config }), { services: false }));
    expect(await readFile(join(t.out, 'env.txt'), 'utf8')).toBe('local local\n');
  });

  it('opens a dropped tunnel again and restarts the surfaces with the new URL', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const clock = fakeClock();
    const fake = new FakeTunnelDriver();
    const [apiPort, webPort] = await freePorts(2);
    const config = {
      dev: {
        project: 'fixture',
        envFiles: ENV_FILES,
        surfaces: { api: { cmd: 'node surfaces/server.mjs', port: apiPort }, web: { cmd: 'node surfaces/server.mjs', port: webPort, tunnel: 'always', tunnelDriver: 'drop' } },
      },
      tunnel: { default: 'fake' },
    };
    const tunnels = (driver?: string) => tunnelManager(config, driver, TUNNEL_MACHINE).extend('drop', () => fake);
    const run = runDev(t.ctx({ config, tunnels, clock }), { services: false });
    const web = await until(() => report<Report>(t.out, 'web'), 'the web report');
    await until(() => report<Report>(t.out, 'api'), 'the api report');
    expect(web.tunnelUrl).toBe(`https://fixture-web-${webPort}.tunnel.test`);
    await Promise.all([rm(join(t.out, 'web.json')), rm(join(t.out, 'api.json'))]);
    fake.drop(webPort!);
    const url = `https://fixture-web-${webPort}-1.tunnel.test`;
    const again = await driveUntil(clock, until(() => report<Report>(t.out, 'web'), 'the web report after the reopen'));
    expect(again.tunnelUrl).toBe(url);
    const api = await driveUntil(clock, until(() => report<Report>(t.out, 'api'), 'the api report after the reopen'));
    expect(api.tunnelUrls).toEqual({ LW_TUNNEL_URL_WEB: url });
    expect(t.lines.err).toEqual(expect.arrayContaining(['tunnel for web closed; opening it again in 1.0 s', `tunnel for web open again at ${url}`]));
    expect((await new TunnelState(t.root, new RunRegistry(t.configDir)).list()).map((x) => x.url)).toEqual([url]);
    t.controller.abort();
    expect(await driveUntil(clock, run)).toBe(0);
  });

  it('passes the tunnelInstance of each surface to open() on the first open and on a reopen', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const clock = fakeClock();
    const opens: Array<[number, TunnelOpenOptions | undefined]> = [];
    const fake = new (class extends FakeTunnelDriver {
      override open(port: number, opts?: TunnelOpenOptions): Promise<Tunnel> {
        opens.push([port, opts]);
        return super.open(port, opts);
      }
    })();
    const [tgPort, webPort] = await freePorts(2);
    const surface = (port: number | undefined, tunnelInstance: string) => ({ cmd: 'node surfaces/server.mjs', port, tunnel: 'always', tunnelDriver: 'record', tunnelInstance });
    const config = { dev: { project: 'fixture', envFiles: ENV_FILES, surfaces: { tg: surface(tgPort, 'fixture'), web: surface(webPort, 'fixture-web') } }, tunnel: { default: 'fake' } };
    const tunnels = (driver?: string) => tunnelManager(config, driver, TUNNEL_MACHINE).extend('record', () => fake);
    const run = runDev(t.ctx({ config, tunnels, clock }), { services: false });
    await until(() => report<Report>(t.out, 'web'), 'the web report');
    await rm(join(t.out, 'web.json'));
    fake.drop(webPort!);
    await driveUntil(clock, until(() => report<Report>(t.out, 'web'), 'the web report after the reopen'));
    expect(opens.map(([port, opts]) => [port, opts?.instance]).sort()).toEqual(
      [
        [tgPort, 'fixture'],
        [webPort, 'fixture-web'],
        [webPort, 'fixture-web'],
      ].sort(),
    );
    t.controller.abort();
    expect(await driveUntil(clock, run)).toBe(0);
  });

  it('starts count surfaces of a process, each with LW_REPLICA', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const count = 3;
    const config = { apps: { jobs: { runtime: 'python', path: '.', modules: [], processes: { worker: { command: 'node surfaces/server.mjs', count } } } }, dev: { project: 'fixture', envFiles: ENV_FILES } };
    const run = runDev(t.ctx({ config }), { services: false });
    const names = Array.from({ length: count }, (_, i) => `jobs.worker-${i + 1}`);
    const replicas: Array<string | null> = [];
    for (const name of names) replicas.push((await until(() => report<Report>(t.out, name), name)).replica);
    expect(replicas).toEqual(names.map((_, i) => String(i + 1)));
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('gives the configured service user and database, and .venv/bin first on PATH', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    await mkdir(join(t.root, '.venv', 'bin'), { recursive: true });
    const [apiPort] = await freePorts(1);
    const services = { postgres: { user: 'acme', database: 'acme_db' } };
    const config = { dev: { project: 'fixture', envFiles: ENV_FILES, services, surfaces: { api: { cmd: 'node surfaces/server.mjs', port: apiPort } } } };
    const run = runDev(t.ctx({ config }), {});
    const api = await until(() => report<Report>(t.out, 'api'), 'the api report');
    expect(api.postgres).toEqual(services.postgres);
    expect(api.pathHead).toBe(join(t.root, '.venv', 'bin'));
    const compose = await readFile(join(t.root, '.lw', 'compose.yml'), 'utf8');
    expect(compose).toContain(`      POSTGRES_USER: ${services.postgres.user}\n`);
    expect(compose).toContain(`      POSTGRES_DB: ${services.postgres.database}\n`);
    t.controller.abort();
    expect(await run).toBe(0);
  });
});
