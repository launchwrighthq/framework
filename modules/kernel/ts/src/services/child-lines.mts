import type { Readable } from 'node:stream';
import { createInterface } from 'node:readline';

/** The output streams of a child process. */
export type OutputStream = 'stdout' | 'stderr';

/** Calls `on` with each line of the stdout and the stderr of `child`, without the line end (`\n` or `\r\n`). */
export function childLines(child: { stdout?: Readable | null; stderr?: Readable | null }, on: (line: string, stream: OutputStream) => void): void {
  for (const stream of ['stdout', 'stderr'] as const) {
    const input = child[stream];
    if (input) createInterface({ input, crlfDelay: Infinity }).on('line', (line) => on(line, stream));
  }
}
