import { BootError, CLOCK, type Clock, CONFIG, type Container, LaunchwrightError, messageOf, systemClock } from '@launchwrighthq/kernel';
import type { EdgeConfig } from '../config.mts';
import { EDGE_FETCH } from '../tokens.mts';
import { type Capability, CAPABILITIES, isCapability } from './capabilities.mts';
import type { EdgeDriver, EdgeDriverFactory } from './driver.mts';
import { builtinDrivers, type ProviderDrivers } from './registry.mts';
import type { CapabilityDrivers } from './specs.mts';
import type { ComputeBundle, Deployment } from '../drivers/compute/contract.mts';
import type { StaticDeployment, StaticSiteDriver } from '../drivers/staticSite/contract.mts';
import { CloudflareApi } from './cloudflare-api.mts';
import { type ArchiveTarget, beginRetention, pagesNotFoundWarning, probeDeploy, probeLines, type RetentionReport, retentionLine } from './client-deploy.mts';
import type { ProbeResult } from './probe.mts';
import { readStaticFolder, type StaticFolderOptions } from './static-folder.mts';
import { CloudflareTokens } from './tokens.mts';

/** The message of an error. A zod error gives its first issue as `<path>: <message>`. */
function issueMessage(err: unknown): string {
  const issues = (err as { issues?: Array<{ path?: PropertyKey[]; message?: string }> }).issues;
  if (Array.isArray(issues) && issues[0] !== undefined) {
    const path = (issues[0].path ?? []).map(String).join('.');
    return `${path === '' ? 'config' : `"${path}"`}: ${issues[0].message ?? 'is invalid'}`;
  }
  return messageOf(err);
}

/** The key inside a driver config that an error names: `context.key` or the first zod issue path. */
function keyOf(err: unknown): string | undefined {
  for (let e: unknown = err, depth = 0; e && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    if (e instanceof LaunchwrightError && typeof e.context.key === 'string') return e.context.key;
    const issues = (e as { issues?: Array<{ path?: PropertyKey[] }> }).issues;
    if (Array.isArray(issues) && issues[0]?.path) return issues[0].path.map(String).join('.');
  }
  return undefined;
}

const CLOUDFLARE_OPTION_KEYS = ['zoneId', 'accountId', 'namespaceId'] as const;
const FASTLY_OPTION_KEYS = ['serviceId', 'storeId', 'workspaceId', 'objectStorageRegion', 'certificateAuthority'] as const;
const BUNNY_OPTION_KEYS = ['pullZoneId', 'dnsZoneId', 'loadBalancerId', 'shieldZoneId', 'videoLibraryId', 'storageRegion'] as const;

/**
 * The driver keys that the `options` of a stack file (`deploy/edge/*.toml`) may set, per provider:
 * resource ids and settings without a secret. Credentials (`apiToken`, `apiKey`, `securityKey`,
 * `signingKey`, `videoApiKey`, object storage keys), endpoints (`apiBase`, `videoBase`, `streamHost`,
 * `videoCdnHost`) and the `signedUrl` table come only from config section `edge`.
 */
export const STACK_OPTION_KEYS: Readonly<Record<string, readonly string[]>> = {
  cloudflare: CLOUDFLARE_OPTION_KEYS,
  fastly: FASTLY_OPTION_KEYS,
  bunny: BUNNY_OPTION_KEYS,
  fake: [...CLOUDFLARE_OPTION_KEYS, ...FASTLY_OPTION_KEYS, ...BUNNY_OPTION_KEYS],
};

export interface StaticDeployOptions extends StaticFolderOptions {
  project: string;
  provider?: string;
  branch?: string;
  options?: Record<string, unknown>;
  /** The archive of chunk retention. Without it, no retention runs. */
  archive?: ArchiveTarget;
  /** False: `--no-retain`. */
  retain?: boolean;
  /** Gets the retention summary and one line per probe request, after the upload. */
  report?: (line: string) => void;
}

export interface StaticDeployResult extends StaticDeployment {
  retention?: RetentionReport;
  probe?: ProbeResult[];
  /** Each reason for exit 1 after the upload. The deploy is live. */
  failures?: string[];
}

/** The rollback of a static site that failed its probe: the hint of its driver, else a new deploy of the previous build. */
function staticRollback(driver: StaticSiteDriver, project: string): string {
  return driver.rollbackHint?.(project) ?? `deploy the previous build folder again with lw deploy static --project ${project}`;
}

export interface EdgeManagerOptions {
  /** The fetch of the provider calls. Default: `EDGE_FETCH` from the container, else the global fetch. */
  fetch?: typeof fetch;
  /** The built-in drivers. Tests replace them. */
  drivers?: Record<string, ProviderDrivers>;
}

/**
 * The edge drivers of a project: one driver kind per capability, one driver per provider.
 * `capability(name, provider?)` gives a driver; a provider without a driver for the capability
 * throws `edge.capability.unsupported`, which names the providers that support it.
 */
export class EdgeManager {
  private readonly factories = new Map<Capability, Map<string, EdgeDriverFactory>>();
  private readonly built = new Map<string, EdgeDriver<never>>();
  private readonly fetchFn: typeof fetch | undefined;
  private readonly optionKeys = new Map<string, Set<string>>();

  constructor(
    readonly config: EdgeConfig,
    private readonly container?: Container,
    opts: EdgeManagerOptions = {},
  ) {
    this.fetchFn = opts.fetch;
    for (const [provider, keys] of Object.entries(STACK_OPTION_KEYS)) this.optionKeys.set(provider, new Set(keys));
    for (const cap of CAPABILITIES) this.factories.set(cap, new Map());
    for (const [provider, drivers] of Object.entries(opts.drivers ?? builtinDrivers())) {
      for (const [cap, factory] of Object.entries(drivers)) {
        if (factory && isCapability(cap)) this.factories.get(cap)?.set(provider, factory);
      }
    }
  }

  /** Every provider with a driver for the capability, `fake` last. */
  providersFor(capability: Capability): string[] {
    const names = [...(this.factories.get(capability)?.keys() ?? [])].sort();
    return [...names.filter((n) => n !== 'fake'), ...names.filter((n) => n === 'fake')];
  }

  /** True when the provider has a driver for the capability. */
  supports(capability: Capability, provider: string): boolean {
    return this.factories.get(capability)?.has(provider) ?? false;
  }

  /** The error for a provider without a driver for the capability. It names the providers that have one. */
  unsupported(capability: Capability, provider: string): LaunchwrightError {
    const others = this.providersFor(capability).filter((p) => p !== 'fake' && p !== provider);
    const hint = others.length > 0 ? `Providers that support ${capability}: ${others.join(', ')}.` : `No other provider supports ${capability}.`;
    return new LaunchwrightError('edge.capability.unsupported', `Provider "${provider}" does not support the edge capability "${capability}". ${hint}`, {
      context: { capability, provider, supportedBy: others },
    });
  }

  /**
   * Adds or replaces the driver of a provider for a capability. A built driver of that pair is
   * dropped. `optionKeys` adds driver keys that stack `options` may set for the provider; give ids
   * and settings without a secret only.
   */
  extend(capability: Capability, provider: string, factory: EdgeDriverFactory, optionKeys: readonly string[] = []): this {
    this.factories.get(capability)?.set(provider, factory);
    const keys = this.optionKeys.get(provider) ?? new Set<string>();
    for (const key of optionKeys) keys.add(key);
    this.optionKeys.set(provider, keys);
    for (const key of [...this.built.keys()]) if (key.startsWith(`${capability}:${provider}:`)) this.built.delete(key);
    return this;
  }

  /** The provider that config section `edge.capabilities` picks for a capability, or undefined. */
  selected(capability: Capability): string | undefined {
    const sel = this.config.capabilities[capability];
    return sel === undefined ? undefined : typeof sel === 'string' ? sel : sel.provider;
  }

  /**
   * The config of a driver: the provider keys, then the keys of `edge.capabilities.<capability>`,
   * then `options`. Throws `edge.options.forbidden` for an `options` key outside
   * `STACK_OPTION_KEYS` of the provider, so a stack file cannot change a credential or an endpoint.
   */
  driverConfig(capability: Capability, provider: string, options: Record<string, unknown> = {}): Record<string, unknown> {
    const allowed = this.optionKeys.get(provider) ?? new Set<string>();
    for (const key of Object.keys(options)) {
      if (!allowed.has(key)) {
        const list = [...allowed].sort().join(', ') || 'none';
        throw new LaunchwrightError(
          'edge.options.forbidden',
          `The stack options of the ${provider} ${capability} driver cannot set "${key}". Stack options may set: ${list}. Put credentials and endpoints in config section edge.providers.${provider}.`,
          { context: { capability, provider, key } },
        );
      }
    }
    const sel = this.config.capabilities[capability];
    const own = sel !== undefined && typeof sel !== 'string' && sel.provider === provider ? Object.fromEntries(Object.entries(sel).filter(([k]) => k !== 'provider')) : {};
    return { ...(this.config.providers[provider] ?? {}), ...own, ...options };
  }

  /**
   * The driver of a capability. Without `provider`, the provider of `edge.capabilities`.
   * A driver without `options` is built once per pair. Throws `edge.capability.unsupported`,
   * `edge.capability.unconfigured`, `edge.options.forbidden`, or `edge.driver.build` with `context.key`.
   */
  capability<C extends Capability>(capability: C, provider?: string, options?: Record<string, unknown>): CapabilityDrivers[C] {
    const name = provider ?? this.selected(capability);
    if (name === undefined) {
      throw new LaunchwrightError('edge.capability.unconfigured', `No provider is set for the edge capability "${capability}". Set edge.capabilities.${capability}.`, {
        context: { capability, key: `edge.capabilities.${capability}` },
      });
    }
    const factory = this.factories.get(capability)?.get(name);
    if (factory === undefined) throw this.unsupported(capability, name);
    const cacheKey = `${capability}:${name}:`;
    if (options === undefined) {
      const cached = this.built.get(cacheKey);
      if (cached) return cached as unknown as CapabilityDrivers[C];
    }
    const cfg = this.driverConfig(capability, name, options);
    let driver: EdgeDriver<never>;
    try {
      driver = factory(cfg, { fetch: this.resolveFetch(), ...(this.container ? { container: this.container } : {}) });
    } catch (err) {
      const key = keyOf(err);
      throw new LaunchwrightError('edge.driver.build', `Cannot build the ${name} driver of the edge capability "${capability}": ${issueMessage(err)}`, {
        cause: err,
        context: { capability, provider: name, ...(key ? { key } : {}) },
      });
    }
    if (options === undefined) this.built.set(cacheKey, driver);
    return driver as unknown as CapabilityDrivers[C];
  }

  /**
   * Builds the driver of every capability in `edge.capabilities`. Throws `BootError` that names the
   * key: `edge.capabilities.<capability>` for a provider without the capability, else the missing
   * or bad key under `edge.providers.<provider>` (or the capability table that holds it).
   */
  checkDrivers(): void {
    const envFile = this.container?.has(CONFIG) ? this.container.get(CONFIG).envFile : '.env';
    const fail = (code: string, key: string, reason: string, cause?: unknown): BootError =>
      new BootError(code, `Boot failed in module "edge": key "${key}" ${reason}. Check ${envFile}.`, {
        ...(cause !== undefined ? { cause } : {}),
        context: { module: 'edge', key, envFile },
      });
    for (const cap of CAPABILITIES) {
      const provider = this.selected(cap);
      if (provider === undefined) continue;
      if (!this.supports(cap, provider)) {
        throw fail('edge.capability.unsupported', `edge.capabilities.${cap}`, this.unsupported(cap, provider).message.replace(/\.$/, ''));
      }
      try {
        this.capability(cap);
      } catch (err) {
        const key = keyOf(err);
        const sel = this.config.capabilities[cap];
        const inOwn = key !== undefined && sel !== undefined && typeof sel !== 'string' && Object.hasOwn(sel, key.split('.')[0] ?? '');
        const where = key === undefined ? `edge.providers.${provider}` : inOwn ? `edge.capabilities.${cap}.${key}` : `edge.providers.${provider}.${key}`;
        throw fail('edge.driver.config', where, `is missing or invalid for the ${provider} ${cap} driver (${issueMessage(err)})`, err);
      }
    }
  }

  /**
   * Uploads the folder `dir` as the static site `project` through the `staticSite` driver of
   * `provider` (default: `edge.capabilities.staticSite`). The ignore list of `readStaticFolder`
   * leaves out dot files, `node_modules` and the Pages Functions inputs unless `includeIgnored`.
   * With `archive`, chunk retention runs around the upload. Then the probe runs on
   * `edge.assets.probe`. `failures` names each reason for exit 1. `lw deploy static` calls it.
   */
  async deployStatic(dir: string, opts: StaticDeployOptions): Promise<StaticDeployResult> {
    const provider = opts.provider ?? this.selected('staticSite');
    const driver = this.capability('staticSite', opts.provider, opts.options);
    const warn = opts.warn ?? (() => undefined);
    if (provider === 'cloudflare') {
      const line = await pagesNotFoundWarning(dir, this.config.retention.dir);
      if (line !== undefined) warn(line);
    }
    const setup = opts.archive === undefined ? undefined : { config: this.config.retention, archive: opts.archive, off: opts.retain === false, now: this.now(), warn };
    const site = setup === undefined ? undefined : await beginRetention(setup, opts.project, dir);
    try {
      const files = await readStaticFolder(site?.folder ?? dir, { ...(opts.includeIgnored !== undefined ? { includeIgnored: opts.includeIgnored } : {}), warn });
      const done = await driver.deploy({ project: opts.project, files, ...(opts.branch !== undefined ? { branch: opts.branch } : {}) });
      const failures: string[] = [];
      if (site !== undefined && !(await site.finish())) failures.push(`the archive failed and edge.retention.required is true; ${opts.project} is live`);
      const retained = retentionLine(opts.project, site?.report);
      if (retained !== undefined) opts.report?.(retained);
      const probe = await probeDeploy(this.config.assets, this.resolveFetch());
      for (const result of probe) for (const line of probeLines(result)) opts.report?.(line);
      if (probe.some((p) => !p.ok)) failures.push(`the probe failed and ${opts.project} is live. Roll back: ${staticRollback(driver, opts.project)}`);
      return { ...done, ...(site !== undefined ? { retention: site.report } : {}), ...(probe.length > 0 ? { probe } : {}), ...(failures.length > 0 ? { failures } : {}) };
    } finally {
      await site?.close();
    }
  }

  /** The slugs of `tenants`, or every tenant of `edge.tenants`. Throws `edge.tenant.unknown` for a slug outside `edge.tenants`. */
  tenantSlugs(tenants?: readonly string[]): string[] {
    const slugs = tenants ?? Object.keys(this.config.tenants).sort();
    for (const slug of slugs) {
      if (this.config.tenants[slug] === undefined) {
        throw new LaunchwrightError('edge.tenant.unknown', `No tenant "${slug}" in edge.tenants. Known tenants: ${Object.keys(this.config.tenants).sort().join(', ') || 'none'}.`, {
          context: { tenant: slug },
        });
      }
    }
    return [...slugs];
  }

  /** Deploys the Worker of one tenant: the name `<name>-<slug>`, the driver options of the tenant and the bundle vars with the tenant vars on top. */
  async deployTenant(bundle: ComputeBundle, slug: string, opts: { provider?: string } = {}): Promise<Deployment & { tenant: string }> {
    this.tenantSlugs([slug]);
    const tenant = this.config.tenants[slug] as EdgeConfig['tenants'][string];
    const driver = this.capability('compute', opts.provider, tenant.options);
    const vars = { ...(bundle.vars ?? {}), ...tenant.vars };
    const done = await driver.deploy({ ...bundle, name: `${bundle.name}-${slug}`, ...(Object.keys(vars).length > 0 ? { vars } : {}) });
    return { ...done, tenant: slug };
  }

  /** Deploys one Worker per tenant of `edge.tenants` (or of `tenants`) with `deployTenant`. Every slug is checked before the first deploy. */
  async deployTenants(bundle: ComputeBundle, opts: { provider?: string; tenants?: readonly string[] } = {}): Promise<Array<Deployment & { tenant: string }>> {
    const out: Array<Deployment & { tenant: string }> = [];
    for (const slug of this.tenantSlugs(opts.tenants)) out.push(await this.deployTenant(bundle, slug, opts.provider !== undefined ? { provider: opts.provider } : {}));
    return out;
  }

  /** The token manager over the token of `edge.providers.cloudflare` (`lw edge tokens`). */
  cloudflareTokens(): CloudflareTokens {
    return new CloudflareTokens(new CloudflareApi(this.config.providers.cloudflare ?? {}, this.resolveFetch(), 'compute'));
  }

  /** The time in ms from `CLOCK` of the container, else the system clock. It names a retention generation. */
  now(): number {
    const clock: Clock = this.container?.has(CLOCK) ? this.container.get(CLOCK) : systemClock;
    return clock.now();
  }

  private resolveFetch(): typeof fetch {
    if (this.fetchFn) return this.fetchFn;
    if (this.container?.has(EDGE_FETCH)) return this.container.get(EDGE_FETCH);
    return (input, init) => globalThis.fetch(input, init);
  }
}
