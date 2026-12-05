import { type ChildProcess, spawn } from 'node:child_process';
import { LaunchwrightError, messageOf, systemClock, z } from '@launchwrighthq/kernel';
import { readinessConfig } from './readiness.mts';
import { childLines } from '@launchwrighthq/kernel/args';

/** The number of output lines that an error message keeps. */
export const TAIL_LINES = 20;

/** The time that a tool gets after SIGTERM before SIGKILL: the default of key `killGraceMs`. */
const KILL_GRACE_MS = 3000;

/** The time that the last output lines get to arrive after the tool exits: the default of key `exitDrainMs`. */
const EXIT_DRAIN_MS = 250;

/** Config keys that every tool driver shares. */
export const toolConfig = z.strictObject({
  /** The path or name of the tool binary. */
  binary: z.string().min(1),
  /** The time that `open()` waits for the URL. */
  timeoutMs: z.number().int().positive().default(30_000),
  /** The time that the tool gets after SIGTERM before SIGKILL. */
  killGraceMs: z.number().int().positive().default(KILL_GRACE_MS),
  /** The time that the last output lines get to arrive after the tool exits. */
  exitDrainMs: z.number().int().nonnegative().default(EXIT_DRAIN_MS),
  /** Env vars added to the tool's env. Each value of 8 or more characters is redacted from errors. */
  env: z.record(z.string(), z.string()).default({}),
  /** The readiness check after the URL, or `off`. Section `tunnel.readiness` fills it. */
  readiness: readinessConfig.prefault({}),
});
export type ToolConfig = z.infer<typeof toolConfig>;

/** One tool run: the binary, its arguments and the extra env. */
export interface ToolSpec {
  /** The driver name, for messages. */
  driver: string;
  binary: string;
  args: string[];
  env: Record<string, string>;
  timeoutMs: number;
  /** Default 3000 (driver key `killGraceMs`). */
  killGraceMs?: number;
  /** Default 250 (driver key `exitDrainMs`). */
  exitDrainMs?: number;
}

/** The kill grace and the exit drain of a tool driver config, for its `ToolSpec`. */
export function toolTimes(cfg: Pick<ToolConfig, 'killGraceMs' | 'exitDrainMs'>): Pick<ToolSpec, 'killGraceMs' | 'exitDrainMs'> {
  return { killGraceMs: cfg.killGraceMs, exitDrainMs: cfg.exitDrainMs };
}

export type Stream = 'stdout' | 'stderr';

/** The last N lines of output that are not blank, with the given values replaced by `[redacted]`. */
export class LineTail {
  private readonly buf: string[] = [];

  constructor(
    private readonly hide: string[],
    private readonly max = TAIL_LINES,
  ) {}

  push(line: string): void {
    if (line.trim() === '') return;
    let clean = line;
    for (const v of this.hide) clean = clean.split(v).join('[redacted]');
    this.buf.push(clean);
    if (this.buf.length > this.max) this.buf.shift();
  }

  lines(): string[] {
    return [...this.buf];
  }
}

/**
 * Extra env values shorter than this are not redacted. A short value such as `1` or `true` is a
 * flag, not a secret, and redacting it would also break every word that contains it.
 */
const MIN_REDACT_LENGTH = 8;

/** The values to redact: every extra env value, longest first so a substring does not win. */
function hiddenValues(env: Record<string, string>): string[] {
  return Object.values(env)
    .filter((v) => v.length >= MIN_REDACT_LENGTH)
    .sort((a, b) => b.length - a.length);
}

function exitText(code: number | null, signal: NodeJS.Signals | null): string {
  return signal ? `signal ${signal}` : `code ${code ?? 'unknown'}`;
}

/** `message` and the last lines of each stream in `tails`, with the stream name. A stream with no line is left out. */
function withTail(message: string, tails: Partial<Record<Stream, string[]>>): string {
  const streams = Object.keys(tails) as Stream[];
  const parts = streams.flatMap((s) => (tails[s]?.length ? [`Last ${s} lines:\n${tails[s].join('\n')}`] : []));
  return parts.length === 0 ? `${message} It wrote nothing to ${streams.join(' or ')}.` : `${message} ${parts.join('\n')}`;
}

function spawnError(spec: ToolSpec, err: Error): LaunchwrightError {
  const code = (err as NodeJS.ErrnoException).code;
  if (code === 'ENOENT' || code === 'EACCES') {
    return new LaunchwrightError(
      'tunnel.binary.missing',
      `Cannot start ${spec.driver}: binary "${spec.binary}" was not found or is not executable. Install it or set tunnel.drivers.${spec.driver}.binary.`,
      { cause: err, context: { driver: spec.driver, binary: spec.binary } },
    );
  }
  return new LaunchwrightError('tunnel.spawn', `Cannot start ${spec.driver} (${spec.binary}): ${err.message}`, {
    cause: err,
    context: { driver: spec.driver, binary: spec.binary },
  });
}

/** Resolves with true when `p` settles within `ms`, else with false. */
async function within(p: Promise<unknown>, ms: number): Promise<boolean> {
  const wait = new AbortController();
  // The abort after the race only ends the wait, so its rejection gives false as the expiry does.
  const expired = systemClock.sleep(ms, wait.signal).then(
    () => false,
    () => false,
  );
  try {
    return await Promise.race([p.then(() => true), expired]);
  } finally {
    wait.abort();
  }
}

/** Calls `onExpire` after `ms`, unless the returned controller aborts first. */
function deadline(ms: number, onExpire: () => void): AbortController {
  const budget = new AbortController();
  void systemClock.sleep(ms, budget.signal).then(onExpire, (cause: unknown) => {
    // An abort means the work ended within its budget. Any other rejection is a bug.
    if (!budget.signal.aborted) throw cause;
  });
  return budget;
}

/**
 * Tool processes that still run. A tool runs in its own process group, so a Ctrl-C in the terminal
 * does not reach it. While a tool runs, one 'exit' listener sends SIGTERM to each group when this
 * process exits. The listener goes when the last tool closes.
 */
const live = new Set<ToolProcess>();

function stopLive(): void {
  for (const q of live) q.signal('SIGTERM');
}

function track(p: ToolProcess): void {
  if (live.size === 0) process.on('exit', stopLive);
  live.add(p);
  void p.closed.then(() => {
    live.delete(p);
    if (live.size === 0) process.off('exit', stopLive);
  });
}

/** A tool process that runs in its own process group. */
export class ToolProcess {
  private isClosed = false;
  /** Resolves when the tool process has exited. A child of the tool can still hold its output. */
  readonly exit: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  /** Resolves when the output of the tool and of every child is closed. */
  readonly closed: Promise<void>;

  constructor(
    private readonly child: ChildProcess,
    private readonly spec: ToolSpec,
  ) {
    this.exit = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
    this.closed = new Promise((resolve) => {
      child.once('close', () => {
        this.isClosed = true;
        resolve();
      });
    });
    if (child.pid !== undefined) track(this);
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  /** Sends SIGTERM to the process group, then SIGKILL after a grace time. */
  async stop(): Promise<void> {
    if (this.isClosed || this.child.pid === undefined) return;
    const grace = this.spec.killGraceMs ?? KILL_GRACE_MS;
    this.signal('SIGTERM');
    if (await within(this.closed, grace)) return;
    this.signal('SIGKILL');
    if (await within(this.closed, grace)) return;
    throw new LaunchwrightError('tunnel.kill', `${this.spec.driver} (pid ${this.child.pid}) did not stop after SIGKILL.`, {
      context: { driver: this.spec.driver, pid: this.child.pid },
    });
  }

  /** Sends a signal to the whole group. A group that is already gone is not an error. */
  signal(sig: NodeJS.Signals): void {
    const pid = this.child.pid;
    if (pid === undefined || this.isClosed) return;
    try {
      process.kill(-pid, sig);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ESRCH') return;
      throw new LaunchwrightError('tunnel.kill', `Cannot stop ${this.spec.driver} (pid ${pid}): ${messageOf(err)}`, {
        cause: err,
        context: { driver: this.spec.driver, pid },
      });
    }
  }
}

/** What a driver does with each output line while it waits for the URL. */
export interface Watch {
  /** Returns the URL when the line holds it. */
  match(line: string, stream: Stream): string | undefined;
  /** Returns text to keep for the error message, for lines on stdout that report an error. */
  note?(line: string, stream: Stream): string | undefined;
}

/**
 * Starts a long-running tool in its own process group and resolves when `watch.match` finds the URL.
 * Rejects with `tunnel.exited` (the tool exited first, with the last 20 stderr lines),
 * `tunnel.timeout`, or `tunnel.binary.missing`. The process group is stopped on every rejection.
 */
export function startTool(spec: ToolSpec, watch: Watch): Promise<{ url: string; proc: ToolProcess }> {
  const tail = new LineTail(hiddenValues(spec.env));
  const context = { driver: spec.driver, binary: spec.binary, args: spec.args };
  return new Promise((resolve, reject) => {
    let settled = false;
    // The budget `spec.timeoutMs` covers the wait for the URL only. After it, the tool runs until `stop()`.
    const child = spawn(spec.binary, spec.args, {
      env: { ...process.env, ...spec.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    const proc = new ToolProcess(child, spec);
    const fail = (err: LaunchwrightError): void => {
      if (settled) return;
      settled = true;
      timer.abort();
      proc.stop().then(
        () => reject(err),
        (stopErr: unknown) => reject(new LaunchwrightError(err.code, err.message, { cause: stopErr, context: err.context })),
      );
    };
    const timer = deadline(spec.timeoutMs, () => {
      fail(
        new LaunchwrightError(
          'tunnel.timeout',
          withTail(`${spec.driver} gave no URL within ${spec.timeoutMs} ms.`, { stderr: tail.lines() }),
          { context: { ...context, stderr: tail.lines() } },
        ),
      );
    });

    child.once('error', (err) => fail(spawnError(spec, err)));
    childLines(child, (line, stream) => {
      if (stream === 'stderr') tail.push(line);
      const noted = watch.note?.(line, stream);
      if (noted !== undefined) tail.push(noted);
      if (settled) return;
      const url = watch.match(line, stream);
      if (url !== undefined) {
        settled = true;
        timer.abort();
        resolve({ url, proc });
      }
    });
    // A child of the tool can keep the output open, so wait for 'close' only a short time.
    void proc.exit.then(async ({ code, signal }) => {
      await within(proc.closed, spec.exitDrainMs ?? EXIT_DRAIN_MS);
      fail(
        new LaunchwrightError(
          'tunnel.exited',
          withTail(`${spec.driver} exited with ${exitText(code, signal)} before it gave a URL.`, { stderr: tail.lines() }),
          { context: { ...context, code, signal, stderr: tail.lines() } },
        ),
      );
    });
  });
}

/**
 * Runs a short tool command to its end and resolves with its stdout.
 * Rejects with `tunnel.command.failed` (exit code not 0, with the last 20 stderr and stdout lines),
 * `tunnel.timeout`, or `tunnel.binary.missing`.
 */
export function runTool(spec: ToolSpec): Promise<string> {
  const tail = new LineTail(hiddenValues(spec.env));
  const outTail = new LineTail(hiddenValues(spec.env));
  const context = { driver: spec.driver, binary: spec.binary, args: spec.args };
  return new Promise((resolve, reject) => {
    let settled = false;
    const out: string[] = [];
    const child = spawn(spec.binary, spec.args, {
      env: { ...process.env, ...spec.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    const proc = new ToolProcess(child, spec);
    const settle = (err: LaunchwrightError | undefined): void => {
      if (settled) return;
      settled = true;
      timer.abort();
      if (err) reject(err);
      else resolve(out.join('\n'));
    };
    let timedOut = false;
    const timer = deadline(spec.timeoutMs, () => {
      timedOut = true;
      const err = new LaunchwrightError(
        'tunnel.timeout',
        withTail(`${spec.driver} ${spec.args.join(' ')} did not end within ${spec.timeoutMs} ms.`, { stderr: tail.lines(), stdout: outTail.lines() }),
        { context: { ...context, stderr: tail.lines(), stdout: outTail.lines() } },
      );
      proc.stop().then(
        () => settle(err),
        (stopErr: unknown) => settle(new LaunchwrightError(err.code, err.message, { cause: stopErr, context: err.context })),
      );
    });
    child.once('error', (err) => settle(spawnError(spec, err)));
    childLines(child, (line, stream) => {
      if (stream === 'stderr') tail.push(line);
      else {
        out.push(line);
        outTail.push(line);
      }
    });
    child.once('close', (code, signal) => {
      // After the budget ran out, the stop ends the tool, and the timeout is the error to report.
      if (timedOut) return;
      if (code === 0) return settle(undefined);
      settle(
        new LaunchwrightError(
          'tunnel.command.failed',
          withTail(`${spec.driver} ${spec.args.join(' ')} failed with ${exitText(code, signal)}.`, { stderr: tail.lines(), stdout: outTail.lines() }),
          { context: { ...context, code, signal, stderr: tail.lines(), stdout: outTail.lines() } },
        ),
      );
    });
  });
}
