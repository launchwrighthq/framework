import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const hetznerStatusConfig = z.strictObject({
  /** A read-only Hetzner Cloud project token. */
  token: z.string().min(1),
  url: z.url().default('https://api.hetzner.cloud/v1'),
});

const page = z.object({
  servers: z.array(z.object({ name: z.string(), status: z.string(), locked: z.boolean() })),
  meta: z.object({ pagination: z.object({ next_page: z.number().nullish() }) }).optional(),
});

/**
 * Hetzner Cloud: `GET /servers`, every page. Hetzner has no balance API. A locked server is the
 * signal a person must act on (Hetzner locks a server for an unpaid invoice or an abuse case).
 */
export class HetznerStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof hetznerStatusConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('hetzner', STATUS_SPEC_VERSION, ['auth']);
    this.cfg = hetznerStatusConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async probe(): Promise<StatusReading> {
    const servers: Array<z.infer<typeof page>['servers'][number]> = [];
    for (let n: number | null | undefined = 1; n; ) {
      const { body } = await requestJson(this.fetchFn, 'status', 'hetzner', {
        url: `${this.cfg.url}/servers?page=${n}&per_page=50`,
        headers: { authorization: `Bearer ${this.cfg.token}` },
      });
      const parsed = readBody(page, body, 'status', 'hetzner', 'servers');
      servers.push(...parsed.servers);
      n = parsed.meta?.pagination.next_page;
    }
    const locked = servers.filter((s) => s.locked).map((s) => s.name);
    if (locked.length > 0) {
      return { ok: false, detail: `${locked.length} of ${servers.length} servers locked: ${locked.join(', ')}` };
    }
    const running = servers.filter((s) => s.status === 'running').length;
    return { ok: true, detail: `token accepted, ${servers.length} servers, ${running} running` };
  }
}
