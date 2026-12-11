import { spawn, spawnSync } from 'node:child_process';
import { LaunchwrightError, messageOf, systemClock, z } from '@launchwrighthq/kernel';
import { exitStopStep, type Platform, type StopStep, stopStep, toolSpawnOptions } from './platform.mts';
import { readinessConfig } from './readiness.mts';
import { childLines } from '@launchwrighthq/kernel/args';

/** The number of output lines that an error message keeps. */
export const TAIL_LINES = 20;

/** The time that a tool gets after the stop request before the forced stop: the default of key `killGraceMs`. */
const KILL_GRACE_MS = 3000;

/** The time that the last output lines get to arrive after the tool exits: the default of key `exitDrainMs`. */
const EXIT_DRAIN_MS = 250;

/** Config keys that every tool driver shares. */
export const toolConfig = z.strictObject({
  /** The path or name of the tool binary. */
  binary: z.string().min(1),
  /** The time that `open()` waits for the URL. */
  timeoutMs: z.number().int().positive().default(30_000),
  /** The time that the tool gets after the stop request before the forced stop. */
  killGraceMs: z.number().int().positive().default(KILL_GRACE_MS),
  /** The time that the last output lines get to arrive after the tool exits. */
  exitDrainMs: z.number().int().nonnegative().default(EXIT_DRAIN_MS),
  /** Env vars added to the tool's env. Each value of 8 or more characters is redacted from errors. */
  env: z.record(z.string(), z.string()).default({}),
  /** The readiness check after the URL, or `off`. Section `tunnel.readiness` fills it. */
  readiness: readinessConfig.prefault({}),
  /** The host that the tunnel points at. Section key `tunnel.targetHost` fills it. */
  targetHost: z.string().min(1).default('127.0.0.1'),
});
export type ToolConfig = z.infer<typeof toolConfig>;

/** `<host>:<port>` of the local server that a tunnel points at. An IPv6 host gets its brackets. */
export function targetAddress(host: string, port: number): string {
  return `${host.includes(':') ? `[${host}]` : host}:${port}`;
}

/** The URL of the local server that a tunnel points at. */
export function targetUrl(host: string, port: number): string {
  return `http://${targetAddress(host, port)}`;
}

/** One tool run: the binary, its arguments and the extra env. */
export interface ToolSpec {
  /** The driver name, for messages. */
  driver: string;
  binary: string;
  /** The driver key that names the binary, for the message of a missing binary. Default `binary`. */
  binaryKey?: string;
  args: string[];
  env: Record<string, string>;
  timeoutMs: number;
  /** The platform that decides the spawn options and the stop steps. */
  platform: Platform;
  /** Values of `args` that an error message and its context must not hold, such as an auth key. */
  secrets?: string[];
  /** Gets each output line of `runTool` as it arrives, such as a login link. */
  onLine?: (line: string, stream: Stream) => void;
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

/** The values to redact: every secret and every extra env value, longest first so a substring does not win. */
export function hiddenValues(spec: Pick<ToolSpec, 'env' | 'secrets'>): string[] {
  const env = Object.values(spec.env).filter((v) => v.length >= MIN_REDACT_LENGTH);
  return [...env, ...(spec.secrets ?? []).filter((v) => v !== '')].sort((a, b) => b.length - a.length);
}

/** The arguments of `spec` for a message: each secret is `[redacted]`. */
function shownArgs(spec: ToolSpec): string[] {
  const secrets = (spec.secrets ?? []).filter((v) => v !== '');
  return spec.args.map((arg) => secrets.reduce((text, secret) => text.split(secret).join('[redacted]'), arg));
}

export function exitText(code: number | null, signal: NodeJS.Signals | null): string {
  return signal ? `signal ${signal}` : `code ${code ?? 'unknown'}`;
}

/** `message` and the last lines of each stream in `tails`, with the stream name. A stream with no line is left out. */
export function withTail(message: string, tails: Partial<Record<Stream, string[]>>): string {
  const streams = Object.keys(tails) as Stream[];
  const parts = streams.flatMap((s) => (tails[s]?.length ? [`Last ${s} lines:\n${tails[s].join('\n')}`] : []));
  return parts.length === 0 ? `${message} It wrote nothing to ${streams.join(' or ')}.` : `${message} ${parts.join('\n')}`;
}

export function spawnError(spec: ToolSpec, err: Error): LaunchwrightError {
  const code = (err as NodeJS.ErrnoException).code;
  if (code === 'ENOENT' || code === 'EACCES') {
    return new LaunchwrightError(
      'tunnel.binary.missing',
      `Cannot start ${spec.driver}: binary "${spec.binary}" was not found or is not executable. Install it or set tunnel.drivers.${spec.driver}.${spec.binaryKey ?? 'binary'}.`,
      { cause: err, context: { driver: spec.driver, binary: spec.binary } },
    );
  }
  return new LaunchwrightError('tunnel.spawn', `Cannot start ${spec.driver} (${spec.binary}): ${err.message}`, {
    cause: err,
    context: { driver: spec.driver, binary: spec.binary },
  });
}

/** Resolves with true when `p` settles within `ms`, else with false. */
export async function within(p: Promise<unknown>, ms: number): Promise<boolean> {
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

/** Runs one stop step. A signal to a process group that is gone throws `ESRCH`. */
export type StopRunner = (step: StopStep) => void;

/** Sends the signal of a step, or runs its command to the end. The exit code of the command is no error: the wait after it decides. */
export const runStopStep: StopRunner = (step) => {
  if (step.kind === 'signal') {
    process.kill(step.pid, step.signal);
    return;
  }
  const done = spawnSync(step.file, step.args, { stdio: 'ignore', windowsHide: true });
  if (done.error) throw done.error;
};

/**
 * Tool processes that still run. A tool runs apart from the terminal, so a Ctrl-C there does not
 * reach it. While a tool runs, one 'exit' listener stops each tool with its child processes when
 * this process exits. The listener goes when the last tool closes.
 */
const live = new Set<ToolProcess>();

function stopLive(): void {
  for (const q of live) q.stopAtExit();
}

function track(p: ToolProcess): void {
  if (live.size === 0) process.on('exit', stopLive);
  live.add(p);
  void p.closed.then(() => {
    live.delete(p);
    if (live.size === 0) process.off('exit', stopLive);
  });
}

/** The part of a child process that `ToolProcess` reads. */
export interface ToolChild {
  readonly pid?: number | undefined;
  once(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  once(event: 'close', listener: () => void): unknown;
}

/** A tool process. `stop()` ends it with its child processes by the steps of its platform. */
export class ToolProcess {
  private isClosed = false;
  /** Resolves when the tool process has exited. A child of the tool can still hold its output. */
  readonly exit: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  /** Resolves when the output of the tool and of every child is closed. */
  readonly closed: Promise<void>;

  constructor(
    private readonly child: ToolChild,
    private readonly spec: Pick<ToolSpec, 'driver' | 'platform' | 'killGraceMs'>,
    private readonly run: StopRunner = runStopStep,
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

  /** True after the tool and each child process closed their output. */
  get ended(): boolean {
    return this.isClosed;
  }

  /** Asks the tool and its child processes to stop, then forces the stop after the grace time. */
  async stop(): Promise<void> {
    if (this.isClosed || this.child.pid === undefined) return;
    const grace = this.spec.killGraceMs ?? KILL_GRACE_MS;
    this.send(stopStep(this.spec.platform, this.child.pid, 'ask'));
    if (await within(this.closed, grace)) return;
    this.send(stopStep(this.spec.platform, this.child.pid, 'force'));
    if (await within(this.closed, grace)) return;
    throw new LaunchwrightError('tunnel.kill', `${this.spec.driver} (pid ${this.child.pid}) did not stop after the forced stop.`, {
      context: { driver: this.spec.driver, pid: this.child.pid },
    });
  }

  /** The stop when this process exits: one step, with no wait. */
  stopAtExit(): void {
    if (this.child.pid !== undefined) this.send(exitStopStep(this.spec.platform, this.child.pid));
  }

  /** Runs one stop step. A tool that is already gone is not an error. */
  private send(step: StopStep): void {
    const pid = this.child.pid;
    if (pid === undefined || this.isClosed) return;
    try {
      this.run(step);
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
 * Starts a long-running tool and resolves when `watch.match` finds the URL.
 * Rejects with `tunnel.exited` (the tool exited first, with the last 20 stderr lines),
 * `tunnel.timeout`, or `tunnel.binary.missing`. The tool and its child processes stop on every rejection.
 */
export function startTool(spec: ToolSpec, watch: Watch): Promise<{ url: string; proc: ToolProcess }> {
  const tail = new LineTail(hiddenValues(spec));
  const context = { driver: spec.driver, binary: spec.binary, args: shownArgs(spec) };
  return new Promise((resolve, reject) => {
    let settled = false;
    // The budget `spec.timeoutMs` covers the wait for the URL only. After it, the tool runs until `stop()`.
    const child = spawn(spec.binary, spec.args, {
      env: { ...process.env, ...spec.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      ...toolSpawnOptions(spec.platform),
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
  const tail = new LineTail(hiddenValues(spec));
  const outTail = new LineTail(hiddenValues(spec));
  const context = { driver: spec.driver, binary: spec.binary, args: shownArgs(spec) };
  const command = `${spec.driver} ${shownArgs(spec).join(' ')}`;
  return new Promise((resolve, reject) => {
    let settled = false;
    const out: string[] = [];
    const child = spawn(spec.binary, spec.args, {
      env: { ...process.env, ...spec.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      ...toolSpawnOptions(spec.platform),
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
        withTail(`${command} did not end within ${spec.timeoutMs} ms.`, { stderr: tail.lines(), stdout: outTail.lines() }),
        { context: { ...context, stderr: tail.lines(), stdout: outTail.lines() } },
      );
      proc.stop().then(
        () => settle(err),
        (stopErr: unknown) => settle(new LaunchwrightError(err.code, err.message, { cause: stopErr, context: err.context })),
      );
    });
    child.once('error', (err) => settle(spawnError(spec, err)));
    childLines(child, (line, stream) => {
      spec.onLine?.(line, stream);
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
          withTail(`${command} failed with ${exitText(code, signal)}.`, { stderr: tail.lines(), stdout: outTail.lines() }),
          { context: { ...context, code, signal, stderr: tail.lines(), stdout: outTail.lines() } },
        ),
      );
    });
  });
}
