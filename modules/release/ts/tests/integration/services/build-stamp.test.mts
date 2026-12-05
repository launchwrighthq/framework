import { execFileSync } from 'node:child_process';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { buildStamp } from '../../../src/index.mts';
import { project, repo } from '../../support/repo.mts';

const now = new Date('2026-11-20T10:31:07.250Z');

describe('buildStamp', () => {
  it('gives <commit count>-<sha7> for a clean checkout', async () => {
    const r = await repo('1.4.0');
    r.commit('feat: two');
    r.commit('fix: three');
    const head = r.git('rev-parse', 'HEAD');
    expect(buildStamp({ root: r.root, ci: true, now })).toEqual({ version: '1.4.0', release: `3-${head.slice(0, 7)}`, commit: head, builtAt: '2026-11-20T10:31:07Z' });
  });

  it('gives the same release id on a second run of one commit', async () => {
    const r = await repo();
    expect(buildStamp({ root: r.root, ci: true, now }).release).toBe(buildStamp({ root: r.root, ci: true, now: new Date('2026-12-01T00:00:00Z') }).release);
  });

  it('gives release dev for a dirty tree outside CI and refuses it in CI', async () => {
    const r = await repo();
    r.write('notes.txt', 'draft\n');
    expect(buildStamp({ root: r.root, ci: false, now })).toMatchObject({ release: 'dev', commit: r.git('rev-parse', 'HEAD') });
    expect(() => buildStamp({ root: r.root, ci: true, now })).toThrow(expect.objectContaining({ code: 'release.stamp.dirty' }));
  });

  it('refuses a shallow clone in CI', async () => {
    const r = await repo();
    r.commit('feat: two');
    r.commit('fix: three');
    const clone = await tmpDir();
    execFileSync('git', ['clone', '-q', '--depth', '1', `file://${r.root}`, clone]);
    expect(() => buildStamp({ root: clone, ci: true, now })).toThrow(expect.objectContaining({ code: 'release.stamp.shallow' }));
    expect(buildStamp({ root: clone, ci: false, now }).release).toBe('dev');
  });

  it('gives release dev and no commit in a folder without git', async () => {
    const root = await project('0.1.0');
    expect(buildStamp({ root, ci: false, now })).toEqual({ version: '0.1.0', release: 'dev', commit: null, builtAt: '2026-11-20T10:31:07Z' });
    expect(() => buildStamp({ root, ci: true, now })).toThrow(expect.objectContaining({ code: 'release.stamp.git' }));
  });
});
