// The supervisor of `lw dev`: one process group per surface, restart with backoff, and a drain
// that never sends SIGKILL to a surface that rents machines. On Windows a surface is a process
// tree, and `process-platform.mts` holds each difference.
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type Clock, LaunchwrightError, messageOf, systemClock } from '@launchwrighthq/kernel';
import { type StopStage, stopStep } from '@launchwrighthq/tunnel';
import { childLines } from '@launchwrighthq/kernel/args';
import { hostPlatform } from './host.mts';
import { forceAllowed, rentingNote, stopLabel, sweepStep } from './process-platform.mts';
import { type SurfaceHost, surfaceHost } from './surface-host.mts';

/** One process that the supervisor runs. `cmd` is a shell command. */
export interface ProcessSpec {
  name: string;
  cmd: string;
  cwd: string;
  env: Record<string, string>;
  /** Output without a prefix. Its exit ends the run, with its exit code. */
  foreground?: boolean;
  /** The time from SIGTERM to SIGKILL on a restart and in the drain. Default: `killAfterMs` of the supervisor. */
  stopTimeoutMs?: number;
}

export interface BackoffOptions {
  /** The first wait before a restart. */
  initialMs: number;
  /** The longest wait. */
  maxMs: number;
  /** A process that ran this long before it exited counts as healthy: the wait starts again at `initialMs`. */
  resetAfterMs: number;
}

/** 1 s, doubled after each crash up to 30 s, back to 1 s after 60 s of healthy run. */
export const DEFAULT_BACKOFF: BackoffOptions = { initialMs: 1000, maxMs: 30_000, resetAfterMs: 60_000 };

/** The wait before each restart of one process. */
export class Backoff {
  private delay: number;

  constructor(private readonly opts: BackoffOptions = DEFAULT_BACKOFF) {
    this.delay = opts.initialMs;
  }

  /** The wait before the next start, after a run of `uptimeMs`. */
  next(uptimeMs: number): number {
    if (uptimeMs >= this.opts.resetAfterMs) this.delay = this.opts.initialMs;
    const wait = this.delay;
    this.delay = Math.min(this.delay * 2, this.opts.maxMs);
    return wait;
  }
}

/** `drained`: a reload stopped it (`hold`), and it waits for `release`. */
export type SurfaceState = 'running' | 'backoff' | 'stopping' | 'stopped' | 'drained';

export interface SurfaceStatus {
  name: string;
  state: SurfaceState;
  pid?: number;
  restarts: number;
}

export interface SupervisorOptions {
  backoff?: Partial<BackoffOptions>;
  /** The time between SIGTERM and SIGKILL of a surface without `stopTimeoutMs`. Default 10 s. */
  killAfterMs?: number;
  /** Stop the run when one surface exits `crashes` times within `withinMs` (`dev.failFast`). */
  failFast?: { crashes: number; withinMs: number };
  /** One output line of a surface. Default: `[name] line` on stdout or stderr. */
  out?: (name: string, line: string, stream: 'stdout' | 'stderr', foreground: boolean) => void;
  /** One supervisor message. Default: stderr. */
  log?: (line: string) => void;
  /** A surface marks itself as renting with the file `<markDir>/<name>.renting` (env `LW_RENT_MARK`). */
  markDir?: string;
  /** Called after each start of a surface, with the pid of its process group leader. */
  onStart?: (name: string, pid: number) => void;
  /** Called after each crash of a surface, with its new restart count, before the backoff wait. */
  onRestart?: (name: string, restarts: number) => void;
  /** Called after each exit of a surface, with the pid of its process group leader. */
  onEnd?: (name: string, pid: number) => void;
  shell?: string;
  /** The shell, the stop and the alive check of a surface. Default: `surfaceHost` of the platform of this machine. */
  host?: SurfaceHost;
  /** The time source of the restart waits and the drain. Default: `systemClock`. */
  clock?: Clock;
}

interface Slot {
  spec: ProcessSpec;
  backoff: Backoff;
  restarts: number;
  child?: ChildProcess;
  pgid?: number | undefined;
  startedAt: number;
  /** When the current process exited. The alive check on Windows reads it. */
  exitedAt?: number | undefined;
  /** Aborts the wait before a restart. */
  wait?: AbortController | undefined;
  /** The spec of the next start after a restart(): the process exits, then starts with it at once. */
  reload?: ProcessSpec | undefined;
  /** A reload holds it: its exit is no crash, and it stays down until `release`. */
  /** Why the surface is held, as the exit line names it, for example `the reload`. */
  held?: string | undefined;
  /** The number of starts. A reload waits for it to grow. */
  launches: number;
  /** True while a restart() waits for the old process group to end. */
  cycling?: boolean;
  /** Resolves when the current process has exited. */
  exited?: Promise<void>;
  /** The times of the recent exits, for `failFast`. */
  crashes: number[];
  state: SurfaceState;
}

/** The terminal output of a surface line: `[name] line`, or the line alone for a foreground surface. */
export function terminalOut(name: string, line: string, stream: 'stdout' | 'stderr', foreground: boolean): void {
  (stream === 'stdout' ? process.stdout : process.stderr).write(foreground ? `${line}\n` : `[${name}] ${line}\n`);
}

export class Supervisor {
  private readonly slots = new Map<string, Slot>();
  private readonly renting = new Set<string>();
  private readonly backoffOpts: BackoffOptions;
  private readonly killAfterMs: number;
  private readonly out: NonNullable<SupervisorOptions['out']>;
  private readonly log: (line: string) => void;
  private readonly clock: Clock;
  private readonly host: SurfaceHost;
  private fleetStopDone = false;
  private stopping: Promise<void> | null = null;
  private exitCode = 0;
  private crashLoop: LaunchwrightError | undefined;
  private resolveDone!: (code: number) => void;
  /** Resolves with the exit code of the run after the drain: 0, or the code of a foreground surface that exited. */
  readonly done: Promise<number>;

  constructor(private readonly opts: SupervisorOptions = {}) {
    this.backoffOpts = { ...DEFAULT_BACKOFF, ...opts.backoff };
    this.killAfterMs = opts.killAfterMs ?? 10_000;
    this.out = opts.out ?? terminalOut;
    this.log = opts.log ?? ((line) => process.stderr.write(`lw dev: ${line}\n`));
    this.clock = opts.clock ?? systemClock;
    this.host = opts.host ?? surfaceHost(hostPlatform(), { log: this.log });
    this.done = new Promise((resolve) => {
      this.resolveDone = resolve;
    });
  }

  /** Starts each process in its own process group. */
  start(specs: ProcessSpec[]): void {
    for (const spec of specs) {
      if (this.slots.has(spec.name)) throw new LaunchwrightError('dev.surface.duplicate', `Surface ${spec.name} is already supervised.`);
      const slot: Slot = { spec, backoff: new Backoff(this.backoffOpts), restarts: 0, launches: 0, startedAt: 0, crashes: [], state: 'running' };
      this.slots.set(spec.name, slot);
      this.launch(slot);
    }
  }

  status(): SurfaceStatus[] {
    return [...this.slots.values()].map((s) => ({
      name: s.spec.name,
      state: s.state,
      restarts: s.restarts,
      ...(s.child?.pid !== undefined && s.state === 'running' ? { pid: s.child.pid } : {}),
    }));
  }

  /** The `dev.surface.crashloop` error when `failFast` stopped the run. */
  get failure(): LaunchwrightError | undefined {
    return this.crashLoop;
  }

  /** Marks a surface as renting machines, or clears the mark. A renting surface never gets SIGKILL. */
  markRenting(name: string, on: boolean): void {
    if (on) this.renting.add(name);
    else this.renting.delete(name);
  }

  isRenting(name: string): boolean {
    return this.renting.has(name) || (this.opts.markDir !== undefined && existsSync(this.markFile(name)));
  }

  /**
   * Records that the fleet stop hook of the run ended. On Windows a renting surface that is past
   * its stop timeout then gets the forced stop. Linux and macOS never force a renting surface.
   */
  fleetStopEnded(): void {
    this.fleetStopDone = true;
  }

  /** The surfaces that rent machines now and still run or drain. */
  rentingNow(): string[] {
    return [...this.slots.values()].filter((s) => s.state !== 'stopped' && this.isRenting(s.spec.name)).map((s) => s.spec.name);
  }

  /**
   * Restarts one surface with a new spec, for example a new env: SIGTERM to its process group,
   * SIGKILL after its stop timeout, then a start with `spec` once the group is gone, with no
   * backoff and no restart count. A surface in its backoff wait starts at once. A renting surface
   * keeps running and gets `spec` at its next start. Gives true when the surface restarts now.
   * Throws `dev.surface.unknown` for a name it does not run.
   */
  restart(spec: ProcessSpec): boolean {
    const slot = this.slots.get(spec.name);
    if (!slot) throw new LaunchwrightError('dev.surface.unknown', `Surface ${spec.name} is not supervised.`, { context: { surface: spec.name } });
    if (this.stopping || slot.state === 'stopped') return false;
    if (this.isRenting(spec.name)) {
      slot.spec = spec;
      this.log(`${spec.name} rents machines, so it keeps running; it gets the new env at its next start`);
      return false;
    }
    if (slot.state === 'backoff') {
      slot.wait?.abort();
      slot.wait = undefined;
      slot.spec = spec;
      this.launch(slot);
      return true;
    }
    slot.reload = spec;
    if (!slot.cycling && slot.pgid !== undefined) {
      this.cycle(slot, slot.pgid).catch((cause: unknown) => this.log(`${spec.name}: the restart failed: ${messageOf(cause)}`));
    }
    return true;
  }

  /**
   * Stops the surfaces `names` for a reload: SIGTERM to each process group, then a wait
   * of up to `timeoutMs` for each to end. An exit is no crash, so the restart count and the backoff
   * stay. A surface in its backoff wait stays down at once. A renting surface keeps running and is
   * not held, unless `renting` is true: the stop of a fleet run ends the drain process of each
   * fleet hook before the release. `reason` names the hold in the exit line. Gives the names that still run
   * after the wait. `release` starts them again.
   */
  async hold(names: string[], timeoutMs: number, opts: { renting?: boolean; reason?: string } = {}): Promise<string[]> {
    const slots = names.map((n) => this.slot(n)).filter((s) => s.state !== 'stopped' && (opts.renting === true || !this.isRenting(s.spec.name)));
    for (const slot of slots) {
      slot.held = opts.reason ?? 'the reload';
      if (slot.state === 'backoff') {
        slot.wait?.abort();
        slot.wait = undefined;
        slot.state = 'drained';
      } else if (slot.state === 'running' && slot.pgid !== undefined) {
        this.send(slot.pgid, 'ask');
      }
    }
    // A surface has ended when its shell exited and no process of its group is left.
    const running = (s: Slot): boolean => s.state === 'running' || this.alive(s);
    const until = this.clock.now() + timeoutMs;
    let waiting = slots.filter(running);
    while (waiting.length > 0 && !this.stopping && this.clock.now() < until) {
      await this.clock.sleep(50);
      waiting = waiting.filter(running);
    }
    return waiting.map((s) => s.spec.name);
  }

  /**
   * Starts each held surface of `names` at once. A held surface that still runs is no longer held.
   * A drained surface whose group still has a process stays down, so no second copy runs beside it.
   */
  release(names: string[]): void {
    for (const name of names) {
      const slot = this.slot(name);
      slot.held = undefined;
      if (slot.state !== 'drained' || this.stopping) continue;
      if (this.alive(slot)) {
        this.log(`${name}: a process of its group still runs, so it stays down; lw dev stop ends it`);
        continue;
      }
      this.launch(slot);
    }
  }

  /**
   * Restarts each surface of `specs` as `restart` does, and waits up to `timeoutMs` for each new
   * start. Gives the names that did not start again in time. A renting surface keeps running.
   */
  async restartAndWait(specs: ProcessSpec[], timeoutMs: number): Promise<string[]> {
    const pending: Array<{ slot: Slot; before: number }> = [];
    for (const spec of specs) {
      const slot = this.slot(spec.name);
      const before = slot.launches;
      if (this.restart(spec)) pending.push({ slot, before });
    }
    const until = this.clock.now() + timeoutMs;
    let waiting = pending.filter((p) => p.slot.launches === p.before);
    while (waiting.length > 0 && !this.stopping && this.clock.now() < until) {
      await this.clock.sleep(50);
      waiting = waiting.filter((p) => p.slot.launches === p.before);
    }
    return waiting.map((p) => p.slot.spec.name);
  }

  private slot(name: string): Slot {
    const slot = this.slots.get(name);
    if (!slot) throw new LaunchwrightError('dev.surface.unknown', `Surface ${name} is not supervised.`, { context: { surface: name } });
    return slot;
  }

  private stopTimeout(slot: Slot): number {
    return slot.spec.stopTimeoutMs ?? this.killAfterMs;
  }

  /** True while the process group of the slot has a process, or its process tree on Windows. */
  private alive(slot: Slot): boolean {
    return slot.pgid !== undefined && this.host.alive(slot.pgid, slot.exitedAt);
  }

  private send(pgid: number, stage: StopStage): void {
    this.host.stop(stopStep(this.host.platform, pgid, stage));
  }

  private forceLine(slot: Slot, limit: number): string {
    const { platform } = this.host;
    return `${slot.spec.name} still runs ${duration(limit)} after ${stopLabel(platform, 'ask')}; sending ${stopLabel(platform, 'force')}`;
  }

  /** SIGTERM to the group, SIGKILL after the stop timeout, then the start with `slot.reload`. */
  private async cycle(slot: Slot, pgid: number): Promise<void> {
    slot.cycling = true;
    try {
      this.send(pgid, 'ask');
      const limit = this.stopTimeout(slot);
      const until = this.clock.now() + limit;
      while (this.alive(slot) && this.clock.now() < until && !this.stopping) await this.clock.sleep(50);
      if (this.stopping) return;
      if (this.alive(slot)) {
        this.log(this.forceLine(slot, limit));
        this.send(pgid, 'force');
        const reapBy = this.clock.now() + 2000;
        while (this.alive(slot) && this.clock.now() < reapBy) await this.clock.sleep(20);
      }
      await slot.exited;
      if (this.stopping || !slot.reload) return;
      slot.spec = slot.reload;
      slot.reload = undefined;
      this.log(`${slot.spec.name} restarts with the new env`);
      this.launch(slot);
    } finally {
      slot.cycling = false;
    }
  }

  private markFile(name: string): string {
    return join(this.opts.markDir ?? '', `${name}.renting`);
  }

  private launch(slot: Slot): void {
    const { spec } = slot;
    const env = { ...spec.env, ...(this.opts.markDir ? { LW_RENT_MARK: this.markFile(spec.name) } : {}) };
    // No timeout: a surface is a dev server that runs until the run stops it.
    const shell = this.host.shell(spec.cmd);
    const child = spawn(this.opts.shell ?? shell.file, shell.args, { cwd: spec.cwd, env, ...shell.options, stdio: ['ignore', 'pipe', 'pipe'] });
    slot.child = child;
    slot.pgid = child.pid;
    slot.exitedAt = undefined;
    slot.startedAt = this.clock.now();
    slot.launches += 1;
    slot.state = 'running';
    let ended = false;
    let exited!: () => void;
    slot.exited = new Promise((resolve) => {
      exited = resolve;
    });
    const end = (code: number | null, sig: NodeJS.Signals | null): void => {
      if (ended) return;
      ended = true;
      if (slot.child === child) slot.exitedAt = this.clock.now();
      exited();
      if (child.pid !== undefined) this.opts.onEnd?.(spec.name, child.pid);
      this.onExit(slot, code, sig);
    };
    childLines(child, (line, stream) => this.out(spec.name, line, stream, spec.foreground ?? false));
    child.once('error', (cause) => {
      this.log(`${spec.name}: cannot start: ${cause.message}`);
      end(127, null);
    });
    child.once('exit', end);
    if (child.pid !== undefined) this.opts.onStart?.(spec.name, child.pid);
  }

  private onExit(slot: Slot, code: number | null, sig: NodeJS.Signals | null): void {
    const { spec } = slot;
    const how = sig ? `signal ${sig}` : `code ${code ?? 'unknown'}`;
    if (this.stopping) return;
    // The shell exited; a child it left behind in the group must not keep the port.
    const sweep = slot.pgid === undefined ? null : sweepStep(this.host.platform, slot.pgid);
    if (sweep !== null) this.host.stop(sweep);
    // A held exit is no crash: it neither restarts nor counts toward `failFast`.
    if (slot.held) {
      slot.state = 'drained';
      this.log(`${spec.name} ended with ${how} for ${slot.held}`);
      return;
    }
    // A restart() waits for the group to end and starts the surface itself.
    if (slot.reload) return;
    if (spec.foreground) {
      this.log(`${spec.name} exited with ${how}; stopping the run`);
      this.exitCode = code ?? 1;
      slot.state = 'stopped';
      void this.stop();
      return;
    }
    if (this.crashedTooOften(slot, how)) return;
    const uptime = this.clock.now() - slot.startedAt;
    const wait = slot.backoff.next(uptime);
    slot.restarts += 1;
    slot.state = 'backoff';
    this.log(`${spec.name} exited with ${how} after ${duration(uptime)}; restart ${slot.restarts} in ${duration(wait)}`);
    this.opts.onRestart?.(spec.name, slot.restarts);
    const abort = new AbortController();
    slot.wait = abort;
    this.clock.sleep(wait, abort.signal).then(
      () => {
        slot.wait = undefined;
        if (!this.stopping) this.launch(slot);
      },
      (cause: unknown) => {
        // The drain aborts the wait: the surface stays down. Any other error is a defect.
        if (!abort.signal.aborted) throw new LaunchwrightError('dev.surface.restart', `Cannot wait to restart ${spec.name}.`, { cause });
      },
    );
  }

  /** Records an exit for `failFast`. Stops the run with `dev.surface.crashloop` and gives true when the limit is reached. */
  private crashedTooOften(slot: Slot, how: string): boolean {
    const limit = this.opts.failFast;
    if (limit === undefined) return false;
    const now = this.clock.now();
    slot.crashes = [...slot.crashes.filter((t) => now - t < limit.withinMs), now];
    if (slot.crashes.length < limit.crashes) return false;
    const name = slot.spec.name;
    this.crashLoop = new LaunchwrightError(
      'dev.surface.crashloop',
      `Surface ${name} exited ${slot.crashes.length} times within ${duration(limit.withinMs)} (dev.failFast), the last time with ${how}. The run stops.`,
      { context: { surface: name, crashes: slot.crashes.length, withinMs: limit.withinMs } },
    );
    this.log(`${name} exited ${slot.crashes.length} times within ${duration(limit.withinMs)}; stopping the run`);
    this.exitCode = 1;
    slot.state = 'stopped';
    void this.stop();
    return true;
  }

  /**
   * Drains the run: SIGTERM to each process group, SIGKILL after the stop timeout of each surface
   * to each group that still runs, except a renting surface, which the drain waits for. A second
   * call gives the same promise.
   */
  stop(): Promise<void> {
    this.stopping ??= this.drain().then(() => this.resolveDone(this.exitCode));
    return this.stopping;
  }

  private async drain(): Promise<void> {
    const live: Slot[] = [];
    for (const slot of this.slots.values()) {
      slot.wait?.abort();
      slot.wait = undefined;
      if (slot.pgid !== undefined && this.alive(slot)) {
        slot.state = 'stopping';
        this.send(slot.pgid, 'ask');
        live.push(slot);
      } else {
        slot.state = 'stopped';
      }
    }
    const start = this.clock.now();
    const overdue = (s: Slot): boolean => this.clock.now() - start >= this.stopTimeout(s);
    let waiting = live;
    let lastNote = 0;
    for (;;) {
      waiting = waiting.filter((s) => this.alive(s));
      if (waiting.length === 0) break;
      const mayForce = (s: Slot): boolean => forceAllowed(this.host.platform, { renting: this.isRenting(s.spec.name), fleetStopEnded: this.fleetStopDone });
      const due = waiting.filter((s) => overdue(s) && mayForce(s));
      for (const slot of due) {
        this.log(this.forceLine(slot, this.stopTimeout(slot)));
        this.send(slot.pgid!, 'force');
      }
      if (due.length > 0) {
        // A killed process is gone once its parent reaps it. Wait for that, so `done` means gone.
        const reapBy = this.clock.now() + 2000;
        while (due.some((s) => this.alive(s)) && this.clock.now() < reapBy) await this.clock.sleep(20);
        waiting = waiting.filter((s) => !due.includes(s));
        continue;
      }
      const held = waiting.filter(overdue);
      if (held.length > 0 && this.clock.now() - lastNote >= 30_000) {
        lastNote = this.clock.now();
        this.log(rentingNote(this.host.platform, held.map((s) => s.spec.name)));
      }
      await this.clock.sleep(held.length === waiting.length ? 200 : 50);
    }
    // Wait for the exit events, so the last output lines arrive before `done`.
    await Promise.all(live.map((s) => (s.child && s.child.exitCode === null && s.child.signalCode === null ? new Promise((r) => s.child!.once('exit', r)) : undefined)));
    for (const slot of live) slot.state = 'stopped';
  }
}

/** `250 ms` below one second, else `1.5 s`. */
function duration(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}
