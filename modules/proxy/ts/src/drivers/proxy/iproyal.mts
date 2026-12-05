import { z } from '@launchwrighthq/kernel';
import { type GatewayDeps, GatewayProxyProvider, type GatewaySession, gatewayKeys, HOST } from '../../services/gateway.mts';
import { leaseId, sessionKey } from '../../services/leases.mts';
import { numeric } from '../../services/numeric.mts';

/** Password parts that a lease adds. The configured password holds none of them. */
export const IPROYAL_PARAMETERS = ['_country-', '_session-', '_lifetime-'] as const;

/** Config of the `iproyal` driver. */
export const iproyalConfig = z
  .object({
    username: z.string().min(1),
    /** The base password, without session parameters. */
    password: z
      .string()
      .min(1)
      .refine((v) => !IPROYAL_PARAMETERS.some((p) => v.includes(p)), 'password must not hold session parameters'),
    host: HOST.default('geo.iproyal.com'),
    /** Every session dials this one port. */
    port: numeric(z.number().int().min(1).max(65535).default(12321)),
    ...gatewayKeys,
  })
  .strict();
export type IpRoyalConfig = z.infer<typeof iproyalConfig>;

/**
 * IPRoyal gateway sessions. The session goes in the password:
 * `<password>_country-<cc>_session-<8 letters or digits>_lifetime-<minutes>m` for a sticky lease,
 * `<password>_country-<cc>` for a rotating lease.
 */
export class IpRoyalProxyProvider extends GatewayProxyProvider {
  readonly config: IpRoyalConfig;

  constructor(cfg: Record<string, unknown>, deps: GatewayDeps = {}) {
    const config = iproyalConfig.parse(cfg);
    super('iproyal', config, deps);
    this.config = config;
  }

  protected session(sticky: boolean, country: string | undefined): GatewaySession {
    const base = `${this.config.password}${country !== undefined ? `_country-${country.toLowerCase()}` : ''}`;
    if (!sticky) return { id: leaseId(this.name), port: this.config.port, username: this.config.username, password: base };
    const key = sessionKey(8);
    return {
      id: `${this.name}:${key}`,
      port: this.config.port,
      username: this.config.username,
      password: `${base}_session-${key}_lifetime-${this.config.sessionTtlMinutes}m`,
    };
  }
}
