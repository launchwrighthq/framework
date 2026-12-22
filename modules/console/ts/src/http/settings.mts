// The settings page: a form per dynamic config key, built from `describe()` of the config module.
// Each change and each reset writes an `audit` row with the value in force before and after.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { AUDIT } from '@launchwrighthq/audit';
import { type ConfigService, DYNAMIC_CONFIG, entryTakes, NO_ROW, type ReadOptions, SCOPE_NAME, type WriteOptions } from '@launchwrighthq/config';
import type { RequestContext } from '@launchwrighthq/http';
import { type Actor, z } from '@launchwrighthq/kernel';
import { requireGlobalLeaf } from '../services/global-leaf.mts';
import { consoleSettings } from '../services/info.mts';
import { refusing } from '../services/refusals.mts';
import { settingSchema } from '../services/wire.mts';

/**
 * One setting on the wire: a custom scope can be the source, and a family key names its family.
 * `environment` is the environment of the read, for a key that takes scope `environment`.
 */
export const settingFieldSchema = settingSchema.extend({
  source: z.string(),
  scopes: z.array(z.string()),
  family: z.string().optional(),
  environment: z.string().optional(),
});
export type SettingField = z.infer<typeof settingFieldSchema>;

/** `environment` or a custom scope of the `config` section. The tenant comes from the session, and the console writes no machine row. */
const namedScope = z
  .string()
  .regex(SCOPE_NAME)
  .refine((s) => !['global', 'tenant', 'machine'].includes(s), 'Give environment or a custom scope, such as team');

/** The read of the actor's tenant and, when the query names one, of one environment or custom scope id. */
function readOf(config: ConfigService, tenantId: string, scope: string | undefined, id: string | undefined): Promise<ReadOptions> {
  if (scope === undefined) return Promise.resolve({ tenantId });
  return refusing(() => Promise.resolve(config.forScope({ tenant: tenantId, [scope]: id }).read));
}

export const listSettingsEndpoint = endpoint({
  summary: 'Describe every dynamic config key',
  description:
    'One field per key, family and family member with a row: type, default, the value in force for the tenant and the environment or custom scope id of the query, its source and the flags.',
  tags: ['console'],
  input: z.object({ scope: namedScope.optional(), id: z.string().min(1).max(200).optional() }),
  output: z.array(settingFieldSchema),
  permission: 'console.settings.read',
  async handle({ input, ctx }) {
    const config = ctx.get(DYNAMIC_CONFIG);
    return config.describe(await readOf(config, rbacActor(ctx).tenantId, input.scope, input.id));
  },
});

const historyRow = z.object({
  id: z.number(),
  scope: z.string(),
  scopeId: z.string(),
  oldValue: z.unknown(),
  newValue: z.unknown(),
  reset: z.boolean(),
  updatedBy: z.string(),
  reason: z.string(),
  createdAt: z.string(),
});

export const settingHistoryEndpoint = endpoint({
  summary: 'The change history of a dynamic config key',
  description: 'The audit rows of the key, newest first: the global, environment, machine and custom scope rows, and the rows of the actor tenant.',
  tags: ['console'],
  input: z.object({ key: z.string().min(1).max(200), limit: z.coerce.number().int().min(1).max(200).default(50) }),
  output: z.array(historyRow),
  permission: 'console.settings.read',
  async handle({ input, ctx }) {
    const tenantId = rbacActor(ctx).tenantId;
    const rows = await refusing(() => ctx.get(DYNAMIC_CONFIG).history(input.key, { limit: input.limit }));
    return rows
      .filter((r) => r.scope !== 'tenant' || r.scopeId === tenantId)
      .map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
  },
});

const write = {
  key: z.string().min(1).max(200),
  reason: z.string().trim().min(1).max(500),
  /** `tenant` writes the row of the actor's tenant. `environment` and a custom scope write the row of `id`. */
  scope: z.union([z.enum(['global', 'tenant']), namedScope]).default('global'),
  /** The environment name (default: the environment of the app) or the custom scope id. The tenant id comes from the session. */
  id: z.string().min(1).max(200).optional(),
};

interface Target {
  write: WriteOptions;
  read: ReadOptions;
  meta: Record<string, unknown>;
}

/** Where a change goes, the read of its value before and after, and the scope fields of the audit row. */
async function targetOf(config: ConfigService, actor: Actor, input: { scope: string; id?: string | undefined; reason: string }): Promise<Target> {
  const meta = { reason: input.reason, scope: input.scope };
  if (input.scope === 'global') return { write: { scope: 'global' }, read: {}, meta };
  if (input.scope === 'tenant') return { write: { scope: 'tenant', scopeId: actor.tenantId }, read: { tenantId: actor.tenantId }, meta };
  const scopeId = input.id ?? (input.scope === 'environment' ? config.environment : undefined);
  const read = await readOf(config, actor.tenantId, input.scope, scopeId);
  return { write: { scope: input.scope, scopeId }, read: { scopeIds: read.scopeIds }, meta: { ...meta, scopeId } };
}

/**
 * A value of an environment applies to every tenant in it. So a write of scope `environment`, and a
 * global write of a key that takes that scope, need the leaf from a global role.
 */
async function requireScope(ctx: RequestContext, config: ConfigService, input: { key: string; scope: string }): Promise<void> {
  const entry = config.registry.find(input.key);
  const shared = input.scope === 'environment' || (input.scope === 'global' && entry !== undefined && entryTakes(entry, 'environment'));
  if (shared) await requireGlobalLeaf(ctx, 'console.settings.write', `The setting ${input.key}`);
}

/**
 * The row that a change expects: `{ value }` for the value that the row of the scope held, null
 * for no row. A mismatch answers 409 `config.conflict`. Without it, the change does not compare.
 */
const expectedRow = z
  .object({ value: z.unknown() })
  .refine((row) => row.value !== undefined, 'Give the value that the row held')
  .nullable()
  .optional();

/** The `expected` write option of an `expected` input. */
function expectedOf(expected: z.infer<typeof expectedRow>): Pick<WriteOptions, 'expected'> {
  return expected === undefined ? {} : { expected: expected === null ? NO_ROW : expected.value };
}

export const setSettingEndpoint = endpoint({
  summary: 'Change a dynamic config key',
  description:
    'Writes an audit row `console.settings.set` (config `console.settings.auditActions.set`) with the value in force before and after, the reason and the client address. With `expected`, a row that holds another value answers 409 `config.conflict`.',
  tags: ['console'],
  input: z.object({ ...write, value: z.unknown(), expected: expectedRow }),
  permission: 'console.settings.write',
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const config = ctx.get(DYNAMIC_CONFIG);
    await requireScope(ctx, config, input);
    const target = await targetOf(config, actor, input);
    const before = await refusing(() => Promise.resolve(config.get(input.key, target.read)));
    await refusing(() => config.set(input.key, input.value, actor.userId, input.reason, { ...target.write, ...expectedOf(input.expected) }));
    await ctx.get(AUDIT).record({
      actor,
      action: consoleSettings(ctx.container).settings.auditActions.set,
      entity: 'config',
      entityId: input.key,
      before: { value: before },
      after: { value: config.get(input.key, target.read) },
      tenantId: actor.tenantId,
      meta: target.meta,
      reason: input.reason,
      ip: ctx.ip ?? null,
    });
    return { key: input.key };
  },
});

export const resetSettingEndpoint = endpoint({
  summary: 'Reset a dynamic config key to its default',
  description:
    'Writes an audit row `console.settings.reset` (config `console.settings.auditActions.reset`) with the value in force before and after, the reason and the client address. With `expected`, a row that holds another value answers 409 `config.conflict`.',
  tags: ['console'],
  input: z.object({ ...write, expected: expectedRow }),
  permission: 'console.settings.write',
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const config = ctx.get(DYNAMIC_CONFIG);
    await requireScope(ctx, config, input);
    const target = await targetOf(config, actor, input);
    const before = await refusing(() => Promise.resolve(config.get(input.key, target.read)));
    const removed = await refusing(() => config.reset(input.key, actor.userId, input.reason, { ...target.write, ...expectedOf(input.expected) }));
    await ctx.get(AUDIT).record({
      actor,
      action: consoleSettings(ctx.container).settings.auditActions.reset,
      entity: 'config',
      entityId: input.key,
      before: { value: before },
      after: { value: config.get(input.key, target.read) },
      tenantId: actor.tenantId,
      meta: { ...target.meta, removed },
      reason: input.reason,
      ip: ctx.ip ?? null,
    });
    return { key: input.key, removed };
  },
});
