import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type FleetRunner, RunRegistry, type RunnerResult, runDev } from '../../../src/index.mts';
import { fakeSpawner } from '../../support/host.mts';
import { freePorts } from '../../support/ports.mts';
import { alive, until } from '../../support/process.mts';
import { installModules } from '../../support/modules.mts';
import { report, testProject } from '../../support/project.mts';

interface FleetReport {
  config: string;
  renting: boolean;
  gpu: {
    fleet: { environment: string; brokerUrl?: string };
    plan: { pools: Record<string, { min: number; max: number; warm: number }> };
  };
}

const POOLS = { speech: { shape: 'small', services: ['speech.transcribe'], max: 1 }, chat: { shape: 'small', services: ['chat.reply'], max: 2 } };
const GPU = { budget: { daily: { USD: 100 } }, plan: { shapes: { small: { vramGb: 24, suppliers: ['runpod'] } }, pools: POOLS } };
const CONFIG = { modules: { gpu: GPU }, dev: { project: 'fixture', envFiles: { local: 'fixture.env', named: 'fixture-{name}.env' } }, tunnel: { default: 'fake' } };
const DOWN_ERROR = 'lw-fleet: gpu.provider.unreachable: runpod did not answer';
const HOST_JSON = `${JSON.stringify({ hosts: [{ id: 'a1b2c3d4e5f6', pool: 'speech', shape: 'small', provider: 'runpod', state: 'running', code: null }], budget: 'USD 12 of 100' })}\n`;

/** A fleet runner that records each call and whether `gpu.control` had ended at that moment. */
function fakeFleet(out: string, answers: Record<string, RunnerResult> = {}) {
  const calls: Array<{ args: string[]; controlEnded: boolean }> = [];
  const runner: FleetRunner = async (args) => {
    calls.push({ args, controlEnded: existsSync(join(out, 'gpu.control.ended')) });
    return answers[args[3]!] ?? { code: 0, stdout: args[3] === 'down' ? '1 hosts released\n' : '', stderr: '' };
  };
  return { calls, runner, subcommands: () => calls.map((c) => c.args[3]) };
}

const aborts: AbortController[] = [];
afterEach(() => {
  for (const c of aborts.splice(0)) c.abort();
});

async function fleetProject() {
  const t = await testProject();
  aborts.push(t.controller);
  await installModules(t.root, ['gpu']);
  return t;
}

describe('lw dev with the GPU fleet', () => {
  it('gives the fleet processes the rent overrides and the tunnel URL of the broker', async () => {
    const t = await fleetProject();
    const fleet = fakeFleet(t.out);
    const [port] = await freePorts(1);
    const run = runDev(t.ctx({ config: CONFIG, fleetRunner: fleet.runner, sleepLock: fakeSpawner().spawn }), { rent: { speech: 2 }, ports: { 'gpu.broker': port! } });
    const control = await until(() => report<FleetReport>(t.out, 'gpu.control'), 'the gpu.control report');
    const url = (await new RunRegistry(t.configDir).list())[0]?.surfaces.find((s) => s.name === 'gpu.broker')?.url;
    expect(control.gpu.fleet).toEqual({ environment: 'dev-test-box', brokerUrl: url });
    expect(control.gpu.plan.pools).toEqual({ speech: { ...POOLS.speech, min: 2, max: 2, warm: 0 }, chat: { ...POOLS.chat, min: 0, max: 0, warm: 0 } });
    expect(control.renting).toBe(true);
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('releases the hosts after gpu.control ends and before the run exits', async () => {
    const t = await fleetProject();
    const fleet = fakeFleet(t.out);
    const [port] = await freePorts(1);
    const run = runDev(t.ctx({ config: CONFIG, fleetRunner: fleet.runner, sleepLock: fakeSpawner().spawn }), { rent: { speech: 1 }, ports: { 'gpu.broker': port! } });
    await until(() => report<FleetReport>(t.out, 'gpu.control'), 'the gpu.control report');
    t.controller.abort();
    expect(await run).toBe(0);
    expect(fleet.calls.map((c) => [c.args[3], c.controlEnded])).toEqual([['down', true]]);
    expect(fleet.calls[0]!.args.slice(0, 2)).toEqual(['lw-fleet', '--config']);
    expect(t.lines.err).toContain('fleet: 1 hosts released');
    expect(t.lines.err).toContainEqual(expect.stringMatching(/gpu\.control ended with .+ for the fleet release$/));
  });

  it('exits 1 and names each host whose release failed', async () => {
    const t = await fleetProject();
    const fleet = fakeFleet(t.out, { down: { code: 1, stdout: '', stderr: `${DOWN_ERROR}\n` }, status: { code: 0, stdout: HOST_JSON, stderr: '' } });
    const [port] = await freePorts(1);
    const run = runDev(t.ctx({ config: CONFIG, fleetRunner: fleet.runner, sleepLock: fakeSpawner().spawn }), { rent: { speech: 1 }, ports: { 'gpu.broker': port! } });
    await until(() => report<FleetReport>(t.out, 'gpu.control'), 'the gpu.control report');
    t.controller.abort();
    expect(await run).toBe(1);
    expect(t.lines.err).toContain(`fleet: release failed: host a1b2c3d4e5f6 provider runpod: ${DOWN_ERROR}`);
  });

  it('keeps the hosts when --replace takes the run over', async () => {
    const t = await fleetProject();
    const first = fakeFleet(t.out);
    const [port1, port2] = await freePorts(2);
    const run1 = runDev(t.ctx({ config: CONFIG, fleetRunner: first.runner, sleepLock: fakeSpawner().spawn }), { rent: { speech: 1 }, ports: { 'gpu.broker': port1! } });
    const firstControl = await until(() => report<FleetReport & { pid: number }>(t.out, 'gpu.control'), 'the first gpu.control report');
    const second = new AbortController();
    aborts.push(second);
    const next = fakeFleet(t.out);
    const ctx2 = { ...t.ctx({ config: CONFIG, fleetRunner: next.runner, sleepLock: fakeSpawner().spawn }), signal: second.signal, kill: () => t.controller.abort() };
    const run2 = runDev(ctx2, { rent: { speech: 1 }, ports: { 'gpu.broker': port2! }, replace: true });
    expect(await run1).toBe(0);
    expect(first.subcommands()).toEqual([]);
    expect(t.lines.err).toContain('fleet: a new run took over; the hosts of dev-test-box stay');
    await until(async () => ((await report<{ pid: number }>(t.out, 'gpu.control'))?.pid === firstControl.pid ? undefined : true), 'the gpu.control of the second run');
    second.abort();
    expect(await run2).toBe(0);
    expect(next.subcommands()).toEqual(['down']);
  });

  it('serves the fleet without a rent and releases nothing on a stop', async () => {
    const t = await fleetProject();
    const fleet = fakeFleet(t.out);
    const lock = fakeSpawner();
    const [port] = await freePorts(1);
    const run = runDev(t.ctx({ config: CONFIG, fleetRunner: fleet.runner, sleepLock: lock.spawn, rentPollMs: 20 }), { ports: { 'gpu.broker': port! } });
    const broker = await until(() => report<FleetReport>(t.out, 'gpu.broker'), 'the gpu.broker report');
    const control = await until(() => report<FleetReport>(t.out, 'gpu.control'), 'the gpu.control report');
    expect(broker.gpu.fleet).toEqual({ environment: 'dev-test-box', brokerUrl: `http://127.0.0.1:${port}` });
    // A run rents nothing: every pool of the control has min 0 and max 0, and the control writes no rent mark.
    const idle = { speech: { ...POOLS.speech, min: 0, max: 0, warm: 0 }, chat: { ...POOLS.chat, min: 0, max: 0, warm: 0 } };
    expect(broker.gpu.plan.pools).toEqual(idle);
    expect(control.gpu.plan.pools).toEqual(idle);
    expect(control.renting).toBe(false);
    expect(existsSync(join(t.root, '.lw', 'run', 'rent-local', 'gpu.control.renting'))).toBe(false);
    t.controller.abort();
    expect(await run).toBe(0);
    expect(fleet.subcommands()).toEqual([]);
    expect(lock.spawned).toEqual([]);
  });

  it('never sends SIGKILL to gpu.control and keeps the sleep lock while it holds a rented host', async () => {
    const t = await fleetProject();
    const fleet = fakeFleet(t.out);
    const lock = fakeSpawner();
    const [port] = await freePorts(1);
    // The control ignores SIGTERM until the file release appears. The control stop waits 100 ms and the drain 500 ms.
    const env = { PATH: process.env.PATH, LW_TEST_OUT: t.out, LW_TEST_HOLD_TERM: '1' };
    const run = runDev(t.ctx({ config: CONFIG, env, fleetRunner: fleet.runner, sleepLock: lock.spawn, rentPollMs: 20, controlStopMs: 100 }), { rent: { speech: 1 }, ports: { 'gpu.broker': port! } });
    const control = await until(() => report<FleetReport & { pid: number }>(t.out, 'gpu.control'), 'the gpu.control report');
    expect(control.renting).toBe(true);
    await until(() => (lock.spawned.length === 1 ? true : undefined), 'the sleep lock');
    t.controller.abort();
    await until(() => (t.lines.err.includes('waiting for gpu.control: it rents machines, so it is never killed') ? true : undefined), 'the drain past its SIGKILL delay');
    expect(alive(control.pid)).toBe(true);
    expect(lock.spawned[0]!.child.killed).toEqual([]);
    expect(t.lines.err.filter((l) => l.includes('SIGKILL'))).toEqual([]);
    expect(t.lines.err).toContain('fleet: gpu.control still runs 0.1 s after SIGTERM; the release starts anyway');
    await writeFile(join(t.out, 'release'), '');
    expect(await run).toBe(0);
    expect(fleet.subcommands()).toEqual(['down']);
    expect(lock.spawned[0]!.child.killed).toEqual(['SIGTERM']);
    expect(lock.spawned).toHaveLength(1);
  });
});
