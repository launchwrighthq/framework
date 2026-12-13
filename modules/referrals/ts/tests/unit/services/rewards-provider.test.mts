import { ACCOUNT_FOLD_HOOKS } from '@launchwrighthq/db';
import { INTERVALS } from '@launchwrighthq/queue';
import { afterEach, describe, expect, it } from 'vitest';
import { FOLD_TASK, NamedRegistry, REWARD_KINDS, SHARE_SOURCES, type ShareSource } from '../../../src/index.mts';
import { type TestApp, testApp } from '../../support/app.mts';

let t: TestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

describe('registerRewards and bootRewards', () => {
  it('binds money, payment, the merge hook and the fold task', async () => {
    t = await testApp();
    expect({
      kinds: t.app.get(REWARD_KINDS).list().map((k) => k.name),
      sources: t.app.get(SHARE_SOURCES).list().map((s) => s.name),
      hook: t.app.get(ACCOUNT_FOLD_HOOKS).list().some((h) => h.module === 'referrals'),
      task: t.app.get(INTERVALS).names.includes(FOLD_TASK),
    }).toEqual({ kinds: ['money'], sources: ['payment'], hook: true, task: true });
  });

  it('refuses to boot with a share source whose kind no module registered', async () => {
    const sources = new NamedRegistry<ShareSource>('share_source').register({ name: 'spin', kinds: ['gems'] });
    const boot = testApp({ register: (app) => app.instance(SHARE_SOURCES, sources) });
    await expect(boot).rejects.toMatchObject({ code: 'referrals.rewards.kind' });
  });
});
