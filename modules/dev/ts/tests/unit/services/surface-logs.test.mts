import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { fakeClock, tmpDir } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { type GitRunner, logFile, logsDir, logsTracked, SurfaceLogs } from '../../../src/index.mts';
import { PRIVATE_DIR_MODE, PRIVATE_FILE_MODE } from '../../support/host.mts';

const open: SurfaceLogs[] = [];
afterEach(() => {
  for (const logs of open.splice(0)) logs.close();
});

async function logs(opts: { rotateBytes?: number; log?: (line: string) => void } = {}): Promise<{ logs: SurfaceLogs; clock: ReturnType<typeof fakeClock> }> {
  const clock = fakeClock('2026-11-19T10:00:00Z');
  const l = await SurfaceLogs.open(logsDir(await tmpDir(), 'local'), { clock, ...opts });
  open.push(l);
  return { logs: l, clock };
}

/** A git that exits with `code` and prints `stderr`. */
function git(code: number, stderr = ''): GitRunner {
  return async () => ({ code, stdout: '', stderr });
}

describe('SurfaceLogs', () => {
  it('writes each line with its time to a 0600 file in a 0700 folder', async () => {
    const { logs: l, clock } = await logs();
    l.write('api.api', 'listening');
    await clock.advance(1500);
    l.write('api.api', 'ready');
    const file = logFile(l.dir, 'api.api');
    expect(await readFile(file, 'utf8')).toBe('2026-11-19T10:00:00.000Z listening\n2026-11-19T10:00:01.500Z ready\n');
    expect((await stat(file)).mode & 0o777).toBe(PRIVATE_FILE_MODE);
    expect((await stat(l.dir)).mode & 0o777).toBe(PRIVATE_DIR_MODE);
  });

  it('moves a full file to one older file and starts a new one', async () => {
    const line = '2026-11-19T10:00:00.000Z 0123456789\n';
    const { logs: l } = await logs({ rotateBytes: line.length * 2 });
    for (const text of ['0123456789', '0123456789', 'abcdefghij', 'abcdefghij', 'klmnopqrst']) l.write('worker', text);
    const file = logFile(l.dir, 'worker');
    expect(await readFile(`${file}.1`, 'utf8')).toBe('2026-11-19T10:00:00.000Z abcdefghij\n'.repeat(2));
    expect(await readFile(file, 'utf8')).toBe('2026-11-19T10:00:00.000Z klmnopqrst\n');
  });

  it('sets mode 0600 on an existing file that other users could read', async () => {
    const { logs: l } = await logs();
    const file = logFile(l.dir, 'api.api');
    await writeFile(file, 'old\n', { mode: 0o644 });
    l.write('api.api', 'new');
    expect((await stat(file)).mode & 0o777).toBe(PRIVATE_FILE_MODE);
    expect(await readFile(file, 'utf8')).toBe('old\n2026-11-19T10:00:00.000Z new\n');
  });

  it('reports a file it cannot write once and goes on without it', async () => {
    const messages: string[] = [];
    const { logs: l } = await logs({ log: (m) => messages.push(m) });
    // A folder in the place of the file makes every open fail.
    await mkdir(logFile(l.dir, 'api.api'));
    l.write('api.api', 'one');
    l.write('api.api', 'two');
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatch(/^dev\.logs\.write: Cannot write .*api\.api\.log; api\.api logs to the terminal only\./);
  });
});

describe('logsTracked', () => {
  it('reads the exit code of git check-ignore', async () => {
    expect(await logsTracked('/project', git(0))).toBe(false);
    expect(await logsTracked('/project', git(1))).toBe(true);
    expect(await logsTracked('/project', git(128, 'fatal: not a git repository (or any of the parent directories): .git\n'))).toBe(false);
  });

  it('counts a machine without git as untracked', async () => {
    const missing: GitRunner = async () => {
      throw new LaunchwrightError('dev.git.missing', 'git is not on PATH.');
    };
    expect(await logsTracked('/project', missing)).toBe(false);
  });

  it('fails on any other git error', async () => {
    await expect(logsTracked('/project', git(128, 'fatal: bad config line 1\n'))).rejects.toMatchObject({ code: 'dev.logs.check' });
  });

  it('asks git about the log folder of the checkout', async () => {
    const calls: Array<[string[], string]> = [];
    await logsTracked('/project', async (args, cwd) => {
      calls.push([args, cwd]);
      return { code: 0, stdout: '', stderr: '' };
    });
    expect(calls).toEqual([[['check-ignore', '-q', join('.lw', 'run', 'logs')], '/project']]);
  });
});
