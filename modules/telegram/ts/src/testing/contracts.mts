// The contract suites of the three driver kinds. Every driver runs its suite, the fake included.
import { moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { type TokenVault, VAULT_SPEC_VERSION, type VaultBot } from '../bots/drivers/vault/contract.mts';
import { RATE_GATE_SPEC_VERSION, type RateGate } from '../drivers/rate-gate/contract.mts';
import { SESSION_SPEC_VERSION, type SessionStore } from '../drivers/session/contract.mts';
import { STATE_SPEC_VERSION, type StateStore } from '../drivers/state/contract.mts';

/**
 * The session contract. The TTL case moves `clock`: make the driver with `now: () => clock.now`
 * (or `new Date(clock.now)` for a driver that reads a Date).
 */
export function sessionContract(clock: ContractClock) {
  return defineContract<SessionStore>('session', SESSION_SPEC_VERSION, [
    {
      name: 'a value comes back as a copy',
      async run(store) {
        const value = { step: 2, picks: ['a', 'b'], nested: { ok: true } };
        await store.set('k1', value, 60_000);
        const read = await store.get<typeof value>('k1');
        expect(read).toEqual(value);
        expect(read).not.toBe(value);
      },
    },
    {
      name: 'a missing key reads as undefined',
      async run(store) {
        expect(await store.get('absent')).toBeUndefined();
      },
    },
    {
      name: 'set replaces a value and delete removes it',
      async run(store) {
        await store.set('k2', 'one', 60_000);
        await store.set('k2', 'two', 60_000);
        expect(await store.get('k2')).toBe('two');
        await store.delete('k2');
        expect(await store.get('k2')).toBeUndefined();
      },
    },
    {
      name: 'a value expires after its TTL',
      async run(store) {
        clock.now = 6_000_000;
        await store.set('k3', 1, 40);
        expect(await store.get('k3')).toBe(1);
        clock.now += 90;
        expect(await store.get('k3')).toBeUndefined();
      },
    },
    {
      name: 'a TTL that is not a positive integer fails',
      async run(store) {
        await expect(store.set('k4', 1, 0)).rejects.toMatchObject({ code: 'telegram.session.invalid' });
        await expect(store.set('k4', 1, 1.5)).rejects.toMatchObject({ code: 'telegram.session.invalid' });
      },
    },
  ], { casesFile: moduleFixture(import.meta.url, 'contract/session.cases.json') });
}

/**
 * The state store contract. The TTL cases move `clock`: make the driver with `now: () => clock.now`
 * (or `new Date(clock.now)` for a driver that reads a Date).
 */
export function stateContract(clock: ContractClock) {
  return defineContract<StateStore>('state', STATE_SPEC_VERSION, [
    {
      name: 'a value comes back as a copy',
      async run(store) {
        const value = { plan: 'pro', picks: ['a', 'b'], nested: { ok: true } };
        await store.set('k1', value);
        const read = await store.get<typeof value>('k1');
        expect(read).toEqual(value);
        expect(read).not.toBe(value);
      },
    },
    {
      name: 'a missing key reads as undefined',
      async run(store) {
        expect(await store.get('absent')).toBeUndefined();
      },
    },
    {
      name: 'set replaces a value and delete removes it',
      async run(store) {
        await store.set('k2', 'one');
        await store.set('k2', 'two');
        expect(await store.get('k2')).toBe('two');
        await store.delete('k2');
        expect(await store.get('k2')).toBeUndefined();
      },
    },
    {
      name: 'a value without a TTL stays until delete',
      async run(store) {
        clock.now = 1_000_000;
        await store.set('k3', 7);
        clock.now += 10 * 24 * 3_600_000;
        expect(await store.get('k3')).toBe(7);
      },
    },
    {
      name: 'a value expires after its TTL',
      async run(store) {
        clock.now = 2_000_000;
        await store.set('k4', 1, { ttlMs: 40 });
        expect(await store.get('k4')).toBe(1);
        clock.now += 90;
        expect(await store.get('k4')).toBeUndefined();
      },
    },
    {
      name: 'take reads the value and deletes it',
      async run(store) {
        await store.set('k5', { a: 1 });
        expect(await store.take('k5')).toEqual({ a: 1 });
        expect(await store.take('k5')).toBeUndefined();
        expect(await store.get('k5')).toBeUndefined();
      },
    },
    {
      name: 'consume spends each use until none is left',
      async run(store) {
        await store.set('k6', 'v', { uses: 2 });
        expect(await store.consume('k6')).toBe(true);
        expect(await store.consume('k6')).toBe(true);
        expect(await store.consume('k6')).toBe(false);
        expect(await store.get('k6')).toBeUndefined();
      },
    },
    {
      name: 'consume without a use count never runs out',
      async run(store) {
        await store.set('k7', 'v');
        expect(await store.consume('k7')).toBe(true);
        expect(await store.consume('k7')).toBe(true);
        expect(await store.get('k7')).toBe('v');
      },
    },
    {
      name: 'a bad TTL, a bad use count or an undefined value fails',
      async run(store) {
        await expect(store.set('k8', 1, { ttlMs: 0 })).rejects.toMatchObject({ code: 'telegram.state.invalid' });
        await expect(store.set('k8', 1, { uses: 1.5 })).rejects.toMatchObject({ code: 'telegram.state.invalid' });
        await expect(store.set('', 1)).rejects.toMatchObject({ code: 'telegram.state.invalid' });
        await expect(store.set('k8', undefined)).rejects.toMatchObject({ code: 'telegram.state.invalid' });
      },
    },
    {
      name: 'prune removes the expired entries',
      async run(store) {
        clock.now = 3_000_000;
        await store.set('p1', 1, { ttlMs: 50 });
        await store.set('p2', 2);
        clock.now += 100;
        expect(typeof (await store.prune())).toBe('number');
        expect(await store.get('p1')).toBeUndefined();
        expect(await store.get('p2')).toBe(2);
      },
    },
  ], { casesFile: moduleFixture(import.meta.url, 'contract/state.cases.json') });
}

/** A clock that the rate gate contract moves. Make the driver with `now: () => clock.now`. */
export interface ContractClock {
  now: number;
}

/**
 * The rate gate contract. A caller that waits the returned time and tries again gets every slot,
 * and no window of `windowMs` (aligned to the epoch) holds more than `limit` slots.
 */
export function rateGateContract(clock: ContractClock) {
  const drain = async (gate: RateGate, key: string, count: number, limit: number, windowMs: number): Promise<number[]> => {
    const times: number[] = [];
    let guard = 0;
    while (times.length < count) {
      guard += 1;
      if (guard > count * 1000) throw new Error('the gate never gave a slot');
      const wait = await gate.take(key, limit, windowMs);
      if (wait === 0) times.push(clock.now);
      else {
        expect(wait).toBeGreaterThan(0);
        clock.now += wait;
      }
    }
    return times;
  };
  const perWindow = (times: number[], windowMs: number): number => {
    const counts = new Map<number, number>();
    for (const t of times) counts.set(Math.floor(t / windowMs), (counts.get(Math.floor(t / windowMs)) ?? 0) + 1);
    return Math.max(...counts.values());
  };
  return defineContract<RateGate>('rate-gate', RATE_GATE_SPEC_VERSION, [
    {
      name: 'gives at most limit slots per window, and every slot in the end',
      async run(gate) {
        clock.now = 1_000_000;
        const times = await drain(gate, 'bot:1', 100, 29, 1000);
        expect(times).toHaveLength(100);
        expect(perWindow(times, 1000)).toBeLessThanOrEqual(29);
        expect((times.at(-1) as number) - (times[0] as number)).toBeLessThan(5000);
      },
    },
    {
      name: 'keys do not share slots',
      async run(gate) {
        clock.now = 2_000_000;
        expect(await gate.take('chat:1:a', 1, 1000)).toBe(0);
        expect(await gate.take('chat:1:b', 1, 1000)).toBe(0);
        expect(await gate.take('chat:1:a', 1, 1000)).toBeGreaterThan(0);
      },
    },
    {
      name: 'a pause blocks the key until its end, then slots come again',
      async run(gate) {
        clock.now = 3_000_000;
        await gate.pause('chat:1:p', clock.now + 3000);
        const wait = await gate.take('chat:1:p', 1, 1000);
        expect(wait).toBeGreaterThanOrEqual(2999);
        expect(wait).toBeLessThanOrEqual(3000);
        clock.now += wait;
        const times = await drain(gate, 'chat:1:p', 1, 1, 1000);
        expect(times[0]).toBeGreaterThanOrEqual(3_003_000);
      },
    },
    {
      name: 'a shorter pause does not cut an earlier longer one',
      async run(gate) {
        clock.now = 4_000_000;
        await gate.pause('bot:9', clock.now + 5000);
        await gate.pause('bot:9', clock.now + 1000);
        expect(await gate.take('bot:9', 29, 1000)).toBeGreaterThanOrEqual(4999);
      },
    },
    {
      name: 'paused gives the rest of a pause and takes no slot',
      async run(gate) {
        clock.now = 5_000_000;
        expect(await gate.paused('chat:2:q')).toBe(0);
        await gate.pause('chat:2:q', clock.now + 2000);
        clock.now += 500;
        expect(await gate.paused('chat:2:q')).toBe(1500);
        clock.now += 1500;
        expect(await gate.paused('chat:2:q')).toBe(0);
        expect(await gate.paused('chat:2:r')).toBe(0);
        expect(await gate.take('chat:2:r', 1, 1000)).toBe(0);
      },
    },
  ], { casesFile: moduleFixture(import.meta.url, 'contract/rate-gate.cases.json') });
}

/**
 * The token vault contract. `seeded` is a bot whose token the vault holds when `make` returns.
 * The write cases run when the driver has `write`.
 */
export function vaultContract(seeded: VaultBot & { token: string }) {
  return defineContract<TokenVault>('vault', VAULT_SPEC_VERSION, [
    {
      name: 'gives the token of a known bot',
      async run(vault) {
        expect(await vault.get(seeded)).toBe(seeded.token);
      },
    },
    {
      name: 'gives undefined for an unknown bot',
      async run(vault) {
        expect(await vault.get({ id: 999_999_999, name: 'nobody' })).toBeUndefined();
      },
    },
    {
      name: 'store then get, remove then undefined (capability write)',
      async run(vault) {
        if (!vault.supports('write')) {
          expect(vault.store).toBeUndefined();
          return;
        }
        await vault.store?.(seeded, `${seeded.id}:rotated-token-abcdefghijkl`);
        expect(await vault.get(seeded)).toBe(`${seeded.id}:rotated-token-abcdefghijkl`);
        await vault.remove?.(seeded);
        expect(await vault.get(seeded)).toBeUndefined();
      },
    },
  ], { casesFile: moduleFixture(import.meta.url, 'contract/vault.cases.json') });
}
