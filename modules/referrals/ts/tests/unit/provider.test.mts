import { USER_CREATED_HOOKS } from '@launchwrighthq/auth';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { afterEach, describe, expect, it } from 'vitest';
import { CAPTURE_ADAPTERS, FRAUD_SIGNALS, QUALIFIERS } from '../../src/index.mts';
import { type TestApp, testApp } from '../support/app.mts';

let t: TestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

describe('referralsProvider', () => {
  it('binds the framework adapters, signals and qualifier, the leaves and the claim hook', async () => {
    t = await testApp();
    const app = t.app;
    expect({
      adapters: app.get(CAPTURE_ADAPTERS).list().map((a) => a.name),
      signals: app.get(FRAUD_SIGNALS).list().map((s) => s.name),
      qualifiers: app.get(QUALIFIERS).list().map((q) => q.name),
      hooks: app.get(USER_CREATED_HOOKS).list().map((h) => h.module),
      leaves: ['referrals.read', 'referrals.write'].filter((leaf) => app.get(PERMISSIONS).has(leaf)),
    }).toEqual({
      adapters: ['web', 'telegram', 'bot', 'landing'],
      signals: ['fresh_account', 'linked_account'],
      qualifiers: ['signed_in'],
      hooks: ['referrals'],
      leaves: ['referrals.read', 'referrals.write'],
    });
  });

  it('refuses to boot with 4 rates for depth 5', async () => {
    await expect(testApp({ referrals: { network: { depth: 5, rates: [1000, 500, 250, 100] } } })).rejects.toMatchObject({ code: 'referrals.network.rates' });
  });

  it('refuses to boot with a qualifier that no module registered', async () => {
    await expect(testApp({ referrals: { qualifier: 'watched_twice' } })).rejects.toMatchObject({ code: 'referrals.qualifier' });
  });
});
