// A request to a running `lw dev` or `lw dev tunnel open`: stop, or look for a restart or reload
// request. Linux and macOS send a signal. A signal ends a Node process on Windows at once, with no
// drain, so there the command writes a request file with the nonce of the holder in its name, and
// the holder reads its request folder on a timer.
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { type Clock, LaunchwrightError, messageOf, systemClock } from '@launchwrighthq/kernel';
import type { Platform } from '@launchwrighthq/tunnel';
import { privateDir, removeFile, writeAtomic } from './files.mts';
import { signal } from './process.mts';

/** `stop` stands for SIGTERM, and `hangup` for SIGHUP. */
export type RunRequest = 'stop' | 'hangup';

const SIGNALS: Record<RunRequest, NodeJS.Signals> = { stop: 'SIGTERM', hangup: 'SIGHUP' };

/** How a message names a request that was sent: the signal, or the request file. */
export function requestLabel(platform: Platform, request: RunRequest): string {
  return platform === 'win32' ? `the ${request} request` : SIGNALS[request];
}

/** The folder of the request files, in the private config dir. */
export function requestDir(configDir: string): string {
  return join(configDir, 'requests');
}

/** Each request file is `<nonce>.<request>.<id>`, so two requests of one kind are two files. */
function prefix(nonce: string): string {
  if (!/^[0-9a-f]+$/.test(nonce)) throw new LaunchwrightError('dev.request.nonce', 'The nonce of the run is not a hex value. No request was written.');
  return `${nonce}.`;
}

/** Writes one request file for the holder with `nonce`. */
export async function writeRunRequest(configDir: string, nonce: string, request: RunRequest): Promise<void> {
  const dir = requestDir(configDir);
  await privateDir(dir);
  await writeAtomic(join(dir, `${prefix(nonce)}${request}.${randomUUID()}`), '', 0o600);
}

/** Reads and removes the request files of the holder with `nonce`. Gives one entry per file. */
export async function takeRunRequests(configDir: string, nonce: string): Promise<RunRequest[]> {
  const dir = requestDir(configDir);
  const mine = prefix(nonce);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new LaunchwrightError('dev.request.read', `Cannot read ${dir}.`, { cause });
  }
  const taken: RunRequest[] = [];
  // A name that ends in `.tmp` is a request that its writer has not renamed yet.
  for (const name of names.filter((n) => n.startsWith(mine) && !n.endsWith('.tmp')).sort()) {
    const request = name.slice(mine.length).split('.')[0];
    if (request !== 'stop' && request !== 'hangup') continue;
    await removeFile(join(dir, name));
    taken.push(request);
  }
  return taken;
}

export interface AskOptions {
  platform: Platform;
  configDir: string;
  /** Sends the signal on Linux and macOS. Default: `process.kill`. Windows never calls it. */
  kill?: (pid: number, sig: NodeJS.Signals) => void;
}

/**
 * Sends `request` to the holder: a request file on Windows, else the signal to its pid. Check the
 * holder against the run registry first. Gives false when the signal finds no process.
 */
export async function askRun(holder: { pid: number; nonce: string }, request: RunRequest, opts: AskOptions): Promise<boolean> {
  if (opts.platform === 'win32') {
    await writeRunRequest(opts.configDir, holder.nonce, request);
    return true;
  }
  if (opts.kill === undefined) return signal(holder.pid, SIGNALS[request]);
  opts.kill(holder.pid, SIGNALS[request]);
  return true;
}

export interface RequestWatch {
  platform: Platform;
  configDir: string;
  /** The nonce of this holder: the run nonce, or the nonce of its tunnel record. */
  nonce: string;
  /** The time between two reads of the request folder (`dev.limits.requestPollMs`). */
  pollMs: number;
  on: (request: RunRequest) => void;
  /** One line when a read fails. The watch goes on. */
  log?: (line: string) => void;
  clock?: Clock;
}

/**
 * Reads the request folder of this holder every `pollMs` and calls `on` for each request. Linux
 * and macOS start no timer: the signal arrives by itself. Gives the call that ends the watch.
 */
export function watchRunRequests(w: RequestWatch): () => Promise<void> {
  if (w.platform !== 'win32') return () => Promise.resolve();
  const clock = w.clock ?? systemClock;
  const ended = new AbortController();
  const poll = async (): Promise<void> => {
    for (;;) {
      await clock.sleep(w.pollMs, ended.signal).catch((cause: unknown) => {
        if (!ended.signal.aborted) throw new LaunchwrightError('dev.request.watch', 'The wait of the request watch failed.', { cause });
      });
      if (ended.signal.aborted) return;
      try {
        for (const request of await takeRunRequests(w.configDir, w.nonce)) w.on(request);
      } catch (cause) {
        if (!(cause instanceof LaunchwrightError)) throw cause;
        w.log?.(`run requests: ${cause.code}: ${messageOf(cause)}`);
      }
    }
  };
  const done = poll().catch((cause: unknown) => w.log?.(`run requests: the watch ended: ${messageOf(cause)}`));
  return async () => {
    ended.abort();
    await done;
  };
}
