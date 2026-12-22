import { acrossTenants, asTenant, inTenants } from '@launchwrighthq/db';
import { createContainer } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { CacheManager, FakeCacheDriver, tenantCache } from '../../../src/index.mts';

const A = '0000000a-0000-4000-8000-000000000001';
const B = '0000000b-0000-4000-8000-000000000001';

function caches() {
  const fake = new FakeCacheDriver();
  const plain = new CacheManager({ default: 'fake', drivers: {} }, createContainer());
  plain.extend('fake', () => fake);
  return { fake, plain, view: tenantCache(plain) };
}

describe('tenantCache', () => {
  it('keeps the values and the counters of one key apart per tenant', async () => {
    const { view } = caches();
    await asTenant(A, async () => {
      await view.set('plan', 'pro');
      await view.incr('hits', 5);
    });
    expect(await asTenant(B, async () => [await view.get('plan'), await view.incr('hits')])).toEqual([undefined, 1]);
    await asTenant(B, () => view.del('plan'));
    expect(await asTenant(A, async () => [await view.get('plan'), await view.incr('hits')])).toEqual(['pro', 6]);
  });

  it('runs the loader once per tenant for parallel wraps of one key', async () => {
    const { view } = caches();
    const runs: string[] = [];
    const load = (id: string) =>
      asTenant(id, () =>
        view.wrap('plan', 1_000, async () => {
          runs.push(id);
          return `plan of ${id}`;
        }),
      );
    expect(await Promise.all([load(A), load(B), load(A), load(B)])).toEqual([`plan of ${A}`, `plan of ${B}`, `plan of ${A}`, `plan of ${B}`]);
    expect(runs.sort()).toEqual([A, B]);
  });

  it('removes by prefix only in the current tenant, and leaves the plain keys', async () => {
    const { plain, view } = caches();
    await plain.set('plan:1', 'shared');
    for (const id of [A, B]) await asTenant(id, () => view.set('plan:1', id));
    await asTenant(A, () => view.delPrefix(''));
    expect(await asTenant(A, () => view.get('plan:1'))).toBeUndefined();
    expect(await asTenant(B, () => view.get('plan:1'))).toBe(B);
    expect(await plain.get('plan:1')).toBe('shared');
  });

  it('rejects every operation without one ambient tenant, and calls no driver', async () => {
    const { fake, view } = caches();
    const operations = [
      () => view.get('k'),
      () => view.set('k', 1),
      () => view.del('k'),
      () => view.delPrefix('k'),
      () => view.incr('k'),
      () => view.wrap('k', 1_000, () => 1),
      () => inTenants([A, B], () => view.get('k')),
      () => acrossTenants('test of the view', () => view.get('k')),
    ];
    for (const run of operations) await expect(run()).rejects.toMatchObject({ code: 'db.tenant.missing' });
    expect(fake.calls).toEqual([]);
  });
});
