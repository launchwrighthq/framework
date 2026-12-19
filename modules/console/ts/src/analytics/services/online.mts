// The figures of the console Realtime page from the presence rosters of the `analytics` module: the
// distinct users of the last 30 and 5 minutes, and the users of each minute. The rosters live in the
// shared cache, so every replica gives the same figures.

/** The minutes of the window. Config `analytics.presence.historyMs` keeps 30 minutes by default. */
export const ONLINE_MINUTES = 30;
const RECENT_MINUTES = 5;
const MINUTE_MS = 60_000;

export interface OnlineFigures {
  last30: number;
  last5: number;
  /** Oldest first. The last entry is the minute in progress. */
  minutes: Array<{ at: string; users: number }>;
}

/** The start of each minute of the window in Unix ms, oldest first. */
export function windowMinutes(now: number): number[] {
  const current = now - (now % MINUTE_MS);
  return Array.from({ length: ONLINE_MINUTES }, (_, i) => current - (ONLINE_MINUTES - 1 - i) * MINUTE_MS);
}

/**
 * Counts the users of each minute from the roster slots. A user online now counts in the minute in
 * progress too, because a beat with a long TTL keeps a user online past the slot of the beat.
 */
export function onlineFigures(slots: ReadonlyArray<{ start: Date; actorIds: readonly string[] }>, onlineIds: readonly string[], now: number): OnlineFigures {
  const starts = windowMinutes(now);
  const perMinute = new Map(starts.map((m) => [m, new Set<string>()]));
  for (const slot of slots) {
    const at = slot.start.getTime();
    const bucket = perMinute.get(at - (at % MINUTE_MS));
    if (bucket !== undefined) for (const id of slot.actorIds) bucket.add(id);
  }
  const current = perMinute.get(starts.at(-1) as number) as Set<string>;
  for (const id of onlineIds) current.add(id);
  const distinct = (minutes: readonly number[]): number => new Set(minutes.flatMap((m) => [...(perMinute.get(m) ?? [])])).size;
  return {
    last30: distinct(starts),
    last5: distinct(starts.slice(-RECENT_MINUTES)),
    minutes: starts.map((m) => ({ at: new Date(m).toISOString(), users: perMinute.get(m)?.size ?? 0 })),
  };
}
