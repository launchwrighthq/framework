// The public types of the LoRA catalog.
import type { WriteOptions } from '@launchwrighthq/db';
import type { Actor } from '@launchwrighthq/rbac';

export type { Actor };

/** Who owns a LoRA. */
export type LoraOwnerKind = 'system' | 'tenant' | 'user';

/** The review state. A generation reads only an `approved` LoRA. */
export type LoraReviewStatus = 'pending' | 'approved' | 'rejected';

/** A review decision. */
export type LoraDecision = 'approved' | 'rejected';

/** The owner of a new LoRA. `user` without `userId` is the actor. */
export type LoraOwner = { kind: 'system' } | { kind: 'tenant' } | { kind: 'user'; userId?: string };

/** One catalog row. */
export interface LoraEntry {
  id: string;
  tenantId: string;
  ownerKind: LoraOwnerKind;
  ownerId: string;
  name: string;
  version: number;
  baseModel: string;
  triggerWords: string[];
  sha256: string;
  sizeBytes: number;
  storageKey: string;
  trainer: string | null;
  meta: Record<string, unknown> | null;
  reviewStatus: LoraReviewStatus;
  reviewedBy: string | null;
  reviewReason: string | null;
  reviewedAt: Date | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

/** The input of `register`. The file is already in storage at `storageKey`. */
export interface RegisterLoraInput {
  owner: LoraOwner;
  name: string;
  /** Absent: the next version of this owner and name. */
  version?: number;
  baseModel: string;
  triggerWords?: string[];
  sha256: string;
  sizeBytes: number;
  storageKey: string;
  trainer?: string | null;
  meta?: Record<string, unknown> | null;
}

/** The filters of `list`. */
export interface LoraFilter {
  baseModel?: string;
  reviewStatus?: LoraReviewStatus;
  ownerKind?: LoraOwnerKind;
  ownerId?: string;
  name?: string;
  /** Include the system LoRAs. Default true. */
  includeSystem?: boolean;
  /** Rows per page, 1 to `lora.maxLimit`. Default 50 or `maxLimit` when smaller. */
  limit?: number;
  offset?: number;
}

/** The LoRA catalog. Each call checks a `lora.*` leaf of the actor through `rbac`. */
export interface LoraCatalog {
  /** Needs `lora.write` in the tenant of the row. The new row is `pending`. */
  register(actor: Actor, input: RegisterLoraInput, opts?: WriteOptions): Promise<LoraEntry>;
  /** Needs `lora.review` in the tenant of the row. A decision can replace an earlier one. */
  review(actor: Actor, id: string, decision: LoraDecision, reason?: string, opts?: WriteOptions): Promise<LoraEntry>;
  /** Needs `lora.read`. The rows of the actor's tenant and the system rows, newest first. */
  list(actor: Actor, filter?: LoraFilter): Promise<LoraEntry[]>;
  /** Needs `lora.read`. Undefined for an id of another tenant. */
  get(actor: Actor, id: string): Promise<LoraEntry | undefined>;
}
