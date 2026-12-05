import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface WorkerStart {
  pid: number;
  /** The text of `surfaces/worker-code.txt` at the start. */
  code: string;
}

/**
 * The starts that `surfaces/worker.mjs` recorded for one surface, or undefined before the first one.
 * `replica` is the `LW_REPLICA` of a copy. A surface without copies has none.
 */
export async function workerStarts(out: string, surface: string, replica?: number): Promise<WorkerStart[] | undefined> {
  const text = await readFile(join(out, `${surface}-${replica ?? 'none'}.starts`), 'utf8').catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return '';
    throw cause;
  });
  const rows = text
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [pid, code] = line.split(' ');
      return { pid: Number(pid), code: code ?? '' };
    });
  return rows.length > 0 ? rows : undefined;
}

/** A stand-in for the SIGHUP of the run process: `listen` is the `hangups` of the context, `fire` sends one. */
export function hangups(): { listen: (listener: () => void) => () => void; fire: () => void } {
  const listeners = new Set<() => void>();
  return {
    listen(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    fire() {
      for (const l of listeners) l();
    },
  };
}
