// The run guard: a small process beside `lw dev` that holds the
// process groups of the surfaces and the tunnel tools. Each group runs detached, so it outlives a
// `lw dev` that ends without a teardown (SIGKILL, a crash). The guard then reads the end of its
// pipe, sends SIGTERM to each group, and SIGKILL to each group that still lives `killAfterMs`
// later. The broker and its tunnel thus end with the run, and a rented host ends by its watchdog.
// The guard exits when every group has ended. On Windows it holds process trees: each line
// carries the `taskkill` steps of its tree, and the guard runs them in place of the signals.
import { type ChildProcess, spawn } from 'node:child_process';
import type { Socket } from 'node:net';
import type { Platform } from '@launchwrighthq/tunnel';
import { KILL_AFTER_MS } from '../config.mts';
import { hostPlatform } from './host.mts';
import { guardLine } from './process-platform.mts';

// Plain JavaScript for `node -e`. A line `+<pgid>` adds a group, `-<pgid>` removes one, `exit`
// ends the guard and signals nothing. The end of stdin without `exit` means `lw dev` died.
// A line `+<pid> <json>` adds a process tree with its stop steps `ask` and `force`. A group
// leaves the guard on ESRCH (it ended) or EPERM (no longer a group of this user) only. Any other
// error keeps the group and writes one line to stderr, the terminal of the run.
const GUARD_SCRIPT = `
const { spawnSync } = require('node:child_process');
const groups = new Map();
const killAfterMs = Number(process.argv[1]);
let buffer = '';
let closed = false;
let stderrOpen = true;
process.stderr.on('error', () => { stderrOpen = false; });
const report = (line) => {
  if (stderrOpen) process.stderr.write('lw dev run guard: ' + line + '\\n');
};
const run = (step) => {
  if (step.kind === 'signal') return process.kill(step.pid, step.signal);
  const r = spawnSync(step.file, step.args, { stdio: 'ignore', windowsHide: true, timeout: killAfterMs });
  if (r.error) throw r.error;
};
const send = (stage) => {
  for (const [g, steps] of groups) {
    try {
      if (stage === 'check') process.kill(steps ? g : -g, 0);
      else if (steps) run(steps[stage]);
      else process.kill(-g, stage === 'force' ? 'SIGKILL' : 'SIGTERM');
    } catch (cause) {
      if (cause.code === 'ESRCH' || cause.code === 'EPERM') groups.delete(g);
      else report('the ' + stage + ' step of ' + g + ' failed: ' + cause.message);
    }
  }
};
const parseSteps = (text) => {
  if (text === '') return null;
  try {
    const s = JSON.parse(text);
    return s && s.ask && s.force ? s : null;
  } catch (cause) {
    if (cause instanceof SyntaxError) return null; // A line that is no JSON holds a process group.
    throw cause;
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
    const space = line.indexOf(' ');
    const pgid = Number(line.slice(1, space < 0 ? undefined : space));
    if (!Number.isInteger(pgid) || pgid <= 1) continue;
    if (line[0] === '+') groups.set(pgid, parseSteps(space < 0 ? '' : line.slice(space + 1)));
    if (line[0] === '-') groups.delete(pgid);
  }
});
process.stdin.on('end', () => {
  if (closed) return;
  send('ask');
  const started = Date.now();
  const check = () => {
    send('check');
    if (groups.size === 0) process.exit(0);
    if (Date.now() - started < killAfterMs) return;
    send('force');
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
  /** Holds the process group `pgid`, or the process tree of `pgid` on Windows. */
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
 * breaks; the run goes on without it. `platform` picks what `add` holds: a process group, or a
 * process tree on Windows.
 */
export function startRunGuard(onError: (line: string) => void, killAfterMs = KILL_AFTER_MS, platform: Platform = hostPlatform()): RunGuard {
  // No timeout: the guard lives as long as the run, and ends itself when its groups end.
  // stderr is the terminal of the run, so a failed stop step after a crash still shows.
  const child: ChildProcess = spawn(process.execPath, guardArgs(killAfterMs), { detached: true, windowsHide: true, stdio: ['pipe', 'ignore', 'inherit'] });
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
    add: (pgid) => write(guardLine(platform, pgid)),
    remove: (pgid) => write(`-${pgid}`),
    close: () => {
      write('exit');
      child.stdin?.end();
    },
  };
}
