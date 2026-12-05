import { describe, expect, it } from 'vitest';
import { answer, lintArgv, lintTarget } from '../../../../assets/hooks/test-lint.mjs';

describe('lintTarget', () => {
  it.each([
    ['/repo/modules/queue/ts/tests/unit/lease.test.mts', true],
    ['/repo/apps/api/tests/integration/orders.test.mts', true],
    ['/repo/modules/queue/py/tests/unit/test_lease.py', true],
    ['/repo/modules/queue/ts/tests/support/clock.mts', true],
    ['/repo/modules/queue/ts/src/services/lease.mts', false],
    ['/repo/modules/queue/ts/tests/fixtures/http/a.json', false],
    ['/repo/node_modules/x/tests/unit/a.test.mts', false],
    ['/repo/docs/tests/notes.md', false],
  ])('decides whether an edit of %s gets a lint run', (file, wanted) => {
    expect(lintTarget(file, '/repo')).toBe(wanted);
  });

  it('reads the path from the project root, so a root under a tests folder does not count', () => {
    expect(lintTarget('/home/u/tests/shop/apps/api/src/orders.mts', '/home/u/tests/shop')).toBe(false);
    expect(lintTarget('/elsewhere/tests/unit/a.test.mts', '/home/u/shop')).toBe(false);
  });
});

describe('lintArgv', () => {
  it('runs the lw test command of the project with lint and the file', () => {
    expect(lintArgv('pnpm lw-test', '/repo', '/repo/a.test.mts', () => false)).toEqual(['pnpm', 'lw-test', 'lint', '/repo/a.test.mts']);
    expect(lintArgv('lw test', '/repo', '/repo/a.test.mts', () => false)).toEqual(['lw', 'test', 'lint', '/repo/a.test.mts']);
  });

  it('prefers the lw binary that the project installed', () => {
    expect(lintArgv('lw test', '/repo', '/repo/a.test.mts', (p) => p === '/repo/node_modules/.bin/lw')).toEqual(['/repo/node_modules/.bin/lw', 'test', 'lint', '/repo/a.test.mts']);
  });
});

describe('answer', () => {
  it('stays silent when the lint passes', () => {
    expect(answer({ file: 'a.test.mts', command: 'lw test lint a.test.mts', status: 0, stdout: 'ok', stderr: '' })).toEqual({ stdout: '', stderr: '', code: 0 });
  });

  it('sends the findings back to the agent when the lint fails', () => {
    const result = answer({ file: 'a.test.mts', command: 'lw test lint a.test.mts', status: 1, stdout: "a.test.mts\n  3:1  error  lw-test/title: 'works' ...\n", stderr: '' });
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      decision: 'block',
      reason: "lw test lint found problems in a.test.mts. Fix each one now; the message names the fix.\na.test.mts\n  3:1  error  lw-test/title: 'works' ...",
    });
  });

  it('reports a lint run that could not finish as a hook error', () => {
    const result = answer({ file: 'a.test.mts', command: 'lw test lint a.test.mts', status: 2, stdout: '', stderr: 'No tests-baseline.json above the current folder.\n' });
    expect(result).toEqual({ stdout: '', stderr: 'test-lint: `lw test lint a.test.mts` exited 2: No tests-baseline.json above the current folder.\n', code: 1 });
  });
});
