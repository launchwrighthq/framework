import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { type ComposeRunner, devCommands, type DevContext, type FleetRunner, loadProjectConfig, newNonce, parseDevConfig, type RunRecord, RunRegistry, runDev } from '../../../src/index.mts';
import { entryPath, processStart } from '../../../src/services/process.mts';
import { pidFile } from '../../../src/services/runs.mts';
import { driveUntil } from '../../support/clock.mts';
import { until } from '../../support/process.mts';
import { testProject } from '../../support/project.mts';

const aborts: AbortController[] = [];
afterEach(() => {
  for (const c of aborts.splice(0)) c.abort();
});

/** The `docker compose ps` table that the fake Compose gives. */
const PS_TABLE = 'NAME                 STATE\nfixture-postgres-1   running\n';

/** Answers `ps` with `PS_TABLE`, and records the words of each call after `-f <file> -p <project>`. */
function fakeCompose(calls: string[][]): ComposeRunner {
  return async (args) => {
    const words = args.slice(4);
    calls.push(words);
    return { code: 0, stdout: words[0] === 'ps' ? PS_TABLE : '', stderr: '' };
  };
}

function command(ctx: DevContext, name: string) {
  const spec = devCommands(async () => ctx).find((c) => c.name === name);
  if (!spec) throw new Error(`no command ${name}`);
  return spec;
}

/** Registers this test process as the live `lw dev` run of env `local` in `root`. */
async function liveRun(root: string, configDir: string): Promise<RunRecord> {
  const { surfaces } = parseDevConfig(await loadProjectConfig(root));
  const run: RunRecord = {
    pid: process.pid,
    start: processStart(process.pid),
    nonce: newNonce(),
    entry: entryPath(),
    project: 'fixture',
    commonDir: join(root, '.git'),
    checkout: root,
    env: 'local',
    startedAt: '2026-11-19T10:00:00.000Z',
    surfaces: [
      { name: 'api', port: surfaces.api!.port!, pid: 4242, restarts: 2 },
      { name: 'web', port: surfaces.web!.port!, pid: 4243, url: 'https://web.fake.test', restarts: 0 },
      { name: 'worker' },
    ],
  };
  await mkdir(join(root, '.lw', 'run'), { recursive: true });
  await writeFile(pidFile(root, 'local'), JSON.stringify(run));
  await new RunRegistry(configDir).put(run);
  return run;
}

/** Registers this test process as the live run of env `local` in `root`, with a fleet in `mode`. */
async function fleetRun(root: string, configDir: string, mode = 'rent'): Promise<RunRecord> {
  const run = await liveRun(root, configDir);
  const config = join(root, 'gpu.fleet.config.json');
  const hooks = [{ module: 'gpu', status: ['lw-fleet', '--config', config, 'status', '--json'], stop: ['lw-fleet', '--config', config, 'down'] }];
  const withFleet = { ...run, fleet: { mode, environment: 'dev-test-box', hooks } };
  await writeFile(pidFile(root, 'local'), JSON.stringify(withFleet));
  await new RunRegistry(configDir).put(withFleet);
  return withFleet;
}

describe('lw dev status', () => {
  it('prints each surface of the run with port, pid, restarts and URL, then the services', async () => {
    const t = await testProject();
    const run = await liveRun(t.root, t.configDir);
    const calls: string[][] = [];
    expect(await command(t.ctx({ compose: fakeCompose(calls) }), 'dev status').run([], {})).toBe(0);
    expect(t.lines.out).toEqual([
      `run fixture env local pid ${run.pid} since 2026-11-19T10:00:00.000Z`,
      'SURFACE\tPORT\tPID\tRESTARTS\tURL',
      `api\t${run.surfaces[0]!.port}\t4242\t2\t-`,
      `web\t${run.surfaces[1]!.port}\t4243\t0\thttps://web.fake.test`,
      'worker\t-\t-\t-\t-',
      'services',
      'NAME                 STATE',
      'fixture-postgres-1   running',
    ]);
    expect(calls).toEqual([['ps', '--all', 'postgres']]);
  });

  it('says that no run holds the env, and still prints the services', async () => {
    const t = await testProject();
    await liveRun(t.root, t.configDir);
    expect(await command(t.ctx({ compose: fakeCompose([]) }), 'dev status').run([], { env: 'staging' })).toBe(0);
    expect(t.lines.out).toEqual(['no lw dev run of env staging in this checkout', 'services', 'NAME                 STATE', 'fixture-postgres-1   running']);
  });

  it('prints the restart count that the run records for a crashing surface', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const config = { dev: { project: 'fixture', envFiles: { local: 'fixture.env', named: 'fixture-{name}.env' }, surfaces: { crashy: { cmd: 'CRASH_TIMES=2 node surfaces/crash.mjs' } } } };
    const run = runDev(t.ctx({ config }), { services: false, tunnel: 'none' });
    const restarts = (): Promise<number | undefined> => new RunRegistry(t.configDir).list().then((runs) => runs[0]?.surfaces.find((s) => s.name === 'crashy')?.restarts);
    await until(async () => ((await restarts()) === 2 ? true : undefined), 'two restarts in the run record');
    expect(await command(t.ctx({ config }), 'dev status').run([], {})).toBe(0);
    expect(t.lines.out).toEqual(expect.arrayContaining(['SURFACE\tPORT\tPID\tRESTARTS\tURL', expect.stringMatching(/^crashy\t-\t[0-9]+\t2\t-$/)]));
    t.controller.abort();
    expect(await run).toBe(0);
  });

  it('prints services none for a project without local services', async () => {
    const t = await testProject();
    expect(await command(t.ctx({ config: { dev: {} } }), 'dev status').run([], {})).toBe(0);
    expect(t.lines.out).toEqual(['no lw dev run in this checkout', 'services none']);
  });
});

describe('lw dev status with a fleet run', () => {
  const HOSTS = `${JSON.stringify({ hosts: [{ id: 'a1b2c3d4e5f6', pool: 'speech', shape: 'small', provider: 'runpod', state: 'running', code: null }], budget: 'USD 12 of 100' })}\n`;

  /** A fleet runner that answers the status hook with `HOSTS` and records each call. */
  function fakeFleet(calls: string[][]): FleetRunner {
    return async (args) => {
      calls.push(args);
      return { code: 0, stdout: HOSTS, stderr: '' };
    };
  }

  it('lists each fleet host of the run with its pool, provider and state', async () => {
    const t = await testProject();
    const run = await fleetRun(t.root, t.configDir);
    const calls: string[][] = [];
    expect(await command(t.ctx({ compose: fakeCompose([]), fleetRunner: fakeFleet(calls) }), 'dev status').run([], {})).toBe(0);
    expect(t.lines.out.slice(-3)).toEqual(['fleet rent environment dev-test-box', 'HOST\tPOOL\tPROVIDER\tSTATE', 'a1b2c3d4e5f6\tspeech\trunpod\trunning']);
    expect(calls).toEqual([run.fleet!.hooks![0]!.status]);
  });

  it('lists the fleet hosts under the run in lw dev ps', async () => {
    const t = await testProject();
    await fleetRun(t.root, t.configDir);
    expect(await command(t.ctx({ fleetRunner: fakeFleet([]) }), 'dev ps').run([], {})).toBe(0);
    expect(t.lines.out.at(-1)).toBe('fleet dev-test-box\ta1b2c3d4e5f6\tspeech\trunpod\trunning');
  });
});

describe('lw dev stop', () => {
  it('names the subcommand in its messages, and the old name keeps its own', async () => {
    const t = await testProject();
    expect(await command(t.ctx(), 'dev stop').run([], {})).toBe(0);
    expect(await command(t.ctx(), 'stop').run([], {})).toBe(0);
    expect(t.lines.err).toEqual(['lw dev stop: no lw dev run in this checkout', 'lw stop: no lw dev run in this checkout']);
  });

  // The run is this test process: the fake kill sends nothing, so the stop waits its whole time out.
  // The drive moves the clock 2 s per step, and the steps after the wait add at most 10 s.
  it.each([
    ['rent', 300_000],
    ['local', 300_000],
    ['serve', 30_000],
  ])('waits for a run in fleet mode %s up to %i ms', async (mode, waitMs) => {
    const t = await testProject();
    const clock = fakeClock();
    await fleetRun(t.root, t.configDir, mode);
    const begin = clock.now();
    const stopping = command(t.ctx({ clock, kill: () => undefined }), 'dev stop').run([], {});
    expect(await driveUntil(clock, stopping, 2000)).toBe(1);
    // No upper bound: driveUntil advances the fake clock in real-time steps until the promise
    // settles, so the overshoot depends on the host. The error line names the exact wait.
    expect(clock.now() - begin).toBeGreaterThan(waitMs);
    expect(t.lines.err.at(-1)).toMatch(new RegExp(`^lw dev stop: dev\\.run\\.stop\\.timeout: lw dev pid ${process.pid} still runs ${waitMs / 1000} s after SIGTERM\\.`));
  });
});
