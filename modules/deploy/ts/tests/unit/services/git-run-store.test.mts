import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { type Environment, FakeStep, type LockHolder, LOCK_TIMEOUT_MS, type RunRecord, runEnvironment } from '../../../src/index.mts';
import { gitRunStore, runRef } from '../../../src/services/git-run-store.mts';
import { FakeRemote } from '../../support/fake-remote.mts';

const SHA = 'a'.repeat(40);
const LOCK = 'refs/lw/deploy/production/lock';
const LOG = 'refs/lw/deploy/production/log';
const HOLDER: LockHolder = { run: 'r-20261127-1012-a1b2', host: 'laptop', commit: SHA, startedAt: '2026-11-27T10:12:00.000Z' };

function record(run: string, over: Partial<RunRecord> = {}): RunRecord {
  return { run, environment: 'production', commit: SHA, host: 'ci', result: 'ok', apply: true, startedAt: '2026-11-27T10:12:00.000Z', steps: [], releases: { web: `rel-${run}` }, ...over };
}

/** One origin and two clones of it: a laptop and a CI runner. */
function world() {
  const remote = new FakeRemote();
  const laptop = remote.clone();
  const runner = remote.clone();
  return { remote, laptop, runner, a: gitRunStore(laptop), b: gitRunStore(runner) };
}

const rejection = (p: Promise<unknown>): Promise<unknown> =>
  p.then(
    () => undefined,
    (e: unknown) => e,
  );

describe('runRef', () => {
  it('names the lock and log refs of an environment', () => {
    expect([runRef('staging', 'lock'), runRef('staging', 'log')]).toEqual(['refs/lw/deploy/staging/lock', 'refs/lw/deploy/staging/log']);
  });
});

describe('gitRunStore lock', () => {
  it('pushes a lock commit that names the run, host, commit and start time', async () => {
    const w = world();
    await w.a.lock.acquire('production', HOLDER);
    expect(w.laptop.calls).toContain(`push --quiet origin ${w.remote.refs.get(LOCK)}:${LOCK}`);
    expect(await w.b.lock.break('production', 0, new Date('2026-11-27T10:12:00.000Z'))).toEqual(HOLDER);
  });

  it('refuses a second run and names the holder and its start time', async () => {
    const w = world();
    await w.a.lock.acquire('production', HOLDER);
    const err = await rejection(w.b.lock.acquire('production', { ...HOLDER, run: 'r-20261127-1013-c3d4', host: 'ci' }));
    expect(err).toMatchObject({ code: 'deploy.run.locked', context: { environment: 'production', ...HOLDER } });
    expect((err as Error).message).toBe('environment production is locked by run r-20261127-1012-a1b2 on laptop since 2026-11-27T10:12:00.000Z. Wait for it, or pass --break-lock when it is stale.');
  });

  it('deletes the lock on release by its own run only', async () => {
    const w = world();
    await w.a.lock.acquire('production', HOLDER);
    await w.b.lock.release('production', 'r-other');
    expect(w.remote.refs.has(LOCK)).toBe(true);
    await w.b.lock.release('production', HOLDER.run);
    expect(w.remote.refs.has(LOCK)).toBe(false);
  });

  it('lets a new run take the lock after a release', async () => {
    const w = world();
    await w.a.lock.acquire('production', HOLDER);
    await w.a.lock.release('production', HOLDER.run);
    await w.b.lock.acquire('production', { ...HOLDER, run: 'r-next' });
    expect(await w.a.lock.break('production', 0, new Date(HOLDER.startedAt))).toMatchObject({ run: 'r-next' });
  });

  it('breaks a lock older than the lock timeout and returns its holder', async () => {
    const w = world();
    await w.a.lock.acquire('production', HOLDER);
    const later = new Date(Date.parse(HOLDER.startedAt) + LOCK_TIMEOUT_MS);
    expect(await w.b.lock.break('production', LOCK_TIMEOUT_MS, later)).toEqual(HOLDER);
    expect(w.remote.refs.has(LOCK)).toBe(false);
  });

  it('refuses to break a lock younger than the lock timeout', async () => {
    const w = world();
    await w.a.lock.acquire('production', HOLDER);
    const soon = new Date(Date.parse(HOLDER.startedAt) + LOCK_TIMEOUT_MS - 1);
    expect(await rejection(w.b.lock.break('production', LOCK_TIMEOUT_MS, soon))).toMatchObject({ code: 'deploy.run.lock-young', context: { run: HOLDER.run } });
    expect(w.remote.refs.has(LOCK)).toBe(true);
  });

  it('breaks nothing and returns null when no lock exists', async () => {
    expect(await world().a.lock.break('production', LOCK_TIMEOUT_MS, new Date(HOLDER.startedAt))).toBeNull();
  });

  it('refuses with the push reason and no credential when origin denies the push', async () => {
    const w = world();
    w.remote.denyPush = "remote: Permission to acme/app.git denied to bot.\nfatal: unable to access 'https://x-access-token:ghs_sekret@github.com/acme/app.git/': The requested URL returned error: 403\n";
    const err = (await rejection(w.a.lock.acquire('production', HOLDER))) as Error & { code: string };
    expect(err.code).toBe('deploy.run.origin');
    expect(err.message).toContain('Permission to acme/app.git denied to bot.');
    expect(err.message).toContain('https://***@github.com/acme/app.git/');
    expect(err.message).not.toContain('ghs_sekret');
  });
});

describe('gitRunStore log', () => {
  it('appends each record to the log ref and reads them oldest first', async () => {
    const w = world();
    await w.a.log.append('production', record('r-1'));
    await w.b.log.append('production', record('r-2', { result: 'failed' }));
    expect((await w.a.log.read('production')).map((r) => [r.run, r.result])).toEqual([
      ['r-1', 'ok'],
      ['r-2', 'failed'],
    ]);
  });

  it('reads no record from an environment without a log ref', async () => {
    expect(await world().a.log.read('staging')).toEqual([]);
  });

  it('appends again after a fetch when another run appended first', async () => {
    const w = world();
    let raced = false;
    w.remote.beforePush = async (ref) => {
      if (ref !== LOG || raced) return;
      raced = true;
      await w.b.log.append('production', record('r-other'));
    };
    await w.a.log.append('production', record('r-mine'));
    expect((await w.b.log.read('production')).map((r) => r.run)).toEqual(['r-other', 'r-mine']);
    expect(w.laptop.calls.filter((c) => c.startsWith('push')).length).toBe(2);
  });

  it('fails the append with the reason when origin refuses a push that no race explains', async () => {
    const w = world();
    w.remote.denyPush = 'remote: Permission to acme/app.git denied to bot.\n';
    const err = await rejection(w.a.log.append('production', record('r-1')));
    expect(err).toMatchObject({ code: 'deploy.run.log', message: 'cannot append run r-1 to refs/lw/deploy/production/log on origin: remote: Permission to acme/app.git denied to bot.' });
    expect(w.laptop.calls.filter((c) => c.startsWith('push')).length).toBe(1);
  });
});

describe('gitRunStore in a run', () => {
  const environment: Environment = { name: 'production', branch: 'main', runner: 'github', targets: ['web'], steps: [{ kind: 'fake', name: 'release', settings: {} }] };

  it('removes the lock and logs the record after a failed step', async () => {
    const w = world();
    const outcome = await runEnvironment({
      environment,
      buildStep: () => new FakeStep({ fail: 'apply' }),
      keys: { values: {}, operatorKeys: [] },
      apply: true,
      commit: SHA,
      host: 'laptop',
      ci: false,
      root: '/srv/project',
      runId: HOLDER.run,
      clock: fakeClock(HOLDER.startedAt),
      store: w.a,
      out: () => undefined,
      err: () => undefined,
    });
    expect(outcome.code).toBe(1);
    expect(w.remote.refs.has(LOCK)).toBe(false);
    expect((await w.b.log.read('production')).map((r) => [r.run, r.result])).toEqual([[HOLDER.run, 'failed']]);
  });
});
