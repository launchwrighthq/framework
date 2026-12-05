import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { devCommands, type DevContext, runDev } from '../../../src/index.mts';
import { freePorts } from '../../support/ports.mts';
import { alive, until } from '../../support/process.mts';
import { report, testProject } from '../../support/project.mts';
import { hangups, workerStarts } from '../../support/worker.mts';

/** App `jobs`: a worker that consumes lane mail, and an api with a port and a tunnel of the fake driver. */
function jobs(worker = 'node surfaces/worker.mjs') {
  return {
    modules: {},
    apps: { jobs: { runtime: 'node', path: '.', modules: [], processes: { worker: { command: worker, lanes: ['mail'] }, api: { command: 'node surfaces/server.mjs', port: true } } } },
    dev: { project: 'fixture', envFiles: { local: 'fixture.env', named: 'fixture-{name}.env' }, processes: { 'jobs.api': { tunnel: 'always' } } },
    tunnel: { default: 'fake' },
  };
}

interface ApiReport {
  pid: number;
  port: number;
  tunnelUrl: string | null;
}

const aborts: AbortController[] = [];
afterEach(() => {
  for (const c of aborts.splice(0)) c.abort();
});

function command(ctx: DevContext, name: string) {
  const spec = devCommands(async () => ctx).find((c) => c.name === name);
  if (!spec) throw new Error(`no command ${name}`);
  return spec;
}

/** A run of `config` whose SIGHUP comes from `lw dev reload` through the `kill` of the context. */
async function started(config: Record<string, unknown>) {
  const t = await testProject();
  aborts.push(t.controller);
  const hup = hangups();
  const ctx = t.ctx({ config, hangups: hup.listen, kill: (_pid, sig) => (sig === 'SIGHUP' ? hup.fire() : t.controller.abort()) });
  const [port] = await freePorts(1);
  const run = runDev(ctx, { ports: { 'jobs.api': port! }, services: false });
  const api = await until(() => report<ApiReport>(t.out, 'jobs.api'), 'the api report');
  const worker = await until(() => workerStarts(t.out, 'jobs.worker'), 'the worker start');
  await rm(join(t.out, 'jobs.api.json'));
  return { t, ctx, hup, run, api, worker: worker[0]! };
}

describe('reloadRun', () => {
  it('drains the worker and restarts every surface on the new code with the same port and tunnel URL', async () => {
    const { t, ctx, run, api } = await started(jobs());
    await writeFile(join(t.root, 'surfaces', 'worker-code.txt'), 'v2\n');
    expect(await command(ctx, 'dev reload').run([], { timeout: '10' })).toBe(0);
    const starts = await until(async () => ((await workerStarts(t.out, 'jobs.worker'))?.length === 2 ? await workerStarts(t.out, 'jobs.worker') : undefined), 'the second worker start');
    expect(starts.map((s) => s.code)).toEqual(['v1', 'v2']);
    const after = await until(() => report<ApiReport>(t.out, 'jobs.api'), 'the api report after the reload');
    expect(after.pid).not.toBe(api.pid);
    expect([after.port, after.tunnelUrl]).toEqual([api.port, api.tunnelUrl]);
    expect(t.lines.out.filter((l) => l.startsWith('reload'))).toEqual([
      expect.stringMatching(/^reloading fixture local pid \d+$/),
      'reload: draining jobs.worker',
      'reload: applying migrations',
      'reload: restarting jobs.worker, jobs.api',
      'reload: the run serves again',
    ]);
    // A reload is no crash: no backoff wait.
    expect(t.lines.err.filter((l) => / restart \d+ in /.test(l))).toEqual([]);
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('exits 1 after the timeout when a worker ignores SIGTERM, and the run keeps its surfaces', async () => {
    const { t, ctx, run, worker } = await started(jobs('node surfaces/worker.mjs --ignore-term'));
    expect(await command(ctx, 'dev reload').run([], { timeout: '1' })).toBe(1);
    expect(t.lines.out).toContain('reload: jobs.worker still runs 1 s after SIGTERM; the drained workers start again, and the run keeps its surfaces');
    expect(alive(worker.pid)).toBe(true);
    expect(await report(t.out, 'jobs.api')).toBeUndefined();
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('stops the run on a SIGHUP without a restart or reload request', async () => {
    const { t, hup, run } = await started(jobs());
    hup.fire();
    expect(await run).toBe(0);
    expect(t.lines.err).toContain('SIGHUP without a restart or reload request: stopping the run');
  });

  it('refuses a bad --timeout and says when no run holds the checkout', async () => {
    const t = await testProject();
    expect(await command(t.ctx(), 'dev reload').run([], { timeout: 'soon' })).toBe(1);
    expect(await command(t.ctx(), 'dev reload').run([], {})).toBe(1);
    expect(t.lines.err).toEqual(['lw dev reload: dev.option.count: --timeout must be a whole number of 1 or more, not "soon".', 'lw dev reload: no lw dev run in this checkout']);
  });
});
