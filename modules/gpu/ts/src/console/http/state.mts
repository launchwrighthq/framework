// GET /v1/console/gpu/state: the state of one fleet, and who saved each live value.
import { endpoint } from '@launchwrighthq/api';
import { configOverrides, DYNAMIC_CONFIG } from '@launchwrighthq/config';
import { consoleSettings, holdsGlobally, requireGlobalLeaf } from '@launchwrighthq/console';
import { DB } from '@launchwrighthq/db';
import type { RequestContext } from '@launchwrighthq/http';
import { CONFIG, z } from '@launchwrighthq/kernel';
import { savedRows } from '../../services/live-rows.mts';
import { fleetStateSchema } from '../../services/state.mts';
import { FLEET_STATES } from '../../tokens.mts';

export const savedValueSchema = z.object({
  key: z.string(),
  /** `global`: the value applies to every environment. */
  scope: z.enum(['environment', 'global']),
  updatedBy: z.string(),
  updatedAt: z.string(),
  reason: z.string(),
});
export type SavedValueView = z.infer<typeof savedValueSchema>;

export const fleetViewSchema = z.object({
  /** The environments with a state, and the time of the last pass of each. */
  environments: z.array(z.object({ name: z.string(), at: z.string() })),
  /** Null when no control process wrote a state. */
  state: fleetStateSchema.nullable(),
  saved: z.array(savedValueSchema),
  /** False when the config registry of the app has no `gpu.*` key, or no global role gives the reader `console.settings.write`. */
  editable: z.boolean(),
});
export type FleetView = z.infer<typeof fleetViewSchema>;

/**
 * The machines and the spend belong to the platform, so the actor must hold `gpu.read` through a
 * global assignment. A leaf from a role of one tenant gives 403 `gpu.read.global`. A system actor passes.
 */
export const requireGlobalRead = (ctx: RequestContext): Promise<void> => requireGlobalLeaf(ctx, 'gpu.read', 'The GPU fleet');

// The leaf of a save. Like gpu.read, it counts only through a global role.
export const WRITE_LEAF = 'console.settings.write';

/** The key that shows whether the registry of the app holds the `gpu.*` keys. */
const PROBE_KEY = 'gpu.limit.mode';

export const readStateEndpoint = endpoint({
  summary: 'Read the state of the GPU fleet',
  description: 'The limits, groups, pools, machines and resolved settings of one environment, as its control process wrote them. Without `environment`, the environment of the console when it has a state, else the first one.',
  tags: ['console'],
  input: z.object({ environment: z.string().min(1).max(200).optional() }),
  output: fleetViewSchema,
  permission: 'gpu.read',
  async handle({ input, ctx }) {
    await requireGlobalRead(ctx);
    const states = ctx.get(FLEET_STATES);
    const found = await states.environments();
    const own = consoleSettings(ctx.container).environment ?? ctx.get(CONFIG).env;
    const environment = input.environment ?? found.find((row) => row.environment === own)?.environment ?? found[0]?.environment;
    const state = environment === undefined ? undefined : await states.read(environment);
    const saved = environment === undefined ? [] : await savedRows(ctx.get(DB), configOverrides, environment);
    return {
      environments: found.map((row) => ({ name: row.environment, at: row.at.toISOString() })),
      state: state ?? null,
      saved: saved.map(({ key, scope, updatedBy, updatedAt, reason }) => ({ key, scope, updatedBy, updatedAt: updatedAt.toISOString(), reason })),
      editable: ctx.get(DYNAMIC_CONFIG).registry.find(PROBE_KEY) !== undefined && (await holdsGlobally(ctx, WRITE_LEAF)),
    };
  },
});
