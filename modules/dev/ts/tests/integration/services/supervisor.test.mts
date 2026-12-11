import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { StopStep } from '@launchwrighthq/tunnel';
import { type ProcessSpec, Supervisor } from '../../../src/index.mts';
import { type SurfaceHost, surfaceHost } from '../../../src/services/surface-host.mts';
import { driveUntil } from '../../support/clock.mts';
import { alive, until } from '../../support/process.mts';
import { report, SURFACES, tempDir } from '../../support/project.mts';
import { workerStarts } from '../../support/worker.mts';

const supervisors: Supervisor[] = [];
afterEach(async () => {
  await Promise.all(supervisors.splice(0).map((s) => s.stop()));
});

function make(opts: ConstructorParameters<typeof Supervisor>[0] = {}): { sup: Supervisor; log: string[]; lines: string[] } {
  const log: string[] = [];
  const lines: string[] = [];
  const sup = new Supervisor({ killAfterMs: 400, backoff: { initialMs: 50, maxMs: 200, resetAfterMs: 2000 }, log: (l) => log.push(l), out: (n, l) => lines.push(`[${n}] ${l}`), ...opts });
  supervisors.push(sup);
  return { sup, log, lines };
}

async function spec(name: string, script: string, env: Record<string, string> = {}, extra: Partial<ProcessSpec> = {}): Promise<ProcessSpec & { out: string }> {
  const out = await tempDir();
  return { name, cmd: `node ${join(SURFACES, script)}`, cwd: SURFACES, env: { PATH: process.env.PATH ?? '', LW_TEST_OUT: out, LW_SURFACE: name, ...env }, out, ...extra };
}

/** The number of starts that crash.mjs counted. */
async function starts(s: { name: string; out: string }): Promise<number> {
  const text = await readFile(join(s.out, `${s.name}.starts`), 'utf8').catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return '';
    throw cause;
  });
  return text.trim().split('\n').filter(Boolean).length;
}

describe('Supervisor', () => {
  it('restarts a crashing surface after waits that double up to the maximum', async () => {
    const clock = fakeClock();
    const s = await spec('crashy', 'crash.mjs');
    const { sup, log } = make({ clock });
    sup.start([s]);
    await until(() => (log.length === 1 ? true : undefined), 'the first exit');
    expect(log).toEqual(['crashy exited with code 3 after 0 ms; restart 1 in 50 ms']);
    await clock.advance(49);
    expect(await starts(s)).toBe(1);
    await clock.advance(1);
    await until(() => (log.length === 2 ? true : undefined), 'the second exit');
    await clock.advance(100);
    await until(() => (log.length === 3 ? true : undefined), 'the third exit');
    await clock.advance(200);
    await until(() => (log.length === 4 ? true : undefined), 'the fourth exit');
    expect(log.slice(1)).toEqual([
      'crashy exited with code 3 after 0 ms; restart 2 in 100 ms',
      'crashy exited with code 3 after 0 ms; restart 3 in 200 ms',
      'crashy exited with code 3 after 0 ms; restart 4 in 200 ms',
    ]);
    expect(await starts(s)).toBe(4);
    expect(sup.status()[0]).toMatchObject({ state: 'backoff', restarts: 4 });
    await sup.stop();
  });

  it('runs each surface in its own process group and stops the whole group', async () => {
    const s = await spec('family', 'stubborn.mjs', { CHILD: '1', EXIT_ON_TERM: '1' });
    const { sup } = make();
    sup.start([s]);
    const r = await until(() => report<{ pid: number; child: number }>(s.out, 'family'), 'the report');
    expect(alive(r.child)).toBe(true);
    await sup.stop();
    expect(await sup.done).toBe(0);
    await until(() => (alive(r.pid) || alive(r.child) ? undefined : true), 'the group to end');
  });

  it('sends SIGKILL after the drain timeout to a surface that ignores SIGTERM', async () => {
    const clock = fakeClock();
    const s = await spec('stubborn', 'stubborn.mjs');
    const { sup, log } = make({ clock });
    sup.start([s]);
    const r = await until(() => report<{ pid: number }>(s.out, 'stubborn'), 'the report');
    const stopping = sup.stop();
    await clock.advance(399);
    expect(alive(r.pid)).toBe(true);
    expect(log).toEqual([]);
    await driveUntil(clock, stopping);
    expect(alive(r.pid)).toBe(false);
    expect(log).toEqual(['stubborn still runs 400 ms after SIGTERM; sending SIGKILL']);
  });

  it('never sends SIGKILL to a surface that marks itself as renting', async () => {
    const clock = fakeClock();
    const markDir = await tempDir();
    const s = await spec('renter', 'stubborn.mjs', { RENT: '1' });
    const { sup, log } = make({ markDir, clock });
    sup.start([s]);
    const r = await until(() => report<{ pid: number }>(s.out, 'renter'), 'the report');
    expect(sup.isRenting('renter')).toBe(true);
    const stopping = sup.stop();
    await clock.advance(1200);
    expect(alive(r.pid)).toBe(true);
    expect(log).toEqual(['waiting for renter: it rents machines, so it is never killed']);
    // The rental ends: the mark goes, and the drain may now finish.
    await rm(join(markDir, 'renter.renting'));
    await driveUntil(clock, stopping);
    expect(alive(r.pid)).toBe(false);
  });

  it('never sends SIGKILL to a surface marked through markRenting', async () => {
    const clock = fakeClock();
    const s = await spec('renter2', 'stubborn.mjs');
    const { sup } = make({ clock });
    sup.start([s]);
    const r = await until(() => report<{ pid: number }>(s.out, 'renter2'), 'the report');
    sup.markRenting('renter2', true);
    const stopping = sup.stop();
    await clock.advance(800);
    expect(alive(r.pid)).toBe(true);
    sup.markRenting('renter2', false);
    await driveUntil(clock, stopping);
    expect(alive(r.pid)).toBe(false);
  });

  it('ends the run with the exit code of a foreground surface', async () => {
    const fg = await spec('api', 'crash.mjs', {}, { foreground: true });
    const bg = await spec('web', 'stubborn.mjs', { EXIT_ON_TERM: '1' });
    const { sup, log } = make();
    sup.start([fg, bg]);
    expect(await sup.done).toBe(3);
    expect(log).toContain('api exited with code 3; stopping the run');
    // The drain stopped the background surface too: done resolves after every exit event.
    expect(sup.status().map((s) => [s.name, s.state])).toEqual([
      ['api', 'stopped'],
      ['web', 'stopped'],
    ]);
  });

  it('restarts a surface with a new spec at once and counts no crash', async () => {
    const s = await spec('web', 'server.mjs', { WEB_TITLE: 'old' });
    const { sup, log } = make();
    sup.start([s]);
    const first = await until(() => report<{ pid: number; webTitle: string }>(s.out, 'web'), 'the first start');
    await rm(join(s.out, 'web.json'));
    expect(sup.restart({ ...s, env: { ...s.env, WEB_TITLE: 'new' } })).toBe(true);
    const second = await until(() => report<{ pid: number; webTitle: string }>(s.out, 'web'), 'the second start');
    expect(second.webTitle).toBe('new');
    expect(alive(first.pid)).toBe(false);
    expect(sup.status()).toEqual([{ name: 'web', state: 'running', pid: expect.any(Number) as unknown, restarts: 0 }]);
    expect(log).toContain('web restarts with the new env');
  });

  it('keeps a renting surface running on a restart', async () => {
    const s = await spec('gpu', 'server.mjs');
    const { sup } = make();
    sup.start([s]);
    const first = await until(() => report<{ pid: number }>(s.out, 'gpu'), 'the start');
    sup.markRenting('gpu', true);
    expect(sup.restart({ ...s, env: { ...s.env, WEB_TITLE: 'new' } })).toBe(false);
    expect(alive(first.pid)).toBe(true);
    sup.markRenting('gpu', false);
  });

  it('restarts a surface that ignores SIGTERM with SIGKILL after its stopTimeoutMs', async () => {
    const clock = fakeClock();
    const stopTimeoutMs = 300;
    const s = await spec('stuck', 'stubborn.mjs', {}, { stopTimeoutMs });
    const { sup, log } = make({ clock, killAfterMs: 5000 });
    sup.start([s]);
    const first = await until(() => report<{ pid: number }>(s.out, 'stuck'), 'the first start');
    await rm(join(s.out, 'stuck.json'));
    expect(sup.restart(s)).toBe(true);
    await clock.advance(stopTimeoutMs - 50);
    expect(alive(first.pid)).toBe(true);
    const second = await driveUntil(clock, until(() => report<{ pid: number }>(s.out, 'stuck'), 'the second start'));
    expect(second.pid).not.toBe(first.pid);
    expect(alive(first.pid)).toBe(false);
    expect(log).toEqual([`stuck still runs ${stopTimeoutMs} ms after SIGTERM; sending SIGKILL`, 'stuck restarts with the new env']);
    // The drain of the second start waits on the fake clock too: the run ends when the clock moves.
    await driveUntil(clock, sup.stop());
  });

  it('stops the run with dev.surface.crashloop when a surface crashes too often', async () => {
    const clock = fakeClock();
    const failFast = { crashes: 5, withinMs: 10_000 };
    const s = await spec('loop', 'crash.mjs');
    const { sup, log } = make({ clock, failFast });
    sup.start([s]);
    expect(await driveUntil(clock, sup.done)).toBe(1);
    expect(await starts(s)).toBe(failFast.crashes);
    expect(sup.failure).toMatchObject({ code: 'dev.surface.crashloop', context: { surface: 'loop', crashes: failFast.crashes } });
    expect(log.at(-1)).toBe('loop exited 5 times within 10.0 s; stopping the run');
  });

  it('prefixes surface output and passes the env it was given', async () => {
    const s = { name: 'echo', cmd: 'echo "hello $GREETING"', cwd: SURFACES, env: { PATH: process.env.PATH ?? '', GREETING: 'world' }, foreground: true };
    const { sup, lines } = make();
    sup.start([s]);
    expect(await sup.done).toBe(0);
    expect(lines).toContain('[echo] hello world');
  });

  it('holds a worker for a reload with no restart count, and starts it again on release', async () => {
    const s = await spec('jobs.worker', 'worker.mjs', { LW_REPLICA: '1' });
    const { sup, log } = make();
    sup.start([s]);
    const first = await until(() => workerStarts(s.out, s.name, 1), 'the first start');
    expect(await sup.hold(['jobs.worker'], 5000)).toEqual([]);
    expect(alive(first[0]!.pid)).toBe(false);
    expect(sup.status()).toEqual([{ name: 'jobs.worker', state: 'drained', restarts: 0 }]);
    sup.release(['jobs.worker']);
    const second = await until(async () => ((await workerStarts(s.out, s.name, 1))?.length === 2 ? await workerStarts(s.out, s.name, 1) : undefined), 'the start after the release');
    expect(second[1]!.pid).not.toBe(first[0]!.pid);
    expect(sup.status()[0]).toMatchObject({ state: 'running', restarts: 0 });
    // The shell may exec node, or end on the SIGTERM itself.
    expect(log).toEqual([expect.stringMatching(/^jobs\.worker ended with (code 0|signal SIGTERM) for the reload$/)]);
  });

  it('counts no held exit toward failFast', async () => {
    const s = await spec('jobs.worker', 'worker.mjs', { LW_REPLICA: '1' });
    const { sup } = make({ failFast: { crashes: 1, withinMs: 60_000 } });
    sup.start([s]);
    await until(() => workerStarts(s.out, s.name, 1), 'the first start');
    expect(await sup.hold(['jobs.worker'], 5000)).toEqual([]);
    sup.release(['jobs.worker']);
    await until(async () => ((await workerStarts(s.out, s.name, 1))?.length === 2 ? true : undefined), 'the start after the release');
    expect(sup.failure).toBeUndefined();
    expect(sup.status()[0]).toMatchObject({ state: 'running', restarts: 0 });
  });

  it('gives the held surfaces that still run after the wait', async () => {
    const s = await spec('jobs.worker', 'worker.mjs', { LW_REPLICA: '1' }, { cmd: `node ${join(SURFACES, 'worker.mjs')} --ignore-term` });
    const { sup } = make();
    sup.start([s]);
    const first = await until(() => workerStarts(s.out, s.name, 1), 'the first start');
    expect(await sup.hold(['jobs.worker'], 300)).toEqual(['jobs.worker']);
    sup.release(['jobs.worker']);
    expect(alive(first[0]!.pid)).toBe(true);
    // Without a crash count. A shell that ends on SIGTERM leaves node running, and the slot stays drained.
    expect(sup.status()[0]!.restarts).toBe(0);
  });

  it('restarts surfaces at once and waits for each new start', async () => {
    const s = await spec('web', 'server.mjs');
    const { sup } = make();
    sup.start([s]);
    const first = await until(() => report<{ pid: number }>(s.out, 'web'), 'the first start');
    await rm(join(s.out, 'web.json'));
    expect(await sup.restartAndWait([s], 5000)).toEqual([]);
    const second = await until(() => report<{ pid: number }>(s.out, 'web'), 'the second start');
    expect(second.pid).not.toBe(first.pid);
    expect(sup.status()[0]).toMatchObject({ state: 'running', restarts: 0 });
  });

  it('stops a surface on win32 with taskkill, then with taskkill /F after its stop timeout', async () => {
    const clock = fakeClock();
    const win = windowsHost();
    const s = await spec('stubborn-win', 'stubborn.mjs');
    const { sup, log } = make({ clock, host: win.host });
    sup.start([s]);
    await until(() => report<{ pid: number }>(s.out, 'stubborn-win'), 'the report');
    const root = sup.status()[0]!.pid!;
    const stopping = sup.stop();
    await clock.advance(399);
    expect(win.steps).toEqual([taskkill(root)]);
    await driveUntil(clock, stopping);
    expect({ steps: win.steps, log, alive: alive(root) }).toEqual({
      steps: [taskkill(root), taskkill(root, '/F')],
      log: ['stubborn-win still runs 400 ms after taskkill; sending taskkill /F'],
      alive: false,
    });
  });

  it('gives a renting surface on win32 no taskkill /F before the fleet stop ends', async () => {
    const clock = fakeClock();
    const win = windowsHost();
    const s = await spec('renter-win', 'stubborn.mjs');
    const { sup, log } = make({ clock, host: win.host });
    sup.start([s]);
    await until(() => report<{ pid: number }>(s.out, 'renter-win'), 'the report');
    const root = sup.status()[0]!.pid!;
    sup.markRenting('renter-win', true);
    const stopping = sup.stop();
    await clock.advance(1200);
    expect({ steps: win.steps, log, alive: alive(root) }).toEqual({
      steps: [taskkill(root)],
      log: ['waiting for renter-win: it rents machines, so it gets no taskkill /F before the fleet stop ends'],
      alive: true,
    });
    sup.fleetStopEnded();
    await driveUntil(clock, stopping);
    expect({ steps: win.steps, last: log.at(-1), alive: alive(root) }).toEqual({
      steps: [taskkill(root), taskkill(root, '/F')],
      last: 'renter-win still runs 400 ms after taskkill; sending taskkill /F',
      alive: false,
    });
  });
});

const taskkill = (pid: number, ...more: string[]): StopStep => ({ kind: 'run', file: 'taskkill', args: ['/PID', String(pid), '/T', ...more] });

/**
 * The surface host of win32 on this Linux machine: it records each stop step and runs the surface
 * with the Linux shell. The request without `/F` does nothing, as for a console program, and
 * `/F` ends the process group.
 */
function windowsHost(): { host: SurfaceHost; steps: StopStep[] } {
  const steps: StopStep[] = [];
  const linux = surfaceHost('linux');
  const host: SurfaceHost = {
    platform: 'win32',
    shell: linux.shell,
    alive: (pid) => linux.alive(pid),
    stop(step) {
      steps.push(step);
      if (step.kind === 'run' && step.args.includes('/F')) process.kill(-Number(step.args[1]), 'SIGKILL');
    },
  };
  return { host, steps };
}
