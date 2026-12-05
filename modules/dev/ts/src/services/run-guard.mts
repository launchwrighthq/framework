// The run guard: a small process beside `lw dev` that holds the
// process groups of the surfaces and the tunnel tools. Each group runs detached, so it outlives a
// `lw dev` that ends without a teardown (SIGKILL, a crash). The guard then reads the end of its
// pipe, sends SIGTERM to each group, and SIGKILL to each group that still lives `killAfterMs`
// later. The broker and its tunnel thus end with the run, and a rented host ends by its watchdog.
// The guard exits when every group has ended.
import { type ChildProcess, spawn } from 'node:child_process';
import type { Socket } from 'node:net';

/** The time from SIGTERM to SIGKILL of the groups of a dead run. */
const KILL_AFTER_MS = 10_000;

// Plain JavaScript for `node -e`. A line `+<pgid>` adds a group, `-<pgid>` removes one, `exit`
// ends the guard and signals nothing. The end of stdin without `exit` means `lw dev` died.
const GUARD_SCRIPT = `
const groups = new Set();
const killAfterMs = Number(process.argv[1]);
let buffer = '';
let closed = false;
const send = (sig) => {
  for (const g of groups) {
    try {
      process.kill(-g, sig);
    } catch (cause) {
      groups.delete(g); // ESRCH: the group ended; EPERM: it is no longer a group of this user.
    }
  }
};
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  for (let i = buffer.indexOf('\\n'); i >= 0; i = buffer.indexOf('\\n')) {
    const line = buffer.slice(0, i);
    buffer = buffer.slice(i + 1);
    if (line === 'exit') {
      closed = true;
      process.exit(0);
    }
    const pgid = Number(line.slice(1));
    if (!Number.isInteger(pgid) || pgid <= 1) continue;
    if (line[0] === '+') groups.add(pgid);
    if (line[0] === '-') groups.delete(pgid);
  }
});
process.stdin.on('end', () => {
  if (closed) return;
  send('SIGTERM');
  const started = Date.now();
  const check = () => {
    send(0);
    if (groups.size === 0) process.exit(0);
    if (Date.now() - started < killAfterMs) return;
    send('SIGKILL');
    process.exit(0);
  };
  check();
  setInterval(check, 200);
});
`;

/** The guard of one run. Each call writes one line to the guard; a dead guard ignores it. */
export interface RunGuard {
  /** The pid of the guard process. */
  readonly pid: number | undefined;
  /** Holds the process group `pgid`. */
  add(pgid: number): void;
  /** Forgets the process group `pgid`, after it ended. */
  remove(pgid: number): void;
  /** Ends the guard after a teardown. It signals no group. */
  close(): void;
}

/** The arguments of `node` that run the guard script: it reads its groups from stdin. */
export function guardArgs(killAfterMs = KILL_AFTER_MS): string[] {
  return ['-e', GUARD_SCRIPT, String(killAfterMs)];
}

/**
 * Starts the guard of a run. `onError` gets one line when the guard cannot start or its pipe
 * breaks; the run goes on without it.
 */
export function startRunGuard(onError: (line: string) => void, killAfterMs = KILL_AFTER_MS): RunGuard {
  // No timeout: the guard lives as long as the run, and ends itself when its groups end.
  const child: ChildProcess = spawn(process.execPath, guardArgs(killAfterMs), { detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
  let failed = false;
  const fail = (cause: Error): void => {
    if (failed) return;
    failed = true;
    onError(`run guard: ${cause.message}; a killed run leaves its surfaces running`);
  };
  child.once('error', fail);
  child.stdin?.on('error', fail);
  // The guard must not keep `lw dev` alive, and must not die with it.
  child.unref();
  (child.stdin as Socket | null)?.unref();
  const write = (line: string): void => {
    if (failed || child.stdin === null || child.stdin.destroyed) return;
    child.stdin.write(`${line}\n`);
  };
  return {
    pid: child.pid,
    add: (pgid) => write(`+${pgid}`),
    remove: (pgid) => write(`-${pgid}`),
    close: () => {
      write('exit');
      child.stdin?.end();
    },
  };
}
