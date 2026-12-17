// The host-env step: chosen keys of the release env, written as one env file on each node.
import { declaredKey, ENV_REGISTRY, type EnvRegistry, keyInEnvironment } from '@launchwrighthq/env';
import { BaseDriver, type Container, LaunchwrightError, safeEqual, z } from '@launchwrighthq/kernel';
import type { SecretsDriver } from '@launchwrighthq/secrets';
import { type NoAppScope, noAppScope } from '../../services/app-env.mts';
import { COMPUTE_KIND, computedEnv } from '../../services/computed-env.mts';
import type { DeployService } from '../../services/deployer.mts';
import { contentDigest, NODE_FILE_MODE } from '../../services/node-files.mts';
import type { TargetsFile } from '../../services/targets.mts';
import type { DeployTarget, NodeFileWriter } from '../target/contract.mts';
import { type DeployStep, type EarlierStep, type RunContext, STEP_SPEC_VERSION, type StepPlan, type StepResult, type TargetScope } from './contract.mts';

const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const hostEnvStepConfig = z.strictObject({
  /** The env file on each node, an absolute path. The step makes its folder. */
  path: z
    .string()
    .startsWith('/')
    .refine((p) => !p.endsWith('/'), 'must be a file path'),
  /** The keys to write, in this order, or `all` for every key of the env source and the compute steps, sorted. */
  keys: z.union([
    z.literal('all'),
    z
      .array(z.string().regex(ENV_KEY))
      .min(1)
      .refine((k) => new Set(k).size === k.length, 'names a key twice'),
  ]),
  /** The owner of the file, `user` or `user:group`. Set, the step writes and reads the file with `sudo -n`. Unset, the SSH user owns it. */
  owner: z
    .string()
    .regex(/^[a-z_][a-z0-9_-]*(:[a-z_][a-z0-9_-]*)?$/)
    .optional(),
});

/** The targets and the env source that the host-env step reads. */
export interface HostEnvService {
  /** The file writer and the node names of target `name` in this run, or null when its driver writes no node file. */
  nodesOf(name: string, scope?: TargetScope): Promise<{ driver: NodeFileWriter; nodes: string[] } | null>;
  /** The values of the release env source of target `name`: of `keys`, or of every key with `all`. A key with no value is absent. */
  values(name: string, keys: readonly string[] | 'all'): Promise<Record<string, string>>;
}

/** The scope of `name` in the registry when no app reads it: `operator` or `tool`. */
function keyNoAppScope(registry: EnvRegistry | undefined, name: string): NoAppScope | undefined {
  const declared = registry ? declaredKey(registry, name) : undefined;
  return declared === undefined ? undefined : noAppScope(declared);
}

/**
 * Every key that the env source gives environment `env`: `[secrets] keys`, else the keys of the
 * store but `exclude`, then the registry keys of `env`. A registry key of scope `operator` or `tool` stays out.
 */
async function sourceKeys(secrets: NonNullable<TargetsFile['secrets']>, store: SecretsDriver, registry: EnvRegistry | undefined, env: string): Promise<string[]> {
  if (secrets.keys === undefined && store.list === undefined && registry === undefined) {
    throw new LaunchwrightError('deploy.step.host-env.keys', `the ${store.name} store cannot list keys, so host-env cannot write all keys: list them in keys, or in [secrets] keys`, {
      context: { store: store.name },
    });
  }
  const stored = secrets.keys ?? (store.list ? await store.list('') : []);
  const declared = (registry?.keys ?? []).filter((k) => keyInEnvironment(k, env)).map((k) => k.name);
  return [...new Set([...stored.filter((k) => !secrets.exclude.includes(k)), ...declared, ...Object.keys(registry?.environments[env] ?? {})])].filter((k) => keyNoAppScope(registry, k) === undefined);
}

/** Throws `deploy.step.host-env.tool` when `keys` lists a key of scope `tool`, which no host gets. It names the keys, never a value. */
function refuseToolKeys(registry: EnvRegistry | undefined, target: string, keys: readonly string[]): void {
  const tool = keys.filter((k) => keyNoAppScope(registry, k) === 'tool');
  if (tool.length === 0) return;
  throw new LaunchwrightError('deploy.step.host-env.tool', `${target}: host-env lists the tool keys ${tool.join(', ')}, which no app and no deploy reads; remove them from keys`, {
    context: { target, keys: tool },
  });
}

/**
 * The host-env service over the deploy service. A key takes its value from the store of
 * `[secrets]`, else from `[environments.<env>]` of the env registry, else from the key default.
 */
export function deployHostEnvService(deploy: Pick<DeployService, 'target' | 'runNodes' | 'file' | 'secretStore'>, c: Pick<Container, 'has' | 'get'>): HostEnvService {
  return {
    async nodesOf(name, scope = {}) {
      const t = await deploy.target(name, scope);
      const d = t.driver as DeployTarget & Partial<NodeFileWriter>;
      if (typeof d.writeNodeFile !== 'function' || typeof d.fileDigest !== 'function') return null;
      return { driver: d as NodeFileWriter, nodes: (await deploy.runNodes(name, scope)).map((n) => n.name) };
    },
    async values(name, keys) {
      const file = await deploy.file();
      const entry = file.targets[name];
      if (entry === undefined) throw new LaunchwrightError('deploy.step.host-env.target', `host-env names target ${name}, which is not in deploy/targets.toml`, { context: { target: name } });
      const registry = c.has(ENV_REGISTRY) ? c.get(ENV_REGISTRY) : undefined;
      if (keys !== 'all') refuseToolKeys(registry, name, keys);
      if (file.secrets === undefined) return {};
      const store = deploy.secretStore(file.secrets);
      const plain = registry?.environments[entry.env] ?? {};
      const names = keys === 'all' ? await sourceKeys(file.secrets, store, registry, entry.env) : keys;
      const out: Record<string, string> = {};
      for (const key of names) {
        const value = (await store.get(key)) ?? plain[key] ?? (registry ? declaredKey(registry, key)?.default : undefined);
        if (value !== undefined) out[key] = value;
      }
      return out;
    },
  };
}

/** The pending env outputs of the compute steps of a plan run, as `<step>.<name>`. */
function computeWaits(earlier: readonly EarlierStep[]): string[] {
  return earlier.filter((s) => s.kind === COMPUTE_KIND).flatMap((s) => (s.pending ?? []).filter((p) => p === 'env' || p.startsWith('env.')).map((p) => `${s.name}.${p}`));
}

/** The env file of one target: its key names in file order and its content. */
interface TargetFile {
  target: string;
  driver: NodeFileWriter;
  nodes: string[];
  keys: string[];
  content: string;
}

/** One node whose file differs from the wanted content. */
interface NodeWrite {
  file: TargetFile;
  node: string;
}

/**
 * The `host-env` step. For each target of its scope with a node file writer, it writes the chosen
 * keys of the release env source and of the compute steps of the run as `KEY=value` lines to
 * `path` on each node, mode 0600, by an atomic rename. The value goes over the stdin of the SSH
 * channel only. The plan compares the sha256 of the wanted content with the node file. The log,
 * the plan and the result name keys and never a value.
 */
export class HostEnvStep extends BaseDriver implements DeployStep {
  readonly title = 'Writing host env files';
  private readonly cfg: z.infer<typeof hostEnvStepConfig>;
  private readonly targets: HostEnvService;

  constructor(settings: Record<string, unknown>, opts: { targets: HostEnvService }) {
    super('host-env', STEP_SPEC_VERSION, []);
    this.cfg = hostEnvStepConfig.parse(settings);
    this.targets = opts.targets;
  }

  requires(): string[] {
    return ['DEPLOY_SSH_KEY', 'DEPLOY_HOST_KEYS'];
  }

  private get sudo(): boolean {
    return this.cfg.owner !== undefined;
  }

  /** The keys of one target in file order. Throws `deploy.step.host-env.key` for a listed key with no value. */
  private keysOf(target: string, values: Readonly<Record<string, string>>): string[] {
    if (this.cfg.keys === 'all') return Object.keys(values).sort();
    const missing = this.cfg.keys.filter((k) => values[k] === undefined);
    if (missing.length > 0) {
      throw new LaunchwrightError('deploy.step.host-env.key', `${target}: host-env ${this.cfg.path} lists ${missing.join(', ')}, and neither the env source nor a compute step of this run gives a value`, {
        context: { target, path: this.cfg.path, keys: missing },
      });
    }
    return [...this.cfg.keys];
  }

  /** The env file of target `target`. Throws `deploy.step.host-env.value` for a value with a line break. */
  private async fileOf(target: string, driver: NodeFileWriter, nodes: string[], earlier: readonly EarlierStep[]): Promise<TargetFile> {
    const values = { ...(await this.targets.values(target, this.cfg.keys)), ...computedEnv(earlier) };
    const keys = this.keysOf(target, values);
    const broken = keys.filter((k) => /[\r\n]/.test(values[k] as string));
    if (broken.length > 0) {
      throw new LaunchwrightError('deploy.step.host-env.value', `${target}: the values of ${broken.join(', ')} hold a line break, and an env file line cannot`, { context: { target, keys: broken } });
    }
    return { target, driver, nodes, keys, content: keys.map((k) => `${k}=${values[k]}\n`).join('') };
  }

  /** The env file of each target of the scope that has a node file writer. Logs each target that has none. */
  private async files(ctx: RunContext): Promise<TargetFile[]> {
    const out: TargetFile[] = [];
    for (const target of ctx.targets) {
      const found = await this.targets.nodesOf(target, { earlier: ctx.earlier });
      if (found === null) {
        ctx.log(`${target}: the driver writes no node file`);
        continue;
      }
      if (found.nodes.length === 0) ctx.log(`${target}: no node`);
      out.push(await this.fileOf(target, found.driver, found.nodes, ctx.earlier));
    }
    return out;
  }

  /** The nodes whose file differs from the wanted content. Logs `unchanged` for each node that matches. */
  private async writes(ctx: RunContext, files: readonly TargetFile[]): Promise<NodeWrite[]> {
    const out: NodeWrite[] = [];
    for (const file of files) {
      const want = contentDigest(file.content);
      for (const node of file.nodes) {
        const have = await file.driver.fileDigest(node, this.cfg.path, { sudo: this.sudo });
        if (have !== null && safeEqual(have, want)) ctx.log(`${file.target}/${node}: ${this.cfg.path} unchanged`);
        else out.push({ file, node });
      }
    }
    return out;
  }

  private record(writes: readonly NodeWrite[]): Record<string, unknown> {
    return { path: this.cfg.path, nodes: writes.map((w) => `${w.file.target}/${w.node}`), keys: [...new Set(writes.flatMap((w) => w.file.keys))] };
  }

  async plan(ctx: RunContext): Promise<StepPlan> {
    const waits = computeWaits(ctx.earlier);
    if (waits.length > 0) {
      for (const name of waits) ctx.log(`env waits for ${name}`);
      return { state: 'planned', summary: `write ${this.cfg.path} after ${waits.join(', ')}`, record: { path: this.cfg.path } };
    }
    const writes = await this.writes(ctx, await this.files(ctx));
    if (writes.length === 0) return { state: 'unchanged', summary: `${this.cfg.path} unchanged` };
    for (const w of writes) ctx.log(`${w.file.target}/${w.node}: write ${this.cfg.path} with ${w.file.keys.join(', ')}`);
    return { state: 'planned', summary: `write ${this.cfg.path} on ${writes.map((w) => `${w.file.target}/${w.node}`).join(', ')}`, record: this.record(writes) };
  }

  async apply(_plan: StepPlan, ctx: RunContext): Promise<StepResult> {
    const writes = await this.writes(ctx, await this.files(ctx));
    for (const { file, node } of writes) {
      await file.driver.writeNodeFile(node, { path: this.cfg.path, content: file.content, mode: NODE_FILE_MODE, ...(this.cfg.owner !== undefined ? { owner: this.cfg.owner } : {}) });
      ctx.progress(`${file.target}/${node}: wrote ${this.cfg.path} with ${file.keys.length} keys`);
    }
    if (writes.length === 0) return { state: 'unchanged', summary: `${this.cfg.path} unchanged` };
    return { state: 'changed', summary: `wrote ${this.cfg.path} on ${writes.map((w) => `${w.file.target}/${w.node}`).join(', ')}`, record: this.record(writes) };
  }
}
