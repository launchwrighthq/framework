import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENV_REGISTRY } from '@launchwrighthq/env';
import { BaseDriver, BootError, createApp, type Stamp } from '@launchwrighthq/kernel';
import { FakeSecretsDriver, SECRETS, type SecretsDriver, secretsProvider, STORE_SPEC_VERSION } from '@launchwrighthq/secrets';
import { describe, expect, it } from 'vitest';
import { recordedFetch } from '@launchwrighthq/testing';
import { DEPLOY, DEPLOY_SERVERS, DEPLOY_STEPS, DEPLOY_TARGETS, deployCommand, deployProvider, FakeServerProvider, FakeTarget, releaseEnv, writeCloudflareRanges } from '../../src/index.mts';
import { CONTRACT_RELEASES } from '../../src/testing/index.mts';
import { OTHER_DIGEST } from '../support/worlds.mts';

/** A secret store with `get` only: no `write` and no `list` capability. */
class GetOnlyStore extends BaseDriver implements SecretsDriver {
  constructor() {
    super('get-only', STORE_SPEC_VERSION, []);
  }

  async get(): Promise<string | undefined> {
    return undefined;
  }
}

/** The SSH port that a node gets when its config names none. */
const SSH_PORT = 22;

const [r1, r2] = CONTRACT_RELEASES;

async function bootError(config: Record<string, unknown>): Promise<BootError> {
  const app = createApp({ providers: [deployProvider], config: { deploy: config }, env: 'production' });
  const err = await app.boot().then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BootError);
  return err as BootError;
}

/** A project folder with a targets file whose default target is the fake driver. */
function project(extra = ''): string {
  const root = mkdtempSync(join(tmpdir(), 'lw-deploy-project-'));
  mkdirSync(join(root, 'deploy', 'tenants', 'acme', 'production'), { recursive: true });
  writeFileSync(join(root, 'deploy', 'targets.toml'), `project = "app"\ndefault = "production"\n${extra}\n[targets.production]\ndriver = "fake"\nnodes = ["n1", "n2"]\n`);
  return root;
}

describe('deployProvider', () => {
  it('boots with the defaults: fake target driver, fake server provider', async () => {
    const app = createApp({ providers: [deployProvider], config: {} });
    await app.boot();
    expect(app.get(DEPLOY_TARGETS).driver().name).toBe('fake');
    expect(app.get(DEPLOY_SERVERS).driver().name).toBe('fake');
    await app.shutdown();
  });

  it('builds each built-in step kind through the step manager that it binds', async () => {
    const app = createApp({ providers: [deployProvider], config: {} });
    await app.boot();
    const settings: Record<string, Record<string, unknown>> = { infra: { roots: ['infra/data'] }, images: { repository: 'ghcr.io/acme' }, command: { run: 'true' } };
    const kinds = ['network', 'infra', 'images', 'migrate', 'prepare', 'release', 'verify', 'command'];
    const built = kinds.map((k) => app.get(DEPLOY_STEPS).forStep('production', k, k, settings[k] ?? {}).name);
    await app.shutdown();
    expect(built).toEqual(kinds);
  });

  it.each([
    [{ target: { drivers: { 'compose-ssh': {} } } }, 'deploy.target.drivers.compose-ssh.privateKey'],
    [{ target: { drivers: { aws: {} } } }, 'deploy.target.drivers.aws.region'],
    [{ target: { drivers: { aws: { region: 'eu-west-1', accessKeyId: 'AKIA' } } } }, 'deploy.target.drivers.aws.secretAccessKey'],
    [{ target: { drivers: { digitalocean: { privateKey: 'k' } } } }, 'deploy.target.drivers.digitalocean.token'],
    [{ target: { drivers: { 'digitalocean-app': { appId: 'a1' } } } }, 'deploy.target.drivers.digitalocean-app.token'],
    [{ target: { default: 'kubernetes' } }, 'deploy.target.default'],
    [{ server: { drivers: { hetzner: {} } } }, 'deploy.server.drivers.hetzner.token'],
    [{ server: { drivers: { contabo: { clientId: 'c', clientSecret: 's', username: 'u' } } } }, 'deploy.server.drivers.contabo.password'],
    [{ server: { drivers: { aws: {} } } }, 'deploy.server.drivers.aws.region'],
  ])('a missing or bad key fails boot with BootError that names the key (%#)', async (config, key) => {
    const err = await bootError(config);
    expect(err.context.key).toBe(key);
    expect(err.message).toContain(key);
    expect(err.message).toContain('.env.production');
  });
});

describe('release env', () => {
  it('takes the app keys from the registry, a stored value over a plain one, and names a missing required key', async () => {
    const store = new FakeSecretsDriver({ values: { DATABASE_URL: 'postgres://sekret', OTHER_APP_KEY: 'x' } });
    const registry = {
      keys: [
        { name: 'DATABASE_URL', type: 'url' as const, secret: true, required: true, summary: 's', block: 'Database' },
        { name: 'LOG_LEVEL', type: 'string' as const, secret: false, required: false, summary: 's', block: 'App', default: 'info' },
        { name: 'OTHER_APP_KEY', type: 'string' as const, secret: true, required: false, summary: 's', block: 'App', apps: ['worker'] },
        { name: 'MAIL_KEY', type: 'string' as const, secret: true, required: true, summary: 's', block: 'Mail', apps: ['worker'] },
      ],
      environments: { production: { LOG_LEVEL: 'warn' } },
    };
    expect(await releaseEnv({ registry, store, app: 'api', env: 'production' })).toEqual({ DATABASE_URL: 'postgres://sekret', LOG_LEVEL: 'warn' });
    const err = await releaseEnv({ registry, store, app: 'worker', env: 'production' }).then(
      () => undefined,
      (e: unknown) => e as Error & { code: string },
    );
    expect(err).toMatchObject({ code: 'deploy.env.missing', context: { keys: ['MAIL_KEY'] } });
    expect(err?.message).not.toContain('sekret');
    expect(await releaseEnv({ store, app: 'api', env: 'production', keys: ['DATABASE_URL'] })).toEqual({ DATABASE_URL: 'postgres://sekret' });
  });

  it('takes a family member that no members list names from the store and the plain values', async () => {
    const family = { name: 'BOT_TOKEN_<SLUG>', type: 'string' as const, secret: true, required: false, summary: 's', block: 'Bots' };
    const registry = {
      keys: [{ ...family, name: 'BOT_TOKEN_WEST', family: family.name }],
      families: [{ ...family, members: ['WEST'] }],
      environments: { production: { BOT_TOKEN_NORTH: 'n' } },
    };
    const store = new FakeSecretsDriver({ values: { BOT_TOKEN_WEST: 'w', BOT_TOKEN_EAST: 'e', OTHER: 'x' } });
    expect(await releaseEnv({ registry, store, app: 'api', env: 'production' })).toEqual({ BOT_TOKEN_WEST: 'w', BOT_TOKEN_EAST: 'e', BOT_TOKEN_NORTH: 'n' });
  });

  it('refuses a family with deploy.env.family when the store cannot list keys', async () => {
    const family = { name: 'BOT_TOKEN_<SLUG>', type: 'string' as const, secret: true, required: false, summary: 's', block: 'Bots' };
    const registry = { keys: [], families: [{ ...family, members: [] }], environments: {} };
    await expect(releaseEnv({ registry, store: new GetOnlyStore(), app: 'api', env: 'production' })).rejects.toMatchObject({
      code: 'deploy.env.family',
      context: { family: 'BOT_TOKEN_<SLUG>' },
    });
  });
});

describe('lw deploy', () => {
  async function boot(root: string, secrets = false, stamp?: Stamp) {
    const app = createApp({
      providers: secrets ? [secretsProvider, deployProvider] : [deployProvider],
      config: {
        ...(stamp ? { stamp } : {}),
        deploy: { root, server: { drivers: { fake: {} } } },
        ...(secrets ? { secrets: { default: 'fake', drivers: { fake: { values: { DATABASE_URL: 'postgres://sekret' } } } } } : {}),
      },
    });
    await app.boot();
    const out: string[] = [];
    const err: string[] = [];
    const run = (...args: string[]) => deployCommand.run(args, { app, out: (l) => out.push(l), err: (l) => err.push(l) });
    return { app, out, err, run };
  }
  const flags = (r: (typeof CONTRACT_RELEASES)[number]) => ['--image', r.image, '--digest', r.digest];

  it('plan, apply, status and rollback run against the targets file and keep the release log', async () => {
    const root = project();
    const { app, out, run } = await boot(root);
    expect(await run('plan', ...flags(r1))).toBe(0);
    expect(out[0]).toBe(`target production (fake): release r1 ${r1.image} 111111111111`);
    expect(out).toContain('  tenants on: none');
    expect(await run('tenant', 'enable', 'acme', '--env', 'production')).toBe(0);
    out.length = 0;
    expect(await run('apply', ...flags(r1))).toBe(0);
    expect(out.at(-3)).toBe('applied release r1 on production');
    expect(await run('apply', ...flags(r2))).toBe(0);
    out.length = 0;
    expect(await run('status')).toBe(0);
    expect(out[0]).toMatch(/^target production: last applied r2 222222222222 env [a-f0-9]{12} at /);
    expect(await run('rollback')).toBe(0);
    const target = (await app.get(DEPLOY).target()).driver as FakeTarget;
    expect([...target.nodes.values()].map((n) => n.digest)).toEqual([r1.digest, r1.digest]);
    const log = readFileSync(join(root, 'deploy', 'releases', 'production.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { id: string; rollback: boolean });
    expect(log.map((l) => `${l.id}${l.rollback ? ' rollback' : ''}`)).toEqual(['r1', 'r2', 'r1 rollback']);
    out.length = 0;
    expect(await run('plan', ...flags(r2))).toBe(0);
    expect(out).toContain('  tenants on: acme');
  });

  it('a stopped rollout exits 1, and status exits 1 when the containers disagree with the log', async () => {
    const { app, out, run } = await boot(project());
    expect(await run('apply', ...flags(r1))).toBe(0);
    const target = (await app.get(DEPLOY).target()).driver as FakeTarget;
    target.pullAs = OTHER_DIGEST;
    out.length = 0;
    expect(await run('apply', ...flags(r2))).toBe(1);
    expect(out.find((l) => l.startsWith('STOPPED'))).toBe('STOPPED release r2 on production (deploy.rollout.digest)');
    target.nodes.get('n2')!.digest = r2.digest;
    out.length = 0;
    expect(await run('status', '--json')).toBe(1);
    const json = JSON.parse(out[0] as string) as { ok: boolean; problems: string[] };
    expect(json.ok).toBe(false);
    expect(json.problems).toEqual([`the nodes run 2 digests: 111111111111, 222222222222`, 'the release log says r1 (111111111111), the containers disagree']);
  });

  it('a release gets its env from the secret backend, and no output holds a value', async () => {
    const root = project('[secrets]\nbackend = "fake"\nkeys = ["DATABASE_URL"]\n');
    const { app, out, run } = await boot(root, true);
    expect(app.get(SECRETS).driver().name).toBe('fake');
    expect(await run('apply', ...flags(r1), '--json')).toBe(0);
    expect(out.join('\n')).not.toContain('sekret');
    const svc = app.get(DEPLOY);
    const release = await svc.release(await svc.target(), { image: r1.image, digest: r1.digest });
    expect(release.env).toEqual({ DATABASE_URL: 'postgres://sekret' });
    expect(app.has(ENV_REGISTRY)).toBe(false);
  });

  it('a target pool with a configured provider adds its running rented members as nodes', async () => {
    const root = project();
    writeFileSync(
      join(root, 'deploy', 'targets.toml'),
      'project = "app"\n[targets.production]\ndriver = "fake"\npools = ["burst"]\n[pools.burst]\nprovider = "fake"\nmax = 2\nmaxPerHour = 1\nhostSuffix = ".ts.net"\n[pools.burst.types.cx22]\nvcpu = 2\nperHour = 0.01\n',
    );
    const { app } = await boot(root);
    const fake = app.get(DEPLOY_SERVERS).driver('fake') as FakeServerProvider;
    await fake.create({ name: 'app-burst-1', type: 'cx22', location: 'fsn1', image: 'x', labels: { 'lw-project': 'app', 'lw-pool': 'burst' } });
    let seen: unknown;
    app.get(DEPLOY_TARGETS).extend('fake', (cfg) => {
      seen = cfg.nodes;
      return new FakeTarget({ target: 'production' });
    });
    await app.get(DEPLOY).target();
    expect(seen).toEqual([{ name: 'app-burst-1', host: 'app-burst-1.ts.net', port: SSH_PORT }]);
  });

  it('cloudflare-ips writes the sorted ranges of Cloudflare, and --check passes on a current file', async () => {
    const root = project();
    const { app, out } = await boot(root);
    const run = (...args: string[]) => deployCommand.run(args, { app, out: (l) => out.push(l), err: () => undefined, fetch: recordedFetch('fixtures/http/cloudflare/ips.json') });
    expect(await run('cloudflare-ips', '--check')).toBe(1);
    expect(await run('cloudflare-ips')).toBe(0);
    expect(out.at(-1)).toBe('wrote deploy/cloudflare-ips.json');
    const file = JSON.parse(readFileSync(join(root, 'deploy', 'cloudflare-ips.json'), 'utf8')) as { v4: string[]; v6: string[] };
    expect(file.v4[0]).toBe('103.21.244.0/22');
    expect(file.v6).toHaveLength(7);
    expect(await run('cloudflare-ips', '--check')).toBe(0);
  });

  it('gives a cloudflareOnly target the ranges of deploy/cloudflare-ips.json, and refuses it without the file', async () => {
    const root = project('[targets.edge]\ndriver = "fake"\n[targets.edge.caddy]\ncloudflareOnly = true\n');
    const { app } = await boot(root);
    let seen: unknown;
    app.get(DEPLOY_TARGETS).extend('fake', (cfg) => {
      seen = cfg.caddy;
      return new FakeTarget({ target: 'edge' });
    });
    await expect(app.get(DEPLOY).target('edge')).rejects.toMatchObject({ code: 'deploy.target.config', message: expect.stringContaining('run lw deploy cloudflare-ips') });
    await writeCloudflareRanges(root, { v4: ['173.245.48.0/20'], v6: ['2400:cb00::/32'] });
    await app.get(DEPLOY).target('edge');
    expect(seen).toEqual({ cloudflareOnly: true, cloudflareRanges: { v4: ['173.245.48.0/20'], v6: ['2400:cb00::/32'] } });
  });

  /** A project whose targets file is `infra/deploy/targets.toml`, booted with that `deploy.file`. */
  async function infraProject(extra = '') {
    const root = mkdtempSync(join(tmpdir(), 'lw-deploy-infra-'));
    mkdirSync(join(root, 'infra', 'deploy'), { recursive: true });
    writeFileSync(join(root, 'infra', 'deploy', 'targets.toml'), `project = "app"\ndefault = "production"\n[targets.production]\ndriver = "fake"\nnodes = ["n1"]\n${extra}`);
    const app = createApp({ providers: [deployProvider], config: { deploy: { root, file: 'infra/deploy/targets.toml' } } });
    await app.boot();
    const out: string[] = [];
    const run = (...args: string[]) => deployCommand.run(args, { app, out: (l) => out.push(l), err: () => undefined, fetch: recordedFetch('fixtures/http/cloudflare/ips.json') });
    return { root, app, out, run };
  }

  it('keeps the release log in the folder of deploy.file', async () => {
    const { root, run } = await infraProject();
    expect(await run('apply', ...flags(r1))).toBe(0);
    expect(await run('apply', ...flags(r2))).toBe(0);
    expect(await run('rollback')).toBe(0);
    const log = readFileSync(join(root, 'infra', 'deploy', 'releases', 'production.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { id: string });
    expect(log.map((l) => l.id)).toEqual(['r1', 'r2', 'r1']);
    expect(existsSync(join(root, 'deploy'))).toBe(false);
  });

  it('writes and reads cloudflare-ips.json in the folder of deploy.file', async () => {
    const { root, app, out, run } = await infraProject('[targets.edge]\ndriver = "fake"\n[targets.edge.caddy]\ncloudflareOnly = true\n');
    expect(await run('cloudflare-ips')).toBe(0);
    expect(out.at(-1)).toBe('wrote infra/deploy/cloudflare-ips.json');
    expect(await run('cloudflare-ips', '--check')).toBe(0);
    let seen: { cloudflareRanges?: { v4: string[] } } | undefined;
    app.get(DEPLOY_TARGETS).extend('fake', (cfg) => {
      seen = cfg.caddy as typeof seen;
      return new FakeTarget({ target: 'edge' });
    });
    await app.get(DEPLOY).target('edge');
    expect(seen?.cloudflareRanges?.v4[0]).toBe('103.21.244.0/22');
    expect(existsSync(join(root, 'deploy'))).toBe(false);
  });

  it('a release names the required keys of the target and of its backup unit, and a node without one stops', async () => {
    const root = project('[targets.keyed]\ndriver = "fake"\nrequiredKeys = ["STRIPE_KEY"]\n[targets.keyed.backup]\n');
    const { app, out, run } = await boot(root);
    const svc = app.get(DEPLOY);
    const release = await svc.release(await svc.target('keyed'), { image: r1.image, digest: r1.digest });
    expect(release.requiredKeys).toEqual(['BACKUP_ENCRYPTION_KEY', 'STRIPE_KEY']);
    expect(await run('apply', 'keyed', ...flags(r1))).toBe(1);
    expect(out.find((l) => l.startsWith('STOPPED'))).toBe('STOPPED release r1 on keyed (deploy.rollout.keys)');
  });

  it('holds scale-in of the target pools while a rollout runs, and releases the hold after it', async () => {
    const root = project('[targets.pooled]\ndriver = "fake"\npools = ["burst"]\n[pools.burst]\nprovider = "fake"\n');
    const { app, run } = await boot(root);
    const svc = app.get(DEPLOY);
    let during: number | null = null;
    app.get(DEPLOY_TARGETS).extend('fake', () => {
      const target = new FakeTarget({ target: 'pooled' });
      const apply = target.apply.bind(target);
      target.apply = async (plan, hooks) => {
        during = await svc.hold.until('burst');
        return apply(plan, hooks);
      };
      return target;
    });
    expect(await run('apply', 'pooled', ...flags(r1))).toBe(0);
    expect(during).toBeGreaterThan(0);
    expect(await svc.hold.until('burst')).toBeNull();
  });

  it('backup refuses a target whose driver has no backup unit', async () => {
    const { err, run } = await boot(project());
    expect(await run('backup')).toBe(2);
    expect(err[0]).toBe('deploy.target.config: target production (fake) has no backup unit: only a compose target over SSH installs one');
  });

  describe('with the stamp of a CI run', () => {
    const stampOf = (release: string, version: string): Stamp => ({ version, release, commit: `${release.slice(-7)}${'4'.repeat(33)}`, builtAt: '2026-11-20T10:31:07Z' });
    const A = stampOf('1842-a1b2c3d', '1.4.0');
    const B = stampOf('1843-b2c3d4e', '1.5.0');
    const image = (s: Stamp) => ['--image', `ghcr.io/acme/app/api:${s.release}`];
    const readLog = (root: string) =>
      readFileSync(join(root, 'deploy', 'releases', 'production.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as { id: string; version: string | null; commit: string | null; rollback: boolean });

    it('records the release id of the image tag with the version and the commit of the stamp', async () => {
      const root = project();
      const { run } = await boot(root, false, A);
      expect(await run('apply', ...image(A), '--digest', r1.digest)).toBe(0);
      expect(readLog(root)).toEqual([expect.objectContaining({ id: A.release, version: A.version, commit: A.commit, rollback: false })]);
    });

    it('leaves the VERSION file unchanged on apply and rollback', async () => {
      const root = project();
      writeFileSync(join(root, 'VERSION'), '1.4.0\n');
      expect(await (await boot(root, false, A)).run('apply', ...image(A), '--digest', r1.digest)).toBe(0);
      const later = await boot(root, false, B);
      expect(await later.run('apply', ...image(B), '--digest', r2.digest)).toBe(0);
      expect(await later.run('rollback', '--to', A.release)).toBe(0);
      expect(readFileSync(join(root, 'VERSION'), 'utf8')).toBe('1.4.0\n');
    });

    it('rolls back to a release id with the version and the commit of its record', async () => {
      const root = project();
      expect(await (await boot(root, false, A)).run('apply', ...image(A), '--digest', r1.digest)).toBe(0);
      const later = await boot(root, false, B);
      expect(await later.run('apply', ...image(B), '--digest', r2.digest)).toBe(0);
      expect(await later.run('rollback', '--to', A.release)).toBe(0);
      const target = (await later.app.get(DEPLOY).target()).driver as FakeTarget;
      expect([...target.nodes.values()].map((n) => n.digest)).toEqual([r1.digest, r1.digest]);
      expect(readLog(root).map((r) => [r.id, r.version, r.commit, r.rollback])).toEqual([
        [A.release, A.version, A.commit, false],
        [B.release, B.version, B.commit, false],
        [A.release, A.version, A.commit, true],
      ]);
    });

    it('refuses an image whose tag names another release than the stamp', async () => {
      const { err, run } = await boot(project(), false, A);
      expect(await run('apply', ...image(B), '--digest', r2.digest)).toBe(2);
      expect(err).toEqual([`deploy.release.stamp: the image names release ${B.release}, the stamp of this run names release ${A.release}`]);
    });

    it('gives the verdict drift to a node whose GET /version reports another release', async () => {
      const { app, out, run } = await boot(project(), false, A);
      expect(await run('apply', ...image(A), '--digest', r1.digest)).toBe(0);
      const target = (await app.get(DEPLOY).target()).driver as FakeTarget;
      target.reportAs.set('n2', B.release);
      out.length = 0;
      expect(await run('status', '--json')).toBe(1);
      const json = JSON.parse(out[0] as string) as { nodes: Array<{ node: string; verdict: string; reports: Stamp }>; problems: string[] };
      expect(json.nodes.map((n) => [n.node, n.reports.release, n.verdict])).toEqual([
        ['n1', A.release, 'ok'],
        ['n2', B.release, 'drift'],
      ]);
      expect(json.problems).toEqual([`n2 reports release ${B.release}, the release log says ${A.release}: drift`]);
      out.length = 0;
      expect(await run('status')).toBe(1);
      expect(out.slice(0, 1)).toEqual([expect.stringMatching(new RegExp(`^target production: last applied ${A.release} \\(${A.version} ${A.commit?.slice(0, 12)}\\) 111111111111 env [a-f0-9]{12} at `))]);
      expect(out.filter((l) => l.startsWith('  DRIFT'))).toEqual([expect.stringMatching(new RegExp(`n2 +release ${A.release} reports ${B.release} digest 111111111111 env [a-f0-9]{12}$`))]);
    });
  });

  it('usage and setup errors exit 2 with the reason', async () => {
    const { err, run } = await boot(project());
    expect(await run('apply', '--image', 'x')).toBe(2);
    expect(err[0]).toBe('--digest must be sha256: and 64 hex characters');
    err.length = 0;
    expect(await run('plan', 'nope', ...flags(r1))).toBe(2);
    expect(err[0]).toMatch(/^deploy.target.unknown: no target nope/);
    expect(await run('rollback')).toBe(2);
    expect(await run('tenant', 'enable', 'ghost', '--env', 'production')).toBe(2);
    expect(await run('frobnicate')).toBe(2);
  });
});
