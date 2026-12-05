import { BunnyApi, type BunnyPullZone } from '../../services/bunny-api.mts';
import { EdgeBaseDriver, type EdgeDeps, keyName } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { CUSTOM_HOSTNAMES_SPEC_VERSION, type CustomHostnamesDriver, type CustomHostnamesSettings, type HostnameStatus } from './contract.mts';

/** The value of a hostname that exists but has no certificate yet. The plan then loads the certificate. */
const NO_CERTIFICATE = 'no certificate';

/**
 * Hostnames of the pull zone `pullZoneId` with a free Let's Encrypt certificate. The hostname must
 * have a CNAME to the pull zone before `loadFreeCertificate` can succeed. A hostname without a
 * certificate reads as `no certificate`, so the next apply asks for the certificate again.
 */
export class BunnyCustomHostnamesDriver extends EdgeBaseDriver<CustomHostnamesSettings> implements CustomHostnamesDriver {
  private readonly api: BunnyApi;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('bunny', 'customHostnames', CUSTOM_HOSTNAMES_SPEC_VERSION);
    this.api = new BunnyApi(cfg, deps.fetch, 'customHostnames');
    this.api.apiKey();
    this.api.pullZone();
  }

  private find(zone: BunnyPullZone, hostname: string) {
    return (zone.Hostnames ?? []).find((h) => h.Value.toLowerCase() === hostname.toLowerCase());
  }

  async read(s: CustomHostnamesSettings): Promise<EdgeState> {
    const zone = await this.api.pullZoneModel();
    const out: EdgeState = {};
    for (const h of s.hostnames) {
      const found = this.find(zone, h);
      if (found !== undefined) out[`hostname ${h}`] = found.HasCertificate === true ? 'present' : NO_CERTIFICATE;
    }
    return out;
  }

  async apply(_s: CustomHostnamesSettings, changes: readonly EdgeChange[]): Promise<void> {
    for (const c of changes) {
      const hostname = keyName(c.key, 'hostname');
      if (c.action === 'create') await this.api.call('POST', `/pullzone/${this.api.pullZone()}/addHostname`, { Hostname: hostname });
      await this.api.call('GET', `/pullzone/loadFreeCertificate?${new URLSearchParams({ hostname })}`);
    }
  }

  async status(hostname: string): Promise<HostnameStatus> {
    const found = this.find(await this.api.pullZoneModel(), hostname);
    if (found === undefined) return { hostname, exists: false, certificate: 'none' };
    return { hostname, exists: true, certificate: found.HasCertificate === true ? 'issued' : 'pending' };
  }
}
