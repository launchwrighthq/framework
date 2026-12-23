// The checks of an integration write: the type, the name, the links, the goals, the pixel settings
// and the terms. Each refusal is an `HttpError` with a code that the wizard shows by its step.
import { randomBytes } from 'node:crypto';
import type { Db } from '@launchwrighthq/db';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { type GoalRow, goals, integrations, INTEGRATION_TYPES, type IntegrationType, links, type PartnerRow, postbacks } from '../schema.mts';
import { partnerError } from './errors.mts';
import { checkRows, type MapScope } from './event-map.mts';
import { goalKind, goalNumberOf } from './facts-kinds.mts';
import { checkSettings, PAYMENT_KINDS, type PixelTypeDef, splitInput, storedRows } from './pixels.mts';
import type { IntegrationWriter } from './payment-writes.mts';
import type { FactKind } from './registries.mts';

export const INTEGRATION_NAME_MAX = 40;
/** The most live integrations of a partner without a cap of its own. */
export const INTEGRATIONS_MAX = 20;
/** The most live postbacks of one integration without a cap of the partner. */
export const POSTBACKS_MAX = 10;
/** The prefix of a postback signing secret. */
export const SIGNING_SECRET_PREFIX = 'lwpb_';
/** The longest credential of a pixel type. */
export const CREDENTIAL_MAX = 4096;

export const refuseIntegration = (status: number, code: string, message: string, context: Record<string, unknown> = {}): never => {
  throw partnerError(status, `partners.integration.${code}`, message, context);
};

/** A new postback signing secret: the prefix and 32 random bytes as base64url. Shown once. */
export const newSigningSecret = (): string => SIGNING_SECRET_PREFIX + randomBytes(32).toString('base64url');

/** The AAD that binds a sealed credential to its integration. */
export const credentialAad = (integrationId: string): string => `partners.integrations:${integrationId}`;

export function checkType(raw: string): IntegrationType {
  return (INTEGRATION_TYPES as readonly string[]).includes(raw) ? (raw as IntegrationType) : refuseIntegration(400, 'type', `No integration type ${raw}.`, { type: raw });
}

export function checkName(raw: string): string {
  const name = raw.trim();
  return name.length >= 1 && name.length <= INTEGRATION_NAME_MAX ? name : refuseIntegration(400, 'name', `An integration name has 1 to ${INTEGRATION_NAME_MAX} characters.`);
}

/**
 * True when the terms of the partner allow a kind. A goal of the partner always passes. Any other
 * kind must be in the fact kinds of the terms (null: every kind), and a payment kind also needs the
 * payments switch.
 */
export function kindAllowed(partner: Pick<PartnerRow, 'paymentsVisible' | 'factKinds'>, kind: string): boolean {
  if (goalNumberOf(kind) !== null) return true;
  if (PAYMENT_KINDS.includes(kind) && !partner.paymentsVisible) return false;
  return partner.factKinds === null || partner.factKinds.includes(kind);
}

/** The links of the partner that the ids name, or 400 for a foreign or unknown id. */
export async function checkLinks(db: Db, partnerId: string, ids: readonly string[]): Promise<string[]> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return [];
  const found = await db.select({ id: links.id }).from(links).where(and(eq(links.partnerId, partnerId), inArray(links.id, wanted)));
  const missing = wanted.find((id) => !found.some((f) => f.id === id));
  return missing === undefined ? wanted : refuseIntegration(400, 'link', `No link ${missing} of the partner.`, { linkId: missing });
}

/** The live goals that the numbers name, by number, or 400 for a number that is not a live goal. */
export async function checkGoals(db: Db, partnerId: string, numbers: readonly number[]): Promise<Map<number, string>> {
  const wanted = [...new Set(numbers)];
  if (wanted.length === 0) return new Map();
  const rows = await db
    .select({ id: goals.id, number: goals.number })
    .from(goals)
    .where(and(eq(goals.partnerId, partnerId), inArray(goals.number, wanted), isNull(goals.removedAt)));
  const out = new Map(rows.map((r) => [r.number, r.id]));
  const missing = wanted.find((n) => !out.has(n));
  return missing === undefined ? out : refuseIntegration(400, 'goal', `No live goal ${missing}.`, { number: missing });
}

/** The scope of an event map: the fact kinds of the app that are not goals, the goals, and what the terms and the writer allow. */
export function mapScope(kinds: NamedRegistry<FactKind>, partner: PartnerRow, goalNumbers: readonly number[], writer?: IntegrationWriter): MapScope {
  const allowed = (kind: string): boolean => kindAllowed(partner, kind) && (writer?.payments !== false || !PAYMENT_KINDS.includes(kind));
  return { kinds: kinds.list().map((k) => k.name).filter((k) => goalNumberOf(k) === null), goals: goalNumbers, allowed };
}

/** The settings of a pixel type after a write: the vendor ids and the event map. */
export function pixelSettings(def: PixelTypeDef, input: Record<string, unknown> | undefined, current: Record<string, unknown> | null, scope: MapScope): Record<string, unknown> {
  const { ids, rows } = splitInput(input);
  const storedIds = current === null ? null : Object.fromEntries(Object.entries(current).filter(([k]) => k !== 'events'));
  const checked = checkSettings(def, ids, storedIds);
  const events = checkRows(def.rows, rows, current === null ? null : storedRows(current), scope);
  return { ...checked, events };
}

/** The lock class of a Google Ads customer: two writes that name one customer take turns. */
const ADS_CUSTOMER_LOCK = 740_213;

/**
 * Refuses a Google Ads customer that a live integration of another partner holds, or 409. Every
 * partner sends through one service account of the app, so the vendor cannot tell them apart.
 */
export async function claimAdsCustomer(tx: Db, partnerId: string, settings: Record<string, unknown>): Promise<void> {
  const customerId = settings.customerId;
  if (typeof customerId !== 'string') return;
  await tx.execute(sql`select pg_advisory_xact_lock(${ADS_CUSTOMER_LOCK}::int, hashtext(${customerId}))`);
  const [held] = await tx
    .select({ id: integrations.id })
    .from(integrations)
    .where(and(ne(integrations.partnerId, partnerId), eq(integrations.type, 'google'), isNull(integrations.removedAt), eq(sql`${integrations.settings}->>'customerId'`, customerId)))
    .limit(1);
  if (held !== undefined) refuseIntegration(409, 'account_taken', 'Another partner sends to this Google Ads customer.', { customerId });
}

/** A credential of a write: a new value, null to clear it, or undefined to keep it. */
export function checkCredential(def: { credential: 'required' | 'optional' } | null, raw: string | null | undefined, opts: { held: boolean }): void {
  if (raw === undefined) {
    if (def?.credential === 'required' && !opts.held) refuseIntegration(400, 'credential', 'This type needs its access token.');
    return;
  }
  if (def === null) refuseIntegration(400, 'credential', 'This type takes no credential.');
  if (raw === null) {
    if (def?.credential === 'required') refuseIntegration(400, 'credential', 'This type needs its access token.');
    return;
  }
  if (raw.length < 1 || raw.length > CREDENTIAL_MAX || /[\r\n]/.test(raw)) refuseIntegration(400, 'credential', 'The access token is empty, too long or holds a line break.');
}

/** Takes the kind of a goal out of the list of each live postback of its partner. The number of a deleted goal can come back for another goal. */
export async function dropListedGoal(tx: Db, goal: Pick<GoalRow, 'tenantId' | 'partnerId' | 'number'>, at: Date): Promise<void> {
  const kind = goalKind(goal.number);
  await tx
    .update(postbacks)
    .set({ events: sql`${postbacks.events} - ${kind}::text`, updatedAt: at })
    .where(and(eq(postbacks.tenantId, goal.tenantId), eq(postbacks.partnerId, goal.partnerId), isNull(postbacks.removedAt), sql`${postbacks.events} @> ${JSON.stringify([kind])}::jsonb`));
}
