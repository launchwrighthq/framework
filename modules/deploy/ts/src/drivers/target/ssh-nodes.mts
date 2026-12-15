import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { composeNode } from '../../services/compose.mts';
import { fileDigest, pathExists, withNodeSession, writeNodeFile } from '../../services/node-files.mts';
import { runNodeScripts } from '../../services/node-scripts.mts';
import { lastLines, Ssh2Client, type SshClient, sshCredentials, type SshHost, type SshSession } from '../../services/ssh.mts';
import type { HostScriptRequest, HostScriptRunner } from '../step/host-script.mts';
import {
  type ApplyResult,
  type DeployTarget,
  type NodeChecker,
  type NodeFile,
  type NodeFileWriter,
  type NodeStatus,
  type Plan,
  type StacklessTarget,
  TARGET_SPEC_VERSION,
} from './contract.mts';

/** The target settings of `ssh-nodes` from targets.toml: the nodes and nothing of a compose stack. */
const sshNodesSettings = {
  target: z.string().min(1).default('ssh-nodes'),
  project: z.string().min(1).optional(),
  root: z.string().min(1).optional(),
  nodes: z.array(composeNode).default([]),
};

/** The `ssh-nodes` config: the SSH keys of the config section and the nodes. A key of a compose stack, such as `services`, is refused. */
export const sshNodesConfig = z.strictObject({ ...sshCredentials.shape, ...sshNodesSettings });

/** The config of a target that gets its SSH client as an option: the same keys, with `privateKey` optional. */
export const sshNodesGivenClientConfig = z.strictObject({ ...sshCredentials.shape, privateKey: sshCredentials.shape.privateKey.optional(), ...sshNodesSettings });

export interface SshNodesOptions {
  /** The client that opens the sessions. Default: `Ssh2Client` with the keys of the config. */
  ssh?: SshClient;
}

/**
 * Servers that run host scripts and take node files over SSH, with no compose stack: no services,
 * no Caddy and no apps. The release, verify and migrate steps skip such a target, and the prepare
 * step checks SSH and `sudo -n` on each node and installs nothing.
 */
export class SshNodesTarget extends BaseDriver implements DeployTarget, HostScriptRunner, NodeFileWriter, NodeChecker, StacklessTarget {
  readonly stackless = true as const;
  readonly target: string;
  private readonly hosts: SshHost[];
  private readonly ssh: SshClient;

  constructor(cfg: Record<string, unknown>, opts: SshNodesOptions = {}) {
    super('ssh-nodes', TARGET_SPEC_VERSION, []);
    const parsed = opts.ssh === undefined ? sshNodesConfig.parse(cfg) : sshNodesGivenClientConfig.parse(cfg);
    this.target = parsed.target;
    this.hosts = parsed.nodes.map((n) => ({ name: n.name, host: n.host, port: n.port, user: n.user ?? parsed.user }));
    this.ssh = opts.ssh ?? new Ssh2Client(sshCredentials.parse(parsed));
  }

  /** The node names, in the order of the targets file or of the output entries. */
  nodeNames(): string[] {
    return this.hosts.map((h) => h.name);
  }

  private noStack(): LaunchwrightError {
    return new LaunchwrightError('deploy.target.no_stack', `${this.target}: no compose stack. An ssh-nodes target runs host scripts and node files only.`, { context: { target: this.target } });
  }

  async plan(): Promise<Plan> {
    throw this.noStack();
  }

  async apply(): Promise<ApplyResult> {
    throw this.noStack();
  }

  async status(): Promise<NodeStatus[]> {
    throw this.noStack();
  }

  async rollback(): Promise<ApplyResult> {
    throw this.noStack();
  }

  /**
   * Runs a host-script request on the node. `{dir}` is the script folder of the request, and the
   * placeholders of a release (`{release}`, `{compose}`, `{env}`, `{hostEnv}`) are empty: the node
   * has no compose stack.
   */
  async runHostScripts(node: string, req: HostScriptRequest): Promise<string[]> {
    return this.onSession(node, (s) => runNodeScripts(s, node, req, async () => ({ dir: req.dir, release: '', compose: '', env: '', hostEnv: '' })));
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

  /** Opens SSH to the node and runs `sudo -n true`. Throws `deploy.node.check` when sudo asks for a password or fails. */
  async checkNode(node: string): Promise<void> {
    await this.onSession(node, async (s) => {
      const r = await s.exec('sudo -n true');
      if (r.code !== 0) {
        throw new LaunchwrightError('deploy.node.check', `${node}: sudo -n true failed (exit ${r.code}): ${lastLines(r.stderr)}. Give the SSH user sudo without a password.`, { context: { node, code: r.code } });
      }
    });
  }

  private onSession<T>(node: string, fn: (session: SshSession) => Promise<T>): Promise<T> {
    return withNodeSession(this.ssh, this.hosts, this.target, node, fn);
  }
}
