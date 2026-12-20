import { z } from '@launchwrighthq/kernel';
import { LEGACY_KEY_ENCODINGS, LEGACY_LAYOUTS } from './services/legacy-box.mts';
import { PLAIN_ENCODINGS } from './services/reseal.mts';
import { RESEAL_TIMEOUT_MS } from './services/reseal-plan.mts';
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
/** The name of a legacy reader or a sealed column. */
const entryName = z.string().regex(/^[a-z][a-z0-9_-]*$/);
const sqlName = z.string().regex(/^[a-z_][a-z0-9_]*$/, 'must be a lower-case SQL name');

/**
 * One sealed column of the project, for `lw secrets reseal --configured`. `aad` is a template with
 * `{id}`, the row id, or one fixed AAD without `{id}` when `aadFixed` is true. `from` names the
 * reader of `legacy` for the foreign values; without it, a foreign value fails its row.
 */
export const sealedColumnConfig = z
  .strictObject({
    table: z.string().regex(/^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/, 'must be a lower-case SQL name or schema.table'),
    column: sqlName,
    id: sqlName.default('id'),
    aad: z.string().min(1),
    aadFixed: z.boolean().default(false),
    from: entryName.optional(),
    plain: z.enum(PLAIN_ENCODINGS).default('utf8'),
  })
  .refine((c) => c.aadFixed !== c.aad.includes('{id}'), {
    path: ['aad'],
    message: 'must hold {id}, the row id; for one fixed AAD without {id}, set aadFixed',
  });
export type SealedColumnConfig = z.infer<typeof sealedColumnConfig>;

/**
 * The project lists of every redaction: `secrets.redact`, the kernel logger, the observe
 * drivers and audit. `words` adds terms to the word rule; `allow` names whole keys that it leaves out.
 */
export const redactListsConfig = z.strictObject({
  words: z.array(z.string().min(1)).default([]),
  allow: z.array(z.string().min(1)).default([]),
});

/**
 * Config section `secrets`. `default` names the store driver, or `none` for an app with no secret
 * store, where a store read throws `secrets.store.none`. `drivers` holds the config of each
 * driver by name. `sealed` holds the keys of the sealed box by key id; without it, SEALED_BOX throws.
 * `legacy` names the readers of foreign sealed values for `lw secrets reseal`, and `columns` the
 * sealed columns of the project (`sealedColumnConfig`). `redact` holds the
 * project lists of every redaction (`redactListsConfig`). `resealTimeoutMs` is the budget of one
 * reseal plan run.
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
  legacy: z.record(entryName, legacyReaderConfig).default({}),
  /** The sealed columns of the project by name, for `lw secrets reseal --configured`. */
  columns: z.record(entryName, sealedColumnConfig).default({}),
  redact: redactListsConfig.prefault({}),
  /** The budget of one `lw secrets reseal --plan` run, in milliseconds. */
  resealTimeoutMs: z.number().int().positive().default(RESEAL_TIMEOUT_MS),
  /** Python reads it: the rows of each fetch of `lw secrets reseal` without `--batch-size`. */
  resealBatchSize: z.number().int().positive().default(1000),
});
export type SecretsConfig = z.infer<typeof secretsConfig>;
