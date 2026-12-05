import { z } from '@launchwrighthq/kernel';
import { LEGACY_KEY_ENCODINGS, LEGACY_LAYOUTS } from './services/legacy-box.mts';
import { ENV_KEY_PATTERN, KEY_ID_PATTERN } from './services/sealed-keys.mts';

/** One legacy reader: the layout of the foreign values and the key that sealed them. */
export const legacyReaderConfig = z.strictObject({
  layout: z.enum(LEGACY_LAYOUTS),
  /** The 32-byte key, as `keyEncoding` text. */
  key: z.string().min(1),
  keyEncoding: z.enum(LEGACY_KEY_ENCODINGS).default('base64'),
});
export type LegacyReaderConfig = z.infer<typeof legacyReaderConfig>;

const keyId = z.string().regex(KEY_ID_PATTERN);

/**
 * The project lists of every redaction: `secrets.redact`, the kernel logger, the observe
 * drivers and audit. `words` adds terms to the word rule; `allow` names whole keys that it leaves out.
 */
export const redactListsConfig = z.strictObject({
  words: z.array(z.string().min(1)).default([]),
  allow: z.array(z.string().min(1)).default([]),
});

/**
 * Config section `secrets`. `default` names the store driver, `drivers` holds the config of each
 * driver by name. `sealed` holds the keys of the sealed box by key id; without it, SEALED_BOX throws.
 * `legacy` names the readers of foreign sealed values for `lw secrets reseal`. `redact` holds the
 * project lists of every redaction (`redactListsConfig`).
 */
export const secretsConfig = z.strictObject({
  default: z.string().min(1).default('file'),
  drivers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
  sealed: z
    .strictObject({
      /** 32 bytes as base64: the AES-256-GCM key with the key id `default`. */
      key: z.string().min(1).optional(),
      /** Key id to env key name, for example `{ k2026: 'SEAL_KEY_2026' }`. Each env value is 32 bytes as base64. */
      keys: z.record(keyId, z.string().regex(ENV_KEY_PATTERN, 'must be an env key name such as SEAL_KEY_2026')).default({}),
      /** The key id that seals new values. */
      current: keyId.optional(),
      /** The key id of `derive`. It stays when `current` changes. */
      deriveKey: keyId.optional(),
      /** 32 bytes as base64: the HMAC key of the blind index. It must differ from each key. Without it, `blindIndex` throws `secrets.sealed.no_index`. */
      indexKey: z.string().min(1).optional(),
    })
    .optional(),
  legacy: z.record(z.string().regex(/^[a-z][a-z0-9_-]*$/), legacyReaderConfig).default({}),
  redact: redactListsConfig.prefault({}),
});
export type SecretsConfig = z.infer<typeof secretsConfig>;
