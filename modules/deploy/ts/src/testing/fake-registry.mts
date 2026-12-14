import { messageOf } from '@launchwrighthq/kernel';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sameDigest } from '../services/digest.mts';
import type { ProcessCall, ProcessResult, ProcessRunner } from '../services/process-runner.mts';
import { type BuildRequest, type ImageLookup, INSPECT_FORMAT, type Registry, REGISTRY_HOSTS, type RegistryOpener, registryLogin } from '../services/registry.mts';

const digestOf = (text: string): string => `sha256:${createHash('sha256').update(text).digest('hex')}`;

/**
 * A registry in memory. `images` holds each tag (`repo:tag`) with its digest and platforms.
 * `calls` holds `lookup <ref>`, `build <ref>` and `copy <source> <target>` in order.
 */
export class FakeRegistry implements Registry {
  readonly images = new Map<string, ImageLookup>();
  readonly calls: string[] = [];
  /** Each build request, in order. */
  readonly builds: BuildRequest[] = [];
  /** Each opened session: the registry kind and the user of its login. */
  readonly sessions: Array<{ kind: string; user: string; closed: boolean }> = [];
  /** A copy names this digest instead of the source digest: a registry that changed the manifest. */
  copyDigest?: string;
  /** A build of a ref that holds this text fails. */
  failBuild?: string;

  /** Puts tag `ref` in the registry, as a push from elsewhere would. */
  seed(ref: string, digest: string, platforms: string[] = ['linux/amd64']): void {
    this.images.set(ref, { digest, platforms });
  }

  async lookup(ref: string): Promise<ImageLookup | null> {
    this.calls.push(`lookup ${ref}`);
    const found = this.images.get(ref);
    return found ? { digest: found.digest, platforms: [...found.platforms] } : null;
  }

  async build(req: BuildRequest, onLine: (line: string) => void): Promise<string> {
    this.calls.push(`build ${req.ref}`);
    this.builds.push(req);
    if (this.failBuild !== undefined && req.ref.includes(this.failBuild)) throw new Error(`fake registry: the build of ${req.ref} failed`);
    const digest = digestOf(`${req.ref} ${JSON.stringify(req.buildArgs)}`);
    onLine(`pushed ${req.ref}`);
    this.images.set(req.ref, { digest, platforms: [...req.platforms] });
    return digest;
  }

  async copy(source: string, target: string): Promise<string> {
    this.calls.push(`copy ${source} ${target}`);
    const digest = this.copyDigest ?? (source.split('@')[1] as string);
    const from = [...this.images.values()].find((i) => sameDigest(i.digest, source.split('@')[1]));
    this.images.set(target, { digest, platforms: from?.platforms ?? ['linux/amd64'] });
    return digest;
  }

  /**
   * Sessions on this registry. Each takes the login of `env`. Its work folder is a path that no
   * file system holds: a fake git writes no archive there.
   */
  opener(): RegistryOpener {
    return async (kind, env) => {
      const login = registryLogin(kind, env);
      const session = { kind, user: login.user, closed: false };
      this.sessions.push(session);
      return {
        registry: this,
        dir: `/fake-registry/session-${this.sessions.length}`,
        close: async () => {
          session.closed = true;
        },
      };
    };
  }
}

/** One call that `FakeDocker` got. */
export interface DockerCall {
  command: string;
  args: string[];
  /** `DOCKER_CONFIG` of the call, or undefined. */
  dockerConfig: string | undefined;
  stdin: string | undefined;
}

/**
 * The docker CLI over a `FakeRegistry`. Like docker, it keeps logins in `config.json` of
 * `DOCKER_CONFIG`, else of `$HOME/.docker`, and a push or a lookup needs a login to the host.
 * `credentials` are the user and password per host that a login accepts. `pushes` names the
 * user of each push. `tar` makes the target folder and nothing else.
 */
export class FakeDocker {
  readonly calls: DockerCall[] = [];
  readonly pushes: Array<{ ref: string; user: string }> = [];

  constructor(
    readonly registry: FakeRegistry,
    readonly credentials: Record<string, { user: string; password: string }>,
  ) {}

  private configDir(env: Readonly<Record<string, string>>): string {
    return env.DOCKER_CONFIG ?? join(env.HOME ?? '/nonexistent', '.docker');
  }

  private async auths(env: Readonly<Record<string, string>>): Promise<Record<string, { auth: string }>> {
    try {
      return (JSON.parse(await readFile(join(this.configDir(env), 'config.json'), 'utf8')) as { auths?: Record<string, { auth: string }> }).auths ?? {};
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw err;
    }
  }

  /** The user that the config of `env` holds for the host of `ref`, or null. */
  private async userFor(env: Readonly<Record<string, string>>, ref: string): Promise<string | null> {
    const host = ref.split('/')[0] as string;
    const auth = (await this.auths(env))[host]?.auth;
    return auth === undefined ? null : (Buffer.from(auth, 'base64').toString('utf8').split(':')[0] as string);
  }

  /** The process runner to pass to `dockerRegistry`. */
  readonly run: ProcessRunner = (call, line) => this.answer(call, line ?? (() => undefined));

  private async answer(opts: ProcessCall, line: (text: string) => void): Promise<ProcessResult> {
    const { command, args } = opts;
    this.calls.push({ command, args: [...args], dockerConfig: opts.env.DOCKER_CONFIG, stdin: opts.stdin });
    const ok = (stdout = ''): ProcessResult => ({ code: 0, stdout, stderr: '' });
    const fail = (stderr: string): ProcessResult => ({ code: 1, stdout: '', stderr });
    if (command === 'tar') {
      await mkdir(args[args.indexOf('-C') + 1] as string, { recursive: true });
      return ok();
    }
    if (command !== 'docker') return { code: 127, stdout: '', stderr: `fake docker: no command ${command}` };
    const a = [...args];
    if (a[0] === 'login') return this.login(a, opts);
    if (a[0] !== 'buildx') return fail(`fake docker: no answer for ${a.join(' ')}`);
    const ref = a[1] === 'imagetools' ? (a[2] === 'inspect' ? (a[3] as string) : (a[a.length - 1] as string)) : (a[a.indexOf('--tag') + 1] as string);
    const user = await this.userFor(opts.env, ref);
    if (user === null) return fail(`ERROR: unauthorized: no login to ${ref.split('/')[0]}`);
    if (a[1] === 'imagetools' && a[2] === 'inspect') return this.inspect(ref, a);
    if (a[1] === 'imagetools' && a[2] === 'create') {
      const target = a[a.indexOf('--tag') + 1] as string;
      await this.registry.copy(ref, target);
      this.pushes.push({ ref: target, user });
      return ok();
    }
    if (a[1] === 'build') return this.build(a, ref, user, line);
    return fail(`fake docker: no answer for ${a.join(' ')}`);
  }

  private async login(a: string[], opts: ProcessCall): Promise<ProcessResult> {
    const host = a[1] as string;
    const user = a[a.indexOf('--username') + 1] as string;
    const want = this.credentials[host];
    if (!a.includes('--password-stdin') || want === undefined || want.user !== user || want.password !== opts.stdin) return { code: 1, stdout: '', stderr: 'Error response from daemon: unauthorized: incorrect username or password' };
    const dir = this.configDir(opts.env);
    await mkdir(dir, { recursive: true });
    const auths = { ...(await this.auths(opts.env)), [host]: { auth: Buffer.from(`${user}:${opts.stdin}`).toString('base64') } };
    await writeFile(join(dir, 'config.json'), JSON.stringify({ auths }));
    return { code: 0, stdout: 'Login Succeeded\n', stderr: '' };
  }

  private async inspect(ref: string, a: string[]): Promise<ProcessResult> {
    if (a[a.indexOf('--format') + 1] !== INSPECT_FORMAT) return { code: 1, stdout: '', stderr: 'fake docker: unknown format' };
    const found = await this.registry.lookup(ref);
    if (found === null) return { code: 1, stdout: '', stderr: `ERROR: ${ref}: not found` };
    const manifests = found.platforms.map((p) => {
      const [os, architecture] = p.split('/');
      return { digest: digestOf(`${found.digest} ${p}`), platform: { os, architecture } };
    });
    return { code: 0, stdout: JSON.stringify({ manifest: { digest: found.digest, manifests }, image: {} }), stderr: '' };
  }

  private async build(a: string[], ref: string, user: string, line: (text: string) => void): Promise<ProcessResult> {
    const buildArgs = Object.fromEntries(a.flatMap((v, i) => (a[i - 1] === '--build-arg' ? [v.split(/=(.*)/s).slice(0, 2) as [string, string]] : [])));
    const named = Object.fromEntries(a.flatMap((v, i) => (a[i - 1] === '--build-context' ? [v.split(/=(.*)/s).slice(0, 2) as [string, string]] : [])));
    const platforms = (a[a.indexOf('--platform') + 1] as string).split(',');
    let digest: string;
    try {
      digest = await this.registry.build({ ref, archive: '', dockerfile: a[a.indexOf('--file') + 1] as string, ...(Object.keys(named).length > 0 ? { contexts: named } : {}), platforms, buildArgs }, line);
    } catch (err) {
      return { code: 1, stdout: '', stderr: `ERROR: ${messageOf(err)}` };
    }
    this.pushes.push({ ref, user });
    await writeFile(a[a.indexOf('--metadata-file') + 1] as string, JSON.stringify({ 'containerimage.digest': digest }));
    return { code: 0, stdout: '', stderr: '' };
  }
}

/** The login hosts of a `FakeDocker` that accepts the ghcr login `user` and `token`. */
export function ghcrCredentials(user: string, token: string): Record<string, { user: string; password: string }> {
  return { [REGISTRY_HOSTS.ghcr]: { user, password: token } };
}
