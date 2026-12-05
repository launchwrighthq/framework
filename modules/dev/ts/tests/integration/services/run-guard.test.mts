import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';
import { guardArgs, startRunGuard } from '../../../src/services/run-guard.mts';
import { alive, until } from '../../support/process.mts';

const IDLE = 'setInterval(() => {}, 1000)';
const IGNORES_TERM = `process.on('SIGTERM', () => {}); ${IDLE}`;

const children: ChildProcess[] = [];
afterEach(() => {
  for (const c of children.splice(0)) {
    if (c.pid !== undefined && alive(c.pid)) process.kill(-c.pid, 'SIGKILL');
  }
});

/** A detached process: the leader of its own process group, as a surface or a tunnel tool runs. */
function group(script = IDLE): number {
  const child = spawn(process.execPath, ['-e', script], { detached: true, stdio: 'ignore' });
  children.push(child);
  return child.pid!;
}

/** The guard script with its pipe in the hand of the test, which plays `lw dev`. Gives the guard and its exit. */
function guard(killAfterMs: number): { g: ChildProcess; exit: Promise<unknown[]> } {
  const g = spawn(process.execPath, guardArgs(killAfterMs), { detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
  children.push(g);
  return { g, exit: once(g, 'exit') };
}

describe('guardArgs', () => {
  it('ends every held group when the pipe of the run closes without exit', async () => {
    const a = group();
    const b = group();
    const { g, exit } = guard(60_000);
    g.stdin!.end(`+${a}\n+${b}\n`);
    expect(await exit).toEqual([0, null]);
    await until(() => (!alive(a) && !alive(b) ? true : undefined), 'the held groups to end');
    expect({ a: alive(a), b: alive(b) }).toEqual({ a: false, b: false });
  });

  it('sends SIGKILL to a group that ignores SIGTERM after the wait', async () => {
    const stubborn = group(IGNORES_TERM);
    const { g, exit } = guard(300);
    g.stdin!.end(`+${stubborn}\n`);
    expect(await exit).toEqual([0, null]);
    await until(() => (!alive(stubborn) ? true : undefined), 'the stubborn group to end');
    expect(alive(stubborn)).toBe(false);
  });

  it('leaves a group alone after the run removes it', async () => {
    const kept = group();
    const { g, exit } = guard(60_000);
    g.stdin!.end(`+${kept}\n-${kept}\n`);
    expect(await exit).toEqual([0, null]);
    expect(alive(kept)).toBe(true);
  });
});

describe('startRunGuard', () => {
  it('signals no group after close at the end of a teardown', async () => {
    const kept = group();
    const errors: string[] = [];
    const g = startRunGuard((line) => errors.push(line));
    g.add(kept);
    g.close();
    await until(() => (!alive(g.pid!) ? true : undefined), 'the guard to exit');
    expect({ kept: alive(kept), errors }).toEqual({ kept: true, errors: [] });
  });
});
