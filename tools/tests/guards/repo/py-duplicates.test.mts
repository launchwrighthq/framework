// No run of 8 statement lines of a Python function body repeats across two files of module source.
// A repeat moves into one helper that both files call. tools/repo/py_duplicates.py holds the scan.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

const SCAN = join(ROOT, 'tools', 'repo', 'py_duplicates.py');

/** The clusters of the scan under `root`, as `<file>:<line>` lists joined by `, `. */
function clusters(root: string): string[] {
  const run = spawnSync('uv', ['run', '--no-sync', 'python', SCAN, root], { cwd: ROOT, encoding: 'utf8' });
  expect(run.status, run.stderr).toBe(0);
  return run.stdout
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => (JSON.parse(l) as { places: [string, number][] }).places.map(([file, line]) => `${file}:${line}`).join(', '));
}

describe('py_duplicates.py', () => {
  it('finds the planted copy of 8 body lines and passes a run of 7 and a shared signature', () => {
    expect(clusters(join(ROOT, 'tools', 'fixtures', 'py-duplicates', 'planted'))).toEqual([
      'modules/demo/py/src/launchwright/demo/first.py:6, modules/demo/py/src/launchwright/demo/second.py:5',
    ]);
  });

  it('finds no cluster of 8 lines across the files of Python module source', () => {
    expect(clusters(ROOT)).toEqual([]);
  });
});
