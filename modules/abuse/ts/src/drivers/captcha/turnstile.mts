import { BaseDriver } from '@launchwrighthq/kernel/driver';
import { z } from '@launchwrighthq/kernel/zod-mode';
import { isResult, judge, precheck, siteverify } from '../../services/siteverify.mts';
import { CAPTCHA_SPEC_VERSION, type CaptchaReason, type CaptchaResult, type CaptchaVerifier } from './contract.mts';

/** Config of the `turnstile` verifier (Cloudflare Turnstile). */
export const turnstileConfig = z.strictObject({
  /** The secret key of the widget. */
  secret: z.string().min(1),
  /** The hostnames that a token may come from, lower case. Empty: no check. */
  hostnames: z.array(z.string().min(1).toLowerCase()).default([]),
  /** The action name that the widget sets. Absent: no check. */
  action: z.string().min(1).optional(),
  endpoint: z.url().default('https://challenges.cloudflare.com/turnstile/v0/siteverify'),
  timeoutMs: z.number().int().min(100).max(60_000).default(10_000),
});
export type TurnstileConfig = z.infer<typeof turnstileConfig>;

/** The Turnstile error codes and the reasons they give. */
export const TURNSTILE_REASONS: Record<string, CaptchaReason> = {
  'missing-input-secret': 'config',
  'invalid-input-secret': 'config',
  'missing-input-response': 'missing-token',
  'invalid-input-response': 'invalid-token',
  'timeout-or-duplicate': 'expired-or-duplicate',
  'bad-request': 'config',
  'internal-error': 'unavailable',
};

/**
 * Cloudflare Turnstile: `POST <endpoint>` with the form fields `secret`, `response` and `remoteip`.
 * A token is valid for 300 seconds and passes once.
 */
export class TurnstileVerifier extends BaseDriver implements CaptchaVerifier {
  readonly config: TurnstileConfig;
  private readonly fetch: typeof fetch;

  constructor(cfg: Record<string, unknown>, deps: { fetch?: typeof fetch } = {}) {
    super('turnstile', CAPTCHA_SPEC_VERSION, ['remote-ip', 'hostname', 'action']);
    this.config = turnstileConfig.parse(cfg);
    this.fetch = deps.fetch ?? globalThis.fetch;
  }

  async verify(token: string, ip?: string): Promise<CaptchaResult> {
    const early = precheck(token);
    if (early) return early;
    const c = this.config;
    const answer = await siteverify({
      fetch: this.fetch,
      url: c.endpoint,
      form: { secret: c.secret, response: token, remoteip: ip },
      timeoutMs: c.timeoutMs,
    });
    if (isResult(answer)) return answer;
    return judge(answer, TURNSTILE_REASONS, { hostnames: c.hostnames, action: c.action });
  }
}
