import { describe, expect, it } from 'vitest';
import { pytestCommand } from '../../../src/services/pytest-runner.mts';
import { vitestCommand } from '../../../src/services/vitest-runner.mts';

const CALL = { root: '/repo', env: {}, out: () => undefined };

describe('vitestCommand', () => {
  it('runs the plan files from the workspace root config', () => {
    expect(vitestCommand('/repo/node_modules/vitest/vitest.mjs', { ...CALL, files: ['modules/a/ts/tests/unit/a.test.mts'], coverage: false })).toEqual([
      '/repo/node_modules/vitest/vitest.mjs',
      'run',
      '--root',
      '/repo',
      '/repo/modules/a/ts/tests/unit/a.test.mts',
    ]);
  });

  it('passes coverage and runs every file without a file list', () => {
    expect(vitestCommand('/v.mjs', { ...CALL, files: null, coverage: true })).toEqual(['/v.mjs', 'run', '--root', '/repo', '--coverage']);
  });
});

describe('pytestCommand', () => {
  it('loads the launchwright plugin by its entry point and passes the plan files', () => {
    expect(pytestCommand('/repo/.venv/bin/python', { ...CALL, files: ['modules/a/py/tests/unit/test_a.py'], coverage: false })).toEqual([
      '/repo/.venv/bin/python',
      '-m',
      'pytest',
      '-p',
      'launchwright',
      'modules/a/py/tests/unit/test_a.py',
    ]);
  });

  it('puts the marker words of a capped pass before the files', () => {
    expect(pytestCommand(null, { ...CALL, files: ['a/tests/unit/test_a.py'], coverage: false, args: ['-m', 'jvm', '-n', '2'] })).toEqual([
      'uv',
      'run',
      'pytest',
      '-p',
      'launchwright',
      '-m',
      'jvm',
      '-n',
      '2',
      'a/tests/unit/test_a.py',
    ]);
  });

  it('passes coverage to pytest', () => {
    expect(pytestCommand(null, { ...CALL, files: null, coverage: true })).toEqual(['uv', 'run', 'pytest', '-p', 'launchwright', '--cov']);
  });
});
