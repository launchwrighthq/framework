import { open, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { takeStaleLock, withFileLock } from '../../../src/services/files.mts';
import { driveUntil } from '../../support/clock.mts';
import { DEAD_PID, rejection, SELF_HOST, SELF_START, until } from '../../support/process.mts';
import { tempDir } from '../../support/project.mts';

/** The lock text of this process: it runs, so its lock is never stale. */
const STAMP = `${process.pid} ${SELF_START}\n`;
/** Each round gives the third waiter one more chance to find the lock file away. */
const ROUNDS = 200;

describe('withFileLock', () => {
  it('runs one holder at a time', async () => {
    const clock = fakeClock();
    const lock = join(await tempDir(), 'x.lock');
    const order: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const job = (name: string) =>
      withFileLock(
        lock,
        async () => {
          order.push(`${name} in`);
          await held;
          order.push(`${name} out`);
        },
        { clock, host: SELF_HOST },
      );
    const both = Promise.all([job('a'), job('b')]);
    await until(() => (order.length === 1 ? true : undefined), 'the first holder');
    await clock.advance(100);
    expect(order).toHaveLength(1);
    release();
    await driveUntil(clock, both, 25);
    // The lock gives no order between waiters, only that one holder runs at a time.
    const first = order[0]?.split(' ')[0] ?? '';
    const second = first === 'a' ? 'b' : 'a';
    expect(order).toEqual([`${first} in`, `${first} out`, `${second} in`, `${second} out`]);
  });

  it('takes a lock whose holder no longer runs', async () => {
    const lock = join(await tempDir(), 'x.lock');
    await writeFile(lock, `${DEAD_PID} \n`);
    expect(await withFileLock(lock, async () => 'ran', { timeoutMs: 200, clock: fakeClock(), host: SELF_HOST })).toBe('ran');
  });

  it('leaves the new lock of a waiter that took the stale lock first', async () => {
    const lock = join(await tempDir(), 'x.lock');
    const stale = `${DEAD_PID} \n`;
    // The first waiter takes the stale lock over before the second waiter acts.
    await writeFile(lock, STAMP);
    expect(await takeStaleLock(lock, stale, STAMP, { clock: fakeClock(), host: SELF_HOST })).toBe(false);
    expect(await readFile(lock, 'utf8')).toBe(STAMP);
    expect(await readdir(dirname(lock))).toEqual(['x.lock']);
  });

  it('replaces the stale lock file with the stamp of the caller', async () => {
    const lock = join(await tempDir(), 'x.lock');
    const stale = `${DEAD_PID} \n`;
    await writeFile(lock, stale);
    expect(await takeStaleLock(lock, stale, STAMP, { clock: fakeClock(), host: SELF_HOST })).toBe(true);
    expect(await readFile(lock, 'utf8')).toBe(STAMP);
    expect(await readdir(dirname(lock))).toEqual(['x.lock']);
  });

  it('keeps the lock file in place while a late waiter takes the stale lock over', async () => {
    const lock = join(await tempDir(), 'x.lock');
    const stale = `${DEAD_PID} \n`;
    // The first waiter holds the lock. The second waiter read the stale text before the first
    // waiter took it over. A third waiter tries to make the lock at the same time.
    await writeFile(lock, STAMP);
    const entered: number[] = [];
    for (let round = 0; round < ROUNDS && entered.length === 0; round += 1) {
      let done = false;
      const takeover = takeStaleLock(lock, stale, STAMP, { clock: fakeClock(), host: SELF_HOST }).finally(() => {
        done = true;
      });
      while (!done) {
        try {
          await (await open(lock, 'wx')).close();
          entered.push(round);
        } catch (cause) {
          if ((cause as NodeJS.ErrnoException).code !== 'EEXIST') throw cause;
        }
      }
      await takeover;
    }
    expect(entered).toEqual([]);
    expect(await readFile(lock, 'utf8')).toBe(STAMP);
  });

  it('gives a stale lock to one of three waiters at a time', async () => {
    const clock = fakeClock();
    const lock = join(await tempDir(), 'x.lock');
    await writeFile(lock, `${DEAD_PID} \n`);
    let inside = 0;
    let most = 0;
    const job = () =>
      withFileLock(
        lock,
        async () => {
          inside += 1;
          most = Math.max(most, inside);
          await readFile(lock, 'utf8');
          inside -= 1;
        },
        { clock, host: SELF_HOST },
      );
    await driveUntil(clock, Promise.all([job(), job(), job()]), 25);
    expect(most).toBe(1);
    expect(await readdir(dirname(lock))).toEqual([]);
  });

  it('fails with dev.lock.timeout while a live process holds it', async () => {
    const clock = fakeClock();
    const lock = join(await tempDir(), 'x.lock');
    await writeFile(lock, STAMP);
    const err = await driveUntil(clock, rejection(withFileLock(lock, async () => 'ran', { timeoutMs: 100, clock, host: SELF_HOST })), 25);
    expect(err.code).toBe('dev.lock.timeout');
    expect(await readFile(lock, 'utf8')).toContain(String(process.pid));
  });
});
