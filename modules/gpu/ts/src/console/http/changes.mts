// The preview and the save of a change of the `gpu.*` settings of one environment.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { AUDIT } from '@launchwrighthq/audit';
import { configOverrides, DYNAMIC_CONFIG } from '@launchwrighthq/config';
import { consoleSettings, refusing, requireGlobalLeaf } from '@launchwrighthq/console';
import { DB, type Db } from '@launchwrighthq/db';
import { HttpError, type RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { savedRows, SETTING_PREFIX } from '../../services/live-rows.mts';
import { applyChange, saveOrder, type SettingChange, withLiveRows } from '../../services/setting-change.mts';
import { settingRow } from '../../services/setting-keys.mts';
import type { FleetState } from '../../services/state.mts';
import { previewChanges } from '../../services/stop-preview.mts';
import { checkGpuWrite } from '../../services/write-check.mts';
import { FLEET_STATES } from '../../tokens.mts';
import { requireGlobalRead, WRITE_LEAF } from './state.mts';

const changesInput = {
  environment: z.string().min(1).max(200),
  changes: z
    .array(
      z.object({
        key: z.string().max(200).startsWith(SETTING_PREFIX),
        /** Null removes the live value of the environment, so the inherited value applies. */
        value: z.unknown().transform((value) => value ?? null),
      }),
    )
    .min(1)
    .max(100)
    .refine((changes) => new Set(changes.map((c) => c.key)).size === changes.length, 'Name each key once'),
};

export const previewSchema = z.object({
  stops: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      pool: z.string(),
      group: z.string(),
      card: z.string(),
      gpus: z.number(),
      supplier: z.string(),
      busy: z.boolean(),
      way: z.enum(['now', 'grace', 'idle']),
      seconds: z.number(),
      level: z.enum(['environment', 'group', 'card', 'supplier', 'pool']),
      name: z.string(),
      kind: z.enum(['mode', 'daily', 'max_gpus', 'share', 'max', 'cards', 'idle']),
    }),
  ),
  groups: z.array(z.object({ name: z.string(), queued: z.enum(['wait', 'fail']) })),
  own: z.array(z.object({ level: z.enum(['group', 'pool']), name: z.string(), field: z.string(), value: z.unknown() })),
  uncertain: z.boolean(),
});
export type PreviewView = z.infer<typeof previewSchema>;

/** The state of the environment with the saved values on top. 404 when no control process wrote one. */
async function currentState(ctx: RequestContext, db: Db, environment: string): Promise<FleetState> {
  const state = await ctx.get(FLEET_STATES).read(environment, { tx: db });
  if (state === undefined) throw new HttpError(404, 'gpu.state.missing', `No GPU control process of "${environment}" has written a state`);
  return withLiveRows(state, await savedRows(db, configOverrides, environment));
}

export const previewChangesEndpoint = endpoint({
  summary: 'Preview a change of the GPU settings',
  description: 'The machines that stop and the time that each one gets, the groups that stop, and the groups and pools with a value of their own. A value that the save would refuse gives the same error here.',
  tags: ['console'],
  input: z.object(changesInput),
  output: previewSchema,
  permission: 'gpu.read',
  async handle({ input, ctx }) {
    await requireGlobalRead(ctx);
    const state = await currentState(ctx, ctx.get(DB), input.environment);
    const changes = saveOrder(state, input.changes);
    await refusing(async () => {
      changes.reduce((next, change) => {
        checkGpuWrite(next, change.key, change.value);
        return applyChange(next, change);
      }, state);
    });
    return previewChanges(state, changes);
  },
});

/** Saves one change in `tx`, with its audit row. The guard of `gpu.` checks it in there. */
async function saveOne(ctx: RequestContext, tx: Db, change: SettingChange, input: { environment: string; reason: string }, before: FleetState): Promise<void> {
  const actor = rbacActor(ctx);
  const config = ctx.get(DYNAMIC_CONFIG);
  const target = { scope: 'environment', scopeId: input.environment, tx };
  const actions = consoleSettings(ctx.container).settings.auditActions;
  const removes = change.value === null;
  if (removes) await config.reset(change.key, actor.userId, input.reason, target);
  else await config.set(change.key, change.value, actor.userId, input.reason, target);
  await ctx.get(AUDIT).record(
    {
      actor,
      action: removes ? actions.reset : actions.set,
      entity: 'config',
      entityId: change.key,
      before: { value: settingRow(before, change.key)?.value ?? null },
      after: { value: change.value },
      tenantId: actor.tenantId,
      meta: { reason: input.reason, scope: 'environment', scopeId: input.environment },
      reason: input.reason,
      ip: ctx.ip ?? null,
    },
    { tx },
  );
}

export const saveChangesEndpoint = endpoint({
  summary: 'Change the GPU settings of one environment',
  description: 'Saves every change or none, in config scope `environment`, with one audit row per key. The next placement pass uses them.',
  tags: ['console'],
  input: z.object({ ...changesInput, reason: z.string().trim().min(1).max(500) }),
  output: z.object({ saved: z.array(z.string()) }),
  permission: WRITE_LEAF,
  async handle({ input, ctx }) {
    await requireGlobalRead(ctx);
    await requireGlobalLeaf(ctx, WRITE_LEAF, 'The GPU fleet');
    const config = ctx.get(DYNAMIC_CONFIG);
    try {
      return await refusing(() =>
        ctx.get(DB).transaction(async (tx) => {
          const state = await currentState(ctx, tx, input.environment);
          const changes = saveOrder(state, input.changes);
          for (const change of changes) await saveOne(ctx, tx, change, input, state);
          return { saved: changes.map((change) => change.key) };
        }),
      );
    } catch (cause) {
      // Each save put its value in the config cache of this process. The rollback did not take it out.
      await config.refresh();
      throw cause;
    }
  },
});
