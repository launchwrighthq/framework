import { describe, expect, it } from 'vitest';
import { checkCommit } from '../../../src/index.mts';
import { fakeGit, HEAD_SHA } from '../../support/fake-git.mts';

describe('checkCommit', () => {
  it('allows a clean commit that origin holds on the branch, after a fetch', async () => {
    const git = fakeGit();
    expect(await checkCommit({ git, branch: 'main', allowUnpushed: false })).toEqual({ commit: HEAD_SHA, allowUnpushed: false });
    expect(git.calls).toEqual([
      'rev-parse --verify --quiet HEAD^{commit}',
      'diff --name-only HEAD -- .',
      'fetch --quiet origin +refs/heads/main:refs/remotes/origin/main',
      `merge-base --is-ancestor ${HEAD_SHA} refs/remotes/origin/main`,
    ]);
  });

  it('refuses a dirty working tree and names the files', async () => {
    await expect(checkCommit({ git: fakeGit({ dirty: ['apps/api/src/main.mts', 'pnpm-lock.yaml'] }), branch: 'main', allowUnpushed: true })).rejects.toMatchObject({
      code: 'deploy.run.dirty',
      context: { files: ['apps/api/src/main.mts', 'pnpm-lock.yaml'] },
    });
  });

  it('leaves the ignored paths out of the dirty check', async () => {
    const git = fakeGit();
    await checkCommit({ git, allowUnpushed: false, ignore: ['deploy/releases'] });
    expect(git.calls[1]).toBe('diff --name-only HEAD -- . :(exclude)deploy/releases');
  });

  it('refuses a commit that is not on the origin branch', async () => {
    await expect(checkCommit({ git: fakeGit({ pushed: false }), branch: 'main', allowUnpushed: false })).rejects.toMatchObject({
      code: 'deploy.run.unpushed',
      message: `commit ${HEAD_SHA.slice(0, 12)} is not on origin/main. Push it, or pass --allow-unpushed.`,
    });
  });

  it('skips the origin check with allowUnpushed and reports the flag', async () => {
    const git = fakeGit({ pushed: false });
    expect(await checkCommit({ git, branch: 'main', allowUnpushed: true })).toEqual({ commit: HEAD_SHA, allowUnpushed: true });
    expect(git.calls.some((c) => c.startsWith('fetch'))).toBe(false);
  });

  it('checks no origin for an environment without a branch', async () => {
    const git = fakeGit({ pushed: false });
    expect((await checkCommit({ git, allowUnpushed: false })).commit).toBe(HEAD_SHA);
    expect(git.calls).toHaveLength(2);
  });

  it('refuses a --commit that git cannot resolve', async () => {
    await expect(checkCommit({ git: fakeGit(), commit: 'nope', allowUnpushed: false })).rejects.toMatchObject({ code: 'deploy.run.commit' });
  });

  it('names the branch when the fetch fails', async () => {
    await expect(checkCommit({ git: fakeGit({ fetchFails: true }), branch: 'main', allowUnpushed: false })).rejects.toMatchObject({ code: 'deploy.run.fetch', message: "cannot fetch branch main from origin: fatal: couldn't find remote ref main" });
  });
});
