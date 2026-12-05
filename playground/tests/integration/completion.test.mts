// `lw __complete` answers fast on the playground. A tab press is fast because the entry file
// answers from the completion cache of the project and never loads the CLI bundle. This check
// reads which files of the CLI the second tab press loads, so the machine load cannot change the
// result. The first call writes the cache.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lw, PLAYGROUND, REPO } from '../support/playground.mts';

const TRACE = join(PLAYGROUND, 'tests', 'support', 'trace-loads.mjs');
const DIST = `file://${join(REPO, 'cli', 'dist')}/`;

describe('lw __complete', () => {
  it('answers a tab press from the completion cache without the CLI bundle', () => {
    lw(['__complete', 'db', '']);
    const run = lw(['__complete', 'db', ''], PLAYGROUND, { NODE_OPTIONS: `--import ${TRACE}` });
    expect(run.stdout).toContain('migrate');
    const loaded = run.stderr
      .split('\n')
      .filter((line) => line.startsWith(`load ${DIST}`))
      .map((line) => line.slice(`load ${DIST}`.length));
    expect(loaded).toContain('main.mjs');
    expect(loaded.filter((file) => file.startsWith('chunks/main-'))).toEqual([]);
  });
});
