import { describe, expect, it } from 'vitest';
import { bumpVersion, type Commit, compareVersions, nextVersion, parseCommit, proposeBump } from '../../../src/index.mts';

const sha = (n: number): string => `${String(n).repeat(7)}${'0'.repeat(33)}`;

describe('parseCommit', () => {
  it('reads the type, scope, breaking mark and description', () => {
    expect(parseCommit(sha(1), 'feat(api)!: remove the v1 route')).toEqual({ sha: sha(1), type: 'feat', scope: 'api', breaking: true, unmarked: false, description: 'remove the v1 route' });
    expect(parseCommit(sha(2), 'fix: keep the locale')).toEqual({ sha: sha(2), type: 'fix', scope: null, breaking: false, unmarked: false, description: 'keep the locale' });
  });

  it('marks a commit with a BREAKING CHANGE footer as breaking', () => {
    expect(parseCommit(sha(1), 'refactor(db): rename a column', 'Body.\n\nBREAKING CHANGE: the column is gone\n').breaking).toBe(true);
  });

  it('marks a BREAKING CHANGE footer without a ! in the subject as unmarked', () => {
    const footer = 'Body.\n\nBREAKING CHANGE: the column is gone\n';
    expect([parseCommit(sha(1), 'refactor(db): rename a column', footer).unmarked, parseCommit(sha(2), 'refactor(db)!: rename a column', footer).unmarked]).toEqual([true, false]);
  });

  it('keeps a subject in another form as its description', () => {
    expect(parseCommit(sha(3), 'Merge the docs')).toEqual({ sha: sha(3), type: null, scope: null, breaking: false, unmarked: false, description: 'Merge the docs' });
  });
});

describe('proposeBump', () => {
  const commits = (...subjects: string[]): Commit[] => subjects.map((s, i) => parseCommit(sha(i + 1), s));
  const rows: Array<[string, Commit[], string, string]> = [
    ['a ! after the type', commits('fix: a', 'feat(api)!: drop'), 'major', 'minor'],
    ['a BREAKING CHANGE footer', [parseCommit(sha(1), 'fix: a', 'BREAKING CHANGE: gone')], 'major', 'minor'],
    ['a feat', commits('fix: a', 'feat: b'), 'minor', 'minor'],
    ['only fix, perf, refactor and revert', commits('fix: a', 'perf: b', 'refactor: c', 'revert: d'), 'patch', 'patch'],
    ['other commits', commits('chore: a', 'docs: b', 'a plain subject'), 'patch', 'patch'],
  ];

  it.each(rows)('gives the bump of the row for %s at 1.x and at 0.x', (_name, list, atOne, atZero) => {
    expect(proposeBump(list, '1.4.0').bump).toBe(atOne);
    expect(proposeBump(list, '0.4.0').bump).toBe(atZero);
  });

  it('names the deciding commit in the reason', () => {
    expect(proposeBump(commits('fix: a', 'feat: b'), '1.0.0').reason).toBe(`feat ${sha(2).slice(0, 7)}`);
  });
});

describe('bumpVersion', () => {
  it.each([
    ['1.4.2', 'patch', '1.4.3'],
    ['1.4.2', 'minor', '1.5.0'],
    ['1.4.2', 'major', '2.0.0'],
    ['1.5.0-rc.1', 'patch', '1.5.0'],
    ['1.5.0-rc.1', 'minor', '1.5.0'],
    ['1.5.0-rc.1', 'major', '2.0.0'],
    ['2.0.0-rc.1', 'major', '2.0.0'],
  ] as const)('moves %s by %s to %s', (from, bump, to) => {
    expect(bumpVersion(from, bump)).toBe(to);
  });
});

describe('nextVersion', () => {
  it('takes a named bump or version over the commits', () => {
    const list = [parseCommit(sha(1), 'feat: a')];
    expect(nextVersion('1.0.0', list, 'patch')).toEqual({ version: '1.0.1', bump: 'patch', reason: 'named by the argument' });
    expect(nextVersion('1.0.0', list, 'v3.0.0-rc.1').version).toBe('3.0.0-rc.1');
    expect(nextVersion('1.0.0', list).version).toBe('1.1.0');
  });

  it('refuses another word and a version that is not newer', () => {
    expect(() => nextVersion('1.0.0', [], 'huge')).toThrow(expect.objectContaining({ code: 'release.bump' }));
    expect(() => nextVersion('1.0.0', [], '1.0.0')).toThrow(expect.objectContaining({ code: 'release.bump' }));
    expect(() => nextVersion('1.0.0', [], '1.0.0-rc.1')).toThrow('is not newer than 1.0.0');
  });
});

describe('compareVersions', () => {
  it('orders a pre-release before its release and numbers as numbers', () => {
    expect(compareVersions('1.10.0', '1.9.0')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0-rc.2', '1.0.0')).toBeLessThan(0);
    expect(compareVersions('1.0.0-rc.10', '1.0.0-rc.2')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0-alpha', '1.0.0-alpha.1')).toBeLessThan(0);
  });
});
