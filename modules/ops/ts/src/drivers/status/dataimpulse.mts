import { BaseDriver, z } from '@launchwrighthq/kernel';
import { basicAuth, type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const dataimpulseStatusConfig = z.strictObject({
  /** The login and password of the proxy plan, sent as HTTP basic auth. */
  login: z.string().min(1),
  password: z.string().min(1),
  /** The traffic left, in GB, under which the plan needs a person. */
  minTraffic: z.number().nonnegative().default(1),
  url: z.url().default('https://gw.dataimpulse.com:777/api/stats'),
});

const stats = z.object({ total_traffic: z.number(), traffic_used: z.number(), traffic_left: z.number() });

/** DataImpulse counts a GB as 2^30 bytes: a 10 GB plan is 10737418240 bytes. */
const GB = 2 ** 30;
const gb = (bytes: number): number => Math.round((bytes / GB) * 100) / 100;

/** DataImpulse: `GET /api/stats` on the gateway gives the traffic of the plan in bytes. The answer also holds the login, which no reading carries. */
export class DataimpulseStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof dataimpulseStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('dataimpulse', STATUS_SPEC_VERSION, ['auth', 'quota']);
    this.cfg = dataimpulseStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const headers = { authorization: basicAuth(this.cfg.login, this.cfg.password) };
    const { body } = await requestJson(this.fetchFn, 'status', 'dataimpulse', { url: this.cfg.url, headers });
    const s = readBody(stats, body, 'status', 'dataimpulse', 'stats');
    const quota = { used: gb(s.traffic_used), limit: gb(s.total_traffic), unit: 'GB' };
    const left = gb(s.traffic_left);
    const ok = left >= this.cfg.minTraffic;
    const head = `${left} GB traffic left of ${quota.limit} GB`;
    return { ok, quota, detail: ok ? head : `${head}, under the ${this.cfg.minTraffic} GB minTraffic floor` };
  }
}
