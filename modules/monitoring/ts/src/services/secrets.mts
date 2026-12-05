import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { SecretRef } from '../config.mts';

/** One secret the stack reads: the env variable the target sets, and the secrets key that holds the value. */
export interface SecretBinding {
  /** The env variable that compose reads from the `.env` file next to `compose.yml` on the box. */
  env: string;
  /** The key in the `secrets` store. */
  secret: string;
  /** The compose secret name, when a service reads the value from `/run/secrets/<name>`. */
  file?: string;
  /** What reads it, for example `alertmanager receiver ops: telegram bot token`. */
  use: string;
}

/** The env variable name for a secrets key: `MON_` and the key in upper case, other characters as `_`. */
export function envName(ref: SecretRef): string {
  return `MON_${ref.secret.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
}

/**
 * Collects the secrets a rendered stack reads. The same key gives one binding. A rendered file
 * holds only `${ENV}` or `/run/secrets/<name>`, so no value reaches a file.
 */
export class SecretBook {
  private readonly bindings = new Map<string, SecretBinding>();

  /** Registers `ref` and returns the compose interpolation `${ENV:?...}`, which fails when the env variable is unset. */
  env(ref: SecretRef, use: string): string {
    const b = this.add(ref, use);
    return `\${${b.env}:?${b.env} is not set: lw monitoring up writes it from the secrets key ${b.secret}}`;
  }

  /** Registers `ref` and returns its env variable name. */
  name(ref: SecretRef, use: string): string {
    return this.add(ref, use).env;
  }

  /** Registers `ref` as a compose secret file and returns its name. A service mounts it at `/run/secrets/<name>`. */
  file(ref: SecretRef, use: string): string {
    const b = this.add(ref, use);
    b.file = b.env.toLowerCase();
    return b.file;
  }

  /** Every binding, sorted by env variable name. */
  list(): SecretBinding[] {
    return [...this.bindings.values()].sort((a, b) => (a.env < b.env ? -1 : a.env > b.env ? 1 : 0)).map((b) => ({ ...b }));
  }

  private add(ref: SecretRef, use: string): SecretBinding {
    const env = envName(ref);
    const known = this.bindings.get(env);
    if (known) {
      if (known.secret !== ref.secret) {
        throw new LaunchwrightError('monitoring.secrets.clash', `The secrets keys ${known.secret} and ${ref.secret} both map to ${env}. Rename one.`, {
          context: { env, keys: [known.secret, ref.secret] },
        });
      }
      if (!known.use.split('; ').includes(use)) known.use = `${known.use}; ${use}`;
      return known;
    }
    const b: SecretBinding = { env, secret: ref.secret, use };
    this.bindings.set(env, b);
    return b;
  }
}
