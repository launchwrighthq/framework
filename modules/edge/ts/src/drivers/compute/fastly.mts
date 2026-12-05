import { LaunchwrightError } from '@launchwrighthq/kernel';
import { EdgeBaseDriver, type EdgeDeps, keyName } from '../../services/driver.mts';
import { FastlyApi } from '../../services/fastly-api.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { COMPUTE_SPEC_VERSION, type ComputeBundle, type ComputeDriver, type ComputeSettings, type Deployment, refuseWorkerParts } from './contract.mts';

interface DomainWire {
  name: string;
}

/**
 * Fastly Compute: the Compute service (`serviceId`) runs the package. A route is a domain of the
 * service. `deploy` uploads the package (`.tar.gz` with the Wasm binary) to a clone of the active
 * version and activates it.
 */
export class FastlyComputeDriver extends EdgeBaseDriver<ComputeSettings> implements ComputeDriver {
  private readonly api: FastlyApi;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('fastly', 'compute', COMPUTE_SPEC_VERSION);
    this.api = new FastlyApi(cfg, deps.fetch, 'compute');
    this.api.service();
  }

  async read(s: ComputeSettings): Promise<EdgeState> {
    if (s.routes.length === 0) return {};
    const v = this.api.versionPath(await this.api.activeVersion());
    const domains = new Set((await this.api.call<DomainWire[]>('GET', `${v}/domain`)).map((d) => d.name));
    return Object.fromEntries(s.routes.filter((r) => domains.has(r)).map((r) => [`route ${r}`, s.name]));
  }

  async apply(_s: ComputeSettings, changes: readonly EdgeChange[]): Promise<void> {
    if (changes.length === 0) return;
    await this.api.editVersion(async (n) => {
      for (const c of changes) await this.api.call('POST', `${this.api.versionPath(n)}/domain`, { form: { name: keyName(c.key, 'route') } });
    });
  }

  async deploy(bundle: ComputeBundle): Promise<Deployment> {
    refuseWorkerParts(this.provider, bundle);
    const pkg = bundle.package;
    if (pkg === undefined) {
      throw new LaunchwrightError('edge.compute.package', 'Fastly Compute needs the package (.tar.gz with the Wasm binary). Build it with the Fastly CLI from the fastly bundle.', {
        context: { provider: 'fastly', name: bundle.name },
      });
    }
    const version = await this.api.editVersion(async (n) => {
      const form = new FormData();
      form.set('package', new Blob([new Uint8Array(pkg)], { type: 'application/gzip' }), `${bundle.name}.tar.gz`);
      await this.api.call('PUT', `${this.api.versionPath(n)}/package`, { raw: form });
    });
    return { name: bundle.name, version: String(version) };
  }
}
