import { describe, expect, it } from 'vitest';
import { type LineSpawner, lwLabArgs, runPython } from '../../../src/services/python-run.mts';

describe('lwLabArgs', () => {
  it('passes the commit, stdin settings and every set flag', () => {
    expect(lwLabArgs('reply', { allowNetwork: true, maxUsd: 0.1, concurrency: [1, 8], baseline: '20261124-1530-abc12345', dryRun: true }, 'abc12345')).toEqual([
      'run', 'lw-lab', 'run', 'reply', '--commit', 'abc12345', '--settings', '-', '--dry-run', '--allow-network', '--max-usd', '0.1', '--concurrency', '1,8', '--baseline', '20261124-1530-abc12345',
    ]);
  });
});

describe('runPython', () => {
  it('sends the settings on stdin and reads the run id from the output', async () => {
    const seen: Array<{ command: string; cwd: string; stdin: string }> = [];
    const spawn: LineSpawner = async (command, _args, opts) => {
      seen.push({ command, cwd: opts.cwd, stdin: opts.stdin });
      opts.onLine('run 20261124-1530-abc12345 started');
      opts.onLine('a @1 c1: passed=True');
      return 0;
    };
    const lines: string[] = [];
    const got = await runPython('/project', 'reply', {}, { commit: 'abc12345', settings: { lab: {} }, spawn, out: (l) => lines.push(l), err: () => undefined });
    expect(got).toEqual({ code: 0, runId: '20261124-1530-abc12345' });
    expect(seen).toEqual([{ command: 'uv', cwd: '/project', stdin: '{"lab":{}}' }]);
    expect(lines).toHaveLength(2);
  });
});
