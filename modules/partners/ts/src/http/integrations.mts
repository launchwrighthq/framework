// The twin routes of the Integrations page: the integrations with their postbacks and what the
// wizard offers (the fact kinds, the live goals, the vendor events and the default event maps), the
// wizard writes, the signing secret, the request preview of a postback and the test send. A read
// needs `integrations.read`, a write `integrations.write`. No answer holds a credential, and a
// signing secret is in the answer of the create or the rotate that made it only.
import type { TwinBuilder } from '@launchwrighthq/console';
import type { RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { granterOf, partnerRow, type PartnerScope } from '../partner/services/kind.mts';
import { INTEGRATION_TYPES, POSTBACK_METHODS } from '../schema.mts';
import { MAP_WHERE } from '../services/event-map.mts';
import { goalKind, goalNumberOf } from '../services/facts-kinds.mts';
import { figureTwin, hiddenKinds, paymentNames } from '../services/figure-marks.mts';
import type { IntegrationView, PostbackView } from '../services/integrations-read.mts';
import { INTEGRATION_NAME_MAX } from '../services/integrations-rules.mts';
import { PARTNER_DELIVERIES, PARTNER_INTEGRATIONS, PARTNER_POSTBACKS, PIXEL_DRIVERS } from '../services/integrations-tokens.mts';
import { type IntegrationWriter, refusePayments, withheldFrom } from '../services/payment-writes.mts';
import { PIXEL_TYPES, pixelOptions, pixelTypes } from '../services/pixels.mts';
import { FACT_KINDS, PARTNER_GOALS } from '../services/registries-tokens.mts';
import { POSTBACK_FIELDS, postbackParamSchema } from '../services/postbacks-request.mts';

const twin = figureTwin;

/** What the writer may see. The payments switch of the partner is a term, and the terms have their own check. */
async function writerOf(ctx: RequestContext, scope: PartnerScope): Promise<IntegrationWriter> {
  const hidden = await hiddenKinds(ctx, scope);
  return { payments: scope.operatorView || scope.permissions.has('payments.read'), goals: new Set([...hidden].filter((k) => goalNumberOf(k) !== null)) };
}

/** A parameter as stored: the output side names any field. */
const storedParamSchema = z.discriminatedUnion('source', [
  z.object({ name: z.string(), source: z.literal('field'), field: z.string() }),
  z.object({ name: z.string(), source: z.literal('value'), value: z.string() }),
  z.object({ name: z.string(), source: z.literal('map'), map: z.record(z.string(), z.string()) }),
  z.object({ name: z.string(), source: z.literal('param'), param: z.string() }),
]);

export const postbackSchema = z.object({
  id: z.string(),
  integrationId: z.string(),
  method: z.enum(POSTBACK_METHODS),
  url: z.string(),
  allEvents: z.boolean(),
  events: z.array(z.string()),
  params: z.array(storedParamSchema),
  active: z.boolean(),
  createdAt: z.string(),
});

export const integrationSchema = z.object({
  id: z.string(),
  type: z.enum(INTEGRATION_TYPES),
  name: z.string(),
  allLinks: z.boolean(),
  linkIds: z.array(z.string()),
  goals: z.array(z.number().int()),
  tags: z.array(z.object({ id: z.string(), name: z.string() })),
  settings: z.record(z.string(), z.unknown()),
  credentialSet: z.boolean(),
  postbacks: z.array(postbackSchema),
  sends: z.array(z.string()),
  active: z.boolean(),
  lastDelivery: z.object({ at: z.string(), outcome: z.string() }).nullable(),
  createdAt: z.string(),
});

const postbackOut = (p: PostbackView): z.infer<typeof postbackSchema> => ({ ...p, createdAt: p.createdAt.toISOString() });
const integrationOut = (i: IntegrationView): z.infer<typeof integrationSchema> => ({
  ...i,
  postbacks: i.postbacks.map(postbackOut),
  lastDelivery: i.lastDelivery === null ? null : { at: i.lastDelivery.at.toISOString(), outcome: i.lastDelivery.outcome },
  createdAt: i.createdAt.toISOString(),
});

const common = {
  name: z.string().max(INTEGRATION_NAME_MAX * 2),
  allLinks: z.boolean(),
  linkIds: z.array(z.uuid()).max(100),
  goals: z.array(z.number().int().min(1)).max(20),
  tags: z.array(z.string().max(64)).max(20),
  settings: z.record(z.string(), z.unknown()),
  credential: z.string().max(4096).nullable(),
};

const postbackInput = z.object({
  method: z.enum(POSTBACK_METHODS),
  url: z.string().max(2048).describe('An https address on port 443. A placeholder such as `{click_id}` takes the value of that field.'),
  allEvents: z.boolean(),
  events: z.array(z.string().max(64)).max(60).optional(),
  params: z.array(postbackParamSchema).max(40).optional(),
  active: z.boolean().optional(),
});

const mapRowSchema = z.looseObject({ key: z.string(), on: z.boolean(), where: z.enum(MAP_WHERE).optional() });
const pixelOptionsSchema = z.object({ eventField: z.enum(['fbEvent', 'ttEvent', 'gaEvent']), events: z.array(z.string()), defaults: z.array(mapRowSchema) });

export const integrationListSchema = z.object({
    rows: z.array(integrationSchema),
    max: z.number().int(),
    fields: z.array(z.string()),
    /** The fact kinds of the app, then one per live goal, with their labels. */
    kinds: z.array(z.object({ name: z.string(), label: z.string() })),
    /** The fact kinds that the terms of the partner allow and the viewer may turn on, goals left out. */
    allowed: z.array(paymentNames(z.string())),
    goals: z.array(z.object({ number: z.number().int(), name: z.string() })),
    pixel: z.object(Object.fromEntries(PIXEL_TYPES.map((t) => [t, pixelOptionsSchema])) as Record<(typeof PIXEL_TYPES)[number], typeof pixelOptionsSchema>),
});

export const listIntegrations = twin({
  id: 'integrations.list',
  summary: 'List the integrations of the partner with their postbacks, and what the wizard offers',
  output: integrationListSchema,
  async handle({ ctx, scope }) {
    const partner = await partnerRow(ctx, scope);
    const service = ctx.get(PARTNER_INTEGRATIONS);
    const [rows, live, hidden] = await Promise.all([service.list(partner), ctx.get(PARTNER_GOALS).live(partner.id), hiddenKinds(ctx, scope)]);
    const goals = live.filter((g) => !hidden.has(goalKind(g.number)));
    const kinds = ctx
      .get(FACT_KINDS)
      .list()
      .filter((k) => goalNumberOf(k.name) === null);
    const numbers = goals.map((g) => g.number);
    return {
      rows: rows.map(integrationOut),
      max: service.cap(partner),
      fields: [...POSTBACK_FIELDS],
      kinds: [...kinds.map((k) => ({ name: k.name, label: k.label })), ...goals.map((g) => ({ name: goalKind(g.number), label: g.name }))],
      allowed: service.allowedKinds(partner),
      goals: goals.map((g) => ({ number: g.number, name: g.name })),
      pixel: pixelOptions(
        pixelTypes(ctx.get(PIXEL_DRIVERS)),
        kinds.map((k) => k.name),
        numbers,
      ),
    };
  },
});

export const getIntegration = twin({
  id: 'integrations.get',
  summary: 'One integration of the partner',
  input: z.object({ id: z.uuid() }),
  output: integrationSchema,
  async handle({ ctx, scope, input }) {
    return integrationOut(await ctx.get(PARTNER_INTEGRATIONS).get(await partnerRow(ctx, scope), input.id));
  },
});

export const createIntegration = twin({
  id: 'integrations.create',
  method: 'POST',
  summary: 'Add an integration, with its postbacks or not at all; a postbacks integration gives its signing secret once',
  input: z.object({
    type: z.enum(INTEGRATION_TYPES),
    ...common,
    linkIds: common.linkIds.optional(),
    goals: common.goals.optional(),
    tags: common.tags.optional(),
    settings: common.settings.optional(),
    credential: common.credential.optional(),
    postbacks: z.array(postbackInput).max(100).optional().describe('The postbacks of a postbacks integration. A refused one refuses the whole request.'),
  }),
  output: z.object({ integration: integrationSchema, secret: z.string().nullable() }),
  async handle({ ctx, scope, input }) {
    const { postbacks = [], ...integration } = input;
    const out = await ctx.get(PARTNER_POSTBACKS).addIntegration(await partnerRow(ctx, scope), integration, postbacks, granterOf(scope).actor, await writerOf(ctx, scope));
    return { integration: integrationOut(out.integration), secret: out.secret };
  },
});

export const updateIntegration = twin({
  id: 'integrations.update',
  method: 'PATCH',
  summary: 'Change an integration: name, links, goals, tags, switch, settings or token',
  input: z.object({ id: z.uuid(), ...z.object(common).partial().shape, active: z.boolean().optional() }),
  output: integrationSchema,
  async handle({ ctx, scope, input }) {
    const { id, ...patch } = input;
    return integrationOut(await ctx.get(PARTNER_INTEGRATIONS).update(await partnerRow(ctx, scope), id, patch, granterOf(scope).actor, await writerOf(ctx, scope)));
  },
});

export const removeIntegration = twin({
  id: 'integrations.remove',
  method: 'DELETE',
  summary: 'Remove an integration; its open deliveries close',
  input: z.object({ id: z.uuid() }),
  output: z.object({ removed: z.literal(true) }),
  async handle({ ctx, scope, input }) {
    return ctx.get(PARTNER_INTEGRATIONS).remove(await partnerRow(ctx, scope), input.id, granterOf(scope).actor);
  },
});

export const rotateSecret = twin({
  id: 'integrations.rotate',
  method: 'POST',
  summary: 'A new signing secret of a postbacks integration, shown once',
  input: z.object({ id: z.uuid() }),
  output: z.object({ secret: z.string() }),
  async handle({ ctx, scope, input }) {
    return ctx.get(PARTNER_INTEGRATIONS).rotate(await partnerRow(ctx, scope), input.id, granterOf(scope).actor);
  },
});

export const testIntegration = twin({
  id: 'integrations.test',
  method: 'POST',
  summary: 'Send one test event of a kind now and keep it in the delivery log',
  input: z.object({ id: z.uuid(), kind: z.string().min(1).max(64), postbackId: z.uuid().optional() }),
  output: z.object({ deliveryId: z.string(), outcome: z.enum(['delivered', 'failed']), status: z.number().int().nullable(), error: z.string().nullable() }),
  async handle({ ctx, scope, input }) {
    if (withheldFrom(await writerOf(ctx, scope), input.kind)) refusePayments('integration');
    return ctx.get(PARTNER_DELIVERIES).test(await partnerRow(ctx, scope), input.id, input.kind, input.postbackId ?? null);
  },
});

export const createPostback = twin({
  id: 'integrations.postbacks.create',
  method: 'POST',
  summary: 'Add a postback to a postbacks integration',
  input: z.object({ id: z.uuid(), ...postbackInput.shape }),
  output: postbackSchema,
  async handle({ ctx, scope, input }) {
    const { id, ...postback } = input;
    return postbackOut(await ctx.get(PARTNER_POSTBACKS).create(await partnerRow(ctx, scope), id, postback, granterOf(scope).actor, await writerOf(ctx, scope)));
  },
});

export const updatePostback = twin({
  id: 'integrations.postbacks.update',
  method: 'PATCH',
  summary: 'Change a postback',
  input: z.object({ postbackId: z.uuid(), ...postbackInput.partial().shape }),
  output: postbackSchema,
  async handle({ ctx, scope, input }) {
    const { postbackId, ...patch } = input;
    return postbackOut(await ctx.get(PARTNER_POSTBACKS).update(await partnerRow(ctx, scope), postbackId, patch, granterOf(scope).actor, await writerOf(ctx, scope)));
  },
});

export const removePostback = twin({
  id: 'integrations.postbacks.remove',
  method: 'DELETE',
  summary: 'Remove a postback; its open deliveries close',
  input: z.object({ postbackId: z.uuid() }),
  output: z.object({ removed: z.literal(true) }),
  async handle({ ctx, scope, input }) {
    return ctx.get(PARTNER_POSTBACKS).remove(await partnerRow(ctx, scope), input.postbackId, granterOf(scope).actor);
  },
});

export const previewPostback = twin({
  id: 'integrations.postbacks.preview',
  method: 'POST',
  summary: 'The request that a postback draft makes for each kind, with sample values',
  input: z.object({ method: z.enum(POSTBACK_METHODS), url: z.string().max(2048), params: z.array(postbackParamSchema).max(40), kinds: z.array(z.string().max(64)).min(1).max(60) }),
  output: z.object({ rows: z.array(z.object({ event: z.string(), request: z.object({ method: z.enum(POSTBACK_METHODS), url: z.string(), body: z.string().nullable() }) })) }),
  async handle({ ctx, scope, input }) {
    return { rows: ctx.get(PARTNER_POSTBACKS).preview(await partnerRow(ctx, scope), input, input.kinds) };
  },
});

/** Mounts the integration routes: a read needs `integrations.read`, a write `integrations.write`. */
export function mountIntegrationTwins(t: TwinBuilder): void {
  const read = { leaf: 'integrations.read', operator: 'partners.read' };
  const write = { leaf: 'integrations.write', operator: 'partners.write' };
  t.mountTwin('/integrations', listIntegrations, read);
  t.mountTwin('/integrations', createIntegration, write);
  t.mountTwin('/integrations/postbacks/preview', previewPostback, write);
  t.mountTwin('/integrations/postbacks/:postbackId', updatePostback, write);
  t.mountTwin('/integrations/postbacks/:postbackId', removePostback, write);
  t.mountTwin('/integrations/:id', getIntegration, read);
  t.mountTwin('/integrations/:id', updateIntegration, write);
  t.mountTwin('/integrations/:id', removeIntegration, write);
  t.mountTwin('/integrations/:id/rotate', rotateSecret, write);
  t.mountTwin('/integrations/:id/test', testIntegration, write);
  t.mountTwin('/integrations/:id/postbacks', createPostback, write);
}
