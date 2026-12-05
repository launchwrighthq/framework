import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runDev } from '../../../src/index.mts';
import { brokerSurface, type FleetHook, fleetLine, fleetProcesses, ownsFleet, prepareFleet, runHooks, usesFleet, withFleet } from '../../../src/services/fleet.mts';
import type { ModuleProcess } from '../../../src/services/module-processes.mts';
import { parseDevConfig } from '../../../src/services/project.mts';
import { TWO_GPUS } from '../../support/host.mts';
import { installModules } from '../../support/modules.mts';
import { testProject } from '../../support/project.mts';

const POOLS = { speech: { shape: 'small', services: ['speech.transcribe'], max: 1 } };
const GPU = { budget: { daily: { USD: 100 } }, plan: { shapes: { small: { vramGb: 24 } }, pools: POOLS } };
const DEV = { project: 'fixture', envFiles: { local: 'fixture.env', named: 'fixture-{name}.env' } };
const CONFIG = { modules: { gpu: GPU }, dev: DEV };
const FLEET = parseDevConfig({}).fleet;
/** The fleet hook of the fixture module gpu, with the planner of the gpu package. */
const GPU_HOOK: FleetHook = { module: 'gpu', status: 'lw-fleet --config {config} status --json', stop: 'lw-fleet --config {config} down', drain: 'control', planner: '@launchwrighthq/gpu/dev-fleet' };

describe('prepareFleet', () => {
  it('reads the environment of this machine and the pools to rent', async () => {
    const t = await testProject();
    const f = await prepareFleet(t.ctx(), CONFIG, FLEET, { rent: { speech: 2 } }, false, [GPU_HOOK]);
    expect([f.mode, f.environment, f.rent, f.noLocalHost]).toEqual(['rent', 'dev-test-box', { speech: 2 }, 'nvidia-smi failed: spawn nvidia-smi ENOENT']);
  });

  it('gives local mode the host of this machine', async () => {
    const t = await testProject();
    const f = await prepareFleet(t.ctx({ gpuProbe: TWO_GPUS }), CONFIG, FLEET, { fleet: 'local' }, false, [GPU_HOOK]);
    expect(f.localHost).toEqual({ name: 'test-box', vramGb: 25, gpuCount: 2, gpuName: 'NVIDIA A10' });
  });

  it('turns serve mode off on a shared database', async () => {
    const t = await testProject();
    const f = await prepareFleet(t.ctx(), CONFIG, FLEET, {}, true, [GPU_HOOK]);
    expect([f.mode, f.shared, fleetLine(f)]).toEqual(['off', true, 'fleet off (the database is shared: no fleet process)']);
  });

  it.each([
    ['dev.fleet.shared', { fleet: 'local' as const }, true, CONFIG],
    ['dev.fleet.shared', { rent: { speech: 1 } }, true, CONFIG],
    ['gpu.fleet.budget', { rent: { speech: 1 } }, false, { modules: { gpu: { plan: GPU.plan } } }],
    ['dev.fleet.pool', { rent: { vision: 1 } }, false, CONFIG],
    ['dev.fleet.gpu', { fleet: 'local' as const }, false, CONFIG],
  ])('refuses the run with %s before anything starts', async (code, opts, remote, config) => {
    const t = await testProject();
    await expect(prepareFleet(t.ctx(), config, FLEET, opts, remote, [GPU_HOOK])).rejects.toMatchObject({ code });
  });
});

describe('fleetLine', () => {
  it('names the mode, the environment, the rents and the local host', async () => {
    const t = await testProject();
    const f = await prepareFleet(t.ctx({ gpuProbe: TWO_GPUS }), CONFIG, FLEET, { rent: { speech: 1 } }, false, [GPU_HOOK]);
    expect(fleetLine(f)).toBe('fleet rent (environment dev-test-box, rent speech=1, local host test-box (2x NVIDIA A10, 25 GB))');
  });
});

describe('withFleet', () => {
  it('writes the section of the planner of the run beside the other sections', async () => {
    const t = await testProject();
    const f = await prepareFleet(t.ctx(), CONFIG, FLEET, {}, false, [GPU_HOOK]);
    const out = withFleet({ gpu: GPU, queue: { lanes: {} } }, f, 'http://127.0.0.1:4104', {});
    expect(out.queue).toEqual({ lanes: {} });
    expect((out.gpu as { fleet: unknown }).fleet).toEqual({ environment: 'dev-test-box', brokerUrl: 'http://127.0.0.1:4104' });
  });
});

describe('brokerSurface', () => {
  it('names the broker process of the planner, and none without a planner', async () => {
    const t = await testProject();
    const planned = await prepareFleet(t.ctx(), CONFIG, FLEET, {}, false, [GPU_HOOK]);
    const plain = await prepareFleet(t.ctx(), CONFIG, FLEET, {}, false, [RENDER_HOOK]);
    expect([brokerSurface(planned), brokerSurface(plain)]).toEqual(['gpu.broker', undefined]);
  });
});

/** A fleet hook of a module other than gpu, so the hook code names no module. */
const RENDER_HOOK: FleetHook = { module: 'render', status: 'lw-render --config {config} hosts --json', stop: 'lw-render --config {config} release', drain: 'control' };

function moduleProcess(module: string, name: string, requires: string[] = []): ModuleProcess {
  return { module, name, surface: `${module}.${name}`, config: { runtime: 'python', command: `lw-${module}`, port: false, tunnel: 'never', when: 'always', optional: false, worker: false }, tunnel: 'never', requires };
}

describe('fleet hooks', () => {
  it('gives the fleet section to the processes of a hook module and of each module that requires it', async () => {
    const t = await testProject();
    const f = await prepareFleet(t.ctx(), CONFIG, FLEET, {}, false, [RENDER_HOOK]);
    const own = moduleProcess('render', 'control');
    const user = moduleProcess('studio', 'worker', ['render']);
    const other = moduleProcess('mail', 'worker');
    expect([own, user, other].map((p) => [usesFleet(p, f), ownsFleet(p, f)])).toEqual([
      [true, true],
      [true, false],
      [false, false],
    ]);
    expect(fleetProcesses([user, own, other], f)).toEqual({ render: own });
  });

  it('records the status and stop argv of each hook with the config file of its module', async () => {
    const t = await testProject();
    const f = await prepareFleet(t.ctx(), CONFIG, FLEET, {}, false, [RENDER_HOOK]);
    expect(runHooks(f, { render: '/run/render.fleet.config.json' })).toEqual([
      { module: 'render', status: ['lw-render', '--config', '/run/render.fleet.config.json', 'hosts', '--json'], stop: ['lw-render', '--config', '/run/render.fleet.config.json', 'release'] },
    ]);
  });

  it('gives no process the fleet section when the fleet is off', async () => {
    const t = await testProject();
    const f = await prepareFleet(t.ctx(), CONFIG, FLEET, { fleet: 'off' }, false, [RENDER_HOOK]);
    expect([usesFleet(moduleProcess('render', 'control'), f), fleetProcesses([moduleProcess('render', 'control')], f)]).toEqual([false, {}]);
  });
});

describe('lw dev with the fleet', () => {
  it('lists the fleet processes and the fleet line in the dry run of serve mode', async () => {
    const t = await testProject();
    await installModules(t.root, ['gpu']);
    expect(await runDev(t.ctx({ config: CONFIG }), { dryRun: true })).toBe(0);
    expect(t.lines.out.slice(-3)).toEqual([
      `surface gpu.broker (module gpu, port ${parseDevConfig({}).appPortBase}, tunnel never): node surfaces/fleet.mjs --config {config}`,
      'surface gpu.control (module gpu, tunnel never): node surfaces/fleet.mjs --config {config}',
      'fleet serve (environment dev-test-box)',
    ]);
  });

  it('refuses a rent before any service starts', async () => {
    const t = await testProject();
    await installModules(t.root, ['gpu']);
    await appendFile(join(t.root, 'fixture.env'), 'REMOTE_DB=true\nDATABASE_URL=postgres://u:p@db.example.com/app\n');
    const composeCalls: string[][] = [];
    const ctx = t.ctx({ config: { ...CONFIG, db: {}, dev: { ...DEV, services: { postgres: {} } } }, compose: async (args) => (composeCalls.push(args), { code: 0, stdout: '', stderr: '' }) });
    await expect(runDev(ctx, { rent: { speech: 1 } })).rejects.toMatchObject({ code: 'dev.fleet.shared' });
    expect(composeCalls).toEqual([]);
  });
});
