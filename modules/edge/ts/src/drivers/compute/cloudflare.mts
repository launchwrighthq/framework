import { LaunchwrightError } from '@launchwrighthq/kernel';
import { assetKey, base64, CloudflareApi } from '../../services/cloudflare-api.mts';
import { emailRoutes, writeEmailRoute } from '../../services/cloudflare-email-routing.mts';
import { contentTypeOf, type StaticFile } from '../staticSite/contract.mts';
import { EdgeBaseDriver, type EdgeDeps, keyName } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { COMPUTE_SPEC_VERSION, type ComputeBundle, type ComputeDriver, type ComputeSettings, type Deployment } from './contract.mts';

interface RouteWire {
  id: string;
  pattern: string;
  script?: string;
}

interface NamespaceWire {
  id: string;
  title: string;
}

/**
 * Cloudflare Workers. `deploy` uploads the bundle as an ES module worker
 * (`PUT /accounts/{account}/workers/scripts/{name}`, multipart). The desired state is the Worker
 * routes of the zone (`zoneId`): `route <pattern>` runs the script. Only the routes need the zone,
 * so a deploy without routes, such as one to `workers.dev`, runs without `zoneId`. A bundle with
 * `crons` sets the cron triggers of the script after the upload, and first checks that the
 * account has a `workers.dev` subdomain, which cron triggers need. A bundle with `emailRoutes` finds
 * the zone of each address before the upload and writes its Email Routing rule after it.
 */
export class CloudflareComputeDriver extends EdgeBaseDriver<ComputeSettings> implements ComputeDriver {
  private readonly api: CloudflareApi;
  private readonly ids = new Map<string, string>();

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('cloudflare', 'compute', COMPUTE_SPEC_VERSION);
    this.api = new CloudflareApi(cfg, deps.fetch, 'compute');
    this.api.account();
  }

  async read(s: ComputeSettings): Promise<EdgeState> {
    if (s.routes.length === 0) return {};
    const routes = await this.api.call<RouteWire[]>('GET', `/zones/${this.api.zone()}/workers/routes`);
    const out: EdgeState = {};
    for (const r of routes) {
      if (!s.routes.includes(r.pattern)) continue;
      this.ids.set(r.pattern, r.id);
      out[`route ${r.pattern}`] = r.script ?? null;
    }
    return out;
  }

  async apply(s: ComputeSettings, changes: readonly EdgeChange[]): Promise<void> {
    for (const c of changes) {
      const pattern = keyName(c.key, 'route');
      const body = { pattern, script: s.name };
      const id = this.ids.get(pattern);
      if (c.action === 'update' && id !== undefined) await this.api.call('PUT', `/zones/${this.api.zone()}/workers/routes/${encodeURIComponent(id)}`, body);
      else await this.api.call('POST', `/zones/${this.api.zone()}/workers/routes`, body);
    }
  }

  /**
   * Uploads the static assets of a Worker (Workers static assets): an upload session with the
   * manifest, then one upload per bucket that the session asks for. Gives the completion JWT.
   */
  private async uploadAssets(name: string, files: readonly StaticFile[]): Promise<string> {
    const entries = await Promise.all(
      files.map(async (f) => {
        const value = base64(f.body);
        return { file: f, value, key: await assetKey(value, f.path) };
      }),
    );
    const manifest = Object.fromEntries(entries.map((e) => [e.file.path, { hash: e.key, size: e.file.body.byteLength }]));
    const session = await this.api.call<{ jwt: string; buckets?: string[][] }>(
      'POST',
      `/accounts/${this.api.account()}/workers/scripts/${encodeURIComponent(name)}/assets-upload-session`,
      { manifest },
    );
    let completion = session.jwt;
    for (const bucket of session.buckets ?? []) {
      const form = new FormData();
      for (const key of bucket) {
        const e = entries.find((x) => x.key === key);
        if (e === undefined) throw new LaunchwrightError('edge.compute.assets', `Cloudflare asked for an asset that the bundle does not hold: ${key}`, { context: { name, key } });
        form.append(key, new Blob([e.value], { type: contentTypeOf(e.file) }), key);
      }
      const out = await this.api.call<{ jwt?: string } | undefined>('POST', `/accounts/${this.api.account()}/workers/assets/upload?base64=true`, undefined, { raw: form, token: session.jwt });
      if (out?.jwt !== undefined) completion = out.jwt;
    }
    return completion;
  }

  rollbackHint(name: string): string {
    return `wrangler rollback --name ${name}, or the Cloudflare deployments API (POST /accounts/<account id>/workers/scripts/${name}/deployments with the previous version id)`;
  }

  async deploy(bundle: ComputeBundle): Promise<Deployment> {
    const routes = bundle.emailRoutes === undefined ? [] : await emailRoutes(this.api, bundle.emailRoutes);
    const subdomain = await this.requiredSubdomain(bundle);
    const form = new FormData();
    const bindings: Array<Record<string, string>> = [
      ...Object.entries(bundle.vars ?? {}).map(([name, text]) => ({ type: 'plain_text', name, text })),
      ...Object.entries(bundle.secrets ?? {}).map(([name, text]) => ({ type: 'secret_text', name, text })),
    ];
    for (const [name, title] of Object.entries(bundle.kvNamespaces ?? {})) bindings.push({ type: 'kv_namespace', name, namespace_id: await this.namespaceId(title) });
    const assets = bundle.assets === undefined ? undefined : { jwt: await this.uploadAssets(bundle.name, bundle.assets), ...(bundle.assetsConfig !== undefined ? { config: bundle.assetsConfig } : {}) };
    if (assets !== undefined) bindings.push({ type: 'assets', name: 'ASSETS' });
    const metadata = {
      main_module: 'worker.mjs',
      compatibility_date: bundle.compatibilityDate ?? '2026-11-01',
      ...(assets !== undefined ? { assets } : {}),
      ...(bindings.length > 0 ? { bindings } : {}),
    };
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }), 'metadata.json');
    form.append('worker.mjs', new Blob([bundle.code], { type: 'application/javascript+module' }), 'worker.mjs');
    const out = await this.api.call<{ id?: string; etag?: string }>('PUT', `/accounts/${this.api.account()}/workers/scripts/${encodeURIComponent(bundle.name)}`, undefined, {
      raw: form,
    });
    if (bundle.crons !== undefined) {
      const schedules = bundle.crons.map((cron) => ({ cron }));
      await this.api.call('PUT', `/accounts/${this.api.account()}/workers/scripts/${encodeURIComponent(bundle.name)}/schedules`, schedules);
    }
    const url = bundle.workersDev === undefined ? undefined : await this.workersDev(bundle.name, bundle.workersDev, subdomain);
    const emailRules = [];
    for (const route of routes) emailRules.push({ address: route.address, rule: await writeEmailRoute(this.api, route, bundle.name) });
    return {
      name: bundle.name,
      ...(out?.etag !== undefined ? { version: out.etag } : {}),
      ...(url !== undefined ? { url } : {}),
      ...(bundle.emailRoutes !== undefined ? { emailRules } : {}),
    };
  }

  /** The id of the Workers KV namespace `title`. Creates the namespace when the account has none of that title. */
  private async namespaceId(title: string): Promise<string> {
    const base = `/accounts/${this.api.account()}/storage/kv/namespaces`;
    const list = await this.api.call<NamespaceWire[]>('GET', `${base}?per_page=100`);
    const found = list.find((n) => n.title === title);
    if (found !== undefined) return found.id;
    return (await this.api.call<NamespaceWire>('POST', base, { title })).id;
  }

  /**
   * The `workers.dev` subdomain of the account, read before any write when the bundle has cron
   * triggers or turns the `workers.dev` route on. Cloudflare refuses both on an account without
   * one (a cron trigger gets 403 with code 10063), so the deploy stops with
   * `edge.compute.subdomain` before it uploads anything.
   */
  private async requiredSubdomain(bundle: ComputeBundle): Promise<string | undefined> {
    if ((bundle.crons ?? []).length === 0 && bundle.workersDev !== true) return undefined;
    const account = this.api.account();
    const sub = await this.api.call<{ subdomain?: string } | undefined>('GET', `/accounts/${account}/workers/subdomain`, undefined, { allow: [404] });
    if (sub?.subdomain !== undefined && sub.subdomain !== '') return sub.subdomain;
    const needs = (bundle.crons ?? []).length > 0 ? 'cron triggers of worker NAME need' : 'workers.dev route of worker NAME needs';
    throw new LaunchwrightError(
      'edge.compute.subdomain',
      `The Cloudflare account has no workers.dev subdomain, and the ${needs.replace('NAME', bundle.name)} one. ` +
        `Create it in the Cloudflare dashboard (Workers & Pages, then the workers.dev subdomain) or with PUT /accounts/${account}/workers/subdomain {"subdomain": "<name>"}, then deploy again.`,
      { context: { name: bundle.name, account: decodeURIComponent(account) } },
    );
  }

  /** Turns the `workers.dev` route of the script on or off. Gives its URL when on. */
  private async workersDev(name: string, enabled: boolean, subdomain: string | undefined): Promise<string | undefined> {
    const script = `/accounts/${this.api.account()}/workers/scripts/${encodeURIComponent(name)}`;
    await this.api.call('POST', `${script}/subdomain`, { enabled, previews_enabled: false });
    if (!enabled || subdomain === undefined) return undefined;
    return `https://${name}.${subdomain}.workers.dev`;
  }
}
