// The install secret: a random value that one install of a native app makes and keeps. The app sends
// it with its push token, and `notify` moves the token to another account only for the same secret.

/** The key of the secret in the store of the app. */
export const INSTALL_SECRET_KEY = 'lw.install.secret';

/** Where the app keeps the secret, such as the keychain of the device. Never a synced store: a second device is a second install. */
export interface SecretStore {
  get(key: string): Promise<string | null> | string | null;
  set(key: string, value: string): Promise<void> | void;
}

/** The first call of each store that still runs, so two calls at once make one secret. */
const running = new WeakMap<SecretStore, Promise<string>>();

async function readOrMake(store: SecretStore): Promise<string> {
  const kept = await store.get(INSTALL_SECRET_KEY);
  if (kept !== null && kept !== '') return kept;
  const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
  await store.set(INSTALL_SECRET_KEY, secret);
  return secret;
}

/**
 * The secret of this install, made at the first call: 32 random bytes as hex. Send it as
 * `installSecret` with the push token, and never log it. It needs `crypto.getRandomValues`, which a
 * React Native app adds with a polyfill. An error of the store reaches the caller.
 */
export function installSecret(store: SecretStore): Promise<string> {
  const current = running.get(store);
  if (current !== undefined) return current;
  const made = readOrMake(store).finally(() => running.delete(store));
  running.set(store, made);
  return made;
}
