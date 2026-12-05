// The contract suite of the SecondFactorDriver kind. The case names are in
// fixtures/contract/second-factor.cases.json.
import type { Driver } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { SECOND_FACTOR_SPEC_VERSION, type SecondFactorDriver } from '../drivers/second-factor/contract.mts';

/** One driver under the suite: the driver, a user with the factor on, and its proofs. */
export interface SecondFactorHarness extends Driver {
  driver: SecondFactorDriver;
  /** Turns the factor on for a new user. Gives the user id and one recovery code. */
  enable(): Promise<{ userId: string; recoveryCode: string }>;
  /** A valid code of the user now. */
  code(userId: string): Promise<string>;
  /** A user without the factor. */
  plainUser: string;
}

/** Wraps a driver as a `SecondFactorHarness`. */
export function secondFactorHarness(driver: SecondFactorDriver, rest: Omit<SecondFactorHarness, keyof Driver | 'driver'>): SecondFactorHarness {
  return { name: driver.name, specVersion: driver.specVersion, capabilities: driver.capabilities, supports: (cap) => driver.supports(cap), driver, ...rest };
}

function check(ok: boolean, message: string): void {
  if (!ok) throw new Error(message);
}

/** The contract suite of the `SecondFactorDriver` kind. Run it with `runContract(secondFactorContract, () => harness)`. */
export const secondFactorContract = defineContract<SecondFactorHarness>('auth.second-factor', SECOND_FACTOR_SPEC_VERSION, [
  {
    name: 'is off for a user without the factor',
    async run(h) {
      check(!(await h.driver.enabled(h.plainUser)), 'enabled() is true for a user without the factor');
    },
  },
  {
    name: 'is on after enable',
    async run(h) {
      const { userId } = await h.enable();
      check(await h.driver.enabled(userId), 'enabled() is false after enable');
    },
  },
  {
    name: 'accepts a valid code once',
    async run(h) {
      const { userId } = await h.enable();
      const code = await h.code(userId);
      const first = await h.driver.verify(userId, { code });
      check(first.ok && first.via === 'code', `${h.name}: a valid code is refused (${JSON.stringify(first)})`);
      check(!(await h.driver.verify(userId, { code })).ok, 'the same code passes twice');
    },
  },
  {
    name: 'refuses a wrong code',
    async run(h) {
      const { userId } = await h.enable();
      const code = await h.code(userId);
      const wrong = code === '000000' ? '111111' : '000000';
      check(!(await h.driver.verify(userId, { code: wrong })).ok, 'a wrong code passes');
    },
  },
  {
    name: 'accepts a recovery code once',
    async run(h) {
      if (!h.supports('recovery-codes')) return;
      const { userId, recoveryCode } = await h.enable();
      const first = await h.driver.verify(userId, { recoveryCode });
      check(first.ok && first.via === 'recovery-code', 'a recovery code is refused');
      check(!(await h.driver.verify(userId, { recoveryCode })).ok, 'a recovery code passes twice');
    },
  },
]);
