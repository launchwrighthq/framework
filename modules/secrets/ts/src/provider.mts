import { CONFIG, LaunchwrightError, type ManagerConfig, messageOf, provider, setRedactLists } from '@launchwrighthq/kernel';
import { type SecretsConfig, secretsConfig } from './config.mts';
import { SecretsManager } from './services/manager.mts';
import { legacyBoxOf } from './services/legacy-box.mts';
import { SealedBox } from './services/sealed-box.mts';
import { holdsSealingKey, sealedOptionsFromEnv } from './services/sealed-keys.mts';
import { SEALED_BOX, SECRETS, SECRETS_ENV } from './tokens.mts';

type Env = Readonly<Record<string, string | undefined>>;

const NO_ENV: Env = Object.freeze({});

/**
 * The sealed box of the config. Config `secrets.sealed.keys` names env keys, so the values come
 * from `env`: the env slice of the app. Without `env`, the slice is
 * empty. A missing or bad key throws `secrets.sealed.key` with `secrets.sealed.<key>` in the context.
 */
export function buildSealedBox(cfg: SecretsConfig, env: Env = NO_ENV): SealedBox {
  if (!cfg.sealed) {
    throw new LaunchwrightError('secrets.sealed.unconfigured', 'config secrets.sealed is not set, so there is no sealed box', {
      context: { key: 'secrets.sealed.key' },
    });
  }
  try {
    return new SealedBox({ ...sealedOptionsFromEnv(cfg.sealed, env), legacy: cfg.legacy });
  } catch (cause) {
    const key = cause instanceof LaunchwrightError && typeof cause.context.key === 'string' ? cause.context.key : 'key';
    throw new LaunchwrightError('secrets.sealed.key', `secrets.sealed.${key} is invalid: ${messageOf(cause)}`, {
      cause,
      context: { key: `secrets.sealed.${key}` },
    });
  }
}

/**
 * Binds SECRETS (the store manager) and SEALED_BOX. Boot builds every configured driver, so a
 * missing driver key fails at boot. With `secrets.sealed` set and a sealing key in the env slice
 * of SECRETS_ENV (`holdsSealingKey`), boot also builds the sealed box. A process with no sealing key boots, and
 * its first SEALED_BOX use throws `secrets.sealed.key`.
 * Register gives `secrets.redact` to the kernel (`setRedactLists`), so the kernel logger, observe
 * and audit redact with the same lists. A line logged before register uses the earlier lists.
 */
export const secretsProvider = provider({
  name: 'secrets',
  requires: ['kernel'],
  config: { section: 'secrets', schema: secretsConfig },
  register(app) {
    setRedactLists(app.get(CONFIG).section<SecretsConfig>('secrets').redact);
    app.singleton(SECRETS, (c) => new SecretsManager(c.get(CONFIG).section<ManagerConfig>('secrets'), c));
    app.singleton(SEALED_BOX, (c) => buildSealedBox(c.get(CONFIG).section<SecretsConfig>('secrets'), c.getOr(SECRETS_ENV, NO_ENV)));
  },
  boot(app) {
    app.get(SECRETS).checkDrivers();
    const cfg = app.get(CONFIG).section<SecretsConfig>('secrets');
    for (const name of Object.keys(cfg.legacy)) legacyBoxOf(cfg.legacy, name);
    if (cfg.sealed && holdsSealingKey(cfg.sealed, app.getOr(SECRETS_ENV, NO_ENV))) app.get(SEALED_BOX);
  },
});
