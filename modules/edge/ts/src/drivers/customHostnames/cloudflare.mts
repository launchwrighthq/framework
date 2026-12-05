import { CloudflareApi } from '../../services/cloudflare-api.mts';
import { EdgeBaseDriver, type EdgeDeps, keyName } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import {
  type CertificateState,
  CUSTOM_HOSTNAMES_SPEC_VERSION,
  type CustomHostnamesDriver,
  type CustomHostnamesSettings,
  type HostnameStatus,
} from './contract.mts';

interface CustomHostnameWire {
  id: string;
  hostname: string;
  status?: string;
  ssl?: { status?: string };
}

/** The certificate state of a Cloudflare `ssl.status`. */
function certificate(status: string | undefined): CertificateState {
  if (status === undefined) return 'none';
  if (status === 'active') return 'issued';
  if (/fail|timed_out|expired|deleted/.test(status)) return 'failed';
  return 'pending';
}

/**
 * Cloudflare for SaaS custom hostnames of the zone (`zoneId`). A new hostname gets a DV certificate
 * with HTTP validation, so the customer's CNAME to the zone is the only step on their side.
 */
export class CloudflareCustomHostnamesDriver extends EdgeBaseDriver<CustomHostnamesSettings> implements CustomHostnamesDriver {
  private readonly api: CloudflareApi;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('cloudflare', 'customHostnames', CUSTOM_HOSTNAMES_SPEC_VERSION);
    this.api = new CloudflareApi(cfg, deps.fetch, 'customHostnames');
    this.api.zone();
  }

  private async find(hostname: string): Promise<CustomHostnameWire | undefined> {
    const q = new URLSearchParams({ hostname });
    const list = await this.api.call<CustomHostnameWire[]>('GET', `/zones/${this.api.zone()}/custom_hostnames?${q}`);
    return list.find((h) => h.hostname === hostname);
  }

  async read(s: CustomHostnamesSettings): Promise<EdgeState> {
    const out: EdgeState = {};
    for (const h of s.hostnames) if ((await this.find(h)) !== undefined) out[`hostname ${h}`] = 'present';
    return out;
  }

  async apply(_s: CustomHostnamesSettings, changes: readonly EdgeChange[]): Promise<void> {
    for (const c of changes) {
      await this.api.call('POST', `/zones/${this.api.zone()}/custom_hostnames`, { hostname: keyName(c.key, 'hostname'), ssl: { method: 'http', type: 'dv' } });
    }
  }

  async status(hostname: string): Promise<HostnameStatus> {
    const found = await this.find(hostname);
    return { hostname, exists: found !== undefined, certificate: found === undefined ? 'none' : certificate(found.ssl?.status) };
  }
}
