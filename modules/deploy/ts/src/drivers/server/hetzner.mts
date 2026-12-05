import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { SERVER_SPEC_VERSION, type Server, type ServerProvider, type ServerSpec, type ServerState } from './contract.mts';

export const hetznerServerConfig = z.strictObject({
  /** A Hetzner Cloud project token with read and write access. */
  token: z.string().min(1),
  url: z.url().default('https://api.hetzner.cloud/v1'),
});

const server = z.object({
  id: z.number(),
  name: z.string(),
  status: z.string(),
  created: z.string().nullish(),
  labels: z.record(z.string(), z.string()).default({}),
  server_type: z.object({ name: z.string() }),
  datacenter: z.object({ location: z.object({ name: z.string() }) }).nullish(),
  public_net: z.object({ ipv4: z.object({ ip: z.string() }).nullish() }).nullish(),
});
const one = z.object({ server });
const page = z.object({
  servers: z.array(server),
  meta: z.object({ pagination: z.object({ next_page: z.number().nullish() }) }).optional(),
});

const STATES: Record<string, ServerState> = {
  initializing: 'starting',
  starting: 'starting',
  running: 'running',
  stopping: 'stopped',
  off: 'stopped',
  deleting: 'deleting',
};

function toServer(s: z.infer<typeof server>): Server {
  return {
    id: String(s.id),
    name: s.name,
    provider: 'hetzner',
    type: s.server_type.name,
    location: s.datacenter?.location.name ?? null,
    state: STATES[s.status] ?? 'unknown',
    ipv4: s.public_net?.ipv4?.ip ?? null,
    labels: s.labels,
    createdAt: s.created ?? null,
    billing: 'hourly',
  };
}

/**
 * Hetzner Cloud servers: `POST /servers`, `GET /servers` with a label selector, `GET` and
 * `DELETE /servers/{id}`. Hetzner bills by the hour and stores labels, so list() filters on the
 * server side.
 */
export class HetznerServerProvider extends BaseDriver implements ServerProvider {
  readonly billing = 'hourly' as const;
  private readonly cfg: z.infer<typeof hetznerServerConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('hetzner', SERVER_SPEC_VERSION, ['destroy', 'labels']);
    this.cfg = hetznerServerConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  private headers(json = false): Record<string, string> {
    return { authorization: `Bearer ${this.cfg.token}`, ...(json ? { 'content-type': 'application/json' } : {}) };
  }

  async create(spec: ServerSpec): Promise<Server> {
    const body = {
      name: spec.name,
      server_type: spec.type,
      location: spec.location,
      image: spec.image,
      start_after_create: true,
      labels: spec.labels ?? {},
      ...(spec.userData ? { user_data: spec.userData } : {}),
      ...(spec.sshKeys?.length ? { ssh_keys: spec.sshKeys } : {}),
    };
    const res = await requestJson(this.fetchFn, 'server', 'hetzner', { method: 'POST', url: `${this.cfg.url}/servers`, headers: this.headers(true), body: JSON.stringify(body) }, 'create');
    return toServer(readBody(one, res.body, 'server', 'hetzner', 'create').server);
  }

  async list(labels?: Record<string, string>): Promise<Server[]> {
    const selector = Object.entries(labels ?? {})
      .map(([k, v]) => `${k}=${v}`)
      .join(',');
    const out: Server[] = [];
    for (let n: number | null | undefined = 1; n; ) {
      const query = `page=${n}&per_page=50${selector ? `&label_selector=${encodeURIComponent(selector)}` : ''}`;
      const res = await requestJson(this.fetchFn, 'server', 'hetzner', { url: `${this.cfg.url}/servers?${query}`, headers: this.headers() }, 'list');
      const parsed = readBody(page, res.body, 'server', 'hetzner', 'list');
      out.push(...parsed.servers.map(toServer));
      n = parsed.meta?.pagination.next_page;
    }
    return out;
  }

  async status(id: string): Promise<Server> {
    const res = await requestJson(this.fetchFn, 'server', 'hetzner', { url: `${this.cfg.url}/servers/${encodeURIComponent(id)}`, headers: this.headers() }, `status of ${id}`);
    return toServer(readBody(one, res.body, 'server', 'hetzner', 'status').server);
  }

  async destroy(id: string): Promise<void> {
    await requestJson(this.fetchFn, 'server', 'hetzner', { method: 'DELETE', url: `${this.cfg.url}/servers/${encodeURIComponent(id)}`, headers: this.headers() }, `destroy of ${id}`);
  }
}
