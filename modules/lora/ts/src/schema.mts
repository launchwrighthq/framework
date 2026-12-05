// The LoRA catalog table. Its physical name is `lora_loras` unless the table
// map renames it. The Python side (`launchwright.lora`) reads and writes the same columns.
import { col, table } from '@launchwrighthq/db';
import { bigint, index, unique } from 'drizzle-orm/pg-core';

/**
 * One row per LoRA file version.
 *
 * Tenancy: every row has a `tenant_id`. A system LoRA has `tenant_id` = `SYSTEM_TENANT_ID`
 * (`ffffffff-ffff-ffff-ffff-ffffffffffff`, the max UUID) and `owner_kind` = `system`. A read in
 * tenant T selects `tenant_id IN (T, SYSTEM_TENANT_ID)`, so every tenant sees the system rows
 * and no tenant sees the rows of another tenant. A write always names one tenant.
 *
 * Owner: `owner_kind` is `system`, `tenant` or `user`. `owner_id` is `system`, the tenant id or
 * the user id. `(tenant_id, owner_kind, owner_id, name, version)` is unique.
 *
 * Review: `review_status` is `pending`, `approved` or `rejected`. A generation reads only an
 * approved row.
 */
export const loras = table(
  'lora',
  'loras',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    /** `system`, `tenant` or `user`. */
    ownerKind: col.text(),
    /** `system`, the tenant id, or the user id. */
    ownerId: col.text(),
    /** A slug: `[a-z0-9][a-z0-9._-]{0,63}`. */
    name: col.text(),
    /** 1, 2, 3... per owner and name. */
    version: col.integer(),
    /** A key of the base-model table, for example `flux-dev` or `wan-2.2-i2v-a14b`. */
    baseModel: col.text(),
    /** The words that activate the LoRA in a prompt. */
    triggerWords: col.json<string[]>(),
    /** The sha256 of the file, 64 lower-case hex digits. */
    sha256: col.text(),
    sizeBytes: bigint({ mode: 'number' }).notNull(),
    /** The object key of the file in the `storage` module. */
    storageKey: col.text(),
    /** The trainer that made the file (`ai-toolkit`, `musubi-tuner`), or null for an upload. */
    trainer: col.text().nullable(),
    /** Training settings and dataset facts: rank, steps, final loss. */
    meta: col.json<Record<string, unknown>>().nullable(),
    /** `pending`, `approved` or `rejected`. */
    reviewStatus: col.text().default('pending'),
    reviewedBy: col.text().nullable(),
    reviewReason: col.text().nullable(),
    reviewedAt: col.timestamp().nullable(),
    /** A user id, or `system` for a seed or a worker. */
    createdBy: col.text(),
    createdAt: col.createdAt(),
    updatedAt: col.updatedAt(),
  },
  (t) => [unique().on(t.tenantId, t.ownerKind, t.ownerId, t.name, t.version), index().on(t.tenantId, t.baseModel, t.reviewStatus)],
);
