// `lw edge build` runs esbuild, which starts its own binary.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { EdgeManager, edgeCommand, type EdgeCommandOptions, edgeConfig } from '../../../src/index.mts';
import { FakeComputeDriver, replayFetch } from '../../../src/testing/index.mts';
import type { Container, Stamp } from '@launchwrighthq/kernel';
import { MemoryArchive } from '../../support/archive-store.mts';
import { clockContainer } from '../../support/clock.mts';
import { run } from '../../support/command.mts';
import { APP_DIR } from '../../support/providers.mts';

const STAMP: Stamp = { version: '1.4.0', release: '1842-a1b2c3d', commit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', builtAt: '2026-11-20T10:31:07Z' };

describe('lw edge build', () => {
  it('writes the bundle of a target', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'lw-edge-build-'));
    const r = await run(['build', '--target', 'bunny', '--entry', join(APP_DIR, 'edge-app.mts'), '--out', 'out/edge.mjs'], cwd);
    expect({ code: r.code, err: r.err }).toEqual({ code: 0, err: [] });
    expect(r.out[0]).toMatch(new RegExp(`^wrote ${join(cwd, 'out', 'edge.mjs').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(bunny, \\d+ bytes\\)$`));
  });
});

describe('lw edge deploy', () => {
  it('builds the Workers bundle and deploys it with its assets once per tenant', async () => {
    const cwd = await tmpDir();
    await mkdir(join(cwd, 'public'));
    await writeFile(join(cwd, 'public', 'index.html'), '<h1>hi</h1>');
    const fake = new FakeComputeDriver();
    const edge = new EdgeManager(edgeConfig.parse({ capabilities: { compute: 'acme' }, tenants: { one: {}, two: { vars: { TENANT: 'two' } } } })).extend('compute', 'acme', () => fake);
    const r = await run(['deploy', '--entry', join(APP_DIR, 'edge-app.mts'), '--name', 'lw-edge', '--assets', 'public', '--all-tenants'], cwd, edge, { stamp: STAMP });
    expect({ code: r.code, err: r.err }).toEqual({ code: 0, err: [] });
    expect(r.out).toEqual(['deployed lw-edge-one for tenant one (1)', 'deployed lw-edge-two for tenant two (2)']);
    const stampVars = { LW_VERSION: STAMP.version, LW_RELEASE: STAMP.release, LW_COMMIT: STAMP.commit, LW_BUILT_AT: STAMP.builtAt };
    expect(fake.deployed.get('lw-edge-one')?.vars).toEqual(stampVars);
    expect(fake.deployed.get('lw-edge-two')?.vars).toEqual({ ...stampVars, TENANT: 'two' });
    expect(fake.deployed.get('lw-edge-one')?.code).toContain(STAMP.release);
    expect(fake.deployed.get('lw-edge-one')?.assets?.map((a) => a.path)).toEqual(['/index.html']);
    expect(fake.deployed.get('lw-edge-one')?.code).toContain('export');
  });
});

const DAY = 86_400_000;
const ENTRY = join(APP_DIR, 'edge-app.mts');

interface DeployRun {
  code: number;
  out: string[];
  err: string[];
}

/** Runs `lw edge deploy` with the archive and the probe fetch of a test. */
async function deploy(args: string[], cwd: string, edge: EdgeManager, extra: Pick<EdgeCommandOptions, 'archive' | 'fetch'> = {}): Promise<DeployRun> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await edgeCommand.run(['deploy', '--entry', ENTRY, '--name', 'lw-edge', ...args], { cwd, out: (l) => out.push(l), err: (l) => err.push(l), edge, config: { stamp: STAMP }, ...extra });
  return { code, out, err };
}

async function build(cwd: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(cwd, 'public', path, '..'), { recursive: true });
    await writeFile(join(cwd, 'public', path), text);
  }
}

/** A fixture compute driver of a provider with no built-in driver. It declares its rollback hint. */
class HintedComputeDriver extends FakeComputeDriver {
  rollbackHint(name: string): string {
    return `acme revert ${name}`;
  }
}

/** A host whose probe route redirects to the shell, so the probe fails. */
const probeRedirect: typeof fetch = async (input) =>
  new URL(String(input)).pathname === '/lw-probe-route' ? new Response(null, { status: 307, headers: { location: '/' } }) : new Response('x', { status: 404 });

function computeEdge(config: Record<string, unknown> = {}, fake: FakeComputeDriver = new FakeComputeDriver(), container?: Container): { edge: EdgeManager; fake: FakeComputeDriver } {
  return { fake, edge: new EdgeManager(edgeConfig.parse({ capabilities: { compute: 'acme' }, ...config }), container).extend('compute', 'acme', () => fake) };
}

const archive = (store?: MemoryArchive) => ({ env: 'production', installed: true, ...(store !== undefined ? { store } : {}) });

describe('lw edge deploy --assets', () => {
  it('sends the asset config of spec 2.2 with the prefix of edge.assets on every tenant bundle', async () => {
    const cwd = await tmpDir();
    await build(cwd, { 'index.html': '<p>' });
    const { edge, fake } = computeEdge({ assets: { prefix: '/static/' }, tenants: { one: {}, two: {} } });
    const r = await deploy(['--assets', 'public', '--all-tenants'], cwd, edge);
    expect(r.code).toBe(0);
    for (const name of ['lw-edge-one', 'lw-edge-two']) expect(fake.deployed.get(name)?.assetsConfig).toEqual({ not_found_handling: 'none', run_worker_first: ['/*', '!/static/*'] });
  });

  it('turns on the workers.dev route with --workers-dev and prints its URL', async () => {
    const { edge, fake } = computeEdge();
    const r = await deploy(['--workers-dev'], await tmpDir(), edge);
    expect(r.code).toBe(0);
    expect(fake.deployed.get('lw-edge')?.workersDev).toBe(true);
    expect(r.out).toContain('url https://lw-edge.fake.workers.dev');
  });

  it('leaves the workers.dev route alone without --workers-dev', async () => {
    const { edge, fake } = computeEdge();
    expect((await deploy([], await tmpDir(), edge)).code).toBe(0);
    expect(fake.deployed.get('lw-edge')?.workersDev).toBeUndefined();
  });

  it('sends no asset config without --assets', async () => {
    const { edge, fake } = computeEdge();
    expect((await deploy([], await tmpDir(), edge)).code).toBe(0);
    expect(fake.deployed.get('lw-edge')?.assetsConfig).toBeUndefined();
  });

  it('carries the chunks of the earlier deploy, and the new build wins a clash', async () => {
    const cwd = await tmpDir();
    const store = new MemoryArchive();
    const { container, clock } = clockContainer(DAY);
    const { edge, fake } = computeEdge({}, undefined, container);
    await build(cwd, { 'index.html': '<p>1', 'assets/app-a1.js': 'one', 'assets/shared.css': 'old' });
    expect((await deploy(['--assets', 'public'], cwd, edge, { archive: archive(store) })).code).toBe(0);
    await rm(join(cwd, 'public'), { recursive: true });
    await build(cwd, { 'index.html': '<p>2', 'assets/app-b2.js': 'two', 'assets/shared.css': 'new' });
    await clock.advance(DAY);
    const r = await deploy(['--assets', 'public'], cwd, edge, { archive: archive(store) });
    expect({ code: r.code, err: r.err }).toEqual({ code: 0, err: [] });
    expect(r.out).toEqual(['deployed lw-edge (1) with 4 assets', 'retained lw-edge: merged 1, archived 2, pruned 0']);
    const assets = fake.deployed.get('lw-edge')?.assets ?? [];
    expect(assets.map((a) => a.path)).toEqual(['/assets/app-a1.js', '/assets/app-b2.js', '/assets/shared.css', '/index.html']);
    expect(Buffer.from(assets.find((a) => a.path === '/assets/shared.css')?.body ?? []).toString()).toBe('new');
    expect(store.keys()).toEqual(
      [
        `chunk-archive/lw-edge/${DAY}/app-a1.js`,
        `chunk-archive/lw-edge/${DAY}/shared.css`,
        `chunk-archive/lw-edge/${2 * DAY}/app-b2.js`,
        `chunk-archive/lw-edge/${2 * DAY}/shared.css`,
      ].sort(),
    );
  });

  it('archives each tenant under its own site key', async () => {
    const cwd = await tmpDir();
    const store = new MemoryArchive();
    await build(cwd, { 'assets/app-a1.js': 'one' });
    const { edge } = computeEdge({ tenants: { one: {}, two: {} } }, undefined, clockContainer(DAY).container);
    const r = await deploy(['--assets', 'public', '--all-tenants', '--json'], cwd, edge, { archive: archive(store) });
    expect(r.code).toBe(0);
    expect(store.keys()).toEqual([`chunk-archive/lw-edge-one/${DAY}/app-a1.js`, `chunk-archive/lw-edge-two/${DAY}/app-a1.js`]);
    const json = JSON.parse(r.out[0] ?? '') as { deployments: Array<{ name: string; retention: unknown }> };
    expect(json.deployments.map((d) => [d.name, d.retention])).toEqual([
      ['lw-edge-one', { status: 'retained', merged: 0, archived: 1, pruned: 0 }],
      ['lw-edge-two', { status: 'retained', merged: 0, archived: 1, pruned: 0 }],
    ]);
  });

  it('writes no generation when the provider refuses the deploy after the merge', async () => {
    const cwd = await tmpDir();
    const store = new MemoryArchive();
    await build(cwd, { 'assets/app-a1.js': 'one' });
    const replay = replayFetch([], 'workers');
    const edge = new EdgeManager(edgeConfig.parse({ providers: { cloudflare: { apiToken: 'test-token', accountId: 'acc1', zoneId: 'zone1' } }, capabilities: { compute: 'cloudflare' } }), clockContainer(DAY).container, { fetch: replay.fetch });
    const r = await deploy(['--assets', 'public'], cwd, edge, { archive: archive(store) });
    expect(r.code).toBe(1);
    expect(r.err.at(-1)).toMatch(/^lw edge: Cloudflare [A-Z]+ \/accounts\/acc1\/workers\/\S+ failed: no response$/);
    expect(store.calls).toEqual(['list']);
    expect(store.keys()).toEqual([]);
  });

  it('skips loudly with no storage driver and reports the skip in the JSON output', async () => {
    const cwd = await tmpDir();
    await build(cwd, { 'assets/app-a1.js': 'one' });
    const { edge, fake } = computeEdge();
    const r = await deploy(['--assets', 'public', '--json'], cwd, edge, { archive: archive() });
    expect(r.code).toBe(0);
    expect(r.err).toEqual(['warn retention skipped: no storage driver for env production; run lw add storage or set drivers.production.storage']);
    const json = JSON.parse(r.out[0] ?? '') as { deployments: Array<{ retention: unknown }> };
    expect(json.deployments[0]?.retention).toEqual({
      status: 'skipped',
      merged: 0,
      archived: 0,
      pruned: 0,
      reason: 'no storage driver for env production; run lw add storage or set drivers.production.storage',
    });
    expect(fake.deployed.has('lw-edge')).toBe(true);
  });

  it('exits 1 before upload when retention is required and skipped', async () => {
    const cwd = await tmpDir();
    await build(cwd, { 'assets/app-a1.js': 'one' });
    const { edge, fake } = computeEdge({ retention: { required: true } });
    const r = await deploy(['--assets', 'public'], cwd, edge, { archive: archive() });
    expect(r.code).toBe(1);
    expect(r.err).toEqual([
      'warn retention skipped: no storage driver for env production; run lw add storage or set drivers.production.storage',
      'lw edge: Retention of lw-edge skipped and edge.retention.required is true, so nothing was uploaded',
    ]);
    expect(fake.deployed.size).toBe(0);
  });

  it('turns retention off for one run with --no-retain', async () => {
    const cwd = await tmpDir();
    const store = new MemoryArchive();
    await build(cwd, { 'assets/app-a1.js': 'one' });
    const { edge } = computeEdge();
    const r = await deploy(['--assets', 'public', '--no-retain'], cwd, edge, { archive: archive(store) });
    expect(r.code).toBe(0);
    expect(r.err).toEqual(['warn retention off for this run of lw-edge: --no-retain']);
    expect(store.calls).toEqual([]);
  });

  it('runs the probe of edge.assets.probe after the deploy and names the rollback hint of the driver on a failure', async () => {
    const cwd = await tmpDir();
    await build(cwd, { 'index.html': '<p>' });
    const { edge } = computeEdge({ assets: { probe: ['https://app.example.test'] } }, new HintedComputeDriver());
    const r = await deploy(['--assets', 'public'], cwd, edge, { fetch: probeRedirect });
    expect(r.code).toBe(1);
    expect(r.out[2]).toBe('FAIL https://app.example.test/lw-probe-route 307 location / (redirect loop risk)');
    expect(r.err).toEqual(['lw edge deploy: the probe failed and lw-edge is live. Roll back each Worker to its previous version: acme revert <worker>']);
  });

  it('names a new deploy of the previous build when the compute driver has no rollback hint', async () => {
    const cwd = await tmpDir();
    await build(cwd, { 'index.html': '<p>' });
    const { edge } = computeEdge({ assets: { probe: ['https://app.example.test'] } });
    const r = await deploy(['--assets', 'public'], cwd, edge, { fetch: probeRedirect });
    expect(r.code).toBe(1);
    expect(r.err).toEqual(['lw edge deploy: the probe failed and lw-edge is live. Roll back each Worker to its previous version: deploy the previous build of each Worker again with lw edge deploy']);
  });

  it('gives the wrangler rollback as the hint of the cloudflare compute driver', () => {
    const config = edgeConfig.parse({ providers: { cloudflare: { apiToken: 'test-token', accountId: 'acc1' } }, capabilities: { compute: 'cloudflare' } });
    expect(new EdgeManager(config).capability('compute').rollbackHint?.('<worker>')).toBe(
      'wrangler rollback --name <worker>, or the Cloudflare deployments API (POST /accounts/<account id>/workers/scripts/<worker>/deployments with the previous version id)',
    );
  });
});
