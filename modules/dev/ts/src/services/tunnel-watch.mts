// The tunnels of a `lw dev` run stay open: a tunnel whose tool exits opens again with backoff.
import type { Clock } from '@launchwrighthq/kernel';
import type { Tunnel, TunnelDriver } from '@launchwrighthq/tunnel';

/** One tunnel that a run holds for a surface. */
export interface HeldTunnel {
  surface: string;
  port: number;
  driver: TunnelDriver;
  tunnel: Tunnel;
  /** The dev tailnet instance that each open of the tunnel gets. */
  instance?: string;
  /** Checks a new URL, for example the webhook port. Throws to refuse it. */
  check?: (url: string) => void;
}

export interface TunnelWatchOptions {
  /** The tunnel label is `<project>-<surface>`, as at the first open. */
  project: string;
  clock: Clock;
  log: (line: string) => void;
  /** Aborts when the run drains: no tunnel opens after it. */
  signal: AbortSignal;
  /** Called with each tunnel that opened again, before the run uses its URL. */
  reopened: (held: HeldTunnel) => Promise<void>;
}

/** The first wait before a reopen, and the longest. */
export const REOPEN_BACKOFF = { initialMs: 1000, maxMs: 30_000 } as const;

function aborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => (signal.aborted ? resolve() : signal.addEventListener('abort', () => resolve(), { once: true })));
}

/** Waits `ms`, or less when the run drains. Gives false when the run drains. */
async function pause(ms: number, opts: TunnelWatchOptions): Promise<boolean> {
  try {
    await opts.clock.sleep(ms, opts.signal);
  } catch (cause) {
    if (opts.signal.aborted) return false;
    throw cause;
  }
  return !opts.signal.aborted;
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** Opens the tunnel again until it opens or the run drains. Gives the new tunnel, or undefined after a drain. */
async function reopen(held: HeldTunnel, opts: TunnelWatchOptions): Promise<Tunnel | undefined> {
  let wait: number = REOPEN_BACKOFF.initialMs;
  opts.log(`tunnel for ${held.surface} closed; opening it again in ${seconds(wait)}`);
  for (;;) {
    if (!(await pause(wait, opts))) return undefined;
    let next: Tunnel;
    try {
      next = await held.driver.open(held.port, { name: `${opts.project}-${held.surface}`, ...(held.instance ? { instance: held.instance } : {}) });
      held.check?.(next.url);
    } catch (cause) {
      if (!(cause instanceof Error)) throw cause;
      wait = Math.min(wait * 2, REOPEN_BACKOFF.maxMs);
      opts.log(`tunnel for ${held.surface} did not open: ${cause.message}; next try in ${seconds(wait)}`);
      continue;
    }
    if (opts.signal.aborted) {
      await next.close();
      return undefined;
    }
    return next;
  }
}

/** Watches one tunnel until the run drains: each time it closes by itself, it opens again. */
async function keep(held: HeldTunnel, opts: TunnelWatchOptions): Promise<void> {
  for (;;) {
    await Promise.race([held.tunnel.closed, aborted(opts.signal)]);
    if (opts.signal.aborted) return;
    const next = await reopen(held, opts);
    if (next === undefined) return;
    held.tunnel = next;
    await opts.reopened(held);
    opts.log(`tunnel for ${held.surface} open again at ${next.url}`);
  }
}

/**
 * Watches the tunnels of a run. When a tunnel closes while the run is up, it opens again
 * after 1 s, doubled up to 30 s per failed try. `held.tunnel` then names the new tunnel. Resolves
 * when the run drains and every watch has ended.
 */
export async function watchTunnels(list: HeldTunnel[], opts: TunnelWatchOptions): Promise<void> {
  await Promise.all(list.map((h) => keep(h, opts)));
}
