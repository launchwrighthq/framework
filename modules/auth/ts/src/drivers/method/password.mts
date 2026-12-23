import { randomBytes, scrypt as scryptCb } from 'node:crypto';
import { BaseDriver, LaunchwrightError, safeEqual, z } from '@launchwrighthq/kernel';
import { isEmail, normalEmail } from '../../services/crypto.mts';
import { authError, invalidCredentials, parseInput, unsupported } from '../../services/errors.mts';
import { rateSpec } from '../../services/rate.mts';
import { type AuthMethod, METHOD_SPEC_VERSION, type MethodContext, type StartResult, type VerifiedIdentity } from './contract.mts';

/** The scrypt cost of new hashes. A stored hash keeps its own cost, so a change applies to new passwords. */
export const scryptParams = z.strictObject({
  /** CPU and memory cost, a power of two. */
  N: z
    .number()
    .int()
    .min(1024)
    .refine((n) => (n & (n - 1)) === 0, 'must be a power of two')
    .default(16_384),
  r: z.number().int().min(1).max(32).default(8),
  p: z.number().int().min(1).max(16).default(1),
  keyLength: z.number().int().min(32).max(128).default(64),
});
export type ScryptParams = z.infer<typeof scryptParams>;

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const DOMAIN = new RegExp(`^(?=.{1,253}$)${LABEL}(?:\\.${LABEL})+$`);
/** A user name, after trim and lower case. */
const USER_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** Config of the `password` method. */
export const passwordConfig = scryptParams.extend({
  /** Sign-in attempts per email address. */
  perEmail: rateSpec.default('10/15m'),
  /** Sign-in attempts per client address. */
  perIp: rateSpec.default('50/15m'),
  /** The shortest password that `hashPassword` takes. */
  minLength: z.number().int().min(8).default(10),
  /** A domain such as `operators.invalid`. A sign-in value without `@` then means `<name>@<nameDomain>`. */
  nameDomain: z.string().regex(DOMAIN, 'must be a lower-case domain name such as operators.invalid').optional(),
});
export type PasswordConfig = z.infer<typeof passwordConfig>;

function scrypt(password: string, salt: Buffer, keyLength: number, p: ScryptParams): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, keyLength, { N: p.N, r: p.r, p: p.p, maxmem: 256 * p.N * p.r + 1024 * 1024 }, (err, key) => {
      if (err) reject(new LaunchwrightError('auth.password.scrypt', 'scrypt failed', { cause: err }));
      else resolve(key);
    });
  });
}

/** The stored form: `scrypt$N$r$p$<salt>$<hash>`, base64url. */
export async function hashPassword(password: string, params: ScryptParams): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, params.keyLength, params);
  return ['scrypt', params.N, params.r, params.p, salt.toString('base64url'), key.toString('base64url')].join('$');
}

const LEGACY = /^scrypt\$([0-9a-f]{16,128})\$([0-9a-f]{64,256})$/i;

/** True for the legacy layout `scrypt$<hex salt>$<hex hash>`: Node default cost, the salt as bytes. */
export function isLegacyHash(stored: string): boolean {
  return LEGACY.test(stored);
}

/**
 * True when `password` matches `stored`. It reads `scrypt$N$r$p$<salt>$<hash>` (base64url) and the
 * legacy `scrypt$<hex salt>$<hex hash>` with N 16384, r 8, p 1. A stored value in another format
 * gives false. The compare takes constant time.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const legacy = LEGACY.exec(stored);
  if (legacy !== null) {
    const expected = Buffer.from(legacy[2] as string, 'hex');
    const actual = await scrypt(password, Buffer.from(legacy[1] as string, 'hex'), expected.length, { N: 16_384, r: 8, p: 1, keyLength: expected.length });
    return safeEqual(actual, expected);
  }
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, salt = '', hash = ''] = parts;
  const expected = Buffer.from(hash, 'base64url');
  const parsed = scryptParams.safeParse({ N: Number(n), r: Number(r), p: Number(p), keyLength: expected.length });
  if (!parsed.success) return false;
  const actual = await scrypt(password, Buffer.from(salt, 'base64url'), expected.length, parsed.data);
  return safeEqual(actual, expected);
}

const emailField = z.string().trim().min(3).max(254).refine(isEmail, 'is not an email address');
const nameField = z.string().trim().min(1).max(254);
const input = z.object({ email: z.string(), password: z.string().min(1).max(1024) });

/**
 * Sign-in with an email and a password. The hash is the `secret` of the `password` identity of
 * the email. A legacy hash is replaced by a hash of this config after a good sign-in. An unknown email runs scrypt on a dummy hash, so the time does not tell whether the
 * account exists. The identity is `password` / the address, with `emailVerified` false.
 * With `nameDomain`, a user name signs in as `<name>@<nameDomain>`.
 */
export class PasswordMethod extends BaseDriver implements AuthMethod {
  readonly provider = 'password';
  readonly config: PasswordConfig;
  private dummy: Promise<string> | undefined;

  constructor(cfg: Record<string, unknown> = {}) {
    super('password', METHOD_SPEC_VERSION, []);
    this.config = passwordConfig.parse(cfg);
  }

  start(): Promise<StartResult> {
    return Promise.reject(unsupported(this.name, 'start'));
  }

  /**
   * The lower-case address of a sign-in value. Without `@` and with `nameDomain`, a user name
   * becomes `<name>@<nameDomain>`. Any other value throws 400 `auth.input.invalid`.
   */
  addressOf(value: string): string {
    const domain = this.config.nameDomain;
    if (domain === undefined || value.includes('@')) return normalEmail(parseInput(z.object({ email: emailField }), { email: value }).email);
    const name = normalEmail(parseInput(z.object({ email: nameField }), { email: value }).email);
    if (!USER_NAME.test(name)) throw authError(400, 'auth.input.invalid', 'Field "email" is not a user name or an email address');
    return `${name}@${domain}`;
  }

  async verify(raw: unknown, ctx: MethodContext): Promise<VerifiedIdentity> {
    const { email, password } = parseInput(input, raw);
    const address = this.addressOf(email);
    await ctx.limit('password.email', this.config.perEmail, address);
    if (ctx.ip !== undefined) await ctx.limit('password.ip', this.config.perIp, ctx.ip);
    const stored = await ctx.passwords.hashOf(ctx.tenantId, address);
    if (stored === null) {
      this.dummy ??= hashPassword('launchwright-dummy-password', this.config);
      await verifyPassword(password, await this.dummy);
      throw invalidCredentials();
    }
    if (!(await verifyPassword(password, stored))) throw invalidCredentials();
    if (isLegacyHash(stored) && ctx.passwords.rehash !== undefined) await ctx.passwords.rehash(ctx.tenantId, address, await hashPassword(password, this.config));
    return { provider: 'password', subject: address, email: address, emailVerified: false };
  }
}
