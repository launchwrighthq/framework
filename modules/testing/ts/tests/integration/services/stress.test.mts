import { getPriority } from 'node:os';
import { describe, expect, it } from 'vitest';
import { busyLoops } from '../../../src/services/stress.mts';

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw err;
  }
}

describe('busyLoops', () => {
  it('starts the busy loops at low priority and stops them all', async () => {
    const stress = busyLoops.start(2);
    expect(stress.pids).toHaveLength(2);
    for (const pid of stress.pids) expect(getPriority(pid)).toBe(19);
    await stress.stop();
    expect(stress.pids.filter(alive)).toEqual([]);
  });
});
