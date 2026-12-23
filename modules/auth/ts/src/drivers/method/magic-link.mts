import { BaseDriver, z } from '@launchwrighthq/kernel';
import { isEmail, normalEmail, randomToken, sha256Hex } from '../../services/crypto.mts';
import { authError, parseInput } from '../../services/errors.mts';
import { rateSpec } from '../../services/rate.mts';
import { type AuthMethod, METHOD_SPEC_VERSION, type MethodContext, type StartResult, type VerifiedIdentity } from './contract.mts';

/** Config of the `magic-link` method. */
export const magicLinkConfig = z.strictObject({
  /** How long a link works. 15 minutes. */
  ttlMs: z.number().int().positive().default(15 * 60_000),
  /** Link requests per email address. */
  perEmail: rateSpec.default('5/15m'),
  /** Link requests per client address. */
  perIp: rateSpec.default('20/15m'),
});
export type MagicLinkConfig = z.infer<typeof magicLinkConfig>;

const startInput = z.object({ email: z.string().trim().min(3).max(254).refine(isEmail, 'is not an email address') });
const verifyInput = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,128}$/, 'is not a link token') });

/**
 * Sign-in by a link in an email. `start({ email })` saves the SHA-256 of a 32-byte token and asks
 * the service to send the link. `verify({ token })` uses the link once: a second use or a use
 * after `ttlMs` gives 410. The identity is `email` / the address, with `emailVerified` true.
 */
export class MagicLinkMethod extends BaseDriver implements AuthMethod {
  readonly provider = 'email';
  readonly config: MagicLinkConfig;

  constructor(cfg: Record<string, unknown> = {}) {
    super('magic-link', METHOD_SPEC_VERSION, ['start', 'single-use']);
    this.config = magicLinkConfig.parse(cfg);
  }

  async start(input: unknown, ctx: MethodContext): Promise<StartResult> {
    const email = normalEmail(parseInput(startInput, input).email);
    await ctx.limit('magic-link.email', this.config.perEmail, email);
    if (ctx.ip !== undefined) await ctx.limit('magic-link.ip', this.config.perIp, ctx.ip);
    const token = randomToken(32);
    const expiresAt = new Date(ctx.now().getTime() + this.config.ttlMs);
    await ctx.challenges.saveLink(ctx.tenantId, email, sha256Hex(token), expiresAt, { visitorId: ctx.visitorId });
    await ctx.deliver({ kind: 'magic-link', to: email, url: ctx.linkUrl.replace('{token}', token), expiresAt, locale: ctx.locale });
    return { sent: true };
  }

  verify(input: unknown, ctx: MethodContext): Promise<VerifiedIdentity> {
    return verifyLinkToken(input, ctx);
  }
}

/** Uses the link of `{ token }` once and gives its email identity. A used or late link gives 410. */
export async function verifyLinkToken(input: unknown, ctx: MethodContext): Promise<VerifiedIdentity> {
  const { token } = parseInput(verifyInput, input);
  const use = await ctx.challenges.useLink(ctx.tenantId, sha256Hex(token), ctx.now());
  if (use.ok) return { provider: 'email', subject: use.email, email: use.email, emailVerified: true, ...(use.visitorId !== null ? { visitorId: use.visitorId } : {}) };
  if (use.reason === 'used') throw authError(410, 'auth.link.used', 'The sign-in link was used already');
  if (use.reason === 'expired') throw authError(410, 'auth.link.expired', 'The sign-in link has expired');
  throw authError(401, 'auth.link.invalid', 'The sign-in link is not valid');
}
