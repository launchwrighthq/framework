import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fakeClock, tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it, vi } from 'vitest';
import { followLogs, type LogLine, loggedSurfaces, pickLogs, tailLogs } from '../../../src/index.mts';

/** A log folder with the files `name -> text`. */
async function folder(files: Record<string, string>): Promise<string> {
  const dir = join(await tmpDir(), 'logs');
  await mkdir(dir);
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
  return dir;
}

const t = (s: number): string => `2026-11-19T10:00:0${s}.000Z`;

describe('loggedSurfaces', () => {
  it('lists the surfaces with a log file and none for a missing folder', async () => {
    const dir = await folder({ 'api.api.log': '', 'api.worker-2.log': '', 'api.api.log.1': '', 'notes.txt': '' });
    expect(await loggedSurfaces(dir)).toEqual(['api.api', 'api.worker-2']);
    expect(await loggedSurfaces(join(dir, 'missing'))).toEqual([]);
  });
});

describe('pickLogs', () => {
  const all = ['api.api', 'api.worker', 'api.worker-2', 'bot', 'gpu.broker'];

  it('picks a surface with its copies, and an app or module with its surfaces', () => {
    expect(pickLogs(all, ['api.worker'])).toEqual(['api.worker', 'api.worker-2']);
    expect(pickLogs(all, ['api.worker-2'])).toEqual(['api.worker-2']);
    expect(pickLogs(all, ['api'])).toEqual(['api.api', 'api.worker', 'api.worker-2']);
    expect(pickLogs(all, ['bot', 'gpu'])).toEqual(['bot', 'gpu.broker']);
    expect(pickLogs(all, [])).toEqual(all);
  });

  it('refuses a name with no log file', () => {
    expect(() => pickLogs(all, ['web'])).toThrow(expect.objectContaining({ code: 'dev.logs.unknown' }));
  });
});

describe('tailLogs', () => {
  it('merges the files in time order and keeps the last lines', async () => {
    const api = `${t(2)} api 2\n${t(4)} api 4\n`;
    const bot = `${t(1)} bot 1\n${t(3)} bot 3\n`;
    const dir = await folder({ 'api.log.1': `${t(0)} api 0\n`, 'api.log': api, 'bot.log': bot });
    const { lines, offsets } = await tailLogs(dir, ['api', 'bot'], 4);
    expect(lines.map((l) => `${l.surface}: ${l.text}`)).toEqual(['bot: bot 1', 'api: api 2', 'bot: bot 3', 'api: api 4']);
    expect(offsets).toEqual({ api: api.length, bot: bot.length });
    expect((await tailLogs(dir, ['api'], 10)).lines.map((l) => l.text)).toEqual(['api 0', 'api 2', 'api 4']);
  });
});

describe('followLogs', () => {
  it('gives each new complete line after the offsets, also after a rotation', async () => {
    const old = `${t(0)} old\n`;
    const dir = await folder({ 'api.log': old });
    const clock = fakeClock();
    const controller = new AbortController();
    const seen: LogLine[] = [];
    const follow = followLogs(dir, { offsets: { api: old.length }, signal: controller.signal, clock, pollMs: 100, emit: (l) => seen.push(l) });
    // Moves the clock one poll at a time until `count` lines arrived.
    const lines = (count: number): Promise<void> =>
      vi.waitFor(
        async () => {
          await clock.advance(100);
          if (seen.length < count) throw new Error(`${seen.length} of ${count} lines`);
        },
        { timeout: 10_000, interval: 10 },
      );
    await appendFile(join(dir, 'api.log'), `${t(1)} one\n${t(2)} half`);
    await writeFile(join(dir, 'bot.log'), `${t(3)} bot\n`);
    await lines(2);
    await appendFile(join(dir, 'api.log'), ' line\n');
    await lines(3);
    await writeFile(join(dir, 'api.log'), `${t(5)} after rotation\n`);
    await lines(4);
    controller.abort();
    await follow;
    expect(seen.map((l) => `${l.surface}: ${l.text}`)).toEqual(['api: one', 'bot: bot', 'api: half line', 'api: after rotation']);
  });
});
