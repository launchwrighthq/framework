import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { formatMoney, money, toMajor } from '../../services/money.mts';
import { short } from '../../services/reading.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const runpodStatusConfig = z.strictObject({
  apiKey: z.string().min(1),
  /** USD below which the account needs a person. */
  minBalance: z.number().default(25),
  /** Hours of spend left at the current burn rate below which the account needs a person. */
  minRunwayHours: z.number().positive().default(48),
  url: z.url().default('https://api.runpod.io/graphql'),
});

const answer = z.object({
  data: z.object({ myself: z.object({ clientBalance: z.number(), currentSpendPerHr: z.number().nullish() }) }).nullish(),
  errors: z.array(z.object({ message: z.string() })).nullish(),
});

/**
 * RunPod: `myself { clientBalance currentSpendPerHr }` over GraphQL. RunPod reports a burn rate,
 * so the probe also checks the runway: hours of spend left at the current rate.
 * The GraphQL endpoint takes the key in the query string, so no error names the URL.
 */
export class RunpodStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof runpodStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('runpod', STATUS_SPEC_VERSION, ['auth', 'balance']);
    this.cfg = runpodStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const { body } = await requestJson(this.fetchFn, 'status', 'runpod', {
      method: 'POST',
      url: `${this.cfg.url}?api_key=${encodeURIComponent(this.cfg.apiKey)}`,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'query { myself { clientBalance currentSpendPerHr } }' }),
    });
    const parsed = readBody(answer, body, 'status', 'runpod', 'graphql');
    // GraphQL answers 200 with an `errors` array, so the status alone proves nothing.
    if (parsed.errors?.length) {
      const unauthorised = parsed.errors.some((e) => /unauthori[sz]ed|api key/i.test(e.message));
      throw new LaunchwrightError(
        unauthorised ? 'ops.status.auth' : 'ops.status.read',
        unauthorised ? 'runpod: graphql rejected the credential' : 'runpod: graphql refused the query',
        { context: { supplier: 'runpod' } },
      );
    }
    const me = parsed.data?.myself;
    if (!me) throw new LaunchwrightError('ops.status.read', 'runpod: graphql answered no account', { context: { supplier: 'runpod' } });

    const balance = money(me.clientBalance, 'USD');
    const burn = me.currentSpendPerHr ?? 0;
    const runway = burn > 0 ? toMajor(balance) / burn : null;
    const belowFloor = toMajor(balance) < this.cfg.minBalance;
    const shortRunway = runway !== null && runway < this.cfg.minRunwayHours;
    const pace = runway === null ? 'nothing running' : `${short(Math.floor(runway * 10) / 10)}h left at ${burn.toFixed(2)}/h`;
    const why = belowFloor
      ? `, below the floor of ${this.cfg.minBalance}`
      : shortRunway
        ? `, under the ${this.cfg.minRunwayHours}h runway minimum`
        : '';
    return { ok: !belowFloor && !shortRunway, balance, detail: `${formatMoney(balance)} left, ${pace}${why}` };
  }
}
