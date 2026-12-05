import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { hasLabels, SERVER_SPEC_VERSION, type Server, type ServerProvider, type ServerSpec, type ServerState } from './contract.mts';

export const digitaloceanServerConfig = z.strictObject({
  /** A DigitalOcean API token with droplet read and write scopes. */
  token: z.string().min(1),
  url: z.url().default('https://api.digitalocean.com/v2'),
});

const droplet = z.object({
  id: z.number(),
  name: z.string(),
  status: z.string(),
  created_at: z.string().nullish(),
  size_slug: z.string(),
  region: z.object({ slug: z.string() }).nullish(),
  tags: z.array(z.string()).default([]),
  networks: z.object({ v4: z.array(z.object({ ip_address: z.string(), type: z.string() })).default([]) }).nullish(),
});
const one = z.object({ droplet });
const page = z.object({
  droplets: z.array(droplet),
  links: z.object({ pages: z.object({ next: z.string().nullish() }).nullish() }).nullish(),
});

const STATES: Record<string, ServerState> = { new: 'starting', active: 'running', off: 'stopped', archive: 'deleting' };
/** DigitalOcean's tag alphabet. A label becomes the tag `key:value`. */
const TAG = /^[A-Za-z0-9_:-]{1,255}$/;

/** The labels of a droplet: every tag of the form `key:value`. */
export function labelsOfTags(tags: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of tags) {
    const at = t.indexOf(':');
    if (at > 0) out[t.slice(0, at)] = t.slice(at + 1);
  }
  return out;
}

/** The tags for a set of labels. Throws `deploy.server.label` for a label DigitalOcean cannot store. */
export function tagsOfLabels(labels: Record<string, string>): string[] {
  return Object.entries(labels).map(([k, v]) => {
    const tag = `${k}:${v}`;
    if (!TAG.test(tag) || k.includes(':')) {
      throw new LaunchwrightError('deploy.server.label', `digitalocean: label ${k} cannot be a droplet tag (allowed: A-Z a-z 0-9 _ - :)`, { context: { provider: 'digitalocean', label: k } });
    }
    return tag;
  });
}

function toServer(d: z.infer<typeof droplet>): Server {
  return {
    id: String(d.id),
    name: d.name,
    provider: 'digitalocean',
    type: d.size_slug,
    location: d.region?.slug ?? null,
    state: STATES[d.status] ?? 'unknown',
    ipv4: d.networks?.v4.find((n) => n.type === 'public')?.ip_address ?? null,
    labels: labelsOfTags(d.tags),
    createdAt: d.created_at ?? null,
    billing: 'hourly',
  };
}

/**
 * DigitalOcean droplets: `POST /droplets`, `GET /droplets` by tag, `GET` and `DELETE
 * /droplets/{id}`. DigitalOcean has tags, not labels: a label `k=v` is the tag `k:v`. list()
 * filters on the first label on the server side and on the others in the driver.
 */
export class DigitaloceanServerProvider extends BaseDriver implements ServerProvider {
  readonly billing = 'hourly' as const;
  private readonly cfg: z.infer<typeof digitaloceanServerConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('digitalocean', SERVER_SPEC_VERSION, ['destroy', 'labels']);
    this.cfg = digitaloceanServerConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  private headers(json = false): Record<string, string> {
    return { authorization: `Bearer ${this.cfg.token}`, ...(json ? { 'content-type': 'application/json' } : {}) };
  }

  async create(spec: ServerSpec): Promise<Server> {
    const body = {
      name: spec.name,
      region: spec.location,
      size: spec.type,
      image: spec.image,
      tags: tagsOfLabels(spec.labels ?? {}),
      ...(spec.userData ? { user_data: spec.userData } : {}),
      ...(spec.sshKeys?.length ? { ssh_keys: spec.sshKeys } : {}),
    };
    const res = await requestJson(this.fetchFn, 'server', 'digitalocean', { method: 'POST', url: `${this.cfg.url}/droplets`, headers: this.headers(true), body: JSON.stringify(body) }, 'create');
    return toServer(readBody(one, res.body, 'server', 'digitalocean', 'create').droplet);
  }

  async list(labels?: Record<string, string>): Promise<Server[]> {
    const [first] = tagsOfLabels(labels ?? {});
    const out: Server[] = [];
    for (let n = 1, more = true; more; n += 1) {
      const query = `page=${n}&per_page=200${first ? `&tag_name=${encodeURIComponent(first)}` : ''}`;
      const res = await requestJson(this.fetchFn, 'server', 'digitalocean', { url: `${this.cfg.url}/droplets?${query}`, headers: this.headers() }, 'list');
      const parsed = readBody(page, res.body, 'server', 'digitalocean', 'list');
      out.push(...parsed.droplets.map(toServer));
      more = Boolean(parsed.links?.pages?.next);
    }
    return out.filter((s) => hasLabels(s, labels));
  }

  async status(id: string): Promise<Server> {
    const res = await requestJson(this.fetchFn, 'server', 'digitalocean', { url: `${this.cfg.url}/droplets/${encodeURIComponent(id)}`, headers: this.headers() }, `status of ${id}`);
    return toServer(readBody(one, res.body, 'server', 'digitalocean', 'status').droplet);
  }

  async destroy(id: string): Promise<void> {
    await requestJson(this.fetchFn, 'server', 'digitalocean', { method: 'DELETE', url: `${this.cfg.url}/droplets/${encodeURIComponent(id)}`, headers: this.headers() }, `destroy of ${id}`);
  }
}
