import { z } from '@launchwrighthq/kernel';
import { type GatewayDeps, GatewayProxyProvider, type GatewaySession, gatewayKeys, HOST } from '../../services/gateway.mts';
import { leaseId, randomFrom } from '../../services/leases.mts';
import { numeric } from '../../services/numeric.mts';
import type { FaultTokens } from '../../services/probe.mts';
import { ProxyFault } from './contract.mts';

/** Config of the `dataimpulse` driver. */
export const dataimpulseConfig = z
  .object({
    /** The proxy login. Session parameters go after `__` in the user name. */
    login: z.string().regex(/^[A-Za-z0-9_-]+$/).refine((v) => !v.includes('__'), 'login must not hold "__"'),
    password: z.string().min(1),
    host: HOST.default('gw.dataimpulse.com'),
    /** The rotating port: a new exit per connection. */
    port: numeric(z.number().int().min(1).max(65535).default(823)),
    /** The sticky ports: one port is one sticky session. */
    stickyPorts: z
      .strictObject({ from: z.number().int().min(1).max(65535), to: z.number().int().min(1).max(65535) })
      .refine((r) => r.from <= r.to, 'stickyPorts.from must not be above stickyPorts.to')
      .default({ from: 10000, to: 20000 }),
    ...gatewayKeys,
  })
  .strict();
export type DataImpulseConfig = z.infer<typeof dataimpulseConfig>;

/** The gateway tokens that mean the account is refused for every lease. `faultTokens` replaces them. */
export const DATAIMPULSE_FAULT_TOKENS: FaultTokens = { PROVIDER: ['TRAFFIC_EXHAUSTED'] };

/**
 * DataImpulse gateway sessions. A sticky lease takes a free port of `stickyPorts` with the user
 * name `<login>__cr.<cc>;sessttl.<minutes>`; a rotating lease uses `port` and `<login>__cr.<cc>`.
 */
export class DataImpulseProxyProvider extends GatewayProxyProvider {
  readonly config: DataImpulseConfig;

  constructor(cfg: Record<string, unknown>, deps: GatewayDeps = {}) {
    const config = dataimpulseConfig.parse(cfg);
    super('dataimpulse', config, deps, DATAIMPULSE_FAULT_TOKENS);
    this.config = config;
  }

  protected session(sticky: boolean, country: string | undefined, taken: ReadonlySet<string>): GatewaySession {
    const params = country !== undefined ? [`cr.${country.toLowerCase()}`] : [];
    if (!sticky) {
      return { id: leaseId(this.name), port: this.config.port, username: user(this.config.login, params), password: this.config.password };
    }
    const { from, to } = this.config.stickyPorts;
    let port: number | undefined;
    const size = to - from + 1;
    const start = randomFrom(from, to);
    for (let i = 0; i < size; i++) {
      const candidate = from + ((start - from + i) % size);
      if (!taken.has(`${this.name}:${candidate}`)) {
        port = candidate;
        break;
      }
    }
    if (port === undefined) {
      throw new ProxyFault('proxy.dataimpulse.exhausted', 'Every DataImpulse sticky port is held', 'TRANSIENT', { context: { from, to } });
    }
    return {
      id: `${this.name}:${port}`,
      port,
      username: user(this.config.login, [...params, `sessttl.${this.config.sessionTtlMinutes}`]),
      password: this.config.password,
    };
  }
}

function user(login: string, params: string[]): string {
  return params.length > 0 ? `${login}__${params.join(';')}` : login;
}
