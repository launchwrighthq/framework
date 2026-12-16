import { moduleFixture } from '@launchwrighthq/kernel';
import { type ContractCase, defineContract, runContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { RUN_STORE_SPEC_VERSION, type RunStore } from '../drivers/run-store/contract.mts';
import { type LockHolder, runId, type RunRecord } from '../services/run-record.mts';

export interface RunStoreContractOptions {
  /** A store of the same driver that cannot reach its backend, such as a remote or a folder that does not exist. */
  unreachable: () => RunStore | Promise<RunStore>;
}

const ENV = 'production';
const SHA = 'a'.repeat(40);
const START = Date.parse('2026-12-15T10:00:00.000Z');

/** A record of run `n`: run n starts n minutes after the first, so its run id sorts after run n - 1. */
function makeRun(n: number, over: Partial<RunRecord> = {}): RunRecord {
  const at = new Date(START + n * 60_000);
  return {
    run: runId(at, 'c0de'),
    environment: ENV,
    commit: SHA,
    host: 'laptop',
    result: 'ok',
    apply: true,
    startedAt: at.toISOString(),
    steps: [{ name: 'release', kind: 'release', state: 'changed', ms: 1200 }],
    releases: { web: `rel-${n}` },
    ...over,
  };
}

function holder(n: number): LockHolder {
  const r = makeRun(n);
  return { run: r.run, host: r.host, commit: r.commit, startedAt: r.startedAt };
}

const ids = (records: readonly RunRecord[]): string[] => records.map((r) => r.run);

/** The cases of the keys and the lock. */
function lockCases(opts: RunStoreContractOptions): ContractCase<RunStore>[] {
  return [
    {
      name: 'requires names each key in upper snake case',
      run(d) {
        expect(d.requires().every((k) => /^[A-Z][A-Z0-9_]*$/.test(k))).toBe(true);
      },
    },
    {
      name: 'a second acquire fails with deploy.run.locked and names the holder',
      async run(d) {
        await d.lock.acquire(ENV, holder(1));
        await expect(d.lock.acquire(ENV, holder(2))).rejects.toMatchObject({ code: 'deploy.run.locked', context: { environment: ENV, ...holder(1) } });
      },
    },
    {
      name: 'release drops only the lock of its own run',
      async run(d) {
        await d.lock.acquire(ENV, holder(1));
        await d.lock.release(ENV, holder(3).run);
        await expect(d.lock.acquire(ENV, holder(2))).rejects.toMatchObject({ code: 'deploy.run.locked' });
        await d.lock.release(ENV, holder(1).run);
        await d.lock.acquire(ENV, holder(2));
        expect(await d.lock.break(ENV, 0, new Date(holder(2).startedAt))).toEqual(holder(2));
      },
    },
    {
      name: 'break drops an old lock and refuses a young one',
      async run(d) {
        const held = holder(1);
        await d.lock.acquire(ENV, held);
        const at = (ms: number): Date => new Date(Date.parse(held.startedAt) + ms);
        await expect(d.lock.break(ENV, 60_000, at(59_999))).rejects.toMatchObject({ code: 'deploy.run.lock-young', context: { run: held.run } });
        expect(await d.lock.break(ENV, 60_000, at(60_000))).toEqual(held);
        expect(await d.lock.break(ENV, 60_000, at(60_000))).toBeNull();
      },
    },
    {
      name: 'an unreachable store refuses the lock with deploy.run.store',
      async run() {
        const store = await opts.unreachable();
        await expect(store.lock.acquire(ENV, holder(1))).rejects.toMatchObject({ code: 'deploy.run.store', context: { store: store.name } });
      },
    },
  ];
}

/** The cases of the log, the live records and their order. */
function recordCases(): ContractCase<RunStore>[] {
  return [
    {
      name: 'append then read gives the records oldest first',
      async run(d) {
        await d.log.append(ENV, makeRun(1));
        await d.log.append(ENV, makeRun(2, { result: 'failed' }));
        expect([await d.log.read(ENV), await d.log.read('staging')]).toEqual([[makeRun(1), makeRun(2, { result: 'failed' })], []]);
      },
    },
    {
      name: 'write replaces the live record of its run',
      async run(d) {
        const first = makeRun(1, { result: 'running', steps: [{ name: 'release', kind: 'release', state: 'queued', ms: 0 }] });
        const second = makeRun(1, { result: 'running', heartbeatAt: makeRun(2).startedAt, steps: [{ name: 'release', kind: 'release', state: 'running', ms: 0 }] });
        await d.write(ENV, first);
        await d.write(ENV, second);
        expect(await d.runs(ENV, 10)).toEqual([second]);
      },
    },
    {
      name: 'runs lists live and logged runs newest first up to the limit',
      async run(d) {
        await d.write(ENV, makeRun(1, { result: 'running' }));
        await d.log.append(ENV, makeRun(2));
        await d.write(ENV, makeRun(3, { result: 'running' }));
        expect([ids(await d.runs(ENV, 10)), ids(await d.runs(ENV, 2)), await d.runs('staging', 10)]).toEqual([ids([makeRun(3), makeRun(2), makeRun(1)]), ids([makeRun(3), makeRun(2)]), []]);
      },
    },
    {
      name: 'the logged record of a run replaces its live record',
      async run(d) {
        await d.write(ENV, makeRun(1, { result: 'running' }));
        await d.log.append(ENV, makeRun(1, { finishedAt: makeRun(2).startedAt }));
        expect(await d.runs(ENV, 10)).toEqual([makeRun(1, { finishedAt: makeRun(2).startedAt })]);
      },
    },
  ];
}

/** The cases of the step logs, the keep limit, the environments and the names. */
function stepLogCases(): ContractCase<RunStore>[] {
  return [
    {
      name: 'writeLog replaces the step log and keeps the other steps and the record',
      async run(d) {
        const run = makeRun(1, { result: 'running' });
        await d.write(ENV, run);
        await d.writeLog(ENV, run.run, 'images', 'build web\n');
        await d.writeLog(ENV, run.run, 'migrate', 'apply 0042\n');
        await d.writeLog(ENV, run.run, 'images', 'build web\nreuse api\n');
        await d.write(ENV, { ...run, heartbeatAt: makeRun(2).startedAt });
        expect([await d.stepLog(ENV, run.run, 'images'), await d.stepLog(ENV, run.run, 'migrate'), await d.runs(ENV, 1)]).toEqual([
          'build web\nreuse api\n',
          'apply 0042\n',
          [{ ...run, heartbeatAt: makeRun(2).startedAt }],
        ]);
      },
    },
    {
      name: 'stepLog of a missing run or step is null',
      async run(d) {
        const run = makeRun(1, { result: 'running' });
        await d.write(ENV, run);
        expect([await d.stepLog(ENV, run.run, 'images'), await d.stepLog(ENV, makeRun(2).run, 'images')]).toEqual([null, null]);
      },
    },
    {
      name: 'prune keeps the newest runs and the log keeps every final record',
      async run(d) {
        for (const n of [1, 2, 3, 4]) {
          await d.write(ENV, makeRun(n));
          await d.writeLog(ENV, makeRun(n).run, 'release', `run ${n}\n`);
        }
        await d.log.append(ENV, makeRun(1));
        expect(await d.prune(ENV, 2)).toEqual(ids([makeRun(2), makeRun(1)]));
        expect([ids(await d.runs(ENV, 10)), await d.stepLog(ENV, makeRun(1).run, 'release'), await d.stepLog(ENV, makeRun(3).run, 'release')]).toEqual([
          ids([makeRun(4), makeRun(3), makeRun(1)]),
          null,
          'run 3\n',
        ]);
        expect(await d.prune(ENV, 2)).toEqual([]);
      },
    },
    {
      name: 'environments lists each environment with a record',
      async run(d) {
        await d.write('staging', makeRun(1, { environment: 'staging' }));
        await d.log.append(ENV, makeRun(2));
        await d.lock.acquire('preview', holder(3));
        expect(await d.environments()).toEqual([ENV, 'staging']);
      },
    },
    {
      name: 'a record keeps every field through write, append and runs',
      async run(d) {
        const full = makeRun(1, {
          result: 'failed',
          heartbeatAt: makeRun(2).startedAt,
          finishedAt: makeRun(3).startedAt,
          ci: { provider: 'github', runId: '1234567890', url: 'https://github.com/acme/app/actions/runs/1234567890' },
          steps: [{ name: 'images', kind: 'images', state: 'failed', ms: 81234, summary: 'build web', error: 'deploy.step.images: no space', images: { web: 'build in-77ab' } }],
          allowUnpushed: true,
          rollback: makeRun(0).run,
        });
        await d.write(ENV, full);
        await d.log.append('staging', { ...full, environment: 'staging' });
        expect([await d.runs(ENV, 1), await d.runs('staging', 1)]).toEqual([[full], [{ ...full, environment: 'staging' }]]);
      },
    },
    {
      name: 'a name with a slash fails with deploy.run.store-name',
      async run(d) {
        const run = makeRun(1);
        await expect(d.write('prod/uction', run)).rejects.toMatchObject({ code: 'deploy.run.store-name' });
        await expect(d.writeLog(ENV, run.run, '../escape', 'x')).rejects.toMatchObject({ code: 'deploy.run.store-name' });
        await expect(d.stepLog(ENV, 'r/1', 'images')).rejects.toMatchObject({ code: 'deploy.run.store-name' });
      },
    },
  ];
}

/** The run store contract. `opts.unreachable` gives a store that cannot reach its backend. */
export function runStoreContract(opts: RunStoreContractOptions) {
  return defineContract<RunStore>('deploy.run-store', RUN_STORE_SPEC_VERSION, [...lockCases(opts), ...recordCases(), ...stepLogCases()], {
    casesFile: moduleFixture(import.meta.url, 'contract/run-store.cases.json'),
  });
}

/** Registers the run store contract for a driver, built-in or of a project. `factory` gives a new, empty store for each case. */
export function runRunStoreContract(factory: () => RunStore | Promise<RunStore>, opts: RunStoreContractOptions): void {
  runContract(runStoreContract(opts), factory);
}
