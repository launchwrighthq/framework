// The service-free rules of fixtures/contract/pool.cases.json. The Python contract suite runs the
// same cases, and the allocator integration tests of both languages run the `assign` cases.
import { MemoryCacheDriver } from '@launchwrighthq/cache';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { type LeaseOptions, ProxyFault } from '../../src/drivers/proxy/contract.mts';
import { type BreakerStore, CacheBreakerStore, CircuitBreaker, MemoryBreakerStore } from '../../src/services/breaker.mts';
import { centroids, nearestCountry } from '../../src/services/geo.mts';
import { checkLeaseOptions, LeaseBook, pickProxy } from '../../src/services/leases.mts';
import { type Candidate, closeness, rankCandidates } from '../../src/services/rank.mts';
import { casesOf, CONTRACT_RULES, endpoint, INTEGRATION_RULES, POOL_CASES } from '../support/pool-cases.mts';

const NOW = Date.parse(POOL_CASES.now);

/** The answer of `run`, or the code (and scope) of the LaunchwrightError that it throws. */
function outcome<T>(run: () => T): T | { error: string; scope?: string } {
  try {
    return run();
  } catch (err) {
    if (!(err instanceof LaunchwrightError)) throw err;
    return err instanceof ProxyFault ? { error: err.code, scope: err.scope } : { error: err.code };
  }
}

function candidate(c: Record<string, any>): Candidate {
  if (c.exit === undefined) return { exitId: null, profile: c.profile, country: null, serves: c.serves, exitIp: null, load: 0, lastSeenAt: null };
  return { exitId: c.exit, profile: c.profile, country: c.country, exitIp: c.ip, load: c.load, lastSeenAt: new Date(c.lastSeenAt ?? POOL_CASES.now) };
}

function leaseOptions(o: Record<string, any>): LeaseOptions {
  return { ...(o.country !== undefined ? { country: o.country } : {}), ...(o.exclude !== undefined ? { exclude: o.exclude } : {}) };
}

describe('the pool case list', () => {
  it('gives each case a rule that one tier runs', () => {
    const known = [...CONTRACT_RULES, ...INTEGRATION_RULES];
    expect(POOL_CASES.cases.filter((c) => !known.includes(c.input.rule)).map((c) => c.name)).toEqual([]);
  });
});

describe('closeness', () => {
  for (const c of casesOf('closeness')) {
    it(`${c.name}`, () => expect(closeness(c.input.previous, c.input.ip)).toBe(c.expect));
  }
});

describe('nearestCountry', () => {
  for (const c of casesOf('nearest')) {
    it(`${c.name}`, () => {
      expect(nearestCountry(c.input.target, c.input.served, c.input.centroids ?? centroids())).toEqual(c.expect);
    });
  }
});

describe('rankCandidates', () => {
  for (const c of casesOf('rank')) {
    it(`${c.name}`, () => {
      const r = rankCandidates({
        candidates: c.input.candidates.map(candidate),
        chain: c.input.chain,
        target: c.input.target ?? undefined,
        strictCountry: c.input.strictCountry,
        previousIp: c.input.previousIp ?? null,
      });
      expect({ country: r.country ?? null, ranked: r.ranked.map((x) => x.exitId ?? `${x.profile} session`) }).toEqual(c.expect);
    });
  }
});

describe('checkLeaseOptions', () => {
  for (const c of casesOf('leaseOptions')) {
    it(`${c.name}`, () => {
      const identity = (c.input.identity as string).repeat(c.input.repeat ?? 1);
      expect(outcome(() => ({ country: checkLeaseOptions(identity, leaseOptions(c.input)) ?? null }))).toEqual(c.expect);
    });
  }
});

describe('pickProxy', () => {
  for (const c of casesOf('pick')) {
    it(`${c.name}`, () => {
      const { driver, inventory, identity, sticky, taken } = c.input;
      const opts = { ...leaseOptions(c.input), ...(taken !== undefined ? { taken: new Set<string>(taken) } : {}) };
      expect(outcome(() => ({ proxy: pickProxy(driver, inventory.map(endpoint), identity, { ...opts, sticky }).id }))).toEqual(c.expect);
    });
  }
});

describe('LeaseBook', () => {
  for (const c of casesOf('leaseBook')) {
    it(`${c.name}`, () => {
      let now = NOW;
      const book = new LeaseBook(() => new Date(now));
      const lease = (l: Record<string, any>) =>
        book.make(l.identity, endpoint(l.proxy), { sticky: l.sticky, id: l.id, ...(l.ttlMs !== undefined ? { ttlMs: l.ttlMs } : {}) });
      const seen: Array<{ step: number; result: unknown }> = [];
      for (const [i, step] of (c.input.steps as Array<Record<string, any>>).entries()) {
        now = NOW + step.at;
        if (step.op === 'hold') book.hold(lease(step.lease));
        else if (step.op === 'drop') book.drop(lease(step.lease));
        else if (step.op === 'held') seen.push({ step: i, result: book.held(step.identity, leaseOptions(step))?.id ?? null });
        else seen.push({ step: i, result: [...book.takenBy(step.identity)].sort() });
      }
      expect(seen).toEqual(c.expect);
    });
  }
});

// `memory`: one breaker in this process. `cache`: two breakers (two processes) on one cache, and
// each step goes to the next breaker in turn, so a step sees only the state that the cache holds.
const STORES: Record<string, (now: () => number) => [BreakerStore, BreakerStore]> = {
  memory: () => {
    const store = new MemoryBreakerStore();
    return [store, store];
  },
  cache: (now) => {
    const cache = new MemoryCacheDriver({}, now);
    return [new CacheBreakerStore(cache), new CacheBreakerStore(cache)];
  },
};

for (const [kind, stores] of Object.entries(STORES)) {
  describe(`CircuitBreaker (${kind} store)`, () => {
    for (const c of casesOf('breaker')) {
      it(`${c.name}`, async () => {
        let now = 0;
        const clock = (): number => now;
        const breakers = stores(clock).map((s) => new CircuitBreaker(c.input.cooldownMs, clock, s));
        const seen: Array<{ step: number; result: string }> = [];
        for (const [i, step] of (c.input.steps as Array<Record<string, any>>).entries()) {
          now = step.at;
          const breaker = breakers[i % 2] as CircuitBreaker;
          if (step.op === 'acquire') seen.push({ step: i, result: await breaker.acquire(step.provider) });
          else if (step.op === 'state') seen.push({ step: i, result: await breaker.state(step.provider) });
          else await breaker.report(step.provider, step.outcome);
        }
        expect(seen).toEqual(c.expect);
      });
    }
  });
}
