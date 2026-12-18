import { relative, resolve } from 'node:path';
import { appModuleKeys, appOperatorKeys, ENV_REGISTRY, type EnvRegistry, findModuleEnv, keyInEnvironment, type ModuleEnvFinder } from '@launchwrighthq/env';
import { CLOCK, type Clock, CONFIG, type Container, DEV_RELEASE, LaunchwrightError, RELEASE_ID, type Stamp, systemClock } from '@launchwrighthq/kernel';
import { FileSecretsDriver, SECRETS, type SecretsDriver } from '@launchwrighthq/secrets';
import type { EarlierStep, TargetScope } from '../drivers/step/contract.mts';
import { type AppRelease, type ApplyHooks, type ApplyResult, type DeployTarget, type NodePrepareResult, type NodeStatus, type Plan, type Release, type ReleaseMigrate, runsStack, type TargetCapability } from '../drivers/target/contract.mts';
import type { DeployConfig } from '../config.mts';
import { type AppSlice, appSlice, noAppReads, reachesApp, targetKeyApps } from './app-env.mts';
import { type ImageRef, releaseImages } from './app-release.mts';
import { appServices, checkProcessApps, type DeployApp, deployableApp, deployedProcesses, processesOf, readApps } from './apps.mts';
import { composeSettings } from './compose.mts';
import { type ServiceList, COMPOSE_DRIVERS, serviceList } from './service-list.mts';
import { Autoscaler, type AutoscalerOptions, type LoadSignal, POOL_LABELS } from './autoscaler.mts';
import { FileScaleHold, type ScaleHold } from './scale-hold.mts';
import { cloudflareIpsPath, fetchCloudflareRanges, rangesText, readCloudflareRanges, writeCloudflareRanges } from './cloudflare-ips.mts';
import { targetsPath } from './deploy-folder.mts';
import type { FetchLike } from './http.mts';
import { type ServerManager, targetConfigError, type TargetManager } from './managers.mts';
import { readReleases, recordRelease, type ReleaseRecord, rollbackTarget } from './releases.mts';
import { extraServiceEnv, processEnv, releaseComputedKeys, releaseEnv, runComputedKeys, targetComputedKeys } from './release-env.mts';
import { fixedNodes, fixedRunNodes, type FileNode, loadTargets, pickTarget, resolveNodesFrom, type RunNode, type TargetEntry, type TargetsFile, targetSettings } from './targets.mts';
import { activeTenants, listTenants, setTenantActive, type TenantFolder } from './tenants.mts';

/** The built-in target drivers that run a release. */
const STACK_DRIVERS: ReadonlySet<string> = new Set(['compose-ssh', 'aws', 'digitalocean', 'digitalocean-app', 'fake']);

/** The version and the commit of one build, or null for each one that no stamp names. */
export interface Build {
  version: string | null;
  commit: string | null;
}

/**
 * What a build reports: the pushed image reference and its digest, or for a target with apps one
 * image per app (`apps`). `id` defaults to the image tag. `build` defaults to the build that the
 * stamp of this run names (`buildOf`).
 */
export interface ReleaseInput {
  id?: string;
  image?: string;
  digest?: string;
  apps?: Record<string, ImageRef>;
  build?: Build;
  /** The services that the release starts. Absent: every service. */
  services?: readonly string[];
  /** The command that the release runs once in a one-off container before the first node starts it. */
  migrate?: ReleaseMigrate;
}

/**
 * Options of the deploy service. `apps` gives the apps section; the default reads
 * `contracts/apps.json`. `moduleEnv` finds the `env.toml` of a module for an app folder; the
 * default is `findModuleEnv` from the project root.
 */
export interface DeployServiceOptions {
  apps?: () => Promise<DeployApp[]>;
  moduleEnv?: ModuleEnvFinder;
}

/** A target of the targets file, built with its driver. */
export interface ResolvedTarget {
  name: string;
  entry: TargetEntry;
  driver: DeployTarget;
}

/**
 * The version and the commit of release `id`, from the stamp of this run.
 * A CI run stamps the release that it deploys. A local run (release `dev`) names them only when its
 * checkout is the commit of the release id. Throws `deploy.release.stamp` when the stamp names
 * another release, so a CI run never records the build of another run.
 */
export function buildOf(stamp: Stamp, id: string): Build {
  if (stamp.release === id) return { version: stamp.version, commit: stamp.commit };
  if (stamp.release !== DEV_RELEASE) {
    throw new LaunchwrightError('deploy.release.stamp', `the image names release ${id}, the stamp of this run names release ${stamp.release}`, {
      context: { release: id, stamp: stamp.release },
    });
  }
  const sha7 = RELEASE_ID.test(id) ? id.slice(id.indexOf('-') + 1) : null;
  if (sha7 !== null && stamp.commit?.startsWith(sha7)) return { version: stamp.version, commit: stamp.commit };
  return { version: null, commit: null };
}

/**
 * The deploy service behind `lw deploy`. It reads the targets file, builds each target with its
 * driver, adds the env values of a release from the secret backend, keeps the release log and
 * reads the tenant folders.
 */
export class DeployService {
  private loaded: TargetsFile | undefined;
  private holds: ScaleHold | undefined;
  private apps: Promise<DeployApp[]> | undefined;
  private readonly moduleKeys = new Map<string, Promise<Set<string>>>();
  private readonly moduleEnvFiles = new Map<string, Promise<string | null>>();
  private readonly nodeSets = new Map<string, DeployTarget>();

  constructor(
    private readonly c: Container,
    private readonly cfg: DeployConfig,
    readonly targets: TargetManager,
    readonly servers: ServerManager,
    private readonly opts: DeployServiceOptions = {},
  ) {}

  /** The apps section, read once. */
  private appsSection(): Promise<DeployApp[]> {
    this.apps ??= this.opts.apps ? this.opts.apps() : readApps(this.root);
    return this.apps;
  }

  /**
   * For a target with `apps`: one service per process of each app, merged with the target's own
   * `services`, and the primary app. Only a driver with the `apps` capability runs them (`target()`).
   */
  private async withApps(name: string, entry: TargetEntry, settings: Record<string, unknown>): Promise<Record<string, unknown>> {
    checkProcessApps(name, entry.apps, entry.processes);
    if (!entry.apps) return settings;
    const own = (settings.services ?? {}) as Record<string, Record<string, unknown>>;
    const services = appServices(await this.appsSection(), entry.apps, own, name, entry.processes, entry.scale);
    const primaryApp = entry.apps.includes(entry.app) ? entry.app : entry.apps[0];
    return { ...settings, services, primaryApp };
  }

  /** The project root. */
  get root(): string {
    return resolve(this.cfg.root);
  }

  /** The targets file, read once. */
  async file(): Promise<TargetsFile> {
    if (!this.loaded) {
      this.loaded = await loadTargets(targetsPath(this.root, this.cfg.file));
    }
    return this.loaded;
  }

  /** The nodes of a target: its fixed servers, then the rented members of its pools. */
  private async nodes(file: TargetsFile, entry: TargetEntry): Promise<FileNode[]> {
    const nodes = fixedNodes(file, entry);
    for (const poolName of entry.pools) {
      const pool = file.pools[poolName]!;
      if (pool.max === 0 || !this.servers.configured(pool.provider)) continue;
      const members = await this.servers.driver(pool.provider).list({ [POOL_LABELS.project]: file.project, [POOL_LABELS.pool]: poolName });
      for (const m of members.filter((s) => s.state === 'running').sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const host = pool.hostSuffix ? `${m.name}${pool.hostSuffix}` : m.ipv4;
        if (!host || nodes.some((n) => n.name === m.name)) continue;
        nodes.push({ name: m.name, host, port: 22, ...(pool.user ? { user: pool.user } : {}) });
      }
    }
    return nodes;
  }

  /** The driver settings of a target over `nodes`, with the Cloudflare ranges and the app services. */
  private async settingsOf(file: TargetsFile, picked: string, entry: TargetEntry, nodes: FileNode[]): Promise<Record<string, unknown>> {
    return this.withApps(picked, entry, await this.withCloudflareRanges({ ...targetSettings(file, picked, nodes), root: this.root }));
  }

  /**
   * A target of the targets file: the one named, else the default, else the only one. A target
   * with `nodesFrom` takes its nodes from the outputs of `scope.earlier`, and throws
   * `deploy.target.nodes_from` without them.
   */
  async target(name?: string, scope: TargetScope = {}): Promise<ResolvedTarget> {
    const file = await this.file();
    const picked = pickTarget(file, name);
    const entry = file.targets[picked]!;
    const nodes = entry.nodesFrom ? resolveNodesFrom(picked, entry.nodesFrom, scope.earlier ?? []) : await this.nodes(file, entry);
    return this.built(file, picked, entry, nodes);
  }

  /**
   * The nodes of a target in a run, in order, each with its index from 1: the output entries of
   * `nodesFrom` from `scope.earlier`, else the fixed servers of `hosts` and `pools`.
   */
  async runNodes(name: string, scope: TargetScope = {}): Promise<RunNode[]> {
    const file = await this.file();
    const picked = pickTarget(file, name);
    const entry = file.targets[picked]!;
    return entry.nodesFrom ? resolveNodesFrom(picked, entry.nodesFrom, scope.earlier ?? []) : fixedRunNodes(file, entry);
  }

  /**
   * False for a target with no compose stack, such as `ssh-nodes`. A built-in release driver gives
   * true without a build; a target with `nodesFrom` needs no output for the answer.
   */
  async hasStack(name: string, scope: TargetScope = {}): Promise<boolean> {
    const file = await this.file();
    const picked = pickTarget(file, name);
    const entry = file.targets[picked]!;
    if (STACK_DRIVERS.has(entry.driver)) return true;
    return runsStack(await this.driverOf(file, picked, entry, scope));
  }

  /** True when the driver of target `name` has `capability`. A target with `nodesFrom` needs no output for the answer. */
  async supports(name: string, capability: TargetCapability, scope: TargetScope = {}): Promise<boolean> {
    const file = await this.file();
    const picked = pickTarget(file, name);
    return (await this.driverOf(file, picked, file.targets[picked]!, scope)).supports(capability);
  }

  /** The driver of a target, for a question about the driver: a target with `nodesFrom` gets one over no node. */
  private async driverOf(file: TargetsFile, picked: string, entry: TargetEntry, scope: TargetScope): Promise<DeployTarget> {
    return (entry.nodesFrom ? await this.built(file, picked, entry, []) : await this.target(picked, scope)).driver;
  }

  /**
   * A target with its driver over `nodes`. A target with `nodesFrom` gets one driver per node set,
   * since each run can give other nodes; every other target gets one driver per name.
   */
  private async built(file: TargetsFile, picked: string, entry: TargetEntry, nodes: readonly FileNode[]): Promise<ResolvedTarget> {
    const plain = nodes.map((n) => ({ name: n.name, host: n.host, port: n.port, ...(n.user ? { user: n.user } : {}) }));
    const settings = await this.settingsOf(file, picked, entry, plain);
    const driver = entry.nodesFrom ? this.nodeSetDriver(picked, entry.driver, settings, plain) : this.targets.forTarget(picked, entry.driver, settings);
    if (entry.apps && !driver.supports('apps')) {
      throw new LaunchwrightError('deploy.target.config', `target ${picked} (${entry.driver}) names apps: driver ${entry.driver} lacks the capability apps, so it cannot run one image per app`, {
        context: { target: picked, key: 'apps' },
      });
    }
    return { name: picked, entry, driver };
  }

  /** The driver of a `nodesFrom` target over one node set, built once per set. Throws `deploy.target.config` like `forTarget`. */
  private nodeSetDriver(name: string, driver: string, settings: Record<string, unknown>, nodes: readonly FileNode[]): DeployTarget {
    const key = `${name}\n${JSON.stringify(nodes)}`;
    const cached = this.nodeSets.get(key);
    if (cached) return cached;
    let built: DeployTarget;
    try {
      built = this.targets.build(driver, settings);
    } catch (cause) {
      throw targetConfigError(name, driver, cause instanceof LaunchwrightError && cause.code === 'kernel.driver.build' ? cause.cause : cause);
    }
    this.nodeSets.set(key, built);
    return built;
  }

  /**
   * The services of a compose target from the targets file and the apps only: its
   * fixed servers and no pool member, no driver, no SSH and no secret store.
   */
  async services(name?: string): Promise<ServiceList> {
    const file = await this.file();
    const picked = pickTarget(file, name);
    const entry = file.targets[picked]!;
    if (!COMPOSE_DRIVERS.has(entry.driver)) {
      throw new LaunchwrightError('deploy.target.config', `target ${picked} (${entry.driver}) has no compose services`, { context: { target: picked, driver: entry.driver } });
    }
    const nodes = fixedNodes(file, entry);
    const parsed = composeSettings.safeParse(await this.settingsOf(file, picked, entry, nodes));
    if (!parsed.success) throw targetConfigError(picked, entry.driver, parsed.error);
    return serviceList(picked, entry.driver, parsed.data, nodes, entry.pools);
  }

  /** A path under the project root as the user reads it: relative to the root. */
  private shown(path: string): string {
    return relative(this.root, path);
  }

  /** A target with `caddy.cloudflareOnly` gets the ranges of `cloudflare-ips.json` beside the targets file. */
  private async withCloudflareRanges(settings: Record<string, unknown>): Promise<Record<string, unknown>> {
    const caddy = settings.caddy as Record<string, unknown> | undefined;
    if (caddy?.cloudflareOnly !== true || caddy.cloudflareRanges !== undefined) return settings;
    const ranges = await readCloudflareRanges(this.root, this.cfg.file);
    if (!ranges) {
      throw new LaunchwrightError('deploy.target.config', `${this.shown(cloudflareIpsPath(this.root, this.cfg.file))} is missing, and caddy.cloudflareOnly needs it: run lw deploy cloudflare-ips`, { context: { key: 'caddy.cloudflareOnly' } });
    }
    return { ...settings, caddy: { ...caddy, cloudflareRanges: ranges } };
  }

  private get registry(): EnvRegistry | undefined {
    return this.c.has(ENV_REGISTRY) ? this.c.get(ENV_REGISTRY) : undefined;
  }

  /**
   * The slice of each app of a target with `apps`: its processes, and the env keys
   * that its modules declare. A target with no `apps` has none.
   */
  private async slices(target: ResolvedTarget): Promise<Map<string, AppSlice>> {
    if (!target.entry.apps) return new Map();
    const apps = await this.appsSection();
    const out = new Map<string, AppSlice>();
    for (const name of target.entry.apps) {
      const app = deployableApp(apps, name, target.name);
      const processes = deployedProcesses(app, target.name, target.entry.processes?.[name]).map((p) => p.name);
      const find = this.moduleEnvFinder();
      const scopes = { operatorKeys: await appOperatorKeys(this.root, app, find), toolKeys: await appOperatorKeys(this.root, app, find, 'tool') };
      out.set(name, appSlice(app, await this.appModuleKeys(app), processes, scopes));
    }
    return out;
  }

  /**
   * The key names that the modules of `app` declare, read once per app. With `process`, the
   * modules of that process when it lists them (`apps.<app>.processes.<p>.modules`).
   */
  /** The finder of the module env.toml files. It asks once per module and app folder. */
  private moduleEnvFinder(): ModuleEnvFinder {
    const find = this.opts.moduleEnv ?? ((m: string, appDir: string) => findModuleEnv(this.root, m, appDir));
    return (m, appDir) => {
      const id = `${m}\n${appDir}`;
      let file = this.moduleEnvFiles.get(id);
      if (file === undefined) {
        file = find(m, appDir);
        this.moduleEnvFiles.set(id, file);
      }
      return file;
    };
  }

  private appModuleKeys(app: DeployApp, process?: string): Promise<Set<string>> {
    const find = this.moduleEnvFinder();
    // A process without its own list shares the keys of its app, so each env.toml is read once.
    const own = process === undefined ? undefined : app.processes.find((p) => p.name === process)?.modules;
    const id = own === undefined ? app.name : `${app.name}.${process}`;
    let keys = this.moduleKeys.get(id);
    if (keys === undefined) {
      keys = appModuleKeys(this.root, app, find, own === undefined ? undefined : process);
      this.moduleKeys.set(id, keys);
    }
    return keys;
  }

  /** The env slice of each process of `app`, from `env`, the values of the app. Each process gets the keys of its own modules. */
  private async processEnv(target: ResolvedTarget, app: string, env: Record<string, string>, slice: AppSlice): Promise<Record<string, Record<string, string>>> {
    const deployApp = deployableApp(await this.appsSection(), app, target.name);
    const out: Record<string, Record<string, string>> = {};
    for (const p of slice.processes) Object.assign(out, processEnv(this.registry, app, env, { processes: [p], moduleKeys: await this.appModuleKeys(deployApp, p) }));
    return out;
  }

  /**
   * The env key names each node must hold for `app` in environment `env`: the required keys of the
   * app in the env registry that an app reads (`noAppReads`) and that `env` gets, and `targetKeys`, the
   * target-level keys that `targetKeyApps` gives the app.
   */
  private requiredKeys(app: string, env: string, slice: AppSlice | undefined, targetKeys: string[]): string[] {
    const keys = new Set(targetKeys);
    for (const k of this.registry?.keys ?? []) if (k.required && keyInEnvironment(k, env) && reachesApp(k, app, slice) && !noAppReads(k, slice)) keys.add(k.name);
    return [...keys].sort();
  }

  /** The target's `requiredKeys` and the encryption key of a backup unit. */
  private targetKeys(target: ResolvedTarget): string[] {
    const backup = (target.entry as Record<string, unknown>).backup as { keyName?: string } | undefined;
    return backup ? [...target.entry.requiredKeys, backup.keyName ?? 'BACKUP_ENCRYPTION_KEY'] : target.entry.requiredKeys;
  }

  /**
   * The store that `[secrets]` names: the env file of `file`, read on this machine, else the driver
   * of `backend`. Throws `deploy.env.store` when the secrets module is not installed.
   */
  secretStore(secrets: NonNullable<TargetsFile['secrets']>): SecretsDriver {
    if (secrets.file !== undefined) return new FileSecretsDriver({ path: resolve(this.root, secrets.file) });
    const backend = secrets.backend as string;
    if (!this.c.has(SECRETS)) {
      throw new LaunchwrightError('deploy.env.store', 'deploy/targets.toml names a secret backend, but the secrets module is not installed', { context: { backend } });
    }
    return this.c.get(SECRETS).driver(backend);
  }

  /** The keys to read without a registry: `keys`, else with a `file` source every key of the file but `exclude`. */
  private async readKeys(secrets: NonNullable<TargetsFile['secrets']>, store: SecretsDriver): Promise<string[] | undefined> {
    if (secrets.keys) return secrets.keys;
    if (secrets.file === undefined || store.list === undefined) return undefined;
    return (await store.list('')).filter((k) => !secrets.exclude.includes(k));
  }

  /** The values of each extra service that `extraEnv` of the target maps. It needs `[secrets] backend`. */
  private async extraEnv(target: ResolvedTarget): Promise<Pick<Release, 'extraEnv'>> {
    const table = target.entry.extraEnv ?? {};
    if (Object.keys(table).length === 0) return {};
    const file = await this.file();
    if (!file.secrets) {
      throw new LaunchwrightError('deploy.env.store', `target ${target.name} names extraEnv, and deploy/targets.toml names no [secrets] backend`, { context: { target: target.name, key: 'extraEnv' } });
    }
    const registry = this.registry;
    return { extraEnv: await extraServiceEnv({ store: this.secretStore(file.secrets), env: target.entry.env, table, ...(registry ? { registry } : {}) }) };
  }

  /**
   * The values of the `[secrets] computed` keys for a release of `target`: from the compute steps
   * of `earlier`, else from the release env that runs on a node of the target. Only the keys that
   * an app of the target reads count.
   */
  private async computedValues(target: ResolvedTarget, earlier: readonly EarlierStep[], apps: readonly string[], slices: ReadonlyMap<string, AppSlice>): Promise<Record<string, string>> {
    const all = (await this.file()).secrets?.computed ?? [];
    const listed = targetComputedKeys(all, this.registry, target.entry.env, apps, slices);
    if (listed.length === 0) return {};
    return releaseComputedKeys(listed, earlier, target.driver.releaseEnvValues?.bind(target.driver));
  }

  /**
   * The env values of `app` from the secret backend and the `[secrets] computed` values, and with
   * a slice the values of each process. Undefined when the targets file names no secret backend.
   */
  private async appEnv(target: ResolvedTarget, app: string, slice: AppSlice | undefined, computed: Readonly<Record<string, string>>): Promise<Pick<AppRelease, 'env' | 'processEnv'> | undefined> {
    const file = await this.file();
    if (!file.secrets) return undefined;
    const registry = this.registry;
    const store = this.secretStore(file.secrets);
    const keys = registry ? undefined : await this.readKeys(file.secrets, store);
    const env = await releaseEnv({
      store,
      app,
      env: target.entry.env,
      ...(registry ? { registry } : {}),
      ...(keys ? { keys } : {}),
      ...(slice ? { slice } : {}),
      ...(Object.keys(computed).length > 0 ? { computed } : {}),
    });
    return slice ? { env, processEnv: await this.processEnv(target, app, env, slice) } : { env };
  }

  /** The image, the required keys and the env values of one app. */
  private async appPart(target: ResolvedTarget, app: string, ref: ImageRef, slice: AppSlice | undefined, targetKeys: string[], computed: Readonly<Record<string, string>>): Promise<AppRelease> {
    const required = this.requiredKeys(app, target.entry.env, slice, targetKeys);
    const env = await this.appEnv(target, app, slice, computed);
    return { ...ref, ...(required.length > 0 ? { requiredKeys: required } : {}), ...env };
  }

  /**
   * The release of a build, with the env values of the target's app from the secret backend. For a
   * target with `apps`, each app gets its image, its own env values and the env slice of each of
   * its processes under one release id. A target-level required key counts against the apps whose
   * slice holds it. `earlier` gives the values of the `[secrets] computed` keys; a key that no
   * compute step of it gives comes from the release env that runs on a node of the target.
   */
  async release(target: ResolvedTarget, input: ReleaseInput, earlier: readonly EarlierStep[] = []): Promise<Release> {
    const images = releaseImages(target.name, target.entry, input);
    const build = input.build ?? buildOf(this.c.get(CONFIG).section<Stamp>('stamp'), images.id);
    const primaryApp = images.primary ?? target.entry.app;
    const slices = await this.slices(target);
    const owned = targetKeyApps(this.targetKeys(target), this.registry, target.entry.apps ?? [primaryApp], primaryApp, slices);
    const computed = await this.computedValues(target, earlier, target.entry.apps ?? [primaryApp], slices);
    const part = (app: string, ref: ImageRef): Promise<AppRelease> => this.appPart(target, app, ref, slices.get(app), owned[app] ?? [], computed);
    const primary = await part(primaryApp, { image: images.image, digest: images.digest });
    const top: AppRelease = { ...primary };
    delete top.processEnv;
    const release: Release = { id: images.id, ...top, image: images.image, digest: images.digest, ...build, ...(await this.extraEnv(target)), ...(input.services ? { services: [...input.services] } : {}), ...(input.migrate ? { migrate: { ...input.migrate, command: [...input.migrate.command] } } : {}) };
    if (!images.apps) return release;
    const apps: Record<string, AppRelease> = {};
    const extraImages = new Set(target.entry.images ?? []);
    for (const [app, ref] of Object.entries(images.apps)) {
      if (extraImages.has(app)) apps[app] = { ...ref };
      else apps[app] = app === images.primary ? { ...primary, ...ref } : await part(app, ref);
    }
    return { ...release, apps };
  }

  /**
   * The apps whose images a target runs, with the folder of each: its `apps`, else its `app`. An
   * app of `processes` gets `processes`, the names it deploys, and `all`, the names it has.
   */
  async targetApps(name?: string): Promise<Array<{ name: string; path: string; processes?: string[]; all?: string[] }>> {
    const file = await this.file();
    const picked = pickTarget(file, name);
    const entry = file.targets[picked]!;
    checkProcessApps(picked, entry.apps, entry.processes);
    const apps = await this.appsSection();
    return (entry.apps ?? [entry.app]).map((app) => {
      const found = deployableApp(apps, app, picked);
      const only = entry.processes?.[app];
      if (only === undefined) return { name: app, path: found.path };
      return { name: app, path: found.path, processes: deployedProcesses(found, picked, only).map((p) => p.name), all: processesOf(found).map((p) => p.name) };
    });
  }

  /** The extra images a target runs, beside its apps: `images` of the target. */
  async targetImages(name?: string): Promise<string[]> {
    const file = await this.file();
    return file.targets[pickTarget(file, name)]?.images ?? [];
  }

  async plan(name: string | undefined, input: ReleaseInput, scope: TargetScope = {}): Promise<{ target: ResolvedTarget; plan: Plan; tenants: string[] }> {
    const target = await this.target(name, scope);
    const planOpts = { ...(scope.env ? { env: scope.env } : {}), ...(scope.allowEmptyState === true ? { allowEmptyState: true } : {}) };
    const plan = await target.driver.plan(await this.release(target, input, scope.earlier ?? []), planOpts);
    return { target, plan, tenants: await activeTenants(this.root, target.entry.env) };
  }

  /**
   * Plans and applies. Each applied or stopped rollout gets a line in the release log. While the
   * rollout runs, the autoscaler releases no member of the target's pools. `earlier` is the scope of `target()`.
   */
  async apply(name: string | undefined, input: ReleaseInput, opts: ApplyHooks & TargetScope = {}): Promise<{ plan: Plan; result: ApplyResult }> {
    const { earlier, env, allowEmptyState, ...hooks } = opts;
    const scope = { ...(earlier ? { earlier } : {}), ...(env ? { env } : {}), ...(allowEmptyState === true ? { allowEmptyState } : {}) };
    const { target, plan } = await this.plan(name, input, scope);
    const result = await this.held(target, () => target.driver.apply(plan, hooks));
    await recordRelease(this.root, target.name, plan.release, result, { now: this.clock.date(), file: this.cfg.file, ...(result.envDigest ? { envDigest: result.envDigest } : {}) });
    return { plan, result };
  }

  /**
   * The compute outputs that the `[secrets] computed` keys still wait for in a plan run, or none.
   * A listed key that no compute step of the run gives waits for nothing: the release reads it
   * from the node.
   */
  async computedWaits(scope: TargetScope = {}): Promise<string[]> {
    const listed = (await this.file()).secrets?.computed ?? [];
    return listed.length > 0 ? runComputedKeys(listed, scope.earlier ?? []).waits : [];
  }

  /** The holds of scale-in that a rollout sets and the autoscaler reads. */
  get hold(): ScaleHold {
    this.holds ??= new FileScaleHold(this.root, () => this.clock.now(), this.cfg.holdMaxMinutes);
    return this.holds;
  }

  private get clock(): Clock {
    return this.c.has(CLOCK) ? this.c.get(CLOCK) : systemClock;
  }

  /** Runs a rollout with scale-in of the target's pools held, and releases the hold after it. */
  private async held<T>(target: ResolvedTarget, run: () => Promise<T>): Promise<T> {
    const pools = target.entry.pools;
    if (pools.length === 0) return run();
    await this.hold.hold(pools, this.cfg.holdMaxMinutes);
    try {
      return await run();
    } finally {
      await this.hold.release(pools);
    }
  }

  /** What the nodes of a target run, and its last applied release. `scope.env` reaches a target that keeps Terraform state. */
  async status(name?: string, scope: TargetScope = {}): Promise<{ target: string; nodes: NodeStatus[]; last: ReleaseRecord | undefined }> {
    const target = await this.target(name, scope);
    const nodes = await target.driver.status(scope.env ? { env: scope.env } : {});
    const last = (await readReleases(this.root, target.name, this.cfg.file)).filter((r) => r.status === 'applied').at(-1);
    return { target: target.name, nodes, last };
  }

  /**
   * Deploys an earlier release from the release log: `to`, or the one before the current release.
   * `env` reaches a target that keeps Terraform state. A rollback has no empty-primary pass.
   */
  async rollback(name: string | undefined, to: string | undefined, opts: ApplyHooks & TargetScope = {}): Promise<{ record: ReleaseRecord; result: ApplyResult }> {
    const { earlier, env, onEvent } = opts;
    const hooks: ApplyHooks = onEvent ? { onEvent } : {};
    const target = await this.target(name, earlier ? { earlier } : {});
    const record = rollbackTarget(await readReleases(this.root, target.name, this.cfg.file), to);
    const images = record.apps ? { apps: record.apps } : { image: record.image, digest: record.digest };
    const release = await this.release(target, { id: record.id, ...images, build: { version: record.version, commit: record.commit } }, earlier ?? []);
    const result = await this.held(target, () => target.driver.rollback(release, hooks, env ? { env } : {}));
    await recordRelease(this.root, target.name, release, result, { rollback: true, now: this.clock.date(), file: this.cfg.file, ...(result.envDigest ? { envDigest: result.envDigest } : {}) });
    return { record, result };
  }

  /** Installs the encrypted backup unit of a compose target on each of its nodes. Returns the node names. */
  async installBackup(name?: string): Promise<{ target: string; unit: string; nodes: string[] }> {
    const target = await this.target(name);
    const driver = target.driver as DeployTarget & { installBackup?: () => Promise<{ unit: string; nodes: string[] }> };
    if (typeof driver.installBackup !== 'function') {
      throw new LaunchwrightError('deploy.target.config', `target ${target.name} (${target.entry.driver}) has no backup unit: only a compose target over SSH installs one`, { context: { target: target.name } });
    }
    return { target: target.name, ...(await driver.installBackup()) };
  }

  /**
   * Installs Docker on the fixed nodes of a compose target, or on one named node. Each node gets the
   * pinned engine and compose plugin, the target folder and a `docker compose version` check.
   */
  async prepareNodes(name?: string, node?: string): Promise<{ target: string; nodes: NodePrepareResult[] }> {
    const target = await this.target(name);
    const driver = target.driver as DeployTarget & { prepareNode?: (node: string) => Promise<NodePrepareResult> };
    if (!target.driver.supports('prepare') || typeof driver.prepareNode !== 'function') {
      throw new LaunchwrightError('deploy.target.config', `target ${target.name} (${target.entry.driver}) cannot prepare a node: only a compose target over SSH installs Docker`, { context: { target: target.name } });
    }
    const fixed = fixedNodes(await this.file(), target.entry).map((n) => n.name);
    if (node !== undefined && !fixed.includes(node)) {
      throw new LaunchwrightError('deploy.target.config', `target ${target.name}: no fixed node ${node} (nodes: ${fixed.join(', ') || 'none'})`, { context: { target: target.name, node } });
    }
    const names = node !== undefined ? [node] : fixed;
    if (names.length === 0) {
      throw new LaunchwrightError('deploy.target.config', `target ${target.name}: no fixed nodes to prepare. Name hosts in deploy/targets.toml.`, { context: { target: target.name, key: 'hosts' } });
    }
    const out: NodePrepareResult[] = [];
    for (const n of names) out.push(await driver.prepareNode(n));
    return { target: target.name, nodes: out };
  }

  /** Writes `cloudflare-ips.json` beside the targets file from the public list of Cloudflare, or with `check` compares it. */
  async cloudflareIps(fetchFn: FetchLike, check: boolean): Promise<{ path: string; same: boolean }> {
    const fresh = await fetchCloudflareRanges(fetchFn);
    const current = await readCloudflareRanges(this.root, this.cfg.file);
    const same = current !== null && rangesText(current) === rangesText(fresh);
    if (!check && !same) await writeCloudflareRanges(this.root, fresh, this.cfg.file);
    return { path: this.shown(cloudflareIpsPath(this.root, this.cfg.file)), same };
  }

  tenants(env?: string): Promise<TenantFolder[]> {
    return listTenants(this.root, env);
  }

  setTenant(slug: string, env: string, on: boolean): Promise<TenantFolder> {
    return setTenantActive(this.root, slug, env, on, this.clock.date());
  }

  /**
   * An autoscaler over the pools of the targets file. It reads the holds that a rollout sets.
   * `extra` adds the record sets, the drain and the clock.
   */
  async autoscaler(signal: LoadSignal, extra: Pick<AutoscalerOptions, 'dns' | 'dnsSettleMs' | 'drain' | 'clock'> = {}): Promise<Autoscaler> {
    const file = await this.file();
    return new Autoscaler({ project: file.project, pools: file.pools, provider: (n) => this.servers.driver(n), signal, hold: this.hold, clock: this.clock, ...extra });
  }
}
