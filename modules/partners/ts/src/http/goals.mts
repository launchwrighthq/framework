// The twin routes of the Goals page: the goals with the users who met each, the conditions of the
// product, and new, change and remove. A met goal changes only its name.
import type { TwinBuilder } from '@launchwrighthq/console';
import { twinEndpoints } from '@launchwrighthq/console';
import { z } from '@launchwrighthq/kernel';
import { granterOf, type PartnerOrg, partnerRow } from '../partner/services/kind.mts';
import { GOAL_NAME_MAX, GOALS_MAX, type GoalView } from '../services/goals.mts';
import { GOAL_CONDITIONS, PARTNER_GOALS } from '../services/registries-tokens.mts';

const twin = twinEndpoints<PartnerOrg>();

export const goalSchema = z.object({
  number: z.number().int(),
  name: z.string(),
  condition: z.object({ kind: z.string(), params: z.record(z.string(), z.unknown()) }),
  met: z.number().int(),
  locked: z.boolean(),
  removed: z.boolean(),
  createdAt: z.string(),
});

const conditionInput = z.object({ kind: z.string().min(1).max(40), params: z.record(z.string(), z.unknown()).default({}) });

const goalView = (g: GoalView): z.infer<typeof goalSchema> => ({ ...g, createdAt: g.createdAt.toISOString() });

export const listGoals = twin({
  id: 'goals.list',
  summary: 'List the goals of the partner with the users who met each',
  input: z.object({ removed: z.boolean().default(false) }),
  output: z.object({ rows: z.array(goalSchema), max: z.number().int() }),
  async handle({ ctx, scope, input }) {
    const rows = await ctx.get(PARTNER_GOALS).list(scope.org.id, { removed: input.removed });
    return { rows: rows.map(goalView), max: GOALS_MAX };
  },
});

export const goalConditions = twin({
  id: 'goals.conditions',
  summary: 'The goal conditions of the product, with the JSON schema of their parameters',
  output: z.object({ rows: z.array(z.object({ name: z.string(), label: z.string(), params: z.record(z.string(), z.unknown()) })) }),
  handle({ ctx }) {
    return { rows: ctx.get(GOAL_CONDITIONS).list().map((c) => ({ name: c.name, label: c.label, params: z.toJSONSchema(c.params, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown> })) };
  },
});

export const createGoal = twin({
  id: 'goals.create',
  method: 'POST',
  summary: 'Add a goal with the next number',
  input: z.object({ name: z.string().max(GOAL_NAME_MAX * 2), condition: conditionInput }),
  output: goalSchema,
  async handle({ ctx, scope, input }) {
    return goalView(await ctx.get(PARTNER_GOALS).create(await partnerRow(ctx, scope), input, granterOf(scope).actor));
  },
});

export const updateGoal = twin({
  id: 'goals.update',
  method: 'PATCH',
  summary: 'Rename a goal, or change its condition while nobody met it',
  input: z.object({ number: z.number().int().min(1), name: z.string().max(GOAL_NAME_MAX * 2).optional(), condition: conditionInput.optional() }),
  output: goalSchema,
  async handle({ ctx, scope, input }) {
    const patch = { ...(input.name !== undefined ? { name: input.name } : {}), ...(input.condition !== undefined ? { condition: input.condition } : {}) };
    return goalView(await ctx.get(PARTNER_GOALS).update(await partnerRow(ctx, scope), input.number, patch, granterOf(scope).actor));
  },
});

export const removeGoal = twin({
  id: 'goals.remove',
  method: 'DELETE',
  summary: 'Remove a goal that no integration needs',
  input: z.object({ number: z.number().int().min(1) }),
  output: z.object({ deleted: z.boolean() }),
  async handle({ ctx, scope, input }) {
    return ctx.get(PARTNER_GOALS).remove(await partnerRow(ctx, scope), input.number, granterOf(scope).actor);
  },
});

/** Mounts the goal routes: a read needs `goals.read`, a write `goals.write`. */
export function mountGoalTwins(t: TwinBuilder): void {
  const read = { leaf: 'goals.read', operator: 'partners.read' };
  const write = { leaf: 'goals.write', operator: 'partners.write' };
  t.mountTwin('/goals', listGoals, read);
  t.mountTwin('/goals', createGoal, write);
  t.mountTwin('/goals/conditions', goalConditions, read);
  t.mountTwin('/goals/:number', updateGoal, write);
  t.mountTwin('/goals/:number', removeGoal, write);
}
