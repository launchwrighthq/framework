import { BaseDriver } from '@launchwrighthq/kernel/driver';
import { z } from '@launchwrighthq/kernel/zod-mode';
import { CAPTCHA_SPEC_VERSION, type CaptchaResult, type CaptchaVerifier, MAX_TOKEN_LENGTH } from './contract.mts';

/** Config of the `fake` verifier. */
export const fakeCaptchaConfig = z.strictObject({
  /** The tokens that pass. The default is none, so a fake left in production refuses every token. */
  passTokens: z.array(z.string().min(1)).default([]),
  /** The tokens that the provider saw before. They give `expired-or-duplicate`. */
  spentTokens: z.array(z.string().min(1)).default([]),
  /** True: a token passes once, then gives `expired-or-duplicate`, as at a real provider. */
  singleUse: z.boolean().default(true),
  /** The hostname that a passing token reports. */
  hostname: z.string().min(1).default('localhost'),
});

/**
 * A verifier for tests. It calls no provider. `calls` keeps each token and ip in order. While
 * `down` is true, every token with text gives `unavailable`.
 */
export class FakeCaptchaVerifier extends BaseDriver implements CaptchaVerifier {
  readonly calls: Array<{ token: string; ip: string | undefined }> = [];
  down = false;
  private readonly config: z.infer<typeof fakeCaptchaConfig>;
  private readonly spent: Set<string>;

  constructor(cfg: Record<string, unknown> = {}) {
    super('fake', CAPTCHA_SPEC_VERSION, ['remote-ip', 'hostname']);
    this.config = fakeCaptchaConfig.parse(cfg);
    this.spent = new Set(this.config.spentTokens);
  }

  async verify(token: string, ip?: string): Promise<CaptchaResult> {
    this.calls.push({ token, ip });
    if (token.trim() === '') return { ok: false, reason: 'missing-token' };
    if (token.length > MAX_TOKEN_LENGTH) return { ok: false, reason: 'invalid-token' };
    if (this.down) return { ok: false, reason: 'unavailable' };
    if (this.spent.has(token)) return { ok: false, reason: 'expired-or-duplicate', codes: ['timeout-or-duplicate'] };
    if (!this.config.passTokens.includes(token)) return { ok: false, reason: 'invalid-token', codes: ['invalid-input-response'] };
    if (this.config.singleUse) this.spent.add(token);
    return { ok: true, hostname: this.config.hostname };
  }
}
