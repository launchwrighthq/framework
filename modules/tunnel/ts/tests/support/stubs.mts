import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';

/** The stub binaries. They print the real tools' output lines and never open a connection. */
export const BIN = join(import.meta.dirname, '..', '..', '..', 'fixtures', 'bin');

/** A new temp folder for the stub's args file and pid file. */
export async function scratch(): Promise<{ argsFile: string; pidFile: string; args(): Promise<string[]> }> {
  const dir = await mkdtemp(join(tmpdir(), 'lw-tunnel-'));
  const argsFile = join(dir, 'args');
  return {
    argsFile,
    pidFile: join(dir, 'pid'),
    async args() {
      const text = await readFile(argsFile, 'utf8');
      return text.trim().split('\n');
    },
  };
}

/** The pid that a stub writes to `file`, after the URL. The 30 s deadline only ends a hang on a loaded machine. */
export async function pidIn(file: string): Promise<number> {
  return vi.waitFor(
    async () => {
      const text = await readFile(file, 'utf8').catch((err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return '';
        throw err;
      });
      const pid = Number(text.trim());
      if (pid > 0) return pid;
      throw new Error(`no pid in ${file} after 30 s`);
    },
    { timeout: 30_000, interval: 25 },
  );
}

/** True while a process with this pid exists. */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw err;
  }
}

/** Waits up to `ms` for `pid` to end. Returns true when it ended. The 30 s default only ends a hang. */
export async function ended(pid: number, ms = 30_000): Promise<boolean> {
  return vi
    .waitFor(
      () => {
        if (alive(pid)) throw new Error(`pid ${pid} still runs`);
      },
      { timeout: ms, interval: 25 },
    )
    .then(
      () => true,
      () => !alive(pid),
    );
}

/** The error that a promise rejects with. Fails when it resolves. */
export async function rejection(p: Promise<unknown>): Promise<Error & { code?: string; context?: Record<string, unknown> }> {
  return p.then(
    () => {
      throw new Error('expected a rejection');
    },
    (e: unknown) => e as Error & { code?: string; context?: Record<string, unknown> },
  );
}
