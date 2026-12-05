import { runContract } from '@launchwrighthq/kernel/testing';
import { HcaptchaVerifier, TurnstileVerifier } from '../../src/index.mts';
import { captchaContract, captchaTokens, FakeCaptchaVerifier } from '../../src/testing/index.mts';
import { loadFixture, recordedFetch } from '../support/recorded.mts';

runContract(captchaContract, () => new FakeCaptchaVerifier({ passTokens: [captchaTokens.pass], spentTokens: [captchaTokens.spent] }));

runContract(captchaContract, () => {
  const fx = loadFixture('turnstile');
  return new TurnstileVerifier(fx.config, { fetch: recordedFetch(fx).fetch });
});

runContract(captchaContract, () => {
  const fx = loadFixture('hcaptcha');
  return new HcaptchaVerifier(fx.config, { fetch: recordedFetch(fx).fetch });
});
