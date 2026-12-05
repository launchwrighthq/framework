import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { BunnyApi, type BunnyPullZone } from '../../services/bunny-api.mts';
import { EdgeBaseDriver, type EdgeDeps, keyName } from '../../services/driver.mts';
import { edgeRequest } from '../../services/provider-fetch.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { ACTION_REDIRECT, ACTION_SET_RESPONSE_HEADER, type BunnyEdgeRuleBody, bunnyPath, bunnyTarget, pathTriggers, urlRuleOf } from '../../services/bunny-static-rules.mts';
import {
  fileText,
  isRuleFile,
  siteFirst,
  parseHeaders,
  parseRedirects,
  type SentRules,
  STATIC_SITE_SPEC_VERSION,
  type StaticDeployment,
  type StaticSite,
  type StaticSiteDriver,
  type StaticSiteSettings,
} from './contract.mts';

export const config = z.looseObject({
  /** The main region of a new storage zone: `DE`, `NY`, `LA`, `SG` (Bunny API). Default `DE`. */
  storageRegion: z.enum(['DE', 'NY', 'LA', 'SG']).default('DE'),
});

interface StorageZone {
  Id: number;
  Name: string;
  Password?: string;
  StorageHostname?: string;
  Deleted?: boolean;
}

interface EdgeRule {
  Guid?: string;
  Description?: string;
}

/** The pull zone origin type of a storage zone (`OriginType` 2). */
const ORIGIN_STORAGE_ZONE = 2;
/** The marker of the edge rules that this driver owns. */
const RULE_PREFIX = 'lw static';

/**
 * Bunny static hosting: a storage zone named `project` behind the pull zone of the config
 * (`pullZoneId`). `deploy` uploads each file to the storage zone, turns `_redirects` into redirect
 * edge rules and `_headers` into response header edge rules, and purges the pull zone. A rule
 * with status 200 (a rewrite) has no edge rule, so it throws `edge.staticSite.rewrite`. The
 * triggers name each hostname of the pull zone (`services/bunny-static-rules.mts`), so a
 * hostname added later gets the rules at the next deploy.
 */
export class BunnyStaticSiteDriver extends EdgeBaseDriver<StaticSiteSettings> implements StaticSiteDriver {
  private readonly api: BunnyApi;
  private readonly region: string;
  private readonly fetchFn: typeof fetch;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('bunny', 'staticSite', STATIC_SITE_SPEC_VERSION);
    this.fetchFn = deps.fetch;
    this.api = new BunnyApi(cfg, deps.fetch, 'staticSite');
    this.api.apiKey();
    this.api.pullZone();
    this.region = config.parse(cfg).storageRegion;
  }

  private async zone(project: string): Promise<StorageZone | undefined> {
    const zones = await this.api.call<StorageZone[]>('GET', '/storagezone');
    return zones.find((z) => z.Name === project && z.Deleted !== true);
  }

  async read(s: StaticSiteSettings): Promise<EdgeState> {
    const zone = await this.zone(s.project);
    const pull = await this.api.pullZoneModel();
    const out: EdgeState = {};
    if (zone !== undefined && pull.StorageZoneId === zone.Id) out[`site ${s.project}`] = { branch: s.branch };
    const hosts = new Set((pull.Hostnames ?? []).map((h) => h.Value.toLowerCase()));
    for (const d of s.domains) if (hosts.has(d.toLowerCase())) out[`domain ${d.toLowerCase()}`] = s.project;
    return out;
  }

  async apply(s: StaticSiteSettings, changes: readonly EdgeChange[]): Promise<void> {
    for (const c of siteFirst(changes)) {
      if (c.key.startsWith('site ')) {
        const zone = (await this.zone(s.project)) ?? (await this.api.call<StorageZone>('POST', '/storagezone', { Name: s.project, Region: this.region }));
        await this.api.call('POST', `/pullzone/${this.api.pullZone()}`, { OriginType: ORIGIN_STORAGE_ZONE, StorageZoneId: zone.Id });
      } else {
        await this.api.call('POST', `/pullzone/${this.api.pullZone()}/addHostname`, { Hostname: keyName(c.key, 'domain') });
      }
    }
  }

  async deploy(site: StaticSite): Promise<StaticDeployment> {
    const zone = await this.zone(site.project);
    if (zone?.Password === undefined || zone.StorageHostname === undefined) {
      throw new LaunchwrightError('edge.staticSite.missing', `Bunny has no storage zone "${site.project}". Run lw edge apply with a [staticSite] table first.`, {
        context: { provider: 'bunny', project: site.project },
      });
    }
    const pull = await this.api.pullZoneModel();
    const pages = site.files.filter((f) => !isRuleFile(f.path));
    for (const f of pages) await this.put(zone, f.path, f.body);
    const rules = await this.writeRules(site, pull);
    await this.api.call('POST', `/pullzone/${this.api.pullZone()}/purgeCache`);
    return { project: site.project, url: `https://${siteHost(pull)}`, files: pages.length, uploaded: pages.length, rules };
  }

  /**
   * Uploads one file to the storage zone. The zone password goes in the `AccessKey` header only.
   * Bunny gives the content type from the file extension when it serves the file.
   */
  private async put(zone: StorageZone, path: string, body: Uint8Array): Promise<void> {
    const url = `https://${zone.StorageHostname}/${encodeURIComponent(zone.Name)}${path.split('/').map(encodeURIComponent).join('/')}`;
    const headers = { accesskey: zone.Password as string, 'content-type': 'application/octet-stream' };
    const res = await edgeRequest(this.fetchFn, { supplier: 'bunny', label: 'Bunny storage', method: 'PUT', url, path, headers, body: new Uint8Array(body) });
    await res.body?.cancel();
    if (!res.ok) {
      throw new LaunchwrightError('edge.bunny.request', `Bunny storage PUT ${path} returned ${res.status}`, { context: { path, status: res.status } });
    }
  }

  /**
   * One edge rule per `_redirects` line and per `_headers` header. A rule of an earlier deploy is
   * updated by its description. A rule with the `lw static` prefix that the files no longer name is
   * deleted. Rules without the prefix stay.
   */
  private async writeRules(site: StaticSite, pull: BunnyPullZone): Promise<SentRules> {
    const existing = new Map(((pull.EdgeRules as EdgeRule[] | undefined) ?? []).filter((r) => r.Description?.startsWith(RULE_PREFIX)).map((r) => [r.Description, r.Guid]));
    const host = siteHost(pull);
    const hosts = siteHosts(pull);
    const rules: BunnyEdgeRuleBody[] = [];
    for (const r of parseRedirects(fileText(site, '/_redirects'))) {
      const line = `${r.from} ${r.to} ${r.status}`;
      if (r.status === 200) {
        throw new LaunchwrightError('edge.staticSite.rewrite', `Bunny has no rewrite rule for "${line}". Use a 301 or 302 redirect.`, { context: { from: r.from } });
      }
      const from = bunnyPath(r.from, line);
      const target = bunnyTarget(r.to, from, line);
      const to = target.startsWith('/') ? `https://${host}${target}` : target;
      rules.push({ ActionType: ACTION_REDIRECT, ActionParameter1: to, ActionParameter2: String(r.status), ...pathTriggers(hosts, from), Description: `${RULE_PREFIX} redirect ${r.from}`, Enabled: true });
    }
    for (const block of parseHeaders(fileText(site, '/_headers'))) {
      const path = bunnyPath(block.path, block.path);
      for (const [name, value] of block.headers) {
        rules.push({ ActionType: ACTION_SET_RESPONSE_HEADER, ActionParameter1: name, ActionParameter2: value, ...pathTriggers(hosts, path), Description: `${RULE_PREFIX} header ${block.path} ${name.toLowerCase()}`, Enabled: true });
      }
    }
    for (const r of rules) {
      const guid = existing.get(r.Description);
      await this.api.call('POST', `/pullzone/${this.api.pullZone()}/edgerules/addOrUpdate`, guid !== undefined ? { Guid: guid, ...r } : r);
    }
    // A rule of an earlier deploy that the current files no longer name goes, so a removed
    // redirect or header does not stay live.
    const current = new Set(rules.map((r) => r.Description));
    for (const [description, guid] of existing) {
      if (description === undefined || guid === undefined || current.has(description)) continue;
      await this.api.call('DELETE', `/pullzone/${this.api.pullZone()}/edgerules/${encodeURIComponent(guid)}`);
    }
    return { format: 'url', rules: rules.map(urlRuleOf) };
  }
}

/** The host of the site: the first custom hostname of the pull zone, else its system hostname. */
function siteHost(pull: BunnyPullZone): string {
  const hosts = pull.Hostnames ?? [];
  return (hosts.find((h) => h.IsSystemHostname !== true) ?? hosts[0])?.Value ?? `${pull.Name}.b-cdn.net`;
}

/** Every hostname of the pull zone in lower case, else its system hostname. */
function siteHosts(pull: BunnyPullZone): string[] {
  const hosts = (pull.Hostnames ?? []).map((h) => h.Value.toLowerCase());
  return hosts.length > 0 ? hosts : [`${pull.Name}.b-cdn.net`];
}
