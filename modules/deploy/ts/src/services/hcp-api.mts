import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type ProviderFetch, providerRequest, readProviderBody, REDIRECT_STATUSES } from '@launchwrighthq/kernel/fetch';

export interface HcpWorkspace {
  id: string;
  name: string;
  executionMode: string;
}

export interface HcpStateVersion {
  id: string;
  serial: number;
  downloadUrl: string;
  /** The `created-at` attribute, in ISO 8601. */
  createdAt?: string;
}

const JSON_API = 'application/vnd.api+json';
const AREA = 'deploy.state';
const SUPPLIER = 'hcp';
const PAGE_SIZE = 100;
const REDIRECTS = [...REDIRECT_STATUSES];

async function streamBytes(body: unknown): Promise<Uint8Array> {
  const stream = body as ReadableStream<Uint8Array> | null;
  return stream === null ? new Uint8Array() : new Uint8Array(await new Response(stream).arrayBuffer());
}

const workspaceBody = z.object({
  data: z.object({ id: z.string(), attributes: z.object({ name: z.string(), 'execution-mode': z.string() }) }),
});
const stateVersion = z.object({
  id: z.string(),
  attributes: z.object({ serial: z.number().int(), 'hosted-state-download-url': z.string(), 'created-at': z.string().optional(), status: z.string().optional() }),
});
const oneVersion = z.object({ data: stateVersion });
// A listed version can be `pending` (no state data yet) or `discarded`, and then has nothing to download.
const listedVersion = z.object({
  id: z.string(),
  attributes: stateVersion.shape.attributes.extend({ 'hosted-state-download-url': z.string().nullish() }),
});
const versionPage = z.object({
  data: z.array(listedVersion),
  meta: z.object({ pagination: z.object({ 'next-page': z.number().int().nullish() }).nullish() }).nullish(),
});

function toVersion(v: z.infer<typeof stateVersion>): HcpStateVersion {
  const createdAt = v.attributes['created-at'];
  return { id: v.id, serial: v.attributes.serial, downloadUrl: v.attributes['hosted-state-download-url'], ...(createdAt !== undefined ? { createdAt } : {}) };
}

/** A listed version with state data: status `finalized` or none, and a download URL. */
function finalized(v: z.infer<typeof listedVersion>): v is z.infer<typeof stateVersion> {
  return typeof v.attributes['hosted-state-download-url'] === 'string' && (v.attributes.status ?? 'finalized') === 'finalized';
}

/**
 * The HCP Terraform API calls of the `hcp` state driver and the `hcp` state mirror. Each call goes
 * through `providerRequest`, so an error is `deploy.state.<suffix>` and never holds the token, a URL
 * query or a body. The token goes only to `https://<hostname>`, never to a download host.
 */
export class HcpApi {
  private readonly base: string;
  private readonly token: string;
  private readonly fetchFn: ProviderFetch<string>;

  constructor(opts: { hostname: string; token: string; fetch?: ProviderFetch<string> }) {
    this.base = `https://${opts.hostname}`;
    this.token = opts.token;
    this.fetchFn = opts.fetch ?? ((url, init) => fetch(url, init));
  }

  private async call(method: 'GET' | 'POST', path: string, what: string, opts: { body?: unknown; allow?: number[] } = {}): Promise<{ status: number; body: unknown }> {
    const headers: Record<string, string> = { authorization: `Bearer ${this.token}` };
    // HCP Terraform answers 415 to a POST without this content type, also to one with no body such as unlock.
    if (method === 'POST') headers['content-type'] = JSON_API;
    const res = await providerRequest(this.fetchFn, {
      area: AREA,
      supplier: SUPPLIER,
      accept: JSON_API,
      what,
      req: { method, url: `${this.base}${path}`, headers, ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}) },
      ...(opts.allow ? { allow: opts.allow } : {}),
    });
    return { status: res.status, body: res.body };
  }

  /** The workspace `name` of organization `org`, or null when HCP answers 404. */
  async workspace(org: string, name: string): Promise<HcpWorkspace | null> {
    const what = 'read workspace';
    const res = await this.call('GET', `/api/v2/organizations/${encodeURIComponent(org)}/workspaces/${encodeURIComponent(name)}`, what, { allow: [404] });
    if (res.status === 404) return null;
    const d = readProviderBody(workspaceBody, res.body, { area: AREA, supplier: SUPPLIER, what }).data;
    return { id: d.id, name: d.attributes.name, executionMode: d.attributes['execution-mode'] };
  }

  /** The current state version of a workspace, or null when the workspace holds no state. */
  async currentStateVersion(workspaceId: string): Promise<HcpStateVersion | null> {
    const what = 'read current state version';
    const res = await this.call('GET', `/api/v2/workspaces/${encodeURIComponent(workspaceId)}/current-state-version`, what, { allow: [404] });
    if (res.status === 404) return null;
    return toVersion(readProviderBody(oneVersion, res.body, { area: AREA, supplier: SUPPLIER, what }).data);
  }

  /** Every finalized state version of a workspace, oldest serial first. */
  async stateVersions(org: string, workspace: string): Promise<HcpStateVersion[]> {
    const what = 'list state versions';
    const out: HcpStateVersion[] = [];
    let page: number | null | undefined = 1;
    while (page !== null && page !== undefined) {
      const q = new URLSearchParams({
        'filter[organization][name]': org,
        'filter[workspace][name]': workspace,
        'page[number]': String(page),
        'page[size]': String(PAGE_SIZE),
      });
      const res = await this.call('GET', `/api/v2/state-versions?${q.toString()}`, what);
      const body = readProviderBody(versionPage, res.body, { area: AREA, supplier: SUPPLIER, what });
      out.push(...body.data.filter(finalized).map(toVersion));
      page = body.meta?.pagination?.['next-page'];
    }
    return out.sort((a, b) => a.serial - b.serial);
  }

  /**
   * The bytes at a `hosted-state-download-url`. HCP Terraform gives a URL on its own host that needs
   * the token and answers 302 to a signed URL of its object store, so the download follows one
   * redirect to an `https` URL. The token goes along only to the HCP host.
   */
  async download(url: string): Promise<Uint8Array> {
    const first = await this.fetchStream(url, REDIRECTS);
    if (!REDIRECTS.includes(first.status)) return streamBytes(first.body);
    const location = first.headers.get('location');
    const next = location === null || !URL.canParse(location, url) ? null : new URL(location, url);
    if (next === null || next.protocol !== 'https:') {
      throw new LaunchwrightError('deploy.state.redirect', `HCP Terraform answered the state download with HTTP ${first.status} and no https Location`, {
        context: { area: AREA, supplier: SUPPLIER, status: first.status },
      });
    }
    return streamBytes((await this.fetchStream(next.toString(), [])).body);
  }

  private async fetchStream(url: string, allow: number[]): Promise<{ status: number; headers: Headers; body: unknown }> {
    const sameHost = URL.canParse(url) && new URL(url).origin === this.base;
    return providerRequest(this.fetchFn, {
      area: AREA,
      supplier: SUPPLIER,
      what: 'download state version',
      expect: 'stream',
      allow,
      req: { method: 'GET', url, ...(sameHost ? { headers: { authorization: `Bearer ${this.token}` } } : {}) },
    });
  }

  async lock(workspaceId: string, reason: string): Promise<void> {
    await this.call('POST', `/api/v2/workspaces/${encodeURIComponent(workspaceId)}/actions/lock`, 'lock workspace', { body: { reason } });
  }

  async unlock(workspaceId: string): Promise<void> {
    await this.call('POST', `/api/v2/workspaces/${encodeURIComponent(workspaceId)}/actions/unlock`, 'unlock workspace');
  }

  /** Uploads one state version. HCP takes it only while the caller holds the workspace lock. */
  async createStateVersion(workspaceId: string, v: { serial: number; md5: string; lineage: string; state: Uint8Array }): Promise<void> {
    const body = {
      data: { type: 'state-versions', attributes: { serial: v.serial, md5: v.md5, lineage: v.lineage, state: Buffer.from(v.state).toString('base64') } },
    };
    await this.call('POST', `/api/v2/workspaces/${encodeURIComponent(workspaceId)}/state-versions`, 'create state version', { body });
  }
}
