import { token } from '@launchwrighthq/kernel';
import type { BotDetector } from './services/bots.mts';
import type { CaptchaManager } from './services/captcha.mts';
import type { DisposableDomains } from './services/disposable.mts';
import type { RetentionService } from './services/retention.mts';
import type { RiskService } from './services/risk.mts';

/** The sign-up risk score. */
export const RISK = token<RiskService>('abuse.risk');

/** The disposable-domain list with the `abuse.disposable` config. */
export const DISPOSABLE = token<DisposableDomains>('abuse.disposable');

/** The captcha verifiers. */
export const CAPTCHA = token<CaptchaManager>('abuse.captcha');

/** The bot detector of `botGuard`. */
export const BOT_DETECTOR = token<BotDetector>('abuse.bot');

/** The retention policies. */
export const RETENTION = token<RetentionService>('abuse.retention');
