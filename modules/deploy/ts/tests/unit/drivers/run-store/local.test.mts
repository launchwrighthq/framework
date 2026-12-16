import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { type GitRunner, LOCAL_RUN_DIR, LocalRunStore, type RunRecord } from '../../../../src/index.mts';

const RECORD: RunRecord = { run: 'r-20261215-1012-a1b2', environment: 'production', commit: 'a'.repeat(40), host: 'laptop', result: 'running', apply: true, startedAt: '2026-12-15T10:12:00.000Z', steps: [], releases: {} };

/** A git that answers `rev-parse --git-common-dir` with `answer`, as git does in a worktree. */
function commonDir(answer: { code: number; stdout?: string; stderr?: string }): GitRunner & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async git(args) {
      calls.push(args.join(' '));
      return { code: answer.code, stdout: answer.stdout ?? '', stderr: answer.stderr ?? '' };
    },
  };
}

describe('LocalRunStore', () => {
  it('keeps its runs under the git common folder when dir is empty', async () => {
    const root = await tmpDir();
    const git = commonDir({ code: 0, stdout: '../main/.git\n' });
    const store = new LocalRunStore({}, { git, root: join(root, 'worktree') });
    await store.write('production', RECORD);
    await store.write('production', RECORD);
    const path = join(root, 'main', '.git', LOCAL_RUN_DIR, 'production', 'runs', RECORD.run, 'run.json');
    expect([JSON.parse(await readFile(path, 'utf8')), git.calls]).toEqual([RECORD, ['rev-parse --git-common-dir']]);
  });

  it('resolves a relative dir against the project root', async () => {
    const root = await tmpDir();
    const store = new LocalRunStore({ dir: 'var/runs' }, { git: commonDir({ code: 2 }), root });
    await store.log.append('production', { ...RECORD, result: 'ok' });
    expect(await readFile(join(root, 'var', 'runs', 'production', 'runs.jsonl'), 'utf8')).toBe(`${JSON.stringify({ ...RECORD, result: 'ok' })}\n`);
  });

  it('refuses with deploy.run.store and the git reason outside a checkout', async () => {
    const store = new LocalRunStore({}, { git: commonDir({ code: 128, stderr: 'fatal: not a git repository\n' }), root: await tmpDir() });
    await expect(store.lock.acquire('production', { run: RECORD.run, host: 'laptop', commit: RECORD.commit, startedAt: RECORD.startedAt })).rejects.toMatchObject({
      code: 'deploy.run.store',
      message: expect.stringContaining('fatal: not a git repository. Set deploy.runStore.drivers.local.dir.'),
    });
  });

  it('refuses a config key that the local store does not know', () => {
    expect(() => new LocalRunStore({ folder: '/srv' }, { git: commonDir({ code: 0 }), root: '/srv/project' })).toThrow(/folder/);
  });
});
