import { BaseDriver } from '@launchwrighthq/kernel';
import { SECOND_FACTOR_SPEC_VERSION, type SecondFactorDriver, type SecondFactorProof, type SecondFactorResult } from './contract.mts';

/**
 * A second factor in memory, for tests. `enable(userId, code)` turns the factor on with one fixed
 * code and gives one recovery code. A code passes once per `issue`, a recovery code once. With a
 * `password` at `enable`, a code passes only together with that password.
 */
export class FakeSecondFactor extends BaseDriver implements SecondFactorDriver {
  private readonly codes = new Map<string, string>();
  private readonly recovery = new Map<string, Set<string>>();
  private readonly passwords = new Map<string, string>();

  constructor() {
    super('fake', SECOND_FACTOR_SPEC_VERSION, ['recovery-codes']);
  }

  /** Turns the factor on for the user. `code` is the next valid code. Gives a recovery code. */
  enable(userId: string, code: string, password?: string): string {
    this.codes.set(userId, code);
    if (password !== undefined) this.passwords.set(userId, password);
    const recovery = `recovery-${userId}-${this.recovery.get(userId)?.size ?? 0}`;
    this.recovery.set(userId, new Set([...(this.recovery.get(userId) ?? []), recovery]));
    return recovery;
  }

  /** Sets the next valid code of a user who has the factor on. */
  issue(userId: string, code: string): void {
    this.codes.set(userId, code);
  }

  async enabled(userId: string): Promise<boolean> {
    return this.recovery.has(userId);
  }

  async verify(userId: string, proof: SecondFactorProof): Promise<SecondFactorResult> {
    if (proof.code !== undefined) {
      if (this.codes.get(userId) !== proof.code) return { ok: false };
      if (this.passwords.has(userId) && this.passwords.get(userId) !== proof.password) return { ok: false };
      this.codes.delete(userId);
      return { ok: true, via: 'code' };
    }
    const left = this.recovery.get(userId);
    if (proof.recoveryCode === undefined || left === undefined || !left.delete(proof.recoveryCode)) return { ok: false };
    return { ok: true, via: 'recovery-code' };
  }
}
