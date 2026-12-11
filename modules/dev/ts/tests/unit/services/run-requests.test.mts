import { readdir } from 'node:fs/promises';
import { PLATFORMS, type Platform } from '@launchwrighthq/tunnel';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { REQUEST_POLL_MS } from '../../../src/config.mts';
import { askRun, requestDir, requestLabel, type RunRequest, takeRunRequests, watchRunRequests, writeRunRequest } from '../../../src/services/run-requests.mts';
import { rejection, until } from '../../support/process.mts';
import { tempDir } from '../../support/project.mts';

const NONCE = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const OTHER = '0f9e8d7c6b5a49382716f5e4d3c2b1a0';
const HOLDER = { pid: 4242, nonce: NONCE };

const watches: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(watches.splice(0).map((stop) => stop()));
});

/** The request files in `configDir`, or none before the first request. */
async function files(configDir: string): Promise<string[]> {
  return readdir(requestDir(configDir)).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return [];
    throw cause;
  });
}

describe('askRun', () => {
  it.each(['linux', 'darwin'] as Platform[])('sends the signal and writes no request file on %s', async (platform) => {
    const configDir = await tempDir();
    const sent: Array<[number, string]> = [];
    const kill = (pid: number, sig: NodeJS.Signals): void => void sent.push([pid, sig]);
    expect(await askRun(HOLDER, 'stop', { platform, configDir, kill })).toBe(true);
    expect(await askRun(HOLDER, 'hangup', { platform, configDir, kill })).toBe(true);
    expect({ sent, files: await files(configDir) }).toEqual({ sent: [[4242, 'SIGTERM'], [4242, 'SIGHUP']], files: [] });
  });

  it('writes a request file with the nonce in its name and sends no signal on win32', async () => {
    const configDir = await tempDir();
    const sent: string[] = [];
    expect(await askRun(HOLDER, 'stop', { platform: 'win32', configDir, kill: (_pid, sig) => void sent.push(sig) })).toBe(true);
    const names = await files(configDir);
    expect({ sent, count: names.length, name: names[0]?.slice(0, NONCE.length + 6) }).toEqual({ sent: [], count: 1, name: `${NONCE}.stop.` });
  });

  it('refuses a nonce that is no hex value with dev.request.nonce', async () => {
    const configDir = await tempDir();
    const err = await rejection(askRun({ pid: 4242, nonce: '../runs' }, 'stop', { platform: 'win32', configDir }));
    expect(err.code).toBe('dev.request.nonce');
  });
});

describe('takeRunRequests', () => {
  it('takes each request of its nonce once and leaves the requests of another holder', async () => {
    const configDir = await tempDir();
    await writeRunRequest(configDir, NONCE, 'hangup');
    await writeRunRequest(configDir, NONCE, 'hangup');
    await writeRunRequest(configDir, NONCE, 'stop');
    await writeRunRequest(configDir, OTHER, 'stop');
    expect((await takeRunRequests(configDir, NONCE)).sort()).toEqual(['hangup', 'hangup', 'stop']);
    expect(await takeRunRequests(configDir, NONCE)).toEqual([]);
    expect(await takeRunRequests(configDir, OTHER)).toEqual(['stop']);
  });

  it('gives no request before the first request file exists', async () => {
    expect(await takeRunRequests(await tempDir(), NONCE)).toEqual([]);
  });
});

describe('watchRunRequests', () => {
  it('takes a request at the poll time and not before it on win32', async () => {
    const configDir = await tempDir();
    const clock = fakeClock();
    const seen: RunRequest[] = [];
    watches.push(watchRunRequests({ platform: 'win32', configDir, nonce: NONCE, pollMs: REQUEST_POLL_MS, clock, on: (r) => seen.push(r) }));
    await writeRunRequest(configDir, NONCE, 'stop');
    await clock.advance(REQUEST_POLL_MS - 1);
    expect(seen).toEqual([]);
    await clock.advance(1);
    await until(() => (seen.length > 0 ? true : undefined), 'the request');
    expect({ seen, left: await files(configDir) }).toEqual({ seen: ['stop'], left: [] });
  });

  it.each(['linux', 'darwin'] as Platform[])('starts no poll on %s, where the signal arrives by itself', async (platform) => {
    const configDir = await tempDir();
    const clock = fakeClock();
    const seen: RunRequest[] = [];
    watches.push(watchRunRequests({ platform, configDir, nonce: NONCE, pollMs: REQUEST_POLL_MS, clock, on: (r) => seen.push(r) }));
    await writeRunRequest(configDir, NONCE, 'stop');
    await clock.advance(REQUEST_POLL_MS * 4);
    expect({ seen, left: (await files(configDir)).length }).toEqual({ seen: [], left: 1 });
  });
});

describe('requestLabel', () => {
  it('names the signal on linux and darwin, and the request on win32', () => {
    expect(PLATFORMS.map((p) => [requestLabel(p, 'stop'), requestLabel(p, 'hangup')])).toEqual([
      ['SIGTERM', 'SIGHUP'],
      ['SIGTERM', 'SIGHUP'],
      ['the stop request', 'the hangup request'],
    ]);
  });
});
