import { tmpdir } from 'node:os';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { ciConfig } from '../../../src/config.mts';
import { capture, runProcess } from '../../../src/services/process.mts';

/** A stuck stub command: it sleeps far longer than any budget in this file. */
const STUCK = ['-c', 'sleep 60'];

describe('runProcess', () => {
  it('kills a stuck command when its budget runs out', async () => {
    const started = performance.now();
    const r = await runProcess('bash', STUCK, { cwd: tmpdir(), timeoutMs: 200 });
    // The stub sleeps 60 s: an end well before that proves the budget killed it, also under load.
    expect(performance.now() - started).toBeLessThan(30_000);
    expect(r.timedOut).toBe(true);
  });
});

describe('capture', () => {
  it('rejects a stuck command with ci.process.timeout after config key ci.captureTimeoutMs', async () => {
    const started = performance.now();
    const error = await capture('bash', STUCK, tmpdir(), undefined, ciConfig.parse({ captureTimeoutMs: 200, killGraceMs: 100 })).catch((e: unknown) => e);
    expect(performance.now() - started).toBeLessThan(30_000);
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect((error as LaunchwrightError).code).toBe('ci.process.timeout');
    expect((error as LaunchwrightError).message).toContain('past its 200 ms budget');
  });
});
