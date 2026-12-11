import { z } from '@launchwrighthq/kernel';

/** The page that `list` gives when the caller names no limit: the default of `lora.defaultLimit`. */
export const DEFAULT_LIMIT = 50;
/** Attempts of an insert with the next version: the default of `lora.versionAttempts`. */
export const VERSION_ATTEMPTS = 3;

/**
 * Config section `lora`. TS reads `maxLimit`, `defaultLimit` and `versionAttempts`. The Python
 * side reads these and the other keys (`table`, `trainer`, `storage`, `bases`,
 * `transferTimeoutSeconds`, `transferMaxBytes`, `transferAllowPrivate`) of the same section.
 * - `maxLimit`: the largest page that `list` gives.
 * - `defaultLimit`: the page that `list` gives when the caller names no limit.
 * - `versionAttempts`: the inserts of a register with no version, when a parallel register takes
 *   the same next version.
 */
export const loraConfig = z.strictObject({
  maxLimit: z.number().int().min(1).default(200),
  defaultLimit: z.number().int().min(1).default(DEFAULT_LIMIT),
  versionAttempts: z.number().int().min(1).default(VERSION_ATTEMPTS),
  /** Python only: the seconds without a byte before a presigned URL transfer of `UrlBlobs` fails. */
  transferTimeoutSeconds: z.number().positive().default(600),
  /** Python only: the largest GET body of `UrlBlobs` in bytes, 2 GiB by default. */
  transferMaxBytes: z.number().int().min(1).default(2 * 1024 ** 3),
  /** Python only: true lets `UrlBlobs` reach a loopback, private or link-local address. */
  transferAllowPrivate: z.boolean().default(false),
  /** Python only: the physical catalog table of the Python trainer. */
  table: z.string().min(1).optional(),
  /** Python only: the trainer drivers. The Python settings check the keys. */
  trainer: z.unknown().optional(),
  /** Python only: where the Python trainer stores a trained LoRA. The Python settings check the keys. */
  storage: z.unknown().optional(),
  /** Python only: the base-model table of the Python trainer. The Python settings check the keys. */
  bases: z.unknown().optional(),
});
export type LoraConfig = z.infer<typeof loraConfig>;
