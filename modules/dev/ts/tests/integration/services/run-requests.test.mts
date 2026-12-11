import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { devCommands, type DevContext, newNonce, readRun, releaseRun, requestReload, type RunRecord, RunRegistry, runDev, stopRun, takeReloadRequest, writeReloadResult } from '../../../src/index.mts';
import { REQUEST_POLL_MS } from '../../../src/config.mts';
import { entryPath, processStart } from '../../../src/services/process.mts';
import { requestDir, type RunRequest, watchRunRequests } from '../../../src/services/run-requests.mts';
import { pidFile } from '../../../src/services/runs.mts';
import { driveUntil } from '../../support/clock.mts';
import { WIN32 } from '../../support/host.mts';
import { freePorts } from '../../support/ports.mts';
import { until } from '../../support/process.mts';
import { report, testProject } from '../../support/project.mts';
import { hangups } from '../../support/worker.mts';

const aborts: AbortController[] = [];
const watches: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of aborts.splice(0)) c.abort();
  await Promise.all(watches.splice(0).map((stop) => stop()));
});

/** Windows sends no signal to a run, so a call fails the command and lands in `sent`. */
function noSignal() {
  const sent: string[] = [];
  return {
    sent,
    kill(pid: number, sig: NodeJS.Signals): void {
      sent.push(`${sig} to ${pid}`);
      throw new Error(`${sig} was sent to pid ${pid}`);
    },
  };
}

/** Resolves when a request file is in the request folder of `configDir`. */
async function requestWritten(configDir: string): Promise<void> {
  await until(async () => {
    const names = await readdir(requestDir(configDir)).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code === 'ENOENT') return [];
      throw cause;
    });
    return names.some((n) => !n.endsWith('.tmp')) ? true : undefined;
  }, 'the request file');
}

/** Registers this test process as the live `lw dev` run of env `local` in `root`. */
async function liveRun(root: string, configDir: string): Promise<RunRecord> {
  const run: RunRecord = { pid: process.pid, start: processStart(process.pid), nonce: newNonce(), entry: entryPath(), project: 'fixture', commonDir: join(root, '.git'), checkout: root, env: 'local', startedAt: '2026-11-19T10:00:00.000Z', surfaces: [] };
  await mkdir(join(root, '.lw', 'run'), { recursive: true });
  await writeFile(pidFile(root, 'local'), JSON.stringify(run));
  await new RunRegistry(configDir).put(run);
  return run;
}

describe('watchRunRequests', () => {
  it('gives the run a stop of win32 at the poll time, with no signal', async () => {
    const t = await testProject();
    const clock = fakeClock();
    const run = await liveRun(t.root, t.configDir);
    const seen: RunRequest[] = [];
    // The run side: a stop releases the pid file, as the teardown of a run does last.
    watches.push(
      watchRunRequests({
        platform: 'win32',
        configDir: t.configDir,
        nonce: run.nonce,
        pollMs: REQUEST_POLL_MS,
        clock,
        on: (request) => {
          seen.push(request);
          void releaseRun(pidFile(t.root, 'local'), run.nonce);
        },
      }),
    );
    const signal = noSignal();
    const stopping = stopRun(run, new RunRegistry(t.configDir), { platform: 'win32', kill: signal.kill, clock, waitMs: 30_000 });
    await requestWritten(t.configDir);
    await clock.advance(REQUEST_POLL_MS - 1);
    expect(seen).toEqual([]);
    await clock.advance(1);
    await until(() => (seen.length > 0 ? true : undefined), 'the run to take the request');
    await driveUntil(clock, stopping);
    expect({ seen, sent: signal.sent }).toEqual({ seen: ['stop'], sent: [] });
  });

  it('gives the run a reload of win32 at the poll time, with no signal', async () => {
    const t = await testProject();
    const clock = fakeClock();
    const run = await liveRun(t.root, t.configDir);
    const seen: RunRequest[] = [];
    // The run side: a hangup takes the reload request and answers it.
    const answer = async (): Promise<void> => {
      const request = await takeReloadRequest(t.configDir, run.nonce);
      if (request !== null) await writeReloadResult(t.configDir, run.nonce, { id: request.id, ok: true, lines: ['reload: the run serves again'] });
    };
    watches.push(
      watchRunRequests({
        platform: 'win32',
        configDir: t.configDir,
        nonce: run.nonce,
        pollMs: REQUEST_POLL_MS,
        clock,
        on: (request) => {
          seen.push(request);
          void answer();
        },
      }),
    );
    const signal = noSignal();
    const reloading = requestReload(run, new RunRegistry(t.configDir), { configDir: t.configDir, timeoutMs: 10_000, platform: 'win32', kill: signal.kill, clock });
    await requestWritten(t.configDir);
    await clock.advance(REQUEST_POLL_MS - 1);
    expect(seen).toEqual([]);
    await clock.advance(1);
    await until(() => (seen.length > 0 ? true : undefined), 'the run to take the request');
    const result = await driveUntil(clock, reloading);
    expect({ seen, sent: signal.sent, ok: result.ok, lines: result.lines }).toEqual({ seen: ['hangup'], sent: [], ok: true, lines: ['reload: the run serves again'] });
  });
});

function command(ctx: DevContext, name: string) {
  const spec = devCommands(async () => ctx).find((c) => c.name === name);
  if (!spec) throw new Error(`no command ${name}`);
  return spec;
}

describe('lw dev stop and reload on win32', () => {
  it('reach a real run through request files, with no signal', async () => {
    const t = await testProject();
    aborts.push(t.controller);
    const hup = hangups();
    const [apiPort, webPort] = await freePorts(2);
    const run = runDev(t.ctx({ hangups: hup.listen }), { ports: { api: apiPort!, web: webPort! }, services: false });
    await until(() => report(t.out, 'api'), 'the api report');
    const record = await until(async () => (await readRun(pidFile(t.root, 'local'))) ?? undefined, 'the pid file');
    // The poll of the run: a hangup request stands for SIGHUP, and a stop request for SIGTERM.
    watches.push(
      watchRunRequests({
        platform: 'win32',
        configDir: t.configDir,
        nonce: record.nonce,
        pollMs: 50,
        on: (request) => (request === 'stop' ? t.controller.abort() : hup.fire()),
      }),
    );
    const signal = noSignal();
    const ctx = t.ctx({ host: WIN32, kill: signal.kill });
    expect(await command(ctx, 'dev reload').run([], { timeout: '10' })).toBe(0);
    expect(t.lines.out.at(-1)).toBe('reload: the run serves again');
    expect(await command(ctx, 'dev stop').run([], {})).toBe(0);
    expect(await run).toBe(0);
    expect({ sent: signal.sent, last: t.lines.out.at(-1) }).toEqual({ sent: [], last: `stopped fixture local pid ${process.pid}` });
  });
});
