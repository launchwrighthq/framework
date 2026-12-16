import { posix } from 'node:path';
import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { shq } from '@launchwrighthq/kernel/text';
import { checkPaths, ENV_FILE, envFileText, scrub } from '../../services/bundle.mts';
import { MANIFEST } from '../../services/files.mts';
import { type PeerExecResult, type PeerRemoteUmask, type PeerSshClient, type PeerSshHost, type PeerSshSession, requireDeployPeer } from '../../services/peers.mts';
import { type ApplyResult, type StackBundle, type StackTarget, TARGET_SPEC_VERSION } from './contract.mts';

/**
 * The `compose-ssh` stack target config. The SSH keys (`privateKey`, `passphrase`, `hostKeys`,
 * `acceptUnknownHostKeys`, `readyTimeoutMs`, `connectAttempts`, `connectRetryMs`) sit in the same
 * driver config. The `deploy` module's `sshCredentials` schema is their one check: the provider
 * parses the driver config with it when it builds the target at boot. This schema only accepts
 * the key names.
 */
export const composeSshTargetConfig = z.strictObject({
  privateKey: z.unknown().optional(),
  passphrase: z.unknown().optional(),
  hostKeys: z.unknown().optional(),
  acceptUnknownHostKeys: z.unknown().optional(),
  readyTimeoutMs: z.unknown().optional(),
  connectAttempts: z.unknown().optional(),
  connectRetryMs: z.unknown().optional(),
  /** The SSH host, for example a tailnet name such as `ops-1.tail1234.ts.net`. */
  host: z.string().min(1),
  port: z.number().int().positive().default(22),
  /** The login user. */
  user: z.string().min(1).default('deploy'),
  /** The absolute stack folder on the host. */
  dir: z.string().refine((d) => posix.isAbsolute(d) && posix.normalize(d) === d && d !== '/', 'an absolute path such as /opt/monitoring').default('/opt/monitoring'),
  /** true: run `docker compose up -d` after the files are in place. */
  start: z.boolean().default(true),
  /** The compose command on the host. */
  compose: z.array(z.string().min(1)).min(1).default(['docker', 'compose']),
});
export type ComposeSshTargetConfig = z.infer<typeof composeSshTargetConfig>;

/**
 * Runs the stack on a remote box over SSH, through the `deploy` module's SSH client. It uploads
 * each file through stdin (mode 0644), writes the env to `<dir>/.env` at mode 0600, removes the
 * files that the previous apply listed in `.lw-files` and this one does not, and runs
 * `docker compose --project-name <project> up -d --remove-orphans` in `dir`. No command line
 * holds a file content or a secret value.
 */
export class ComposeSshStackTarget extends BaseDriver implements StackTarget {
  private readonly cfg: ComposeSshTargetConfig;
  private readonly ssh: PeerSshClient;

  constructor(cfg: Record<string, unknown>, opts: { ssh: PeerSshClient }) {
    const parsed = composeSshTargetConfig.parse(cfg);
    super('compose-ssh', TARGET_SPEC_VERSION, parsed.start ? ['start'] : []);
    this.cfg = parsed;
    this.ssh = opts.ssh;
  }

  private get location(): string {
    return `${this.cfg.host}:${this.cfg.dir}`;
  }

  private path(rel: string): string {
    return posix.join(this.cfg.dir, rel);
  }

  async apply(bundle: StackBundle): Promise<ApplyResult> {
    const paths = checkPaths(bundle.files);
    const envText = envFileText(bundle.env);
    const host: PeerSshHost = { name: this.cfg.host, host: this.cfg.host, port: this.cfg.port, user: this.cfg.user };
    const session = await this.ssh.connect(host);
    try {
      const folders = [...new Set([this.cfg.dir, ...paths.map((p) => posix.dirname(this.path(p)))])];
      await this.run(session, `mkdir -p ${folders.map(shq).join(' ')}`, 'mkdir', bundle.env);
      const before = await this.manifest(session);
      for (const p of paths) await this.write(session, this.path(p), bundle.files[p] as string, '022', bundle.env);
      if (envText !== '') await this.write(session, this.path(ENV_FILE), envText, '077', bundle.env);
      const keep = new Set(paths);
      const gone = before.filter((p) => !keep.has(p));
      checkPaths(Object.fromEntries(gone.map((p) => [p, ''])));
      if (gone.length > 0) await this.run(session, `rm -f ${gone.map((p) => shq(this.path(p))).join(' ')}`, 'rm', bundle.env);
      await this.write(session, this.path(MANIFEST), `${paths.join('\n')}\n`, '022', bundle.env);
      if (!this.supports('start')) {
        return { target: this.name, location: this.location, files: paths, started: false, detail: `${paths.length} files written; start the stack with docker compose up -d in ${this.location}` };
      }
      const compose = this.cfg.compose.map(shq).join(' ');
      await this.run(session, `cd ${shq(this.cfg.dir)} && ${compose} --project-name ${shq(bundle.project)} up -d --remove-orphans`, 'docker compose up', bundle.env, 'monitoring.target.start');
      return { target: this.name, location: this.location, files: paths, started: true, detail: `${paths.length} files written, stack started` };
    } finally {
      await session.close();
    }
  }

  /** The paths that the previous apply wrote, from `<dir>/.lw-files`. No file gives an empty list. */
  private async manifest(session: PeerSshSession): Promise<string[]> {
    const file = this.path(MANIFEST);
    const r = await session.exec(`if [ -e ${shq(file)} ]; then cat ${shq(file)}; fi`);
    this.check(r, 'read the file list', {});
    return r.stdout.split('\n').filter((l) => l !== '');
  }

  /** Writes a file through the `deploy` `writeRemote`. A failure becomes `monitoring.target.write` with a scrubbed message. */
  private async write(session: PeerSshSession, path: string, content: string, umask: PeerRemoteUmask, env: Record<string, string>): Promise<void> {
    const deploy = await requireDeployPeer();
    try {
      await deploy.writeRemote(session, path, content, this.location, umask);
    } catch (cause) {
      if (!(cause instanceof LaunchwrightError) || cause.code !== 'deploy.ssh.write') throw cause;
      throw new LaunchwrightError('monitoring.target.write', scrub(cause.message, env), { cause, context: { host: this.cfg.host, dir: this.cfg.dir, path } });
    }
  }

  private async run(session: PeerSshSession, command: string, what: string, env: Record<string, string>, code = 'monitoring.target.ssh'): Promise<void> {
    const r = await session.exec(command);
    this.check(r, what, env, code);
  }

  private check(r: PeerExecResult, what: string, env: Record<string, string>, code = 'monitoring.target.ssh'): void {
    if (r.code === 0) return;
    const tail = scrub(r.stderr.trim().split('\n').slice(-5).join('\n'), env);
    throw new LaunchwrightError(code, `${this.location}: ${what} failed with exit code ${r.code}: ${tail}`, { context: { host: this.cfg.host, dir: this.cfg.dir, code: r.code } });
  }
}
