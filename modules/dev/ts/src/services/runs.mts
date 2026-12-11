// One `lw dev` run per checkout and env (`.lw/run/dev-<env>.pid`), and the machine-wide run
// registry (`<configDir>/runs.json`) that `lw ps` reads. A checkout file can arrive with a git
// checkout or be edited, so `lw` signals a pid only when the registry, which lives in the
// user-private config dir, holds the same pid with the same nonce and the process is verified.
import { randomBytes } from 'node:crypto';
import { mkdir, open, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { type Clock, LaunchwrightError, safeEqual, systemClock } from '@launchwrighthq/kernel';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import type { Platform } from '@launchwrighthq/tunnel';
import { privateDir, readJson, removeFile, withFileLock, writeAtomic } from './files.mts';
import type { RunFleetHook } from './fleet-runner.mts';
import { clearHandover, markHandover } from './handover.mts';
import { hostPlatform } from './host.mts';
import { processArgs, verifiedProcess } from './process.mts';
import { askRun, requestLabel } from './run-requests.mts';

export interface RunSurface {
  name: string;
  port?: number;
  pid?: number;
  url?: string;
  /** The crash restarts of the surface in this run. A record of an older `lw` has none. */
  restarts?: number;
}

/**
 * One `lw dev` run. `pid`, `start` and `entry` name the supervisor process. `nonce` is a random
 * value per run: the pid file and the registry entry must hold the same one. `commonDir` is the
 * git common dir: worktrees of one project share it, each with its own `checkout`.
 */
export interface RunRecord {
  pid: number;
  start: number | null;
  nonce: string;
  entry: string;
  project: string;
  commonDir: string;
  checkout: string;
  env: string;
  startedAt: string;
  surfaces: RunSurface[];
  /** The GPU fleet of the run: its mode, its environment `dev-<machine>`, and the fleet hooks of its modules. */
  fleet?: RunFleet;
}

export interface RunFleet {
  mode: string;
  environment: string;
  /** The `status` and `stop` argv of each fleet hook. A record of an older run has none. */
  hooks?: RunFleetHook[];
}

/**
 * A tool process that `lw` started for a tunnel (cloudflared, ngrok). `start` and `argv` identify it
 * later: a pid alone can belong to another process after a reboot or a wrap of the pid counter.
 */
export interface TunnelTool {
  pid: number;
  start: number | null;
  argv: string[];
  driver: string;
  url: string;
}

/** A process that holds a tunnel of a checkout (`lw tunnel open` or `lw dev`), as the registry knows it. */
export interface TunnelHolder {
  nonce: string;
  pid: number;
  start: number | null;
  entry: string;
  checkout: string;
  port: number;
  /** The tool process of the tunnel, for a driver that keeps one. */
  tool?: TunnelTool;
}

/**
 * True while the tool process of `holder` runs: same pid, same start time, the same command line as
 * when `lw` recorded it, and `verifiedProcess` passes with the tool binary as the entry.
 */
export function toolAlive(holder: Pick<TunnelHolder, 'tool'>, psTimeoutMs?: number): boolean {
  const tool = holder.tool;
  if (!tool || tool.argv.length === 0) return false;
  if (!verifiedProcess(tool.pid, tool.start, tool.argv[0], psTimeoutMs)) return false;
  const now = processArgs(tool.pid, psTimeoutMs);
  return now !== null && now.length === tool.argv.length && now.every((arg, i) => arg === tool.argv[i]);
}

/** A new random run nonce: 128 bits, hex. */
export function newNonce(): string {
  return randomBytes(16).toString('hex');
}

/** The pid file of a run of `root` with env `env`. */
export function pidFile(root: string, env: string): string {
  return join(root, '.lw', 'run', `dev-${env}.pid`);
}

/** The run that a pid file names, or null when there is no file. The content is a claim only: check it with `RunRegistry.trusted`. */
export async function readRun(file: string): Promise<RunRecord | null> {
  const text = await readTextOrNull(file);
  if (text === null || text.trim() === '') return null;
  try {
    return JSON.parse(text) as RunRecord;
  } catch (cause) {
    throw new LaunchwrightError('dev.run.file', `${file} is not a run file. Remove it when no lw dev runs.`, { cause, context: { file } });
  }
}

/** True while the process that `run` names still runs: same pid, same start time, an `lw` command line. */
export function runAlive(run: Pick<RunRecord, 'pid' | 'start' | 'entry'>, psTimeoutMs?: number): boolean {
  return verifiedProcess(run.pid, run.start, run.entry, psTimeoutMs);
}

function sameNonce(a: unknown, b: unknown): boolean {
  return typeof a === 'string' && typeof b === 'string' && a !== '' && safeEqual(a, b);
}

interface RegistryFile {
  runs: RunRecord[];
  tunnels: TunnelHolder[];
}

/**
 * The machine-wide run registry in `<configDir>/runs.json` (folder 0700, file 0600). It is the only
 * source that `lw` trusts before a signal. Entries of processes that ended are dropped on each change.
 */
export class RunRegistry {
  readonly dir: string;
  readonly file: string;

  /** `psTimeoutMs` is the budget of one `ps` call where `/proc` is missing (`dev.limits.psTimeoutMs`). */
  constructor(
    configDir: string,
    readonly psTimeoutMs?: number,
  ) {
    this.dir = configDir;
    this.file = join(configDir, 'runs.json');
  }

  private alive = (run: Pick<RunRecord, 'pid' | 'start' | 'entry'>): boolean => runAlive(run, this.psTimeoutMs);

  private toolRuns = (holder: Pick<TunnelHolder, 'tool'>): boolean => toolAlive(holder, this.psTimeoutMs);

  private async read(): Promise<RegistryFile> {
    await privateDir(this.dir);
    const data = await readJson<Partial<RegistryFile>>(this.file, {});
    return { runs: Array.isArray(data.runs) ? data.runs : [], tunnels: Array.isArray(data.tunnels) ? data.tunnels : [] };
  }

  private async update(fn: (data: RegistryFile) => RegistryFile): Promise<void> {
    await privateDir(this.dir);
    await withFileLock(`${this.file}.lock`, async () => {
      const data = await this.read();
      // A tunnel entry stays while its holder or its tool runs: an orphan tool keeps its entry until it stops.
      const live = { runs: data.runs.filter(this.alive), tunnels: data.tunnels.filter((t) => this.alive(t) || this.toolRuns(t)) };
      await writeAtomic(this.file, `${JSON.stringify(fn(live), null, 2)}\n`, 0o600);
    }, { psTimeoutMs: this.psTimeoutMs });
  }

  /** Adds `record`, or replaces the entry with the same nonce. */
  put(record: RunRecord): Promise<void> {
    return this.update((d) => ({ ...d, runs: [...d.runs.filter((r) => r.nonce !== record.nonce), record] }));
  }

  /** Removes the run with this nonce. */
  remove(nonce: string): Promise<void> {
    return this.update((d) => ({ ...d, runs: d.runs.filter((r) => r.nonce !== nonce) }));
  }

  /** The runs that still run, sorted by project, checkout and env. */
  async list(): Promise<RunRecord[]> {
    return (await this.read()).runs
      .filter(this.alive)
      .sort((a, b) => `${a.project}\0${a.checkout}\0${a.env}`.localeCompare(`${b.project}\0${b.checkout}\0${b.env}`));
  }

  /**
   * The registry entry of a run that a checkout file claims: the same pid and nonce, the checkout
   * and env of `where`, and a verified live process. Null when any of these differs.
   */
  async trusted(claimed: { pid?: unknown; nonce?: unknown }, where: { checkout: string; env: string }): Promise<RunRecord | null> {
    const runs = (await this.read()).runs;
    const run = runs.find((r) => sameNonce(r.nonce, claimed.nonce) && r.pid === claimed.pid && r.checkout === where.checkout && r.env === where.env);
    return run && this.alive(run) ? run : null;
  }

  /** Adds a tunnel holder, or replaces the entry with the same nonce. */
  putTunnel(holder: TunnelHolder): Promise<void> {
    return this.update((d) => ({ ...d, tunnels: [...d.tunnels.filter((t) => t.nonce !== holder.nonce), holder] }));
  }

  /** Removes the tunnel holders with these nonces. */
  removeTunnels(nonces: string[]): Promise<void> {
    if (nonces.length === 0) return Promise.resolve();
    return this.update((d) => ({ ...d, tunnels: d.tunnels.filter((t) => !nonces.includes(t.nonce)) }));
  }

  /** The registry entry of a tunnel that a checkout file claims, by the same rules as `trusted`. */
  async trustedTunnel(claimed: { pid?: unknown; nonce?: unknown; port?: unknown }, checkout: string): Promise<TunnelHolder | null> {
    const tunnels = (await this.read()).tunnels;
    const holder = tunnels.find((t) => sameNonce(t.nonce, claimed.nonce) && t.pid === claimed.pid && t.port === claimed.port && t.checkout === checkout);
    return holder && this.alive(holder) ? holder : null;
  }

  /**
   * The orphans of the machine: tunnel tool processes that `lw` started and that no live holder
   * holds. Each tool passes `toolAlive`. Sorted by checkout and port.
   */
  async orphans(): Promise<Array<TunnelHolder & { tool: TunnelTool }>> {
    return (await this.read()).tunnels
      .filter((t): t is TunnelHolder & { tool: TunnelTool } => t.tool !== undefined && !this.alive(t) && this.toolRuns(t))
      .sort((a, b) => `${a.checkout}\0${a.port}`.localeCompare(`${b.checkout}\0${b.port}`));
  }
}

export interface ClaimOptions {
  /** Stop the earlier run of this checkout and env first. */
  replace?: boolean;
  /** The time the earlier run gets to exit after SIGTERM. Default 30 s. */
  replaceWaitMs?: number;
  log?: (line: string) => void;
  /** Sends the signal. Default: `process.kill`. */
  kill?: (pid: number, sig: NodeJS.Signals) => void;
  /** The time source of the wait. Default: `systemClock`. */
  clock?: Clock;
  /** Picks the signal or the request file of the stop. Default: the platform of this machine. */
  platform?: Platform;
}

/**
 * Adds `record` to the registry, then writes its pid file. A pid file that the registry does not
 * confirm is stale and is replaced; nothing gets a signal. When a confirmed run holds the file, this
 * fails with `dev.run.exists`, or with `replace` sends that run SIGTERM and waits for it. It never
 * sends SIGKILL: a run killed outright leaves its rented hosts and tunnels behind.
 */
export async function claimRun(file: string, record: RunRecord, registry: RunRegistry, opts: ClaimOptions = {}): Promise<void> {
  await registry.put(record);
  try {
    await claimFile(file, record, registry, opts);
  } catch (error) {
    await registry.remove(record.nonce);
    throw error;
  }
}

async function claimFile(file: string, record: RunRecord, registry: RunRegistry, opts: ClaimOptions): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const handle = await open(file, 'wx', 0o600);
      try {
        await handle.writeFile(`${JSON.stringify(record)}\n`);
      } finally {
        await handle.close();
      }
      return;
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'EEXIST') throw new LaunchwrightError('dev.run.claim', `Cannot write ${file}.`, { cause });
    }
    const claimed = await readRun(file);
    const holder = claimed && (await registry.trusted(claimed, { checkout: record.checkout, env: record.env }));
    if (!holder) {
      await removeFile(file);
      continue;
    }
    if (!opts.replace) {
      throw new LaunchwrightError(
        'dev.run.exists',
        `This checkout already runs lw dev as pid ${holder.pid} (${file}). Stop it with lw stop or Ctrl-C in its shell, or start this one with --replace.`,
        { context: { pid: holder.pid, file } },
      );
    }
    // The replaced run keeps its fleet hosts: the control process of this run adopts them.
    await markHandover(registry.dir, holder.nonce);
    try {
      await stopRun(holder, registry, {
        waitMs: opts.replaceWaitMs ?? 30_000,
        ...(opts.log ? { log: opts.log } : {}),
        ...(opts.kill ? { kill: opts.kill } : {}),
        ...(opts.clock ? { clock: opts.clock } : {}),
        ...(opts.platform ? { platform: opts.platform } : {}),
      });
    } finally {
      await clearHandover(registry.dir, holder.nonce);
    }
  }
  throw new LaunchwrightError('dev.run.claim', `Another lw dev of this checkout started at the same moment (${file}).`, { context: { file } });
}

export interface StopOptions {
  waitMs?: number;
  log?: (line: string) => void;
  kill?: (pid: number, sig: NodeJS.Signals) => void;
  clock?: Clock;
  /** Default: the platform of this machine. */
  platform?: Platform;
}

/**
 * Sends SIGTERM to a run and waits up to `waitMs` for it to end. On Windows it writes a stop
 * request file, which the run reads, and sends no signal. The run must be in `registry` with
 * the same pid and nonce, and its process must be verified, else it gets no signal. Throws
 * `dev.run.stop.timeout` when it still runs. It never sends SIGKILL.
 */
export async function stopRun(run: RunRecord, registry: RunRegistry, opts: StopOptions = {}): Promise<void> {
  const waitMs = opts.waitMs ?? 30_000;
  const trusted = await registry.trusted(run, { checkout: run.checkout, env: run.env });
  if (!trusted) {
    opts.log?.(`lw dev pid ${run.pid} (${run.checkout}, env ${run.env}) is not a live registered run; it gets no signal`);
    return;
  }
  opts.log?.(`stopping lw dev pid ${trusted.pid} (${trusted.checkout}, env ${trusted.env})`);
  const platform = opts.platform ?? hostPlatform();
  if (!(await askRun(trusted, 'stop', { platform, configDir: registry.dir, ...(opts.kill ? { kill: opts.kill } : {}) }))) return;
  if (await waitForEnd(trusted, waitMs, opts.clock ?? systemClock, registry.psTimeoutMs)) return;
  throw new LaunchwrightError(
    'dev.run.stop.timeout',
    `lw dev pid ${trusted.pid} still runs ${Math.round(waitMs / 1000)} s after ${requestLabel(platform, 'stop')}. It was not killed: stop it in its own shell.`,
    { context: { pid: trusted.pid } },
  );
}

/** Waits up to `ms` for a run to end: its process exits, or its pid file no longer names it (the run releases the file last). */
async function waitForEnd(run: RunRecord, ms: number, clock: Clock, psTimeoutMs: number | undefined): Promise<boolean> {
  const file = pidFile(run.checkout, run.env);
  const until = clock.now() + ms;
  for (;;) {
    if (!runAlive(run, psTimeoutMs) || !sameNonce((await readRun(file))?.nonce, run.nonce)) return true;
    if (clock.now() > until) return false;
    await clock.sleep(50);
  }
}

/** Writes `record` to the pid file when the file still holds its nonce. */
export async function updateRun(file: string, record: RunRecord): Promise<void> {
  const current = await readRun(file);
  if (sameNonce(current?.nonce, record.nonce)) await writeAtomic(file, `${JSON.stringify(record)}\n`, 0o600);
}

/** Removes the pid file when it still holds `nonce`. A `--replace` run that took over keeps its file. */
export async function releaseRun(file: string, nonce: string): Promise<void> {
  const current = await readRun(file);
  if (sameNonce(current?.nonce, nonce)) await removeFile(file);
}

/**
 * The pid files of one checkout. `live` holds the runs that the registry confirms, as the registry
 * records them. `stale` holds every other pid file: `lw` never signals the pid in it.
 */
export async function scanCheckout(root: string, registry: RunRegistry): Promise<{ live: Array<{ file: string; run: RunRecord }>; stale: string[] }> {
  const dir = join(root, '.lw', 'run');
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return { live: [], stale: [] };
    throw new LaunchwrightError('dev.run.list', `Cannot read ${dir}.`, { cause });
  }
  const live: Array<{ file: string; run: RunRecord }> = [];
  const stale: string[] = [];
  for (const name of names.filter((n) => /^dev-.+\.pid$/.test(n)).sort()) {
    const file = join(dir, name);
    let claimed: RunRecord | null;
    try {
      claimed = await readRun(file);
    } catch (error) {
      if ((error as LaunchwrightError).code !== 'dev.run.file') throw error;
      stale.push(file);
      continue;
    }
    if (claimed === null) continue;
    const run = await registry.trusted(claimed, { checkout: root, env: name.slice('dev-'.length, -'.pid'.length) });
    if (run) live.push({ file, run });
    else stale.push(file);
  }
  return { live, stale };
}

/** The live runs of one checkout that the registry confirms, one per env. */
export async function checkoutRuns(root: string, registry: RunRegistry): Promise<Array<{ file: string; run: RunRecord }>> {
  return (await scanCheckout(root, registry)).live;
}
