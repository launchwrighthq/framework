import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { runTool } from '../../../src/services/process.mts';
import { BIN, ended, pidIn, rejection, scratch } from '../../support/stubs.mts';

const run = promisify(execFile);

describe('runTool', () => {
  it('stops a stuck command with tunnel.timeout when its budget runs out', async () => {
    const spec = { driver: 'stub', binary: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], env: {}, timeoutMs: 200, platform: 'linux' as const };
    const started = performance.now();
    await expect(runTool(spec)).rejects.toMatchObject({ code: 'tunnel.timeout' });
    // The stub never ends: an end well before the test limit proves the budget stopped it.
    expect(performance.now() - started).toBeLessThan(30_000);
  });

  it('keeps a secret argument out of the message and the context of a failed command', async () => {
    const key = 'tskey-auth-fake-0001';
    const spec = { driver: 'tailscale', binary: join(BIN, 'tailscale'), args: ['up', `--auth-key=${key}`], env: { STUB_MODE: 'up-fail' }, timeoutMs: 5000, platform: 'linux' as const, secrets: [key] };
    const err = await rejection(runTool(spec));
    expect(err.code).toBe('tunnel.command.failed');
    expect(err.message).toContain('tailscale up --auth-key=[redacted] failed with code 1.');
    expect(err.message).toContain('backend error: invalid key: up --auth-key=[redacted]');
    expect(JSON.stringify(err.context)).not.toContain(key);
  });

  it('gives each output line to onLine as it arrives', async () => {
    const lines: string[] = [];
    const spec = { driver: 'tailscale', binary: join(BIN, 'tailscale'), args: ['up'], env: {}, timeoutMs: 5000, platform: 'linux' as const, onLine: (line: string) => lines.push(line) };
    await runTool(spec);
    expect(lines).toContain('\thttps://login.tailscale.com/a/1234abcd5678');
  });
});

describe('exit hook', () => {
  it('stops the tool process group when the process exits without close()', async () => {
    const s = await scratch();
    const script = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'exit-hook.mts');
    const { stdout } = await run(process.execPath, ['--import', 'tsx', script, s.pidFile], { cwd: import.meta.dirname });
    const tool = Number(stdout.trim());
    expect(tool).toBeGreaterThan(0);
    expect(await ended(tool)).toBe(true);
    expect(await ended(await pidIn(s.pidFile))).toBe(true);
  });
});
