import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ENV_REGISTRY } from '@launchwrighthq/env';
import { type App, createApp, LaunchwrightError } from '@launchwrighthq/kernel';
import { FakeStorageDriver } from '@launchwrighthq/storage';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { DEPLOY, DEPLOY_STEPS, DEPLOY_TARGETS, deployCommand, deployProvider, FakeStep, type GitRunner, type RunRecord, type StaticSiteHost } from '../../../src/index.mts';
import { AwsTarget } from '../../../src/services/aws-drivers.mts';
import { gitRunStore, runRef } from '../../../src/services/git-run-store.mts';
import { FakeTerraform, memoryRunStore } from '../../../src/testing/index.mts';
import { ecsWorld, noSleep } from '../../support/worlds.mts';
import { fakeGit, HEAD_SHA } from '../../support/fake-git.mts';
import { FakeRemote } from '../../support/fake-remote.mts';
import { makeState } from '../../support/state-files.mts';
import { SEAL, STORED_AT, type StateProject, stateProject } from '../../support/state-project.mts';

/** A static site host that records each call, in the shape of `EdgeManager.deployStatic`. */
function host(): StaticSiteHost & { calls: Array<{ dir: string; opts: Record<string, unknown> }> } {
  const calls: Array<{ dir: string; opts: Record<string, unknown> }> = [];
  return {
    calls,
    async deployStatic(dir, opts) {
      calls.push({ dir, opts });
      return { project: opts.project, url: `https://${opts.project}.pages.test`, files: 3, uploaded: 1 };
    },
  };
}

function run(args: string[], extra: { staticSite?: StaticSiteHost; cwd?: string; archive?: { env: string; installed: boolean; store?: unknown } } = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const app = createApp({ providers: [], config: {} });
  const code = deployCommand.run(args, { app, out: (l) => out.push(l), err: (l) => err.push(l), ...extra });
  return { code, out, err };
}

describe('lw deploy static', () => {
  it('uploads the folder through the static site host and prints the URL', async () => {
    const h = host();
    const r = run(['static', 'dist/site', '--project', 'lw-site', '--provider', 'cloudflare', '--branch', 'main'], { staticSite: h, cwd: '/srv/app' });
    expect(await r.code).toBe(0);
    expect(h.calls).toEqual([{ dir: '/srv/app/dist/site', opts: { project: 'lw-site', provider: 'cloudflare', branch: 'main', includeIgnored: false, warn: expect.any(Function), report: expect.any(Function), retain: true } }]);
    expect(r.out).toEqual(['deployed lw-site: 3 files, 1 uploaded, https://lw-site.pages.test']);
  });

  it('passes --include-ignored to the static site host', async () => {
    const h = host();
    const r = run(['static', '/srv/site', '--project', 'lw-site', '--include-ignored'], { staticSite: h });
    expect(await r.code).toBe(0);
    expect(h.calls[0]?.opts.includeIgnored).toBe(true);
  });

  it('refuses a call without --project with a usage error', async () => {
    const r = run(['static', '/srv/site'], { staticSite: host() });
    expect(await r.code).toBe(2);
    expect(r.err[0]).toBe('--project is required');
  });

  it('names the edge module when no static site host is given', async () => {
    const r = run(['static', '/srv/site', '--project', 'lw-site']);
    expect(await r.code).toBe(2);
    expect(r.err).toEqual(['lw deploy static needs the edge module: run lw add edge and set edge.capabilities.staticSite']);
  });

  it('passes the archive of the CLI and --no-retain to the static site host', async () => {
    const h = host();
    const archive = { env: 'production', installed: true, store: {} };
    const r = run(['static', '/srv/site', '--project', 'lw-site', '--no-retain'], { staticSite: h, archive });
    expect(await r.code).toBe(0);
    expect(h.calls[0]?.opts).toMatchObject({ archive, retain: false });
  });

  it('prints the report lines, then each failure after the upload, and exits 1', async () => {
    const h: StaticSiteHost = {
      async deployStatic(_dir, opts) {
        opts.report?.('FAIL https://lw-site.pages.test/lw-probe-route 307 location / (redirect loop risk)');
        return { project: 'lw-site', url: 'https://lw-site.pages.test', files: 3, uploaded: 1, failures: ['the probe failed and lw-site is live. Roll back: deploy the previous build'] };
      },
    };
    const r = run(['static', '/srv/site', '--project', 'lw-site'], { staticSite: h });
    expect(await r.code).toBe(1);
    expect(r.out).toEqual(['FAIL https://lw-site.pages.test/lw-probe-route 307 location / (redirect loop risk)', 'deployed lw-site: 3 files, 1 uploaded, https://lw-site.pages.test']);
    expect(r.err).toEqual(['lw deploy static: the probe failed and lw-site is live. Roll back: deploy the previous build']);
  });

  it('sends the report lines to standard error with --json and keeps the retention field', async () => {
    const retention = { status: 'skipped' as const, merged: 0, archived: 0, pruned: 0, reason: 'no storage driver for env production' };
    const h: StaticSiteHost = {
      async deployStatic(_dir, opts) {
        opts.report?.('ok   https://lw-site.pages.test/ 200 text/html');
        return { project: 'lw-site', url: 'https://lw-site.pages.test', files: 3, uploaded: 1, retention };
      },
    };
    const r = run(['static', '/srv/site', '--project', 'lw-site', '--json'], { staticSite: h });
    expect(await r.code).toBe(0);
    expect(r.err).toEqual(['ok   https://lw-site.pages.test/ 200 text/html']);
    expect(JSON.parse(r.out[0] ?? '')).toMatchObject({ project: 'lw-site', retention });
  });

  it('turns an edge error before the upload into exit 1 with its code', async () => {
    const h: StaticSiteHost = {
      async deployStatic() {
        throw new LaunchwrightError('edge.retention.required', 'Retention of lw-site skipped and edge.retention.required is true, so nothing was uploaded');
      },
    };
    const r = run(['static', '/srv/site', '--project', 'lw-site'], { staticSite: h });
    expect(await r.code).toBe(1);
    expect(r.err).toEqual(['edge.retention.required: Retention of lw-site skipped and edge.retention.required is true, so nothing was uploaded']);
  });
});

const ENVIRONMENTS = `
[environments.production]
branch = "main"
targets = ["web"]

[[environments.production.steps]]
kind = "fake"
name = "images"
requires = ["GHCR_TOKEN"]
print = ["pushing with ghp_operator_token_1"]

[[environments.production.steps]]
kind = "fake"
name = "release"

[environments.staging]
branch = "staging"
extends = "production"
targets = ["stage"]
`;

const TARGETS = 'project = "acme"\n\n[targets.web]\ndriver = "fake"\n\n[targets.stage]\ndriver = "fake"\n';
const TOKEN = 'ghp_operator_token_1';
const ENV_TOML = '[keys.API_SECRET]\ntype = "string"\nsecret = true\napps = ["web"]\nblock = "App"\nsummary = "The secret of app web."\n';

describe('lw deploy run', () => {
  const apps: App[] = [];
  afterEach(async () => {
    for (const app of apps.splice(0)) await app.shutdown();
  });

  /** A project folder with both files, an app on it, and the fake steps that the run builds, by step name. */
  async function project(): Promise<{ app: App; built: Map<string, FakeStep[]> }> {
    const root = await tmpDir();
    await mkdir(join(root, 'deploy'));
    await writeFile(join(root, 'deploy', 'environments.toml'), ENVIRONMENTS);
    await writeFile(join(root, 'deploy', 'targets.toml'), TARGETS);
    await writeFile(join(root, 'env.toml'), ENV_TOML);
    const app = createApp({ providers: [deployProvider], config: { deploy: { root }, env: { files: [join(root, 'env.toml')] } } });
    await app.boot();
    apps.push(app);
    const built = new Map<string, FakeStep[]>();
    app.get(DEPLOY_STEPS).extend('fake', (cfg) => {
      const step = new FakeStep(cfg);
      const key = (cfg.print as string[] | undefined) ? 'images' : 'release';
      built.set(key, [...(built.get(key) ?? []), step]);
      return step;
    });
    return { app, built };
  }

  async function runIn(app: App, args: string[], extra: { values?: Record<string, string>; git?: GitRunner; store?: ReturnType<typeof memoryRunStore> | null } = {}) {
    const out: string[] = [];
    const err: string[] = [];
    const values = extra.values ?? { GHCR_TOKEN: TOKEN };
    const code = await deployCommand.run(['run', ...args], {
      app,
      out: (l) => out.push(l),
      err: (l) => err.push(l),
      runKeys: { values, operatorKeys: Object.keys(values), shellReplaced: ['GHCR_TOKEN'] },
      git: extra.git ?? fakeGit(),
      hostname: 'laptop',
      ...(extra.store === null ? {} : { runStore: extra.store ?? memoryRunStore() }),
    });
    return { code, out, err, record: JSON.parse(out.at(-1) ?? '{}') as RunRecord };
  }

  it('plans every step, prints one line per step and ends with the JSON record', async () => {
    const { app, built } = await project();
    const r = await runIn(app, ['production']);
    expect(r.code).toBe(0);
    expect(r.out.slice(0, -1)).toEqual(['  pushing with ***', 'images       planned      0.0s one change', 'release      planned      0.0s one change']);
    expect(r.record).toMatchObject({ environment: 'production', commit: HEAD_SHA, host: 'laptop', result: 'ok', apply: false, steps: [{ name: 'images', state: 'planned' }, { name: 'release', state: 'planned' }] });
    expect([...built.values()].flat().map((s) => s.calls)).toEqual([['plan'], ['plan']]);
  });

  it('loads the env registry that the release env of each app needs', async () => {
    // The CLI only registers the app for a run, so no boot of module env binds the registry.
    const { app } = await project();
    await runIn(app, ['production']);
    expect(app.get(ENV_REGISTRY).keys.map((k) => k.name)).toEqual(['API_SECRET']);
  });

  it('names each key that the shell replaced', async () => {
    const { app } = await project();
    expect((await runIn(app, ['production'])).err).toEqual(['the shell replaced key GHCR_TOKEN']);
  });

  it('prints only the record on stdout with --json', async () => {
    const { app } = await project();
    const r = await runIn(app, ['production', '--apply', '--json']);
    expect(r.code).toBe(0);
    expect(r.out).toHaveLength(1);
    expect(r.record.steps.map((s) => s.state)).toEqual(['changed', 'changed']);
  });

  it('gives each environment its own targets from one file', async () => {
    const { app, built } = await project();
    await runIn(app, ['production'], { git: fakeGit() });
    await runIn(app, ['staging'], { git: fakeGit() });
    expect(built.get('release')?.map((s) => [s.contexts[0]?.environment, s.contexts[0]?.targets])).toEqual([
      ['production', ['web']],
      ['staging', ['stage']],
    ]);
  });

  it('runs only the steps that --only names', async () => {
    const { app } = await project();
    const r = await runIn(app, ['production', '--only', 'release']);
    expect(r.record.steps.map((s) => s.name)).toEqual(['release']);
  });

  it('stops before step 1 and names a missing key with exit 2', async () => {
    const { app, built } = await project();
    const r = await runIn(app, ['production', '--apply'], { values: {} });
    expect(r.code).toBe(2);
    expect(r.err.at(-1)).toBe('deploy.run.keys: missing keys: GHCR_TOKEN. Set them in .env.ci, the --env-file, LW_CI_SECRETS or the shell.');
    expect(built.size).toBe(2);
    expect([...built.values()].flat().flatMap((s) => s.calls)).toEqual([]);
  });

  it('refuses an unpushed commit unless --allow-unpushed is given', async () => {
    const { app } = await project();
    const refused = await runIn(app, ['production'], { git: fakeGit({ pushed: false }) });
    const allowed = await runIn(app, ['production', '--allow-unpushed'], { git: fakeGit({ pushed: false }) });
    expect([refused.code, refused.err.at(-1)?.split(':')[0]]).toEqual([2, 'deploy.run.unpushed']);
    expect([allowed.code, allowed.record.allowUnpushed]).toEqual([0, true]);
  });

  it('refuses a dirty working tree and names the files', async () => {
    const { app } = await project();
    const r = await runIn(app, ['production'], { git: fakeGit({ dirty: ['apps/api/src/main.mts'] }) });
    expect([r.code, r.err.at(-1)]).toEqual([2, 'deploy.run.dirty: the working tree differs from HEAD in apps/api/src/main.mts. Commit or restore them, then run again.']);
  });

  it('keeps the lock and the log in refs on origin by default', async () => {
    const { app } = await project();
    const remote = new FakeRemote();
    const r = await runIn(app, ['production', '--apply'], { store: null, git: remote.clone(fakeGit()) });
    expect(r.code).toBe(0);
    expect([...remote.refs.keys()]).toEqual([runRef('production', 'log')]);
    expect((await gitRunStore(remote.clone()).log.read('production')).map((x) => x.run)).toEqual([r.record.run]);
  });

  it('refuses a run while another run holds the lock on origin, and names it', async () => {
    const { app, built } = await project();
    const remote = new FakeRemote();
    await gitRunStore(remote.clone()).lock.acquire('production', { run: 'r-20261127-0900-ffff', host: 'ci', commit: HEAD_SHA, startedAt: '2026-11-27T09:00:00.000Z' });
    const r = await runIn(app, ['production', '--apply'], { store: null, git: remote.clone(fakeGit()) });
    expect([r.code, r.err.at(-1)]).toEqual([2, 'deploy.run.locked: environment production is locked by run r-20261127-0900-ffff on ci since 2026-11-27T09:00:00.000Z. Wait for it, or pass --break-lock when it is stale.']);
    expect([...built.values()].flat().flatMap((s) => s.calls)).toEqual([]);
  });

  it('refuses an apply run before step 1 when origin denies the lock push', async () => {
    const { app, built } = await project();
    const remote = new FakeRemote();
    remote.denyPush = 'remote: Permission to acme/app.git denied to bot.\n';
    const r = await runIn(app, ['production', '--apply'], { store: null, git: remote.clone(fakeGit()) });
    expect([r.code, r.err.at(-1)?.split(':')[0]]).toEqual([2, 'deploy.run.origin']);
    expect(r.err.at(-1)).toContain('Permission to acme/app.git denied to bot.');
    expect([...built.values()].flat().flatMap((s) => s.calls)).toEqual([]);
  });

  it('runs a project step kind that a provider adds with DeployStepManager.extend', async () => {
    const { app } = await project();
    await writeFile(join(app.get(DEPLOY).root, 'deploy', 'environments.toml'), '[environments.production]\ntargets = ["web"]\n\n[[environments.production.steps]]\nkind = "vm"\nname = "vms"\nrequires = ["VM_API_TOKEN"]\n');
    const vms: FakeStep[] = [];
    app.get(DEPLOY_STEPS).extend('vm', (cfg) => {
      const step = new FakeStep(cfg);
      vms.push(step);
      return step;
    });
    const r = await runIn(app, ['production', '--apply'], { values: { VM_API_TOKEN: 'vm-token-1' } });
    expect([r.code, r.record.steps.map((s) => `${s.kind} ${s.name} ${s.state}`), vms.flatMap((s) => s.calls)]).toEqual([0, ['vm vms changed'], ['plan', 'apply']]);
  });

  it('refuses --to without --rollback as a usage error', async () => {
    const { app } = await project();
    const r = await runIn(app, ['production', '--to', 'r-1']);
    expect([r.code, r.err[0]]).toEqual([2, '--to goes with --rollback']);
  });

  it('exits 1 when a step fails and records the failure', async () => {
    const { app } = await project();
    app.get(DEPLOY_STEPS).extend('fake', (cfg) => new FakeStep({ ...cfg, fail: 'apply' }));
    const r = await runIn(app, ['production', '--apply']);
    expect([r.code, r.record.result, r.record.steps.map((s) => s.state)]).toEqual([1, 'failed', ['failed', 'skipped']]);
  });
});

describe('lw deploy state', () => {
  const apps: App[] = [];
  afterEach(async () => {
    for (const app of apps.splice(0)) await app.shutdown();
  });

  async function stateIn(p: StateProject, args: string[], extra: { prompt?: (question: string) => Promise<string> } = {}) {
    const app = createApp({ providers: [deployProvider], config: { deploy: { root: p.root } } });
    await app.boot();
    apps.push(app);
    const out: string[] = [];
    const err: string[] = [];
    const code = await deployCommand.run(['state', ...args], {
      app,
      out: (l) => out.push(l),
      err: (l) => err.push(l),
      runKeys: { values: { TFSTATE_SEAL_KEY: SEAL }, operatorKeys: ['TFSTATE_SEAL_KEY'] },
      stateOptions: { terraform: () => p.tf, state: { storageFor: () => p.storage } },
      ...extra,
    });
    return { code, out, err, pushes: p.tf.calls.filter((c) => c.verb === 'state-push').map((c) => c.force) };
  }

  it('prints behind for a required mirror one serial back and exits 1', async () => {
    const p = await stateProject({ primary: { serial: 5 }, copies: [{ serial: 4 }] });
    const r = await stateIn(p, ['status', 'production', '--json']);
    const report = JSON.parse(r.out[0] ?? '{}') as { ok: boolean; rows: Array<{ store: string; status: string; serial: number }> };
    expect([r.code, report.ok, report.rows.map((row) => `${row.store} ${row.status} ${row.serial}`)]).toEqual([1, false, ['primary ok 5', 'copy behind 4']]);
  });

  it('prints one line per store and exits 0 when every mirror is ok', async () => {
    const p = await stateProject({ primary: { serial: 4 }, copies: [{ serial: 4 }] });
    const r = await stateIn(p, ['status', 'production']);
    expect([r.code, r.out]).toEqual([0, ['app primary: ok, serial 4, lineage lineage-a', `app copy (required): ok, serial 4, lineage lineage-a, at ${STORED_AT.toISOString()}`]]);
  });

  it('restores from a mirror with --yes and pushes without -force', async () => {
    const p = await stateProject({ primary: { serial: 3 }, copies: [{ serial: 4 }] });
    const r = await stateIn(p, ['restore', 'production', '--root', 'app', '--from', 'copy', '--yes']);
    // The restore takes the serial above the newest copy (4), so the mirror gets a new copy.
    expect([r.code, r.pushes, r.out.at(-1)]).toEqual([0, [false], 'mirror copy: written serial 5']);
  });

  it('asks on the terminal for --force also with --yes and pushes with -force', async () => {
    const p = await stateProject({ primary: { serial: 9 }, copies: [{ serial: 4 }] });
    const questions: string[] = [];
    const prompt = async (question: string): Promise<string> => (questions.push(question), 'yes');
    const r = await stateIn(p, ['restore', 'production', '--root', 'app', '--from', 'copy', '--force', '--yes'], { prompt });
    expect([r.code, r.pushes, questions]).toEqual([0, [true], ['Replace the primary state with -force? Type yes: ']]);
  });

  it('pushes nothing and exits 1 when the answer is not yes', async () => {
    const p = await stateProject({ primary: { serial: 3 }, copies: [{ serial: 4 }] });
    const r = await stateIn(p, ['restore', 'production', '--root', 'app', '--from', 'copy'], { prompt: async () => 'no' });
    expect([r.code, r.pushes, r.err]).toEqual([1, [], ['state restore: not confirmed, nothing was pushed']]);
  });

  it('restores a state file with a relative path from the project root', async () => {
    const p = await stateProject({ primary: null, copies: [] });
    await writeFile(join(p.root, 'old.tfstate'), makeState({ serial: 7 }));
    const r = await stateIn(p, ['restore', 'production', '--root', 'app', '--file', 'old.tfstate', '--yes']);
    expect([r.code, r.pushes, r.out.at(-1)]).toEqual([0, [false], 'mirror copy: written serial 7']);
  });

  it.each([
    [['status'], 'state status needs an environment or an aws target'],
    [['check', 'production'], 'unknown state subcommand check'],
    [['restore', 'production', '--from', 'copy', '--yes'], 'state restore needs --root <root>'],
    [['restore', 'production', '--root', 'app', '--yes'], 'state restore needs --from <mirror> or --file <path>, and not both'],
    [['restore', 'production', '--root', 'app', '--from', 'copy', '--file', 'x.tfstate', '--yes'], 'state restore needs --from <mirror> or --file <path>, and not both'],
    [['restore', 'production', '--root', 'app', '--file', 'x.tfstate', '--serial', '3', '--yes'], '--serial goes with --from'],
    [['restore', 'production', '--root', 'app', '--from', 'copy', '--serial', 'x', '--yes'], '--serial must be a whole number'],
    [['restore', 'production', '--root', 'app', '--from', 'copy'], 'state restore needs a terminal for the confirmation, or --yes'],
    [['restore', 'production', '--root', 'app', '--from', 'copy', '--force', '--yes'], 'state restore --force needs the confirmation on a terminal'],
  ])('refuses the arguments %j with a usage error', async (args, problem) => {
    const p = await stateProject({ copies: [{ serial: 4 }] });
    const r = await stateIn(p, args);
    expect([r.code, r.err[0], r.pushes]).toEqual([2, problem, []]);
  });

  it('exits 2 with the code for a name that is no environment and no aws target', async () => {
    const p = await stateProject();
    const r = await stateIn(p, ['status', 'web']);
    expect([r.code, r.err[0]?.split(':')[0]]).toEqual([2, 'deploy.state.unknown']);
  });
});

const AWS_TARGETS = (state: string): string => `project = "acme"

[targets.cloud]
driver = "aws"
region = "eu-west-1"
wait = { attempts = 3, intervalMs = 0 }

[targets.cloud.state]
${state}
`;
const MIRRORED = 'bucket = "acme-tfstate"\n\n[[targets.cloud.state.mirrors]]\nname = "copy"\ndriver = "fake"\n';
const AWS_KEYS = { TFSTATE_SEAL_KEY: SEAL };
const digestOf = (c: string): string => `sha256:${c.repeat(64)}`;

describe('lw deploy plan, apply and rollback of an aws target with a state table', () => {
  const apps: App[] = [];
  afterEach(async () => {
    for (const app of apps.splice(0)) await app.shutdown();
  });

  /** A project with aws target `cloud` on fake Terraform and fake ECS, and its mirror store. */
  async function awsProject(state = MIRRORED) {
    const root = await tmpDir();
    await mkdir(join(root, 'deploy'));
    await writeFile(join(root, 'deploy', 'targets.toml'), AWS_TARGETS(state));
    const tf = new FakeTerraform();
    tf.outputs = { ecs_cluster: 'acme', ecs_service: 'acme' };
    const ecs = ecsWorld();
    tf.onApply = (vars) => void (ecs.state.digest = String(vars.image).split('@')[1] ?? null);
    return { root, tf, ecs, storage: new FakeStorageDriver() };
  }

  async function awsIn(p: Awaited<ReturnType<typeof awsProject>>, args: string[], keys: Record<string, string> | null = AWS_KEYS) {
    const app = createApp({ providers: [deployProvider], config: { deploy: { root: p.root } } });
    await app.boot();
    apps.push(app);
    // `lw deploy state` reads the config of the deferred aws target and takes its fakes from stateOptions.
    if (args[0] !== 'state') app.get(DEPLOY_TARGETS).extend('aws', (cfg) => new AwsTarget(cfg, { terraform: p.tf, ecs: p.ecs.ecs, sleep: noSleep, state: { storageFor: () => p.storage } }));
    const out: string[] = [];
    const err: string[] = [];
    const code = await deployCommand.run(args, {
      app,
      out: (l) => out.push(l),
      err: (l) => err.push(l),
      ...(keys === null ? {} : { runKeys: { values: keys, operatorKeys: Object.keys(keys) } }),
      stateOptions: { terraform: () => p.tf, state: { storageFor: () => p.storage } },
    });
    return { code, out, err, failed: err[0]?.split(':')[0] };
  }

  const release = (c: string): string[] => ['--image', 'ghcr.io/acme/app:1', '--digest', digestOf(c)];

  it('passes the empty-primary guard of lw deploy plan only with --allow-empty-state', async () => {
    const p = await awsProject();
    p.tf.state = makeState({ serial: 7, resources: 3 });
    expect((await awsIn(p, ['plan', 'cloud', ...release('a')])).code).toBe(0);
    p.tf.state = null;
    const stopped = await awsIn(p, ['plan', 'cloud', ...release('a')]);
    expect([stopped.code, stopped.failed]).toEqual([2, 'deploy.state.empty-primary']);
    expect((await awsIn(p, ['plan', 'cloud', ...release('a'), '--allow-empty-state'])).code).toBe(0);
  });

  it.each([
    ['plan', ['plan', 'cloud', ...release('a')]],
    ['apply', ['apply', 'cloud', ...release('a')]],
    ['state status', ['state', 'status', 'cloud']],
  ])('exits 2 with deploy.state.seal-key from lw deploy %s without the seal key in the run keys', async (_, args) => {
    const p = await awsProject();
    p.tf.state = makeState({ serial: 7 });
    expect(await awsIn(p, args, {})).toMatchObject({ code: 2, failed: 'deploy.state.seal-key' });
  });

  it('gives the run keys to the plan of lw deploy rollback', async () => {
    const p = await awsProject();
    p.tf.state = makeState({ serial: 7 });
    expect((await awsIn(p, ['apply', 'cloud', ...release('a'), '--id', 'r1'])).code).toBe(0);
    expect((await awsIn(p, ['apply', 'cloud', ...release('b'), '--id', 'r2'])).code).toBe(0);
    expect(await awsIn(p, ['rollback', 'cloud'], {})).toMatchObject({ code: 2, failed: 'deploy.state.seal-key' });
    expect(await awsIn(p, ['rollback', 'cloud'])).toMatchObject({ code: 0 });
    expect(p.ecs.state.digest).toBe(digestOf('a'));
  });

  it('exits 2 for a driver setting in a state table without driver', async () => {
    const p = await awsProject('bucket = "acme-tfstate"\nlock = "lockfile"\n');
    const r = await awsIn(p, ['plan', 'cloud', ...release('a')]);
    expect([r.code, r.failed]).toEqual([2, 'deploy.target.config']);
    expect(r.err[0]).toContain('state.lock: the state table without driver takes only');
  });

  it('gives the run keys to the init before the outputs that lw deploy status reads', async () => {
    const p = await awsProject('driver = "digitalocean"\nbucket = "acme-tfstate"\nregion = "fra1"\n');
    p.tf.cacheBackend = true;
    const keys = { SPACES_ACCESS_KEY_ID: 'spaces-access-0001', SPACES_SECRET_ACCESS_KEY: 'spaces-secret-0001' };
    expect((await awsIn(p, ['apply', 'cloud', ...release('a')], keys)).code).toBe(0);
    expect(await awsIn(p, ['status', 'cloud'], {})).toMatchObject({ code: 2, failed: 'deploy.state.env' });
    expect(await awsIn(p, ['status', 'cloud'], keys)).toMatchObject({ code: 0 });
  });
});
