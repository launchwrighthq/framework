import { z } from '@launchwrighthq/kernel';
import { EdgeBaseDriver, type EdgeDeps, keyName } from '../../services/driver.mts';
import { FastlyApi } from '../../services/fastly-api.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import {
  type CertificateState,
  CUSTOM_HOSTNAMES_SPEC_VERSION,
  type CustomHostnamesDriver,
  type CustomHostnamesSettings,
  type HostnameStatus,
} from './contract.mts';

export const config = z.looseObject({
  /** The certificate authority of new subscriptions: `certainly`, `lets-encrypt` or `globalsign`. */
  certificateAuthority: z.enum(['certainly', 'lets-encrypt', 'globalsign']).default('certainly'),
});

interface SubscriptionList {
  data: Array<{ id: string; type: string; attributes: { state: string } }>;
}

const JSON_API = 'application/vnd.api+json';

/** The neutral certificate state of a Fastly subscription state. */
function certificateOf(state: string): CertificateState {
  if (state === 'issued' || state === 'renewing') return 'issued';
  if (state === 'failed') return 'failed';
  return 'pending';
}

/**
 * Fastly managed TLS: one TLS subscription per hostname (`POST /tls/subscriptions`). The account
 * has a limited number of subscriptions (5 by default); a bulk need is Platform TLS, outside this driver.
 */
export class FastlyCustomHostnamesDriver extends EdgeBaseDriver<CustomHostnamesSettings> implements CustomHostnamesDriver {
  private readonly api: FastlyApi;
  private readonly authority: string;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('fastly', 'customHostnames', CUSTOM_HOSTNAMES_SPEC_VERSION);
    this.api = new FastlyApi(cfg, deps.fetch, 'customHostnames');
    this.authority = config.parse(cfg).certificateAuthority;
  }

  private async subscriptions(hostname: string): Promise<SubscriptionList['data']> {
    const q = new URLSearchParams({ 'filter[tls_domains.id]': hostname });
    return (await this.api.call<SubscriptionList>('GET', `/tls/subscriptions?${q}`, { headers: { accept: JSON_API } })).data;
  }

  async read(s: CustomHostnamesSettings): Promise<EdgeState> {
    const out: EdgeState = {};
    for (const h of s.hostnames) if ((await this.subscriptions(h)).length > 0) out[`hostname ${h}`] = 'present';
    return out;
  }

  async apply(_s: CustomHostnamesSettings, changes: readonly EdgeChange[]): Promise<void> {
    for (const c of changes) {
      const hostname = keyName(c.key, 'hostname');
      await this.api.call('POST', '/tls/subscriptions', {
        headers: { accept: JSON_API },
        jsonType: JSON_API,
        json: {
          data: {
            type: 'tls_subscription',
            attributes: { certificate_authority: this.authority },
            relationships: { tls_domains: { data: [{ type: 'tls_domain', id: hostname }] } },
          },
        },
      });
    }
  }

  async status(hostname: string): Promise<HostnameStatus> {
    const [sub] = await this.subscriptions(hostname);
    if (sub === undefined) return { hostname, exists: false, certificate: 'none' };
    return { hostname, exists: true, certificate: certificateOf(sub.attributes.state) };
  }
}
