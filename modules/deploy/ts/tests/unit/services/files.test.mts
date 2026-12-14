import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  activeTenants,
  CLOUDFLARE_IPS_FILE,
  cloudflareIpsPath,
  fixedNodes,
  listTenants,
  loadTargets,
  parseTargets,
  pickTarget,
  readCloudflareRanges,
  readReleases,
  recordRelease,
  releaseLog,
  rollbackTarget,
  setTenantActive,
  targetSettings,
  writeCloudflareRanges,
} from '../../../src/index.mts';
import { CONTRACT_RELEASES } from '../../../src/testing/index.mts';

const FIXTURE = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'project', 'targets.toml');
/** The SSH port and the web port that fixtures/project/targets.toml names. */
const SSH_PORT = 22;
const WEB_PORT = 3000;
const [r1, r2, r3] = CONTRACT_RELEASES;

describe('deploy/targets.toml', () => {
  it('parses every table: targets, servers, pools with types and a cap, origins with weights, the secret backend', async () => {
    const f = await loadTargets(FIXTURE);
    expect(f.project).toBe('app');
    expect(f.secrets).toEqual({ backend: 'fake', exclude: [] });
    expect(f.pools.burst).toMatchObject({ provider: 'digitalocean', max: 4, maxPerHour: 0.12, currency: 'USD', types: { 's-2vcpu-2gb': { vcpu: 2, perHour: 0.0268 } } });
    expect(f.origins.web?.weights).toEqual({ base: 3, burst: 1 });
    expect(f.servers['base-1']).toMatchObject({ provider: 'hetzner', weight: 3, port: SSH_PORT });
    expect(pickTarget(f)).toBe('production');
    expect(fixedNodes(f, f.targets.production!)).toEqual([
      { name: 'base-1', host: 'base-1.tail1234.ts.net', port: SSH_PORT, user: 'deploy' },
    ]);
    const settings = targetSettings(f, 'production', fixedNodes(f, f.targets.production!));
    expect(settings).toMatchObject({ target: 'production', project: 'app', dir: '/srv/app', services: { web: { port: WEB_PORT } } });
    expect(settings).not.toHaveProperty('hosts');
  });

  it('names every broken reference by its key path', () => {
    const text = `
project = "app"
default = "nope"
[targets.a]
driver = "fake"
hosts = ["ghost"]
pools = ["phantom"]
[servers.s1]
host = "x"
pool = "missing"
[pools.p]
provider = "hetzner"
min = 3
max = 1
[origins.o]
pools = ["p"]
weights = { other = 1 }
`;
    let problems: string[] = [];
    try {
      parseTargets(text);
    } catch (e) {
      problems = (e as { context: { problems: string[] } }).context.problems;
    }
    expect(problems).toEqual(
      expect.arrayContaining([
        'pools.p.min: min must not be more than max',
      ]),
    );
    const text2 = text.replace('min = 3', 'min = 0');
    try {
      parseTargets(text2);
    } catch (e) {
      problems = (e as { context: { problems: string[] } }).context.problems;
    }
    expect(problems).toEqual([
      'default: names target nope, which is not in [targets]',
      'targets.a.hosts.0: names server ghost, which is not in [servers]',
      'targets.a.pools.0: names pool phantom, which is not in [pools]',
      'servers.s1.pool: names pool missing, which is not in [pools]',
      'origins.o.weights.other: weighs other, which is not a pool or server of this origin',
      'pools.p.types: a pool that can rent needs at least one type',
    ]);
  });

  it('a missing file names its path; bad TOML is deploy.targets.invalid', async () => {
    await expect(loadTargets('/nowhere/targets.toml')).rejects.toMatchObject({ code: 'deploy.targets.missing', message: expect.stringContaining('/nowhere/targets.toml') });
    expect(() => parseTargets('project = ')).toThrow(/not valid TOML/);
  });

  it('asks for a target name when there are several and no default', () => {
    const f = parseTargets('project = "app"\n[targets.a]\ndriver = "fake"\n[targets.b]\ndriver = "fake"\n');
    expect(() => pickTarget(f)).toThrow(/name a target/);
    expect(() => pickTarget(f, 'c')).toThrow(/no target c/);
  });
});

describe('tenant folders', () => {
  const project = () => {
    const root = mkdtempSync(join(tmpdir(), 'lw-tenants-'));
    for (const p of ['acme/production', 'acme/staging', 'globex/production']) mkdirSync(join(root, 'deploy', 'tenants', p), { recursive: true });
    return root;
  };

  it('lists every slug and env, off until a command turns it on', async () => {
    const root = project();
    expect((await listTenants(root)).map((t) => `${t.slug}/${t.env}:${t.active}`)).toEqual(['acme/production:false', 'acme/staging:false', 'globex/production:false']);
    await setTenantActive(root, 'acme', 'production', true, new Date('2026-11-11T12:00:00Z'));
    expect(readFileSync(join(root, 'deploy', 'tenants', 'acme', 'production', 'active'), 'utf8')).toBe('written by lw deploy tenant enable\nslug=acme\nenv=production\nat=2026-11-11T12:00:00.000Z\n');
    expect(await activeTenants(root, 'production')).toEqual(['acme']);
    await setTenantActive(root, 'acme', 'production', false);
    expect(await activeTenants(root, 'production')).toEqual([]);
  });

  it('an active file that a person wrote or copied from another tenant does not count', async () => {
    const root = project();
    await setTenantActive(root, 'acme', 'production', true);
    const copied = readFileSync(join(root, 'deploy', 'tenants', 'acme', 'production', 'active'), 'utf8');
    writeFileSync(join(root, 'deploy', 'tenants', 'globex', 'production', 'active'), copied);
    writeFileSync(join(root, 'deploy', 'tenants', 'acme', 'staging', 'active'), 'yes\n');
    const rows = await listTenants(root);
    expect(rows.filter((t) => t.active).map((t) => `${t.slug}/${t.env}`)).toEqual(['acme/production']);
    expect(rows.find((t) => t.slug === 'globex')?.problem).toContain('was not written by lw deploy tenant enable for globex/production');
  });

  it('refuses a tenant without a committed folder', async () => {
    await expect(setTenantActive(project(), 'initech', 'production', true)).rejects.toMatchObject({ code: 'deploy.tenant.unknown' });
  });
});

describe('release log', () => {
  it('records id, image and digest without env values, and finds the release to roll back to', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lw-releases-'));
    const applied = { target: 'production', release: '', status: 'applied' as const, nodes: [] };
    await recordRelease(root, 'production', r1, { ...applied, release: 'r1' });
    await recordRelease(root, 'production', r2, { ...applied, release: 'r2' });
    await recordRelease(root, 'production', r3, { ...applied, release: 'r3', status: 'stopped' });
    expect(readFileSync(join(root, 'deploy', 'releases', 'production.jsonl'), 'utf8')).not.toContain('sekret');
    const log = await readReleases(root, 'production');
    expect(log.map((r) => `${r.id}:${r.status}`)).toEqual(['r1:applied', 'r2:applied', 'r3:stopped']);
    expect(rollbackTarget(log).id).toBe('r1');
    expect(rollbackTarget(log, 'r2').id).toBe('r2');
    expect(() => rollbackTarget(log, 'r3')).toThrow(/no applied release r3/);
    expect(() => rollbackTarget(log.slice(0, 1))).toThrow(/no earlier applied release/);
    expect(await readReleases(root, 'other')).toEqual([]);
  });

  it('keeps the env digest the apply gives, and a record without one reads it as absent', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lw-releases-'));
    const applied = { target: 'production', release: 'r1', status: 'applied' as const, nodes: [] };
    const envDigest = `sha256:${'b'.repeat(64)}`;
    const rec = await recordRelease(root, 'production', r1, applied, { envDigest });
    expect(rec.envDigest).toBe(envDigest);
    const text = readFileSync(join(root, 'deploy', 'releases', 'production.jsonl'), 'utf8');
    expect(text).toContain(envDigest);
    expect(text).not.toContain('sekret');
    const plain = await recordRelease(root, 'production', r2, { ...applied, release: 'r2' });
    expect(plain.envDigest).toBeUndefined();
  });

  it('sits in the folder of the targets file: deploy/ by default, infra/deploy/ for infra/deploy/targets.toml', async () => {
    expect(releaseLog('/p', 'production')).toBe(join('/p', 'deploy', 'releases', 'production.jsonl'));
    expect(releaseLog('/p', 'production', 'infra/deploy/targets.toml')).toBe(join('/p', 'infra', 'deploy', 'releases', 'production.jsonl'));
    expect(releaseLog('/p', 'production', '/etc/app/targets.toml')).toBe(join('/etc', 'app', 'releases', 'production.jsonl'));
    const root = mkdtempSync(join(tmpdir(), 'lw-releases-'));
    const applied = { target: 'production', release: 'r1', status: 'applied' as const, nodes: [] };
    await recordRelease(root, 'production', r1, applied, { file: 'infra/deploy/targets.toml' });
    expect(readFileSync(join(root, 'infra', 'deploy', 'releases', 'production.jsonl'), 'utf8')).toContain('"id":"r1"');
    expect((await readReleases(root, 'production', 'infra/deploy/targets.toml')).map((r) => r.id)).toEqual(['r1']);
    expect(await readReleases(root, 'production')).toEqual([]);
  });
});

describe('cloudflare-ips.json', () => {
  it('sits in the folder of the targets file', async () => {
    expect(cloudflareIpsPath('/p')).toBe(join('/p', CLOUDFLARE_IPS_FILE));
    expect(cloudflareIpsPath('/p', 'infra/deploy/targets.toml')).toBe(join('/p', 'infra', 'deploy', 'cloudflare-ips.json'));
    const root = mkdtempSync(join(tmpdir(), 'lw-cf-'));
    const ranges = { v4: ['173.245.48.0/20'], v6: ['2400:cb00::/32'] };
    await writeCloudflareRanges(root, ranges, 'infra/deploy/targets.toml');
    expect(await readCloudflareRanges(root, 'infra/deploy/targets.toml')).toEqual(ranges);
    expect(await readCloudflareRanges(root)).toBeNull();
  });
});
