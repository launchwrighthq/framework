import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { type Lease, type LeaseOptions, type LeaseRequest, type ProxyEndpoint, ProxyFault } from '../drivers/proxy/contract.mts';

const ALNUM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

/** A random key of letters and digits, for a provider session. */
export function sessionKey(length = 8): string {
  const bytes = randomBytes(length);
  let out = '';
  for (const b of bytes) out += ALNUM[b % ALNUM.length];
  return out;
}

/** A random lease id with a name as prefix. */
export function leaseId(prefix: string): string {
  return `${prefix}:${randomUUID()}`;
}

/** A random integer from `min` to `max`, both included. */
export function randomFrom(min: number, max: number): number {
  return randomInt(min, max + 1);
}

/** A stable index for an identity in a list of `size` items. */
export function stableIndex(identity: string, size: number): number {
  const digest = createHash('sha256').update(identity).digest();
  return digest.readUInt32BE(0) % size;
}

/** Checks the lease options that every driver checks. Returns the upper-case country. */
export function checkLeaseOptions(identity: string, opts: LeaseOptions = {}): string | undefined {
  if (typeof identity !== 'string' || identity.length === 0 || identity.length > 200) {
    throw new LaunchwrightError('proxy.identity.invalid', 'A lease needs an identity of 1 to 200 characters');
  }
  if (opts.country === undefined) return undefined;
  if (!/^[A-Za-z]{2}$/.test(opts.country)) {
    throw new LaunchwrightError('proxy.country.invalid', `Country "${opts.country}" is not an ISO 3166-1 alpha-2 code`);
  }
  return opts.country.toUpperCase();
}

/**
 * Picks a proxy of an inventory for an identity. It skips `opts.exclude` and other countries,
 * and prefers proxies that no other identity holds. A sticky pick is stable for the identity
 * while the inventory stays the same; a rotating pick is random. Throws a TRANSIENT
 * `proxy.<driver>.exhausted` when no proxy is left.
 */
export function pickProxy(
  driver: string,
  inventory: readonly ProxyEndpoint[],
  identity: string,
  opts: LeaseRequest & { taken?: ReadonlySet<string> },
): ProxyEndpoint {
  const country = opts.country?.toUpperCase();
  const candidates = inventory
    .filter((p) => !opts.exclude?.includes(p.id) && (country === undefined || p.country === country))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const free = candidates.filter((p) => !opts.taken?.has(p.id));
  const pool = free.length > 0 ? free : candidates;
  if (pool.length === 0) {
    throw new ProxyFault(`proxy.${driver}.exhausted`, `${driver} has no proxy left for this lease`, 'TRANSIENT', {
      context: { driver, ...(country !== undefined ? { country } : {}), excluded: opts.exclude?.length ?? 0 },
    });
  }
  const index = opts.sticky ? stableIndex(identity, pool.length) : randomInt(pool.length);
  return pool[index] as ProxyEndpoint;
}

/**
 * The sticky leases that one driver holds, by identity. An expired lease is dropped on read.
 * A sticky lease for an identity that holds one gives the same lease (the contract).
 */
export class LeaseBook {
  private readonly byIdentity = new Map<string, Lease>();

  constructor(private readonly now: () => Date = () => systemClock.date()) {}

  /** The live sticky lease of an identity that matches the options, or undefined. */
  held(identity: string, opts: LeaseOptions = {}): Lease | undefined {
    const lease = this.byIdentity.get(identity);
    if (!lease) return undefined;
    if (lease.expiresAt && lease.expiresAt.getTime() <= this.now().getTime()) {
      this.byIdentity.delete(identity);
      return undefined;
    }
    if (opts.exclude?.includes(lease.proxy.id)) return undefined;
    if (opts.country !== undefined && lease.proxy.country !== undefined && lease.proxy.country !== opts.country.toUpperCase()) return undefined;
    return lease;
  }

  /** Keeps a sticky lease. A rotating lease is not kept. */
  hold(lease: Lease): Lease {
    if (lease.sticky) this.byIdentity.set(lease.identity, lease);
    return lease;
  }

  /** Drops a lease. Only the same lease id is dropped. */
  drop(lease: Lease): void {
    if (this.byIdentity.get(lease.identity)?.id === lease.id) this.byIdentity.delete(lease.identity);
  }

  /** The proxy ids of every held lease, except the leases of `identity`. */
  takenBy(identity?: string): Set<string> {
    const out = new Set<string>();
    for (const [who, lease] of this.byIdentity) if (who !== identity) out.add(lease.proxy.id);
    return out;
  }

  /** Builds a lease for a proxy. */
  make(identity: string, proxy: ProxyEndpoint, opts: { sticky: boolean; id?: string; ttlMs?: number }): Lease {
    const createdAt = this.now();
    return {
      id: opts.id ?? leaseId(proxy.profile),
      profile: proxy.profile,
      identity,
      sticky: opts.sticky,
      proxy,
      createdAt,
      ...(opts.ttlMs !== undefined ? { expiresAt: new Date(createdAt.getTime() + opts.ttlMs) } : {}),
    };
  }
}
