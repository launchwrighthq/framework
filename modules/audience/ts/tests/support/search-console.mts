// A service account key for the recorded Google exchanges, and a secret writer for the fake store.
import { generateKeyPairSync } from 'node:crypto';
import type { Token } from '@launchwrighthq/kernel';
import { type FakeSecretsDriver, SECRETS } from '@launchwrighthq/secrets';
import { SECRET_MARK } from '../../src/testing/index.mts';

/** A Google service account key with a fresh RSA key: the recordings match no signature. */
export function serviceAccountKey(): string {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return JSON.stringify({
    type: 'service_account',
    private_key_id: `${SECRET_MARK}-key-id`,
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    client_email: 'importer@example-project.iam.gserviceaccount.com',
  });
}

/** Stores `value` under `key` in the fake secret store of `app`. */
export function storeSecret(app: { get<T>(token: Token<T>): T }, key: string, value: string): Promise<void> {
  return (app.get(SECRETS).driver() as FakeSecretsDriver).set(key, value);
}
