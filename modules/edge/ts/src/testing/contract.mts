// The contract suites of the 13 edge driver kinds. Every driver runs the suite of
// its kind: `runContract(cdnContract, make)`. A real driver runs it against recorded HTTP
// exchanges (`replayMake`). The sample settings are fixed, so a fixture file records the calls
// that a driver makes for exactly these settings.
import assert from 'node:assert/strict';
import { moduleFixture } from '@launchwrighthq/kernel';
import { type ContractCase, defineContract } from '@launchwrighthq/kernel/testing';
import { CDN_SPEC_VERSION, type CdnDriver, cdnSettings } from '../drivers/cdn/contract.mts';
import { COMPUTE_SPEC_VERSION, type ComputeDriver, computeSettings } from '../drivers/compute/contract.mts';
import { CUSTOM_HOSTNAMES_SPEC_VERSION, type CustomHostnamesDriver, customHostnamesSettings } from '../drivers/customHostnames/contract.mts';
import { DNS_SPEC_VERSION, type DnsDriver, dnsSettings } from '../drivers/dns/contract.mts';
import { IMAGES_SPEC_VERSION, type ImagesDriver, imagesSettings } from '../drivers/images/contract.mts';
import { KV_SPEC_VERSION, type KvDriver, kvSettings } from '../drivers/kv/contract.mts';
import { LOAD_BALANCER_SPEC_VERSION, type LoadBalancerDriver, loadBalancerSettings } from '../drivers/loadBalancer/contract.mts';
import { OBJECT_STORE_SPEC_VERSION, type ObjectStoreDriver, objectStoreSettings } from '../drivers/objectStore/contract.mts';
import { PURGE_SPEC_VERSION, type PurgeDriver, purgeSettings } from '../drivers/purge/contract.mts';
import { SIGNED_URL_SPEC_VERSION, type SignedUrlDriver, signedUrlSettings } from '../drivers/signedUrl/contract.mts';
import { VIDEO_SPEC_VERSION, type VideoDriver, videoSettings } from '../drivers/video/contract.mts';
import { WAF_SPEC_VERSION, type WafDriver, wafSettings } from '../drivers/waf/contract.mts';
import { ZONE_CONFIG_SPEC_VERSION, type ZoneConfigDriver, type ZoneConfigSettings, zoneConfigSettings } from '../drivers/zoneConfig/contract.mts';
import { STATIC_SITE_SPEC_VERSION, type StaticSiteDriver, staticSiteSettings } from '../drivers/staticSite/contract.mts';
import type { Capability } from '../services/capabilities.mts';
import type { EdgeDriver } from '../services/driver.mts';
import { desiredState } from '../services/specs.mts';
import { diffState } from '../services/state.mts';
import { routeOf, type StaticRoute } from './static-route.mts';

/** The cases file of a kind: `fixtures/contract/<kind>.cases.json` of the module. */
const casesFile = (kind: string): URL => moduleFixture(import.meta.url, `contract/${kind}.cases.json`);

/** The settings that every contract case uses, after the schema defaults. */
export const SAMPLES = {
  cdn: cdnSettings.parse({ host: 'cdn.example.test', origin: 'origin.example.test' }),
  signedUrl: signedUrlSettings.parse({}),
  purge: purgeSettings.parse({}),
  compute: computeSettings.parse({ name: 'lw-edge', routes: ['app.example.test/*'] }),
  kv: kvSettings.parse({ namespace: 'lw-edge-kv' }),
  objectStore: objectStoreSettings.parse({ buckets: ['lw-media'] }),
  dns: dnsSettings.parse({ records: [{ type: 'A', name: 'www.example.test', content: '203.0.113.10', ttl: 300 }] }),
  customHostnames: customHostnamesSettings.parse({ hostnames: ['shop.customer.test'] }),
  loadBalancer: loadBalancerSettings.parse({
    name: 'lw-origins',
    origins: [
      { name: 'a', address: '203.0.113.11' },
      { name: 'b', address: '203.0.113.12' },
    ],
    healthCheck: { path: '/health' },
  }),
  waf: wafSettings.parse({ rules: [{ description: 'block admin', action: 'block', paths: ['/admin'] }] }),
  images: imagesSettings.parse({ enabled: true }),
  video: videoSettings.parse({}),
  staticSite: staticSiteSettings.parse({ project: 'lw-site', domains: ['www.example.test'] }),
};

/** The purge targets of the purge cases. */
export const PURGE_SAMPLES = {
  urls: { urls: ['https://cdn.example.test/a.css', 'https://cdn.example.test/b.js'] },
  tags: { tags: ['article-42', 'home'] },
  all: { all: true as const },
};

/** The bundle of the compute case. */
export const COMPUTE_SAMPLE = {
  name: 'lw-edge',
  code: 'export default { fetch() { return new Response("ok"); } };\n',
  package: new TextEncoder().encode('lw-edge-package'),
  compatibilityDate: '2026-11-01',
};

/** The expiry of the signed URL cases: 2100-01-01T00:00:00Z. */
export const SIGNED_URL_EXPIRY = 4_102_444_800;

/** The cases that every edge driver kind shares: identity, an empty apply, and a plan and apply round trip. */
function stateCases<S, D extends EdgeDriver<S>>(capability: Capability, sample: S): ContractCase<D>[] {
  return [
    {
      name: 'names its capability and provider',
      run(d) {
        assert.equal(d.capability, capability);
        assert.equal(d.name, d.provider);
        assert.match(d.provider, /^[a-z][a-z0-9-]*$/);
      },
    },
    {
      name: 'apply with no changes writes nothing',
      async run(d) {
        await d.apply(sample, []);
      },
    },
    {
      name: 'apply makes the provider state match the desired state',
      async run(d) {
        const desired = desiredState(capability, sample);
        const before = await d.read(sample);
        for (const key of Object.keys(before)) assert.ok(Object.hasOwn(desired, key), `read gave key "${key}", which the desired state does not name`);
        const changes = diffState(desired, before);
        if (changes.length > 0) await d.apply(sample, changes);
        assert.deepEqual(diffState(desired, await d.read(sample)), []);
      },
    },
  ];
}

export const cdnContract = defineContract<CdnDriver>('cdn', CDN_SPEC_VERSION, [
  ...stateCases<typeof SAMPLES.cdn, CdnDriver>('cdn', SAMPLES.cdn),
  {
    name: 'publicUrl gives https on the host with each key segment encoded',
    run(d) {
      assert.equal(d.publicUrl(SAMPLES.cdn, '/articles/a b/cover.jpg'), 'https://cdn.example.test/articles/a%20b/cover.jpg');
    },
  },
], { casesFile: casesFile('cdn') });

export const signedUrlContract = defineContract<SignedUrlDriver>('signedUrl', SIGNED_URL_SPEC_VERSION, [
  ...stateCases<typeof SAMPLES.signedUrl, SignedUrlDriver>('signedUrl', SAMPLES.signedUrl),
  {
    name: 'a signed URL verifies before its expiry and fails after it',
    async run(d) {
      const url = await d.sign('https://cdn.example.test/v/1/index.m3u8', { expiresAt: SIGNED_URL_EXPIRY });
      assert.ok(url.startsWith('https://cdn.example.test/'), url);
      assert.equal(await d.verify(url, SIGNED_URL_EXPIRY - 60), true);
      assert.equal(await d.verify(url, SIGNED_URL_EXPIRY + 1), false);
    },
  },
  {
    name: 'a URL with another path or without a token fails',
    async run(d) {
      const url = await d.sign('https://cdn.example.test/v/1/index.m3u8', { expiresAt: SIGNED_URL_EXPIRY });
      assert.equal(await d.verify(url.replace('/v/1/', '/v/2/'), SIGNED_URL_EXPIRY - 60), false);
      assert.equal(await d.verify('https://cdn.example.test/v/1/index.m3u8', SIGNED_URL_EXPIRY - 60), false);
    },
  },
], { casesFile: casesFile('signedUrl') });

export const purgeContract = defineContract<PurgeDriver>('purge', PURGE_SPEC_VERSION, [
  ...stateCases<typeof SAMPLES.purge, PurgeDriver>('purge', SAMPLES.purge),
  { name: 'purges URLs', run: (d) => d.purge(PURGE_SAMPLES.urls) },
  { name: 'purges tags', run: (d) => d.purge(PURGE_SAMPLES.tags) },
  { name: 'purges everything', run: (d) => d.purge(PURGE_SAMPLES.all) },
], { casesFile: casesFile('purge') });

export const computeContract = defineContract<ComputeDriver>('compute', COMPUTE_SPEC_VERSION, [
  ...stateCases<typeof SAMPLES.compute, ComputeDriver>('compute', SAMPLES.compute),
  {
    name: 'deploy uploads the bundle and gives its name',
    async run(d) {
      const out = await d.deploy(COMPUTE_SAMPLE);
      assert.equal(out.name, 'lw-edge');
    },
  },
], { casesFile: casesFile('compute') });

export const kvContract = defineContract<KvDriver>('kv', KV_SPEC_VERSION, [
  ...stateCases<typeof SAMPLES.kv, KvDriver>('kv', SAMPLES.kv),
  {
    name: 'put then get gives the value, and delete removes it',
    async run(d) {
      await d.put('greeting', 'hello', { ttl: 120 });
      assert.equal(await d.get('greeting'), 'hello');
      await d.delete('greeting');
      assert.equal(await d.get('greeting'), null);
    },
  },
], { casesFile: casesFile('kv') });

export const objectStoreContract = defineContract<ObjectStoreDriver>('objectStore', OBJECT_STORE_SPEC_VERSION, [
  ...stateCases<typeof SAMPLES.objectStore, ObjectStoreDriver>('objectStore', SAMPLES.objectStore),
  {
    name: 'storageConfig names the bucket and holds no credential',
    run(d) {
      const out = d.storageConfig('lw-media');
      assert.ok(out.driver === 's3' || out.driver === 'bunny');
      assert.ok(Object.values(out.config).includes('lw-media'), JSON.stringify(out));
      for (const key of Object.keys(out.config)) assert.doesNotMatch(key, /secret|password|accesskey|token/i);
    },
  },
], { casesFile: casesFile('objectStore') });

export const dnsContract = defineContract<DnsDriver>('dns', DNS_SPEC_VERSION, stateCases<typeof SAMPLES.dns, DnsDriver>('dns', SAMPLES.dns), { casesFile: casesFile('dns') });

export const customHostnamesContract = defineContract<CustomHostnamesDriver>('customHostnames', CUSTOM_HOSTNAMES_SPEC_VERSION, [
  ...stateCases<typeof SAMPLES.customHostnames, CustomHostnamesDriver>('customHostnames', SAMPLES.customHostnames),
  {
    name: 'status of a hostname after apply says that it exists',
    async run(d) {
      const s = SAMPLES.customHostnames;
      const changes = diffState(desiredState('customHostnames', s), await d.read(s));
      await d.apply(s, changes);
      const status = await d.status('shop.customer.test');
      assert.equal(status.hostname, 'shop.customer.test');
      assert.equal(status.exists, true);
      assert.ok(['pending', 'issued'].includes(status.certificate), status.certificate);
    },
  },
], { casesFile: casesFile('customHostnames') });

export const loadBalancerContract = defineContract<LoadBalancerDriver>(
  'loadBalancer',
  LOAD_BALANCER_SPEC_VERSION,
  stateCases<typeof SAMPLES.loadBalancer, LoadBalancerDriver>('loadBalancer', SAMPLES.loadBalancer),
  { casesFile: casesFile('loadBalancer') },
);

export const wafContract = defineContract<WafDriver>('waf', WAF_SPEC_VERSION, stateCases<typeof SAMPLES.waf, WafDriver>('waf', SAMPLES.waf), { casesFile: casesFile('waf') });

export const imagesContract = defineContract<ImagesDriver>('images', IMAGES_SPEC_VERSION, [
  ...stateCases<typeof SAMPLES.images, ImagesDriver>('images', SAMPLES.images),
  {
    name: 'url keeps the host of the source and names the width',
    run(d) {
      const url = d.url('https://cdn.example.test/img/a.jpg', { width: 320, quality: 80 });
      assert.ok(url.startsWith('https://cdn.example.test/'), url);
      assert.match(url, /320/);
    },
  },
], { casesFile: casesFile('images') });

export const videoContract = defineContract<VideoDriver>('video', VIDEO_SPEC_VERSION, [
  ...stateCases<typeof SAMPLES.video, VideoDriver>('video', SAMPLES.video),
  {
    name: 'upload, get and delete a video',
    async run(d) {
      const info = await d.upload({ url: 'https://origin.example.test/clip.mp4', name: 'clip' });
      assert.ok(info.id !== '');
      assert.equal(info.name, 'clip');
      const got = await d.get(info.id);
      assert.ok(got !== null);
      assert.ok(['queued', 'processing', 'ready', 'error'].includes(got.state), got.state);
      await d.delete(info.id);
      assert.ok(d.playbackUrl(info.id).startsWith('https://'));
    },
  },
], { casesFile: casesFile('video') });

/** The `zoneConfig` suite for a provider's own setting names: `sample` holds one or two settings. */
export function zoneConfigContract(sample: ZoneConfigSettings) {
  const parsed = zoneConfigSettings.parse(sample);
  return defineContract<ZoneConfigDriver>('zoneConfig', ZONE_CONFIG_SPEC_VERSION, stateCases<ZoneConfigSettings, ZoneConfigDriver>('zoneConfig', parsed), { casesFile: casesFile('zoneConfig') });
}

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

/** The files of the staticSite deploy case: two pages, `_redirects` and `_headers`. */
export const STATIC_SITE_SAMPLE = {
  project: 'lw-site',
  branch: 'main',
  files: [
    { path: '/index.html', body: utf8('<!doctype html><title>Home</title>\n') },
    { path: '/en/pricing.html', body: utf8('<!doctype html><title>Pricing</title>\n') },
    { path: '/_redirects', body: utf8('/pricing /en/pricing 302\n') },
    { path: '/_headers', body: utf8('/en/*\n  Cache-Control: public, max-age=300\n') },
  ],
};

/**
 * The deploy of the rules case: the pages of `STATIC_SITE_SAMPLE`, and rules with a page that has
 * a locale prefix, a `:slug` placeholder, a splat and two header blocks.
 */
export const STATIC_SITE_RULES_SAMPLE = {
  ...STATIC_SITE_SAMPLE,
  files: [
    ...STATIC_SITE_SAMPLE.files.filter((f) => !f.path.startsWith('/_')),
    { path: '/_redirects', body: utf8('/pricing /en/pricing 302\n/blog/:slug /en/blog/:slug 301\n/docs/* /en/docs/:splat 302\n') },
    { path: '/_headers', body: utf8('/en/*\n  Cache-Control: public, max-age=300\n/en/pricing\n  X-Frame-Options: DENY\n') },
  ],
};

const SITE = 'https://www.example.test';
const CACHE = { 'cache-control': 'public, max-age=300' };

/** The answer that each request gets from the rules of `STATIC_SITE_RULES_SAMPLE`. */
export const STATIC_SITE_ROUTES: ReadonlyArray<[string, StaticRoute]> = [
  [`${SITE}/pricing`, { redirect: { status: 302, location: `${SITE}/en/pricing` }, headers: {} }],
  [`${SITE}/en/pricing`, { headers: { ...CACHE, 'x-frame-options': 'DENY' } }],
  [`${SITE}/x/en/pricing`, { headers: {} }],
  [`${SITE}/blog/hello`, { redirect: { status: 301, location: `${SITE}/en/blog/hello` }, headers: {} }],
  [`${SITE}/blog/a/b`, { headers: {} }],
  [`${SITE}/en/blog/hello`, { headers: CACHE }],
  [`${SITE}/docs/a/b`, { redirect: { status: 302, location: `${SITE}/en/docs/a/b` }, headers: {} }],
];

export const staticSiteContract = defineContract<StaticSiteDriver>('staticSite', STATIC_SITE_SPEC_VERSION, [
  ...stateCases<typeof SAMPLES.staticSite, StaticSiteDriver>('staticSite', SAMPLES.staticSite),
  {
    name: 'deploy uploads the pages and gives the URL',
    async run(d) {
      const out = await d.deploy(STATIC_SITE_SAMPLE);
      assert.equal(out.project, 'lw-site');
      assert.equal(out.files, 2);
      assert.ok(out.uploaded <= 2, String(out.uploaded));
      assert.match(out.url, /^https:\/\//);
    },
  },
  {
    name: 'deploy sends rules that redirect and set headers as _redirects and _headers say',
    async run(d) {
      const out = await d.deploy(STATIC_SITE_RULES_SAMPLE);
      for (const [url, want] of STATIC_SITE_ROUTES) assert.deepEqual(routeOf(out.rules, url), want, url);
    },
  },
], { casesFile: casesFile('staticSite') });
