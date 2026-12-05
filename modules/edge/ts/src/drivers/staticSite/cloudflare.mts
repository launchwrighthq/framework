import { assetKey, base64, CloudflareApi } from '../../services/cloudflare-api.mts';
import { EdgeBaseDriver, type EdgeDeps, keyName } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import {
  contentTypeOf,
  fileRules,
  isRuleFile,
  siteFirst,
  STATIC_SITE_SPEC_VERSION,
  type StaticDeployment,
  type StaticFile,
  type StaticSite,
  type StaticSiteDriver,
  type StaticSiteSettings,
} from './contract.mts';

interface ProjectWire {
  name: string;
  production_branch?: string;
  subdomain?: string;
}

interface DomainWire {
  name: string;
  status?: string;
}

/** The largest upload request: 50 MiB of base64 text or 1,000 files, as in the direct upload of wrangler. */
const BATCH_BYTES = 50 * 1024 * 1024;
const BATCH_FILES = 1000;

/**
 * Cloudflare Pages, direct upload (the flow of `wrangler pages deploy`). The desired state is the
 * project (`accountId`) and its custom domains. `deploy` asks for the upload JWT, uploads the
 * files that Pages does not hold, and creates a deployment with the manifest, `_redirects` and
 * `_headers`.
 */
export class CloudflareStaticSiteDriver extends EdgeBaseDriver<StaticSiteSettings> implements StaticSiteDriver {
  private readonly api: CloudflareApi;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('cloudflare', 'staticSite', STATIC_SITE_SPEC_VERSION);
    this.api = new CloudflareApi(cfg, deps.fetch, 'staticSite');
    this.api.account();
  }

  private projectPath(project: string): string {
    return `/accounts/${this.api.account()}/pages/projects/${encodeURIComponent(project)}`;
  }

  async read(s: StaticSiteSettings): Promise<EdgeState> {
    const project = await this.api.call<ProjectWire | undefined>('GET', this.projectPath(s.project), undefined, { allow: [404] });
    if (project === undefined) return {};
    const out: EdgeState = { [`site ${s.project}`]: { branch: project.production_branch ?? 'main' } };
    if (s.domains.length === 0) return out;
    const domains = await this.api.call<DomainWire[]>('GET', `${this.projectPath(s.project)}/domains`);
    const names = new Set(domains.map((d) => d.name.toLowerCase()));
    for (const d of s.domains) if (names.has(d.toLowerCase())) out[`domain ${d.toLowerCase()}`] = s.project;
    return out;
  }

  async apply(s: StaticSiteSettings, changes: readonly EdgeChange[]): Promise<void> {
    for (const c of siteFirst(changes)) {
      if (c.key.startsWith('site ')) {
        if (c.action === 'create') await this.api.call('POST', `/accounts/${this.api.account()}/pages/projects`, { name: s.project, production_branch: s.branch });
        else await this.api.call('PATCH', this.projectPath(s.project), { production_branch: s.branch });
      } else {
        await this.api.call('POST', `${this.projectPath(s.project)}/domains`, { name: keyName(c.key, 'domain') });
      }
    }
  }

  rollbackHint(project: string): string {
    return `POST /accounts/<account id>/pages/projects/${project}/deployments/<previous deployment id>/rollback, or Rollback on the previous deployment in the Pages dashboard`;
  }

  async deploy(site: StaticSite): Promise<StaticDeployment> {
    const pages = site.files.filter((f) => !isRuleFile(f.path));
    const entries = await Promise.all(
      pages.map(async (f) => {
        const value = base64(f.body);
        return { file: f, value, key: await assetKey(value, f.path) };
      }),
    );
    const { jwt } = await this.api.call<{ jwt: string }>('GET', `${this.projectPath(site.project)}/upload-token`);
    const hashes = [...new Set(entries.map((e) => e.key))];
    const missing = new Set(await this.api.call<string[]>('POST', '/pages/assets/check-missing', { hashes }, { token: jwt }));
    const upload = entries.filter((e, i) => missing.has(e.key) && entries.findIndex((x) => x.key === e.key) === i);
    let batch: typeof upload = [];
    let bytes = 0;
    const flush = async (): Promise<void> => {
      if (batch.length === 0) return;
      const body = batch.map((e) => ({ key: e.key, value: e.value, metadata: { contentType: contentTypeOf(e.file) }, base64: true }));
      await this.api.call('POST', '/pages/assets/upload', body, { token: jwt });
      batch = [];
      bytes = 0;
    };
    for (const e of upload) {
      if (batch.length >= BATCH_FILES || (batch.length > 0 && bytes + e.value.length > BATCH_BYTES)) await flush();
      batch.push(e);
      bytes += e.value.length;
    }
    await flush();
    if (hashes.length > 0) await this.api.call('POST', '/pages/assets/upsert-hashes', { hashes }, { token: jwt });

    const form = new FormData();
    form.append('manifest', JSON.stringify(Object.fromEntries(entries.map((e) => [e.file.path, e.key]))));
    form.append('branch', site.branch ?? 'main');
    for (const rule of site.files.filter((f: StaticFile) => isRuleFile(f.path))) {
      const name = rule.path.slice(1);
      form.append(name, new Blob([new Uint8Array(rule.body)], { type: 'text/plain' }), name);
    }
    const out = await this.api.call<{ id: string; url: string }>('POST', `${this.projectPath(site.project)}/deployments`, undefined, { raw: form });
    return { project: site.project, url: out.url, files: pages.length, uploaded: upload.length, rules: fileRules(site) };
  }
}
