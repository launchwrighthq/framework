// The image registry of a deploy run: a login in a temporary docker config, lookup, build and tag copy.
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { failureLine, type ProcessRunner, spawnProcess } from './process-runner.mts';

export const REGISTRY_KINDS = ['ghcr', 'docr'] as const;
export type RegistryKind = (typeof REGISTRY_KINDS)[number];

/** The operator keys of each registry kind. */
export const REGISTRY_KEYS: Readonly<Record<RegistryKind, readonly string[]>> = {
  ghcr: ['GHCR_USER', 'GHCR_TOKEN'],
  docr: ['DIGITALOCEAN_TOKEN'],
};

export const REGISTRY_HOSTS: Readonly<Record<RegistryKind, string>> = {
  ghcr: 'ghcr.io',
  docr: 'registry.digitalocean.com',
};

/** The user name of a docr login. The registry checks the token only. */
const DOCR_USER = 'lw-deploy';

/** What the registry holds for a tag: the digest the tag names, and each platform of its image. */
export interface ImageLookup {
  digest: string;
  platforms: string[];
}

export interface BuildRequest {
  /** `repo:tag` to push. */
  ref: string;
  /** A tar file of `git archive` of the deploy commit: the build context. */
  archive: string;
  /** The Dockerfile path inside the archive. */
  dockerfile: string;
  /** The build context: a folder of the archive. Default: the archive root. */
  context?: string;
  /** Named build contexts: name to a folder of the archive. Each one is `--build-context <name>=<folder>`, for `COPY --from=<name>`. */
  contexts?: Readonly<Record<string, string>>;
  platforms: readonly string[];
  buildArgs: Readonly<Record<string, string>>;
}

export interface Registry {
  /** The tag `ref`, or null when the registry lacks it. */
  lookup(ref: string): Promise<ImageLookup | null>;
  /** Builds and pushes `ref`, and returns the digest of the push. */
  build(req: BuildRequest, onLine: (line: string) => void): Promise<string>;
  /** Points tag `target` (`repo:tag`) at `source` (`repo@digest`), and returns the digest the tag then names. */
  copy(source: string, target: string): Promise<string>;
}

/** A registry with a login. `dir` is a work folder; close() deletes it and the login. */
export interface RegistrySession {
  registry: Registry;
  dir: string;
  close(): Promise<void>;
}

/** Logs in to a registry of `kind` with the keys of `env`. */
export type RegistryOpener = (kind: RegistryKind, env: Readonly<Record<string, string>>) => Promise<RegistrySession>;

/** The login of `kind` from `env`. Throws `deploy.registry.keys` that names each missing key. */
export function registryLogin(kind: RegistryKind, env: Readonly<Record<string, string>>): { host: string; user: string; password: string } {
  const missing = REGISTRY_KEYS[kind].filter((k) => (env[k] ?? '') === '');
  if (missing.length > 0) throw new LaunchwrightError('deploy.registry.keys', `the ${kind} login needs ${missing.join(', ')}`, { context: { registry: kind, keys: missing } });
  if (kind === 'ghcr') return { host: REGISTRY_HOSTS.ghcr, user: env.GHCR_USER as string, password: env.GHCR_TOKEN as string };
  return { host: REGISTRY_HOSTS.docr, user: DOCR_USER, password: env.DIGITALOCEAN_TOKEN as string };
}

function platformOf(p: { os?: string; architecture?: string; variant?: string } | undefined): string | null {
  if (!p?.os || !p.architecture || p.os === 'unknown') return null;
  return [p.os, p.architecture, ...(p.variant ? [p.variant] : [])].join('/');
}

/** The lookup of the output of `imagetools inspect` with the format of `INSPECT_FORMAT`. */
export function parseInspect(text: string, ref: string): ImageLookup {
  let raw: { manifest?: { digest?: string; manifests?: Array<{ platform?: { os?: string; architecture?: string; variant?: string } }> }; image?: { os?: string; architecture?: string; variant?: string } };
  try {
    raw = JSON.parse(text);
  } catch (cause) {
    throw new LaunchwrightError('deploy.registry.lookup', `cannot read the manifest of ${ref}`, { cause, context: { ref } });
  }
  const digest = raw.manifest?.digest;
  if (digest === undefined) throw new LaunchwrightError('deploy.registry.lookup', `the manifest of ${ref} names no digest`, { context: { ref } });
  const list = raw.manifest?.manifests;
  const platforms = list ? list.map((m) => platformOf(m.platform)) : [platformOf(raw.image)];
  return { digest, platforms: platforms.filter((p): p is string => p !== null) };
}

/** The `--format` of `docker buildx imagetools inspect`: the manifest and the image config. */
export const INSPECT_FORMAT = '{"manifest":{{json .Manifest}},"image":{{json .Image}}}';

const NOT_FOUND = /not found|manifest unknown|name unknown|404/i;

/** The registry through the docker CLI. Each call gets `env` with `DOCKER_CONFIG` of the session. */
class DockerCliRegistry implements Registry {
  constructor(
    private readonly runner: ProcessRunner,
    private readonly env: Readonly<Record<string, string>>,
    private readonly dir: string,
  ) {}

  private async docker(args: string[], code: string, what: string, onLine?: (line: string) => void): Promise<string> {
    const r = await this.runner({ command: 'docker', args, cwd: this.dir, env: this.env }, onLine);
    if (r.code !== 0) throw new LaunchwrightError(code, `${what}: ${failureLine(r)}`, { context: { exit: r.code } });
    return r.stdout;
  }

  async lookup(ref: string): Promise<ImageLookup | null> {
    const r = await this.runner({ command: 'docker', args: ['buildx', 'imagetools', 'inspect', ref, '--format', INSPECT_FORMAT], cwd: this.dir, env: this.env });
    if (r.code !== 0) {
      if (NOT_FOUND.test(r.stderr)) return null;
      throw new LaunchwrightError('deploy.registry.lookup', `cannot look up ${ref}: ${failureLine(r)}`, { context: { ref } });
    }
    return parseInspect(r.stdout, ref);
  }

  async build(req: BuildRequest, onLine: (line: string) => void): Promise<string> {
    const name = req.ref.replace(/[^a-zA-Z0-9]+/g, '-');
    const root = join(this.dir, 'context', name);
    const metadata = join(this.dir, `${name}.metadata.json`);
    await mkdir(root, { recursive: true });
    const tar = await this.runner({ command: 'tar', args: ['-xf', req.archive, '-C', root], cwd: this.dir, env: this.env });
    if (tar.code !== 0) throw new LaunchwrightError('deploy.images.archive', `cannot unpack the source of ${req.ref}: ${failureLine(tar)}`, { context: { ref: req.ref } });
    const args = ['buildx', 'build', '--push', '--provenance=false', '--platform', req.platforms.join(','), '--file', join(root, req.dockerfile), '--tag', req.ref, '--metadata-file', metadata];
    for (const [k, v] of Object.entries(req.buildArgs)) args.push('--build-arg', `${k}=${v}`);
    for (const [k, folder] of Object.entries(req.contexts ?? {})) args.push('--build-context', `${k}=${join(root, folder)}`);
    await this.docker([...args, join(root, req.context ?? '.')], 'deploy.images.build', `cannot build ${req.ref}`, onLine);
    let digest: unknown;
    try {
      digest = (JSON.parse(await readFile(metadata, 'utf8')) as Record<string, unknown>)['containerimage.digest'];
    } catch (cause) {
      throw new LaunchwrightError('deploy.images.metadata', `cannot read the build metadata of ${req.ref}`, { cause, context: { ref: req.ref } });
    }
    if (typeof digest !== 'string') throw new LaunchwrightError('deploy.images.metadata', `the build metadata of ${req.ref} names no digest`, { context: { ref: req.ref } });
    return digest;
  }

  async copy(source: string, target: string): Promise<string> {
    // --prefer-index=false copies a single manifest as it is; the default wraps it in a new index with another digest.
    await this.docker(['buildx', 'imagetools', 'create', '--prefer-index=false', '--tag', target, source], 'deploy.registry.copy', `cannot copy ${source} to ${target}`);
    const after = await this.lookup(target);
    if (after === null) throw new LaunchwrightError('deploy.registry.copy', `the registry lacks ${target} after the copy`, { context: { target } });
    return after.digest;
  }
}

/**
 * A registry through the docker CLI. Each session logs in with the password on stdin, in a new
 * `DOCKER_CONFIG` folder, so `~/.docker` is never read or written. close() deletes the folder.
 */
export function dockerRegistry(opts: { runner?: ProcessRunner; tmpRoot?: string } = {}): RegistryOpener {
  const runner = opts.runner ?? spawnProcess;
  return async (kind, env) => {
    const login = registryLogin(kind, env);
    const dir = await mkdtemp(join(opts.tmpRoot ?? tmpdir(), 'lw-deploy-registry-'));
    const close = (): Promise<void> => rm(dir, { recursive: true, force: true });
    try {
      const config = join(dir, 'docker');
      await mkdir(config, { mode: 0o700 });
      const childEnv = { ...env, DOCKER_CONFIG: config };
      const r = await runner({ command: 'docker', args: ['login', login.host, '--username', login.user, '--password-stdin'], cwd: dir, env: childEnv, stdin: login.password });
      if (r.code !== 0) throw new LaunchwrightError('deploy.registry.login', `the login to ${login.host} failed: ${failureLine(r)}`, { context: { registry: kind, host: login.host } });
      return { registry: new DockerCliRegistry(runner, childEnv, dir), dir, close };
    } catch (err) {
      await close();
      throw err;
    }
  };
}

/** Runs `fn` in a registry session, and closes the session also after a failure. */
export async function withRegistry<T>(open: RegistryOpener, kind: RegistryKind, env: Readonly<Record<string, string>>, fn: (s: RegistrySession) => Promise<T>): Promise<T> {
  const session = await open(kind, env);
  try {
    return await fn(session);
  } finally {
    await session.close();
  }
}
