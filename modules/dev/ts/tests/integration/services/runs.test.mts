import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkoutRuns, claimRun, newNonce, pidFile, readRun, releaseRun, runAlive, type RunRecord, RunRegistry } from '../../../src/index.mts';
import { entryPath, processStart } from '../../../src/services/process.mts';
import { alive, rejection, until } from '../../support/process.mts';
import { SURFACES, tempDir } from '../../support/project.mts';

const children: ChildProcess[] = [];
afterEach(() => {
  for (const c of children.splice(0)) if (c.exitCode === null) c.kill('SIGKILL');
});

function record(checkout: string, extra: Partial<RunRecord> = {}): RunRecord {
  return { pid: process.pid, start: processStart(process.pid), nonce: newNonce(), entry: entryPath(), project: 'p', commonDir: join(checkout, '.git'), checkout, env: 'local', startedAt: 'now', surfaces: [], ...extra };
}

/** A process that holds the pid file of an earlier run. With a registry, it is a registered run. */
async function holder(file: string, checkout: string, registry: RunRegistry | null, env: Record<string, string> = {}): Promise<ChildProcess> {
  await mkdir(dirname(file), { recursive: true });
  const nonce = newNonce();
  const script = join(SURFACES, 'holder.mjs');
  const child = spawn(process.execPath, [script, file, checkout, 'local', nonce], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  children.push(child);
  await once(child.stdout!, 'data');
  if (registry) await registry.put(record(checkout, { pid: child.pid!, start: processStart(child.pid!), nonce, entry: script }));
  return child;
}

/** A live process that is not lw: `sleep 30`. */
function bystander(): ChildProcess {
  const child = spawn('sleep', ['30'], { stdio: 'ignore' });
  children.push(child);
  return child;
}

function deadPid(): number {
  return Number(spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout);
}

describe('one run per checkout', () => {
  it('writes the pid file .lw/run/dev-<env>.pid and releases it', async () => {
    const root = await tempDir();
    const reg = new RunRegistry(await tempDir());
    const file = pidFile(root, 'local');
    expect(file).toBe(join(root, '.lw', 'run', 'dev-local.pid'));
    const rec = record(root);
    await claimRun(file, rec, reg);
    expect((await readRun(file))?.nonce).toBe(rec.nonce);
    expect((await checkoutRuns(root, reg)).map((r) => r.run.env)).toEqual(['local']);
    expect((await reg.list()).map((r) => r.nonce)).toEqual([rec.nonce]);
    await releaseRun(file, rec.nonce);
    expect(await readRun(file)).toBeNull();
  });

  it('refuses a second run while the first one runs', async () => {
    const root = await tempDir();
    const reg = new RunRegistry(await tempDir());
    const file = pidFile(root, 'local');
    await holder(file, root, reg);
    const rec = record(root);
    const err = await rejection(claimRun(file, rec, reg));
    expect(err.code).toBe('dev.run.exists');
    expect(err.message).toContain('--replace');
    expect((await reg.list()).map((r) => r.nonce)).not.toContain(rec.nonce);
  });

  it('takes over a stale pid file whose run ended', async () => {
    const root = await tempDir();
    const file = pidFile(root, 'local');
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(record(root, { pid: deadPid(), start: null })));
    await claimRun(file, record(root), new RunRegistry(await tempDir()));
    expect((await readRun(file))?.pid).toBe(process.pid);
  });

  it('treats a pid file that the registry does not hold as stale and never signals its pid', async () => {
    const root = await tempDir();
    const file = pidFile(root, 'local');
    const forged = await holder(file, root, null);
    const kills: number[] = [];
    await claimRun(file, record(root), new RunRegistry(await tempDir()), { replace: true, replaceWaitMs: 300, kill: (pid) => kills.push(pid) });
    expect(kills).toEqual([]);
    expect((await readRun(file))?.pid).toBe(process.pid);
    expect(alive(forged.pid!)).toBe(true);
  });

  it('treats a pid file whose nonce differs from the registry as stale', async () => {
    const root = await tempDir();
    const reg = new RunRegistry(await tempDir());
    const file = pidFile(root, 'local');
    const old = await holder(file, root, reg);
    const claimed = (await readRun(file))!;
    await writeFile(file, JSON.stringify({ ...claimed, nonce: newNonce() }));
    expect(await checkoutRuns(root, reg)).toEqual([]);
    const kills: number[] = [];
    await claimRun(file, record(root), reg, { replace: true, kill: (pid) => kills.push(pid) });
    expect(kills).toEqual([]);
    expect(alive(old.pid!)).toBe(true);
  });

  it('with --replace stops the earlier run with SIGTERM and takes its place', async () => {
    const root = await tempDir();
    const reg = new RunRegistry(await tempDir());
    const file = pidFile(root, 'local');
    const old = await holder(file, root, reg);
    const logs: string[] = [];
    await claimRun(file, record(root), reg, { replace: true, replaceWaitMs: 5000, log: (l) => logs.push(l) });
    await until(() => (old.exitCode === 0 ? true : undefined), 'the earlier run to exit');
    expect((await readRun(file))?.pid).toBe(process.pid);
    expect(logs[0]).toContain(`stopping lw dev pid ${old.pid}`);
  });

  it('with --replace never sends SIGKILL to an earlier run that does not stop', async () => {
    const root = await tempDir();
    const reg = new RunRegistry(await tempDir());
    const file = pidFile(root, 'local');
    const old = await holder(file, root, reg, { STUBBORN: '1' });
    const err = await rejection(claimRun(file, record(root), reg, { replace: true, replaceWaitMs: 300 }));
    expect(err.code).toBe('dev.run.stop.timeout');
    expect(alive(old.pid!)).toBe(true);
    expect((await readRun(file))?.pid).toBe(old.pid);
  });
});

describe('RunRegistry', () => {
  it('lists live runs, sorted, and drops runs that ended', async () => {
    const reg = new RunRegistry(await tempDir());
    await reg.put(record('/b', { project: 'beta' }));
    await reg.put(record('/a', { project: 'alpha', pid: deadPid(), start: null }));
    expect((await reg.list()).map((r) => r.project)).toEqual(['beta']);
    const staging = record('/b', { project: 'beta', env: 'staging' });
    await reg.put(staging);
    expect((await reg.list()).map((r) => r.env)).toEqual(['local', 'staging']);
    for (const r of await reg.list()) await reg.remove(r.nonce);
    expect(await reg.list()).toEqual([]);
  });

  it('keeps the registry private: folder 0700, file 0600', async () => {
    const dir = join(await tempDir(), 'launchwright');
    await new RunRegistry(dir).put(record('/a'));
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    expect((await stat(join(dir, 'runs.json'))).mode & 0o777).toBe(0o600);
  });

  it('treats a registered run with another start time as dead', async () => {
    const reg = new RunRegistry(await tempDir());
    const start = processStart(process.pid)!;
    expect(runAlive({ pid: process.pid, start, entry: entryPath() })).toBe(true);
    expect(runAlive({ pid: process.pid, start: start + 1, entry: entryPath() })).toBe(false);
    expect(runAlive({ pid: process.pid, start: null, entry: entryPath() })).toBe(false);
    await reg.put(record('/a', { start: start + 1 }));
    expect(await reg.list()).toEqual([]);
  });

  it('treats a registered pid whose command line is not lw as dead', async () => {
    const sleeper = bystander();
    await until(() => (processStart(sleeper.pid!) === null ? undefined : true), 'sleep to start');
    expect(runAlive({ pid: sleeper.pid!, start: processStart(sleeper.pid!), entry: entryPath() })).toBe(false);
  });
});
