import { tmpdir } from 'node:os';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { runShortCommand } from '../../../src/services/short-command.mts';

const startError = (cause: Error): LaunchwrightError => new LaunchwrightError('dev.test.start', 'cannot start', { cause });

describe('runShortCommand', () => {
  it('stops a stuck command when its budget runs out', async () => {
    const started = performance.now();
    const error = await runShortCommand('sleep', ['60'], { cwd: tmpdir(), capture: true, timeoutMs: 200, startError }).catch((e: unknown) => e);
    // The stub sleeps 60 s: an end well before that proves the budget stopped it, also under load.
    expect(performance.now() - started).toBeLessThan(30_000);
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect((error as LaunchwrightError).code).toBe('dev.command.timeout');
  });

  it('gives the exit code and the output of a command within its budget', async () => {
    expect(await runShortCommand('sh', ['-c', 'echo out; echo err >&2; exit 3'], { cwd: tmpdir(), capture: true, timeoutMs: 30_000, startError })).toEqual({ code: 3, stdout: 'out\n', stderr: 'err\n' });
  });
});
