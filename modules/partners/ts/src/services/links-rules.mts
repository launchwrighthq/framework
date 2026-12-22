// The checks of a link write: the name, the parameters, the goal prompt, the target and the offer.
// Each refusal is a 400 with a code that the link dialog shows by its field.
import { asTenant, type Db } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { eq } from 'drizzle-orm';
import { type LinkGoalPrompt, type LinkOffer, type LinkParam, type LinkTarget, type PartnerRow, partners } from '../schema.mts';
import { partnerError } from './errors.mts';
import type { ContentTarget, OfferKind } from './registries.mts';

export const LINK_NAME_MAX = 40;

/** The names that every link offers: the click id, the five UTM names and two sub ids. */
export const SYSTEM_LINK_PARAMS = ['click_id', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'sub1', 'sub2'] as const;

/** The query names that the web capture adapter of `referrals` reads itself. */
export const RESERVED_LINK_PARAMS: readonly string[] = ['ref', 'c'];

/** Rows beyond the system names: a custom name, or a second source of a system name. */
export const CUSTOM_LINK_PARAMS_MAX = 5;
export const LINK_PARAMS_MAX = SYSTEM_LINK_PARAMS.length + CUSTOM_LINK_PARAMS_MAX;

/** 1 to 24 of `A-Z a-z 0-9 _`, never led by `_` and never with `__`, which ends a group of a start payload. */
const PARAM_NAME = /^(?!_)(?!.*__)[A-Za-z0-9_]{1,24}$/;

/** The parameters of a new link: the click id, not required. */
export const DEFAULT_LINK_PARAMS: readonly LinkParam[] = [{ name: 'click_id', enabled: true, required: false }];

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

const isSlot = (name: string): boolean => (SYSTEM_LINK_PARAMS as readonly string[]).includes(name);

/** The first fault of one row: a bad name, a reserved name, or a custom name that reads another custom name. */
function rowFault(p: LinkParam): string | null {
  for (const name of [p.name, p.from].filter((n): n is string => n !== undefined)) {
    if (!PARAM_NAME.test(name)) return 'param_name';
    if (RESERVED_LINK_PARAMS.includes(name)) return 'param_reserved';
  }
  if (p.from === undefined || p.from === p.name) return null;
  if (isSlot(p.from)) return 'param_source_ours';
  return isSlot(p.name) ? null : 'param_source_custom';
}

/** The parameters of a link, or 400. A name read twice, or more rows than the cap, is refused. */
export function checkParams(params: readonly LinkParam[]): LinkParam[] {
  if (params.length > LINK_PARAMS_MAX) refuse('params_max', `A link passes ${LINK_PARAMS_MAX} parameters at most.`);
  const seen = new Set<string>();
  for (const p of params) {
    const fault = rowFault(p);
    if (fault !== null) refuse(fault, `The parameter ${p.name} cannot be used.`, { param: p.name });
    const source = p.from ?? p.name;
    if (seen.has(source)) refuse('param_duplicate', `The parameter ${source} is read twice.`, { param: source });
    seen.add(source);
  }
  const slots = new Set(params.filter((p) => isSlot(p.name)).map((p) => p.name)).size;
  if (params.length - slots > CUSTOM_LINK_PARAMS_MAX) refuse('params_max', `A link has ${CUSTOM_LINK_PARAMS_MAX} custom parameters at most.`);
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

/** Open in Telegram needs a target: the main page opens where it is. */
export function checkOpensTelegram({ opens, target }: { opens: boolean; target: LinkTarget | null }): boolean {
  if (opens && target === null) refuse('opens_telegram', 'Only a link with a target opens in Telegram.');
  return opens;
}
