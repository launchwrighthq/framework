import { type Driver, LaunchwrightError, type Stamp } from '@launchwrighthq/kernel';

/** The version of the deploy target interface. A breaking change bumps it. */
export const TARGET_SPEC_VERSION = '1';

/**
 * Capabilities of a deploy target.
 * - `rolling`: apply() updates one node at a time behind a health gate and stops at the first
 *   unhealthy node. The nodes after it stay on the release they ran.
 * - `digest`: apply() compares the image digest each node pulled with the built digest, and stops
 *   before the first node changes when one differs.
 * - `rollback`: rollback(to) puts every node on an earlier release.
 * - `apps`: the target runs one image per app (`apps` in `deploy/targets.toml`). The deploy service
 *   gives it one service per process of each app in `services`, and the primary app in `primaryApp`.
 * - `prepare`: the target installs Docker and makes its folder on a fresh node (`prepareNode`).
 * - `env`: plan() compares a digest of the rendered release env with the digest the node stores, so
 *   a changed env plans a change even when the image digest and health are the same.
 */
export const TARGET_CAPABILITIES = ['rolling', 'digest', 'rollback', 'apps', 'prepare', 'env', 'once'] as const;
export type TargetCapability = (typeof TARGET_CAPABILITIES)[number];

/**
 * What `prepareNode` did on one node. `prepared`: it installed Docker, made the folder, or both.
 * `unchanged`: the pinned Docker was present and the folder existed. `engine` and `compose` are the
 * versions the node runs after the step.
 */
export interface NodePrepareResult {
  node: string;
  outcome: 'prepared' | 'unchanged';
  engine: string;
  compose: string;
}

/** The registry login of a node for pulls. `token` is a secret: no target writes it to a log or a file. */
export interface RegistryLogin {
  /** The registry host, for example `ghcr.io`. */
  registry: string;
  user: string;
  token: string;
}

/**
 * The node calls of a target with the `prepare` capability. `nodeReady` and `registryLogin` with
 * `check` read and change nothing. `registryLogin` gives `login` when the node needs a login (with
 * `check`) or got one.
 */
export interface NodePreparer {
  nodeReady(node: string): Promise<boolean>;
  prepareNode(node: string): Promise<NodePrepareResult>;
  registryLogin(node: string, login: RegistryLogin, check: boolean): Promise<'unchanged' | 'login'>;
}

/**
 * One file for a node. `mode` is octal text such as `0644` (default `0600`). With `owner`
 * (`user` or `user:group`), the write runs with `sudo -n` and gives the file to that owner.
 */
export interface NodeFile {
  path: string;
  content: string;
  mode?: string;
  owner?: string;
}

/**
 * The file calls of a target over SSH. `writeNodeFile` sends the content on the stdin of the SSH
 * channel, never on a command line, writes `<path>.new` and moves it into place. `fileDigest` gives
 * `sha256:<hex>` of the node file, or null when it is absent. `sudo` reads a file that the SSH user
 * cannot read.
 */
export interface NodeFileWriter {
  writeNodeFile(node: string, file: NodeFile): Promise<void>;
  pathExists(node: string, path: string, opts?: { sudo?: boolean }): Promise<boolean>;
  fileDigest(node: string, path: string, opts?: { sudo?: boolean }): Promise<string | null>;
}

/** The node check of a target that installs nothing: SSH reaches the node and `sudo -n` works. Throws `deploy.node.check`. */
export interface NodeChecker {
  checkNode(node: string): Promise<void>;
}

/** A target with no compose stack, such as `ssh-nodes`. The release, verify and migrate steps skip it. */
export interface StacklessTarget {
  readonly stackless: true;
}

/** True when a target runs a compose stack or a release of its own: every target but a `StacklessTarget`. */
export function runsStack(target: DeployTarget): boolean {
  return (target as Partial<StacklessTarget>).stackless !== true;
}

/** An image digest as a registry reports it. */
export const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;

/**
 * One build to deploy. `image` is the reference the build pushed (`repo:tag`), `digest` is the
 * digest the build reported. A target runs `repo@digest`, never the tag alone.
 * `env` holds the values the app reads. No target writes it to a log, a plan or a release record.
 */
export interface Release {
  id: string;
  image: string;
  digest: string;
  env?: Record<string, string>;
  /**
   * The env key names the app needs. Before the first node changes, the rollout checks that each
   * is in `env` or in the env file the node keeps itself. Names only, never a value.
   */
  requiredKeys?: string[];
  createdAt?: string;
  /** The product version of the build (`VERSION`), or null when no stamp names it. */
  version?: string | null;
  /** The 40-hex commit of the build, or null when no stamp names it. */
  commit?: string | null;
  /**
   * One image per app, by app name. Every image shares the release id.
   * `image`, `digest`, `env` and `requiredKeys` above are then those of the primary app.
   */
  apps?: Record<string, AppRelease>;
  /**
   * The values of each extra service that `extraEnv` of the target maps, by extra name and then by
   * container variable. Like `env`, no target writes it to a log, a plan or a release record.
   */
  extraEnv?: Record<string, Record<string, string>>;
  /** The services that the release pulls, starts and gates, by name. Absent: every service. */
  services?: readonly string[];
  /** A command that runs once in a one-off container of the release, before the first node starts it. */
  migrate?: ReleaseMigrate;
}

/**
 * The migration of a release: `command` in a one-off container of `service`, built from the
 * release's own files on one node (`node`, else the first node that the plan updates), after every
 * node pulled the release and before the first one starts it.
 */
export interface ReleaseMigrate {
  service: string;
  command: readonly string[];
  node?: string;
  timeoutMs: number;
}

/** One run of a command in a one-off container of a service of a release, on one node. */
export interface OnceRequest {
  service: string;
  command: readonly string[];
  /** The container name, so a timeout can remove the container. */
  name: string;
  timeoutMs: number;
  /** Gets each output line of the command. */
  log(line: string): void;
}

/** The exit code of a one-off run, and its last output lines. */
export interface OnceResult {
  exit: number;
  tail: string[];
}

/**
 * The image of one app in a release, with the env values and the required key names of that app.
 * `env` holds every key that a process of the app gets. `processEnv` holds the env slice of each
 * process, by process name.
 */
export interface AppRelease {
  image: string;
  digest: string;
  env?: Record<string, string>;
  processEnv?: Record<string, Record<string, string>>;
  requiredKeys?: string[];
}

/** The image of app `app` in a release. Throws `deploy.release.apps` when the release has none. */
export function appRelease(release: Release, app: string): AppRelease {
  const found = release.apps?.[app];
  if (!found) {
    throw new LaunchwrightError('deploy.release.apps', `release ${release.id} has no image for app ${app} (apps: ${Object.keys(release.apps ?? {}).join(', ') || 'none'})`, {
      context: { release: release.id, app },
    });
  }
  return found;
}

/**
 * The required keys of a release that neither its env nor `hostKeys` holds, sorted. A key of an
 * app counts against the env of that app.
 */
export function missingKeys(release: Release, hostKeys: Iterable<string> = []): string[] {
  const host = [...hostKeys];
  const missing = new Set<string>();
  for (const part of [release, ...Object.values(release.apps ?? {})]) {
    const have = new Set([...Object.keys(part.env ?? {}), ...host]);
    for (const k of part.requiredKeys ?? []) if (!have.has(k)) missing.add(k);
  }
  return [...missing].sort();
}

export type NodeAction = 'update' | 'keep';

/** One node in a plan: what it runs now (`from`, a digest or null) and what it will run. */
export interface PlanNode {
  node: string;
  action: NodeAction;
  from: string | null;
  to: string;
  /**
   * The env digest the node stores now, or null when it stores none. A target with the `env`
   * capability sets it. The plan's `envDigest` is what the node will run. Never an env value.
   */
  envFrom?: string | null;
}

/**
 * What apply() will do. `nodes` is in rollout order. `notes` are lines for an operator.
 * `detail` holds driver data that apply() reads back, for example the bytes of a Terraform plan.
 * It can hold secret input values, so no output prints it.
 */
export interface Plan {
  target: string;
  driver: string;
  release: Release;
  nodes: PlanNode[];
  notes: string[];
  detail?: Record<string, unknown>;
  /** The digest of the rendered release env, for a target with the `env` capability. Never a value. */
  envDigest?: string;
}

/**
 * The result for one node.
 * - `updated`: it runs the release and passed the health gate.
 * - `unchanged`: it already ran the release.
 * - `failed`: it did not pass and could not go back.
 * - `reverted`: it did not pass and runs its earlier release again.
 * - `skipped`: the rollout stopped before this node. It runs what it ran before.
 */
export type NodeOutcome = 'updated' | 'unchanged' | 'failed' | 'reverted' | 'skipped';

export interface NodeResult {
  node: string;
  outcome: NodeOutcome;
  detail?: string;
}

/**
 * The result of apply() or rollback(). A stopped rollout is a result, not a throw: `code` and
 * `reason` say why, and `nodes` says where each node stands.
 * Codes: `deploy.rollout.keys`, `deploy.rollout.prepare`, `deploy.rollout.digest`, `deploy.rollout.unhealthy`,
 * `deploy.rollout.switch`, `deploy.rollout.terraform`, `deploy.release.migrate`, `deploy.release.migrate-timeout`, `deploy.step.config`.
 */
export interface ApplyResult {
  target: string;
  release: string;
  status: 'applied' | 'stopped';
  nodes: NodeResult[];
  code?: string;
  reason?: string;
  /** The env digest the applied plan carried, for a target with the `env` capability. The record keeps it. */
  envDigest?: string;
  /** The state mirrors that the apply left behind, for a target that keeps Terraform state. The run record keeps them. */
  mirrorsBehind?: MirrorBehind[];
  /** The migration of the release, when one ran to an exit code. */
  migrate?: MigrateRun;
}

/** One migration of a rollout: its node and service, its exit code and its run time in milliseconds. */
export interface MigrateRun {
  node: string;
  service: string;
  exit: number;
  ms: number;
}

/** A state mirror that a failed write left behind at the serial of an apply. */
export interface MirrorBehind {
  mirror: string;
  root: string;
  serial: number;
  code: string;
}

export type RolloutStep = 'keys' | 'write' | 'pull' | 'digest' | 'migrate' | 'switch' | 'health' | 'verify' | 'revert' | 'terraform';

/** One step of a rollout, for progress output. `node` is null for a step of the whole target. */
export interface RolloutEvent {
  node: string | null;
  step: RolloutStep;
  ok: boolean;
  detail?: string;
}

/** What a run gives the plan of a target besides the release. A target that keeps no Terraform state ignores it. */
export interface TargetPlanOptions {
  /** The run env: the store keys of a state driver and the seal key of its mirrors. */
  env?: Readonly<Record<string, string>>;
  /** `--allow-empty-state`: passes the empty-primary guard of the state. */
  allowEmptyState?: boolean;
}

/** What a run gives the rollback of a target. A target that keeps no Terraform state ignores it. */
export type TargetRollbackOptions = Pick<TargetPlanOptions, 'env'>;

/** What a run gives the status read of a target. A target that keeps no Terraform state ignores it. */
export type TargetStatusOptions = Pick<TargetPlanOptions, 'env'>;

export interface ApplyHooks {
  onEvent?(event: RolloutEvent): void;
}

/** One container as the node's container runtime reports it. */
export interface ContainerStatus {
  service: string;
  state: string;
  health: string | null;
  digest: string | null;
}

/**
 * What one node runs, read from its running containers, never from a deploy record.
 * `digest` is the digest every app container runs, or null when they differ or none runs.
 * `release` is the release id that the deploy files of the node name, or null.
 * `reports` is the stamp that the app on the node answers on `GET /version`, or null when it gives
 * none. A driver that cannot reach the app of a node leaves it out.
 * `digests` is the digest the containers of each app run, by app name, or null for an app whose
 * containers differ or do not run. Only a target whose services name apps sets it.
 * `envDigest` is the digest of the env the node stores for its current release, or null when it
 * stores none (a release made before the env digest existed). Only a target with the `env`
 * capability sets it. It is a content address, never an env value.
 */
export interface NodeStatus {
  node: string;
  release: string | null;
  digest: string | null;
  digests?: Record<string, string | null>;
  healthy: boolean;
  containers: ContainerStatus[];
  reports?: Stamp | null;
  detail?: string;
  envDigest?: string | null;
}

/**
 * A deploy target. plan() reads and changes nothing. apply() runs a plan.
 * status() reads the running containers. rollback() deploys an earlier release.
 *
 * A setup error throws LaunchwrightError (`deploy.target.*`, `deploy.ssh.*`, `deploy.aws.*`).
 * A rollout that stops returns `status: 'stopped'`. No error message holds a credential or an
 * env value.
 */
export interface DeployTarget extends Driver {
  plan(release: Release, opts?: TargetPlanOptions): Promise<Plan>;
  apply(plan: Plan, hooks?: ApplyHooks): Promise<ApplyResult>;
  status(opts?: TargetStatusOptions): Promise<NodeStatus[]>;
  rollback(to: Release, hooks?: ApplyHooks, opts?: TargetRollbackOptions): Promise<ApplyResult>;
  /**
   * The values of `keys` in the env files of the release that runs on the first node that runs one,
   * or null when no node runs a release. A key that those files lack is absent. Never logs a value.
   */
  releaseEnvValues?(keys: readonly string[]): Promise<Record<string, string> | null>;
  /** Runs a command once in a one-off container of a service of `release` on `node`. A target with the `once` capability has it. */
  runOnce?(node: string, release: Release, request: OnceRequest): Promise<OnceResult>;
}

/** Throws `deploy.release.invalid` for a release without an id, an image or a sha256 digest. */
export function checkRelease(release: Release): void {
  const problems: string[] = [];
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(release.id ?? '')) problems.push('id must be 1 to 128 of A-Z a-z 0-9 . _ -');
  if (!release.image || /\s/.test(release.image)) problems.push('image must be an image reference');
  if (!DIGEST_PATTERN.test(release.digest ?? '')) problems.push('digest must be sha256: and 64 hex characters');
  for (const [app, part] of Object.entries(release.apps ?? {})) {
    if (!APP_NAME.test(app)) problems.push(`app ${app} must be a-z 0-9 _ -`);
    if (!part.image || /\s/.test(part.image)) problems.push(`the image of app ${app} must be an image reference`);
    if (!DIGEST_PATTERN.test(part.digest ?? '')) problems.push(`the digest of app ${app} must be sha256: and 64 hex characters`);
  }
  if (problems.length > 0) {
    throw new LaunchwrightError('deploy.release.invalid', `release is invalid: ${problems.join('; ')}`, {
      context: { release: release.id, problems },
    });
  }
}

/** The repository part of an image reference: no tag and no digest. */
export function repositoryOf(image: string): string {
  const noDigest = image.split('@')[0] as string;
  const slash = noDigest.lastIndexOf('/');
  const colon = noDigest.lastIndexOf(':');
  return colon > slash ? noDigest.slice(0, colon) : noDigest;
}

/** The name of an app in a release: the name of a deploy service too. */
export const APP_NAME = /^[a-z0-9][a-z0-9_-]*$/;

/** The reference a target runs: the repository pinned by the built digest. */
export function pinnedImage(release: Pick<Release, 'image' | 'digest'>): string {
  return `${repositoryOf(release.image)}@${release.digest}`;
}

/** A release without its env values, the env of each app and each extra service included, for a record or a log line. */
export function withoutEnv(release: Release): Release {
  const rest: Release = { ...release };
  delete rest.env;
  delete rest.extraEnv;
  if (release.apps) rest.apps = Object.fromEntries(Object.entries(release.apps).map(([app, { env: _env, processEnv: _processEnv, ...part }]) => [app, part]));
  return rest;
}
