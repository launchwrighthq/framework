import { join } from 'node:path';
import { BaseDriver, type Clock, LaunchwrightError, NO_VERSION, parseVersion, systemClock, VERSION_FILE, z } from '@launchwrighthq/kernel';
import { execGit, type GitRunner } from '../../services/commit-rule.mts';
import { type CommitTree, commitTree } from '../../services/commit-tree.mts';
import { TARGETS_FILE } from '../../services/deploy-folder.mts';
import { dockerfileInputs, type DockerfileLocation, layerNotes, unreadNotes } from '../../services/dockerfile-inputs.mts';
import { checkImage, checkLine, imageCheck } from '../../services/image-check.mts';
import { appInputs, DEFAULT_PLATFORMS, extraInputs, imageApps, treeApps } from '../../services/image-inputs.mts';
import { stampArgsOf } from '../../services/image-stamp.mts';
import { REGISTRY_HOSTS, REGISTRY_KEYS, REGISTRY_KINDS, type RegistryKind, type RegistryOpener, dockerRegistry, withRegistry } from '../../services/registry.mts';
import { allApps, allExtraImages, type ReleaseApps, readReleaseApps } from '../../services/release-apps.mts';
import { failureLine, type ProcessRunner, spawnProcess } from '../../services/process-runner.mts';
import { checkSsrBundle, checkWebBuild, clientWebApp, renderedWebApps, servedFolders } from '../../services/ssr-bundle.mts';
import { workspacePackages } from '../../services/workspace-graph.mts';
import { type DeployStep, type RunContext, STEP_SPEC_VERSION, type StepPlan, type StepResult, type TargetScope } from './contract.mts';

const REPOSITORY = /^[a-z0-9.-]+(?::[0-9]+)?(?:\/[a-z0-9._-]+)+$/;
const NAME = /^[a-z0-9][a-z0-9_-]*$/;

/** A path inside the repository: relative, with no `..` segment. */
const repoPath = z.string().min(1).refine((p) => !p.startsWith('/') && !p.split('/').includes('..'), 'must be a path inside the repository');

/** The build of an app image, when it differs from `<app path>/Dockerfile` with the repository as context. */
const appBuild = z.strictObject({
  /** The Dockerfile, a path from the repository root, such as `Dockerfile.backend`. */
  dockerfile: repoPath.optional(),
  /** The build context, a folder from the repository root. Default: the repository root. */
  context: repoPath.optional(),
  /** Named build contexts, `docker build --build-context <name>=<folder>`: name to a folder from the repository root. A Dockerfile reads one with `COPY --from=<name>`. Each folder is an input of the image tag. */
  contexts: z.record(z.string().regex(NAME), repoPath).default({}),
});

/** An image that `contracts/apps.json` does not hold, which a target names in `images`. */
const extraImage = z.strictObject({
  /** The Dockerfile, a path from the repository root. */
  dockerfile: repoPath,
  /** The build context, a folder from the repository root. Default: the repository root. */
  context: repoPath.default('.'),
  /** The globs and folders whose files are inputs of the image, beside the context folder, the Dockerfile and the root manifests. */
  inputs: z.array(z.string().min(1)).default([]),
  /** Named build contexts, as for an app: name to a folder from the repository root. Each folder is an input of the image tag. */
  contexts: z.record(z.string().regex(NAME), repoPath).default({}),
  /**
   * The web apps whose build this image holds and serves, for example a console in its own nginx
   * image. While a release target lists the image, the node app need not hold their build.
   */
  serves: z.array(z.string().regex(NAME)).default([]),
});

export const imagesStepConfig = z
  .strictObject({
    registry: z.enum(REGISTRY_KINDS).default('ghcr'),
    /** The image name prefix on the registry host, such as `ghcr.io/acme`. */
    repository: z.string().regex(REPOSITORY, 'must be <registry host>/<namespace> in lower case'),
    platforms: z.array(z.string().regex(/^[a-z0-9]+\/[a-z0-9]+(?:\/[a-z0-9]+)?$/)).min(1).default([...DEFAULT_PLATFORMS]),
    /** Extra input globs per app. */
    inputs: z.record(z.string(), z.array(z.string().min(1))).default({}),
    /** The Dockerfile and the context of an app, by app name. An app with no entry builds `<app path>/Dockerfile`. */
    build: z.record(z.string(), appBuild).default({}),
    /** Extra images by name. The step builds each one that a release target lists in `images`. */
    extra: z.record(z.string().regex(NAME), extraImage).default({}),
    /** Folders that no image needs. The coverage check reads it. */
    ignore: z.array(z.string().min(1)).default([]),
    /**
     * A check per image name: a local command that runs after the build of the image and before
     * its push, with `LW_IMAGE` set. A non-zero exit fails the step, and the image is not pushed.
     * The check loads the image into the local image store, so it needs one platform, or Docker
     * with the containerd image store.
     */
    check: z.record(z.string().regex(NAME), imageCheck).default({}),
    targetsFile: z.string().min(1).default(TARGETS_FILE),
  })
  .refine((c) => c.repository.startsWith(`${REGISTRY_HOSTS[c.registry]}/`), { path: ['repository'], message: 'must start with the host of the registry: ghcr.io/ for ghcr, registry.digitalocean.com/ for docr' });

export type ImagesSettings = z.infer<typeof imagesStepConfig>;

export type ImageAction = 'reuse' | 'build';

/** One app image of a run. `digest` is empty in a plan that builds. */
export interface ImageOutput {
  ref: string;
  digest: string;
  action: ImageAction;
}

/** The outputs of the `images` step. */
export interface ImagesOutputs {
  registry: RegistryKind;
  images: Record<string, ImageOutput>;
}

export interface ImagesStepDeps {
  git?: (root: string) => GitRunner;
  registry?: RegistryOpener;
  releaseApps?: (ctx: RunContext, targetsFile: string) => Promise<ReleaseApps>;
  clock?: Clock;
  /** The runner of the image checks. Default: `spawnProcess`. */
  run?: ProcessRunner;
  /** False for a target with no compose stack, which asks for no image. Absent: every target runs one. */
  stack?: (target: string, scope?: TargetScope) => Promise<boolean>;
}

/** The images outputs of an earlier step of a run, or undefined. */
export function imagesOutputs(outputs: Record<string, unknown> | undefined): ImagesOutputs | undefined {
  const images = outputs?.images;
  const registry = outputs?.registry;
  if (typeof images !== 'object' || images === null || typeof registry !== 'string') return undefined;
  return { registry: registry as RegistryKind, images: images as Record<string, ImageOutput> };
}

/**
 * The `images` step. Each app of the release targets gets the tag of its input hash. A tag that
 * the registry holds for every platform is reused; a missing one is built from `git archive`.
 */
export class ImagesStep extends BaseDriver implements DeployStep {
  readonly title = 'Building images';
  private readonly cfg: ImagesSettings;

  constructor(
    cfg: Record<string, unknown>,
    private readonly deps: ImagesStepDeps = {},
  ) {
    super('images', STEP_SPEC_VERSION, []);
    this.cfg = imagesStepConfig.parse(cfg);
  }

  requires(): string[] {
    return [...REGISTRY_KEYS[this.cfg.registry]];
  }

  private gitOf(ctx: RunContext): GitRunner {
    return (this.deps.git ?? execGit)(ctx.root);
  }

  private open(): RegistryOpener {
    return this.deps.registry ?? dockerRegistry();
  }

  /** The run context with only the targets that run a compose stack. */
  private async stackScope(ctx: RunContext): Promise<RunContext> {
    const stack = this.deps.stack;
    if (stack === undefined) return ctx;
    const targets: string[] = [];
    for (const target of ctx.targets) if (await stack(target, { earlier: ctx.earlier })) targets.push(target);
    return { ...ctx, targets };
  }

  /**
   * The tag of each app of the release targets, with its folder. The image of a node app that
   * renders a web app on the server, or builds its bundle, takes the web app folder as input
   * (`servedFolders`). For a web app whose documents it renders, its Dockerfile must build the
   * server bundle (`checkSsrBundle`). For the client-rendered web app whose build the node app
   * serves, its Dockerfile must hold that build (`checkWebBuild`). The paths that a Dockerfile
   * copies are inputs too. The step log gets each copy that is no input and each layer finding.
   */
  private async wanted(ctx: RunContext, tree: CommitTree): Promise<Array<{ app: string; ref: string }>> {
    const release = await (this.deps.releaseApps ?? ((c, f) => readReleaseApps(c.root, f, c.targets)))(await this.stackScope(ctx), this.cfg.targetsFile);
    const all = await treeApps(tree);
    const apps = await imageApps(tree);
    const packages = await workspacePackages(tree);
    const servedByExtra = new Set(allExtraImages(release).flatMap((name) => this.cfg.extra[name]?.serves ?? []));
    const notes = new Set<string>();
    const copiedBy = async (name: string): Promise<string[]> => {
      const { dockerfile, context } = this.locate(name, apps);
      return copiedInputs(tree, { dockerfile, context, appPath: apps.get(name)?.path ?? context }, notes);
    };
    const out: Array<{ app: string; ref: string }> = [];
    for (const app of allApps(release)) {
      const found = apps.get(app);
      if (found === undefined) {
        throw new LaunchwrightError('deploy.images.app', `a release target names app ${app}, which has no image in contracts/apps.json (apps with an image: ${[...apps.keys()].join(', ') || 'none'})`, { context: { app } });
      }
      const build = this.cfg.build[app];
      const dockerfile = build?.dockerfile ?? `${found.path}/Dockerfile`;
      const inputs = await appInputs(tree, packages, {
        app,
        path: found.path,
        platforms: this.cfg.platforms,
        extra: [...(this.cfg.inputs[app] ?? []), ...(await copiedBy(app))],
        serves: await servedFolders(tree, all, found, dockerfile),
        dockerfile,
        ...(build?.context === undefined ? {} : { context: build.context }),
        contexts: build?.contexts ?? {},
      });
      await checkSsrBundle(tree, found, await renderedWebApps(tree, all, app), dockerfile);
      const web = await clientWebApp(tree, all, app);
      await checkWebBuild(tree, found, web !== undefined && servedByExtra.has(web.name) ? undefined : web, dockerfile);
      out.push({ app, ref: `${this.cfg.repository}/${release.project}-${app}:${inputs.tag}` });
    }
    for (const name of allExtraImages(release)) {
      const extra = this.cfg.extra[name];
      if (extra === undefined) {
        throw new LaunchwrightError('deploy.images.extra', `a release target lists extra image ${name}, which the images step does not declare in extra (declared: ${Object.keys(this.cfg.extra).join(', ') || 'none'})`, { context: { image: name } });
      }
      if (apps.has(name)) throw new LaunchwrightError('deploy.images.extra', `extra image ${name} has the name of an app with an image in contracts/apps.json`, { context: { image: name } });
      const inputs = extraInputs(tree, { name, ...extra, inputs: [...extra.inputs, ...(await copiedBy(name))], platforms: this.cfg.platforms });
      out.push({ app: name, ref: `${this.cfg.repository}/${release.project}-${name}:${inputs.tag}` });
    }
    checkNames(Object.keys(this.cfg.check), [...apps.keys(), ...Object.keys(this.cfg.extra)]);
    for (const note of notes) ctx.log(note);
    return out;
  }

  /** The Dockerfile and the build context of image `name`: an app of `apps`, else an extra image. */
  private locate(name: string, apps: ReadonlyMap<string, { path: string }>): { dockerfile: string; context: string; contexts?: Record<string, string> } {
    const app = apps.get(name);
    if (app === undefined) {
      const extra = this.cfg.extra[name] as z.infer<typeof extraImage>;
      return { dockerfile: extra.dockerfile, context: extra.context, ...namedContexts(extra.contexts) };
    }
    const build = this.cfg.build[name];
    return { dockerfile: build?.dockerfile ?? `${app.path}/Dockerfile`, context: build?.context ?? '.', ...namedContexts(build?.contexts ?? {}) };
  }

  /**
   * When one image builds, also builds each reused image whose Dockerfile reads the release stamp,
   * so every stamped image of the release carries the stamp of the deploy commit.
   */
  private async rebuildStamped(tree: CommitTree, images: Record<string, ImageOutput>, ctx: RunContext): Promise<void> {
    const built = Object.entries(images).filter(([, i]) => i.action === 'build').map(([app]) => app);
    if (built.length === 0) return;
    const apps = await imageApps(tree);
    for (const [app, image] of Object.entries(images)) {
      if (image.action !== 'reuse') continue;
      const args = stampArgsOf(await tree.read(this.locate(app, apps).dockerfile));
      if (args.length === 0) continue;
      images[app] = { ref: image.ref, digest: '', action: 'build' };
      ctx.log(`build ${app} again: its Dockerfile reads ${args.join(', ')}, and ${built.join(', ')} builds`);
    }
  }

  async plan(ctx: RunContext): Promise<StepPlan> {
    const tree = await commitTree(this.gitOf(ctx), ctx.commit);
    const wanted = await this.wanted(ctx, tree);
    const images: Record<string, ImageOutput> = {};
    await withRegistry(this.open(), this.cfg.registry, ctx.env, async ({ registry }) => {
      for (const w of wanted) {
        const found = await registry.lookup(w.ref);
        const complete = found !== null && this.cfg.platforms.every((p) => found.platforms.includes(p));
        images[w.app] = complete ? { ref: w.ref, digest: found.digest, action: 'reuse' } : { ref: w.ref, digest: '', action: 'build' };
      }
    });
    await this.rebuildStamped(tree, images, ctx);
    for (const [app, i] of Object.entries(images)) if (i.action === 'reuse') ctx.progress(`${app}: reused ${i.digest}`);
    const builds = Object.values(images).some((i) => i.action === 'build');
    for (const [app, i] of Object.entries(images)) {
      const check = this.cfg.check[app];
      if (i.action === 'build' && check !== undefined) ctx.log(checkLine(app, check));
    }
    return { state: builds ? 'planned' : 'unchanged', summary: summaryOf(images), outputs: { registry: this.cfg.registry, images }, record: { images: recordOf(images) } };
  }

  async apply(plan: StepPlan, ctx: RunContext): Promise<StepResult> {
    const planned = imagesOutputs(plan.outputs);
    if (planned === undefined) throw new LaunchwrightError('deploy.images.plan', 'the images apply got a plan with no images');
    const images = { ...planned.images };
    const builds = Object.entries(images).filter(([, i]) => i.action === 'build');
    if (builds.length === 0) return { state: 'unchanged', summary: summaryOf(images), outputs: { ...planned }, record: { images: recordOf(images) } };
    const git = this.gitOf(ctx);
    const tree = await commitTree(git, ctx.commit);
    const apps = await imageApps(tree);
    const stamp = await stampOf(git, tree, (this.deps.clock ?? systemClock).date());
    await withRegistry(this.open(), this.cfg.registry, ctx.env, async (session) => {
      const archive = join(session.dir, 'source.tar');
      const r = await git.git(['archive', '--format=tar', '-o', archive, ctx.commit]);
      if (r.code !== 0) throw new LaunchwrightError('deploy.images.archive', `cannot archive commit ${ctx.commit.slice(0, 12)}: ${failureLine(r)}`, { context: { commit: ctx.commit } });
      for (const [app, image] of builds) {
        const where = this.locate(app, apps);
        const tag = image.ref.slice(image.ref.lastIndexOf(':') + 1);
        ctx.log(`build ${app} ${tag}`);
        ctx.progress(`${app}: build started`);
        const buildArgs = { LW_APP_PATH: apps.get(app)?.path ?? where.context, ...stamp, LW_COMMIT: ctx.commit };
        const req = { ref: image.ref, archive, ...where, platforms: this.cfg.platforms, buildArgs };
        const check = this.cfg.check[app];
        if (check !== undefined) await checkImage(session.registry, req, app, check, ctx, this.deps.run ?? spawnProcess);
        // One buildx call builds and pushes, so the digest comes only from the push.
        const digest = await session.registry.build(req, ctx.log);
        ctx.progress(`${app}: pushed ${digest}`);
        images[app] = { ...image, digest };
      }
    });
    return { state: 'changed', summary: summaryOf(images), outputs: { registry: planned.registry, images }, record: { images: recordOf(images) } };
  }
}

/** The inputs that the Dockerfile at `where` names. Adds its log lines to `notes`, so two images of one Dockerfile log them once. */
async function copiedInputs(tree: CommitTree, where: DockerfileLocation, notes: Set<string>): Promise<string[]> {
  const { inputs, unread } = await dockerfileInputs(tree, where);
  for (const note of [...unreadNotes(where.dockerfile, unread), ...(await layerNotes(tree, where))]) notes.add(note);
  return inputs;
}

/** Throws `deploy.images.check` for a check that names no image of the project. */
function checkNames(checked: readonly string[], images: readonly string[]): void {
  const unknown = checked.filter((name) => !images.includes(name));
  if (unknown.length > 0) {
    throw new LaunchwrightError('deploy.images.check', `check names ${unknown.join(', ')}, which is neither an app with an image nor an extra image (images: ${images.join(', ') || 'none'})`, { context: { images: unknown } });
  }
}

/** The `contexts` field of a build request: absent when the image names none. */
function namedContexts(contexts: Record<string, string>): { contexts?: Record<string, string> } {
  return Object.keys(contexts).length > 0 ? { contexts } : {};
}

/** The stamp build args of a build at the tree's commit: `VERSION`, `<commit count>-<sha7>` and the build time. */
async function stampOf(git: GitRunner, tree: CommitTree, now: Date): Promise<Record<string, string>> {
  const version = tree.files.has(VERSION_FILE) ? parseVersion(await tree.read(VERSION_FILE), VERSION_FILE) : NO_VERSION;
  const count = await git.git(['rev-list', '--count', tree.commit]);
  if (count.code !== 0) throw new LaunchwrightError('deploy.images.stamp', `cannot count the commits of ${tree.commit.slice(0, 12)}: ${failureLine(count)}`, { context: { commit: tree.commit } });
  return { LW_VERSION: version, LW_RELEASE: `${count.stdout.trim()}-${tree.commit.slice(0, 7)}`, LW_BUILT_AT: now.toISOString() };
}

function recordOf(images: Record<string, ImageOutput>): Record<string, string> {
  return Object.fromEntries(Object.entries(images).map(([app, i]) => [app, `${i.action} ${i.ref.slice(i.ref.lastIndexOf(':') + 1)}`]));
}

function summaryOf(images: Record<string, ImageOutput>): string {
  const of = (a: ImageAction): string[] => Object.entries(images).filter(([, i]) => i.action === a).map(([app]) => app);
  const parts = [...(of('build').length > 0 ? [`build ${of('build').join(', ')}`] : []), ...(of('reuse').length > 0 ? [`reuse ${of('reuse').join(', ')}`] : [])];
  return parts.join('; ') || 'no app image';
}
