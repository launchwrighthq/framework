import { BaseDriver, LaunchwrightError } from '@launchwrighthq/kernel';
import { ComposeNodes, type ComposeSettings, composeSettings } from '../../services/compose.mts';
import { checkServiceApps } from '../../services/compose-apps.mts';
import type { HostScriptRequest, HostScriptRunner } from '../step/host-script.mts';
import { appMismatch, checkPlanTarget, rollout } from '../../services/rollout.mts';
import { Ssh2Client, type SshClient, sshCredentials, type SshSession } from '../../services/ssh.mts';
import {
  type ApplyHooks,
  type ApplyResult,
  checkRelease,
  type DeployTarget,
  type NodeFile,
  type NodeFileWriter,
  type NodePrepareResult,
  type NodePreparer,
  type NodeStatus,
  type OnceRequest,
  type OnceResult,
  type Plan,
  type RegistryLogin,
  type Release,
  TARGET_SPEC_VERSION,
} from './contract.mts';
import { sameDigest } from '../../services/digest.mts';
import { releaseEnvDigest } from '../../services/env-digest.mts';
import { fileDigest, pathExists, withNodeSession, writeNodeFile } from '../../services/node-files.mts';

/** The `compose-ssh` config: the SSH keys from the config section and the target settings from targets.toml. */
export const composeSshConfig = sshCredentials.and(composeSettings);

/** The config of a target that gets its SSH client as an option: the same keys, with `privateKey` optional. */
export const givenClientConfig = sshCredentials.partial({ privateKey: true }).and(composeSettings);

export interface ComposeSshOptions {
  /** The client that opens the sessions. Default: `Ssh2Client` with the keys of the config. */
  ssh?: SshClient;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Docker Compose on any host over SSH, with Caddy for TLS when a service has a domain. A tailnet
 * host is a plain SSH host: name it by its tailnet name. Each node keeps its releases under
 * `<dir>/releases/<id>/` and names the running one in `<dir>/current`.
 */
export class ComposeSshTarget extends BaseDriver implements DeployTarget, NodePreparer, HostScriptRunner, NodeFileWriter {
  readonly settings: ComposeSettings;
  private readonly user: string;
  private readonly ssh: SshClient;
  private readonly sleep: ((ms: number) => Promise<void>) | undefined;

  constructor(cfg: Record<string, unknown>, opts: ComposeSshOptions = {}) {
    super('compose-ssh', TARGET_SPEC_VERSION, ['rolling', 'digest', 'rollback', 'apps', 'prepare', 'env', 'once']);
    // A given client opens the sessions itself, so the config needs no private key then.
    const parsed = opts.ssh === undefined ? composeSshConfig.parse(cfg) : givenClientConfig.parse(cfg);
    this.settings = composeSettings.parse(parsed);
    this.user = parsed.user;
    this.ssh = opts.ssh ?? new Ssh2Client(sshCredentials.parse(parsed));
    this.sleep = opts.sleep;
  }

  private nodes(): ComposeNodes {
    if (this.settings.nodes.length === 0) {
      throw new LaunchwrightError('deploy.target.config', `${this.settings.target}: no nodes. Name hosts or pools in deploy/targets.toml.`, { context: { target: this.settings.target, key: 'nodes' } });
    }
    if (Object.keys(this.settings.services).length === 0) {
      throw new LaunchwrightError('deploy.target.config', `${this.settings.target}: no services`, { context: { target: this.settings.target, key: 'services' } });
    }
    return new ComposeNodes(this.settings, this.ssh, this.user);
  }

  /**
   * Plans a release. A node keeps its release only when it runs the build digest of every app and
   * stores the digest of the rendered release env. A node whose env digest differs, or that stores
   * none, is a change, so a rotated secret reaches the containers.
   */
  async plan(release: Release): Promise<Plan> {
    checkRelease(release);
    checkServiceApps(this.settings, release);
    const nodes = this.nodes();
    const wantEnv = releaseEnvDigest(this.settings, release);
    try {
      const out: Plan['nodes'] = [];
      for (const n of this.settings.nodes) {
        const st = await nodes.status(n.name);
        const envSame = st.envDigest != null && sameDigest(st.envDigest, wantEnv);
        const same = sameDigest(st.digest, release.digest) && st.healthy && (!release.apps || appMismatch(release, st.digests ?? {}) === null) && envSame;
        out.push({ node: n.name, action: same ? 'keep' : 'update', from: st.digest, to: release.digest, envFrom: st.envDigest ?? null });
      }
      const notes = [`${out.filter((n) => n.action === 'update').length} of ${out.length} nodes to update, one at a time`];
      return { target: this.settings.target, driver: this.name, release, nodes: out, notes, envDigest: wantEnv };
    } finally {
      await nodes.close();
    }
  }

  async apply(plan: Plan, hooks: ApplyHooks = {}): Promise<ApplyResult> {
    checkPlanTarget(plan, this.settings.target, this.name);
    checkRelease(plan.release);
    const nodes = this.nodes();
    try {
      const result = await rollout(plan, nodes, { ...this.settings.health, ...(this.sleep ? { sleep: this.sleep } : {}) }, hooks);
      return plan.envDigest ? { ...result, envDigest: plan.envDigest } : result;
    } finally {
      await nodes.close();
    }
  }

  async status(): Promise<NodeStatus[]> {
    const nodes = this.nodes();
    try {
      const out: NodeStatus[] = [];
      for (const n of this.settings.nodes) out.push(await nodes.status(n.name));
      return out;
    } finally {
      await nodes.close();
    }
  }

  /** The values of `keys` in the release env of the first node that runs a release, or null when none runs one. Never logs a value. */
  async releaseEnvValues(keys: readonly string[]): Promise<Record<string, string> | null> {
    if (this.settings.nodes.length === 0) return null;
    return this.onNode(async (nodes) => {
      for (const n of this.settings.nodes) {
        const values = await nodes.releaseEnvValues(n.name, keys);
        if (values !== null) return values;
      }
      return null;
    });
  }

  /** Installs the encrypted backup unit of `[backup]` on each node. */
  async installBackup(): Promise<{ unit: string; nodes: string[] }> {
    const nodes = this.nodes();
    try {
      let unit = '';
      for (const n of this.settings.nodes) unit = await nodes.installBackup(n.name);
      return { unit, nodes: this.settings.nodes.map((n) => n.name) };
    } finally {
      await nodes.close();
    }
  }

  /** Deploys an earlier release with the same rollout: digest check, one node at a time, health gate. */
  async rollback(to: Release, hooks: ApplyHooks = {}): Promise<ApplyResult> {
    return this.apply(await this.plan(to), hooks);
  }

  /** Installs the pinned Docker Engine and compose plugin on a node, makes the folder and checks compose. No services needed. */
  async prepareNode(node: string): Promise<NodePrepareResult> {
    return this.onNode((nodes) => nodes.prepareNode(node));
  }

  /** True when the node runs the pinned Docker and holds the folder. Changes nothing. */
  async nodeReady(node: string): Promise<boolean> {
    return this.onNode((nodes) => nodes.nodeReady(node));
  }

  /** Runs a command once in a one-off container of a service of `release`, which the node holds already. */
  async runOnce(node: string, release: Release, request: OnceRequest): Promise<OnceResult> {
    return this.onNode((nodes) => nodes.runOnce(node, release, request));
  }

  /** Copies the files of a host-script request to the node and runs its scripts in order. Returns the output lines. */
  async runHostScripts(node: string, req: HostScriptRequest): Promise<string[]> {
    return this.onNode((nodes) => nodes.runHostScripts(node, req));
  }

  /** Writes a file on the node by an atomic rename, with the content on the stdin of the SSH channel. */
  async writeNodeFile(node: string, file: NodeFile): Promise<void> {
    return this.onSession(node, (s) => writeNodeFile(s, node, file));
  }

  /** True when the path exists on the node. */
  async pathExists(node: string, path: string, opts: { sudo?: boolean } = {}): Promise<boolean> {
    return this.onSession(node, (s) => pathExists(s, node, path, opts));
  }

  /** The `sha256:<hex>` of a node file, or null when it is absent. */
  async fileDigest(node: string, path: string, opts: { sudo?: boolean } = {}): Promise<string | null> {
    return this.onSession(node, (s) => fileDigest(s, node, path, opts));
  }

  /** Runs `fn` over one SSH session to `node`, and closes it after. */
  private onSession<T>(node: string, fn: (session: SshSession) => Promise<T>): Promise<T> {
    const hosts = this.settings.nodes.map((n) => ({ name: n.name, host: n.host, port: n.port, user: n.user ?? this.user }));
    return withNodeSession(this.ssh, hosts, this.settings.target, node, fn);
  }

  /** Logs the node in to a registry for pulls, or with `check` says whether it needs a login. */
  async registryLogin(node: string, login: RegistryLogin, check: boolean): Promise<'unchanged' | 'login'> {
    return this.onNode((nodes) => nodes.registryLogin(node, login, check));
  }

  /** Runs `fn` over the nodes of a target with no services needed, and closes the sessions after it. */
  private async onNode<T>(fn: (nodes: ComposeNodes) => Promise<T>): Promise<T> {
    if (this.settings.nodes.length === 0) {
      throw new LaunchwrightError('deploy.target.config', `${this.settings.target}: no nodes. Name hosts or pools in deploy/targets.toml.`, { context: { target: this.settings.target, key: 'nodes' } });
    }
    const nodes = new ComposeNodes(this.settings, this.ssh, this.user);
    try {
      return await fn(nodes);
    } finally {
      await nodes.close();
    }
  }
}
