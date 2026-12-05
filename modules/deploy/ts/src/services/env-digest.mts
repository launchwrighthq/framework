import { createHash } from 'node:crypto';
import type { Release } from '../drivers/target/contract.mts';
import { envFileMap } from './compose-apps.mts';

/** The settings the digest reads: the services and the extra-env table. */
interface EnvDigestSettings {
  services: Record<string, { app?: string | undefined; process?: string | undefined }>;
  extraEnv?: Record<string, Record<string, string>> | undefined;
}

/** One env file as sorted key and value pairs, so the order of the input does not change the digest. */
function sortedEntries(env: Record<string, string>): Array<[string, string]> {
  return Object.keys(env)
    .sort()
    .map((key) => [key, env[key] as string]);
}

/**
 * A content digest of the env files a release writes: `.env`, each app and process env file, and
 * each extra env file. Two releases with the same values give the same digest; one changed value
 * changes it. The digest holds no value. It is a content address of the env, the same kind of
 * value as an image digest, so plan and status compare it and record it without a secret leaving.
 */
export function releaseEnvDigest(settings: EnvDigestSettings, release: Release): string {
  const files = envFileMap(settings, release);
  const canonical = [...files.keys()].sort().map((file) => [file, sortedEntries(files.get(file) ?? {})]);
  return `sha256:${createHash('sha256').update(JSON.stringify(canonical)).digest('hex')}`;
}
