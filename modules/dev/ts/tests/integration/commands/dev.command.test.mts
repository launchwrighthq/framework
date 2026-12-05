import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { devCommands, type DevContext, readRun, runDev } from '../../../src/index.mts';
import { pidFile } from '../../../src/services/runs.mts';
import { installModules } from '../../support/modules.mts';
import { freePorts } from '../../support/ports.mts';
import { alive, until } from '../../support/process.mts';
import { report, testProject } from '../../support/project.mts';

function dev(ctx: DevContext) {
  const spec = devCommands(async () => ctx).find((c) => c.name === 'dev');
  if (!spec) throw new Error('no command dev');
  return spec;
}

/** A project whose surface `status` has the name of the subcommand `lw dev status`. */
const SHADOWED = { dev: { surfaces: { status: { cmd: 'node status.mjs' }, api: { cmd: 'node api.mjs' } } } };

/** A project with the group `pair` of two surfaces and the group `tools` of an optional one. */
const GROUPED = {
  dev: {
    project: 'fixture',
    envFiles: { local: 'fixture.env', named: 'fixture-{name}.env' },
    surfaces: { api: { cmd: 'node api.mjs' }, web: { cmd: 'node web.mjs' }, bot: { cmd: 'node bot.mjs', optional: true } },
    groups: { pair: ['api', 'web'], tools: ['bot'] },
  },
};

/** The surface names of the lines of a dry run. */
function planned(out: string[]): string[] {
  return out.filter((l) => l.startsWith('surface ')).map((l) => l.split(/[ :]/)[1]!);
}

describe('lw dev', () => {
  it('starts the members of a group that lw dev names', async () => {
    const t = await testProject();
    expect(await dev(t.ctx({ config: GROUPED })).run(['pair'], { dryRun: true, services: false })).toBe(0);
    expect(planned(t.lines.out)).toEqual(GROUPED.dev.groups.pair);
  });

  it('runs the flags of dev.defaults in a plain lw dev', async () => {
    const t = await testProject();
    const env = 'staging';
    const config = { dev: { ...GROUPED.dev, defaults: { with: ['tools'], without: ['web'], env } } };
    await writeFile(join(t.root, GROUPED.dev.envFiles.named.replace('{name}', env)), '');
    expect(await dev(t.ctx({ config })).run([], { dryRun: true, services: false })).toBe(0);
    expect(t.lines.out[0]).toContain(`env ${env},`);
    expect(planned(t.lines.out)).toEqual(['api', 'bot']);
  });

  it('lets a flag of the command line replace its default list', async () => {
    const t = await testProject();
    const config = { dev: { ...GROUPED.dev, defaults: { with: ['tools'], without: ['web'] } } };
    expect(await dev(t.ctx({ config })).run([], { dryRun: true, services: false, without: 'api' })).toBe(0);
    expect(planned(t.lines.out)).toEqual(['web', 'bot']);
  });

  it('warns about a surface named like a subcommand and starts it through --only', async () => {
    const t = await testProject();
    expect(await dev(t.ctx({ config: SHADOWED })).run([], { only: 'status', dryRun: true, services: false })).toBe(0);
    expect(t.lines.err).toEqual(['lw dev: status is a surface, app or group and a subcommand; lw dev status runs the subcommand, lw dev --only status starts the surface']);
    expect(t.lines.out.filter((l) => l.startsWith('surface ')).map((l) => l.split(/[ :]/)[1])).toEqual(['status']);
  });

  it('takes dev.processes keys for a module process before the run starts', async () => {
    const t = await testProject();
    await installModules(t.root, ['gpu']);
    const [port] = await freePorts(1);
    const config = { modules: { gpu: {} }, dev: { ...GROUPED.dev, processes: { 'gpu.broker': { port } } } };
    expect(await dev(t.ctx({ config })).run([], { dryRun: true, services: false })).toBe(0);
    expect(t.lines.out).toContainEqual(expect.stringMatching(new RegExp(`^surface gpu\\.broker \\(module gpu, port ${port}\\b`)));
  });

  it('prints no warning when no surface has a subcommand name', async () => {
    const t = await testProject();
    expect(await dev(t.ctx({ config: { dev: { surfaces: { api: { cmd: 'node api.mjs' } } } } })).run([], { dryRun: true, services: false })).toBe(0);
    expect(t.lines.err).toEqual([]);
  });
});

const aborts: AbortController[] = [];
afterEach(() => {
  for (const c of aborts.splice(0)) c.abort();
});

/** The `lw dev restart` command with a fixed context. */
function restart(ctx: DevContext) {
  const spec = devCommands(async () => ctx).find((c) => c.name === 'dev restart');
  if (!spec) throw new Error('no command dev restart');
  return spec;
}

/**
 * A context whose SIGHUP reaches the run in this process: `kill` with SIGHUP calls the listener
 * that the run subscribed through `hangups`.
 */
function hangupContext(ctx: DevContext): DevContext {
  let listener: (() => void) | undefined;
  return {
    ...ctx,
    hangups: (fn) => {
      listener = fn;
      return () => {
        listener = undefined;
      };
    },
    kill: (_pid, sig) => {
      if (sig === 'SIGHUP') listener?.();
    },
  };
}

describe('lw dev restart', () => {
  it('restarts only the named surface of the running lw dev', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const ctx = hangupContext(t.ctx());
    const [apiPort, webPort] = await freePorts(2);
    const run = runDev(ctx, { ports: { api: apiPort!, web: webPort! }, services: false });
    const api = await until(() => report<{ pid: number }>(t.out, 'api'), 'the api report');
    const web = await until(() => report<{ pid: number }>(t.out, 'web'), 'the web report');
    await until(async () => ((await readRun(pidFile(t.root, 'local')))?.surfaces.every((s) => s.pid !== undefined) ? true : undefined), 'the surface pids');
    await rm(join(t.out, 'api.json'));
    expect(await restart(ctx).run(['api'], {})).toBe(0);
    expect(t.lines.out.at(-1)).toBe('restarted api');
    const again = await until(() => report<{ pid: number }>(t.out, 'api'), 'the api report after the restart');
    expect(again.pid).not.toBe(api.pid);
    expect(alive(web.pid)).toBe(true);
    expect(t.lines.err).toContain('restart requested: api');
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('restarts the members of a group of dev.groups', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const [apiPort, webPort] = await freePorts(2);
    const surfaces = { api: { cmd: 'node surfaces/server.mjs', port: apiPort! }, web: { cmd: 'node surfaces/server.mjs', port: webPort! } };
    const ctx = hangupContext(t.ctx({ config: { dev: { ...GROUPED.dev, surfaces, groups: { front: ['web'] } } } }));
    const run = runDev(ctx, { services: false });
    const api = await until(() => report<{ pid: number }>(t.out, 'api'), 'the api report');
    await until(() => report(t.out, 'web'), 'the web report');
    await until(async () => ((await readRun(pidFile(t.root, 'local')))?.surfaces.every((s) => s.pid !== undefined) ? true : undefined), 'the surface pids');
    expect(await restart(ctx).run(['front'], {})).toBe(0);
    expect(t.lines.out.at(-1)).toBe('restarted web');
    expect(alive(api.pid)).toBe(true);
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('refuses a name of no surface before it signals the run', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const signals: string[] = [];
    const ctx = { ...hangupContext(t.ctx()), kill: (_pid: number, sig: NodeJS.Signals) => void signals.push(sig) };
    const [apiPort, webPort] = await freePorts(2);
    const run = runDev(ctx, { ports: { api: apiPort!, web: webPort! }, services: false });
    await until(() => report(t.out, 'web'), 'the web report');
    expect(await restart(ctx).run(['nope'], {})).toBe(1);
    expect(t.lines.err.at(-1)).toBe('lw dev restart: dev.surface.unknown: Unknown surface nope. The run has: api, web.');
    expect(signals).toEqual([]);
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('stops the run on a SIGHUP without a restart or reload request', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    let hup: (() => void) | undefined;
    const hangups = (fn: () => void): (() => void) => {
      hup = fn;
      return () => undefined;
    };
    const ctx = { ...t.ctx(), hangups };
    const [apiPort, webPort] = await freePorts(2);
    const run = runDev(ctx, { ports: { api: apiPort!, web: webPort! }, services: false });
    const api = await until(() => report<{ pid: number }>(t.out, 'api'), 'the api report');
    hup?.();
    expect(await run).toBe(0);
    expect(t.lines.err).toContain('SIGHUP without a restart or reload request: stopping the run');
    expect(alive(api.pid)).toBe(false);
  });
});
