// Per-tenant config and secret keys: one prefix per tenant in a shared store.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { UUID } from './names.mts';

/**
 * The characters that every secret store and the dotenv format accept in a key. A tenant key
 * uses only these, so it works with each `secrets` driver and with `config` keys.
 */
const KEY = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/** The prefix of every key of a tenant: `tenant.<tenantId>.`. Use it with `list(prefix)`. */
export function tenantKeyPrefix(tenantId: string): string {
  if (!UUID.test(tenantId)) {
    throw new LaunchwrightError('tenancy.key.tenant', `Tenant id "${tenantId}" is not a UUID.`, { context: { tenantId } });
  }
  return `tenant.${tenantId.toLowerCase()}.`;
}

/**
 * The key of `key` for one tenant: `tenant.<tenantId>.<key>`, for example
 * `tenant.0190f0f0-0000-7000-8000-00000000000a.MAILGUN_API_KEY`. A secret store or the `config`
 * module keeps the per-tenant value under it. Throws `tenancy.key.invalid` for a key with other
 * characters than letters, digits, `_`, `.` and `-`.
 */
export function tenantKey(tenantId: string, key: string): string {
  if (!KEY.test(key)) {
    throw new LaunchwrightError('tenancy.key.invalid', `"${key}" is not a key: use letters, digits, "_", "." and "-".`, { context: { key } });
  }
  return `${tenantKeyPrefix(tenantId)}${key}`;
}

/** The tenant id and the key of a tenant key, or undefined for a key without a tenant prefix. */
export function parseTenantKey(full: string): { tenantId: string; key: string } | undefined {
  const m = /^tenant\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(.+)$/.exec(full);
  return m?.[1] && m[2] ? { tenantId: m[1], key: m[2] } : undefined;
}
