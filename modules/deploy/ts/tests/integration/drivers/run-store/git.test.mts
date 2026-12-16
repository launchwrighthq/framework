// The git run store on the git binary, against a bare repository in a temp folder as origin.
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { execGit, type LockHolder, LOCK_TIMEOUT_MS, type RunRecord } from '../../../../src/index.mts';
import { gitRunStore } from '../../../../src/drivers/run-store/git.mts';
import { runRunStoreContract } from '../../../../src/testing/index.mts';

const SHA = 'a'.repeat(40);
const HOLDER: LockHolder = { run: 'r-20261127-1012-a1b2', host: 'laptop', commit: SHA, startedAt: '2026-11-27T10:12:00.000Z' };

async function must(root: string, args: string[]): Promise<void> {
  const r = await execGit(root).git(args);
  expect(r.code, `git ${args.join(' ')}: ${r.stderr}`).toBe(0);
}

/** A bare origin and two clones of it, each with its own object store. */
async function world() {
  const base = await tmpDir();
  await must(base, ['init', '--quiet', '--bare', 'origin.git']);
  for (const name of ['laptop', 'runner']) {
    await must(base, ['init', '--quiet', name]);
    await must(join(base, name), ['remote', 'add', 'origin', join(base, 'origin.git')]);
  }
  const refs = async (): Promise<string> => (await execGit(base).git(['--git-dir', 'origin.git', 'for-each-ref', '--format=%(refname)'])).stdout;
  return { refs, a: gitRunStore(execGit(join(base, 'laptop'))), b: gitRunStore(execGit(join(base, 'runner'))) };
}

function record(run: string): RunRecord {
  return { run, environment: 'production', commit: SHA, host: 'ci', result: 'ok', apply: true, startedAt: HOLDER.startedAt, steps: [], releases: { web: `rel-${run}` } };
}

describe('gitRunStore contract (git binary, bare origin)', () => {
  runRunStoreContract(async () => (await world()).a, {
    unreachable: async () => {
      const base = await tmpDir();
      await must(base, ['init', '--quiet', 'laptop']);
      await must(join(base, 'laptop'), ['remote', 'add', 'origin', join(base, 'missing.git')]);
      return gitRunStore(execGit(join(base, 'laptop')));
    },
  });
});

describe('gitRunStore (git binary, bare origin)', () => {
  it('refuses a second lock from another clone and names the holder', async () => {
    const w = await world();
    await w.a.lock.acquire('production', HOLDER);
    await expect(w.b.lock.acquire('production', { ...HOLDER, run: 'r-2', host: 'ci' })).rejects.toMatchObject({ code: 'deploy.run.locked', context: HOLDER });
  });

  it('deletes the lock ref on release and on a break of an old lock', async () => {
    const w = await world();
    await w.a.lock.acquire('production', HOLDER);
    await w.b.lock.release('production', HOLDER.run);
    expect(await w.refs()).toBe('');
    await w.b.lock.acquire('production', HOLDER);
    expect(await w.a.lock.break('production', LOCK_TIMEOUT_MS, new Date(Date.parse(HOLDER.startedAt) + LOCK_TIMEOUT_MS))).toEqual(HOLDER);
    expect(await w.refs()).toBe('');
  });

  it('appends records from two clones to one log ref and reads them in order', async () => {
    const w = await world();
    await w.a.log.append('production', record('r-1'));
    await w.b.log.append('production', record('r-2'));
    await w.a.log.append('production', record('r-3'));
    expect((await w.b.log.read('production')).map((r) => r.run)).toEqual(['r-1', 'r-2', 'r-3']);
    expect(await w.refs()).toBe('refs/lw/deploy/production/log\n');
  });

  it('shows the live record and step log that one clone writes to another clone', async () => {
    const w = await world();
    const live: RunRecord = { ...record(HOLDER.run), result: 'running', steps: [{ name: 'migrate', kind: 'command', state: 'running', ms: 0 }] };
    await w.a.write('production', live);
    await w.a.writeLog('production', live.run, 'migrate', 'apply 0042\n');
    expect([await w.b.runs('production', 5), await w.b.stepLog('production', live.run, 'migrate'), await w.b.environments()]).toEqual([[live], 'apply 0042\n', ['production']]);
  });
});
