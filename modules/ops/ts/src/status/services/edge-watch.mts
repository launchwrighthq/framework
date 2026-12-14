// The Worker side of the two-way watch: the Worker checks `GET /health` of the status app each
// minute. After 3 failed minutes in a row it sends one message straight to the home chat, and one
// recovery message when the app answers again.
//
// Workers KV holds one record per failure run, `{ since, alerted }`. The count of failed minutes
// is the time since `since` in whole minutes, plus one, so a failed minute writes nothing. KV gets
// a write only when a run starts, when the alert goes out and when the app answers again: 3 writes
// per outage, none while the app answers.
import type { Logger } from '@launchwrighthq/kernel';
import type { ProviderFetch } from '@launchwrighthq/kernel/fetch';
import { answers } from './edge-http.mts';

/** The KV key of the failure run. */
export const WATCH_KEY = 'ops.status.edge.watch';
/** Failed minutes in a row before the Worker alerts. */
export const WATCH_MINUTES = 3;
const MINUTE_MS = 60_000;

/** The part of a Workers KV namespace binding that the watch uses. */
export interface WatchKv {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

interface WatchRecord {
  /** The planned time of the first failed minute, in ms. */
  since: number;
  alerted: boolean;
}

export interface WatchRun {
  fetch: ProviderFetch;
  kv: WatchKv;
  appUrl: string;
  /** The planned time of the cron run, in ms. */
  at: number;
  send(text: string): Promise<void>;
  log: Logger;
}

/** What one watch run did. */
export type WatchOutcome = 'up' | 'failing' | 'alerted' | 'down' | 'recovered';

function readRecord(raw: string | null, log: Logger): WatchRecord | null {
  if (raw === null) return null;
  try {
    const v = JSON.parse(raw) as Partial<WatchRecord>;
    if (typeof v.since === 'number' && typeof v.alerted === 'boolean') return { since: v.since, alerted: v.alerted };
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
  }
  // An unreadable record starts a new run. The log names the key, so the operator sees it.
  log.warn('ops.status.edge.watch.record', { key: WATCH_KEY });
  return null;
}

function minutes(since: number, at: number): number {
  return Math.round((at - since) / MINUTE_MS) + 1;
}

function hostOf(url: string): string {
  return new URL(url).host;
}

/** Runs one watch minute. A failed Telegram send leaves the record as it is, so the next minute tries again. */
export async function watchApp(run: WatchRun): Promise<WatchOutcome> {
  const healthy = await answers(run.fetch, `${run.appUrl}/health`);
  const record = readRecord(await run.kv.get(WATCH_KEY), run.log);
  if (healthy) {
    if (record === null) return 'up';
    if (record.alerted) {
      await run.send(`RESOLVED status app\nThe status app at ${hostOf(run.appUrl)} answers GET /health again after ${minutes(record.since, run.at) - 1} minutes.`);
    }
    await run.kv.delete(WATCH_KEY);
    return record.alerted ? 'recovered' : 'up';
  }
  if (record === null) {
    await run.kv.put(WATCH_KEY, JSON.stringify({ since: run.at, alerted: false } satisfies WatchRecord));
    return 'failing';
  }
  if (record.alerted) return 'down';
  const count = minutes(record.since, run.at);
  if (count < WATCH_MINUTES) return 'failing';
  await run.send(
    `CRITICAL status app\nThe status app at ${hostOf(run.appUrl)} has not answered GET /health for ${count} minutes in a row. The edge Worker sends this message, so the status app can be down.`,
  );
  await run.kv.put(WATCH_KEY, JSON.stringify({ since: record.since, alerted: true } satisfies WatchRecord));
  return 'alerted';
}
