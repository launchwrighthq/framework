// Endpoints that let an API key manage the keys of its own user. A project mounts
// them in its versioned route table, for example `a.post('/keys', keys.create)`.
import { z } from '@launchwrighthq/kernel';
import type { ApiActor } from './actor.mts';
import { type Endpoint, endpoint } from './endpoint.mts';
import type { ApiKeyRecord } from './keys.mts';
import { API_KEYS } from '../tokens.mts';

/** The leaves of the key endpoints, for example `keys.read` and `keys.write`. */
export interface KeyEndpointOptions {
  read: string;
  write: string;
}

const keyView = z.object({
  id: z.string(),
  name: z.string(),
  prefix: z.string(),
  scopes: z.array(z.string()),
  lastUsedAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  createdAt: z.string(),
});

function view(k: ApiKeyRecord): z.infer<typeof keyView> {
  const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());
  return { id: k.id, name: k.name, prefix: k.prefix, scopes: k.scopes, lastUsedAt: iso(k.lastUsedAt), expiresAt: iso(k.expiresAt), revokedAt: iso(k.revokedAt), createdAt: k.createdAt.toISOString() };
}

const caller = (actor: unknown): ApiActor => actor as ApiActor;

/**
 * `list`, `create`, `rotate` and `revoke` for a key caller. Each checks only the scope
 * (`authorize: 'scopes'`), and the service refuses any caller that is not an API key with 403
 * `api.key.caller`. A new or managed key is never stronger than the caller: 403 `api.key.not-held`.
 */
export function keyEndpoints(opts: KeyEndpointOptions): { list: Endpoint; create: Endpoint; rotate: Endpoint; revoke: Endpoint } {
  return {
    list: endpoint({
      summary: 'List the API keys of this account',
      output: z.object({ keys: z.array(keyView.extend({ current: z.boolean() })) }),
      permission: opts.read,
      authorize: 'scopes',
      async handle({ ctx }) {
        const keys = await ctx.get(API_KEYS).listFor(caller(ctx.actor));
        return { keys: keys.map((k) => ({ ...view(k), current: k.current })) };
      },
    }),
    create: endpoint({
      summary: 'Create an API key',
      input: z.object({
        name: z.string().trim().min(1).max(60),
        scopes: z.array(z.string()).min(1).max(100),
        expiresAt: z.iso.datetime({ offset: true }).optional().describe('The end of the new key. Default and latest: the end of the calling key.'),
      }),
      output: z.object({ key: keyView, secret: z.string() }),
      permission: opts.write,
      authorize: 'scopes',
      status: 201,
      errors: [
        { status: 400, code: 'api.key.expiry', description: 'An expiry later than the expiry of the calling key.' },
        { status: 403, code: 'api.key.not-held', description: 'A scope that the calling key does not hold.' },
      ],
      async handle({ input, ctx }) {
        const made = await ctx.get(API_KEYS).createFor(caller(ctx.actor), { name: input.name, scopes: input.scopes, ...(input.expiresAt !== undefined ? { expiresAt: new Date(input.expiresAt) } : {}) });
        return { key: view(made.record), secret: made.key };
      },
    }),
    rotate: endpoint({
      summary: 'Give an API key a new secret',
      input: z.object({ id: z.string() }),
      output: z.object({ key: keyView, secret: z.string() }),
      permission: opts.write,
      authorize: 'scopes',
      errors: [
        { status: 403, code: 'api.key.not-held', description: 'The key holds a scope that the calling key does not.' },
        { status: 403, code: 'api.key.not-child', description: 'The key is not the calling key and the calling key did not create it.' },
        { status: 404, code: 'api.key.not-found', description: 'No live key of this account has this id.' },
      ],
      async handle({ input, ctx }) {
        const rotated = await ctx.get(API_KEYS).rotateFor(caller(ctx.actor), input.id);
        return { key: view(rotated.record), secret: rotated.key };
      },
    }),
    revoke: endpoint({
      summary: 'Revoke an API key',
      input: z.object({ id: z.string() }),
      output: z.object({ key: keyView }),
      permission: opts.write,
      authorize: 'scopes',
      errors: [
        { status: 403, code: 'api.key.not-held', description: 'The key holds a scope that the calling key does not.' },
        { status: 404, code: 'api.key.not-found', description: 'No live key of this account has this id.' },
      ],
      async handle({ input, ctx }) {
        return { key: view(await ctx.get(API_KEYS).revokeFor(caller(ctx.actor), input.id)) };
      },
    }),
  };
}
