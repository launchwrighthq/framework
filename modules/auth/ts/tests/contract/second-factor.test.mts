// The SecondFactorDriver contract suite on the built-in `totp` driver and on the fake.
import { runContract } from '@launchwrighthq/kernel/testing';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach } from 'vitest';
import { codeAt, stepAt, TOTP, TotpSecondFactor, USERS } from '../../src/index.mts';
import { FakeSecondFactor, secondFactorContract, secondFactorHarness } from '../../src/testing/index.mts';
import { closeApps, TENANT, testApp } from '../support/app.mts';

afterEach(closeApps);

runContract(secondFactorContract, () => {
  const driver = new FakeSecondFactor();
  let n = 0;
  return secondFactorHarness(driver, {
    plainUser: 'user-plain',
    enable: async () => {
      n += 1;
      const userId = `user-${n}`;
      return { userId, recoveryCode: driver.enable(userId, '123456') };
    },
    code: async (userId) => {
      driver.issue(userId, '654321');
      return '654321';
    },
  });
});

runContract(secondFactorContract, async () => {
  const clock = fakeClock('2026-11-13T10:00:00Z');
  const t = await testApp({ clock });
  const totp = t.app.get(TOTP);
  const secrets = new Map<string, string>();
  const plain = await t.app.get(USERS).create(TENANT, { email: 'plain@example.com' });
  let n = 0;
  return secondFactorHarness(new TotpSecondFactor(() => totp), {
    plainUser: plain.id,
    enable: async () => {
      n += 1;
      const user = await t.app.get(USERS).create(TENANT, { email: `user${n}@example.com` });
      const actor = { userId: user.id, tenantId: TENANT, via: 'session' as const };
      const { secret } = await totp.enroll(actor, user.email ?? '');
      secrets.set(user.id, secret);
      const [recoveryCode = ''] = await totp.confirm(actor, codeAt(secret, stepAt(clock.now())));
      return { userId: user.id, recoveryCode };
    },
    code: async (userId) => {
      await clock.advance(30_000);
      return codeAt(secrets.get(userId) ?? '', stepAt(clock.now()));
    },
  });
});
