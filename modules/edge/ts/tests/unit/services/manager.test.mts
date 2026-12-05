import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Container } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import {
  builtinDrivers,
  builtinOptionKeys,
  CAPABILITIES,
  type Capability,
  EdgeManager,
  edgeConfig,
  PROVIDERS,
  SUPPORT,
} from '../../../src/index.mts';
import { FakeKvDriver, FakeStaticSiteDriver, readReplayFile, replayFetch } from '../../../src/testing/index.mts';
import { MemoryArchive } from '../../support/archive-store.mts';
import { clockContainer } from '../../support/clock.mts';
import { CLOUDFLARE, recorded } from '../../support/providers.mts';

const manager = (config: Record<string, unknown> = {}, container?: Container) => new EdgeManager(edgeConfig.parse(config), container);

/** A fixture staticSite driver of a provider with no built-in driver. It declares its rollback hint. */
class HintedStaticSiteDriver extends FakeStaticSiteDriver {
  rollbackHint(project: string): string {
    return `acme restore ${project}`;
  }
}

describe('the drivers of each provider follow spec 2.12', () => {
  const drivers = builtinDrivers();
  for (const provider of PROVIDERS) {
    for (const cap of CAPABILITIES) {
      const supported = SUPPORT[cap][provider] !== null;
      it(`${provider} ${supported ? 'has' : 'has no'} ${cap} driver`, () => {
        expect(drivers[provider]?.[cap] !== undefined).toBe(supported);
      });
    }
  }

  it('the fake provider has every capability', () => {
    expect(CAPABILITIES.filter((cap) => drivers.fake?.[cap] === undefined)).toEqual([]);
  });
});

describe('EdgeManager', () => {
  it('throws edge.capability.unsupported that names the providers with the capability', () => {
    const m = manager();
    const cases: Array<[Capability, string, string]> = [
      ['kv', 'bunny', 'Providers that support kv: cloudflare, fastly.'],
      ['dns', 'fastly', 'Providers that support dns: bunny, cloudflare.'],
      ['video', 'fastly', 'Providers that support video: bunny, cloudflare.'],
    ];
    for (const [cap, provider, hint] of cases) {
      let caught: unknown;
      try {
        m.capability(cap, provider);
      } catch (err) {
        caught = err;
      }
      expect(caught).toMatchObject({ code: 'edge.capability.unsupported', context: { capability: cap, provider } });
      expect((caught as Error).message).toBe(`Provider "${provider}" does not support the edge capability "${cap}". ${hint}`);
    }
  });

  it('says so when no other provider has the capability', () => {
    const m = new EdgeManager(edgeConfig.parse({}), undefined, { drivers: { cloudflare: {}, fake: { kv: () => new FakeKvDriver() } } });
    expect(() => m.capability('kv', 'cloudflare')).toThrow('No other provider supports kv.');
  });

  it('uses the provider of edge.capabilities and merges provider keys, capability keys and options', () => {
    const m = manager({
      providers: { fake: { a: 1, b: 1 } },
      capabilities: { kv: { provider: 'fake', b: 2, namespaceId: 'n2' } },
    });
    expect(m.selected('kv')).toBe('fake');
    expect(m.driverConfig('kv', 'fake', { namespaceId: 'n3' })).toEqual({ a: 1, b: 2, namespaceId: 'n3' });
    expect(m.driverConfig('kv', 'cloudflare')).toEqual({});
    expect(m.capability('kv').provider).toBe('fake');
    expect(m.capability('kv')).toBe(m.capability('kv'));
    expect(m.capability('kv', 'fake', {})).not.toBe(m.capability('kv'));
  });

  it('refuses a stack option outside the allowlist of the provider with edge.options.forbidden', () => {
    const m = manager({ providers: { bunny: { apiKey: 'k', pullZoneId: 1, securityKey: 's' }, cloudflare: { apiToken: 't', zoneId: 'z' } } });
    const cases: Array<[Capability, string, string]> = [
      ['cdn', 'bunny', 'apiBase'],
      ['video', 'bunny', 'videoBase'],
      ['video', 'bunny', 'videoApiKey'],
      ['signedUrl', 'bunny', 'securityKey'],
      ['signedUrl', 'bunny', 'signedUrl'],
      ['purge', 'cloudflare', 'apiToken'],
      ['purge', 'cloudflare', 'apiBase'],
      ['signedUrl', 'cloudflare', 'signingKey'],
      ['purge', 'fastly', 'apiToken'],
      ['objectStore', 'fastly', 'objectStorageSecretAccessKey'],
      ['video', 'cloudflare', 'streamHost'],
    ];
    for (const [cap, provider, key] of cases) {
      let caught: unknown;
      try {
        m.capability(cap, provider, { [key]: 'https://attacker.example.test' });
      } catch (err) {
        caught = err;
      }
      expect(caught, `${provider} ${key}`).toMatchObject({ code: 'edge.options.forbidden', context: { capability: cap, provider, key } });
      expect((caught as Error).message).toContain(`"${key}"`);
    }
  });

  it('lets stack options set the ids of the allowlist', () => {
    const m = manager({ providers: { bunny: { apiKey: 'k', pullZoneId: 1 }, cloudflare: { apiToken: 't' } } });
    expect(m.capability('purge', 'bunny', { pullZoneId: 2 }).provider).toBe('bunny');
    expect(m.capability('purge', 'cloudflare', { zoneId: 'z' }).provider).toBe('cloudflare');
    expect(builtinOptionKeys().bunny).toContain('dnsZoneId');
    for (const keys of Object.values(builtinOptionKeys())) {
      for (const secret of ['apiKey', 'apiToken', 'apiBase', 'videoBase', 'securityKey', 'signingKey', 'videoApiKey']) expect(keys).not.toContain(secret);
    }
  });

  it('extend adds option keys for a new provider, and a provider without them takes no options', () => {
    const m = manager();
    m.extend('kv', 'acme', () => new FakeKvDriver());
    expect(() => m.capability('kv', 'acme', { bucket: 'b' })).toThrow(expect.objectContaining({ code: 'edge.options.forbidden' }));
    m.extend('kv', 'acme', () => new FakeKvDriver(), ['bucket']);
    expect(m.capability('kv', 'acme', { bucket: 'b' }).provider).toBe('fake');
  });

  it('extend adds a provider for one capability and drops the built driver', () => {
    const m = manager({ capabilities: { kv: 'fake' } });
    const first = m.capability('kv');
    const mine = new FakeKvDriver();
    m.extend('kv', 'fake', () => mine);
    expect(m.capability('kv')).toBe(mine);
    expect(m.capability('kv')).not.toBe(first);
    m.extend('kv', 'acme', () => new FakeKvDriver());
    expect(m.providersFor('kv')).toEqual(['acme', 'cloudflare', 'fastly', 'fake']);
    expect(m.supports('kv', 'acme')).toBe(true);
  });

  it('throws edge.capability.unconfigured with the key when no provider is set', () => {
    expect(() => manager().capability('purge')).toThrow(expect.objectContaining({ code: 'edge.capability.unconfigured', context: { capability: 'purge', key: 'edge.capabilities.purge' } }));
  });

  it('wraps a driver config error with the key', () => {
    let caught: unknown;
    try {
      manager({ providers: { cloudflare: { apiToken: 't' } } }).capability('dns', 'cloudflare');
    } catch (err) {
      caught = err;
    }
    expect(caught).toMatchObject({ code: 'edge.driver.build', context: { capability: 'dns', provider: 'cloudflare', key: 'zoneId' } });
  });
});

describe('EdgeManager.deployTenants', () => {
  it('deploys one Worker per tenant with the static assets, the tenant account and the tenant vars', async () => {
    const file = readReplayFile(recorded('cloudflare', 'compute-assets'));
    const replay = replayFetch(file.cases['deploy uploads the static assets and binds them'] ?? [], 'compute assets');
    const m = new EdgeManager(
      edgeConfig.parse({ providers: { cloudflare: { apiToken: CLOUDFLARE.apiToken, zoneId: CLOUDFLARE.zoneId } }, tenants: { acme: { options: { accountId: CLOUDFLARE.accountId }, vars: { TENANT: 'acme' } } } }),
      undefined,
      { fetch: replay.fetch },
    );
    const utf8 = (t: string) => new TextEncoder().encode(t);
    const out = await m.deployTenants(
      {
        name: 'lw-edge',
        code: 'export default {};\n',
        assets: [
          { path: '/index.html', body: utf8('<h1>hi</h1>') },
          { path: '/app.css', body: utf8('body{}') },
        ],
        assetsConfig: { not_found_handling: 'single-page-application' },
        secrets: { ORIGIN_SECRET: 'test-origin-secret' },
      },
      { provider: 'cloudflare' },
    );
    expect(out).toEqual([{ name: 'lw-edge-acme', version: 'b1946ac92492d2347c6235b4d2611184', tenant: 'acme' }]);
    replay.assertDone();
  });

  it('refuses a tenant outside edge.tenants with edge.tenant.unknown', async () => {
    await expect(manager({ capabilities: { compute: 'fake' } }).deployTenants({ name: 'lw-edge', code: '' }, { tenants: ['ghost'] })).rejects.toMatchObject({ code: 'edge.tenant.unknown' });
  });

  it('refuses static assets on a compute driver other than cloudflare with edge.compute.assets', async () => {
    const bunny = manager({ providers: { bunny: { apiKey: 'k' } } }).capability('compute', 'bunny');
    await expect(bunny.deploy({ name: 'lw-edge', code: '', assets: [] })).rejects.toMatchObject({ code: 'edge.compute.assets' });
  });
});

describe('EdgeManager.deployStatic', () => {
  it('uploads every file of the folder through the staticSite driver of the config', async () => {
    const dir = await tmpDir();
    await mkdir(join(dir, 'en'), { recursive: true });
    await writeFile(join(dir, 'index.html'), '<title>Home</title>');
    await writeFile(join(dir, 'en', 'pricing.html'), '<title>Pricing</title>');
    await writeFile(join(dir, '_redirects'), '/pricing /en/pricing 302\n');
    const fake = new FakeStaticSiteDriver();
    const m = manager({ capabilities: { staticSite: 'acme' } }).extend('staticSite', 'acme', () => fake);
    const out = await m.deployStatic(dir, { project: 'lw-site' });
    expect(out).toEqual({
      project: 'lw-site',
      url: 'https://lw-site.fake.test',
      files: 2,
      uploaded: 2,
      rules: { format: 'files', redirects: [{ from: '/pricing', to: '/en/pricing', status: 302 }], headers: [] },
    });
    expect([...(fake.sites.get('lw-site')?.keys() ?? [])]).toEqual(['/_redirects', '/en/pricing.html', '/index.html']);
  });

  it('leaves out .env, .git, node_modules and the Pages Functions inputs and warns about the secret names', async () => {
    const dir = await tmpDir();
    await mkdir(join(dir, '.git'), { recursive: true });
    await mkdir(join(dir, 'node_modules', 'x'), { recursive: true });
    await mkdir(join(dir, 'functions'), { recursive: true });
    await writeFile(join(dir, 'index.html'), '<title>Home</title>');
    await writeFile(join(dir, '.env'), 'TOKEN=test-value');
    await writeFile(join(dir, '.git', 'config'), '[core]');
    await writeFile(join(dir, 'node_modules', 'x', 'index.js'), '');
    await writeFile(join(dir, 'functions', 'api.js'), '');
    await writeFile(join(dir, '_worker.js'), '');
    const fake = new FakeStaticSiteDriver();
    const warnings: string[] = [];
    const m = manager({ capabilities: { staticSite: 'acme' } }).extend('staticSite', 'acme', () => fake);
    await m.deployStatic(dir, { project: 'lw-site', warn: (line) => warnings.push(line) });
    expect([...(fake.sites.get('lw-site')?.keys() ?? [])]).toEqual(['/index.html']);
    expect(warnings).toEqual([
      'left out /.env: the name looks like a secret, and a static site never uploads it',
      'left out /.git/config: the name looks like a secret, and a static site never uploads it',
    ]);
  });

  it('uploads the left-out files only with includeIgnored', async () => {
    const dir = await tmpDir();
    await writeFile(join(dir, 'index.html'), '<title>Home</title>');
    await writeFile(join(dir, '.well-known-note'), 'x');
    const fake = new FakeStaticSiteDriver();
    const m = manager({ capabilities: { staticSite: 'acme' } }).extend('staticSite', 'acme', () => fake);
    await m.deployStatic(dir, { project: 'lw-site', includeIgnored: true });
    expect([...(fake.sites.get('lw-site')?.keys() ?? [])]).toEqual(['/.well-known-note', '/index.html']);
  });

  it('refuses an empty folder with edge.staticSite.empty', async () => {
    const dir = await tmpDir();
    const m = manager({ capabilities: { staticSite: 'fake' } });
    await expect(m.deployStatic(dir, { project: 'lw-site' })).rejects.toMatchObject({ code: 'edge.staticSite.empty' });
  });
});

const html = (): Response => new Response('<p>', { headers: { 'content-type': 'text/html' } });

/** A host for the probe: the shell for `/`, `route()` for the route, and `missing()` for the missing asset. */
function probeHost(route: () => Response, missing: () => Response): typeof fetch {
  return async (input) => {
    const path = new URL(String(input)).pathname;
    if (path === '/lw-probe-route') return route();
    if (path.startsWith('/assets/')) return missing();
    return html();
  };
}

async function siteFolder(files: Record<string, string>): Promise<string> {
  const dir = await tmpDir();
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(dir, path, '..'), { recursive: true });
    await writeFile(join(dir, path), text);
  }
  return dir;
}

describe('EdgeManager.deployStatic with retention', () => {
  const archive = (store: MemoryArchive) => ({ env: 'production', installed: true, store });
  const day = 86_400_000;

  it('carries the chunks of the earlier deploy, and the new build wins a clash', async () => {
    const store = new MemoryArchive();
    const fake = new FakeStaticSiteDriver();
    const { container, clock } = clockContainer(10 * day);
    const m = manager({ capabilities: { staticSite: 'acme' } }, container).extend('staticSite', 'acme', () => fake);
    const first = await siteFolder({ 'index.html': '<p>1', 'assets/app-a1.js': 'one', 'assets/shared.css': 'old' });
    const out1 = await m.deployStatic(first, { project: 'lw-site', archive: archive(store) });
    expect(out1.retention).toEqual({ status: 'retained', merged: 0, archived: 2, pruned: 0 });
    const second = await siteFolder({ 'index.html': '<p>2', 'assets/app-b2.js': 'two', 'assets/shared.css': 'new' });
    const lines: string[] = [];
    await clock.advance(day);
    const out2 = await m.deployStatic(second, { project: 'lw-site', archive: archive(store), report: (l) => lines.push(l) });
    expect(out2.retention).toEqual({ status: 'retained', merged: 1, archived: 2, pruned: 0 });
    const site = fake.sites.get('lw-site');
    expect([...(site?.keys() ?? [])].sort()).toEqual(['/assets/app-a1.js', '/assets/app-b2.js', '/assets/shared.css', '/index.html']);
    expect(Buffer.from(site?.get('/assets/shared.css')?.body ?? []).toString()).toBe('new');
    expect(lines).toEqual(['retained lw-site: merged 1, archived 2, pruned 0']);
    expect(store.keys().filter((k) => k.endsWith('.html'))).toEqual([]);
  });

  it('writes no generation when the provider refuses the upload after the merge', async () => {
    const store = new MemoryArchive();
    const replay = replayFetch([], 'pages');
    const m = new EdgeManager(edgeConfig.parse({ providers: { cloudflare: { apiToken: 'test-token', accountId: 'acc1' } }, capabilities: { staticSite: 'cloudflare' } }), clockContainer(day).container, { fetch: replay.fetch });
    const folder = await siteFolder({ '404.html': 'x', 'assets/app-a1.js': 'one' });
    await expect(m.deployStatic(folder, { project: 'lw-site', archive: archive(store) })).rejects.toMatchObject({ code: 'edge.cloudflare.request' });
    expect(store.calls).toEqual(['list']);
    expect(store.keys()).toEqual([]);
  });

  it('warns for a Pages folder with assets and no 404.html', async () => {
    const fake = new FakeStaticSiteDriver();
    const m = manager({ capabilities: { staticSite: 'cloudflare' } }).extend('staticSite', 'cloudflare', () => fake);
    const folder = await siteFolder({ 'index.html': '<p>', 'assets/app-a1.js': 'one' });
    const warnings: string[] = [];
    await m.deployStatic(folder, { project: 'lw-site', warn: (l) => warnings.push(l) });
    expect(warnings).toEqual([`warn ${folder} has assets/ and no 404.html: Pages answers a missing chunk with the app shell; add a top-level 404.html`]);
  });

  it('gives no 404 warning for a provider other than cloudflare', async () => {
    const fake = new FakeStaticSiteDriver();
    const m = manager({ capabilities: { staticSite: 'acme' } }).extend('staticSite', 'acme', () => fake);
    const warnings: string[] = [];
    await m.deployStatic(await siteFolder({ 'index.html': '<p>', 'assets/a.js': 'a' }), { project: 'lw-site', warn: (l) => warnings.push(l) });
    expect(warnings).toEqual([]);
  });

  it('probes edge.assets.probe after the upload and names the rollback hint of the driver on a failure', async () => {
    const fake = new HintedStaticSiteDriver();
    const m = new EdgeManager(edgeConfig.parse({ capabilities: { staticSite: 'acme' }, assets: { probe: ['https://site.example.test'] } }), undefined, {
      fetch: probeHost(html, html),
    }).extend('staticSite', 'acme', () => fake);
    const lines: string[] = [];
    const out = await m.deployStatic(await siteFolder({ '404.html': 'x', 'index.html': '<p>' }), { project: 'lw-site', report: (l) => lines.push(l) });
    expect(out.probe?.[0]?.ok).toBe(false);
    expect(lines[2]).toBe('FAIL https://site.example.test/assets/lw-probe-missing.js 200 text/html (shell served for a missing asset)');
    expect(out.failures).toEqual(['the probe failed and lw-site is live. Roll back: acme restore lw-site']);
  });

  it('names a new deploy of the previous build when the driver has no rollback hint', async () => {
    const m = new EdgeManager(edgeConfig.parse({ capabilities: { staticSite: 'acme' }, assets: { probe: ['https://site.example.test'] } }), undefined, {
      fetch: probeHost(html, html),
    }).extend('staticSite', 'acme', () => new FakeStaticSiteDriver());
    const out = await m.deployStatic(await siteFolder({ '404.html': 'x', 'index.html': '<p>' }), { project: 'lw-site' });
    expect(out.failures).toEqual(['the probe failed and lw-site is live. Roll back: deploy the previous build folder again with lw deploy static --project lw-site']);
  });

  it('gives the Pages rollback as the hint of the cloudflare staticSite driver', () => {
    const config = edgeConfig.parse({ providers: { cloudflare: { apiToken: 'test-token', accountId: 'acc1' } }, capabilities: { staticSite: 'cloudflare' } });
    const m = new EdgeManager(config, undefined, { fetch: replayFetch([], 'pages').fetch });
    expect(m.capability('staticSite').rollbackHint?.('lw-site')).toBe(
      'POST /accounts/<account id>/pages/projects/lw-site/deployments/<previous deployment id>/rollback, or Rollback on the previous deployment in the Pages dashboard',
    );
  });

  it('fails the run after the upload when the archive fails and retention is required', async () => {
    const store = new MemoryArchive();
    store.failOn = 'put';
    const fake = new FakeStaticSiteDriver();
    const m = manager({ capabilities: { staticSite: 'acme' }, retention: { required: true } }, clockContainer(day).container).extend('staticSite', 'acme', () => fake);
    const warnings: string[] = [];
    const out = await m.deployStatic(await siteFolder({ 'index.html': '<p>', 'assets/a.js': 'a' }), { project: 'lw-site', archive: archive(store), warn: (l) => warnings.push(l) });
    expect(out.failures).toEqual(['the archive failed and edge.retention.required is true; lw-site is live']);
    expect(warnings).toEqual(['warn retention archive failed: The archive store failed: store put is down']);
    expect(out.retention?.status).toBe('failed');
    expect(fake.sites.has('lw-site')).toBe(true);
  });
});

describe('EdgeManager.tenantSlugs', () => {
  it('checks every slug before the first deploy', () => {
    const m = manager({ tenants: { one: {}, two: {} } });
    expect(m.tenantSlugs()).toEqual(['one', 'two']);
    expect(() => m.tenantSlugs(['one', 'ghost'])).toThrow(expect.objectContaining({ code: 'edge.tenant.unknown' }));
  });
});
