// The twin routes of the Domains page: the partner's own domains with the cap and the CNAME target,
// add, check and remove; and the domain choices of the link dialog. The partner API runs the add,
// check and remove handlers too.
import type { TwinBuilder } from '@launchwrighthq/console';
import { twinEndpoints } from '@launchwrighthq/console';
import { z } from '@launchwrighthq/kernel';
import { DOMAIN_KINDS, DOMAIN_STATES, DOMAIN_TLS_STATES, DOMAIN_VERIFICATIONS } from '../drivers/domains/contract.mts';
import { type PartnerOrg, partnerRow, scopeActor } from '../partner/services/kind.mts';
import { PARTNER_DOMAINS } from '../services/domains-tokens.mts';

const twin = twinEndpoints<PartnerOrg>();

export const domainSchema = z.object({
  id: z.string(),
  hostname: z.string(),
  kind: z.enum(DOMAIN_KINDS),
  state: z.enum(DOMAIN_STATES),
  verification: z.enum(DOMAIN_VERIFICATIONS),
  tls: z.enum(DOMAIN_TLS_STATES),
  cnameTarget: z.string().nullable(),
  nameServers: z.array(z.string()),
  lastError: z.string().nullable(),
  liveLinks: z.number().int(),
  removable: z.boolean(),
  addedAt: z.string(),
  checkedAt: z.string().nullable(),
  liveAt: z.string().nullable(),
});

const idInput = z.object({ id: z.uuid() });

export const listDomains = twin({
  id: 'domains.list',
  summary: "The partner's own domains, newest first, with the cap, the count and the CNAME target",
  output: z.object({ rows: z.array(domainSchema), used: z.number().int(), max: z.number().int(), enabled: z.boolean(), cnameTarget: z.string().nullable(), reason: z.string().nullable() }),
  async handle({ ctx, scope }) {
    return ctx.get(PARTNER_DOMAINS).page(await partnerRow(ctx, scope));
  },
});

export const addDomain = twin({
  id: 'domains.add',
  method: 'POST',
  summary: 'Add your own hostname for your links',
  description: 'Point a CNAME record of the hostname at cnameTarget, then check the domain until it is live. A live domain can carry your links.',
  input: z.object({ hostname: z.string().min(1).max(253) }),
  output: domainSchema,
  async handle({ ctx, scope, input }) {
    return ctx.get(PARTNER_DOMAINS).add(await partnerRow(ctx, scope), input.hostname, scopeActor(scope));
  },
});

export const checkDomain = twin({
  id: 'domains.check',
  method: 'POST',
  summary: 'Check the CNAME and the certificate of a domain now',
  description: 'Moves the domain on as far as its DNS allows, and answers where it stands.',
  input: idInput,
  output: domainSchema,
  async handle({ ctx, scope, input }) {
    return ctx.get(PARTNER_DOMAINS).check(await partnerRow(ctx, scope), input.id, scopeActor(scope));
  },
});

export const removeDomain = twin({
  id: 'domains.remove',
  method: 'DELETE',
  summary: 'Remove a domain that no link uses',
  description: 'It cannot be undone. A domain that a link uses answers 409 partners.domain.in_use.',
  input: idInput,
  output: z.object({ removed: z.literal(true) }),
  async handle({ ctx, scope, input }) {
    await ctx.get(PARTNER_DOMAINS).remove(await partnerRow(ctx, scope), input.id, scopeActor(scope));
    return { removed: true as const };
  },
});

export const domainOptions = twin({
  id: 'domains.options',
  summary: 'The domains that a link may name: ours, then your own; only a live one can be picked',
  output: z.object({ rows: z.array(z.object({ id: z.string(), hostname: z.string(), owner: z.enum(['ours', 'yours']), live: z.boolean() })) }),
  async handle({ ctx, scope }) {
    return { rows: await ctx.get(PARTNER_DOMAINS).links.options(await partnerRow(ctx, scope)) };
  },
});

/** Mounts the domain routes. Call it only when `PARTNER_DOMAINS` is bound. */
export function mountDomainTwins(t: TwinBuilder): void {
  const read = { leaf: 'domains.read', operator: 'partners.read' };
  const write = { leaf: 'domains.write', operator: 'partners.write' };
  t.mountTwin('/domains', listDomains, read);
  t.mountTwin('/domains', addDomain, write);
  t.mountTwin('/domains/options', domainOptions, { leaf: ['links.read', 'links.write'], operator: 'partners.read' });
  t.mountTwin('/domains/:id/check', checkDomain, write);
  t.mountTwin('/domains/:id', removeDomain, write);
}
