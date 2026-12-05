import { EdgeBaseDriver, type EdgeDeps } from '../../services/driver.mts';
import { FastlyApi } from '../../services/fastly-api.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { CDN_SPEC_VERSION, type CdnDriver, type CdnSettings, publicUrl } from './contract.mts';

interface DomainWire {
  name: string;
}

interface BackendWire {
  name: string;
  address: string;
}

/** The backend name of an origin host: `origin_<host>` with dots as underscores. */
export function originBackendName(origin: string): string {
  return `origin_${origin.replace(/[^a-z0-9]/gi, '_')}`;
}

/**
 * Fastly CDN: a domain and a TLS backend in the service (`serviceId`). A domain whose backends do
 * not include the origin reads with the address of its first backend, so the plan adds the origin.
 */
export class FastlyCdnDriver extends EdgeBaseDriver<CdnSettings> implements CdnDriver {
  private readonly api: FastlyApi;
  private seen = { domain: false, backend: false };

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('fastly', 'cdn', CDN_SPEC_VERSION);
    this.api = new FastlyApi(cfg, deps.fetch, 'cdn');
    this.api.service();
  }

  async read(s: CdnSettings): Promise<EdgeState> {
    const v = this.api.versionPath(await this.api.activeVersion());
    const domains = await this.api.call<DomainWire[]>('GET', `${v}/domain`);
    const backends = await this.api.call<BackendWire[]>('GET', `${v}/backend`);
    const domain = domains.some((d) => d.name === s.host);
    const backend = backends.find((b) => b.address === s.origin);
    this.seen = { domain, backend: backend !== undefined };
    if (!domain) return {};
    return { [`host ${s.host}`]: { origin: backend?.address ?? backends[0]?.address ?? null } };
  }

  async apply(s: CdnSettings, changes: readonly EdgeChange[]): Promise<void> {
    if (changes.length === 0) return;
    const { domain, backend } = this.seen;
    await this.api.editVersion(async (n) => {
      const v = this.api.versionPath(n);
      if (!domain) await this.api.call('POST', `${v}/domain`, { form: { name: s.host } });
      if (!backend) {
        await this.api.call('POST', `${v}/backend`, {
          form: {
            name: originBackendName(s.origin),
            address: s.origin,
            port: 443,
            use_ssl: true,
            ssl_cert_hostname: s.origin,
            ssl_sni_hostname: s.origin,
            override_host: s.origin,
          },
        });
      }
    });
  }

  publicUrl(settings: CdnSettings, key: string): string {
    return publicUrl(settings.host, key);
  }
}
