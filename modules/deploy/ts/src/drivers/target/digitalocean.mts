import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, readBody, requestJson } from '../../services/http.mts';
import { type SshClient, sshCredentials } from '../../services/ssh.mts';
import { ComposeSshTarget } from './compose-ssh.mts';
import { type ApplyHooks, type ApplyResult, checkRelease, type DeployTarget, type NodePrepareResult, type NodePreparer, type NodeStatus, type OnceRequest, type OnceResult, type Plan, type RegistryLogin, type Release, TARGET_SPEC_VERSION } from './contract.mts';

export const digitaloceanTargetConfig = z
  .object({
    /** A DigitalOcean API token with droplet and database read scopes. */
    token: z.string().min(1),
    url: z.url().default('https://api.digitalocean.com/v2'),
    target: z.string().min(1).default('digitalocean'),
    project: z.string().min(1).default('app'),
    /** The droplet tag of this target's nodes. Default: the project name. */
    tag: z.string().regex(/^[A-Za-z0-9_:-]{1,255}$/).optional(),
    /** How the target reaches a droplet: its public IPv4, its private IPv4, or its name plus `hostSuffix` (a tailnet name). */
    address: z.enum(['public', 'private', 'name']).default('public'),
    hostSuffix: z.string().default(''),
    /** The id of a managed database cluster. status() reports it. */
    database: z.string().min(1).optional(),
  })
  .loose()
  .and(sshCredentials);

const droplets = z.object({
  droplets: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      status: z.string(),
      networks: z.object({ v4: z.array(z.object({ ip_address: z.string(), type: z.string() })).default([]) }).nullish(),
    }),
  ),
  links: z.object({ pages: z.object({ next: z.string().nullish() }).nullish() }).nullish(),
});
const database = z.object({ database: z.object({ name: z.string(), engine: z.string(), version: z.string().nullish(), status: z.string() }) });

/**
 * DigitalOcean droplets as compose-over-SSH nodes. The target lists the droplets with its tag, in
 * name order, and runs the same rollout as `compose-ssh` on them. With `database`, status() also
 * reports the managed database cluster. Spaces buckets are not a deploy concern: the `storage`
 * module reads them.
 */
export class DigitaloceanTarget extends BaseDriver implements DeployTarget, NodePreparer {
  private readonly cfg: z.infer<typeof digitaloceanTargetConfig>;
  private readonly fetchFn: FetchLike;
  private readonly opts: { ssh?: SshClient; sleep?: (ms: number) => Promise<void> };

  constructor(cfg: Record<string, unknown>, opts: { fetch?: FetchLike; ssh?: SshClient; sleep?: (ms: number) => Promise<void> } = {}) {
    super('digitalocean', TARGET_SPEC_VERSION, ['rolling', 'digest', 'rollback', 'apps', 'prepare', 'env', 'once']);
    this.cfg = digitaloceanTargetConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
    this.opts = { ...(opts.ssh ? { ssh: opts.ssh } : {}), ...(opts.sleep ? { sleep: opts.sleep } : {}) };
  }

  private headers(): Record<string, string> {
    return { authorization: `Bearer ${this.cfg.token}` };
  }

  /** The droplets with the target's tag, as compose nodes. */
  async nodes(): Promise<Array<{ name: string; host: string }>> {
    const tag = this.cfg.tag ?? this.cfg.project;
    const out: Array<{ name: string; host: string }> = [];
    for (let n = 1, more = true; more; n += 1) {
      const res = await requestJson(this.fetchFn, 'target', 'digitalocean', { url: `${this.cfg.url}/droplets?page=${n}&per_page=200&tag_name=${encodeURIComponent(tag)}`, headers: this.headers() }, 'droplets');
      const parsed = readBody(droplets, res.body, 'target', 'digitalocean', 'droplets');
      for (const d of parsed.droplets) {
        if (d.status !== 'active') continue;
        const ip = d.networks?.v4.find((v) => v.type === this.cfg.address)?.ip_address;
        const host = this.cfg.address === 'name' ? `${d.name}${this.cfg.hostSuffix}` : ip;
        if (!host) throw new LaunchwrightError('deploy.target.node', `digitalocean: droplet ${d.name} has no ${this.cfg.address} address`, { context: { node: d.name } });
        out.push({ name: d.name, host });
      }
      more = Boolean(parsed.links?.pages?.next);
    }
    if (out.length === 0) throw new LaunchwrightError('deploy.target.config', `digitalocean: no active droplet has the tag ${tag}`, { context: { tag, key: 'tag' } });
    return out.sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  private async inner(): Promise<ComposeSshTarget> {
    return new ComposeSshTarget({ ...this.cfg, nodes: await this.nodes() }, this.opts);
  }

  async plan(release: Release): Promise<Plan> {
    checkRelease(release);
    const plan = await (await this.inner()).plan(release);
    return { ...plan, driver: this.name };
  }

  async apply(plan: Plan, hooks: ApplyHooks = {}): Promise<ApplyResult> {
    if (plan.driver !== this.name) throw new LaunchwrightError('deploy.plan.stale', `the plan is for driver ${plan.driver}, not digitalocean`, { context: { plan: plan.driver } });
    return (await this.inner()).apply({ ...plan, driver: 'compose-ssh' }, hooks);
  }

  async status(): Promise<NodeStatus[]> {
    const nodes = await (await this.inner()).status();
    if (!this.cfg.database) return nodes;
    const res = await requestJson(this.fetchFn, 'target', 'digitalocean', { url: `${this.cfg.url}/databases/${encodeURIComponent(this.cfg.database)}`, headers: this.headers() }, 'database');
    const db = readBody(database, res.body, 'target', 'digitalocean', 'database').database;
    return [...nodes, { node: `database:${db.name}`, release: null, digest: null, healthy: db.status === 'online', containers: [], detail: `${db.engine} ${db.version ?? ''} ${db.status}`.replace(/\s+/g, ' ') }];
  }

  /** Installs the encrypted backup unit of `[backup]` on each droplet. */
  async installBackup(): Promise<{ unit: string; nodes: string[] }> {
    return (await this.inner()).installBackup();
  }

  async rollback(to: Release, hooks: ApplyHooks = {}): Promise<ApplyResult> {
    return this.apply(await this.plan(to), hooks);
  }

  /** Installs the pinned Docker Engine and compose plugin on a droplet, as `compose-ssh` does. */
  async prepareNode(node: string): Promise<NodePrepareResult> {
    return (await this.inner()).prepareNode(node);
  }

  /** Runs a command once in a one-off container of a service of `release` on a droplet, as `compose-ssh` does. */
  async runOnce(node: string, release: Release, request: OnceRequest): Promise<OnceResult> {
    return (await this.inner()).runOnce(node, release, request);
  }

  async nodeReady(node: string): Promise<boolean> {
    return (await this.inner()).nodeReady(node);
  }

  async registryLogin(node: string, login: RegistryLogin, check: boolean): Promise<'unchanged' | 'login'> {
    return (await this.inner()).registryLogin(node, login, check);
  }
}
