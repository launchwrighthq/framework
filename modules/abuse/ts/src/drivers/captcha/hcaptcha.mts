import { BaseDriver } from '@launchwrighthq/kernel/driver';
import { z } from '@launchwrighthq/kernel/zod-mode';
import { isResult, judge, precheck, siteverify } from '../../services/siteverify.mts';
import { CAPTCHA_SPEC_VERSION, type CaptchaReason, type CaptchaResult, type CaptchaVerifier } from './contract.mts';

/** Config of the `hcaptcha` verifier. */
export const hcaptchaConfig = z.strictObject({
  /** The secret key of the account. */
  secret: z.string().min(1),
  /** The site key of the widget. When set, hCaptcha refuses a token of another site. */
  sitekey: z.string().min(1).optional(),
  /** The hostnames that a token may come from, lower case. Empty: no check. */
  hostnames: z.array(z.string().min(1).toLowerCase()).default([]),
  endpoint: z.url().default('https://api.hcaptcha.com/siteverify'),
  timeoutMs: z.number().int().min(100).max(60_000).default(10_000),
});
export type HcaptchaConfig = z.infer<typeof hcaptchaConfig>;

/** The hCaptcha error codes and the reasons they give. */
export const HCAPTCHA_REASONS: Record<string, CaptchaReason> = {
  'missing-input-secret': 'config',
  'invalid-input-secret': 'config',
  'sitekey-secret-mismatch': 'config',
  'not-using-dummy-passcode': 'config',
  'bad-request': 'config',
  'missing-remoteip': 'config',
  'invalid-remoteip': 'config',
  'missing-input-response': 'missing-token',
  'invalid-input-response': 'invalid-token',
  'expired-input-response': 'expired-or-duplicate',
  'already-seen-response': 'expired-or-duplicate',
  'invalid-or-already-seen-response': 'expired-or-duplicate',
};

/** hCaptcha: `POST <endpoint>` with the form fields `secret`, `response`, `remoteip` and `sitekey`. */
export class HcaptchaVerifier extends BaseDriver implements CaptchaVerifier {
  readonly config: HcaptchaConfig;
  private readonly fetch: typeof fetch;

  constructor(cfg: Record<string, unknown>, deps: { fetch?: typeof fetch } = {}) {
    super('hcaptcha', CAPTCHA_SPEC_VERSION, ['remote-ip', 'hostname']);
    this.config = hcaptchaConfig.parse(cfg);
    this.fetch = deps.fetch ?? globalThis.fetch;
  }

  async verify(token: string, ip?: string): Promise<CaptchaResult> {
    const early = precheck(token);
    if (early) return early;
    const c = this.config;
    const answer = await siteverify({
      fetch: this.fetch,
      url: c.endpoint,
      form: { secret: c.secret, response: token, remoteip: ip, sitekey: c.sitekey },
      timeoutMs: c.timeoutMs,
    });
    if (isResult(answer)) return answer;
    return judge(answer, HCAPTCHA_REASONS, { hostnames: c.hostnames });
  }
}
