import { createHash } from 'node:crypto';
import { LaunchwrightError, safeEqual, systemClock, z } from '@launchwrighthq/kernel';
import { shq } from '@launchwrighthq/kernel/text';
import { Client } from 'ssh2';

/** One host to reach over SSH. A tailnet host is a plain SSH host with its tailnet name. */
export interface SshHost {
  name: string;
  host: string;
  port: number;
  user: string;
}

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** The options of one command. `stdin` is sent and closed. `onOutput` gets each chunk of output as it arrives. */
export interface ExecOptions {
  stdin?: string;
  onOutput?(text: string, stream: 'stdout' | 'stderr'): void;
}

/** One open connection. exec() runs one shell command. */
export interface SshSession {
  exec(command: string, opts?: ExecOptions): Promise<ExecResult>;
  close(): Promise<void>;
}

/** Opens SSH sessions. The `compose-ssh` target talks to hosts only through this interface. */
export interface SshClient {
  connect(host: SshHost): Promise<SshSession>;
}

/** The SSH keys of the `compose-ssh` driver config. */
export const sshCredentials = z.object({
  /** The login user when a node names none. */
  user: z.string().min(1).default('deploy'),
  /** The private key in OpenSSH or PEM form. */
  privateKey: z.string().min(1),
  passphrase: z.string().min(1).optional(),
  /** Host key fingerprints (`SHA256:...`, as `ssh-keygen -lf` prints them), by node name or host. */
  hostKeys: z.record(z.string(), z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/)).default({}),
  /** Accept a host with no entry in `hostKeys`. Off by default. */
  acceptUnknownHostKeys: z.boolean().default(false),
  readyTimeoutMs: z.number().int().positive().default(20_000),
  /**
   * Connection tries while the host refuses the connection (ECONNREFUSED), `connectRetryMs` apart.
   * A host that rate-limits SSH, such as `ufw limit` (6 connections in 30 s), refuses a burst.
   */
  connectAttempts: z.number().int().positive().default(6),
  connectRetryMs: z.number().int().nonnegative().default(10_000),
});
export type SshCredentials = z.infer<typeof sshCredentials>;

/** The OpenSSH SHA256 fingerprint of a raw host key. */
export function fingerprintOf(key: Buffer): string {
  return `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;
}

/** The single-quoted shell form of a value. The kernel helper, kept under its public name. */
export { shq };

/** The `umask` of a remote write: `077` gives mode 0600, `022` gives mode 0644. */
export type RemoteUmask = '077' | '022';

/**
 * Writes a file on the host through stdin, so the content never sits in a command line. The file
 * gets its mode from `umask` (default `077`, mode 0600) first, then moves into place. Throws
 * `deploy.ssh.write` that names the path only.
 */
export async function writeRemote(session: SshSession, path: string, content: string, node: string, umask: RemoteUmask = '077'): Promise<void> {
  const tmp = `${path}.lw-tmp`;
  const r = await session.exec(`umask ${umask} && cat > ${shq(tmp)} && mv -f ${shq(tmp)} ${shq(path)}`, { stdin: content });
  if (r.code !== 0) {
    throw new LaunchwrightError('deploy.ssh.write', `${node}: cannot write ${path} (exit ${r.code}): ${lastLines(r.stderr)}`, { context: { node, path, code: r.code } });
  }
}

/**
 * A session whose commands run as root: each one goes to `sudo -n bash -c` as one quoted word, so
 * pipes, `cd` and redirects inside it run as root too. stdin passes through.
 */
export function rootSession(session: SshSession): SshSession {
  return {
    exec: (command, opts) => session.exec(`sudo -n bash -c ${shq(command)}`, opts),
    close: () => session.close(),
  };
}

/** The last lines of a command's stderr, for an error message. */
export function lastLines(text: string, n = 5): string {
  return text.trim().split('\n').slice(-n).join(' | ');
}

/**
 * The real SSH client, on `ssh2`. It checks each host key against `hostKeys` with a constant-time
 * compare, and refuses a host with no entry unless `acceptUnknownHostKeys` is true. Errors:
 * `deploy.ssh.host-key`, `deploy.ssh.connect`, `deploy.ssh.exec`. No message holds the key.
 */
export class Ssh2Client implements SshClient {
  constructor(
    private readonly cfg: SshCredentials,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => systemClock.sleep(ms),
  ) {}

  /** Opens a session. A refused connection is tried again, up to `connectAttempts` times. */
  async connect(host: SshHost): Promise<SshSession> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.open(host);
      } catch (err) {
        if (attempt >= this.cfg.connectAttempts || !isRefused(err)) throw err;
        await this.sleep(this.cfg.connectRetryMs);
      }
    }
  }

  private open(host: SshHost): Promise<SshSession> {
    let refused: string | undefined;
    const verify = (key: Buffer): boolean => {
      const got = fingerprintOf(key);
      const want = this.cfg.hostKeys[host.name] ?? this.cfg.hostKeys[host.host];
      if (want === undefined) {
        if (this.cfg.acceptUnknownHostKeys) return true;
        refused = `${host.name}: host key ${got} is not in hostKeys (add it, or set acceptUnknownHostKeys)`;
        return false;
      }
      if (safeEqual(got, want)) return true;
      refused = `${host.name}: host key ${got} does not match hostKeys`;
      return false;
    };
    return new Promise((resolve, reject) => {
      const client = new Client();
      client
        .on('ready', () => resolve(session(client, host.name)))
        .on('error', (cause) => {
          if (refused) reject(new LaunchwrightError('deploy.ssh.host-key', refused, { cause, context: { node: host.name, host: host.host } }));
          else reject(new LaunchwrightError('deploy.ssh.connect', `${host.name}: SSH to ${host.host}:${host.port} failed: ${cause.message}`, { cause, context: { node: host.name, host: host.host } }));
        })
        .connect({
          host: host.host,
          port: host.port,
          username: host.user,
          privateKey: this.cfg.privateKey,
          ...(this.cfg.passphrase ? { passphrase: this.cfg.passphrase } : {}),
          readyTimeout: this.cfg.readyTimeoutMs,
          hostVerifier: verify,
        });
    });
  }
}

/** True for `deploy.ssh.connect` whose cause is ECONNREFUSED: nothing accepted the TCP connection. */
function isRefused(err: unknown): boolean {
  if (!(err instanceof LaunchwrightError) || err.code !== 'deploy.ssh.connect') return false;
  return (err.cause as NodeJS.ErrnoException | undefined)?.code === 'ECONNREFUSED';
}

function session(client: Client, node: string): SshSession {
  return {
    exec(command, opts = {}) {
      return new Promise((resolve, reject) => {
        client.exec(command, (err, stream) => {
          if (err) {
            reject(new LaunchwrightError('deploy.ssh.exec', `${node}: cannot start a command: ${err.message}`, { cause: err, context: { node } }));
            return;
          }
          let stdout = '';
          let stderr = '';
          stream.on('data', (d: Buffer) => {
            const text = d.toString('utf8');
            stdout += text;
            opts.onOutput?.(text, 'stdout');
          });
          stream.stderr.on('data', (d: Buffer) => {
            const text = d.toString('utf8');
            stderr += text;
            opts.onOutput?.(text, 'stderr');
          });
          stream.on('close', (code: number | null) => resolve({ code: code ?? 255, stdout, stderr }));
          stream.end(opts.stdin ?? undefined);
        });
      });
    },
    close() {
      return new Promise((resolve) => {
        client.once('close', () => resolve());
        client.end();
      });
    },
  };
}
