import { moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { STORE_CAPABILITIES, STORE_SPEC_VERSION, type SecretsDriver } from '../drivers/store/contract.mts';

/**
 * The values that a driver under the contract suite must hold. The `make` function of
 * `runContract` gives a driver with exactly these keys and values, and a fresh state each time.
 */
export const STORE_SEED: Readonly<Record<string, string>> = Object.freeze({
  APP_NAME: 'demo-app',
  DB_PASSWORD: 'fixture-password-1',
  DB_USER: 'app_user',
  API_TOKEN: 'fixture-token-2',
  SPECIAL_VALUE: 'a b=c #d "e" \'f\' \\g',
});

const MISSING = 'NO_SUCH_KEY_7F3A';

/** The contract suite of the `store` driver kind. Every secrets driver runs it. */
export const storeContract = defineContract<SecretsDriver>('secrets.store', STORE_SPEC_VERSION, [
  {
    name: 'declares only known capabilities, each with its method',
    run(d) {
      for (const cap of d.capabilities) expect(STORE_CAPABILITIES as readonly string[]).toContain(cap);
      expect(typeof d.set === 'function').toBe(d.supports('write'));
      expect(typeof d.list === 'function').toBe(d.supports('list'));
    },
  },
  {
    name: 'get returns each seeded value unchanged',
    async run(d) {
      // A writeOnly store returns no value: each seeded key reads as undefined.
      for (const [key, value] of Object.entries(STORE_SEED)) expect(await d.get(key)).toBe(d.supports('writeOnly') ? undefined : value);
    },
  },
  {
    name: 'get returns undefined for a missing key',
    async run(d) {
      expect(await d.get(MISSING)).toBeUndefined();
    },
  },
  {
    name: 'set creates a key that get returns (write)',
    async run(d) {
      if (!d.supports('write')) return;
      await d.set!('NEW_KEY', 'new-value');
      if (d.supports('writeOnly')) expect(await d.list!('NEW_')).toEqual(['NEW_KEY']);
      else expect(await d.get('NEW_KEY')).toBe('new-value');
    },
  },
  {
    name: 'set replaces an existing value (write)',
    async run(d) {
      if (!d.supports('write') || d.supports('writeOnly')) return;
      await d.set!('DB_PASSWORD', 'rotated-password');
      expect(await d.get('DB_PASSWORD')).toBe('rotated-password');
      expect(await d.get('DB_USER')).toBe(STORE_SEED.DB_USER);
    },
  },
  {
    name: 'list returns the keys with a prefix, sorted (list)',
    async run(d) {
      if (!d.supports('list')) return;
      expect(await d.list!('DB_')).toEqual(['DB_PASSWORD', 'DB_USER']);
      expect(await d.list!('NOPE_')).toEqual([]);
    },
  },
  {
    name: 'list with an empty prefix returns every key, sorted (list)',
    async run(d) {
      if (!d.supports('list')) return;
      expect(await d.list!('')).toEqual(Object.keys(STORE_SEED).sort());
    },
  },
  {
    name: 'list includes a key that set created (write, list)',
    async run(d) {
      if (!d.supports('write') || !d.supports('list')) return;
      await d.set!('DB_HOST', 'db.internal');
      expect(await d.list!('DB_')).toEqual(['DB_HOST', 'DB_PASSWORD', 'DB_USER']);
    },
  },
], { casesFile: moduleFixture(import.meta.url, 'contract/store.cases.json') });
