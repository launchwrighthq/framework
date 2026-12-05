import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const elevenlabsStatusConfig = z.strictObject({
  apiKey: z.string().min(1),
  /** The percent of the character allowance in use at which the account needs a person. */
  maxUsedPercent: z.number().positive().max(100).default(85),
  url: z.url().default('https://api.elevenlabs.io/v1'),
});

/** Subscription states of a charge that did not complete, or of an account that stopped. */
export const ELEVENLABS_UNPAID = ['past_due', 'incomplete', 'free_disabled'] as const;

const subscription = z.object({
  tier: z.string().nullish(),
  status: z.string().nullish(),
  character_count: z.number().nullish(),
  character_limit: z.number().nullish(),
});

/**
 * ElevenLabs: `GET /user/subscription` with header `xi-api-key`. An unpaid subscription reads not
 * ok before the allowance counts, and so does an allowance in use at `maxUsedPercent` or more.
 */
export class ElevenlabsStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof elevenlabsStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('elevenlabs', STATUS_SPEC_VERSION, ['auth', 'quota']);
    this.cfg = elevenlabsStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const { body } = await requestJson(this.fetchFn, 'status', 'elevenlabs', { url: `${this.cfg.url}/user/subscription`, headers: { 'xi-api-key': this.cfg.apiKey } });
    const sub = readBody(subscription, body, 'status', 'elevenlabs', 'subscription');
    const tier = sub.tier ?? 'unknown tier';
    const status = sub.status ?? 'unknown';
    if ((ELEVENLABS_UNPAID as readonly string[]).includes(status)) return { ok: false, detail: `subscription ${tier} is ${status}` };
    if (sub.character_count == null || !sub.character_limit) return { ok: true, detail: `${tier}, status ${status}; no character allowance` };
    const quota = { used: sub.character_count, limit: sub.character_limit, unit: 'characters' };
    const percent = (quota.used / quota.limit) * 100;
    const ok = percent < this.cfg.maxUsedPercent;
    const head = `${tier}, ${quota.used} of ${quota.limit} characters used (${percent.toFixed(1)}%)`;
    return { ok, quota, detail: ok ? head : `${head}, at or over the ${this.cfg.maxUsedPercent}% ceiling` };
  }
}
