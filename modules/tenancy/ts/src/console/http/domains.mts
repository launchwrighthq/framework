// The custom domains page: the domains of the tenant, add (with the DNS record), check and remove.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { refusing } from '@launchwrighthq/console';
import { z } from '@launchwrighthq/kernel';
import { DOMAIN_STATES, type DomainRow } from '../../schema.mts';
import { type CheckOutcome, verificationRecord } from '../../services/domains.mts';
import { TENANT_DOMAINS } from '../../tokens.mts';

export const domainSchema = z.object({
  id: z.string(),
  hostname: z.string(),
  state: z.enum(DOMAIN_STATES),
  /** The TXT record the tenant creates at its DNS provider. */
  record: z.object({ type: z.literal('TXT'), name: z.string(), value: z.string() }),
  checkedAt: z.string().nullable(),
  verifiedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type DomainView = z.infer<typeof domainSchema>;

const CHECK_OUTCOMES = ['verified', 'pending', 'failed', 'taken'] as const satisfies readonly CheckOutcome[];

export const domainCheckSchema = z.object({ domain: domainSchema, outcome: z.enum(CHECK_OUTCOMES) });
export type DomainCheckView = z.infer<typeof domainCheckSchema>;

const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());

function view(d: DomainRow): DomainView {
  return {
    id: d.id,
    hostname: d.hostname,
    state: d.state,
    record: verificationRecord(d),
    checkedAt: iso(d.checkedAt),
    verifiedAt: iso(d.verifiedAt),
    createdAt: d.createdAt.toISOString(),
  };
}

export const listDomains = endpoint({
  summary: 'List the custom domains of the tenant',
  tags: ['console'],
  output: z.array(domainSchema),
  permission: 'tenancy.domains',
  async handle({ ctx }) {
    const actor = rbacActor(ctx);
    return (await refusing(() => ctx.get(TENANT_DOMAINS).list(actor, actor.tenantId))).map(view);
  },
});

export const addDomain = endpoint({
  summary: 'Add a custom domain',
  tags: ['console'],
  input: z.object({ hostname: z.string().trim().toLowerCase().min(1).max(253) }),
  output: domainSchema,
  permission: 'tenancy.domains',
  audit: { action: 'tenancy.domains.add', entity: 'tenancy.domains' },
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const { domain } = await refusing(() => ctx.get(TENANT_DOMAINS).add(actor, actor.tenantId, input.hostname));
    return view(domain);
  },
});

export const verifyDomain = endpoint({
  summary: 'Check the DNS record of a custom domain now',
  tags: ['console'],
  input: z.object({ id: z.string().uuid() }),
  output: domainCheckSchema,
  permission: 'tenancy.domains',
  audit: { action: 'tenancy.domains.verify', entity: 'tenancy.domains' },
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const result = await refusing(() => ctx.get(TENANT_DOMAINS).verify(actor, actor.tenantId, input.id));
    return { domain: view(result.domain), outcome: result.outcome };
  },
});

export const removeDomain = endpoint({
  summary: 'Remove a custom domain',
  tags: ['console'],
  input: z.object({ id: z.string().uuid() }),
  output: z.object({ id: z.string() }),
  permission: 'tenancy.domains',
  audit: { action: 'tenancy.domains.remove', entity: 'tenancy.domains' },
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    await refusing(() => ctx.get(TENANT_DOMAINS).remove(actor, actor.tenantId, input.id));
    return { id: input.id };
  },
});
