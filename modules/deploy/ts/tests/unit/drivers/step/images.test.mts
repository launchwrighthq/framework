import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fakeClock, tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { ImagesStep, type ImagesStepDeps, imagesOutputs } from '../../../../src/drivers/step/images.mts';
import { commitTree } from '../../../../src/services/commit-tree.mts';
import { appInputs } from '../../../../src/services/image-inputs.mts';
import { dockerRegistry } from '../../../../src/services/registry.mts';
import { workspacePackages } from '../../../../src/services/workspace-graph.mts';
import { FakeDocker, FakeRegistry, ghcrCredentials } from '../../../../src/testing/fake-registry.mts';
import { stepContext } from '../../../../src/testing/index.mts';
import { FakeProcesses } from '../../../../src/testing/fake-process.mts';
import { FakeGitTree, projectFiles } from '../../../support/git-tree.mts';
import { LoadingRegistry } from '../../../support/loading-registry.mts';

const ENV = { GHCR_USER: 'Deploy-Bot', GHCR_TOKEN: 'ghcr-token-of-the-bot' };
const REPO = 'ghcr.io/acme';

function world(settings: Record<string, unknown> = {}, deps: Partial<ImagesStepDeps> = {}) {
  const git = new FakeGitTree();
  const registry = new FakeRegistry();
  const clock = fakeClock('2026-11-27T10:12:00Z');
  const step = new ImagesStep({ repository: REPO, ...settings }, {
    git: () => git,
    registry: registry.opener(),
    releaseApps: async () => ({ project: 'acme', byTarget: { web: ['api', 'web'] } }),
    clock,
    ...deps,
  });
  const ctx = (commit: string, env: Record<string, string> = ENV) => stepContext({ commit, env, targets: ['web'] });
  /** Plans and applies `commit`, and returns the images outputs of the run. */
  const deploy = async (commit: string, env?: Record<string, string>) => {
    const c = ctx(commit, env);
    const plan = await step.plan(c);
    const result = plan.state === 'planned' ? await step.apply(plan, c) : { outputs: plan.outputs };
    return { plan: imagesOutputs(plan.outputs), outputs: imagesOutputs(result.outputs), ctx: c };
  };
  return { git, registry, step, ctx, deploy, clock };
}

const actions = (o: ReturnType<typeof imagesOutputs>): Record<string, string> => Object.fromEntries(Object.entries(o?.images ?? {}).map(([app, i]) => [app, i.action]));
const builds = (calls: readonly string[]): string[] => calls.filter((c) => c.startsWith('build ')).map((c) => c.slice('build '.length));

describe('ImagesStep', () => {
  it('builds only the app whose folder changed and reuses the digest of the other', async () => {
    const w = world();
    const first = w.git.commit(projectFiles());
    const before = await w.deploy(first);
    const second = w.git.commit({ 'apps/web/src/main.mts': 'export const page = 2;\n' }, first);
    const calls = w.registry.calls.length;
    const after = await w.deploy(second);
    expect(actions(after.plan)).toEqual({ api: 'reuse', web: 'build' });
    expect(after.outputs?.images.api).toEqual({ ...before.outputs?.images.api, action: 'reuse' });
    expect(after.outputs?.images.web?.ref).not.toBe(before.outputs?.images.web?.ref);
    expect(builds(w.registry.calls.slice(calls))).toEqual([after.outputs?.images.web?.ref]);
  });

  it('reports a reuse in the plan and the start and push of each build in the apply', async () => {
    const w = world();
    const first = w.git.commit(projectFiles());
    await w.deploy(first);
    const after = await w.deploy(w.git.commit({ 'apps/web/src/main.mts': 'export const page = 2;\n' }, first));
    const images = after.outputs?.images;
    expect([w.step.title, after.ctx.milestones]).toEqual(['Building images', [`api: reused ${images?.api?.digest}`, 'web: build started', `web: pushed ${images?.web?.digest}`]]);
  });

  it('rebuilds each app that depends on a changed workspace package and no other app', async () => {
    const w = world();
    const first = w.git.commit(projectFiles());
    await w.deploy(first);
    // packages/util reaches api through packages/core, so only the transitive edge links them.
    const second = w.git.commit({ 'packages/util/index.mts': 'export const util = 2;\n' }, first);
    const after = await w.deploy(second);
    expect(actions(after.plan)).toEqual({ api: 'build', web: 'reuse' });
  });

  it('builds a reused image whose Dockerfile reads the release stamp when another image builds', async () => {
    const w = world();
    const first = w.git.commit({ ...projectFiles(), 'apps/api/Dockerfile': 'FROM node:22\nARG LW_RELEASE\n' });
    const before = await w.deploy(first);
    const after = await w.deploy(w.git.commit({ 'apps/web/src/main.mts': 'export const page = 2;\n' }, first));
    expect(actions(after.plan)).toEqual({ api: 'build', web: 'build' });
    expect(after.outputs?.images.api?.ref).toBe(before.outputs?.images.api?.ref);
    expect(after.outputs?.images.api?.digest).not.toBe(before.outputs?.images.api?.digest);
    expect(after.ctx.lines).toContain('build api again: its Dockerfile reads LW_RELEASE, and web builds');
  });

  it('reuses a stamped image when no image of the release builds', async () => {
    const w = world();
    const commit = w.git.commit({ ...projectFiles(), 'apps/api/Dockerfile': 'FROM node:22\nARG LW_COMMIT\n' });
    await w.deploy(commit);
    const again = await w.deploy(w.git.commit({ 'README.md': 'docs\n' }, commit));
    expect(actions(again.plan)).toEqual({ api: 'reuse', web: 'reuse' });
  });

  it('plans unchanged when the registry holds every tag for every platform', async () => {
    const w = world();
    const commit = w.git.commit(projectFiles());
    await w.deploy(commit);
    const plan = await w.step.plan(w.ctx(commit));
    expect(plan.state).toBe('unchanged');
    expect(plan.record).toEqual({ images: { api: expect.stringMatching(/^reuse in-[0-9a-f]{12}$/), web: expect.stringMatching(/^reuse in-[0-9a-f]{12}$/) } });
  });

  it('builds a tag that the registry holds for fewer platforms than the step names', async () => {
    const w = world({ platforms: ['linux/amd64', 'linux/arm64'] });
    const commit = w.git.commit(projectFiles());
    const plan = imagesOutputs((await w.step.plan(w.ctx(commit))).outputs);
    w.registry.seed(plan?.images.api?.ref as string, `sha256:${'a'.repeat(64)}`, ['linux/amd64']);
    expect(actions(imagesOutputs((await w.step.plan(w.ctx(commit))).outputs))).toEqual({ api: 'build', web: 'build' });
  });

  it('tags each image by its input hash under the repository and the project', async () => {
    const w = world();
    const commit = w.git.commit(projectFiles());
    const { plan } = await w.deploy(commit);
    expect(plan?.registry).toBe('ghcr');
    expect(plan?.images.api?.ref).toMatch(new RegExp(`^${REPO}/acme-api:in-[0-9a-f]{12}$`));
    expect(plan?.images.api?.digest).toBe('');
  });

  it('builds from git archive of the deploy commit with the stamp build args', async () => {
    const w = world();
    const commit = w.git.commit(projectFiles());
    await w.deploy(commit);
    expect(w.git.calls).toContain(`archive --format=tar -o /fake-registry/session-2/source.tar ${commit}`);
    const api = w.registry.builds.find((b) => b.ref.includes('acme-api')) as (typeof w.registry.builds)[number];
    expect(api.archive).toBe('/fake-registry/session-2/source.tar');
    expect(api.dockerfile).toBe('apps/api/Dockerfile');
    expect(api.buildArgs).toEqual({ LW_APP_PATH: 'apps/api', LW_VERSION: '1.4.0', LW_RELEASE: `1-${commit.slice(0, 7)}`, LW_COMMIT: commit, LW_BUILT_AT: '2026-11-27T10:12:00.000Z' });
  });

  it('closes each registry session, also after a failed build', async () => {
    const w = world();
    w.registry.failBuild = 'acme-web';
    const commit = w.git.commit(projectFiles());
    await expect(w.deploy(commit)).rejects.toThrow('the build of');
    expect(w.registry.sessions.map((s) => s.closed)).toEqual([true, true]);
  });

  it('requires the keys of its registry', () => {
    expect(new ImagesStep({ repository: REPO }).requires()).toEqual(['GHCR_USER', 'GHCR_TOKEN']);
    expect(new ImagesStep({ registry: 'docr', repository: 'registry.digitalocean.com/acme' }).requires()).toEqual(['DIGITALOCEAN_TOKEN']);
  });

  it('refuses a repository on another host than the registry', () => {
    expect(() => new ImagesStep({ registry: 'docr', repository: REPO })).toThrow('must start with the host of the registry');
  });

  it('pushes with the declared keys and leaves the ambient docker login untouched', async () => {
    const home = await tmpDir();
    const tmpRoot = await tmpDir();
    const ambient = join(home, '.docker', 'config.json');
    await mkdir(join(home, '.docker'));
    const ambientText = JSON.stringify({ auths: { 'ghcr.io': { auth: Buffer.from('other-account:other-token').toString('base64') } } });
    await writeFile(ambient, ambientText);
    const registry = new FakeRegistry();
    const docker = new FakeDocker(registry, ghcrCredentials(ENV.GHCR_USER, ENV.GHCR_TOKEN));
    const w = world({}, { registry: dockerRegistry({ runner: docker.run, tmpRoot }) });
    const commit = w.git.commit(projectFiles());
    await w.deploy(commit, { ...ENV, HOME: home, PATH: '/usr/bin' });
    expect(docker.pushes.map((p) => p.user)).toEqual([ENV.GHCR_USER, ENV.GHCR_USER]);
    expect(await readFile(ambient, 'utf8')).toBe(ambientText);
    expect(docker.calls.filter((c) => c.command === 'docker').every((c) => c.dockerConfig?.startsWith(`${tmpRoot}/`))).toBe(true);
    const logins = docker.calls.filter((c) => c.args[0] === 'login');
    expect(logins.map((c) => c.stdin)).toEqual([ENV.GHCR_TOKEN, ENV.GHCR_TOKEN]);
    expect(logins.flatMap((c) => c.args)).not.toContain(ENV.GHCR_TOKEN);
    expect(await readdir(tmpRoot)).toEqual([]);
  });

  it('removes the temporary docker config after a failed build', async () => {
    const tmpRoot = await tmpDir();
    const registry = new FakeRegistry();
    registry.failBuild = 'acme-api';
    const docker = new FakeDocker(registry, ghcrCredentials(ENV.GHCR_USER, ENV.GHCR_TOKEN));
    const w = world({}, { registry: dockerRegistry({ runner: docker.run, tmpRoot }) });
    const commit = w.git.commit(projectFiles());
    await expect(w.deploy(commit)).rejects.toMatchObject({ code: 'deploy.images.build' });
    expect(await readdir(tmpRoot)).toEqual([]);
  });

  it('asks for the apps of the stack targets only and leaves out a target with no compose stack', async () => {
    const asked: string[][] = [];
    const w = world({}, {
      stack: async (target) => target !== 'gateways',
      releaseApps: async (c) => {
        asked.push([...c.targets]);
        return { project: 'acme', byTarget: { web: ['api', 'web'] } };
      },
    });
    const commit = w.git.commit(projectFiles());
    await w.step.plan(stepContext({ commit, env: ENV, targets: ['web', 'gateways'] }));
    expect(asked).toEqual([['web']]);
  });
});

describe('ImagesStep with a server-rendered web app', () => {
  const SSR = { enabled: true, stream: true };
  const OFF = { enabled: false, stream: true };
  const PAGE = 'apps/client/src/pages/home.page.tsx';
  // An index.html that loads its own module script: the app does not use the generated entries.
  const OWN_ENTRIES = { 'apps/client/index.html': '<div id="app"></div><script type="module" src="/src/main.tsx"></script>\n' };
  // Web app client, served by api, in the apps contract, and the api Dockerfile of the case. With no index.html, client uses the generated entries.
  const ssrFiles = (dockerfile: string, client: Record<string, unknown> = { ssr: SSR }, extra: Record<string, string> = {}): Record<string, string> => {
    const files = projectFiles();
    const apps = JSON.parse(files['contracts/apps.json'] as string) as { apps: Record<string, unknown> };
    apps.apps.client = { runtime: 'web', path: 'apps/client', processes: {}, servedBy: 'api', ...client };
    return { ...files, 'contracts/apps.json': JSON.stringify(apps), [PAGE]: 'export default () => 1;\n', 'apps/api/Dockerfile': dockerfile, ...extra };
  };

  it('refuses the plan when the serving app Dockerfile builds no server bundle, and offers ssr: false for own entries', async () => {
    const w = world();
    const commit = w.git.commit(ssrFiles('FROM node:22\nRUN pnpm install\n', { ssr: SSR }, OWN_ENTRIES));
    await expect(w.step.plan(w.ctx(commit))).rejects.toMatchObject({
      code: 'deploy.images.ssr_bundle',
      message: expect.stringContaining('add RUN lw build client to apps/api/Dockerfile, or set ssr: false on app client'),
      context: { app: 'api', web: ['client'], file: 'apps/api/Dockerfile' },
    });
  });

  it('offers only the lw build line for an app with SSR on and the generated entries', async () => {
    const w = world();
    const error = await w.step.plan(w.ctx(w.git.commit(ssrFiles('FROM node:22\n')))).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'deploy.images.ssr_bundle', message: expect.stringContaining('add RUN lw build client to apps/api/Dockerfile: its pages use the generated entries') });
    expect((error as Error).message).not.toContain('set ssr: false');
  });

  it('plans with a lw build line that names the web app or no app, and the client source changes the tag', async () => {
    for (const line of ['RUN pnpm lw build client --mode production', 'RUN pnpm install && \\\n  node_modules/.bin/lw build', 'RUN <<EOF\nset -e\n# the bundle\nlw build \\\n  client\nEOF']) {
      const w = world();
      const first = w.git.commit(ssrFiles(`FROM node:22\n${line}\n`));
      const before = await w.deploy(first);
      const after = await w.deploy(w.git.commit({ [PAGE]: 'export default () => 2;\n' }, first));
      expect(actions(after.plan)).toEqual({ api: 'build', web: 'reuse' });
      expect(after.outputs?.images.api?.ref).not.toBe(before.outputs?.images.api?.ref);
    }
  });

  it('refuses a lw build line of another app and a commented line', async () => {
    for (const line of ['RUN lw build console', '# RUN lw build client']) {
      const w = world();
      await expect(w.step.plan(w.ctx(w.git.commit(ssrFiles(`FROM node:22\n${line}\n`))))).rejects.toMatchObject({ code: 'deploy.images.ssr_bundle' });
    }
  });

  it('refuses a web app with SSR off on the generated entries with no bundle line, and offers only the lw build line', async () => {
    // The server sends the documents of such an app with its fallback, so the boot needs the bundle.
    const cases: Array<Record<string, string>> = [{}, { 'apps/client/index.html': '<!--ssr-head--><!--ssr-body--><!--ssr-scripts-->\n' }];
    for (const index of cases) {
      const w = world();
      const error = await w.step.plan(w.ctx(w.git.commit(ssrFiles('FROM node:22\n', { ssr: OFF }, index)))).catch((e: unknown) => e);
      expect(error).toMatchObject({ code: 'deploy.images.ssr_bundle', context: { web: ['client'] }, message: expect.stringContaining('add RUN lw build client to apps/api/Dockerfile: its pages use the generated entries') });
      expect((error as Error).message).not.toContain('set ssr: false');
    }
  });

  it('refuses the plan when the serving app Dockerfile holds no build of its client-rendered web app', async () => {
    const w = world();
    const commit = w.git.commit(ssrFiles('FROM node:22\nCOPY . .\nRUN pnpm install\n', { ssr: OFF }, OWN_ENTRIES));
    await expect(w.step.plan(w.ctx(commit))).rejects.toMatchObject({
      code: 'deploy.images.web_build',
      message: expect.stringContaining('add RUN lw build client to apps/api/Dockerfile, or a COPY of apps/client/dist from the stage that builds it'),
      context: { app: 'api', web: 'client', file: 'apps/api/Dockerfile' },
    });
  });

  it('checks the web build in the Dockerfile of the build entry, not in the app folder', async () => {
    const files = ssrFiles('FROM node:22\n', { ssr: OFF }, { ...OWN_ENTRIES, 'Dockerfile.backend': 'FROM node:22\nRUN lw build client\n' });
    const entry = world({ build: { api: { dockerfile: 'Dockerfile.backend' } } });
    expect((await entry.step.plan(entry.ctx(entry.git.commit(files)))).state).toBe('planned');
    const plain = world();
    await expect(plain.step.plan(plain.ctx(plain.git.commit(files)))).rejects.toMatchObject({ code: 'deploy.images.web_build' });
  });

  it('takes each web app that the Dockerfile of the build entry builds as input', async () => {
    const { apps } = JSON.parse(projectFiles()['contracts/apps.json'] as string) as { apps: Record<string, unknown> };
    for (const web of ['client', 'console']) apps[web] = { runtime: 'web', path: `apps/${web}`, processes: {}, servedBy: 'api', ssr: OFF };
    const index = OWN_ENTRIES['apps/client/index.html'];
    const w = world({ build: { api: { dockerfile: 'Dockerfile.backend' } } });
    const first = w.git.commit(ssrFiles('FROM node:22\n', {}, { 'contracts/apps.json': JSON.stringify({ apps }), 'apps/client/index.html': index, 'apps/console/index.html': index, 'Dockerfile.backend': 'FROM node:22\nRUN lw build\n' }));
    await w.deploy(first);
    for (const web of ['client', 'console']) {
      const after = await w.deploy(w.git.commit({ [`apps/${web}/src/view.tsx`]: 'export default 2;\n' }, first));
      expect([web, actions(after.plan)]).toEqual([web, { api: 'build', web: 'reuse' }]);
    }
  });

  it('needs no web build in the node app while a listed extra image serves the web app', async () => {
    const files = ssrFiles('FROM node:22\n', { ssr: OFF }, { ...OWN_ENTRIES, 'Dockerfile.admin': 'FROM nginx\n' });
    const withAdmin = { releaseApps: async () => ({ project: 'acme', byTarget: { web: ['api', 'web'] }, images: { web: ['admin'] } }) };
    const serving = world({ extra: { admin: { dockerfile: 'Dockerfile.admin', serves: ['client'] } } }, withAdmin);
    expect((await serving.step.plan(serving.ctx(serving.git.commit(files)))).state).toBe('planned');
    const unlisted = world({ extra: { admin: { dockerfile: 'Dockerfile.admin', serves: ['client'] } } });
    await expect(unlisted.step.plan(unlisted.ctx(unlisted.git.commit(files)))).rejects.toMatchObject({ code: 'deploy.images.web_build' });
  });

  it('plans a client-rendered web app with a lw build line or a COPY of its build, and the client source changes the tag', async () => {
    const lines = ['RUN npx lw build client', 'COPY --from=console /app/apps/client/dist apps/client/dist', 'COPY --from=build ["/app/dist/client/client/", "./dist/client/client/"]'];
    for (const line of lines) {
      const w = world();
      const first = w.git.commit(ssrFiles(`FROM node:22\n${line}\n`, { ssr: OFF }, OWN_ENTRIES));
      const before = await w.deploy(first);
      const after = await w.deploy(w.git.commit({ [PAGE]: 'export default () => 2;\n' }, first));
      expect([line, actions(after.plan)]).toEqual([line, { api: 'build', web: 'reuse' }]);
      expect(after.outputs?.images.api?.ref).not.toBe(before.outputs?.images.api?.ref);
    }
  });

  it('refuses a COPY of another folder and a commented COPY for a client-rendered web app', async () => {
    for (const line of ['COPY --from=console /app/apps/api/dist apps/api/dist', '# COPY apps/client/dist apps/client/dist']) {
      const w = world();
      await expect(w.step.plan(w.ctx(w.git.commit(ssrFiles(`FROM node:22\n${line}\n`, { ssr: OFF }, OWN_ENTRIES))))).rejects.toMatchObject({ code: 'deploy.images.web_build' });
    }
  });

  it('needs no build of a client-rendered web app beside a server-rendered one, or with no folder in the commit', async () => {
    const beside = world();
    const files = ssrFiles('FROM node:22\nRUN lw build client\n');
    const apps = JSON.parse(files['contracts/apps.json'] as string) as { apps: Record<string, unknown> };
    apps.apps.console = { runtime: 'web', path: 'apps/console', processes: {}, servedBy: 'api', ssr: OFF };
    const besidePlan = await beside.step.plan(beside.ctx(beside.git.commit({ ...files, 'contracts/apps.json': JSON.stringify(apps), 'apps/console/index.html': OWN_ENTRIES['apps/client/index.html'], 'apps/console/src/main.tsx': 'export {};\n' })));
    const absent = world();
    const noFolder = Object.fromEntries(Object.entries(ssrFiles('FROM node:22\n', { ssr: OFF })).filter(([path]) => path !== PAGE));
    const absentPlan = await absent.step.plan(absent.ctx(absent.git.commit(noFolder)));
    expect([besidePlan.state, absentPlan.state]).toEqual(['planned', 'planned']);
  });

  it('takes the client source as input for a web app with SSR off that the Dockerfile builds', async () => {
    const w = world();
    const first = w.git.commit(ssrFiles('FROM node:22\nRUN lw build client\n', { ssr: OFF }));
    const before = await w.deploy(first);
    const after = await w.deploy(w.git.commit({ [PAGE]: 'export default () => 2;\n' }, first));
    expect(actions(after.plan)).toEqual({ api: 'build', web: 'reuse' });
    expect(after.outputs?.images.api?.ref).not.toBe(before.outputs?.images.api?.ref);
  });

  it('needs the bundle line for a Mini App with SSR on when the app has SSR off', async () => {
    const w = world();
    const client = { ssr: { enabled: false, stream: true }, miniApp: { mount: '/tg/', ssr: SSR } };
    await expect(w.step.plan(w.ctx(w.git.commit(ssrFiles('FROM node:22\n', client))))).rejects.toMatchObject({ code: 'deploy.images.ssr_bundle' });
  });
});

describe('ImagesStep build locations and extra images', () => {
  const rootFiles = { 'Dockerfile.backend': 'FROM node:22\n', 'Dockerfile.admin': 'FROM nginx\n', 'apps/console/dist/index.html': '<!doctype html>\n' };
  const withExtras = { releaseApps: async () => ({ project: 'acme', byTarget: { web: ['api', 'web'] }, images: { web: ['admin'] } }) };
  const extra = { admin: { dockerfile: 'Dockerfile.admin', context: '.', inputs: ['apps/console'] } };

  it('builds an app from a Dockerfile at the repository root with a context folder', async () => {
    const w = world({ build: { api: { dockerfile: 'Dockerfile.backend', context: '.' } } });
    const commit = w.git.commit({ ...projectFiles(), ...rootFiles });
    await w.deploy(commit);
    const api = w.registry.builds.find((b) => b.ref.includes('acme-api')) as (typeof w.registry.builds)[number];
    expect({ dockerfile: api.dockerfile, context: api.context }).toEqual({ dockerfile: 'Dockerfile.backend', context: '.' });
    const web = w.registry.builds.find((b) => b.ref.includes('acme-web')) as (typeof w.registry.builds)[number];
    expect(web.dockerfile).toBe('apps/web/Dockerfile');
  });

  it('makes the Dockerfile an input of the tag, and fails with deploy.images.dockerfile when it is missing', async () => {
    const w = world({ build: { api: { dockerfile: 'Dockerfile.backend' } } });
    const first = w.git.commit({ ...projectFiles(), ...rootFiles });
    const before = await w.deploy(first);
    const after = await w.deploy(w.git.commit({ 'Dockerfile.backend': 'FROM node:24\n' }, first));
    expect(actions(after.plan)).toEqual({ api: 'build', web: 'reuse' });
    expect(after.outputs?.images.api?.ref).not.toBe(before.outputs?.images.api?.ref);
    await expect(w.step.plan(w.ctx(w.git.commit(projectFiles())))).rejects.toMatchObject({ code: 'deploy.images.dockerfile' });
  });

  it('keeps the tag of an app that sets no build entry', async () => {
    const plain = world();
    const explicit = world({ build: { api: { dockerfile: 'apps/api/Dockerfile' } } });
    const a = await plain.step.plan(plain.ctx(plain.git.commit(projectFiles())));
    const b = await explicit.step.plan(explicit.ctx(explicit.git.commit(projectFiles())));
    expect(imagesOutputs(a.outputs)?.images.api?.ref).toBe(imagesOutputs(b.outputs)?.images.api?.ref);
  });

  it('builds and tags an extra image that a release target lists, like an app image', async () => {
    const w = world({ extra }, withExtras);
    const commit = w.git.commit({ ...projectFiles(), ...rootFiles });
    const { outputs } = await w.deploy(commit);
    expect(outputs?.images.admin?.ref).toMatch(new RegExp(`^${REPO}/acme-admin:in-[0-9a-f]{12}$`));
    const built = w.registry.builds.find((b) => b.ref.includes('acme-admin')) as (typeof w.registry.builds)[number];
    expect({ dockerfile: built.dockerfile, context: built.context }).toEqual({ dockerfile: 'Dockerfile.admin', context: '.' });
  });

  it('rebuilds an extra image only when its inputs change', async () => {
    const w = world({ extra }, withExtras);
    const first = w.git.commit({ ...projectFiles(), ...rootFiles });
    await w.deploy(first);
    const apiOnly = await w.deploy(w.git.commit({ 'apps/api/src/main.mts': 'export const x = 2;\n' }, first));
    expect(actions(apiOnly.plan)).toEqual({ api: 'build', web: 'reuse', admin: 'reuse' });
    const page = await w.deploy(w.git.commit({ 'apps/console/dist/index.html': '<!doctype html><p>2</p>\n' }, first));
    expect(actions(page.plan)).toEqual({ api: 'reuse', web: 'reuse', admin: 'build' });
  });

  it('builds no extra image that no release target lists', async () => {
    const w = world({ extra });
    const { plan } = await w.deploy(w.git.commit({ ...projectFiles(), ...rootFiles }));
    expect(Object.keys(plan?.images ?? {})).toEqual(['api', 'web']);
  });

  it('fails with deploy.images.extra for a listed image that the step does not declare, and for an app name', async () => {
    const w = world({}, withExtras);
    await expect(w.step.plan(w.ctx(w.git.commit({ ...projectFiles(), ...rootFiles })))).rejects.toMatchObject({ code: 'deploy.images.extra' });
    const clash = world({ extra: { api: extra.admin } }, { releaseApps: async () => ({ project: 'acme', byTarget: { web: ['api', 'web'] }, images: { web: ['api'] } }) });
    await expect(clash.step.plan(clash.ctx(clash.git.commit({ ...projectFiles(), ...rootFiles })))).rejects.toMatchObject({ code: 'deploy.images.extra' });
  });

  it('passes the named build contexts of an app and of an extra image to the build', async () => {
    const contexts = { codes: 'packages/codes', password: 'packages/password' };
    const w = world({ build: { api: { dockerfile: 'Dockerfile.backend', context: '.', contexts } }, extra: { admin: { ...extra.admin, contexts } } }, withExtras);
    await w.deploy(w.git.commit({ ...projectFiles(), ...rootFiles, 'packages/codes/index.mts': 'export {};\n', 'packages/password/index.mts': 'export {};\n' }));
    const of = (name: string) => w.registry.builds.find((b) => b.ref.includes(`acme-${name}`))?.contexts;
    expect(of('api')).toEqual(contexts);
    expect(of('admin')).toEqual(contexts);
    expect(of('web')).toBeUndefined();
  });

  it('makes each named build context folder an input of the tag', async () => {
    const contexts = { codes: 'packages/codes' };
    const w = world({ extra: { admin: { ...extra.admin, contexts } } }, withExtras);
    const first = w.git.commit({ ...projectFiles(), ...rootFiles, 'packages/codes/index.mts': 'export {};\n' });
    await w.deploy(first);
    const after = await w.deploy(w.git.commit({ 'packages/codes/index.mts': 'export const a = 1;\n' }, first));
    expect(actions(after.plan)).toEqual({ api: 'reuse', web: 'reuse', admin: 'build' });
  });

  it('refuses a named build context with a path outside the repository or a bad name', () => {
    expect(() => new ImagesStep({ repository: REPO, build: { api: { contexts: { codes: '../codes' } } } })).toThrow('must be a path inside the repository');
    expect(() => new ImagesStep({ repository: REPO, extra: { admin: { dockerfile: 'Dockerfile.admin', contexts: { 'Bad Name': 'packages/x' } } } })).toThrow();
  });

  it('refuses a Dockerfile path outside the repository', () => {
    expect(() => new ImagesStep({ repository: REPO, build: { api: { dockerfile: '../Dockerfile' } } })).toThrow('must be a path inside the repository');
  });
});

describe('ImagesStep check', () => {
  const CHECK = { run: 'scripts/check-image.sh', args: ['--quick'] };

  /** The images step with a check of the web image, over a registry that can load an image and a fake check command. */
  function checkWorld(reply: { code?: number; stderr?: string }, registry: FakeRegistry = new LoadingRegistry()) {
    const git = new FakeGitTree();
    const commit = git.commit(projectFiles());
    const checks = new FakeProcesses().on(() => reply);
    const step = new ImagesStep({ repository: REPO, check: { web: CHECK } }, {
      git: () => git,
      registry: registry.opener(),
      releaseApps: async () => ({ project: 'acme', byTarget: { web: ['api', 'web'] } }),
      clock: fakeClock('2026-11-27T10:12:00Z'),
      run: checks.run,
    });
    const ctx = stepContext({ commit, env: ENV, targets: ['web'] });
    return { registry, checks, step, ctx };
  }

  it('runs the check on the local image after its build and before its push', async () => {
    const w = checkWorld({});
    const plan = await w.step.plan(w.ctx);
    const web = imagesOutputs(plan.outputs)?.images.web?.ref as string;
    await w.step.apply(plan, w.ctx);
    expect(w.registry.calls.filter((c) => c.endsWith(web))).toEqual([`lookup ${web}`, `load ${web}`, `build ${web}`]);
    expect(w.checks.calls).toEqual([{ command: join(w.ctx.root, CHECK.run), args: CHECK.args, cwd: w.ctx.root, env: { ...ENV, LW_IMAGE: web } }]);
    expect(w.ctx.lines).toContain(`check web: ${CHECK.run} ${CHECK.args.join(' ')}`);
  });

  it('stops the step before the push when the check exits 1', async () => {
    const w = checkWorld({ code: 1, stderr: 'webmail answers 500' });
    const plan = await w.step.plan(w.ctx);
    const web = imagesOutputs(plan.outputs)?.images.web?.ref as string;
    await expect(w.step.apply(plan, w.ctx)).rejects.toMatchObject({
      code: 'deploy.step.images.check',
      message: `the check of image web (${CHECK.run}) exited 1: webmail answers 500; ${web} is not pushed`,
    });
    expect([w.registry.images.has(web), w.registry.calls.includes(`build ${web}`)]).toEqual([false, false]);
  });

  it('fails the check of a registry that cannot build without a push', async () => {
    const w = checkWorld({}, new FakeRegistry());
    const plan = await w.step.plan(w.ctx);
    await expect(w.step.apply(plan, w.ctx)).rejects.toMatchObject({ code: 'deploy.step.images.check' });
    expect(w.checks.calls).toEqual([]);
  });

  it('refuses a check of a name that is no image of the project', async () => {
    const git = new FakeGitTree();
    const commit = git.commit(projectFiles());
    const step = new ImagesStep({ repository: REPO, check: { webmail: CHECK } }, { git: () => git, registry: new LoadingRegistry().opener(), releaseApps: async () => ({ project: 'acme', byTarget: { web: ['api', 'web'] } }) });
    await expect(step.plan(stepContext({ commit, env: ENV, targets: ['web'] }))).rejects.toMatchObject({ code: 'deploy.images.check', message: 'check names webmail, which is neither an app with an image nor an extra image (images: api, web)' });
  });
});

describe('ImagesStep Dockerfile inputs', () => {
  const files = { ...projectFiles(), 'brand/acme/brand.json': '{}\n', 'launchwright.config.ts': 'export default {};\n', 'env.toml': '\n', 'tsconfig.base.json': '{}\n', 'README.md': '# acme\n' };
  const extra = { admin: { dockerfile: 'Dockerfile.admin' } };
  const withAdmin = { releaseApps: async () => ({ project: 'acme', byTarget: { web: ['api', 'web'] }, images: { web: ['admin'] } }) };

  /** The images that get a new tag when one file changes, by the path of the file. */
  async function rebuilt(w: ReturnType<typeof world>, dockerfiles: Record<string, string>, changed: string[]) {
    const first = w.git.commit({ ...files, ...dockerfiles });
    const refs = async (commit: string) => imagesOutputs((await w.step.plan(w.ctx(commit))).outputs)?.images ?? {};
    const before = await refs(first);
    const out: Record<string, string[]> = {};
    for (const path of changed) {
      const after = await refs(w.git.commit({ [path]: '{ "changed": true }\n' }, first));
      out[path] = Object.keys(after).filter((name) => after[name]?.ref !== before[name]?.ref);
    }
    return out;
  }

  it('gives an app image a new tag when a file that only a COPY line names changes', async () => {
    const found = await rebuilt(world(), { 'apps/web/Dockerfile': 'FROM node:22\nCOPY brand/*/brand.json ./\n' }, ['brand/acme/brand.json', 'README.md']);
    expect(found).toEqual({ 'brand/acme/brand.json': ['web'], 'README.md': [] });
  });

  it('gives an extra image a new tag when a file that only a COPY line names changes', async () => {
    const found = await rebuilt(world({ extra }, withAdmin), { 'Dockerfile.admin': 'FROM nginx\nCOPY brand/acme /srv/\n' }, ['brand/acme/brand.json', 'README.md']);
    expect(found).toEqual({ 'brand/acme/brand.json': ['admin'], 'README.md': [] });
  });

  it('gives an image a new tag when the target of a copied link changes', async () => {
    const w = world();
    w.git.links.add('brand.json');
    const found = await rebuilt(w, { 'apps/web/Dockerfile': 'FROM node:22\nCOPY brand.json ./\n', 'brand.json': 'brand/acme/brand.json' }, ['brand/acme/brand.json', 'README.md']);
    expect(found).toEqual({ 'brand/acme/brand.json': ['web'], 'README.md': [] });
  });

  it('gives an image that copies the whole root context a new tag for the files that a boot reads', async () => {
    const boot = ['launchwright.config.ts', 'env.toml', 'tsconfig.base.json', 'contracts/stats.json'];
    const found = await rebuilt(world(), { 'apps/web/Dockerfile': 'FROM node:22\nCOPY . .\n', 'contracts/stats.json': '{}\n' }, [...boot, 'README.md']);
    expect(found).toEqual({ ...Object.fromEntries(boot.map((path) => [path, ['web']])), 'README.md': [] });
  });

  it('keeps the tag of an image whose COPY lines name only files that are inputs already', async () => {
    const w = world();
    const commit = w.git.commit({ ...files, 'apps/api/Dockerfile': 'FROM node:22\nCOPY package.json pnpm-lock.yaml ./\nCOPY packages/core packages/core\nCOPY $LW_APP_PATH $LW_APP_PATH\n' });
    const tree = await commitTree(w.git, commit);
    const declared = await appInputs(tree, await workspacePackages(tree), { app: 'api', path: 'apps/api', platforms: ['linux/amd64'] });
    expect(imagesOutputs((await w.step.plan(w.ctx(commit))).outputs)?.images.api?.ref).toBe(`${REPO}/acme-api:${declared.tag}`);
  });

  it('logs each layer finding and each unread line of an app and an extra image, and still plans the build', async () => {
    const w = world({ extra }, withAdmin);
    const ctx = w.ctx(w.git.commit({ ...files, 'apps/api/Dockerfile': 'FROM node:22\nCOPY . .\nRUN npm ci\n', 'Dockerfile.admin': 'FROM node:22\nARG LW_COMMIT\nRUN npm ci\nCOPY $THEME ./\n' }));
    expect((await w.step.plan(ctx)).state).toBe('planned');
    expect(ctx.lines).toEqual([
      expect.stringContaining('apps/api/Dockerfile image.layer-order: npm ci on line 3 runs after the COPY of the whole context on line 2'),
      expect.stringContaining('Dockerfile.admin line 4 copies $THEME'),
      expect.stringContaining('Dockerfile.admin image.stamp-order: npm ci on line 3 runs after ARG LW_COMMIT on line 2'),
    ]);
  });
});
