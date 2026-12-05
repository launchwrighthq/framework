import { token } from '@launchwrighthq/kernel';
import type { SealedBox } from './services/sealed-box.mts';
import type { SecretsManager } from './services/manager.mts';

/** The secret store manager: `app.get(SECRETS).driver().get('KEY')`. */
export const SECRETS = token<SecretsManager>('secrets');

/** The sealed box built from config `secrets.sealed`. */
export const SEALED_BOX = token<SealedBox>('secrets.sealed');

/**
 * The env slice of the app, which the env key names of config `secrets.sealed.keys` read from. The
 * project binds it, for example `app.instance(SECRETS_ENV, process.env)`. Unbound, the slice is empty.
 */
export const SECRETS_ENV = token<Readonly<Record<string, string | undefined>>>('secrets.env');
