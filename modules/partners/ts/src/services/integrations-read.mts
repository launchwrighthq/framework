// The read side of integrations: the rows of a partner with their links, goals, postbacks, tags
// and last delivery, as every caller may see them. A view never holds a credential, only whether
// one is set.
import type { Db } from '@launchwrighthq/db';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { deliveries, goals, integrationGoals, integrationLinks, integrations, type IntegrationRow, type IntegrationType, type PostbackParam, type PostbackRow, postbacks } from '../schema.mts';
import { type DeliveryOutcome, outcomeOf } from './deliveries-state.mts';
import { goalKind } from './facts-kinds.mts';
import { pixelKinds } from './integrations-rules.mts';
import { isPixelType, storedRows } from './pixels.mts';
import type { TagRef, TagService } from './tags.mts';

export interface PostbackView {
  id: string;
  integrationId: string;
  method: 'GET' | 'POST';
  url: string;
  allEvents: boolean;
  events: string[];
  params: PostbackParam[];
  active: boolean;
  createdAt: Date;
}

export interface IntegrationView {
  id: string;
  type: IntegrationType;
  name: string;
  allLinks: boolean;
  linkIds: string[];
  /** The numbers of the live goals that it reports, ascending. */
  goals: number[];
  tags: TagRef[];
  /** The vendor ids and the event map of a pixel type; empty for the others. */
  settings: Record<string, unknown>;
  credentialSet: boolean;
  postbacks: PostbackView[];
  /** The kinds that it sends: of its live postbacks, or of the rows of its map that are on. */
  sends: string[];
  active: boolean;
  lastDelivery: { at: Date; outcome: DeliveryOutcome } | null;
  createdAt: Date;
}

export const postbackView = (r: PostbackRow): PostbackView => ({
  id: r.id,
  integrationId: r.integrationId,
  method: r.method === 'GET' ? 'GET' : 'POST',
  url: r.url,
  allEvents: r.allEvents,
  events: r.events,
  params: r.params,
  active: r.active,
  createdAt: r.createdAt,
});

const grouped = <T,>(rows: readonly T[], key: (r: T) => string): Map<string, T[]> => {
  const out = new Map<string, T[]>();
  for (const r of rows) out.set(key(r), [...(out.get(key(r)) ?? []), r]);
  return out;
};

/** The live goal numbers of integrations by integration id, ascending. */
export async function goalsOfIntegrations(db: Db, ids: readonly string[]): Promise<Map<string, number[]>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ integrationId: integrationGoals.integrationId, number: goals.number })
    .from(integrationGoals)
    .innerJoin(goals, eq(goals.id, integrationGoals.goalId))
    .where(and(inArray(integrationGoals.integrationId, [...ids]), isNull(goals.removedAt)))
    .orderBy(asc(goals.number));
  return new Map([...grouped(rows, (r) => r.integrationId)].map(([k, v]) => [k, v.map((r) => r.number)]));
}

/** The kinds that a postback sends: all that the integration may send, or its own list. */
export function postbackSends(p: Pick<PostbackView, 'allEvents' | 'events' | 'active'>, every: readonly string[]): string[] {
  if (!p.active) return [];
  return p.allEvents ? [...every] : p.events.filter((e) => every.includes(e));
}

/** The views of integration rows, in the order of the rows. `every` gives the kinds that the partner may send, goals left out. */
export async function integrationViews(db: Db, rows: readonly IntegrationRow[], tags: TagService, every: readonly string[]): Promise<IntegrationView[]> {
  const ids = rows.map((r) => r.id);
  if (ids.length === 0) return [];
  const [linkRows, goalMap, postbackRows, tagMap, lastRows] = await Promise.all([
    db.select().from(integrationLinks).where(inArray(integrationLinks.integrationId, ids)),
    goalsOfIntegrations(db, ids),
    db.select().from(postbacks).where(and(inArray(postbacks.integrationId, ids), isNull(postbacks.removedAt))).orderBy(asc(postbacks.createdAt), asc(postbacks.id)),
    tags.ofRows('integrations', ids, db),
    db
      .selectDistinctOn([deliveries.integrationId], { integrationId: deliveries.integrationId, at: deliveries.createdAt, deliveredAt: deliveries.deliveredAt, deadAt: deliveries.deadAt, closedReason: deliveries.closedReason })
      .from(deliveries)
      .where(and(inArray(deliveries.integrationId, ids), eq(deliveries.test, false)))
      .orderBy(deliveries.integrationId, desc(deliveries.createdAt)),
  ]);
  const linksBy = grouped(linkRows, (r) => r.integrationId);
  const postbacksBy = grouped(postbackRows.map(postbackView), (r) => r.integrationId);
  return rows.map((r) => {
    const own = postbacksBy.get(r.id) ?? [];
    const numbers = goalMap.get(r.id) ?? [];
    const all = [...every, ...numbers.map(goalKind)];
    const last = lastRows.find((l) => l.integrationId === r.id);
    const sends = isPixelType(r.type) ? pixelKinds(storedRows(r.settings)) : r.type === 'test' ? all : [...new Set(own.flatMap((p) => postbackSends(p, all)))];
    return {
      id: r.id,
      type: r.type as IntegrationType,
      name: r.name,
      allLinks: r.allLinks,
      linkIds: r.allLinks ? [] : (linksBy.get(r.id) ?? []).map((l) => l.linkId),
      goals: numbers,
      tags: tagMap.get(r.id) ?? [],
      settings: isPixelType(r.type) ? r.settings : {},
      credentialSet: r.credential !== null,
      postbacks: own,
      sends,
      active: r.active,
      lastDelivery: last === undefined ? null : { at: last.at, outcome: outcomeOf(last) },
      createdAt: r.createdAt,
    };
  });
}

/** The live integration rows of a partner, the oldest first. */
export function liveIntegrations(db: Db, partnerId: string): Promise<IntegrationRow[]> {
  return db
    .select()
    .from(integrations)
    .where(and(eq(integrations.partnerId, partnerId), isNull(integrations.removedAt)))
    .orderBy(asc(integrations.createdAt), asc(integrations.id));
}
