// The JSON shapes of the console endpoints. The server checks its results with these schemas, and
// the React side imports the types only (`import type`), so no server code reaches the browser.
import { z } from '@launchwrighthq/kernel';

export const operatorSchema = z.object({ name: z.string().nullable(), email: z.string().nullable(), role: z.string().nullable() });
export type OperatorView = z.infer<typeof operatorSchema>;

export const meSchema = z.object({
  actor: z.object({
    userId: z.string(),
    tenantId: z.string(),
    via: z.string().nullable(),
    impersonatorId: z.string().nullable(),
  }),
  /** The leaves the operator holds in the tenant, sorted. A narrowed key or token gives its scopes only. */
  permissions: z.array(z.string()),
  tenant: z.object({ id: z.string() }),
  /** The name on the environment badge. */
  environment: z.string(),
  /** The product version of the server stamp. */
  version: z.string(),
  /** The release id of the server stamp: `<build>-<sha7>`, or `dev`. */
  release: z.string(),
  /** The installed module names. A generic page registers only when its module is in this list. */
  modules: z.array(z.string()),
  /** The sidebar footer: the name and the email from the extension that knows them, and the label of the first role. */
  operator: operatorSchema.optional(),
  /** The console kind of the session, for example `partner`. Absent: the operator console. */
  kind: z.string().optional(),
  /** The feature switches that are on for the organisation of a kind session. A page with a `feature` mounts only when it is here. */
  features: z.array(z.string()).optional(),
  /** Set in a Log in as session: the organisation and the operator who opened it. The banner names both. */
  loginAs: z.object({ org: z.string(), operator: z.string().nullable() }).optional(),
});
export type Me = z.infer<typeof meSchema>;

export const preferenceSchema = z.object({ key: z.string(), value: z.unknown() });
export type Preference = z.infer<typeof preferenceSchema>;

export const roleSchema = z.object({
  id: z.string(),
  slug: z.string(),
  label: z.string(),
  tenantId: z.string().nullable(),
  permissions: z.array(z.string()),
  /** The owner role holds every leaf and cannot change. */
  owner: z.boolean(),
});
export type RoleView = z.infer<typeof roleSchema>;

export const roleListSchema = z.object({ rows: z.array(roleSchema), catalogue: z.array(z.string()) });
export type RoleList = z.infer<typeof roleListSchema>;

export const adminSchema = z.object({
  userId: z.string(),
  /** `global`: the assignment applies in every tenant. */
  roles: z.array(z.object({ id: z.string(), slug: z.string(), label: z.string(), tenantId: z.string().nullable(), global: z.boolean() })),
});
export type AdminView = z.infer<typeof adminSchema>;

export const settingSchema = z.object({
  key: z.string(),
  module: z.string(),
  /** `flag`: a feature flag (`defineFlag`). Its value is `{ enabled, rollout? }`. */
  type: z.enum(['boolean', 'integer', 'number', 'string', 'enum', 'array', 'object', 'json', 'flag']),
  nullable: z.boolean(),
  options: z.array(z.unknown()).optional(),
  schema: z.record(z.string(), z.unknown()),
  default: z.unknown(),
  effective: z.unknown(),
  source: z.enum(['default', 'global', 'environment', 'tenant', 'machine']),
  invalid: z.boolean(),
  description: z.string(),
  scope: z.enum(['global', 'tenant']),
  secret: z.boolean(),
  bootOnly: z.boolean(),
});
export type SettingView = z.infer<typeof settingSchema>;

export const apiKeySchema = z.object({
  id: z.string(),
  userId: z.string(),
  name: z.string(),
  prefix: z.string(),
  scopes: z.array(z.string()),
  lastUsedAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type ApiKeyView = z.infer<typeof apiKeySchema>;

export type { Paged } from '@launchwrighthq/db';

// The shapes of the pages whose endpoints come from a module above console (`approvals`,
// `tenancy`). Console defines them, so console needs no dependency on those modules.
// `approvals` checks its answers with these schemas. `tenancy` keeps an equal copy of its shapes.

const APPROVAL_STATES = ['pending', 'approved', 'rejected', 'cancelled'] as const;

export const approvalSchema = z.object({
  id: z.string(),
  kind: z.string(),
  payload: z.unknown(),
  state: z.enum(APPROVAL_STATES),
  requestedBy: z.string(),
  reviewedBy: z.string().nullable(),
  reason: z.string().nullable(),
  lastError: z.string().nullable(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
  /**
   * What the kind loads for the reviewer. Only `GET /approvals/:id` gives it: null for a kind without
   * a detail and for a reader who may not review the kind.
   */
  detail: z.unknown().optional(),
  /** True when the kind could not load the detail. `detail` is null then. */
  detailFailed: z.boolean().optional(),
});
export type ApprovalView = z.infer<typeof approvalSchema>;

export const approvalPageSchema = z.object({ rows: z.array(approvalSchema), total: z.number().int() });
export type ApprovalPageView = z.infer<typeof approvalPageSchema>;

export const approvalCountSchema = z.object({ pending: z.number().int() });
export type ApprovalCountView = z.infer<typeof approvalCountSchema>;

export const approvalKindSchema = z.object({ kind: z.string(), permission: z.string() });
export type ApprovalKindView = z.infer<typeof approvalKindSchema>;

/** One tenant on the tenants page (`tenantSchema` of `@launchwrighthq/tenancy/console`). */
export type TenantView = {
  id: string;
  slug: string;
  name: string;
  status: 'active' | 'suspended';
  createdAt: string;
};

/** The body of `POST /tenants` (`newTenantSchema` of `@launchwrighthq/tenancy/console`). */
export type NewTenantInput = {
  slug: string;
  name: string;
};

/** One custom domain on the domains page (`domainSchema` of `@launchwrighthq/tenancy/console`). */
export type DomainView = {
  id: string;
  hostname: string;
  state: 'pending' | 'verified' | 'failed';
  /** The TXT record the tenant creates at its DNS provider. */
  record: { type: 'TXT'; name: string; value: string };
  checkedAt: string | null;
  verifiedAt: string | null;
  createdAt: string;
};

/** The answer of `POST /domains/:id/verify` (`domainCheckSchema` of `@launchwrighthq/tenancy/console`). */
export type DomainCheckView = {
  domain: DomainView;
  outcome: 'verified' | 'pending' | 'failed' | 'taken';
};
