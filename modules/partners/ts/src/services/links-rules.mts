// The checks of a link write: the name, the parameters, the goal prompt, the target and the offer.
// Each refusal is a 400 with a code that the link dialog shows by its field.
import { asTenant, type Db } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { eq } from 'drizzle-orm';
import { type LinkGoalPrompt, type LinkOffer, type LinkParam, type LinkTarget, type PartnerRow, partners } from '../schema.mts';
import { partnerError } from './errors.mts';
import { CUSTOM_LINK_PARAMS_MAX, LINK_PARAMS_MAX, paramFaults, tooManyParams } from './links-params.mts';
import type { ContentTarget, OfferKind } from './registries.mts';

export const LINK_NAME_MAX = 40;

export const linkParamSchema = z.object({
  name: z.string(),
  from: z.string().optional(),
  enabled: z.boolean().default(true),
  required: z.boolean().default(false),
});

export const goalPromptSchema = z.object({
  ask: z.enum(['pwa', 'email', 'telegram']),
  perDay: z.number().int().min(1).max(24),
  rank: z.number().int().min(0).max(99).default(0),
  gate: z
    .object({ counter: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/), atLeast: z.number().int().min(1).max(100_000) })
    .nullable()
    .default(null),
});

export const linkTargetSchema = z.object({ kind: z.string().min(1).max(40), key: z.string().min(1).max(200), position: z.number().int().min(0).optional() });

export const linkOfferSchema = z.object({ kind: z.string().min(1).max(40), fields: z.record(z.string(), z.unknown()).default({}), limit: z.number().int().min(1).nullable().default(null) });

const refuse = (code: string, message: string, context: Record<string, unknown> = {}): never => {
  throw partnerError(400, `partners.link.${code}`, message, context);
};

/** Holds the partner row until the transaction ends, so caps and numbers count once. */
export async function lockPartner(tx: Db, partnerId: string): Promise<void> {
  await tx.select({ id: partners.id }).from(partners).where(eq(partners.id, partnerId)).for('update');
}

export function checkLinkName(raw: string): string {
  const name = raw.trim();
  if (name.length < 1 || name.length > LINK_NAME_MAX) refuse('name', `A link name has 1 to ${LINK_NAME_MAX} characters.`);
  return name;
}

/** The parameters of a link, or 400. A name read twice, or more rows than the cap, is refused. */
export function checkParams(params: readonly LinkParam[]): LinkParam[] {
  if (params.length > LINK_PARAMS_MAX) refuse('params_max', `A link passes ${LINK_PARAMS_MAX} parameters at most.`);
  const fault = paramFaults(params).find((f) => f !== null);
  if (fault != null) refuse(fault.code, fault.code === 'param_duplicate' ? `The parameter ${fault.param} is read twice.` : `The parameter ${fault.param} cannot be used.`, { param: fault.param });
  if (tooManyParams(params)) refuse('params_max', `A link has ${CUSTOM_LINK_PARAMS_MAX} custom parameters at most.`);
  return params.map((p) => ({ name: p.name, ...(p.from !== undefined && p.from !== p.name ? { from: p.from } : {}), enabled: p.enabled, required: p.required }));
}

/** The target of a link: a live item of a content target of the product. */
export async function checkTarget(db: Db, tenantId: string, targets: NamedRegistry<ContentTarget>, raw: LinkTarget | null): Promise<LinkTarget | null> {
  if (raw === null) return null;
  const entry = targets.find(raw.kind);
  if (entry === undefined) return refuse('target', `No content target ${raw.kind}.`, { target: raw.kind });
  if (raw.position !== undefined && (entry.position === undefined || raw.position > entry.position.max)) refuse('target_position', 'The position is outside the item.');
  if ((await asTenant(tenantId, () => entry.describe({ db, tenantId }, raw.key))) === null) refuse('target', `No live ${raw.kind} ${raw.key}.`, { target: raw.kind });
  return { kind: entry.name, key: raw.key, ...(raw.position !== undefined ? { position: raw.position } : {}) };
}

/** The offer of a link: an offer kind with its fields. A house partner never gets an offer. */
export function checkOffer(partner: PartnerRow, offers: NamedRegistry<OfferKind>, raw: LinkOffer | null, target: LinkTarget | null): LinkOffer | null {
  if (raw === null) return null;
  if (partner.house) refuse('offer_house', 'A house partner gives no offer.');
  const entry = offers.find(raw.kind);
  if (entry === undefined) return refuse('offer', `No offer ${raw.kind}.`, { offer: raw.kind });
  const fields = entry.fields.safeParse(raw.fields);
  if (!fields.success) refuse('offer_fields', `The fields of the offer ${raw.kind} are wrong.`, { offer: raw.kind });
  if (entry.needsTarget === true && target === null) refuse('offer_target', `The offer ${raw.kind} needs a link with a target.`, { offer: raw.kind });
  return { kind: entry.name, fields: fields.data ?? {}, limit: raw.limit };
}

/** The goal prompt of a link, or 400. */
export function checkGoalPrompt(raw: unknown): LinkGoalPrompt | null {
  if (raw === null) return null;
  const parsed = goalPromptSchema.safeParse(raw);
  if (!parsed.success) refuse('goal_prompt', 'The goal prompt is wrong.');
  return parsed.data ?? null;
}
