import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, readBody, requestJson } from '../../services/http.mts';
import { type Manifest, REGISTRY_SPEC_VERSION, type RegistryDriver } from './contract.mts';

export const ghcrConfig = z.strictObject({
  /** A GitHub token with `read:packages` and, to prune, `delete:packages`. */
  token: z.string().min(1),
  /** The user or organization that owns the packages. */
  owner: z.string().min(1),
  ownerType: z.enum(['org', 'user']).default('org'),
  url: z.url().default('https://api.github.com'),
});

const versions = z.array(
  z.object({
    id: z.number(),
    name: z.string().startsWith('sha256:'),
    updated_at: z.string().nullish(),
    metadata: z.object({ container: z.object({ tags: z.array(z.string()).default([]) }).nullish() }).nullish(),
  }),
);

/** The page size of the package versions API. A shorter page is the last one. */
const PAGE = 100;

/**
 * GitHub Container Registry through the packages API. A repository is a container package of
 * `owner`. A package version is one manifest: its `name` is the digest. GitHub frees the bytes
 * itself, so the driver has no `gc`.
 */
export class GhcrRegistry extends BaseDriver implements RegistryDriver {
  private readonly cfg: z.infer<typeof ghcrConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: { fetch?: FetchLike } = {}) {
    super('ghcr', REGISTRY_SPEC_VERSION, []);
    this.cfg = ghcrConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  private base(repository: string): string {
    const owner = `${this.cfg.ownerType === 'org' ? 'orgs' : 'users'}/${encodeURIComponent(this.cfg.owner)}`;
    return `${this.cfg.url}/${owner}/packages/container/${encodeURIComponent(repository)}/versions`;
  }

  private headers(): Record<string, string> {
    return { authorization: `Bearer ${this.cfg.token}`, 'x-github-api-version': '2022-11-28' };
  }

  async list(repository: string): Promise<Manifest[]> {
    const out: Manifest[] = [];
    for (let page = 1; ; page += 1) {
      const body = await requestJson(this.fetchFn, this.name, { url: `${this.base(repository)}?per_page=${PAGE}&page=${page}`, headers: this.headers() }, `the versions of ${repository}`);
      const rows = readBody(versions, body, this.name, 'package versions');
      for (const v of rows) out.push({ id: String(v.id), digest: v.name, tags: v.metadata?.container?.tags ?? [], updatedAt: v.updated_at ?? '' });
      if (rows.length < PAGE) return out;
    }
  }

  async remove(repository: string, manifest: Manifest): Promise<void> {
    await requestJson(this.fetchFn, this.name, { method: 'DELETE', url: `${this.base(repository)}/${encodeURIComponent(manifest.id)}`, headers: this.headers() }, `delete ${manifest.digest} of ${repository}`);
  }
}
