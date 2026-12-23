import { formatIp, parseIp, unmapIp } from '@launchwrighthq/http';
import { BaseDriver, z } from '@launchwrighthq/kernel';
import { sha256Hex } from '../../services/crypto.mts';
import { invalidCredentials, parseInput, unsupported } from '../../services/errors.mts';
import { rateSpec } from '../../services/rate.mts';
import { type AuthMethod, METHOD_SPEC_VERSION, type MethodContext, type StartResult, type VerifiedIdentity } from './contract.mts';

/** Config of the `device` method. */
export const deviceConfig = z.strictObject({
  /** New guests per client address. An IPv6 address counts by its /64. A known install does not count. */
  newPerIp: rateSpec.default('20/1h'),
});
export type DeviceConfig = z.infer<typeof deviceConfig>;

/** 43 base64url characters hold 32 random bytes. */
const verifyInput = z.object({ secret: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/, 'is not an install secret of 43 to 128 base64url characters') });

/** 32 random bytes hold about 31 different base64url characters, or 15 hex digits. Fewer than this is a filler. */
const MIN_DIFFERENT = 10;

/**
 * Sign-in of a native install without an account. The app makes 32 random bytes once, keeps them in
 * the key store of the system, and posts them. The first post makes a guest, a later one finds it.
 * The identity is `device` / the SHA-256 of the secret, so no table holds the secret.
 */
export class DeviceMethod extends BaseDriver implements AuthMethod {
  readonly provider = 'device';
  readonly config: DeviceConfig;

  constructor(cfg: Record<string, unknown> = {}) {
    super('device', METHOD_SPEC_VERSION, []);
    this.config = deviceConfig.parse(cfg);
  }

  async start(): Promise<StartResult> {
    throw unsupported(this.name, 'start');
  }

  async verify(input: unknown, ctx: MethodContext): Promise<VerifiedIdentity> {
    const { secret } = parseInput(verifyInput, input);
    if (new Set(secret).size < MIN_DIFFERENT) throw invalidCredentials(new Error('the install secret is not random'));
    const subject = sha256Hex(secret);
    if ((await ctx.knownIdentity?.(this.provider, subject)) !== true) await ctx.limit('device.ip', this.config.newPerIp, networkOf(ctx.ip));
    return { provider: this.provider, subject };
  }
}

/**
 * The rate key of an address. One host holds a whole IPv6 /64, so its addresses share a count.
 * Requests without an address share one count too.
 */
function networkOf(address: string | undefined): string {
  const parsed = address === undefined ? null : parseIp(address);
  if (parsed === null) return address ?? 'unknown';
  const ip = unmapIp(parsed);
  if (ip.version === 4) return formatIp(ip);
  const bytes = new Uint8Array(16);
  bytes.set(ip.bytes.subarray(0, 8));
  return `${formatIp({ version: 6, bytes })}/64`;
}
