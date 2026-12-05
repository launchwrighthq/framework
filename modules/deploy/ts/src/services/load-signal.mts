// A load signal from CPU use: target tracking over VictoriaMetrics range queries. Scale-out needs
// the load over the target for a short window, scale-in needs it under for a long window, so a
// short peak adds members fast and a short dip never removes one.
import { z } from '@launchwrighthq/kernel';
import type { Server } from '../drivers/server/contract.mts';
import type { LoadSignal } from './autoscaler.mts';
import { type FetchLike, globalFetch, readBody, requestJson } from './http.mts';

/** One point of the signal: the share of CPU each member used, 0 to 1, by member name. */
export interface CpuSample {
  /** Epoch ms. */
  at: number;
  busy: Record<string, number>;
}

export const cpuTargetSettings = z.object({
  /** The CPU share each member should use, 0 to 1. */
  targetCpu: z.number().gt(0).max(1).default(0.6),
  /** Scale out when the load was over the target for this long. */
  scaleOutSeconds: z.number().int().positive().default(180),
  /** Scale in when the load was under the target for this long. */
  scaleInSeconds: z.number().int().positive().default(900),
  /** The step of the samples. */
  stepSeconds: z.number().int().positive().default(30),
});
export type CpuTargetSettings = z.infer<typeof cpuTargetSettings>;

/** The mean CPU share of the named members at one sample, or null when none of them was sampled. */
function meanBusy(s: CpuSample, names: readonly string[]): number | null {
  const values = names.map((n) => s.busy[n]).filter((v): v is number => v !== undefined && Number.isFinite(v));
  return values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

/** The samples of the last `seconds`, when they reach back that far (one step of slack); else null. */
function windowOf(samples: readonly CpuSample[], now: number, seconds: number, stepSeconds: number): CpuSample[] | null {
  const from = now - seconds * 1000;
  const inside = samples.filter((s) => s.at >= from && s.at <= now);
  if (inside.length === 0 || (inside[0] as CpuSample).at > from + stepSeconds * 1000) return null;
  return inside;
}

/**
 * The member count that holds the target: ceil(members x mean CPU share / target). It moves up when
 * every sample of the scale-out window asks for more members, and down, to the highest count the
 * window asks for, when every sample of the scale-in window asks for fewer. Otherwise it stays.
 */
export function trackCpu(samples: readonly CpuSample[], now: number, members: readonly string[], s: CpuTargetSettings): { desired: number; reason: string } {
  const n = members.length;
  if (n === 0) return { desired: 0, reason: 'no member to sample' };
  const want = (x: CpuSample): number | null => {
    const u = meanBusy(x, members);
    return u === null ? null : Math.ceil((n * u) / s.targetCpu - 1e-9);
  };
  const out = windowOf(samples, now, s.scaleOutSeconds, s.stepSeconds);
  if (out && out.every((x) => (want(x) ?? 0) > n)) {
    const desired = Math.min(...out.map((x) => want(x) as number));
    return { desired, reason: `CPU over ${s.targetCpu} for ${s.scaleOutSeconds}s` };
  }
  const inWindow = windowOf(samples, now, s.scaleInSeconds, s.stepSeconds);
  if (inWindow && inWindow.every((x) => (want(x) ?? Number.POSITIVE_INFINITY) < n)) {
    const desired = Math.max(...inWindow.map((x) => want(x) as number));
    return { desired, reason: `CPU under ${s.targetCpu} for ${s.scaleInSeconds}s` };
  }
  return { desired: n, reason: 'steady' };
}

export const victoriaSignalConfig = cpuTargetSettings.extend({
  /** The VictoriaMetrics address, for example `http://victoriametrics:8428`. */
  url: z.url(),
  /** The `Authorization` header value of a read user, when the address needs one. */
  authorization: z.string().min(1).optional(),
  /**
   * The busy share per member, with `node` as the member label. `$NODES` becomes a regex of the
   * member names. The default reads node-exporter through the node agent of `monitoring`.
   */
  query: z.string().min(1).default('1 - avg by (node) (rate(node_cpu_seconds_total{mode="idle",node=~"$NODES"}[1m]))'),
});

const ranged = z.object({
  status: z.literal('success'),
  data: z.object({ result: z.array(z.object({ metric: z.record(z.string(), z.string()), values: z.array(z.tuple([z.number(), z.string()])) })) }),
});

/** A regex that matches exactly these names. */
const namesRegex = (names: readonly string[]): string => names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');

/**
 * The CPU target signal on VictoriaMetrics. Each tick reads the range of the longest window, so the
 * signal keeps no state of its own. `now` comes from the caller's clock.
 */
export class VictoriaCpuSignal implements LoadSignal {
  private readonly cfg: z.infer<typeof victoriaSignalConfig>;
  /** The reason of the last answer, for the tick line. */
  lastReason = '';

  constructor(
    cfg: Record<string, unknown>,
    private readonly opts: { now: () => number; fetch?: FetchLike },
  ) {
    this.cfg = victoriaSignalConfig.parse(cfg);
  }

  /** The samples of the members over the longest window. */
  async samples(members: readonly string[]): Promise<CpuSample[]> {
    const now = this.opts.now();
    const seconds = Math.max(this.cfg.scaleOutSeconds, this.cfg.scaleInSeconds);
    const body = new URLSearchParams({
      query: this.cfg.query.replaceAll('$NODES', namesRegex(members)),
      start: String(Math.floor((now - seconds * 1000) / 1000)),
      end: String(Math.floor(now / 1000)),
      step: String(this.cfg.stepSeconds),
    }).toString();
    const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', ...(this.cfg.authorization ? { authorization: this.cfg.authorization } : {}) };
    const res = await requestJson(this.opts.fetch ?? globalFetch, 'server', 'victoriametrics', { method: 'POST', url: `${this.cfg.url}/api/v1/query_range`, headers, body }, 'the CPU range');
    const rows = readBody(ranged, res.body, 'server', 'victoriametrics', 'query_range').data.result;
    const byTime = new Map<number, Record<string, number>>();
    for (const row of rows) {
      const node = row.metric.node;
      if (!node) continue;
      for (const [t, v] of row.values) {
        const value = Number(v);
        if (!Number.isFinite(value)) continue;
        const at = t * 1000;
        byTime.set(at, { ...(byTime.get(at) ?? {}), [node]: value });
      }
    }
    return [...byTime.entries()].sort((a, b) => a[0] - b[0]).map(([at, busy]) => ({ at, busy }));
  }

  async desired(_pool: string, members: Server[]): Promise<number> {
    const names = members.filter((m) => m.state === 'running').map((m) => m.name);
    const r = trackCpu(await this.samples(names), this.opts.now(), names, this.cfg);
    this.lastReason = r.reason;
    // Members still starting count as capacity already asked for.
    return r.desired + (members.length - names.length);
  }
}
