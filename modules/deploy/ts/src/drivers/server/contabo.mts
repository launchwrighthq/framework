import { randomUUID } from 'node:crypto';
import { BaseDriver, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { hasLabels, SERVER_SPEC_VERSION, type Server, type ServerProvider, type ServerSpec, type ServerState } from './contract.mts';

export const contaboServerConfig = z.strictObject({
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  username: z.string().min(1),
  password: z.string().min(1),
  authUrl: z.url().default('https://auth.contabo.com/auth/realms/contabo/protocol/openid-connect/token'),
  url: z.url().default('https://api.contabo.com/v1'),
  /** Contract months of a new server. */
  period: z.number().int().positive().default(1),
});

const token = z.object({ access_token: z.string().min(1) });
const instance = z.object({
  instanceId: z.number(),
  name: z.string().nullish(),
  displayName: z.string().nullish(),
  status: z.string().nullish(),
  productId: z.string().nullish(),
  region: z.string().nullish(),
  createdDate: z.string().nullish(),
  cancelDate: z.string().nullish(),
  ipConfig: z.object({ v4: z.object({ ip: z.string() }).nullish() }).nullish(),
});
const data = z.object({ data: z.array(instance).min(1) });
const page = z.object({ data: z.array(instance), _pagination: z.object({ totalPages: z.number() }) });
const cancelled = z.object({ data: z.array(z.object({ instanceId: z.number(), cancelDate: z.string().nullish() })).min(1) });

const STATES: Record<string, ServerState> = {
  provisioning: 'starting',
  installing: 'starting',
  pending_payment: 'starting',
  running: 'running',
  stopped: 'stopped',
  uninstalled: 'stopped',
};

function toServer(i: z.infer<typeof instance>, today: string, spec?: ServerSpec): Server {
  const cancelDate = i.cancelDate ? i.cancelDate.slice(0, 10) : null;
  const state: ServerState = cancelDate && cancelDate <= today ? 'cancelled' : (STATES[i.status ?? ''] ?? (spec ? 'starting' : 'unknown'));
  return {
    id: String(i.instanceId),
    name: i.displayName || i.name || spec?.name || String(i.instanceId),
    provider: 'contabo',
    type: i.productId ?? spec?.type ?? 'unknown',
    location: i.region ?? spec?.location ?? null,
    state,
    ipv4: i.ipConfig?.v4?.ip ?? null,
    labels: {},
    createdAt: i.createdDate ?? null,
    billing: 'monthly',
    cancelDate,
  };
}

/**
 * Contabo VPS. Every server is a monthly contract paid in advance, so destroy() throws
 * `deploy.server.destroy-unsupported` and names `cancel`. cancel() ends the contract at the end of
 * its paid term (`POST /compute/instances/{id}/cancel`); Contabo publishes no undo. Contabo stores no
 * labels: a server has none, and list() with labels returns no server.
 *
 * Every call mints a token with the password grant first. Contabo wants a new `x-request-id` (a
 * UUID) on each API call.
 */
export class ContaboServerProvider extends BaseDriver implements ServerProvider {
  readonly billing = 'monthly' as const;
  private readonly cfg: z.infer<typeof contaboServerConfig>;
  private readonly fetchFn: FetchLike;
  private readonly now: () => Date;
  private readonly requestId: () => string;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions & { now?: () => Date; requestId?: () => string } = {}) {
    super('contabo', SERVER_SPEC_VERSION, ['cancel']);
    this.cfg = contaboServerConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
    this.now = opts.now ?? systemClock.date;
    this.requestId = opts.requestId ?? randomUUID;
  }

  private today(): string {
    return this.now().toISOString().slice(0, 10);
  }

  private async bearer(): Promise<Record<string, string>> {
    const form = new URLSearchParams({
      client_id: this.cfg.clientId,
      client_secret: this.cfg.clientSecret,
      username: this.cfg.username,
      password: this.cfg.password,
      grant_type: 'password',
    });
    const res = await requestJson(
      this.fetchFn,
      'server',
      'contabo',
      { method: 'POST', url: this.cfg.authUrl, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() },
      'token',
    );
    const access = readBody(token, res.body, 'server', 'contabo', 'token').access_token;
    return { authorization: `Bearer ${access}`, 'x-request-id': this.requestId() };
  }

  async create(spec: ServerSpec): Promise<Server> {
    const headers = { ...(await this.bearer()), 'content-type': 'application/json' };
    const sshKeys = (spec.sshKeys ?? []).map((k) => {
      const n = Number(k);
      if (!Number.isInteger(n)) {
        throw new LaunchwrightError('deploy.server.spec', `contabo: ssh key ${k} is not a Contabo secret id (a number)`, { context: { provider: 'contabo' } });
      }
      return n;
    });
    const body = {
      imageId: spec.image,
      productId: spec.type,
      region: spec.location,
      displayName: spec.name,
      period: this.cfg.period,
      ...(sshKeys.length ? { sshKeys } : {}),
      ...(spec.userData ? { userData: spec.userData } : {}),
    };
    const res = await requestJson(this.fetchFn, 'server', 'contabo', { method: 'POST', url: `${this.cfg.url}/compute/instances`, headers, body: JSON.stringify(body) }, 'create');
    const [created] = readBody(data, res.body, 'server', 'contabo', 'create').data;
    return toServer({ ...created!, displayName: created!.displayName ?? spec.name }, this.today(), spec);
  }

  async list(labels?: Record<string, string>): Promise<Server[]> {
    const headers = await this.bearer();
    const out: Server[] = [];
    for (let n = 1, pages = 1; n <= pages; n += 1) {
      const res = await requestJson(this.fetchFn, 'server', 'contabo', { url: `${this.cfg.url}/compute/instances?page=${n}&size=100`, headers }, 'list');
      const parsed = readBody(page, res.body, 'server', 'contabo', 'list');
      out.push(...parsed.data.map((i) => toServer(i, this.today())));
      pages = parsed._pagination.totalPages;
    }
    return out.filter((s) => hasLabels(s, labels));
  }

  async status(id: string): Promise<Server> {
    const headers = await this.bearer();
    const res = await requestJson(this.fetchFn, 'server', 'contabo', { url: `${this.cfg.url}/compute/instances/${encodeURIComponent(id)}`, headers }, `status of ${id}`);
    const [found] = readBody(data, res.body, 'server', 'contabo', 'status').data;
    return toServer(found!, this.today());
  }

  async destroy(id: string): Promise<void> {
    throw new LaunchwrightError(
      'deploy.server.destroy-unsupported',
      `contabo: server ${id} is a monthly contract paid in advance and has no destroy. Use cancel to end the contract at the end of its paid term.`,
      { context: { provider: 'contabo', id, use: 'cancel' } },
    );
  }

  async cancel(id: string): Promise<{ cancelDate: string | null }> {
    const headers = { ...(await this.bearer()), 'content-type': 'application/json' };
    const res = await requestJson(this.fetchFn, 'server', 'contabo', { method: 'POST', url: `${this.cfg.url}/compute/instances/${encodeURIComponent(id)}/cancel`, headers, body: '{}' }, `cancel of ${id}`);
    const [row] = readBody(cancelled, res.body, 'server', 'contabo', 'cancel').data;
    return { cancelDate: row?.cancelDate ? row.cancelDate.slice(0, 10) : null };
  }
}
