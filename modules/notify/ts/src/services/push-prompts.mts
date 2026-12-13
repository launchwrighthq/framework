// The outcome of the web push prompt per device: the client reports `asked` when the prompt
// shows and `granted` or `denied` when the browser answers.
import type { Db } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { pushPrompts } from '../schema.mts';

export const PROMPT_OUTCOMES = ['asked', 'granted', 'denied'] as const;
export type PromptOutcome = (typeof PROMPT_OUTCOMES)[number];

export interface PromptReport {
  tenantId: string;
  deviceId: string;
  /** The user of a session, or null for a visitor. */
  userId: string | null;
  visitorId: string | null;
  outcome: PromptOutcome;
  at: Date;
}

/**
 * Writes the outcome of one device. `asked` starts a new prompt: the answer time clears. An answer
 * keeps the time of its prompt. A user id that a visitor row lacks is filled in, never cleared.
 */
export async function recordPushPrompt(db: Db, r: PromptReport): Promise<void> {
  const answeredAt = r.outcome === 'asked' ? null : r.at;
  await db
    .insert(pushPrompts)
    .values({ tenantId: r.tenantId, deviceId: r.deviceId, userId: r.userId, visitorId: r.visitorId, outcome: r.outcome, askedAt: r.at, answeredAt })
    .onConflictDoUpdate({
      target: [pushPrompts.tenantId, pushPrompts.deviceId],
      set: {
        outcome: r.outcome,
        answeredAt,
        askedAt: r.outcome === 'asked' ? r.at : sql`${pushPrompts.askedAt}`,
        userId: sql`coalesce(excluded.user_id, ${pushPrompts.userId})`,
        visitorId: sql`coalesce(excluded.visitor_id, ${pushPrompts.visitorId})`,
        updatedAt: r.at,
      },
    });
}
