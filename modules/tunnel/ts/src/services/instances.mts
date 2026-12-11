import { mkdir, readdir, rm } from 'node:fs/promises';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { pathKind, readTextOrNull } from '@launchwrighthq/kernel/fs';
import { INSTANCE_NAME, type InstancePlace, type InstanceRef, instanceRef, missingInstance } from './instance.mts';
import { type CliOptions, daemonStatus, ensureDaemon, loggedOut, type TailnetTools } from './instance-daemon.mts';
import { isRunning } from './tailscale.mts';

/** What each instance service needs: where the instances live, and the two binaries. */
export interface InstanceDeps extends InstancePlace {
  tools: TailnetTools;
  /** True while a process with this pid runs. Default: signal 0. */
  alive?: (pid: number) => boolean;
}

/** One instance for `lw dev tailnet status`. */
export interface InstanceState {
  name: string;
  /** `ours`: `lw` started the daemon. `external`: another owner did. `stopped`: no daemon answers. */
  daemon: 'ours' | 'external' | 'stopped';
  /** The backend state, such as `Running` or `NeedsLogin`. Undefined without a daemon. */
  backendState: string | undefined;
  /** The DNS name of the node. Undefined without a daemon or a login. */
  dnsName: string | undefined;
  endpoint: string;
  tags: string[];
}

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The node name of an instance from the template of machine key `nodeName`: `{instance}` and
 * `{machine}` get their values. Throws `tunnel.tailnet.node-name` when the result is no DNS label.
 */
export function renderNodeName(template: string, instance: string, machine: string): string {
  const name = template.replaceAll('{instance}', instance).replaceAll('{machine}', machine);
  if (!LABEL.test(name)) {
    throw new LaunchwrightError('tunnel.tailnet.node-name', `The node name "${name}" of instance ${instance} is not a DNS label. Change nodeName or machine in tailnet.toml.`, {
      context: { instance, template, name },
    });
  }
  return name;
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ESRCH') return false;
    // EPERM means the process exists and belongs to another user.
    if ((err as NodeJS.ErrnoException).code === 'EPERM') return true;
    throw err;
  }
}

/** The state of instance `name`. It starts and stops nothing. */
export async function instanceState(name: string, deps: InstanceDeps): Promise<InstanceState> {
  const ref = instanceRef(deps, name);
  const status = await daemonStatus(deps.tools, ref.endpoint);
  if (status === undefined) return { name, daemon: 'stopped', backendState: undefined, dnsName: undefined, endpoint: ref.endpoint, tags: [] };
  const pid = Number((await readTextOrNull(ref.pidFile))?.trim());
  const ours = Number.isInteger(pid) && pid > 0 && (deps.alive ?? pidAlive)(pid);
  return { name, daemon: ours ? 'ours' : 'external', backendState: status.state, dnsName: status.dnsName === '' ? undefined : status.dnsName, endpoint: ref.endpoint, tags: status.tags };
}

/** The names of the instances of `deps.root`: each folder with an instance name, in order. */
export async function instanceNames(root: string): Promise<string[]> {
  if ((await pathKind(root)) !== 'dir') return [];
  const entries = await readdir(root, { withFileTypes: true });
  return entries.filter((e) => e.isDirectory() && INSTANCE_NAME.test(e.name)).map((e) => e.name).sort();
}

/** The state of each instance of the machine. */
export async function listInstances(deps: InstanceDeps): Promise<InstanceState[]> {
  const names = await instanceNames(deps.root);
  return Promise.all(names.map((name) => instanceState(name, deps)));
}

/** What `tailscale up` gets for one instance. The caller reads the machine file and the auth key file. */
export interface JoinOptions {
  loginServer: string;
  /** The node name: `renderNodeName` of the machine keys. */
  hostname: string;
  /** The tags of the node. An empty list sends none. */
  tags: readonly string[];
  /** The content of the auth key file. Without it, `tailscale up` prints a login link. */
  authKey?: string | undefined;
  /** The budget of `tailscale up`, which waits for a login in a browser. Default: driver key `timeoutMs`. */
  upTimeoutMs?: number | undefined;
  /** Gets each output line of `tailscale up`, such as the login link. */
  onLine?: CliOptions['onLine'];
}

/** The arguments of `tailscale up` for `opts`. */
export function upArgs(opts: JoinOptions): string[] {
  return [
    'up',
    `--login-server=${opts.loginServer}`,
    `--hostname=${opts.hostname}`,
    ...(opts.tags.length > 0 ? [`--advertise-tags=${opts.tags.join(',')}`] : []),
    ...(opts.authKey ? [`--auth-key=${opts.authKey}`] : []),
  ];
}

/** The node of an instance after a join. `joined` is false when the node already ran and nothing changed. */
export interface JoinResult {
  dnsName: string;
  joined: boolean;
}

/**
 * Joins instance `name` to the tailnet: makes its state folder, starts the daemon, runs
 * `tailscale up`, and stops a daemon that it started. A node that already runs stays as it is.
 * Throws `tunnel.tailscale.down` when the node does not run after `tailscale up`.
 */
export async function joinInstance(name: string, opts: JoinOptions, deps: InstanceDeps): Promise<JoinResult> {
  const ref = instanceRef(deps, name);
  const isNew = (await pathKind(ref.stateDir)) !== 'dir';
  await mkdir(ref.stateDir, { recursive: true, mode: 0o700 });
  try {
    return await joinNode(ref, opts, deps);
  } catch (err) {
    // A folder with no login would read as an instance. An older folder holds a node identity and stays.
    if (isNew) await rm(ref.stateDir, { recursive: true, force: true });
    throw err;
  }
}

async function joinNode(ref: InstanceRef, opts: JoinOptions, deps: InstanceDeps): Promise<JoinResult> {
  const daemon = await ensureDaemon(ref, deps.tools, { platform: deps.platform, goal: 'answers' });
  try {
    const before = await daemonStatus(deps.tools, ref.endpoint);
    if (before !== undefined && isRunning(before)) return { dnsName: before.dnsName, joined: false };
    const cli: CliOptions = {};
    if (opts.upTimeoutMs !== undefined) cli.timeoutMs = opts.upTimeoutMs;
    if (opts.authKey) cli.secrets = [opts.authKey];
    if (opts.onLine) cli.onLine = opts.onLine;
    await deps.tools.cli(ref.endpoint, upArgs(opts), cli);
    const after = await daemonStatus(deps.tools, ref.endpoint);
    if (after === undefined || !isRunning(after)) throw loggedOut('tailscale', ref, after?.state ?? 'unknown');
    return { dnsName: after.dnsName, joined: true };
  } finally {
    await daemon.stop();
  }
}

/** The backend states of a node with no login: `tailscale logout` has nothing to do. */
const NO_LOGIN = new Set(['NeedsLogin', 'NoState']);

/**
 * Removes instance `name`: logs its node out and deletes its state folder. Throws
 * `tunnel.tailscale.socket` for an instance with no state folder. With a daemon of another owner
 * it logs the node out, keeps the folder, and throws `tunnel.tailnet.external`.
 */
export async function removeInstance(name: string, deps: InstanceDeps): Promise<void> {
  const ref = instanceRef(deps, name);
  if ((await pathKind(ref.stateDir)) !== 'dir') throw missingInstance('tailscale', ref);
  const daemon = await ensureDaemon(ref, deps.tools, { platform: deps.platform, goal: 'answers' });
  try {
    const status = await daemonStatus(deps.tools, ref.endpoint);
    if (status !== undefined && !NO_LOGIN.has(status.state)) await deps.tools.cli(ref.endpoint, ['logout']);
  } finally {
    await daemon.stop();
  }
  if (daemon.owner === 'external') {
    throw new LaunchwrightError(
      'tunnel.tailnet.external',
      `The tailscaled of instance ${name} was not started by lw, so its state folder ${ref.stateDir} stays. The node is logged out. Stop that tailscaled, then remove the instance again.`,
      { context: { instance: name, stateDir: ref.stateDir } },
    );
  }
  await rm(ref.stateDir, { recursive: true, force: true });
}
