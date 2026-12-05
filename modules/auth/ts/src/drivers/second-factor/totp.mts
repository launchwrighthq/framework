import { BaseDriver } from '@launchwrighthq/kernel';
import type { TotpService } from '../../services/totp.mts';
import { SECOND_FACTOR_SPEC_VERSION, type SecondFactorDriver, type SecondFactorProof, type SecondFactorResult } from './contract.mts';

/** The built-in second factor: TOTP and recovery codes of `TotpService`. */
export class TotpSecondFactor extends BaseDriver implements SecondFactorDriver {
  constructor(private readonly totp: () => TotpService) {
    super('totp', SECOND_FACTOR_SPEC_VERSION, ['recovery-codes']);
  }

  enabled(userId: string): Promise<boolean> {
    return this.totp().enabled(userId);
  }

  async verify(userId: string, proof: SecondFactorProof): Promise<SecondFactorResult> {
    if (proof.code !== undefined && (await this.totp().consume(userId, proof.code))) return { ok: true, via: 'code' };
    if (proof.code === undefined && proof.recoveryCode !== undefined && (await this.totp().useRecoveryCode(userId, proof.recoveryCode))) return { ok: true, via: 'recovery-code' };
    return { ok: false };
  }
}
