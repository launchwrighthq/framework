// The webhook endpoints of the console: list, one endpoint, create, update, delete and secret rotate.
// No answer carries the sealed secret. Create and rotate give the new plain secret once.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { refusing } from '@launchwrighthq/console';
import { pageInput } from '@launchwrighthq/db';
import { HttpError, type RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import type { Endpoint } from '../../services/webhooks.mts';
import { WEBHOOKS } from '../../tokens.mts';

export const endpointSchema = z.object({
  id: z.string(),
  url: z.string(),
  /** Event names, `<prefix>.*` patterns, or `*`. */
  events: z.array(z.string()),
  description: z.string().nullable(),
  active: z.boolean(),
  /** True after `webhooks.failingAfter` failed attempts in a row. */
  failing: z.boolean(),
  consecutiveFailures: z.number().int(),
  failingSince: z.string().nullable(),
  createdBy: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type EndpointView = z.infer<typeof endpointSchema>;

export const endpointPageSchema = z.object({ rows: z.array(endpointSchema), total: z.number().int() });
export type EndpointPageView = z.infer<typeof endpointPageSchema>;

/** The answer of create and of rotate: the console shows `secret` once. */
export const createdEndpointSchema = z.object({ endpoint: endpointSchema, secret: z.string() });
export type CreatedEndpointView = z.infer<typeof createdEndpointSchema>;

export const rotatedSecretSchema = z.object({ id: z.string(), secret: z.string() });
export type RotatedSecretView = z.infer<typeof rotatedSecretSchema>;

export function endpointView(e: Endpoint): EndpointView {
  return {
    id: e.id,
    url: e.url,
    events: e.events,
    description: e.description,
    active: e.active,
    failing: e.failing,
    consecutiveFailures: e.consecutiveFailures,
    failingSince: e.failingSince === null ? null : e.failingSince.toISOString(),
    createdBy: e.createdBy,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  };
}

/** The endpoint before a write, for the audit row. Null when it does not exist. */
async function current(id: string, ctx: RequestContext): Promise<EndpointView | null> {
  const found = await ctx.get(WEBHOOKS).getEndpoint(rbacActor(ctx), id);
  return found === undefined ? null : endpointView(found);
}

const fields = {
  url: z.string().trim().min(1).max(2048),
  events: z.array(z.string()).min(1).max(100),
  description: z.string().trim().max(500).nullable().optional(),
  active: z.boolean().optional(),
};

export const listEndpoints = endpoint({
  summary: 'List the webhook endpoints of the tenant',
  tags: ['console'],
  input: z.object({
    ...pageInput().shape,
  }),
  output: endpointPageSchema,
  permission: 'webhooks.read',
  async handle({ input, ctx }) {
    const page = await refusing(() =>
      ctx.get(WEBHOOKS).pageEndpoints(rbacActor(ctx), { limit: input.pageSize, offset: (input.page - 1) * input.pageSize }),
    );
    return { rows: page.rows.map(endpointView), total: page.total };
  },
});

export const getEndpoint = endpoint({
  summary: 'Read one webhook endpoint',
  tags: ['console'],
  input: z.object({ id: z.string().uuid() }),
  output: endpointSchema,
  permission: 'webhooks.read',
  async handle({ input, ctx }) {
    const found = await refusing(() => ctx.get(WEBHOOKS).getEndpoint(rbacActor(ctx), input.id));
    if (found === undefined) throw new HttpError(404, 'webhooks.endpoint.not-found', `Webhook endpoint ${input.id} does not exist in this tenant.`);
    return endpointView(found);
  },
});

export const createEndpoint = endpoint({
  summary: 'Add a webhook endpoint',
  tags: ['console'],
  input: z.object(fields),
  output: createdEndpointSchema,
  permission: 'webhooks.write',
  audit: { action: 'webhooks.endpoint.create', entity: 'webhooks.endpoint', entityId: (_input, result) => result.endpoint.id },
  async handle({ input, ctx }) {
    const created = await refusing(() => ctx.get(WEBHOOKS).createEndpoint(rbacActor(ctx), input));
    return { endpoint: endpointView(created.endpoint), secret: created.secret };
  },
});

export const updateEndpoint = endpoint({
  summary: 'Change a webhook endpoint',
  tags: ['console'],
  input: z.object({
    id: z.string().uuid(),
    url: fields.url.optional(),
    events: fields.events.optional(),
    description: fields.description,
    active: fields.active,
  }),
  output: endpointSchema,
  permission: 'webhooks.write',
  audit: { action: 'webhooks.endpoint.update', entity: 'webhooks.endpoint', before: (input, ctx) => current(input.id, ctx) },
  async handle({ input, ctx }) {
    const { id, ...patch } = input;
    return endpointView(await refusing(() => ctx.get(WEBHOOKS).updateEndpoint(rbacActor(ctx), id, patch)));
  },
});

export const deleteEndpoint = endpoint({
  summary: 'Remove a webhook endpoint and its delivery log',
  tags: ['console'],
  input: z.object({ id: z.string().uuid() }),
  output: z.object({ id: z.string() }),
  permission: 'webhooks.write',
  audit: { action: 'webhooks.endpoint.delete', entity: 'webhooks.endpoint', before: (input, ctx) => current(input.id, ctx) },
  async handle({ input, ctx }) {
    await refusing(() => ctx.get(WEBHOOKS).deleteEndpoint(rbacActor(ctx), input.id));
    return { id: input.id };
  },
});

export const rotateSecret = endpoint({
  summary: 'Replace the signing secret of a webhook endpoint',
  description: 'The old secret stops working at once. The answer gives the new secret once.',
  tags: ['console'],
  input: z.object({ id: z.string().uuid() }),
  output: rotatedSecretSchema,
  permission: 'webhooks.write',
  audit: { action: 'webhooks.endpoint.rotate', entity: 'webhooks.endpoint' },
  async handle({ input, ctx }) {
    const secret = await refusing(() => ctx.get(WEBHOOKS).rotateSecret(rbacActor(ctx), input.id));
    return { id: input.id, secret };
  },
});
