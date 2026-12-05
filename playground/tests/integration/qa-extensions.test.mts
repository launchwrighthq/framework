// The playground QA extension `qa/extensions/hello.mts`, loaded by `lw qa` from `qa.extensions`.
import { describe, expect, it } from 'vitest';
import { lw, PLAYGROUND } from '../support/playground.mts';

describe('lw qa with qa.extensions', () => {
  it('runs the subcommand of the project extension', () => {
    const run = lw(['qa', 'hello', 'world']);
    expect(run.stderr).toBe('');
    expect(run.stdout).toBe('hello world\n');
    expect(run.status).toBe(0);
  });

  it('lists a device of the kind that the extension registers', () => {
    // The kind exists only when the extension and `lw qa` share one registry of the library.
    const run = lw(['qa', 'device', 'list'], PLAYGROUND, { PLAYGROUND_QA_HELLO_DEVICE: '1' });
    expect(run.status).toBe(0);
    expect(run.stdout.split('\n')).toContain(`device ${'hello-phone'.padEnd(16)} ${'hello-phone'.padEnd(17)} rig local`);
  });
});
