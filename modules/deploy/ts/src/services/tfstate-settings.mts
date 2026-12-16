import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { ProviderFetch } from '@launchwrighthq/kernel/fetch';
import type { StateRef } from '../drivers/tfstate/contract.mts';

/** The options of a state driver besides its settings. Each driver reads only the ones it needs. */
export interface StateDriverOptions {
  /**
   * The number of roots that share the `state` table. Default 1. With two or more, each root gets
   * its own state: `key` and a `local` path without `<root>` get `/<root>`, an `hcp` workspace `-<root>`.
   */
  rootCount?: number;
  /** `aws` only: the key of every root. The `aws` target sets it to keep the key of an old config. */
  legacyKey?: string;
  /** `aws` only: the region when the settings name none, such as the target region. */
  region?: string;
  /** `local` and `fake`: the project root, which a relative `path` or `dir` starts from. */
  projectRoot?: string;
  /** `hcp` only: the fetch of the HCP API. Tests pass one that replays recorded HTTP. */
  request?: ProviderFetch<string>;
}

export const envKeyName = z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'must be an env key in upper snake case');

/** The settings of a driver. An unknown or a bad setting throws `deploy.state.config` with its path. */
export function parseSettings<S extends z.ZodType>(schema: S, driver: string, settings: Record<string, unknown>): z.infer<S> {
  const r = schema.safeParse(settings);
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  const extra = issue?.code === 'unrecognized_keys' ? issue.keys.join(', ') : '';
  const field = [issue?.path.map(String).join('.') ?? '', extra].filter((p) => p !== '').join('.') || '(root)';
  throw new LaunchwrightError('deploy.state.config', `state driver ${driver}: state.${field}: ${issue?.message ?? 'invalid'}`, {
    cause: r.error,
    context: { driver, field },
  });
}

/**
 * The backend settings that hold a secret, read from the run env: setting name to the env key that
 * holds its value. A key that is missing or empty throws `deploy.state.env` with the driver and the
 * key name, never a value.
 */
export function readSecretKeys(driver: string, env: Readonly<Record<string, string>>, keys: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [setting, key] of Object.entries(keys)) {
    const value = env[key];
    if (value === undefined || value === '') {
      throw new LaunchwrightError('deploy.state.env', `state driver ${driver}: env key ${key} is not set`, { context: { driver, key } });
    }
    out[setting] = value;
  }
  return out;
}

/** The warning of a store with no lock. */
export function noLockWarning(ref: StateRef): string {
  return `state ${ref.root}: no lock, two runs can write at once`;
}

/**
 * The state key of a root. Default `<project>/<environment>/<root>.tfstate`, with `project` in
 * place of the ref's project when set. A set `key` is the key of a lone root. With two or more
 * roots, `/<root>` goes before its extension, so `a/state.tfstate` gives `a/state/<root>.tfstate`.
 */
export function stateKey(ref: StateRef, cfg: { key?: string | undefined; project?: string | undefined }, rootCount: number): string {
  if (cfg.key === undefined) return `${cfg.project ?? ref.project}/${ref.environment}/${ref.root}.tfstate`;
  return rootCount < 2 ? cfg.key : withRootSegment(cfg.key, ref.root);
}

/** `/<root>` before the extension of a path: `a/state.tfstate` gives `a/state/<root>.tfstate`, and `a/state` gives `a/state/<root>`. */
export function withRootSegment(path: string, root: string): string {
  const slash = path.lastIndexOf('/');
  const dot = path.lastIndexOf('.');
  if (dot <= slash + 1) return `${path}/${root}`;
  return `${path.slice(0, dot)}/${root}${path.slice(dot)}`;
}

/**
 * The env key of an HCP Terraform token for a host, as Terraform reads it: `TF_TOKEN_` and the
 * host with each dot as `_` and each hyphen as `__`.
 */
export function hcpTokenKey(hostname: string): string {
  return `TF_TOKEN_${hostname.replace(/-/g, '__').replace(/\./g, '_')}`;
}
