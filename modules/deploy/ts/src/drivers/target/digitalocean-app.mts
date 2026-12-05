import { BaseDriver, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { checkPlanTarget } from '../../services/rollout.mts';
import { type FetchLike, globalFetch, readBody, requestJson } from '../../services/http.mts';
import {
  type ApplyHooks,
  type ApplyResult,
  checkRelease,
  type DeployTarget,
  missingKeys,
  type NodeStatus,
  type Plan,
  type Release,
  repositoryOf,
  TARGET_SPEC_VERSION,
} from './contract.mts';
import { sameDigest } from '../../services/digest.mts';

export const digitaloceanAppConfig = z
  .object({
    /** A DigitalOcean API token with app read and write scopes. */
    token: z.string().min(1),
    url: z.url().default('https://api.digitalocean.com/v2'),
    target: z.string().min(1).default('digitalocean-app'),
    project: z.string().min(1).default('app'),
    /** The App Platform app id. */
    appId: z.string().min(1),
    /** The components to pin to the release digest. Default: every service, worker and job with an image. */
    components: z.array(z.string().min(1)).optional(),
    /** How long apply() waits for the deployment: `attempts` reads, `intervalMs` apart. */
    wait: z.object({ attempts: z.number().int().positive().default(90), intervalMs: z.number().int().nonnegative().default(10_000) }).prefault({}),
  })
  .loose();

const image = z.object({ registry_type: z.string(), registry: z.string().nullish(), repository: z.string(), digest: z.string().nullish(), tag: z.string().nullish() }).loose();
const component = z.object({ name: z.string(), image: image.nullish(), envs: z.array(z.object({ key: z.string() }).loose()).nullish() }).loose();
const appSpec = z
  .object({
    name: z.string(),
    services: z.array(component).nullish(),
    workers: z.array(component).nullish(),
    jobs: z.array(component).nullish(),
    envs: z.array(z.object({ key: z.string() }).loose()).nullish(),
  })
  .loose();
const deployment = z.object({ id: z.string(), phase: z.string(), spec: appSpec.nullish() }).loose();
const appBody = z.object({
  app: z
    .object({
      id: z.string(),
      spec: appSpec,
      active_deployment: deployment.nullish(),
      in_progress_deployment: deployment.nullish(),
      pending_deployment: z.object({ id: z.string() }).loose().nullish(),
    })
    .loose(),
});
const deploymentBody = z.object({ deployment });
const deploymentsBody = z.object({ deployments: z.array(deployment) });

type AppSpec = z.infer<typeof appSpec>;
type Component = z.infer<typeof component>;

const KINDS = ['services', 'workers', 'jobs'] as const;
/** The phases after which a deployment changes no more. */
const FAILED = new Set(['ERROR', 'CANCELED', 'SUPERSEDED']);

/** The components of a spec with an image, by name. */
function imageComponents(spec: AppSpec | null | undefined): Map<string, Component> {
  const out = new Map<string, Component>();
  for (const kind of KINDS) for (const c of spec?.[kind] ?? []) if (c.image) out.set(c.name, c);
  return out;
}

/** The image reference of a spec image without tag or digest, as a build pushes it. */
export function specRepository(img: z.infer<typeof image>): string {
  if (img.registry_type === 'DOCR') return `registry.digitalocean.com/${img.registry ?? ''}/${img.repository}`;
  if (img.registry_type === 'GHCR') return `ghcr.io/${img.registry ?? ''}/${img.repository}`;
  return img.registry ? `${img.registry}/${img.repository}` : img.repository;
}


/**
 * DigitalOcean App Platform. A release pins each chosen component of the app spec to the build
 * digest (`image.digest`, never a tag), and App Platform rolls the new deployment out. status()
 * reads the digest that the active deployment runs, per component. A failed deployment leaves the
 * active one serving, so apply() reports the components as reverted. The env values stay in the
 * app spec, and apply() never writes the release env, so the key check reads the key names of the spec only.
 */
export class DigitaloceanAppTarget extends BaseDriver implements DeployTarget {
  private readonly cfg: z.infer<typeof digitaloceanAppConfig>;
  private readonly fetchFn: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(cfg: Record<string, unknown>, opts: { fetch?: FetchLike; sleep?: (ms: number) => Promise<void> } = {}) {
    super('digitalocean-app', TARGET_SPEC_VERSION, ['rollback']);
    this.cfg = digitaloceanAppConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
    this.sleep = opts.sleep ?? ((ms) => systemClock.sleep(ms));
  }

  private headers(json = false): Record<string, string> {
    return { authorization: `Bearer ${this.cfg.token}`, ...(json ? { 'content-type': 'application/json' } : {}) };
  }

  private appUrl(): string {
    return `${this.cfg.url}/apps/${encodeURIComponent(this.cfg.appId)}`;
  }

  private async app(): Promise<z.infer<typeof appBody>['app']> {
    const res = await requestJson(this.fetchFn, 'target', 'digitalocean-app', { url: this.appUrl(), headers: this.headers() }, 'the app');
    return readBody(appBody, res.body, 'target', 'digitalocean-app', 'app').app;
  }

  /** The names of the components this target pins, in spec order. */
  private chosen(spec: AppSpec): string[] {
    const all = [...imageComponents(spec).keys()];
    if (!this.cfg.components) return all;
    const missing = this.cfg.components.filter((c) => !all.includes(c));
    if (missing.length > 0) {
      throw new LaunchwrightError('deploy.target.config', `${this.cfg.target}: the app has no image component ${missing.join(', ')}`, { context: { target: this.cfg.target, key: 'components' } });
    }
    return all.filter((c) => this.cfg.components?.includes(c));
  }

  async plan(release: Release): Promise<Plan> {
    checkRelease(release);
    const app = await this.app();
    const names = this.chosen(app.spec);
    const active = imageComponents(app.active_deployment?.spec);
    const busy = Boolean(app.in_progress_deployment);
    const nodes = names.map((name) => {
      const from = active.get(name)?.image?.digest ?? null;
      return { node: name, action: sameDigest(from, release.digest) && !busy ? ('keep' as const) : ('update' as const), from, to: release.digest };
    });
    const notes = [`${nodes.filter((n) => n.action === 'update').length} of ${nodes.length} components to pin to ${release.digest}`, ...(busy ? [`a deployment is in progress (${app.in_progress_deployment?.phase})`] : [])];
    return { target: this.cfg.target, driver: this.name, release, nodes, notes };
  }

  async apply(plan: Plan, hooks: ApplyHooks = {}): Promise<ApplyResult> {
    checkPlanTarget(plan, this.cfg.target, this.name);
    checkRelease(plan.release);
    const release = plan.release;
    const result = (status: ApplyResult['status'], outcome: (n: Plan['nodes'][number]) => ApplyResult['nodes'][number], stop?: { code: string; reason: string }): ApplyResult => ({
      target: plan.target,
      release: release.id,
      status,
      nodes: plan.nodes.map(outcome),
      ...(stop ?? {}),
    });
    const todo = plan.nodes.filter((n) => n.action === 'update').map((n) => n.node);
    if (todo.length === 0) return result('applied', (n) => ({ node: n.node, outcome: 'unchanged' }));

    const app = await this.app();
    const specKeys = [...(app.spec.envs ?? []), ...[...imageComponents(app.spec).values()].flatMap((c) => c.envs ?? [])].map((e) => e.key);
    // apply() writes only the image digests into the spec, never the release env, so only the
    // key names of the spec count.
    const missing = missingKeys({ ...release, env: {} }, specKeys);
    if (missing.length > 0) {
      const reason = `the app spec lacks ${missing.join(', ')}; no component changed`;
      hooks.onEvent?.({ node: null, step: 'keys', ok: false, detail: reason });
      return result('stopped', (n) => ({ node: n.node, outcome: 'skipped' }), { code: 'deploy.rollout.keys', reason });
    }
    const want = repositoryOf(release.image).replace(/^docker\.io\//, '');
    const spec = structuredClone(app.spec);
    const components = imageComponents(spec);
    for (const name of todo) {
      const img = components.get(name)?.image;
      if (!img) throw new LaunchwrightError('deploy.target.config', `${this.cfg.target}: the app has no image component ${name}`, { context: { target: this.cfg.target, key: 'components' } });
      if (specRepository(img) !== want) {
        throw new LaunchwrightError('deploy.target.config', `${this.cfg.target}: component ${name} runs ${specRepository(img)}, the release is ${want}`, { context: { target: this.cfg.target, component: name } });
      }
      img.digest = release.digest;
      delete img.tag;
    }
    const put = await requestJson(this.fetchFn, 'target', 'digitalocean-app', { method: 'PUT', url: this.appUrl(), headers: this.headers(true), body: JSON.stringify({ spec }) }, 'the app spec');
    const updated = readBody(appBody, put.body, 'target', 'digitalocean-app', 'app').app;
    hooks.onEvent?.({ node: null, step: 'switch', ok: true, detail: `spec pinned to ${release.digest}` });
    const id = updated.pending_deployment?.id ?? updated.in_progress_deployment?.id ?? (await this.newestDeployment());
    const phase = await this.waitFor(id);
    const ok = phase === 'ACTIVE';
    hooks.onEvent?.({ node: null, step: 'health', ok, detail: `deployment ${id} ${phase}` });
    if (ok) return result('applied', (n) => ({ node: n.node, outcome: n.action === 'keep' ? 'unchanged' : 'updated' }));
    const reason = `deployment ${id} ended ${phase}; App Platform keeps the active deployment`;
    return result('stopped', (n) => ({ node: n.node, outcome: n.action === 'keep' ? 'unchanged' : 'reverted', ...(n.action === 'keep' ? {} : { detail: reason }) }), { code: 'deploy.rollout.unhealthy', reason });
  }

  private async newestDeployment(): Promise<string> {
    const res = await requestJson(this.fetchFn, 'target', 'digitalocean-app', { url: `${this.appUrl()}/deployments?page=1&per_page=1`, headers: this.headers() }, 'the deployments');
    const first = readBody(deploymentsBody, res.body, 'target', 'digitalocean-app', 'deployments').deployments[0];
    if (!first) throw new LaunchwrightError('deploy.target.read', `${this.cfg.target}: the spec update started no deployment`, { context: { target: this.cfg.target } });
    return first.id;
  }

  /** The phase of the deployment once it is ACTIVE or failed, or the last phase when the wait runs out. */
  private async waitFor(id: string): Promise<string> {
    let phase = 'UNKNOWN';
    for (let i = 0; i < this.cfg.wait.attempts; i += 1) {
      if (i > 0) await this.sleep(this.cfg.wait.intervalMs);
      const res = await requestJson(this.fetchFn, 'target', 'digitalocean-app', { url: `${this.appUrl()}/deployments/${encodeURIComponent(id)}`, headers: this.headers() }, 'the deployment');
      phase = readBody(deploymentBody, res.body, 'target', 'digitalocean-app', 'deployment').deployment.phase;
      if (phase === 'ACTIVE' || FAILED.has(phase)) return phase;
    }
    return `${phase} after ${this.cfg.wait.attempts} reads`;
  }

  /** Each component as a node: the digest of the active deployment, healthy when that deployment is ACTIVE. */
  async status(): Promise<NodeStatus[]> {
    const app = await this.app();
    const active = imageComponents(app.active_deployment?.spec);
    const healthy = app.active_deployment?.phase === 'ACTIVE';
    const progress = app.in_progress_deployment ? `deployment ${app.in_progress_deployment.id} ${app.in_progress_deployment.phase} in progress` : undefined;
    return this.chosen(app.spec).map((name) => {
      const digest = active.get(name)?.image?.digest ?? null;
      return {
        node: name,
        release: null,
        digest,
        healthy: healthy && digest !== null,
        containers: [{ service: name, state: app.active_deployment?.phase ?? 'NONE', health: null, digest }],
        ...(progress ? { detail: progress } : {}),
      };
    });
  }

  async rollback(to: Release, hooks: ApplyHooks = {}): Promise<ApplyResult> {
    return this.apply(await this.plan(to), hooks);
  }
}
