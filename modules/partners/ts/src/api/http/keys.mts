// The twin routes of the API and apps page and of the API docs page: the API state and its switch,
// the keys, the connected apps and the reference. A read needs `integrations.read` (operator `partners.read`), a
// write `integrations.write` (operator `partners.write`). An operator never makes or rotates a key,
// in a Log in as session either: a key acts as a person of the partner and outlives the session.
import { type TwinBuilder, twinEndpoints } from '@launchwrighthq/console';
import type { RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { granterOf, type PartnerOrg, partnerRow, type PartnerScope } from '../../partner/services/kind.mts';
import { API_KEY_ACCESS, type PartnerApiKeyRow } from '../../schema.mts';
import { COST_CLASSES, limitsOf } from '../../services/api-access.mts';
import { API_KEY_NAME_MAX, API_KEYS_MAX } from '../../services/api-keys.mts';
import { partnerError } from '../../services/errors.mts';
import { holdsLeaf } from '../../services/leaves.mts';
import { PARTNERS } from '../../tokens.mts';
import { PARTNER_API, PARTNER_API_KEYS, PARTNER_OAUTH_APPS } from '../tokens.mts';
import { PARTNER_API_PREFIX, type PartnerApiEntry } from '../services/catalogue.mts';
import { setApiAccess } from './access.mts';
import { apiOrigin, referenceContents, referenceMarkdown, referenceOpenApi } from '../services/reference.mts';

const twin = twinEndpoints<PartnerOrg>();
const iso = (d: Date | null): string | null => d?.toISOString() ?? null;

const keySchema = z.object({
  id: z.string(),
  name: z.string(),
  access: z.enum(API_KEY_ACCESS),
  prefix: z.string(),
  createdBy: z.string(),
  createdByName: z.string().nullable(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  /** True when this viewer may rotate the key: its creator or the owner. False for an operator, Log in as included. */
  rotatable: z.boolean(),
});

/** The name of a person for the viewer. The email needs `members.read`; without a name and that leaf, null. */
const nameFor = (scope: PartnerScope, person: { name: string | null; email: string | null } | undefined): string | null => person?.name ?? (holdsLeaf(scope.permissions, 'members.read') ? (person?.email ?? null) : null);

const ownerLike = (scope: PartnerScope): boolean => scope.accountId === scope.org.ownerId;
/** True for an operator: in the operator view, or in a Log in as session, where the actor is not the account. */
const byOperator = (scope: PartnerScope): boolean => scope.operatorView || scope.actorId !== scope.accountId;

async function keyViews(ctx: RequestContext, scope: PartnerScope, rows: readonly PartnerApiKeyRow[]): Promise<Array<z.infer<typeof keySchema>>> {
  const names = await ctx.get(PARTNERS).people(scope.org.tenantId, [...new Set(rows.map((r) => r.createdBy))]);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    access: r.access as z.infer<typeof keySchema>['access'],
    prefix: r.prefix,
    createdBy: r.createdBy,
    createdByName: nameFor(scope, names.get(r.createdBy)),
    createdAt: r.createdAt.toISOString(),
    lastUsedAt: iso(r.lastUsedAt),
    rotatable: !byOperator(scope) && (ownerLike(scope) || r.createdBy === scope.accountId),
  }));
}

function personOnly(scope: PartnerScope): void {
  if (byOperator(scope)) throw partnerError(403, 'partners.twin.read_only', 'A key acts as a person of the partner: an operator cannot make or rotate one.');
}

export const getApiAccess = twin({
  id: 'api.access',
  summary: 'The API state of the partner: the switch, the addresses, the limits and the key count',
  output: z.object({
    enabled: z.boolean(),
    baseUrl: z.string(),
    header: z.string(),
    mcpUrl: z.string().nullable(),
    limits: z.object(Object.fromEntries(COST_CLASSES.map((c) => [c, z.number().int()])) as Record<(typeof COST_CLASSES)[number], z.ZodNumber>),
    keys: z.object({ live: z.number().int(), max: z.number().int() }),
  }),
  async handle({ ctx, scope }) {
    const partner = await partnerRow(ctx, scope);
    const live = (await ctx.get(PARTNER_API_KEYS).list(partner)).length;
    const host = ctx.get(PARTNER_API).host;
    return {
      enabled: partner.apiEnabled,
      baseUrl: `${apiOrigin(ctx)}/v1${PARTNER_API_PREFIX}`,
      header: 'Authorization: Bearer <key>',
      mcpUrl: host === undefined ? null : `https://${host}/mcp`,
      limits: limitsOf(partner),
      keys: { live, max: API_KEYS_MAX },
    };
  },
});

export const listKeys = twin({
  id: 'api.keys.list',
  summary: 'The live API keys of the partner, the newest first',
  output: z.object({ rows: z.array(keySchema), max: z.number().int() }),
  async handle({ ctx, scope }) {
    const rows = await ctx.get(PARTNER_API_KEYS).list(await partnerRow(ctx, scope));
    return { rows: await keyViews(ctx, scope, rows), max: API_KEYS_MAX };
  },
});

const madeSchema = z.object({ key: z.string().describe('The key, shown once'), row: keySchema });

export const createKey = twin({
  id: 'api.keys.create',
  method: 'POST',
  summary: 'Make an API key that acts as you; the answer shows it once',
  input: z.object({ name: z.string().max(API_KEY_NAME_MAX * 2), access: z.enum(API_KEY_ACCESS).default('read') }),
  output: madeSchema,
  async handle({ ctx, scope, input }) {
    personOnly(scope);
    const partner = await partnerRow(ctx, scope);
    const made = await ctx.get(PARTNER_API_KEYS).create(partner, input, { actor: granterOf(scope).actor, personId: scope.accountId, any: false });
    return { key: made.key, row: (await keyViews(ctx, scope, [made.row]))[0] as z.infer<typeof keySchema> };
  },
});

export const rotateKey = twin({
  id: 'api.keys.rotate',
  method: 'POST',
  summary: 'Give a key a new secret; the old one stops at once, and the answer shows the new one once',
  input: z.object({ id: z.uuid() }),
  output: madeSchema,
  async handle({ ctx, scope, input }) {
    personOnly(scope);
    const partner = await partnerRow(ctx, scope);
    const made = await ctx.get(PARTNER_API_KEYS).rotate(partner, input.id, { actor: granterOf(scope).actor, personId: scope.accountId, any: ownerLike(scope) });
    return { key: made.key, row: (await keyViews(ctx, scope, [made.row]))[0] as z.infer<typeof keySchema> };
  },
});

export const revokeKey = twin({
  id: 'api.keys.revoke',
  method: 'DELETE',
  summary: 'Stop one API key; the other keys keep working',
  input: z.object({ id: z.uuid() }),
  output: z.object({ id: z.string() }),
  async handle({ ctx, scope, input }) {
    await ctx.get(PARTNER_API_KEYS).revoke(await partnerRow(ctx, scope), input.id, { actor: granterOf(scope).actor });
    return { id: input.id };
  },
});

const appSchema = z.object({
  id: z.string(),
  clientId: z.string(),
  clientName: z.string(),
  access: z.enum(['read', 'write']),
  personId: z.string(),
  personName: z.string().nullable(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
});

export const listApps = twin({
  id: 'api.apps.list',
  summary: 'The apps that the people of the partner connected through OAuth',
  output: z.object({ rows: z.array(appSchema) }),
  async handle({ ctx, scope }) {
    const apps = await ctx.get(PARTNER_OAUTH_APPS).list(await partnerRow(ctx, scope));
    const names = await ctx.get(PARTNERS).people(scope.org.tenantId, [...new Set(apps.map((a) => a.personId))]);
    const rows = apps.map((a) => ({
      id: a.id,
      clientId: a.clientId,
      clientName: a.clientName,
      access: a.access,
      personId: a.personId,
      personName: nameFor(scope, names.get(a.personId)),
      createdAt: a.createdAt.toISOString(),
      lastUsedAt: iso(a.lastUsedAt),
    }));
    return { rows };
  },
});

export const revokeApp = twin({
  id: 'api.apps.revoke',
  method: 'DELETE',
  summary: 'End a connected app and its tokens; a person ends its own, integrations.write any',
  input: z.object({ id: z.uuid() }),
  output: z.object({ id: z.string() }),
  async handle({ ctx, scope, input }) {
    const any = scope.operatorView || scope.permissions.has('integrations.write');
    await ctx.get(PARTNER_OAUTH_APPS).revoke(await partnerRow(ctx, scope), input.id, { actor: granterOf(scope).actor, personId: scope.accountId, any });
    return { id: input.id };
  },
});

/** The entries that a console viewer may call through a key: every entry for an operator. */
const keepFor = (scope: PartnerScope) => (e: PartnerApiEntry): boolean => scope.operatorView || e.leaf === null || holdsLeaf(scope.permissions, e.leaf);

export const apiDocs = twin({
  id: 'api.docs',
  summary: 'The reference of the partner API: the groups, each route with its tool, leaf, cost and Markdown section',
  output: z.object({ baseUrl: z.string(), header: z.string(), groups: z.array(z.object({ group: z.string(), label: z.string(), routes: z.array(z.record(z.string(), z.unknown())) })) }),
  handle({ ctx, scope }) {
    return { baseUrl: `${apiOrigin(ctx)}/v1${PARTNER_API_PREFIX}`, header: 'Authorization: Bearer <key>', groups: referenceContents(ctx.get(PARTNER_API), keepFor(scope)) };
  },
});

export const apiDocsMarkdown = twin({
  id: 'api.docs.markdown',
  summary: 'The reference as a Markdown download',
  handle({ ctx, scope }) {
    const text = referenceMarkdown(ctx.get(PARTNER_API), apiOrigin(ctx), keepFor(scope));
    return new Response(text, { headers: { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': `attachment; filename="${scope.org.slug}-api.md"` } });
  },
});

export const apiDocsOpenApi = twin({
  id: 'api.docs.openapi',
  summary: 'The OpenAPI 3.1 document of the partner API as a download',
  handle({ ctx, scope }) {
    const doc = referenceOpenApi(ctx.get(PARTNER_API), apiOrigin(ctx), keepFor(scope));
    return Response.json(doc, { headers: { 'content-disposition': `attachment; filename="${scope.org.slug}-openapi.json"` } });
  },
});

/** Mounts the API and apps routes and the docs routes. */
export function mountApiTwins(t: TwinBuilder): void {
  const read = { leaf: 'integrations.read', operator: 'partners.read' };
  const write = { leaf: 'integrations.write', operator: 'partners.write' };
  t.mountTwin('/api-access', getApiAccess, read);
  t.mountTwin('/api-access', setApiAccess, write);
  t.mountTwin('/api-keys', listKeys, read);
  t.mountTwin('/api-keys', createKey, write);
  t.mountTwin('/api-keys/:id/rotate', rotateKey, write);
  t.mountTwin('/api-keys/:id', revokeKey, write);
  t.mountTwin('/apps', listApps, read);
  t.mountTwin('/apps/:id', revokeApp, { leaf: 'integrations.read', operator: 'partners.write' });
  t.mountTwin('/api-docs', apiDocs, read);
  t.mountTwin('/api-docs/markdown', apiDocsMarkdown, read);
  t.mountTwin('/api-docs/openapi', apiDocsOpenApi, read);
}
