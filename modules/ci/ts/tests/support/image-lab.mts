// A throwaway registry with two empty builders on a real Docker, for the live test of the image
// templates. Every container, builder, network and image carries the name of one lab, and `close`
// removes those only.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { type AddressInfo, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { LaunchwrightError } from '@launchwrighthq/kernel';

const MANIFEST_TYPES = 'application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json';

interface ImageManifest {
  config: { digest: string };
  layers: Array<{ digest: string }>;
}

export interface LayerOf {
  digest: string;
  /** The instruction that made the layer. */
  createdBy: string;
}

/**
 * The Docker socket. A test worker has no DOCKER_HOST, so a rootless Docker is found by its socket
 * when the system socket is absent.
 */
function dockerEnv(): NodeJS.ProcessEnv {
  const rootless = `/run/user/${process.getuid?.() ?? 0}/docker.sock`;
  if (process.env.DOCKER_HOST !== undefined || existsSync('/var/run/docker.sock') || !existsSync(rootless)) return process.env;
  return { ...process.env, DOCKER_HOST: `unix://${rootless}` };
}

/** A free loopback port. A rootless Docker picks a port with no view of the ports in use on the host. */
function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => done(port));
    });
  });
}

/** Runs `docker` and gives stdout and stderr as one text. */
function docker(args: string[]): Promise<string> {
  return new Promise((done, fail) => {
    execFile('docker', args, { env: dockerEnv(), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }, (cause, stdout, stderr) => {
      const text = `${stdout}${stderr}`;
      if (cause === null) done(text);
      else fail(new LaunchwrightError('ci.image-lab', `docker ${args.slice(0, 2).join(' ')} failed:\n${text.slice(-4000)}`, { cause }));
    });
  });
}

/** Writes `files` below a new temp folder and gives the folder. */
export function projectFolder(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'lw-ci-image-'));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}

export class ImageLab {
  readonly name = `lw-ci-image-${randomUUID().slice(0, 8)}`;
  private readonly undo: string[][] = [];
  private port = 0;

  /** The registry as the builders reach it, on the network of the lab. */
  private get registry(): string {
    return `${this.name}-registry:5000`;
  }

  async open(): Promise<void> {
    await this.make(['network', 'create', this.name], ['network', 'rm', this.name]);
    this.port = await freePort();
    await this.make(['run', '-d', '--name', `${this.name}-registry`, '--network', this.name, '-p', `127.0.0.1:${this.port}:5000`, 'registry:2'], ['rm', '-f', '-v', `${this.name}-registry`]);
    const config = join(projectFolder({ 'buildkitd.toml': `[registry."${this.registry}"]\n  http = true\n  insecure = true\n` }), 'buildkitd.toml');
    for (const builder of ['first', 'second']) {
      const name = `${this.name}-${builder}`;
      await this.make(['buildx', 'create', '--name', name, '--driver', 'docker-container', '--driver-opt', `network=${this.name}`, '--config', config], ['buildx', 'rm', name]);
    }
  }

  /** Removes everything the lab made, newest first. A failed removal does not stop the next one. */
  async close(): Promise<void> {
    const failed: unknown[] = [];
    for (const args of this.undo.splice(0).reverse()) await docker(args).catch((err: unknown) => failed.push(err));
    if (failed.length > 0) throw new LaunchwrightError('ci.image-lab', `could not remove every part of ${this.name}`, { cause: new AggregateError(failed) });
  }

  /** Runs `dockerfile` on the files of `root` and writes the files of its last stage back to `root`. */
  async generate(root: string, dockerfile: string): Promise<void> {
    const file = join(projectFolder({ Dockerfile: dockerfile }), 'Dockerfile');
    await docker(['buildx', 'build', '--builder', `${this.name}-first`, '--progress=plain', '--file', file, '--output', `type=local,dest=${root}`, root]);
  }

  /** Builds and pushes `apps/api` of `root` with the flags of `images.yml`. */
  async build(builder: 'first' | 'second', image: string, release: string, root: string): Promise<void> {
    const ref = `${this.registry}/${image}`;
    const stamp = { LW_APP_PATH: 'apps/api', LW_VERSION: '1.0.0', LW_RELEASE: release, LW_COMMIT: 'a'.repeat(40), LW_BUILT_AT: '2026-01-01T00:00:00Z' };
    await docker([
      ...['buildx', 'build', '--builder', `${this.name}-${builder}`, '--progress=plain', '--file', join(root, 'apps/api/Dockerfile')],
      ...['--tag', `${ref}:${release}`, '--tag', `${ref}:buildcache`],
      ...['--cache-from', `type=registry,ref=${ref}:buildcache`, '--cache-to', 'type=inline'],
      ...Object.entries(stamp).flatMap(([key, value]) => ['--build-arg', `${key}=${value}`]),
      ...['--provenance=false', '--push', root],
    ]);
  }

  /** The output of a container of the image: its default process, or `command`. */
  async run(image: string, release: string, command: string[] = []): Promise<string> {
    const ref = `127.0.0.1:${this.port}/${image}:${release}`;
    if (!this.undo.some((args) => args.includes(ref))) await this.make(['pull', '--quiet', ref], ['rmi', '-f', ref]);
    return docker(['run', '--rm', '--name', `${this.name}-run`, ref, ...command]);
  }

  /** The status of a tag in the registry: 200, or 404 for a tag that does not exist. */
  async tagStatus(image: string, tag: string): Promise<number> {
    const res = await fetch(this.url(image, `manifests/${tag}`), { headers: { accept: MANIFEST_TYPES } });
    await res.arrayBuffer();
    return res.status;
  }

  /** The layer that the one instruction with `text` made. */
  async layer(image: string, release: string, text: string): Promise<LayerOf> {
    const made = await this.layers(image, release);
    const found = made.filter((l) => l.createdBy.includes(text));
    if (found.length !== 1 || found[0] === undefined) throw new LaunchwrightError('ci.image-lab', `${found.length} layers of ${image}:${release} hold "${text}"`, { context: { made } });
    return found[0];
  }

  /** The layers that hold the file `path`, a path of the image with no leading slash. */
  async layersWith(image: string, release: string, path: string): Promise<LayerOf[]> {
    const found: LayerOf[] = [];
    // The zero byte ends the name in a tar header, so file content that names the path does not match.
    for (const layer of await this.layers(image, release)) if ((await this.layerTar(image, layer)).includes(`${path}\0`)) found.push(layer);
    return found;
  }

  private async layers(image: string, release: string): Promise<LayerOf[]> {
    const manifest = (await (await this.get(image, `manifests/${release}`)).json()) as ImageManifest;
    const config = (await (await this.get(image, `blobs/${manifest.config.digest}`)).json()) as { history: Array<{ created_by?: string; empty_layer?: boolean }> };
    return config.history.filter((h) => h.empty_layer !== true).map((h, i) => ({ digest: manifest.layers[i]?.digest ?? '', createdBy: h.created_by ?? '' }));
  }

  /** The unpacked tar of a layer. */
  async layerTar(image: string, layer: LayerOf): Promise<Buffer> {
    return gunzipSync(Buffer.from(await (await this.get(image, `blobs/${layer.digest}`)).arrayBuffer()));
  }

  private url(image: string, path: string): string {
    return `http://127.0.0.1:${this.port}/v2/${image}/${path}`;
  }

  private async get(image: string, path: string): Promise<Response> {
    const res = await fetch(this.url(image, path), { headers: { accept: MANIFEST_TYPES } });
    if (!res.ok) throw new LaunchwrightError('ci.image-lab', `the registry answers ${res.status} for ${image}/${path}`);
    return res;
  }

  /** Runs `args` and keeps `remove` for `close`, also when `args` fails halfway. */
  private async make(args: string[], remove: string[]): Promise<void> {
    this.undo.push(remove);
    await docker(args);
  }
}
