import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { type Environment, FakeStep, type GitRunner, type LockHolder, LOCK_TIMEOUT_MS, type RunRecord, runEnvironment } from '../../../../src/index.mts';
import { gitRunStore, runRecordRef, runRef } from '../../../../src/drivers/run-store/git.mts';
import { runRunStoreContract } from '../../../../src/testing/index.mts';
import { FakeRemote } from '../../../support/fake-remote.mts';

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

describe('runRecordRef', () => {
  it('names the ref of one run below its environment', () => {
    expect(runRecordRef('staging', 'r-20261215-1012-a1b2')).toBe('refs/lw/deploy/staging/runs/r-20261215-1012-a1b2');
  });
});

describe('gitRunStore on a fake remote', () => {
  runRunStoreContract(() => gitRunStore(new FakeRemote().clone()), {
    unreachable: () => {
      const remote = new FakeRemote();
      remote.denyPush = 'fatal: unable to access the remote\n';
      return gitRunStore(remote.clone());
    },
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
    expect(err.code).toBe('deploy.run.store');
    expect(err.message).toContain('Permission to acme/app.git denied to bot.');
    expect(err.message).toContain('https://***@github.com/acme/app.git/');
    expect(err.message).not.toContain('ghs_sekret');
  });
});

describe('gitRunStore live records', () => {
  it('commits each write on the tip of the run ref and keeps the step logs', async () => {
    const w = world();
    const live = record('r-20261127-1012-a1b2', { result: 'running' });
    const ref = runRecordRef('production', live.run);
    await w.a.write('production', live);
    const first = w.remote.refs.get(ref);
    await w.a.writeLog('production', live.run, 'release', 'line 1\n');
    await w.a.write('production', { ...live, result: 'ok' });
    const tip = w.remote.refs.get(ref) as string;
    const parents = (sha: string): string[] => {
      const o = w.remote.objects.get(sha);
      return o?.type === 'commit' ? o.parents : [];
    };
    expect([parents(parents(tip)[0] as string), await w.b.stepLog('production', live.run, 'release'), (await w.b.runs('production', 1))[0]?.result]).toEqual([[first], 'line 1\n', 'ok']);
  });

  it('fails a write with deploy.run.store when the remote refuses the push', async () => {
    const w = world();
    w.remote.denyPush = 'remote: Permission to acme/app.git denied to bot.\n';
    await expect(w.a.write('production', record('r-1', { result: 'running' }))).rejects.toMatchObject({ code: 'deploy.run.store', context: { store: 'git', run: 'r-1' } });
  });

  it('reads the remote tip again after a push that reached origin but reported a failure', async () => {
    const w = world();
    let report: string | null = null;
    // A clone whose next push lands on origin and then exits 1, as a push whose answer is lost does.
    const git: GitRunner = {
      async git(argv, input) {
        const r = await w.laptop.git(argv, input);
        if (report === null || argv[0] !== 'push') return r;
        const stderr = report;
        report = null;
        return { code: 1, stdout: '', stderr };
      },
    };
    const store = gitRunStore(git);
    const live = record('r-20261127-1012-a1b2', { result: 'running' });
    await store.write('production', live);
    report = 'error: RPC failed; curl 92 HTTP/2 stream 0 was not closed cleanly\n';
    await expect(store.write('production', { ...live, heartbeatAt: '2026-11-27T10:12:30.000Z' })).rejects.toMatchObject({ code: 'deploy.run.store' });
    await store.write('production', { ...live, result: 'ok' });
    expect((await w.b.runs('production', 1))[0]?.result).toBe('ok');
  });

  it('reads the runs of an environment with one listing and one fetch', async () => {
    const w = world();
    const finished = record('r-20261127-1001-aaaa');
    await w.a.log.append('production', finished);
    await w.a.write('production', record('r-20261127-1002-aaaa', { result: 'running' }));
    const before = w.runner.calls.length;
    const runs = await w.b.runs('production', 10);
    // ls-remote and fetch each go to the remote, at about 2 s a call from a workstation.
    const remote = w.runner.calls.slice(before).filter((c) => /^(ls-remote|fetch) /.test(c));
    expect([runs.map((r) => r.run), remote.map((c) => c.split(' ')[0])]).toEqual([['r-20261127-1002-aaaa', 'r-20261127-1001-aaaa'], ['ls-remote', 'fetch']]);
  });

  it('deletes the old run refs in one push when it prunes', async () => {
    const w = world();
    for (const run of ['r-20261127-1001-aaaa', 'r-20261127-1002-aaaa', 'r-20261127-1003-aaaa']) await w.a.write('production', record(run, { result: 'running' }));
    const pushes = w.laptop.calls.filter((c) => c.startsWith('push')).length;
    expect(await w.a.prune('production', 1)).toEqual(['r-20261127-1002-aaaa', 'r-20261127-1001-aaaa']);
    expect([w.laptop.calls.filter((c) => c.startsWith('push')).length - pushes, [...w.remote.refs.keys()]]).toEqual([1, [runRecordRef('production', 'r-20261127-1003-aaaa')]]);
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
