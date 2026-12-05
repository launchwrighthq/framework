import { BaseDriver, z } from '@launchwrighthq/kernel';
import { basicAuth, type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const mailgunStatusConfig = z.strictObject({
  apiKey: z.string().min(1),
  /** An EU account answers only on the EU host. The US host answers 401 for an EU key. */
  region: z.enum(['us', 'eu']).default('us'),
});

const domains = z.object({ items: z.array(z.object({ name: z.string(), state: z.string() })) });

/**
 * Mailgun: `GET /v3/domains`. Mailgun has no balance API. A `disabled` domain is what a lapsed
 * account looks like, so it reads not ok. An `unverified` domain is a setup state, not a fault.
 */
export class MailgunStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof mailgunStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('mailgun', STATUS_SPEC_VERSION, ['auth']);
    this.cfg = mailgunStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const host = this.cfg.region === 'eu' ? 'api.eu.mailgun.net' : 'api.mailgun.net';
    const { body } = await requestJson(this.fetchFn, 'status', 'mailgun', {
      url: `https://${host}/v3/domains?limit=100`,
      headers: { authorization: basicAuth('api', this.cfg.apiKey) },
    });
    const items = readBody(domains, body, 'status', 'mailgun', 'domains').items;
    const disabled = items.filter((d) => d.state === 'disabled').map((d) => d.name);
    if (disabled.length > 0) return { ok: false, detail: `${disabled.length} disabled domains: ${disabled.join(', ')}` };
    const unverified = items.filter((d) => d.state === 'unverified').length;
    return { ok: true, detail: `key accepted, ${items.length} domains${unverified ? `, ${unverified} unverified` : ''}` };
  }
}
