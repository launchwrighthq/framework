// The console endpoints of `abtests`: the list of tests, the results of one test,
// and the split write through `config` with the actor and a reason.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { HttpError } from '@launchwrighthq/http';
import { RBAC } from '@launchwrighthq/rbac';
import { z } from '@launchwrighthq/kernel';
import { ABTESTS } from '../../tokens.mts';

const intervalSchema = z.object({ low: z.number(), high: z.number() });

export const testRowSchema = z.object({
  name: z.string(),
  summary: z.string(),
  groups: z.array(z.string()),
  actions: z.array(z.string()),
  goals: z.array(z.string()),
  split: z.object({ enabled: z.boolean(), weights: z.record(z.string(), z.number()) }),
  /** People with an exposure in the tenant. */
  exposed: z.number().int(),
});
export type TestRowView = z.infer<typeof testRowSchema>;

export const resultsSchema = z.object({
  test: z.string(),
  groups: z.array(z.object({ group: z.string(), exposed: z.number(), impressions: z.number(), actions: z.record(z.string(), z.number()) })),
  goals: z.array(
    z.object({
      goal: z.string(),
      groups: z.array(
        z.object({
          group: z.string(),
          reached: z.number(),
          rate: z.number(),
          interval: intervalSchema,
          difference: intervalSchema.extend({ value: z.number() }).nullable(),
        }),
      ),
      stillOpen: z.number(),
    }),
  ),
});
export type ResultsView = z.infer<typeof resultsSchema>;

function unknown(name: string): HttpError {
  return new HttpError(404, 'abtests.test.unknown', `No A/B test "${name}".`, { context: { test: name } });
}

/** Every test of the catalog, off tests too, with the split in force in the tenant and the people exposed there. */
export const listTests = endpoint({
  summary: 'List the A/B tests',
  tags: ['console'],
  output: z.array(testRowSchema),
  permission: 'abtests.read',
  async handle({ ctx }) {
    const abtests = ctx.get(ABTESTS);
    const { tenantId } = rbacActor(ctx);
    const exposed = await abtests.exposedPeople(tenantId);
    return abtests.catalog.list().map((def) => ({
      name: def.name,
      summary: def.summary,
      groups: [...def.groups],
      actions: [...(def.actions ?? [])],
      goals: (def.goals ?? []).map((g) => g.name),
      split: abtests.split(def.name, tenantId),
      exposed: exposed.get(def.name) ?? 0,
    }));
  },
});

/** The results of one test in `[from, to)`: people, impressions, actions, and each goal with Wilson and Newcombe intervals. */
export const testResults = endpoint({
  summary: 'Read the results of an A/B test',
  tags: ['console'],
  input: z.object({ name: z.string().min(1).max(100), from: z.iso.datetime().optional(), to: z.iso.datetime().optional() }),
  output: resultsSchema,
  permission: 'abtests.read',
  async handle({ input, ctx }) {
    const abtests = ctx.get(ABTESTS);
    if (!abtests.catalog.has(input.name)) throw unknown(input.name);
    return abtests.results(input.name, {
      tenantId: rbacActor(ctx).tenantId,
      ...(input.from === undefined ? {} : { from: new Date(input.from) }),
      ...(input.to === undefined ? {} : { to: new Date(input.to) }),
    });
  },
});

/**
 * Writes the split of one test through `config`, with the operator as the actor and the reason in
 * the audit. `scope: 'global'` (the default) writes the row that every tenant reads, so it needs
 * `abtests.write` through a global role (or a system actor), else 403 `abtests.write.global`.
 * `scope: 'tenant'` writes the row of the tenant of the actor only.
 */
export const writeSplit = endpoint({
  summary: 'Write the split of an A/B test',
  tags: ['console'],
  input: z.object({
    name: z.string().min(1).max(100),
    enabled: z.boolean(),
    weights: z.record(z.string(), z.number().int().min(0).max(100)),
    reason: z.string().trim().min(1).max(500),
    scope: z.enum(['global', 'tenant']).default('global'),
  }),
  output: z.object({ ok: z.literal(true) }),
  permission: 'abtests.write',
  async handle({ input, ctx }) {
    const abtests = ctx.get(ABTESTS);
    if (!abtests.catalog.has(input.name)) throw unknown(input.name);
    const actor = rbacActor(ctx);
    if (input.scope === 'global' && actor.via !== 'system' && !(await ctx.get(RBAC).permissionsOf(actor.userId)).has('abtests.write')) {
      throw new HttpError(403, 'abtests.write.global', 'The global split of a test needs abtests.write in a global role. Write the split of your tenant with scope "tenant".');
    }
    await abtests.writeSplit(input.name, { enabled: input.enabled, weights: input.weights }, actor.userId, input.reason, input.scope === 'tenant' ? actor.tenantId : undefined);
    return { ok: true as const };
  },
});
