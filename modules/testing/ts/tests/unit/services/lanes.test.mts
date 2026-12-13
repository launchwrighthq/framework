import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { takeLane, withLane } from '../../../src/services/lanes.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

const LIVE = 101;
const OTHER = 202;
const DEAD = 303;
const alive = (pid: number): boolean => pid !== DEAD;

describe('takeLane', () => {
  it('gives lane 0 to the first run and writes its pid', async () => {
    const dir = await tmpDir();
    const lane = takeLane({ dir, pid: LIVE, alive });
    expect(lane.number).toBe(0);
    expect(await readFile(join(dir, '0.lock'), 'utf8')).toBe(String(LIVE));
  });

  it('gives lane 1 to a second run while lane 0 is held', async () => {
    const dir = await tmpDir();
    takeLane({ dir, pid: LIVE, alive });
    expect(takeLane({ dir, pid: OTHER, alive }).number).toBe(1);
  });

  it('takes over the lock of a process that ended', async () => {
    const dir = await tmpDir();
    await writeFile(join(dir, '0.lock'), String(DEAD));
    const lane = takeLane({ dir, pid: LIVE, alive });
    expect(lane.number).toBe(0);
    expect(await readFile(join(dir, '0.lock'), 'utf8')).toBe(String(LIVE));
  });

  it('frees the lane on release for the next run', async () => {
    const dir = await tmpDir();
    takeLane({ dir, pid: LIVE, alive }).release();
    expect(existsSync(join(dir, '0.lock'))).toBe(false);
    expect(takeLane({ dir, pid: OTHER, alive }).number).toBe(0);
  });

  it('skips a lane that another run takes over right now', async () => {
    const dir = await tmpDir();
    await writeFile(join(dir, '0.lock'), String(DEAD));
    await writeFile(join(dir, '0.takeover'), String(OTHER));
    expect(takeLane({ dir, pid: LIVE, alive }).number).toBe(1);
  });

  it('makes the lock folder when it is missing', async () => {
    const dir = join(await tmpDir(), 'lanes');
    expect(takeLane({ dir, pid: LIVE, alive }).number).toBe(0);
  });
});

describe('withLane', () => {
  it('leaves a signal that the caller handles to the caller and still guards the others', async () => {
    const dir = await tmpDir();
    const before = { term: process.listenerCount('SIGTERM'), int: process.listenerCount('SIGINT') };
    const during = await withLane(dir, async () => ({ term: process.listenerCount('SIGTERM'), int: process.listenerCount('SIGINT') }), { callerSignals: ['SIGTERM'] });
    expect(during).toEqual({ term: before.term, int: before.int + 1 });
    expect(existsSync(join(dir, '0.lock'))).toBe(false);
  });
});
