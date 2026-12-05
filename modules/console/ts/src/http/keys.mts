// The API keys page: the keys of the tenant, create (the key shows once) and revoke.
import { API_KEYS, type ApiKeyRecord, endpoint, rbacActor } from '@launchwrighthq/api';
import { HttpError } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { refusing } from '../services/refusals.mts';
import { apiKeySchema, type ApiKeyView } from '../services/wire.mts';

const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());

function view(r: ApiKeyRecord): ApiKeyView {
  return {
    id: r.id,
    userId: r.userId,
    name: r.name,
    prefix: r.prefix,
    scopes: r.scopes,
    lastUsedAt: iso(r.lastUsedAt),
    expiresAt: iso(r.expiresAt),
    revokedAt: iso(r.revokedAt),
    createdAt: r.createdAt.toISOString(),
  };
}

export const listKeysEndpoint = endpoint({
  summary: 'List the API keys of the tenant',
  tags: ['console'],
  output: z.array(apiKeySchema),
  permission: 'console.keys.read',
  async handle({ ctx }) {
    return (await ctx.get(API_KEYS).list(rbacActor(ctx).tenantId)).map(view);
  },
});

export const createKeyEndpoint = endpoint({
  summary: 'Create an API key',
  description: 'The answer holds the key once. The table keeps its hash only.',
  tags: ['console'],
  input: z.object({
    name: z.string().trim().min(1).max(80),
    scopes: z.array(z.string()).min(1).max(200),
    expiresAt: z.iso.datetime({ offset: true }).optional(),
  }),
  output: z.object({ key: z.string(), record: apiKeySchema }),
  permission: 'console.keys.write',
  audit: { action: 'console.keys.create', entity: 'api.keys', entityId: (_input, result) => result.record.id },
  async handle({ input, ctx }) {
    const created = await refusing(() =>
      ctx.get(API_KEYS).create(rbacActor(ctx), {
        name: input.name,
        scopes: input.scopes,
        ...(input.expiresAt ? { expiresAt: new Date(input.expiresAt) } : {}),
      }),
    );
    return { key: created.key, record: view(created.record) };
  },
});

export const revokeKeyEndpoint = endpoint({
  summary: 'Revoke an API key',
  tags: ['console'],
  input: z.object({ id: z.string().uuid() }),
  permission: 'console.keys.write',
  audit: { action: 'console.keys.revoke', entity: 'api.keys' },
  async handle({ input, ctx }) {
    const revoked = await ctx.get(API_KEYS).revoke(rbacActor(ctx).tenantId, input.id);
    if (!revoked) throw new HttpError(404, 'console.key.not-found', `No live API key ${input.id} in this tenant`);
    return { id: input.id };
  },
});
