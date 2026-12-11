// `@launchwrighthq/abuse/checks`: the sign-up checks without the kernel app. It loads no file of
// db, cache, queue or http, and of the kernel only leaf subpaths, so an app outside the framework
// installs abuse without those peers. `tests/guards/checks-entry.test.mts` holds the rule.
export { type AbuseConfig, abuseConfig, COMMON_DOMAINS } from '../config.mts';
export {
  CAPTCHA_REASONS,
  CAPTCHA_SPEC_VERSION,
  type CaptchaCapability,
  type CaptchaReason,
  type CaptchaResult,
  type CaptchaVerifier,
  MAX_TOKEN_LENGTH,
} from '../drivers/captcha/contract.mts';
export { fakeCaptchaConfig, FakeCaptchaVerifier } from '../drivers/captcha/fake.mts';
export { HCAPTCHA_REASONS, type HcaptchaConfig, hcaptchaConfig, HcaptchaVerifier } from '../drivers/captcha/hcaptcha.mts';
export { TURNSTILE_REASONS, type TurnstileConfig, turnstileConfig, TurnstileVerifier } from '../drivers/captcha/turnstile.mts';
export { isAutomationAgent, isCrawlerAgent } from '../services/agents.mts';
export {
  BUNDLED_LIST,
  DEFAULT_LIST_URL,
  DisposableDomains,
  type DisposableOptions,
  domainOf,
  isDisposable,
  isDomainName,
  parseList,
  renderList,
  withParents,
} from '../services/disposable.mts';
export {
  builtinSignals,
  decide,
  defineMismatchSignal,
  defineRiskSignal,
  type RiskConfig,
  type RiskContext,
  type RiskCounter,
  type RiskDecision,
  type RiskDeps,
  type RiskHits,
  type RiskInput,
  type RiskOver,
  type RiskPolicies,
  type RiskScore,
  RiskService,
  type RiskSignal,
  type RiskTake,
  type RiskThresholds,
  subnetOf,
} from '../services/risk.mts';
