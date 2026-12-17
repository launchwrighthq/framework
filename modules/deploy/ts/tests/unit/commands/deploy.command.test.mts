import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ENV_REGISTRY } from '@launchwrighthq/env';
import { type App, CLOCK, createApp, LaunchwrightError } from '@launchwrighthq/kernel';
import { FakeStorageDriver } from '@launchwrighthq/storage';
import { fakeClock, tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { DEPLOY, DEPLOY_STEPS, DEPLOY_TARGETS, deployCommand, deployProvider, FakeStep, type GitRunner, LocalRunStore, type RunRecord, type StaticSiteHost, stepLine } from '../../../src/index.mts';
import { AwsTarget } from '../../../src/services/aws-drivers.mts';
import { gitRunStore, runRecordRef, runRef } from '../../../src/drivers/run-store/git.mts';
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
  async function project(runStore?: Record<string, unknown>): Promise<{ app: App; built: Map<string, FakeStep[]> }> {
    const root = await tmpDir();
    await mkdir(join(root, 'deploy'));
    await writeFile(join(root, 'deploy', 'environments.toml'), ENVIRONMENTS);
    await writeFile(join(root, 'deploy', 'targets.toml'), TARGETS);
    await writeFile(join(root, 'env.toml'), ENV_TOML);
    const app = createApp({ providers: [deployProvider], config: { deploy: { root, ...(runStore ? { runStore } : {}) }, env: { files: [join(root, 'env.toml')] } } });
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
    expect(r.out.slice(0, -1)).toEqual([
      stepLine('images', 'started', null, 'images'),
      '  pushing with ***',
      stepLine('images', 'planned', 0, 'images: one change'),
      stepLine('release', 'started', null, 'release'),
      stepLine('release', 'planned', 0, 'release: one change'),
    ]);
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

  it('keeps the lock, the log and the live record in refs on origin by default', async () => {
    const { app } = await project();
    const remote = new FakeRemote();
    const r = await runIn(app, ['production', '--apply'], { store: null, git: remote.clone(fakeGit()) });
    expect(r.code).toBe(0);
    expect([...remote.refs.keys()].sort()).toEqual([runRef('production', 'log'), runRecordRef('production', r.record.run)]);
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
    expect([r.code, r.err.at(-1)?.split(':')[0]]).toEqual([2, 'deploy.run.store']);
    expect(r.err.at(-1)).toContain('Permission to acme/app.git denied to bot.');
    expect([...built.values()].flat().flatMap((s) => s.calls)).toEqual([]);
  });

  it('keeps the lock and the log in the store that deploy.runStore names', async () => {
    const dir = await tmpDir();
    const { app } = await project({ default: 'local', drivers: { local: { dir } } });
    const r = await runIn(app, ['production', '--apply'], { store: null });
    const store = new LocalRunStore({ dir }, { git: fakeGit(), root: app.get(DEPLOY).root });
    expect([r.code, (await store.log.read('production')).map((x) => x.run)]).toEqual([0, [r.record.run]]);
  });

  it('stops before step 1 with deploy.run.store when the configured store cannot start', async () => {
    const { app, built } = await project({ default: 's3' });
    const r = await runIn(app, ['production', '--apply'], { store: null });
    expect([r.code, r.err.at(-1)]).toEqual([2, 'deploy.run.store: run store s3: deploy.runStore.drivers.s3.bucket is not set. Set it in the deploy config section before the run.']);
    expect([...built.values()].flat().flatMap((s) => s.calls)).toEqual([]);
  });

  it('plans with no store built, so a store that cannot start does not stop a plan run', async () => {
    const { app, built } = await project({ default: 's3' });
    const r = await runIn(app, ['production'], { store: null });
    expect([r.code, r.record.apply, [...built.values()].flat().flatMap((s) => s.calls)]).toEqual([0, false, ['plan', 'plan']]);
  });

  it('gives the engine the keepRuns of deploy.runStore, so the store keeps that many runs', async () => {
    // The default keeps 20 runs, so two runs stay unless the override reaches the prune.
    const { app } = await project({ keepRuns: 1 });
    const store = memoryRunStore();
    await runIn(app, ['production', '--apply'], { store });
    await runIn(app, ['production', '--apply'], { store });
    expect([store.log.records.get('production')?.length, store.live.get('production')?.size]).toEqual([2, 1]);
  });

  it('counts the keys of the run store as required keys of an apply run', async () => {
    const { app, built } = await project();
    const store = memoryRunStore({ requires: ['RUNS_BUCKET_KEY'] });
    const plan = await runIn(app, ['production'], { store });
    const applied = await runIn(app, ['production', '--apply'], { store });
    expect([plan.code, applied.code, applied.err.at(-1)]).toEqual([0, 2, 'deploy.run.keys: missing keys: RUNS_BUCKET_KEY. Set them in .env.ci, the --env-file, LW_CI_SECRETS or the shell.']);
    expect([...built.values()].flat().flatMap((s) => s.calls)).toEqual(['plan', 'plan']);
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

  it('runs a forced restore without a terminal when --confirm-lineage names the lineage of the primary', async () => {
    const p = await stateProject({ primary: { serial: 9 }, copies: [{ serial: 4 }] });
    const r = await stateIn(p, ['restore', 'production', '--root', 'app', '--from', 'copy', '--force', '--yes', '--confirm-lineage', 'lineage-a']);
    expect([r.code, r.pushes]).toEqual([0, [true]]);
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
    [['restore', 'production', '--root', 'app', '--from', 'copy', '--force', '--yes'], 'state restore --force needs the confirmation on a terminal, or --yes with --confirm-lineage <primary lineage|none>'],
    [['restore', 'production', '--root', 'app', '--from', 'copy', '--yes', '--confirm-lineage', 'none'], '--confirm-lineage goes with --force --yes'],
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

const COMMIT = 'abcdef1234567890abcdef1234567890abcdef12';

function makeRunRecord(run: string, environment: string, fields: Partial<RunRecord>): RunRecord {
  return { run, environment, commit: COMMIT, host: 'ci', result: 'ok', apply: true, startedAt: '2026-12-15T10:00:00.000Z', steps: [], releases: {}, ...fields };
}

/** A live run at `migrate` with a heartbeat 30 seconds old at the clock of the app. */
const RUNNING = makeRunRecord('r-20261215-1012-a1b2', 'production', {
  host: 'laptop',
  result: 'running',
  startedAt: '2026-12-15T10:12:00.000Z',
  heartbeatAt: '2026-12-15T10:19:30.000Z',
  steps: [
    { name: 'images', kind: 'images', state: 'changed', ms: 4000, summary: 'one change' },
    { name: 'migrate', kind: 'migrate', state: 'running', ms: 0 },
    { name: 'release', kind: 'release', state: 'queued', ms: 0 },
  ],
});
/** A live run of the new engine: titles, and a milestone of the running step. */
const SEEDING = makeRunRecord('r-20261215-1015-0a0b', 'production', {
  host: 'laptop',
  result: 'running',
  startedAt: '2026-12-15T10:15:00.000Z',
  heartbeatAt: '2026-12-15T10:19:50.000Z',
  steps: [
    { name: 'migrate', kind: 'migrate', state: 'changed', ms: 4200, title: 'Database migration', summary: '3 applied', progress: { text: 'applied 0014_index', at: '2026-12-15T10:15:04.000Z' } },
    { name: 'seed-tags', kind: 'command', state: 'running', ms: 0, title: 'Seeding tags', progress: { text: 'Seeded 40 of 120 categories', at: '2026-12-15T10:19:42.000Z' } },
    { name: 'release', kind: 'release', state: 'queued', ms: 0, title: 'Releasing' },
  ],
});
/** A failed run of the new engine, with the last milestone of its failed step. */
const FAILED_AT = makeRunRecord('r-20261215-0930-cd34', 'production', {
  result: 'failed',
  startedAt: '2026-12-15T09:30:00.000Z',
  finishedAt: '2026-12-15T09:31:00.000Z',
  steps: [{ name: 'migrate', kind: 'migrate', state: 'failed', ms: 60000, title: 'Database migration', error: 'lw db migrate failed (exit 1)', progress: { text: 'applying 0013_slugs', at: '2026-12-15T09:30:30.000Z' } }],
});
/** A live run whose last heartbeat is 75 minutes old. */
const LOST = makeRunRecord('r-20261215-0900-c3d4', 'production', {
  host: 'laptop',
  result: 'running',
  startedAt: '2026-12-15T09:00:00.000Z',
  heartbeatAt: '2026-12-15T09:05:00.000Z',
  steps: [{ name: 'migrate', kind: 'migrate', state: 'running', ms: 0 }],
});
const FAILED = makeRunRecord('r-20261214-1500-e5f6', 'staging', {
  result: 'failed',
  startedAt: '2026-12-14T15:00:00.000Z',
  finishedAt: '2026-12-14T15:01:05.000Z',
  steps: [
    { name: 'images', kind: 'images', state: 'changed', ms: 30000 },
    { name: 'release', kind: 'release', state: 'failed', ms: 35000, error: 'deploy.target.unreachable: web is down' },
  ],
});
/** A record of the engine before live writes: no finish time, so the step times give the duration. */
const OLD_OK = makeRunRecord('r-20261213-0800-0007', 'staging', {
  startedAt: '2026-12-13T08:00:00.000Z',
  steps: [
    { name: 'images', kind: 'images', state: 'unchanged', ms: 2000 },
    { name: 'release', kind: 'release', state: 'changed', ms: 3000 },
  ],
});

/** A store that holds the four runs, and a log of step migrate of the running run. */
async function filledStore(): Promise<ReturnType<typeof memoryRunStore>> {
  const store = memoryRunStore();
  await store.write('production', RUNNING);
  await store.write('production', LOST);
  await store.log.append('staging', OLD_OK);
  await store.log.append('staging', FAILED);
  await store.writeLog('production', RUNNING.run, 'migrate', 'applying 0042_users\napplied 0042_users\n');
  return store;
}

describe('lw deploy runs', () => {
  const apps: App[] = [];
  afterEach(async () => {
    for (const app of apps.splice(0)) await app.shutdown();
  });

  async function project(runStore?: Record<string, unknown>): Promise<App> {
    const root = await tmpDir();
    await mkdir(join(root, 'deploy'));
    await writeFile(join(root, 'deploy', 'targets.toml'), 'project = "acme"\n\n[targets.web]\ndriver = "fake"\n');
    const app = createApp({ providers: [deployProvider], config: { deploy: { root, ...(runStore ? { runStore } : {}) } } });
    app.instance(CLOCK, fakeClock('2026-12-15T10:20:00Z'));
    await app.boot();
    apps.push(app);
    return app;
  }

  async function runs(app: App, args: string[], store?: ReturnType<typeof memoryRunStore> | null) {
    const out: string[] = [];
    const err: string[] = [];
    const code = await deployCommand.run(['runs', ...args], {
      app,
      out: (l) => out.push(l),
      err: (l) => err.push(l),
      git: fakeGit(),
      ...(store === null || store === undefined ? {} : { runStore: store }),
    });
    return { code, out, err, words: out.map((l) => l.split(/\s+/)) };
  }

  it('prints one line per run of every environment, newest first, with verdict, step, host, commit, start and duration', async () => {
    const r = await runs(await project(), [], await filledStore());
    expect([r.code, r.err]).toEqual([0, []]);
    expect(r.words).toEqual([
      [RUNNING.run, 'production', 'running', 'migrate', 'laptop', 'abcdef1', RUNNING.startedAt, '8m00s'],
      [LOST.run, 'production', 'lost', 'migrate', 'laptop', 'abcdef1', LOST.startedAt, '5m00s', 'heartbeat', LOST.heartbeatAt],
      [FAILED.run, 'staging', 'failed', 'release', 'ci', 'abcdef1', FAILED.startedAt, '1m05s', ...(FAILED.steps[1]?.error ?? '').split(' ')],
      [OLD_OK.run, 'staging', 'ok', '-', 'ci', 'abcdef1', OLD_OK.startedAt, '5s'],
    ]);
  });

  it('ends the line of a failed run with the error of its failed step', async () => {
    const r = await runs(await project(), ['staging'], await filledStore());
    expect(r.out[0]?.split(' 1m05s ')[1]).toBe(FAILED.steps[1]?.error);
  });

  it('ends the line of a lost run with the time of its last heartbeat', async () => {
    const r = await runs(await project(), ['production'], await filledStore());
    expect(r.out[1]?.split(' 5m00s ')[1]).toBe(`heartbeat ${LOST.heartbeatAt}`);
  });

  it('reads one environment and keeps the newest --limit runs', async () => {
    const r = await runs(await project(), ['production', '--limit', '1'], await filledStore());
    expect([r.code, r.words.map((w) => w[0])]).toEqual([0, [RUNNING.run]]);
  });

  it('prints one JSON array of the records, each with its verdict, with --json', async () => {
    const r = await runs(await project(), ['--json'], await filledStore());
    expect([r.code, r.out.length]).toEqual([0, 1]);
    const read = JSON.parse(r.out[0] ?? '') as Array<RunRecord & { verdict: string }>;
    expect(read.map((x) => [x.run, x.result, x.verdict])).toEqual([
      [RUNNING.run, 'running', 'running'],
      [LOST.run, 'running', 'lost'],
      [FAILED.run, 'failed', 'failed'],
      [OLD_OK.run, 'ok', 'ok'],
    ]);
    expect(read[0]).toEqual({ ...RUNNING, verdict: 'running' });
  });

  it('adds one line per step of the run that --run names, as lw deploy run prints them', async () => {
    const r = await runs(await project(), ['production', '--run', RUNNING.run], await filledStore());
    expect(r.code).toBe(0);
    expect(r.words[0]?.slice(0, 4)).toEqual([RUNNING.run, 'production', 'running', 'migrate']);
    expect(r.out.slice(1)).toEqual([stepLine('images', 'changed', 4000, 'one change'), stepLine('migrate', 'running', null), stepLine('release', 'queued', null)]);
  });

  it('prints the error of a failed step in its step line', async () => {
    const r = await runs(await project(), ['staging', '--run', FAILED.run], await filledStore());
    expect(r.out.at(-1)).toBe(stepLine('release', 'failed', 35000, 'deploy.target.unreachable: web is down'));
  });

  /** The store of the four runs, with the two runs of the new engine and the step logs of SEEDING. */
  async function milestoneStore(): Promise<ReturnType<typeof memoryRunStore>> {
    const store = await filledStore();
    await store.write('production', SEEDING);
    await store.log.append('production', FAILED_AT);
    await store.writeLog('production', SEEDING.run, 'migrate', `${stepLine('migrate', 'started', null, 'Database migration')}\n  > applying 0014_index\nraw output\n  > applied 0014_index\n`);
    await store.writeLog('production', SEEDING.run, 'seed-tags', `${stepLine('seed-tags', 'started', null, 'Seeding tags')}\n  > Seeded 40 of 120 categories\n`);
    return store;
  }

  it('names the latest milestone of a running and of a failed step in the run line', async () => {
    const r = await runs(await project(), ['production'], await milestoneStore());
    const line = (run: string): string => r.out.find((l) => l.startsWith(run)) ?? '';
    expect(line(SEEDING.run)).toContain(` running seed-tags: Seeded 40 of 120 categories ${'laptop'.padEnd(12)} `);
    expect(line(FAILED_AT.run)).toContain(` failed  migrate: applying 0013_slugs ${'ci'.padEnd(12)} `);
  });

  it('prints the latest milestone of each step in the view of one run', async () => {
    const r = await runs(await project(), ['production', '--run', SEEDING.run], await milestoneStore());
    expect(r.out.slice(1)).toEqual([
      stepLine('migrate', 'changed', 4200, 'Database migration: 3 applied'),
      stepLine('seed-tags', 'running', null, 'Seeded 40 of 120 categories'),
      stepLine('release', 'queued', null),
    ]);
  });

  it('prints the done text of a changed step in the view of one run', async () => {
    const store = await milestoneStore();
    const steps = SEEDING.steps.map((s) => (s.name === 'migrate' ? { ...s, done: 'Database migration success' } : s));
    await store.write('production', { ...SEEDING, steps });
    const r = await runs(await project(), ['production', '--run', SEEDING.run], store);
    expect(r.out[1]).toBe(stepLine('migrate', 'changed', 4200, 'Database migration success'));
  });

  it('prints the error after the latest milestone of a failed step in the view of one run', async () => {
    const r = await runs(await project(), ['production', '--run', FAILED_AT.run], await milestoneStore());
    expect(r.out.at(-1)).toBe(stepLine('migrate', 'failed', 60000, 'after "applying 0013_slugs": lw db migrate failed (exit 1)'));
  });

  it('prints every milestone of each step under its line with --milestones', async () => {
    const r = await runs(await project(), ['production', '--run', SEEDING.run, '--milestones'], await milestoneStore());
    expect(r.out.slice(1)).toEqual([
      stepLine('migrate', 'changed', 4200, 'Database migration: 3 applied'),
      '  > applying 0014_index',
      '  > applied 0014_index',
      stepLine('seed-tags', 'running', null, 'Seeded 40 of 120 categories'),
      '  > Seeded 40 of 120 categories',
      stepLine('release', 'queued', null),
    ]);
  });

  it('adds the milestones of each step to the JSON record with --json --milestones', async () => {
    const r = await runs(await project(), ['production', '--run', SEEDING.run, '--milestones', '--json'], await milestoneStore());
    const read = JSON.parse(r.out[0] ?? '') as Array<RunRecord & { steps: Array<{ name: string; milestones: Array<{ text: string }> }> }>;
    expect(read[0]?.steps.map((s) => [s.name, s.milestones])).toEqual([
      ['migrate', [{ text: 'applying 0014_index' }, { text: 'applied 0014_index' }]],
      ['seed-tags', [{ text: 'Seeded 40 of 120 categories' }]],
      ['release', []],
    ]);
    expect(read[0]?.steps[1]).toMatchObject({ title: 'Seeding tags', progress: SEEDING.steps[1]?.progress });
  });

  it('finds a finished run in the log past the runs that the store keeps', async () => {
    const r = await runs(await project({ keepRuns: 1 }), ['staging', '--run', OLD_OK.run, '--json'], await filledStore());
    expect([r.code, (JSON.parse(r.out[0] ?? '') as RunRecord[]).map((x) => x.run)]).toEqual([0, [OLD_OK.run]]);
  });

  it('prints the stored log of a step with --log', async () => {
    const r = await runs(await project(), ['production', '--run', RUNNING.run, '--log', 'migrate'], await filledStore());
    expect([r.code, r.out]).toEqual([0, ['applying 0042_users', 'applied 0042_users']]);
  });

  it('exits 1 and names the store when it holds no such run or step log', async () => {
    const app = await project();
    const store = await filledStore();
    const run = await runs(app, ['production', '--run', 'r-20261201-0000-ffff'], store);
    const log = await runs(app, ['production', '--run', RUNNING.run, '--log', 'release'], store);
    expect([run.code, run.err]).toEqual([1, ['run store fake holds no run r-20261201-0000-ffff in production']]);
    expect([log.code, log.err]).toEqual([1, [`run store fake holds no log of step release of run ${RUNNING.run} in production`]]);
  });

  it('says that the store holds no run, and prints an empty array with --json', async () => {
    const app = await project();
    expect((await runs(app, [], memoryRunStore())).out).toEqual(['run store fake holds no run']);
    expect((await runs(app, ['production', '--json'], memoryRunStore())).out).toEqual(['[]']);
  });

  it.each([
    [['--log', 'migrate'], '--log needs --run'],
    [['--run', RUNNING.run], '--run needs the environment'],
    [['production', '--run', RUNNING.run, '--log', 'migrate', '--json'], '--log prints the stored log as text; it takes no --json'],
    [['--limit', '0'], '--limit must be a whole number above 0, got 0'],
    [['production', '--milestones'], '--milestones needs --run'],
    [['production', '--run', RUNNING.run, '--log', 'migrate', '--milestones'], '--milestones and --log do not go together'],
    [['production', 'staging'], 'unexpected argument staging'],
  ])('refuses %j as a usage error with exit 2', async (args, problem) => {
    const r = await runs(await project(), args, await filledStore());
    expect([r.code, r.err[0]]).toEqual([2, problem]);
  });

  it('exits 1 and names the store when the store cannot read a file', async () => {
    // A folder where the log file belongs makes the read fail with EISDIR.
    const dir = await tmpDir();
    await mkdir(join(dir, 'production', 'runs.jsonl'), { recursive: true });
    const r = await runs(await project({ default: 'local', drivers: { local: { dir } } }), ['production'], null);
    expect([r.code, r.err.length, r.err[0]?.startsWith(`deploy.run.store: run store local: cannot read ${join(dir, 'production', 'runs.jsonl')}`)]).toEqual([1, 1, true]);
  });

  it('exits 1 and adds the store name to a store error that lacks it', async () => {
    const dir = await tmpDir();
    await mkdir(join(dir, 'production'), { recursive: true });
    await writeFile(join(dir, 'production', 'runs.jsonl'), 'not json\n');
    const r = await runs(await project({ default: 'local', drivers: { local: { dir } } }), ['production'], null);
    expect([r.code, r.err]).toEqual([1, [`deploy.run.record-read: run store local: line 1 of ${join(dir, 'production', 'runs.jsonl')} holds no JSON run record`]]);
  });

  it('exits 1 with deploy.run.store when the configured store cannot start', async () => {
    const r = await runs(await project({ default: 's3' }), [], null);
    expect([r.code, r.err]).toEqual([1, ['deploy.run.store: run store s3: deploy.runStore.drivers.s3.bucket is not set. Set it in the deploy config section before the run.']]);
  });

  it('reads the store that deploy.runStore names', async () => {
    const dir = await tmpDir();
    const app = await project({ default: 'local', drivers: { local: { dir } } });
    await new LocalRunStore({ dir }, { git: fakeGit(), root: dir }).write('production', RUNNING);
    const r = await runs(app, ['--json'], null);
    expect([r.code, (JSON.parse(r.out[0] ?? '') as RunRecord[]).map((x) => x.run)]).toEqual([0, [RUNNING.run]]);
  });
});
