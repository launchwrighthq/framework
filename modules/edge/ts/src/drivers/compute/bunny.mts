import { LaunchwrightError } from '@launchwrighthq/kernel';
import { BunnyApi, type BunnyPullZone } from '../../services/bunny-api.mts';
import { EdgeBaseDriver, type EdgeDeps, keyName } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { COMPUTE_SPEC_VERSION, type ComputeBundle, type ComputeDriver, type ComputeSettings, type Deployment, refuseWorkerParts } from './contract.mts';

interface EdgeScript {
  Id: number;
  Name: string;
  CurrentReleaseId?: number;
  LinkedPullZones?: Array<{ Id: number; PullZoneName?: string; DefaultHostname?: string }> | null;
}

/** The CDN script type of Edge Scripting (`EdgeScriptTypes`: 0 DNS, 1 CDN, 2 Middleware). */
const SCRIPT_TYPE_CDN = 1;

/** The hostname of a route. Bunny runs a script on whole hostnames, so a path part is not used. */
function routeHost(route: string): string {
  return (route.split('/')[0] ?? route).toLowerCase();
}

/**
 * Bunny Edge Scripting. The script is found by name. A new script gets a linked pull zone of the
 * same name; the routes are hostnames of that pull zone. `deploy` uploads the code and publishes it.
 */
export class BunnyComputeDriver extends EdgeBaseDriver<ComputeSettings> implements ComputeDriver {
  private readonly api: BunnyApi;
  /** The script that the last `read` found (or did not find). Undefined before a read. */
  private script: { script: EdgeScript | undefined } | undefined;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('bunny', 'compute', COMPUTE_SPEC_VERSION);
    this.api = new BunnyApi(cfg, deps.fetch, 'compute');
    this.api.apiKey();
  }

  private async find(name: string): Promise<EdgeScript | undefined> {
    const q = new URLSearchParams({ search: name, includeLinkedPullzones: 'true' });
    const page = await this.api.call<{ Items?: EdgeScript[] | null }>('GET', `/compute/script?${q}`);
    return (page.Items ?? []).find((s) => s.Name === name);
  }

  private create(name: string, code?: string): Promise<EdgeScript> {
    return this.api.call<EdgeScript>('POST', '/compute/script', {
      Name: name,
      ScriptType: SCRIPT_TYPE_CDN,
      CreateLinkedPullZone: true,
      LinkedPullZoneName: name,
      ...(code !== undefined ? { Code: code } : {}),
    });
  }

  async read(s: ComputeSettings): Promise<EdgeState> {
    const script = await this.find(s.name);
    this.script = { script };
    const zoneId = script?.LinkedPullZones?.[0]?.Id;
    if (zoneId === undefined) return {};
    const zone = await this.api.call<BunnyPullZone>('GET', `/pullzone/${zoneId}`);
    const hosts = new Set((zone.Hostnames ?? []).map((h) => h.Value.toLowerCase()));
    return Object.fromEntries(s.routes.filter((r) => hosts.has(routeHost(r))).map((r) => [`route ${r}`, s.name]));
  }

  async apply(s: ComputeSettings, changes: readonly EdgeChange[]): Promise<void> {
    if (changes.length === 0) return;
    const known = this.script !== undefined ? this.script.script : await this.find(s.name);
    const script = known ?? (await this.create(s.name));
    const zoneId = script.LinkedPullZones?.[0]?.Id;
    if (zoneId === undefined) {
      throw new LaunchwrightError('edge.apply.manual', `The Bunny edge script "${s.name}" has no linked pull zone. Link a pull zone to it in the Bunny dashboard.`, {
        context: { capability: 'compute', script: s.name },
      });
    }
    for (const c of changes) {
      await this.api.call('POST', `/pullzone/${zoneId}/addHostname`, { Hostname: routeHost(keyName(c.key, 'route')) });
    }
    this.script = undefined;
  }

  async deploy(bundle: ComputeBundle): Promise<Deployment> {
    refuseWorkerParts(this.provider, bundle);
    const found = await this.find(bundle.name);
    const script = found ?? (await this.create(bundle.name, bundle.code));
    if (found !== undefined) await this.api.call('POST', `/compute/script/${script.Id}/code`, { Code: bundle.code });
    await this.api.call('POST', `/compute/script/${script.Id}/publish`, { Note: 'lw edge deploy' });
    return { name: bundle.name };
  }
}
