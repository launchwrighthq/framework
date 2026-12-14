import { FakeStateDriver } from '../../services/fake.mts';
import type { ComputeBundle, ComputeDriver, ComputeSettings, Deployment } from './contract.mts';

/** The `compute` fake: keeps the deployed bundles in `deployed`, by name. */
export class FakeComputeDriver extends FakeStateDriver<ComputeSettings> implements ComputeDriver {
  readonly deployed = new Map<string, ComputeBundle>();

  constructor(_cfg: Record<string, unknown> = {}) {
    super('compute');
  }

  /** An Email Routing rule is `unchanged` when the last deploy of the same name had its address, else `created`. */
  async deploy(bundle: ComputeBundle): Promise<Deployment> {
    const before = this.deployed.get(bundle.name)?.emailRoutes ?? [];
    this.deployed.set(bundle.name, bundle);
    return {
      name: bundle.name,
      version: String(this.deployed.size),
      ...(bundle.workersDev === true ? { url: `https://${bundle.name}.fake.workers.dev` } : {}),
      ...(bundle.emailRoutes !== undefined ? { emailRules: bundle.emailRoutes.map((address) => ({ address, rule: before.includes(address) ? ('unchanged' as const) : ('created' as const) })) } : {}),
    };
  }
}
