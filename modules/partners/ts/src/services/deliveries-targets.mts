// Where one fact goes: the postbacks and the pixel or test integrations of the partner that cover
// the link of the fact and send its kind. The first payment of a user writes two facts,
// `user.paid_first` and `user.paid`. A receiver that gets the first one gets no delivery of the
// second, so one payment is one purchase event for each receiver.
import type { Db } from '@launchwrighthq/db';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { type FactRow, integrationLinks, type IntegrationRow, integrations, type PostbackRow, postbacks } from '../schema.mts';
import { isFirstPayment } from './deliveries-send.mts';
import { goalKind, goalNumberOf } from './facts-kinds.mts';
import { goalsOfIntegrations, postbackSends } from './integrations-read.mts';
import { firstPaymentRows, isPixelType, serverRow, storedRows } from './pixels.mts';

/** One delivery that a fact needs: the integration, and the postback or null for a pixel or test integration. */
export interface Target {
  integration: IntegrationRow;
  postbackId: string | null;
}

const FIRST_PAYMENT = 'user.paid_first';

/** The targets of one integration for a kind. `every` holds the kinds that the partner may send, goals left out. */
function targetsIn(integration: IntegrationRow, posts: readonly PostbackRow[], goals: readonly number[], every: readonly string[], fact: FactRow, first: boolean): Target[] {
  const goal = goalNumberOf(fact.kind);
  if (goal !== null && !goals.includes(goal)) return [];
  const sentFirst = first && every.includes(FIRST_PAYMENT);
  if (integration.type === 'postbacks') {
    const all = [...every, ...goals.map(goalKind)];
    return posts
      .filter((p) => p.integrationId === integration.id)
      .filter((p) => postbackSends(p, all).includes(fact.kind) && !(sentFirst && postbackSends(p, all).includes(FIRST_PAYMENT)))
      .map((p) => ({ integration, postbackId: p.id }));
  }
  if (integration.type === 'test') return sentFirst ? [] : [{ integration, postbackId: null }];
  if (!isPixelType(integration.type)) return [];
  const rows = sentFirst ? firstPaymentRows(integration.type, integration.settings) : storedRows(integration.settings);
  return serverRow(integration.type, rows, fact.kind) === null ? [] : [{ integration, postbackId: null }];
}

/** The active integrations and postbacks of the partner that cover the link of the fact and send its kind. */
export async function targetsOf(tx: Db, fact: FactRow, every: readonly string[]): Promise<Target[]> {
  const live = await tx
    .select()
    .from(integrations)
    .where(and(eq(integrations.tenantId, fact.tenantId), eq(integrations.partnerId, fact.partnerId), eq(integrations.active, true), isNull(integrations.removedAt)));
  if (live.length === 0) return [];
  const ids = live.map((i) => i.id);
  const [covered, goalSets, posts, first] = await Promise.all([
    fact.linkId === null ? [] : tx.select({ id: integrationLinks.integrationId }).from(integrationLinks).where(and(eq(integrationLinks.tenantId, fact.tenantId), inArray(integrationLinks.integrationId, ids), eq(integrationLinks.linkId, fact.linkId))),
    goalsOfIntegrations(tx, ids),
    tx.select().from(postbacks).where(and(eq(postbacks.tenantId, fact.tenantId), inArray(postbacks.integrationId, ids), eq(postbacks.active, true), isNull(postbacks.removedAt))),
    isFirstPayment(tx, fact),
  ]);
  return live.filter((i) => i.allLinks || covered.some((c) => c.id === i.id)).flatMap((i) => targetsIn(i, posts, goalSets.get(i.id) ?? [], every, fact, first));
}
