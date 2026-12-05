import { spawnSync } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const FIXED = ['PATH', 'HOME', 'TMPDIR', 'TZ', 'LANG'];
const ALLOWED = /^(PATH|HOME|TMPDIR|TZ|LANG|CI|DEVBOX_TOKENS|LW_TEST_[A-Z0-9_]+|VITEST_POOL_ID|VITEST_WORKER_ID|PYTEST_XDIST_WORKER|PYTEST_XDIST_WORKER_COUNT)$/;

describe('env guard', () => {
  it('keeps only the spec 2.9.3 variables after setup', () => {
    const extra = Object.keys(process.env).filter((key) => !ALLOWED.test(key));
    expect(extra).toEqual([]);
    for (const key of FIXED) expect(process.env[key]).toBeTruthy();
    expect(process.env.TZ).toBe('UTC');
    expect(process.env.LANG).toBe('C.UTF-8');
  });

  it('keeps the worker id variables', () => {
    expect(process.env.VITEST_POOL_ID).toMatch(/^\d+$/);
  });

  it('points HOME and TMPDIR at one worker temp root', () => {
    expect(process.env.HOME).toBe(process.env.TMPDIR);
    expect(homedir()).toBe(process.env.HOME);
    expect(tmpdir()).toBe(process.env.TMPDIR);
  });

  it('starts PATH with the shim folder where docker exits 127', () => {
    const shims = String(process.env.PATH).split(delimiter)[0] ?? '';
    expect(shims.startsWith(String(process.env.TMPDIR))).toBe(true);
    const run = spawnSync('docker', ['ps'], { encoding: 'utf8' });
    expect(run.status).toBe(127);
    expect(run.stderr).toContain('docker');
    expect(run.stderr).toContain('module.toml [testing] binaries');
    expect(spawnSync(join(shims, 'gh'), [], { encoding: 'utf8' }).status).toBe(127);
  });
});
