import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { StaticFile } from '../staticSite/contract.mts';
import type { EdgeDriver } from '../../services/driver.mts';
import type { EdgeState } from '../../services/state.mts';

/** The version of the `compute` driver interface. A breaking change bumps it. */
export const COMPUTE_SPEC_VERSION = '1';

/** `[compute]` settings: the script name and the routes that run it. */
export const computeSettings = z.strictObject({
  /** The script (Cloudflare), service (Fastly) or edge script (Bunny) name. */
  name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, 'must be lower case letters, digits and dashes'),
  /** Route patterns (Cloudflare `host/path*`) or hostnames (Fastly, Bunny) that run the script. */
  routes: z.array(z.string().min(1)).default([]),
});
export type ComputeSettings = z.infer<typeof computeSettings>;

/** One key per route: `route <pattern>` with the script name. */
export function computeState(s: ComputeSettings): EdgeState {
  return Object.fromEntries(s.routes.map((r) => [`route ${r}`, s.name]));
}

/** The edge app bundle of one target (`lw edge build`). */
export interface ComputeBundle {
  name: string;
  /** The ES module of the bundle. */
  code: string;
  /** Fastly only: the Compute package (a `.tar.gz` with the Wasm binary). */
  package?: Uint8Array;
  /** Cloudflare only: the compatibility date. Default `2026-11-01`. */
  compatibilityDate?: string;
  /**
   * Cloudflare only: static files that the Worker serves through the `ASSETS` binding (Workers
   * static assets). Another driver throws `edge.compute.assets`.
   */
  assets?: readonly StaticFile[];
  /** Cloudflare only: the `assets.config` of the script, for example `{ not_found_handling: 'single-page-application', run_worker_first: true }`. */
  assetsConfig?: Record<string, unknown>;
  /** Cloudflare only: plain text bindings of the script. */
  vars?: Readonly<Record<string, string>>;
  /** Cloudflare only: secret text bindings of the script. A value is never logged. */
  secrets?: Readonly<Record<string, string>>;
  /** Cloudflare only: true turns on the `workers.dev` route of the script, false turns it off. Unset leaves it as it is. */
  workersDev?: boolean;
  /** Cloudflare only: the cron triggers of the script, 5-field expressions in UTC. An empty list removes them all; unset leaves them. */
  crons?: readonly string[];
  /** Cloudflare only: Workers KV bindings, binding name to namespace title. The deploy creates a missing namespace. */
  kvNamespaces?: Readonly<Record<string, string>>;
  /**
   * Cloudflare only: the mail addresses that Email Routing sends to the script. The deploy creates
   * or updates one rule per address, and fails before the upload when Email Routing is off.
   */
  emailRoutes?: readonly string[];
}

/** Throws `edge.compute.assets` for a bundle with Cloudflare-only parts on another provider. */
export function refuseWorkerParts(provider: string, bundle: ComputeBundle): void {
  const parts = (['assets', 'assetsConfig', 'vars', 'secrets', 'workersDev', 'crons', 'kvNamespaces', 'emailRoutes'] as const).filter((k) => bundle[k] !== undefined);
  if (parts.length > 0) {
    throw new LaunchwrightError('edge.compute.assets', `The ${provider} compute driver has no ${parts.join(', ')}. Only the cloudflare driver deploys them.`, {
      context: { provider, parts },
    });
  }
}

export interface Deployment {
  name: string;
  /** The version or etag that the provider gave, when it gives one. */
  version?: string;
  /** The public URL of the script, when the deploy turned one on (`workersDev`). */
  url?: string;
  /** Cloudflare only: what the deploy did to the Email Routing rule of each address of `emailRoutes`. */
  emailRules?: Array<{ address: string; rule: 'created' | 'updated' | 'unchanged' }>;
}

/** Runs the edge app on the provider's compute. */
export interface ComputeDriver extends EdgeDriver<ComputeSettings> {
  deploy(bundle: ComputeBundle): Promise<Deployment>;
  /**
   * How an operator puts the previous version of the script `name` back on this provider, after a
   * deploy fails its probe. Absent: the deploy names the generic step (deploy the previous build again).
   */
  rollbackHint?(name: string): string;
}
