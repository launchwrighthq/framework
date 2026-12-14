// The checks of an integration write: the type, the name, the links, the goals, the pixel settings
// and the terms. Each refusal is an `HttpError` with a code that the wizard shows by its step.
import { randomBytes } from 'node:crypto';
import type { Db } from '@launchwrighthq/db';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { goals, INTEGRATION_TYPES, type IntegrationType, links, type PartnerRow } from '../schema.mts';
import { partnerError } from './errors.mts';
import { checkRows, kindsOn, type MapScope } from './event-map.mts';
import { goalNumberOf } from './facts-kinds.mts';
import { checkSettings, PAYMENT_KINDS, type PixelTypeDef, splitInput, storedRows } from './pixels.mts';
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

/** The scope of an event map: the fact kinds of the app that are not goals, the goals and the terms. */
export function mapScope(kinds: NamedRegistry<FactKind>, partner: PartnerRow, goalNumbers: readonly number[]): MapScope {
  return { kinds: kinds.list().map((k) => k.name).filter((k) => goalNumberOf(k) === null), goals: goalNumbers, allowed: (kind) => kindAllowed(partner, kind) };
}

/** The settings of a pixel type after a write: the vendor ids and the event map. */
export function pixelSettings(def: PixelTypeDef, input: Record<string, unknown> | undefined, current: Record<string, unknown> | null, scope: MapScope): Record<string, unknown> {
  const { ids, rows } = splitInput(input);
  const storedIds = current === null ? null : Object.fromEntries(Object.entries(current).filter(([k]) => k !== 'events'));
  const checked = checkSettings(def, ids, storedIds);
  const events = checkRows(def.rows, rows, current === null ? null : storedRows(current), scope);
  return { ...checked, events };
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

/** The kinds that a set of pixel rows sends from the server. */
export const pixelKinds = kindsOn;
