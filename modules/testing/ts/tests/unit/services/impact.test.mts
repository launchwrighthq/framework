import { describe, expect, it } from 'vitest';
import { expectWarnings } from '../../../src/services/impact.mts';

/** The `git log --format=commit %h -p -U0` text of one commit that changes `file` with `lines`. */
function commit(sha: string, ...diffs: { file: string; lines: string[] }[]): string {
  return [
    `commit ${sha}`,
    '',
    ...diffs.flatMap(({ file, lines }) => [`diff --git a/${file} b/${file}`, 'index 1111111..2222222 100644', `--- a/${file}`, `+++ b/${file}`, '@@ -3 +3 @@', ...lines]),
  ].join('\n');
}

const TEST = 'modules/cache/ts/tests/unit/services/keys.test.mts';
const SOURCE = 'modules/cache/ts/src/services/keys.mts';

describe('expectWarnings', () => {
  it('flags a commit that changes an expect line and no source line', () => {
    const log = commit('aaa1111', { file: TEST, lines: ['-  expect(keys()).toBe(2);', '+  expect(keys()).toBe(3);'] });
    expect(expectWarnings(log)).toEqual([`commit aaa1111 changes an expect line in ${TEST} and no source line`]);
  });

  it('flags a commit that removes an assert line and no source line', () => {
    const log = commit('bbb2222', { file: 'modules/queue/py/tests/unit/test_lease.py', lines: ['-    assert lease.held'] });
    expect(expectWarnings(log)).toEqual(['commit bbb2222 changes an expect line in modules/queue/py/tests/unit/test_lease.py and no source line']);
  });

  it('flags no commit that only adds tests', () => {
    const log = commit('ccc3333', { file: TEST, lines: ["+it('reads a key back', () => {", '+  expect(keys()).toBe(2);', '+});'] });
    expect(expectWarnings(log)).toEqual([]);
  });

  it('flags no commit that also changes a source line', () => {
    const log = commit('ddd4444', { file: SOURCE, lines: ['-export const keys = 2;', '+export const keys = 3;'] }, { file: TEST, lines: ['-  expect(keys()).toBe(2);', '+  expect(keys()).toBe(3);'] });
    expect(expectWarnings(log)).toEqual([]);
  });
});
