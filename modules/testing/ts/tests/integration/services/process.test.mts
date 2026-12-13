import { describe, expect, it } from 'vitest';
import { runChild } from '../../../src/services/process.mts';

const STUCK = ['-e', 'setInterval(() => undefined, 1000)'];
const READY = ['-e', "console.log('ready'); setInterval(() => undefined, 1000)"];
// It prints only after its handler is in place, so the stop never comes before the handler.
const DEAF = ['-e', "process.on('SIGTERM', () => undefined); console.log('ready'); setInterval(() => undefined, 1000)"];

describe('runChild', () => {
  it('stops a stuck command when its timeout passes', async () => {
    await expect(runChild(process.execPath, STUCK, { cwd: import.meta.dirname, timeoutMs: 300 })).rejects.toMatchObject({
      code: 'testing.process.timeout',
      context: { timeoutMs: 300 },
    });
  });

  it('gives the exit code of a command that ends before its timeout', async () => {
    const r = await runChild(process.execPath, ['-e', 'console.log("done")'], { cwd: import.meta.dirname, timeoutMs: 30_000 });
    expect(r).toMatchObject({ code: 0, stdout: ['done'] });
  });

  it('sends SIGTERM to the command when the stop signal aborts', async () => {
    const stop = new AbortController();
    const r = await runChild(process.execPath, READY, { cwd: import.meta.dirname, timeoutMs: 'none', signal: stop.signal, onLine: () => stop.abort() });
    expect(r.code).toBe(143);
  });

  it('kills a command that ignores SIGTERM once the stop grace passes', async () => {
    const stop = new AbortController();
    const r = await runChild(process.execPath, DEAF, { cwd: import.meta.dirname, timeoutMs: 'none', signal: stop.signal, stopGraceMs: 200, onLine: () => stop.abort() });
    expect(r.code).toBe(137);
  });
});
