import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type Manifest, REGISTRY_SPEC_VERSION, type RegistryDriver } from './contract.mts';

const manifest = z.strictObject({
  id: z.string().optional(),
  digest: z.string().startsWith('sha256:'),
  tags: z.array(z.string()).default([]),
  updatedAt: z.string().default(''),
  bytes: z.number().optional(),
});

export const fakeRegistryConfig = z.strictObject({
  /** The manifests of each repository at start. */
  repositories: z.record(z.string(), z.array(manifest)).default({}),
  /** The digests that liveDigests() answers. */
  live: z.array(z.string()).default([]),
});

/** A registry in memory, with `live` and `gc`. Tests read `removed` and `collections`. */
export class FakeRegistry extends BaseDriver implements RegistryDriver {
  readonly repositories = new Map<string, Manifest[]>();
  readonly removed: Array<{ repository: string; digest: string }> = [];
  collections = 0;
  live: Set<string>;

  constructor(cfg: Record<string, unknown> = {}) {
    super('fake', REGISTRY_SPEC_VERSION, ['live', 'gc']);
    const parsed = fakeRegistryConfig.parse(cfg);
    for (const [repo, list] of Object.entries(parsed.repositories)) {
      this.repositories.set(
        repo,
        list.map((m) => ({ id: m.id ?? m.digest, digest: m.digest, tags: m.tags, updatedAt: m.updatedAt, ...(m.bytes !== undefined ? { bytes: m.bytes } : {}) })),
      );
    }
    this.live = new Set(parsed.live);
  }

  private repo(repository: string): Manifest[] {
    const list = this.repositories.get(repository);
    if (!list) throw new LaunchwrightError('ci.registry.not-found', `fake: no repository ${repository}`, { context: { driver: 'fake', repository } });
    return list;
  }

  async list(repository: string): Promise<Manifest[]> {
    return this.repo(repository).map((m) => ({ ...m, tags: [...m.tags] }));
  }

  async remove(repository: string, m: Manifest): Promise<void> {
    const list = this.repo(repository);
    const at = list.findIndex((x) => x.id === m.id);
    if (at === -1) throw new LaunchwrightError('ci.registry.not-found', `fake: ${repository} has no manifest ${m.digest}`, { context: { driver: 'fake', repository } });
    list.splice(at, 1);
    this.removed.push({ repository, digest: m.digest });
  }

  async liveDigests(): Promise<Set<string>> {
    return new Set(this.live);
  }

  async collectGarbage(): Promise<string> {
    this.collections += 1;
    return `fake-gc-${this.collections}`;
  }
}
