// The edge capabilities and which provider supports which. The table is data: `lw edge plan` prints its notes, and the README repeats it.

/** The capabilities of the edge. Each one is its own driver kind. */
export const CAPABILITIES = [
  'cdn',
  'signedUrl',
  'purge',
  'compute',
  'kv',
  'objectStore',
  'dns',
  'customHostnames',
  'loadBalancer',
  'waf',
  'images',
  'video',
  'zoneConfig',
  'staticSite',
] as const;
export type Capability = (typeof CAPABILITIES)[number];

/** The providers that the framework ships drivers for. `fake` supports every capability. */
export const PROVIDERS = ['cloudflare', 'fastly', 'bunny'] as const;
export type BuiltinProvider = (typeof PROVIDERS)[number];

/**
 * The product of each provider per capability. `null` means the provider has no
 * product for the capability, so the framework ships no driver for it.
 */
export const SUPPORT: Record<Capability, Record<BuiltinProvider, string | null>> = {
  cdn: { cloudflare: 'proxied DNS record', fastly: 'service domain and backend', bunny: 'pull zone' },
  signedUrl: {
    cloudflare: 'framework code: the edge app checks the token',
    fastly: 'framework code: the edge app checks the token',
    bunny: 'Token Authentication',
  },
  purge: { cloudflare: 'Cache Purge (URL, tag, all)', fastly: 'purge (URL, surrogate key, all)', bunny: 'purge (URL, CDN-Tag, all)' },
  compute: { cloudflare: 'Workers', fastly: 'Compute (Wasm, 50 ms CPU)', bunny: 'Edge Scripting (Deno)' },
  kv: { cloudflare: 'Workers KV', fastly: 'KV Store', bunny: null },
  objectStore: { cloudflare: 'R2', fastly: 'Object Storage (add-on)', bunny: 'Storage (S3 API)' },
  dns: { cloudflare: 'DNS (primary)', fastly: null, bunny: 'Bunny DNS' },
  customHostnames: {
    cloudflare: 'Cloudflare for SaaS',
    fastly: 'managed TLS subscriptions, limited count',
    bunny: 'pull zone hostname and free certificate',
  },
  loadBalancer: { cloudflare: 'Load Balancing', fastly: 'directors with health checks', bunny: 'CDN Load Balancer' },
  waf: { cloudflare: 'WAF custom rules', fastly: 'Next-Gen WAF', bunny: 'Shield' },
  images: { cloudflare: 'Images (transformations)', fastly: 'Image Optimizer', bunny: 'Optimizer' },
  video: { cloudflare: 'Stream', fastly: null, bunny: 'Stream' },
  zoneConfig: { cloudflare: 'zone settings', fastly: 'service settings', bunny: 'pull zone settings' },
  staticSite: { cloudflare: 'Pages (direct upload)', fastly: null, bunny: 'storage zone behind a pull zone' },
};

/** True for a name in `CAPABILITIES`. */
export function isCapability(name: string): name is Capability {
  return (CAPABILITIES as readonly string[]).includes(name);
}

/** The note for a provider and a capability, or undefined for a provider outside the table. */
export function supportNote(capability: Capability, provider: string): string | null | undefined {
  return (PROVIDERS as readonly string[]).includes(provider) ? SUPPORT[capability][provider as BuiltinProvider] : undefined;
}
