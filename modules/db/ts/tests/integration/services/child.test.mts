import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { runChild } from '../../../src/services/child.mts';

/** A Node program that never exits: an open interval keeps its event loop alive. */
const STUCK = ['-e', 'setInterval(() => undefined, 1000)'];

describe('runChild', () => {
  it('stops a stuck program and fails with its time limit', async () => {
    const err = await runChild(process.execPath, STUCK, { code: 'test.child', timeoutMs: 200, label: 'stuck' }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect(err).toMatchObject({ code: 'test.child', message: 'stuck did not finish within 200 ms and was stopped.', context: { timeoutMs: 200 } });
  });

  it('writes the input to stdin and resolves with stdout', async () => {
    const echo = ['-e', 'process.stdin.pipe(process.stdout)'];
    expect(await runChild(process.execPath, echo, { code: 'test.child', input: 'snapshot' })).toBe('snapshot');
  });
});
