// The auth events that audience turns into records: a new user and an attached visitor write the
// acquisition record, and an active day becomes the analytics event `auth.user.active`. With the
// queue outbox the listeners are outbox listeners, which retry a failure. Without it they are bus
// handlers inside the auth request, which log a failure and never fail the request.
import { analyticsEvents as ev, type Analytics } from '@launchwrighthq/analytics';
import { type UserActivePayload, userActive, type UserCreatedPayload, userCreated, type VisitorAttachedPayload, visitorAttached } from '@launchwrighthq/auth';
import { users } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { type App, type EventDef, messageOf } from '@launchwrighthq/kernel';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import type { AcquisitionService } from './acquisitions.mts';
import type { AudienceQueuePeer } from './peers.mts';
import { ACTIVE_EVENT } from './stat-sources.mts';

const DAY_MS = 86_400_000;

export interface ListenerDeps {
  db: Db;
  analytics: Analytics;
  acquisitions: AcquisitionService;
}

/** Tracks one `auth.user.active` event for the user and day of `p`, unless the day has one. */
export async function trackActiveDay(deps: Pick<ListenerDeps, 'db' | 'analytics'>, p: UserActivePayload): Promise<boolean> {
  const at = new Date(p.at);
  const from = new Date(Math.floor(at.getTime() / DAY_MS) * DAY_MS);
  const to = new Date(from.getTime() + DAY_MS);
  const [seen] = await deps.db
    .select({ n: sql<number>`1` })
    .from(ev)
    .where(and(eq(ev.tenantId, p.tenantId), eq(ev.actorId, p.userId), eq(ev.name, ACTIVE_EVENT), gte(ev.at, from), lt(ev.at, to)))
    .limit(1);
  if (seen !== undefined) return false;
  await deps.analytics.track(ACTIVE_EVENT, {}, { userId: p.userId, tenantId: p.tenantId }, at);
  return true;
}

type Handlers = Array<{ event: EventDef<unknown>; name: string; run(payload: unknown): Promise<unknown> }>;

function handlers(deps: ListenerDeps): Handlers {
  return [
    { event: userCreated, name: 'audience.user-created', run: (p) => deps.acquisitions.record((p as UserCreatedPayload).tenantId, (p as UserCreatedPayload).userId) },
    {
      event: visitorAttached,
      name: 'audience.visitor-attached',
      run: async (p) => {
        const { userId } = p as VisitorAttachedPayload;
        const [user] = await deps.db.select({ tenantId: users.tenantId }).from(users).where(eq(users.id, userId)).limit(1);
        return user === undefined ? undefined : deps.acquisitions.record(user.tenantId, userId);
      },
    },
    { event: userActive, name: 'audience.user-active', run: (p) => trackActiveDay(deps, p as UserActivePayload) },
  ] as Handlers;
}

/**
 * Listens to the auth events: on the outbox when the app has the queue outbox, else on the kernel
 * event bus. Gives the release of every listener.
 */
export function listenToAuth(app: App, deps: ListenerDeps, queue: AudienceQueuePeer | undefined): () => void {
  const offs: Array<() => void> = [];
  const box = queue !== undefined && app.has(queue.OUTBOX) ? app.get(queue.OUTBOX) : undefined;
  for (const h of handlers(deps)) {
    if (box !== undefined) {
      offs.push(box.on(h.event.name, async (env) => void (await h.run(env.payload)), { name: h.name }));
      continue;
    }
    offs.push(
      app.events.on(h.event, async (payload) => {
        try {
          await h.run(payload);
        } catch (cause) {
          app.log.error('audience.listener.failed', { listener: h.name, error: messageOf(cause) });
        }
      }),
    );
  }
  return () => {
    for (const off of offs) off();
  };
}
