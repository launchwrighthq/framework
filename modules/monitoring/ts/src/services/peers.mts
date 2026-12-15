// The optional peer `deploy` of monitoring. It loads through `optionalPeer` with a variable
// specifier, and the interfaces list only the members that the `compose-ssh` target and the
// provider use, so a project without `deploy` type-checks the monitoring sources.
// `tests/unit/services/peers.test.mts` assigns the real module.
import { LaunchwrightError, optionalPeer } from '@launchwrighthq/kernel';

const DEPLOY_PEER = '@launchwrighthq/deploy';

/** One host of an SSH connection, in the shape of `SshHost` of `deploy`. */
export interface PeerSshHost {
  name: string;
  host: string;
  port: number;
  user: string;
}

/** The result of one remote command, in the shape of `ExecResult` of `deploy`. */
export interface PeerExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** One open connection, in the shape of `SshSession` of `deploy`. `stdin` is sent and closed. */
export interface PeerSshSession {
  exec(command: string, opts?: { stdin?: string }): Promise<PeerExecResult>;
  close(): Promise<void>;
}

/** Opens SSH sessions, in the shape of `SshClient` of `deploy`. */
export interface PeerSshClient {
  connect(host: PeerSshHost): Promise<PeerSshSession>;
}

/** The umask of a remote write: `077` gives mode 0600, `022` gives mode 0644. */
export type PeerRemoteUmask = '077' | '022';

/** The parsed SSH keys of a driver config, in the shape of `SshCredentials` of `deploy`. */
export interface PeerSshCredentials {
  user: string;
  privateKey: string;
  passphrase?: string | undefined;
  hostKeys: Record<string, string>;
  acceptUnknownHostKeys: boolean;
  readyTimeoutMs: number;
  connectAttempts: number;
  connectRetryMs: number;
}

/** The members of `@launchwrighthq/deploy` that monitoring uses. */
export interface DeployPeer {
  readonly Ssh2Client: new (cfg: PeerSshCredentials) => PeerSshClient;
  readonly sshCredentials: { parse(cfg: unknown): PeerSshCredentials };
  /** Writes a file on the host through stdin. Throws `deploy.ssh.write`. */
  writeRemote(session: PeerSshSession, path: string, content: string, node: string, umask?: PeerRemoteUmask): Promise<void>;
}

/** `@launchwrighthq/deploy`, or undefined when it is not installed. */
export function deployPeer(): Promise<DeployPeer | undefined> {
  return optionalPeer<DeployPeer>(DEPLOY_PEER, () => import(/* @vite-ignore */ DEPLOY_PEER));
}

/** `@launchwrighthq/deploy`. Throws `monitoring.target.deploy` when it is not installed. */
export async function requireDeployPeer(): Promise<DeployPeer> {
  const deploy = await deployPeer();
  if (deploy === undefined) {
    throw new LaunchwrightError('monitoring.target.deploy', 'The compose-ssh target needs the deploy module: install @launchwrighthq/deploy', { context: { driver: 'compose-ssh' } });
  }
  return deploy;
}
