import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, readBody, requestJson } from '../../services/http.mts';
import { type Manifest, REGISTRY_SPEC_VERSION, type RegistryDriver } from './contract.mts';

export const docrConfig = z.strictObject({
  /** A DigitalOcean API token with registry read and write and app read scopes. */
  token: z.string().min(1),
  /** The registry name of the account. */
  registry: z.string().min(1),
  url: z.url().default('https://api.digitalocean.com/v2'),
});

const pages = z.object({ pages: z.object({ next: z.string().nullish() }).nullish() }).nullish();

const digests = z.object({
  manifests: z.array(
    z.object({
      digest: z.string().startsWith('sha256:'),
      updated_at: z.string().nullish(),
      tags: z.array(z.string()).nullish(),
      size_bytes: z.number().nullish(),
      blobs: z.array(z.object({ digest: z.string(), compressed_size_bytes: z.number().nullish() })).nullish(),
    }),
  ),
  links: pages,
});

const componentImage = z.object({ image: z.object({ digest: z.string().nullish() }).nullish() }).loose();
const appSpec = z.object({ services: z.array(componentImage).nullish(), workers: z.array(componentImage).nullish(), jobs: z.array(componentImage).nullish() }).loose().nullish();
const apps = z.object({
  apps: z.array(z.object({ spec: appSpec, active_deployment: z.object({ spec: appSpec }).loose().nullish(), in_progress_deployment: z.object({ spec: appSpec }).loose().nullish() }).loose()).nullish(),
  links: pages,
});

const gc = z.object({ garbage_collection: z.object({ uuid: z.string(), status: z.string() }) });

/**
 * The digests that any app of the account pins, in its desired spec, its active deployment and
 * its deployment in progress. During a deploy those are two images, and both must stay.
 */
export function pinnedDigests(body: z.infer<typeof apps>): Set<string> {
  const out = new Set<string>();
  for (const app of body.apps ?? []) {
    for (const spec of [app.spec, app.active_deployment?.spec, app.in_progress_deployment?.spec]) {
      for (const c of [...(spec?.services ?? []), ...(spec?.workers ?? []), ...(spec?.jobs ?? [])]) {
        const d = c.image?.digest;
        if (d) out.add(d);
      }
    }
  }
  return out;
}

/**
 * DigitalOcean Container Registry. A deleted manifest frees no byte until a garbage collection
 * runs (`gc`). An App Platform spec pins an image by digest, so liveDigests() reads every app of
 * the account (`live`): the registry is shared by the whole account.
 */
export class DocrRegistry extends BaseDriver implements RegistryDriver {
  private readonly cfg: z.infer<typeof docrConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: { fetch?: FetchLike } = {}) {
    super('docr', REGISTRY_SPEC_VERSION, ['live', 'gc']);
    this.cfg = docrConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  private headers(): Record<string, string> {
    return { authorization: `Bearer ${this.cfg.token}` };
  }

  private repo(repository: string): string {
    return `${this.cfg.url}/registry/${encodeURIComponent(this.cfg.registry)}/repositories/${encodeURIComponent(repository)}/digests`;
  }

  async list(repository: string): Promise<Manifest[]> {
    const out: Manifest[] = [];
    for (let page = 1, more = true; more; page += 1) {
      const body = await requestJson(this.fetchFn, this.name, { url: `${this.repo(repository)}?per_page=100&page=${page}`, headers: this.headers() }, `the manifests of ${repository}`);
      const parsed = readBody(digests, body, this.name, 'manifests');
      for (const m of parsed.manifests) {
        out.push({
          id: m.digest,
          digest: m.digest,
          tags: m.tags ?? [],
          updatedAt: m.updated_at ?? '',
          ...(m.size_bytes != null ? { bytes: m.size_bytes } : {}),
          ...(m.blobs ? { blobs: m.blobs.map((b) => ({ digest: b.digest, bytes: b.compressed_size_bytes ?? 0 })) } : {}),
        });
      }
      more = Boolean(parsed.links?.pages?.next);
    }
    return out;
  }

  async remove(repository: string, manifest: Manifest): Promise<void> {
    // The API takes the digest as it is, colon included. list() reads only sha256 digests.
    await requestJson(this.fetchFn, this.name, { method: 'DELETE', url: `${this.repo(repository)}/${manifest.digest}`, headers: this.headers() }, `delete ${manifest.digest} of ${repository}`);
  }

  async liveDigests(): Promise<Set<string>> {
    const out = new Set<string>();
    for (let page = 1, more = true; more; page += 1) {
      const body = await requestJson(this.fetchFn, this.name, { url: `${this.cfg.url}/apps?per_page=100&page=${page}`, headers: this.headers() }, 'the apps of the account');
      const parsed = readBody(apps, body, this.name, 'apps');
      for (const d of pinnedDigests(parsed)) out.add(d);
      more = Boolean(parsed.links?.pages?.next);
    }
    return out;
  }

  /** Starts a garbage collection of untagged manifests and unreferenced blobs. Returns its id. */
  async collectGarbage(): Promise<string> {
    const body = await requestJson(
      this.fetchFn,
      this.name,
      { method: 'POST', url: `${this.cfg.url}/registry/${encodeURIComponent(this.cfg.registry)}/garbage-collection`, headers: { ...this.headers(), 'content-type': 'application/json' }, body: JSON.stringify({ type: 'untagged manifests and unreferenced blobs' }) },
      'garbage collection',
    );
    return readBody(gc, body, this.name, 'garbage collection').garbage_collection.uuid;
  }
}
