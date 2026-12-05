import { BaseDriver } from '@launchwrighthq/kernel';
import { type ContaboAuthConfig, contaboAuthConfig, contaboInstances } from '../../services/contabo.mts';
import { type FetchLike, globalFetch, type HttpOptions } from '../../services/http.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const contaboStatusConfig = contaboAuthConfig;

/** Instance states that need a person: an unpaid order, a failed install, a check by Contabo. */
export const CONTABO_ATTENTION = new Set(['pending_payment', 'error', 'verification_required', 'product_not_available']);

/**
 * Contabo: a token login, then `GET /compute/instances`. Contabo has no balance API. An instance
 * in a state from CONTABO_ATTENTION reads not ok.
 */
export class ContaboStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: ContaboAuthConfig;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('contabo', STATUS_SPEC_VERSION, ['auth']);
    this.cfg = contaboStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const all = await contaboInstances(this.fetchFn, 'status', this.cfg);
    const bad = all.filter((i) => CONTABO_ATTENTION.has(i.status));
    if (bad.length > 0) {
      return { ok: false, detail: `${bad.length} of ${all.length} instances need attention: ${bad.map((i) => `${i.displayName || i.name} ${i.status}`).join(', ')}` };
    }
    return { ok: true, detail: `login accepted, ${all.length} instances, ${all.filter((i) => i.status === 'running').length} running` };
  }
}
