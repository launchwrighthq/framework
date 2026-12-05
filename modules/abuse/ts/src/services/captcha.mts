// The captcha manager: the verifiers of the `abuse.captcha` config.
import { type Container, type DriverFactory, Manager, type ManagerConfig } from '@launchwrighthq/kernel';
import type { CaptchaResult, CaptchaVerifier } from '../drivers/captcha/contract.mts';
import { FakeCaptchaVerifier } from '../drivers/captcha/fake.mts';
import { HcaptchaVerifier } from '../drivers/captcha/hcaptcha.mts';
import { TurnstileVerifier } from '../drivers/captcha/turnstile.mts';

export interface CaptchaManagerDeps {
  /** The fetch of the real verifiers. Tests give a recorded one. */
  fetch?: typeof fetch;
}

/**
 * The captcha verifiers. `driver(name?)` gives one verifier. `verify(token, ip)` uses the default
 * verifier of `abuse.captcha.default`.
 */
export class CaptchaManager extends Manager<CaptchaVerifier> {
  /** The kind is the config path, so a boot error names `abuse.captcha.drivers.<name>.<key>`. */
  protected readonly kind = 'abuse.captcha';
  protected readonly drivers: Record<string, DriverFactory<CaptchaVerifier>>;

  constructor(config: ManagerConfig, container: Container, deps: CaptchaManagerDeps = {}) {
    super(config, container);
    const f = deps.fetch ? { fetch: deps.fetch } : {};
    this.drivers = {
      turnstile: (cfg) => new TurnstileVerifier(cfg, f),
      hcaptcha: (cfg) => new HcaptchaVerifier(cfg, f),
      fake: (cfg) => new FakeCaptchaVerifier(cfg),
    };
  }

  /** Checks a token with the default verifier. */
  verify(token: string, ip?: string): Promise<CaptchaResult> {
    return this.driver().verify(token, ip);
  }
}
