import { randomInt } from 'node:crypto';
import { BaseDriver, z } from '@launchwrighthq/kernel';
import { isEmail, normalEmail, randomToken, sha256Hex } from '../../services/crypto.mts';
import { authError, invalidCredentials, parseInput } from '../../services/errors.mts';
import { rateSpec } from '../../services/rate.mts';
import { type AuthMethod, METHOD_SPEC_VERSION, type MethodContext, type StartResult, type VerifiedIdentity } from './contract.mts';
import { verifyLinkToken } from './magic-link.mts';

/** Config of the `email-otp` method. */
export const emailOtpConfig = z.strictObject({
  /** How long a code works. 10 minutes. */
  ttlMs: z.number().int().positive().default(10 * 60_000),
  /** Wrong codes before the code is closed. */
  attempts: z.number().int().min(1).max(20).default(5),
  /** Code requests per email address. */
  perEmail: rateSpec.default('5/15m'),
  /** Code requests per client address. */
  perIp: rateSpec.default('20/15m'),
  /** True: the email also holds a sign-in link. The code and the link live `ttlMs`, and using one ends both. */
  link: z.boolean().default(false),
});
export type EmailOtpConfig = z.infer<typeof emailOtpConfig>;

const email = z.string().trim().min(3).max(254).refine(isEmail, 'is not an email address');
const startInput = z.object({ email });
const verifyInput = z.object({ email, code: z.string().trim().regex(/^\d{6}$/, 'is not a 6-digit code') });

/**
 * Sign-in by a 6-digit code in an email. The stored form is an HMAC under `auth.secret`, because a
 * bare hash of six digits is easy to reverse. A new code closes the older ones. After `attempts`
 * wrong codes the code is closed and `verify` gives 429 `auth.code.locked`. With `link`, the email
 * also holds a link, `verify` takes `{ token }` too, and the first of the two that signs in ends both.
 */
export class EmailOtpMethod extends BaseDriver implements AuthMethod {
  readonly provider = 'email';
  readonly config: EmailOtpConfig;

  constructor(cfg: Record<string, unknown> = {}) {
    super('email-otp', METHOD_SPEC_VERSION, ['start', 'single-use']);
    this.config = emailOtpConfig.parse(cfg);
  }

  async start(input: unknown, ctx: MethodContext): Promise<StartResult> {
    const to = normalEmail(parseInput(startInput, input).email);
    await ctx.limit('email-otp.email', this.config.perEmail, to);
    if (ctx.ip !== undefined) await ctx.limit('email-otp.ip', this.config.perIp, ctx.ip);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(ctx.now().getTime() + this.config.ttlMs);
    const token = this.config.link && ctx.codeOnly !== true ? randomToken(32) : undefined;
    await ctx.challenges.saveCode(ctx.tenantId, to, codeHash(ctx, to, code), expiresAt, { visitorId: ctx.visitorId, ...(token === undefined ? {} : { linkHash: sha256Hex(token) }) });
    await ctx.deliver({ kind: 'email-otp', to, code, ...(token === undefined ? {} : { url: ctx.linkUrl.replace('{token}', token) }), expiresAt, locale: ctx.locale });
    return { sent: true };
  }

  async verify(input: unknown, ctx: MethodContext): Promise<VerifiedIdentity> {
    if (this.config.link && typeof input === 'object' && input !== null && 'token' in input) return verifyLinkToken(input, ctx);
    const parsed = parseInput(verifyInput, input);
    const to = normalEmail(parsed.email);
    const use = await ctx.challenges.useCode(ctx.tenantId, to, codeHash(ctx, to, parsed.code), ctx.now(), this.config.attempts);
    if (use.ok) return { provider: 'email', subject: to, email: to, emailVerified: true, ...(use.visitorId !== null ? { visitorId: use.visitorId } : {}) };
    if (use.reason === 'locked') throw authError(429, 'auth.code.locked', 'Too many wrong codes. Ask for a new code');
    if (use.reason === 'expired') throw authError(410, 'auth.code.expired', 'The code has expired. Ask for a new code');
    throw invalidCredentials();
  }
}

function codeHash(ctx: MethodContext, email: string, code: string): string {
  return ctx.hmac(`email-otp:${ctx.tenantId}:${email}:${code}`);
}
