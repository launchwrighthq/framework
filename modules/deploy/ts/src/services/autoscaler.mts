import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import type { Server, ServerProvider } from '../drivers/server/contract.mts';
import { type RecordSet, type SyncResult, syncRecords } from './dns-sync.mts';
import type { ScaleHold } from './scale-hold.mts';
import type { PoolEntry } from './targets.mts';

/** The label keys that mark a rented member of a pool. */
export const POOL_LABELS = { project: 'lw-project', pool: 'lw-pool' } as const;

/**
 * Where the desired member count comes from: a queue depth, a CPU sample, a schedule. The
 * autoscaler clamps the answer to the pool's `min` and `max`.
 */
export interface LoadSignal {
  desired(pool: string, members: Server[]): Promise<number>;
}

export interface ScaleResult {
  pool: string;
  /** Members before the tick. */
  before: number;
  /** The signal's answer, clamped to min and max. */
  desired: number;
  created: Server[];
  released: Server[];
  /** The spend of the members after the tick, in `currency` per hour. */
  spendPerHour: number;
  cap: number;
  currency: string;
  /** One line that says what the tick did and why. */
  reason: string;
  /** What the DNS sync of the tick changed, when the pool has a record set. */
  dns?: SyncResult;
}

export interface AutoscalerOptions {
  project: string;
  pools: Record<string, PoolEntry>;
  provider: (name: string) => ServerProvider;
  signal: LoadSignal;
  /** The time source of the billing steps, the holds and the DNS wait. Default the system clock. */
  clock?: Clock;
  /** The A records of each pool, by pool name. Each tick syncs them with the running members. */
  dns?: Record<string, RecordSet>;
  /** The wait after a record is removed and before the drain, so resolvers drop it. Default 30 s. */
  dnsSettleMs?: number;
  /** Takes a member out of service before it is destroyed: wait for its open sessions to end. */
  drain?: (member: Server) => Promise<void>;
  /** The holds of scale-in that a deploy sets. */
  hold?: ScaleHold;
}

/** The milliseconds until the member's current billing step ends. */
export function stepLeftMs(m: Server, now: number, stepMs: number): number {
  const created = m.createdAt ? Date.parse(m.createdAt) : Number.NaN;
  if (!Number.isFinite(created)) return 0;
  return stepMs - ((now - created) % stepMs);
}

/**
 * True when releasing the member now wastes little of what it costs: inside the last `tailMs` of
 * its billing step. A step shorter than the tail needs one whole step. A member without a creation
 * time is always due.
 */
export function billingAllows(m: Server, now: number, stepMs: number, tailMs: number): boolean {
  const created = m.createdAt ? Date.parse(m.createdAt) : Number.NaN;
  if (!Number.isFinite(created)) return true;
  return stepMs < tailMs ? now - created >= stepMs : stepLeftMs(m, now, stepMs) <= tailMs;
}

/** Members in the order of release: the billing step that ends soonest, to the minute, then the dearest per vCPU. */
export function removalOrder(pool: PoolEntry, members: readonly Server[], now: number, stepMs: number): Server[] {
  const minutesLeft = (m: Server): number => Math.ceil(stepLeftMs(m, now, stepMs) / 60_000);
  const perVcpu = (m: Server): number => priceOf(pool, m.type) / (pool.types[m.type]?.vcpu ?? 1);
  return [...members].sort((a, b) => minutesLeft(a) - minutesLeft(b) || perVcpu(b) - perVcpu(a));
}

/** The price of a member: its type's price, or the dearest type of the pool when its type is not listed. */
export function priceOf(pool: PoolEntry, type: string): number {
  const known = pool.types[type];
  if (known) return known.perHour;
  return Math.max(0, ...Object.values(pool.types).map((t) => t.perHour));
}

const round = (n: number): number => Math.round(n * 1e6) / 1e6;

/**
 * Rents and releases the hourly members of a pool. One tick: list the members by
 * their pool labels, ask the signal for a count, then rent the difference or release the surplus.
 * A rent that would take the spend past `maxPerHour` does not happen, so a pool at its cap rents
 * nothing more. A monthly provider is refused: a monthly contract is an operator's decision.
 */
export class Autoscaler {
  constructor(private readonly opts: AutoscalerOptions) {}

  async tick(poolName: string): Promise<ScaleResult> {
    const pool = this.opts.pools[poolName];
    if (!pool) throw new LaunchwrightError('deploy.autoscaler.pool', `no pool ${poolName} in deploy/targets.toml`, { context: { pool: poolName } });
    if (pool.maxPerHour === undefined) {
      throw new LaunchwrightError('deploy.autoscaler.cap', `pool ${poolName} has no maxPerHour. The autoscaler never rents without a spend cap.`, { context: { pool: poolName, key: `pools.${poolName}.maxPerHour` } });
    }
    const provider = this.opts.provider(pool.provider);
    if (provider.billing !== 'hourly') {
      throw new LaunchwrightError('deploy.autoscaler.monthly', `pool ${poolName} uses ${pool.provider}, which bills by the month. The autoscaler rents hourly servers only.`, { context: { pool: poolName } });
    }
    const labels = { [POOL_LABELS.project]: this.opts.project, [POOL_LABELS.pool]: poolName };
    const members = (await provider.list(labels)).filter((s) => s.state !== 'deleting' && s.state !== 'cancelled');
    const records = this.opts.dns?.[poolName];
    const dns = records ? await syncRecords(records, members) : undefined;
    const asked = await this.opts.signal.desired(poolName, members);
    const desired = Math.min(pool.max, Math.max(pool.min, Math.round(Number.isFinite(asked) ? asked : pool.min)));
    let spend = round(members.reduce((sum, m) => sum + priceOf(pool, m.type), 0));
    const base = { pool: poolName, before: members.length, desired, cap: pool.maxPerHour, currency: pool.currency, ...(dns ? { dns } : {}) };
    const created: Server[] = [];
    const released: Server[] = [];

    if (desired > members.length) {
      let reason = `rented ${desired - members.length}`;
      const used = new Set(members.map((m) => m.name));
      for (let missing = desired - members.length; missing > 0; missing -= 1) {
        const type = Object.entries(pool.types).find(([, t]) => round(spend + t.perHour) <= pool.maxPerHour!);
        if (!type) {
          reason = `at the cap: spend ${spend} ${pool.currency}/h, the cheapest type would pass ${pool.maxPerHour} ${pool.currency}/h; ${missing} not rented`;
          break;
        }
        if (!pool.image) throw new LaunchwrightError('deploy.autoscaler.image', `pool ${poolName} has no image`, { context: { pool: poolName, key: `pools.${poolName}.image` } });
        let n = 1;
        while (used.has(`${this.opts.project}-${poolName}-${n}`)) n += 1;
        const name = `${this.opts.project}-${poolName}-${n}`;
        used.add(name);
        const server = await this.rent(provider, pool, name, type[0], labels);
        created.push(server);
        spend = round(spend + type[1].perHour);
      }
      if (created.length === desired - members.length) reason = `rented ${created.length}: ${created.map((s) => `${s.name} (${s.type})`).join(', ')}`;
      else if (created.length > 0) reason = `rented ${created.length}, then ${reason}`;
      return { ...base, created, released, spendPerHour: spend, reason };
    }

    if (desired < members.length) {
      const surplus = members.length - desired;
      const now = this.clock.now();
      const held = this.opts.hold ? await this.opts.hold.until(poolName) : null;
      if (held !== null) {
        return { ...base, created, released, spendPerHour: spend, reason: `deploy hold until ${new Date(held).toISOString()}: would release ${surplus}` };
      }
      let order: Server[];
      let waiting = 0;
      if (pool.billingStepMinutes === undefined) {
        order = [...members].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
      } else {
        const stepMs = pool.billingStepMinutes * 60_000;
        const due = removalOrder(pool, members, now, stepMs).filter((m) => billingAllows(m, now, stepMs, pool.billingTailMinutes * 60_000));
        waiting = Math.max(0, surplus - due.length);
        order = due;
      }
      for (const m of order.slice(0, surplus)) {
        await this.takeDown(provider, m, records);
        released.push(m);
        spend = round(spend - priceOf(pool, m.type));
      }
      const wait = waiting > 0 ? `; ${waiting} wait for the last ${pool.billingTailMinutes} min of their billing step` : '';
      const done = released.length > 0 ? `released ${released.length}: ${released.map((s) => s.name).join(', ')}` : 'released none';
      return { ...base, created, released, spendPerHour: Math.max(0, spend), reason: `${done}${wait}` };
    }
    return { ...base, created, released, spendPerHour: spend, reason: `steady at ${members.length}` };
  }

  private get clock(): Clock {
    return this.opts.clock ?? systemClock;
  }

  /** Removes the member's record, waits for resolvers to drop it, drains it, then destroys it. */
  private async takeDown(provider: ServerProvider, m: Server, records: RecordSet | undefined): Promise<void> {
    if (records && m.ipv4) {
      await records.remove(m.ipv4);
      await this.clock.sleep(this.opts.dnsSettleMs ?? 30_000);
    }
    if (this.opts.drain) await this.opts.drain(m);
    await provider.destroy(m.id);
  }

  /** Tries each location in order. A location the provider refuses (no capacity) passes to the next one. */
  private async rent(provider: ServerProvider, pool: PoolEntry, name: string, type: string, labels: Record<string, string>): Promise<Server> {
    const locations = pool.locations.length > 0 ? pool.locations : [''];
    let last: unknown;
    for (const location of locations) {
      try {
        return await provider.create({
          name,
          type,
          location,
          image: pool.image as string,
          labels,
          ...(pool.userData ? { userData: pool.userData } : {}),
          ...(pool.sshKeys.length ? { sshKeys: pool.sshKeys } : {}),
        });
      } catch (err) {
        if (!(err instanceof LaunchwrightError) || err.code !== 'deploy.server.refused') throw err;
        last = err;
      }
    }
    throw new LaunchwrightError('deploy.autoscaler.refused', `${pool.provider} refused ${type} in every location (${pool.locations.join(', ')})`, { cause: last, context: { type } });
  }
}
