import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { listExperiments } from '../../../src/services/experiments.mts';
import { gitCli } from '../../../src/services/git.mts';
import { type Files, labProject, makeMeta, writeFiles } from '../../support/lab-project.mts';

/** A git repository with a local identity, no signing and no hooks. */
async function repo(files: Files): Promise<{ root: string; commit: (files: Files, date: string) => Promise<void>; git: (...args: string[]) => string }> {
  const root = await labProject(files);
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  for (const [key, value] of [
    ['user.name', 'test'],
    ['user.email', 'test@example.com'],
    ['commit.gpgsign', 'false'],
    ['tag.gpgsign', 'false'],
    ['core.hooksPath', '/dev/null'],
  ] as const) git('config', key, value);
  const commit = async (more: Files, date: string): Promise<void> => {
    await writeFiles(root, more);
    git('add', '-A');
    execFileSync('git', ['commit', '-q', '-m', 'test: change'], { cwd: root, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
  };
  return { root, commit, git };
}

describe('gitCli', () => {
  it('gives the UTC time of the newest commit in a folder', async () => {
    const r = await repo({});
    await r.commit({ 'lab/pricing/meta.json': makeMeta() }, '2026-11-20T10:00:00+02:00');
    expect(await gitCli.lastChange(r.root, 'lab/pricing')).toBe('2026-11-20T08:00:00.000Z');
  });

  it('gives null for a folder that no commit holds', async () => {
    const r = await repo({});
    await r.commit({ 'README.md': 'x' }, '2026-11-20T10:00:00Z');
    await writeFiles(r.root, { 'lab/fresh/meta.json': makeMeta() });
    expect(await gitCli.lastChange(r.root, 'lab/fresh')).toBeNull();
  });

  it('resolves a commit and a tag and refuses an unknown ref', async () => {
    const r = await repo({});
    await r.commit({ 'README.md': 'x' }, '2026-11-20T10:00:00Z');
    r.git('tag', 'v1.4.0');
    const sha = r.git('rev-parse', '--short', 'HEAD');
    expect([await gitCli.resolves(r.root, sha), await gitCli.resolves(r.root, 'v1.4.0'), await gitCli.resolves(r.root, 'v9.9.9')]).toEqual([true, true, false]);
  });

  it('lists the tracked files under a folder', async () => {
    const r = await repo({});
    await r.commit({ 'lab/pricing/meta.json': makeMeta(), 'README.md': 'x' }, '2026-11-20T10:00:00Z');
    await writeFiles(r.root, { 'lab/pricing/untracked.txt': 'x' });
    expect(await gitCli.tracked(r.root, 'lab')).toEqual(['lab/pricing/meta.json']);
  });

  it('orders the experiment list by the last git change', async () => {
    const r = await repo({});
    await r.commit({ 'lab/older/meta.json': makeMeta() }, '2026-11-01T10:00:00Z');
    await r.commit({ 'lab/newer/meta.json': makeMeta() }, '2026-11-10T10:00:00Z');
    await writeFiles(r.root, { 'lab/fresh/meta.json': makeMeta() });
    expect((await listExperiments(r.root)).map((e) => e.slug)).toEqual(['fresh', 'newer', 'older']);
  });

  it('throws when the project is not a git repository', async () => {
    const root = await labProject({ 'lab/pricing/meta.json': makeMeta() });
    await expect(gitCli.lastChange(root, 'lab/pricing')).rejects.toMatchObject({ code: 'lab.git' });
  });
});
