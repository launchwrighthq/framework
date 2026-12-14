// The Account group of the partner API: who calls for which partner, and the reference of the
// routes that this caller may call, as Markdown and as OpenAPI.
import { z } from '@launchwrighthq/kernel';
import { partnerRow } from '../../partner/services/kind.mts';
import { partnerFeatures } from '../../services/access.mts';
import { COST_CLASSES, limitsOf } from '../../services/api-access.mts';
import { PARTNER_API } from '../tokens.mts';
import { apiEntry, type EntryCall, type PartnerApiEntry } from './catalogue.mts';
import { admits } from './door.mts';
import { apiOrigin, referenceMarkdown, referenceOpenApi } from './reference.mts';

const meSchema = z.object({
  partner: z.object({ slug: z.string(), name: z.string(), currency: z.string(), features: z.array(z.string()) }),
  caller: z
    .object({ personId: z.string(), role: z.enum(['owner', 'member']), access: z.enum(['read', 'write']), via: z.string(), leaves: z.array(z.string()) })
    .nullable()
    .describe('Null on a proxy tool of the operator'),
  limits: z.object(Object.fromEntries(COST_CLASSES.map((c) => [c, z.number().int()])) as Record<(typeof COST_CLASSES)[number], z.ZodNumber>),
  baseUrl: z.string(),
});

/** The entries that the caller of a call may call: every entry for a proxy tool of the operator. */
const keepFor = (call: EntryCall) => (e: PartnerApiEntry): boolean => call.caller === null || admits(call.caller, e);

export const ACCOUNT_ENTRIES: readonly PartnerApiEntry[] = [
  apiEntry({
    group: 'account',
    method: 'GET',
    path: '/me',
    tool: 'account_me',
    leaf: null,
    summary: 'The partner, the person the key acts as, its leaves and the hourly limits',
    output: meSchema,
    async handle({ ctx, scope, caller }) {
      const partner = caller?.partner ?? (await partnerRow(ctx, scope));
      return {
        partner: { slug: partner.slug, name: partner.name, currency: partner.currency, features: partnerFeatures(partner) },
        caller: caller === null ? null : { personId: caller.personId, role: caller.role, access: caller.access, via: caller.via, leaves: [...caller.leaves] },
        limits: limitsOf(partner),
        baseUrl: `${apiOrigin(ctx)}/v1/partner`,
      };
    },
  }),
  apiEntry({
    group: 'account',
    method: 'GET',
    path: '/docs',
    tool: 'account_docs',
    leaf: null,
    summary: 'The reference of the routes that this key may call, as Markdown',
    examples: [{ output: '# Partner API\n\nBase address: `https://api.example.com/v1/partner`. Send a key in every request: `Authorization: Bearer lwp_...`.\n' }],
    handle: (call) => new Response(referenceMarkdown(call.ctx.get(PARTNER_API), apiOrigin(call.ctx), keepFor(call)), { headers: { 'content-type': 'text/markdown; charset=utf-8' } }),
  }),
  apiEntry({
    group: 'account',
    method: 'GET',
    path: '/openapi.json',
    tool: 'account_openapi',
    leaf: null,
    summary: 'The OpenAPI 3.1 document of the routes that this key may call',
    output: z.record(z.string(), z.unknown()),
    handle: (call) => referenceOpenApi(call.ctx.get(PARTNER_API), apiOrigin(call.ctx), keepFor(call)),
  }),
];
