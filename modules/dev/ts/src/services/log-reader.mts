// `lw dev logs`: the last lines of the log files of a run, in time order, and a follow of new lines.
import { open, readdir, stat } from 'node:fs/promises';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import { standsFor } from './replicas.mts';
import { logFile } from './surface-logs.mts';

export interface LogLine {
  /** The ISO time of the line, or empty for a line without one. */
  time: string;
  surface: string;
  text: string;
}

const TIMED = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z) (.*)$/;

function parseLine(surface: string, line: string): LogLine {
  const m = TIMED.exec(line);
  return m ? { time: m[1]!, surface, text: m[2]! } : { time: '', surface, text: line };
}

/** The surfaces with a log file in `dir`, sorted. A missing folder has none. */
export async function loggedSurfaces(dir: string): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new LaunchwrightError('dev.logs.read', `Cannot read ${dir}.`, { cause });
  }
  return names.filter((n) => n.endsWith('.log')).map((n) => n.slice(0, -'.log'.length)).sort();
}

/**
 * The surfaces that `names` pick from `all`: a surface by its name, and an app or a module by its
 * surfaces `<name>.<process>`. A surface name also picks its copies `<name>-<i>`. No name picks
 * every surface. Throws `dev.logs.unknown` for a name with no log file.
 */
export function pickLogs(all: string[], names: string[]): string[] {
  if (names.length === 0) return all;
  const picks = (name: string, s: string): boolean => standsFor(name, s);
  const unknown = names.filter((n) => !all.some((s) => picks(n, s)));
  if (unknown.length > 0) {
    throw new LaunchwrightError('dev.logs.unknown', `No log file for ${unknown.join(', ')}. Logged surfaces: ${all.join(', ') || 'none'}.`, { context: { unknown } });
  }
  return all.filter((s) => names.some((n) => picks(n, s)));
}

/**
 * The lines of each surface (the older file first), merged in time order: the last `count` lines.
 * `offsets` holds the byte length of each file as read, so a follow starts where the tail ends.
 */
export async function tailLogs(dir: string, surfaces: string[], count: number): Promise<{ lines: LogLine[]; offsets: Record<string, number> }> {
  const lines: LogLine[] = [];
  const offsets: Record<string, number> = {};
  for (const surface of surfaces) {
    const file = logFile(dir, surface);
    const current = (await readTextOrNull(file)) ?? '';
    offsets[surface] = Buffer.byteLength(current);
    const text = `${(await readTextOrNull(`${file}.1`)) ?? ''}${current}`;
    for (const line of text.split('\n')) if (line !== '') lines.push(parseLine(surface, line));
  }
  // A stable sort keeps the file order of lines with the same time.
  lines.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  return { lines: count <= 0 ? [] : lines.slice(-count), offsets };
}

/** The size of a file, or 0 when it does not exist. */
async function sizeOf(file: string): Promise<number> {
  try {
    return (await stat(file)).size;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return 0;
    throw new LaunchwrightError('dev.logs.read', `Cannot read ${file}.`, { cause });
  }
}

async function readFrom(file: string, from: number, to: number): Promise<string> {
  const handle = await open(file, 'r');
  try {
    const buf = Buffer.alloc(to - from);
    const { bytesRead } = await handle.read(buf, 0, buf.length, from);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
}

export interface FollowOptions {
  /** The surfaces to follow. `undefined` follows every log file, also one that a later surface makes. */
  surfaces?: string[];
  /** The byte offset to start at per surface, as `tailLogs` gives it; a surface outside it starts at 0. Default: the end of each file. */
  offsets?: Record<string, number>;
  signal: AbortSignal;
  clock?: Clock;
  /** The time between two reads. Default 200 ms. */
  pollMs?: number;
  emit: (line: LogLine) => void;
}

/**
 * Gives each new complete line of the log files until `signal` aborts. It starts at `offsets`,
 * else at the end of each file, and at 0 in a file that appears later. A file that is smaller than at the last read was rotated: the read starts again at 0.
 */
export async function followLogs(dir: string, opts: FollowOptions): Promise<void> {
  const clock = opts.clock ?? systemClock;
  const offsets = new Map<string, number>();
  const partial = new Map<string, string>();
  const current = async (): Promise<string[]> => opts.surfaces ?? (await loggedSurfaces(dir));
  for (const s of await current()) offsets.set(s, opts.offsets ? (opts.offsets[s] ?? 0) : await sizeOf(logFile(dir, s)));
  while (!opts.signal.aborted) {
    for (const surface of await current()) {
      const file = logFile(dir, surface);
      const size = await sizeOf(file);
      let from = offsets.get(surface) ?? 0;
      if (size < from) from = 0;
      if (size === from) continue;
      const text = (partial.get(surface) ?? '') + (await readFrom(file, from, size));
      offsets.set(surface, size);
      const parts = text.split('\n');
      partial.set(surface, parts.pop() ?? '');
      for (const line of parts) if (line !== '') opts.emit(parseLine(surface, line));
    }
    await clock.sleep(opts.pollMs ?? 200, opts.signal).catch((cause: unknown) => {
      if (!opts.signal.aborted) throw new LaunchwrightError('dev.logs.follow', 'Cannot wait for new log lines.', { cause });
    });
  }
}
