import { readdir } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { devCommands, type DevContext, readRun, runDev } from '../../../src/index.mts';
import { pidFile } from '../../../src/services/runs.mts';
import { freePorts } from '../../support/ports.mts';
import { rejection, until } from '../../support/process.mts';
import { testProject } from '../../support/project.mts';
import { workerStarts } from '../../support/worker.mts';

/** App `jobs`: a worker that consumes lane mail, and an api with a port. */
const JOBS = {
  modules: {},
  apps: { jobs: { runtime: 'node', path: '.', modules: [], processes: { worker: { command: 'node surfaces/worker.mjs', lanes: ['mail'] }, api: { command: 'node surfaces/server.mjs', port: true } } } },
  dev: { project: 'fixture', envFiles: { local: 'fixture.env', named: 'fixture-{name}.env' } },
};

const aborts: AbortController[] = [];
afterEach(() => {
  for (const c of aborts.splice(0)) c.abort();
});

function command(ctx: DevContext, name: string) {
  const spec = devCommands(async () => ctx).find((c) => c.name === name);
  if (!spec) throw new Error(`no command ${name}`);
  return spec;
}

describe('runDev copies', () => {
  it('runs the copies of --scale with LW_REPLICA 1 to 3, each as its own surface', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const [port] = await freePorts(1);
    const run = runDev(t.ctx({ config: JOBS }), { scale: { 'jobs.worker': 3 }, ports: { 'jobs.api': port! }, services: false });
    const pids = [];
    for (const replica of [1, 2, 3]) pids.push((await until(() => workerStarts(t.out, `jobs.worker-${replica}`, replica), `copy ${replica}`))[0]!.pid);
    expect(new Set(pids).size).toBe(3);
    const record = await until(async () => {
      const r = await readRun(pidFile(t.root, 'local'));
      return r && r.surfaces.every((s) => s.pid !== undefined) ? r : undefined;
    }, 'the pid of each copy');
    expect(record.surfaces.map((s) => [s.name, s.port ?? null])).toEqual([
      ['jobs.worker-1', null],
      ['jobs.worker-2', null],
      ['jobs.worker-3', null],
      ['jobs.api', port],
    ]);
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('refuses a --scale name of no surface before anything starts', async () => {
    const t = await testProject();
    const err = await rejection(runDev(t.ctx({ config: JOBS }), { scale: { 'jobs.beat': 2 } }));
    expect(err.code).toBe('dev.replicas.unknown');
    expect(await readdir(t.out)).toEqual([]);
    expect(await readRun(pidFile(t.root, 'local'))).toBeNull();
  });

  it('gives each copy of a port surface its own port', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const run = runDev(t.ctx({ config: JOBS }), { scale: { 'jobs.api': 2 }, only: ['jobs.api'], services: false });
    const record = await until(async () => {
      const r = await readRun(pidFile(t.root, 'local'));
      return r && r.surfaces.every((s) => s.pid !== undefined) ? r : undefined;
    }, 'the pid of each copy');
    const ports = record.surfaces.map((s) => s.port);
    expect(record.surfaces.map((s) => s.name)).toEqual(['jobs.api-1', 'jobs.api-2']);
    expect(new Set(ports).size).toBe(2);
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('lists the copies of a surface in --dry-run', async () => {
    const t = await testProject();
    expect(await command(t.ctx({ config: JOBS }), 'dev').run([], { dryRun: true, scale: 'jobs=2', only: 'jobs.worker', services: false })).toBe(0);
    expect(t.lines.out.filter((l) => l.startsWith('surface '))).toEqual([
      'surface jobs.worker-1 (app jobs, copy 1, tunnel never, env slice jobs.worker): node surfaces/worker.mjs',
      'surface jobs.worker-2 (app jobs, copy 2, tunnel never, env slice jobs.worker): node surfaces/worker.mjs',
    ]);
  });
});
