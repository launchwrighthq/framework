import type { SecretsPeer } from './seo-secrets.mts';

/** Imports `@launchwrighthq/secrets`. Rejects when it is not installed. */
export function importSecrets(): Promise<SecretsPeer>;
