import { z } from '@launchwrighthq/kernel';

/**
 * Config section `audit`.
 * - `redact`: more object keys to redact in `before`, `after` and `meta`. A key is also secret
 *   when one of its whole words is a secret word of `@launchwrighthq/secrets` (`password`,
 *   `secret`, `token`, `key`, `authorization`, or the plural) or of `secrets.redact.words`:
 *   `apiKey` is secret, `monkey` is not.
 * - `allow`: keys that the word rule never redacts, such as `sort_key`. They add to
 *   `secrets.redact.allow`. A key of `redact` stays secret.
 * - `maxLimit`: the largest page that `query` gives.
 * - `exportMax`: the most rows that `exportCsv` writes. More rows throw `audit.export.too-large`.
 */
export const auditConfig = z.strictObject({
  redact: z.array(z.string().min(1)).default([]),
  allow: z.array(z.string().min(1)).default([]),
  maxLimit: z.number().int().min(1).default(200),
  exportMax: z.number().int().min(1).default(10_000),
  /** Python only: the physical audit table of a Python writer when `db.tables` renames it. */
  table: z.string().min(1).optional(),
});
export type AuditConfig = z.infer<typeof auditConfig>;
