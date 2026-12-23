// The writes that can send payment kinds out: a postback that lists one or sends all events, and an
// event map row of a pixel. A goal on payments counts as one, because who met it tells who paid. A
// writer without `payments.read` cannot start one or point it elsewhere. A route that someone else set stays while the writer changes other fields.
import { stableJson } from '@launchwrighthq/api';
import type { PostbackRow } from '../schema.mts';
import { partnerError } from './errors.mts';
import { type MapRow, whereOf } from './event-map.mts';
import { goalKind } from './facts-kinds.mts';
import { PAYMENT_KINDS, splitInput, storedRows } from './pixels.mts';

/** What the writer of an integration may see. Absent on a call: the app itself writes. */
export interface IntegrationWriter {
  /** The writer holds `payments.read`, or is an operator. The payments switch has its own check in the terms. */
  payments: boolean;
  /** The fact kinds of the goals on payments that the writer may not see. */
  goals?: ReadonlySet<string>;
}

const seesAll = (w: IntegrationWriter | undefined): w is undefined => w === undefined || (w.payments && (w.goals?.size ?? 0) === 0);

/** True for a payment kind or a goal on payments that the writer may not send. */
export const withheldFrom = (writer: IntegrationWriter, kind: string): boolean => (!writer.payments && PAYMENT_KINDS.includes(kind)) || writer.goals?.has(kind) === true;

/** Refuses a send of payment kinds by a writer without `payments.read`. */
export const refusePayments = (part: 'integration' | 'postback'): never => {
  throw partnerError(403, `partners.${part}.payment_kinds`, 'Sending payment events needs the permission payments.read.', { needs: 'payments.read' });
};

type PostbackRoute = Pick<PostbackRow, 'method' | 'url' | 'allEvents' | 'events' | 'params' | 'active'>;

/** True when the postback sends a kind that the writer may not send. All events count as one for a writer without payments. */
export const sendsWithheld = (p: Pick<PostbackRow, 'allEvents' | 'events'>, writer: IntegrationWriter): boolean => (p.allEvents && !writer.payments) || p.events.some((k) => withheldFrom(writer, k));

/** Refuses a goal set that adds a goal on payments that the writer may not send. */
export function guardGoals(before: readonly number[], after: readonly number[], writer: IntegrationWriter | undefined): void {
  if (seesAll(writer)) return;
  if (after.some((n) => !before.includes(n) && withheldFrom(writer, goalKind(n)))) refusePayments('integration');
}

/** The payment kinds, the address and the table of a postback, as one text. */
const routeOf = (p: PostbackRoute, writer: IntegrationWriter): string => stableJson([p.method, p.url, p.params, p.allEvents, p.events.filter((k) => withheldFrom(writer, k)).sort()]);

/** Refuses a postback write that starts to send payment kinds, or changes how a sent one leaves. `before` is null for a new postback. */
export function guardPostback(before: PostbackRoute | null, after: PostbackRoute, writer: IntegrationWriter | undefined): void {
  if (seesAll(writer) || !sendsWithheld(after, writer)) return;
  const kept = before !== null && routeOf(before, writer) === routeOf(after, writer) && (before.active || !after.active);
  if (!kept) refusePayments('postback');
}

const withheldRows = (settings: Record<string, unknown> | null, writer: IntegrationWriter): MapRow[] => storedRows(settings ?? {}).filter((r) => r.on && withheldFrom(writer, r.key));
const rowText = (r: MapRow): string => stableJson({ ...r, where: whereOf(r) });

/** Refuses event map rows that turn a payment kind on. */
export function guardMapInput(before: Record<string, unknown> | null, input: Record<string, unknown> | undefined, writer: IntegrationWriter | undefined): void {
  if (seesAll(writer)) return;
  const held = new Set(withheldRows(before, writer).map((r) => r.key));
  if ((splitInput(input).rows ?? []).some((r) => r.on && withheldFrom(writer, r.key) && !held.has(r.key))) refusePayments('integration');
}

export interface PixelRoute {
  settings: Record<string, unknown>;
  active: boolean;
}

/** Refuses a pixel change that points the payment rows at another account, changes a row, or turns the integration on again. */
export function guardPixel(before: PixelRoute, after: PixelRoute, change: { credential: boolean }, writer: IntegrationWriter | undefined): void {
  if (seesAll(writer)) return;
  const sent = withheldRows(after.settings, writer);
  if (sent.length === 0) return;
  const held = new Set(withheldRows(before.settings, writer).map(rowText));
  const ids = (s: Record<string, unknown>): string => stableJson(splitInput(s).ids ?? {});
  const kept = !change.credential && ids(before.settings) === ids(after.settings) && sent.every((r) => held.has(rowText(r))) && (before.active || !after.active);
  if (!kept) refusePayments('integration');
}
