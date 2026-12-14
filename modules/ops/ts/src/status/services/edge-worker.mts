// The status Worker: one Cloudflare Worker with a cron every minute (uptime batch and the watch of
// the status app) and the Email Routing handler (alert mail). Every setting comes from the Worker
// env, which `lw ops status edge deploy` writes.
import { createEdgeApp, type EdgeApp, type WorkerEnv } from '@launchwrighthq/edge/app';
import type { Sizing } from '@launchwrighthq/http';
import { type Clock, jsonLogger, LaunchwrightError, type Logger, systemClock, z } from '@launchwrighthq/kernel';
import type { ProviderFetch } from '@launchwrighthq/kernel/fetch';
import { sendToChat } from './edge-http.mts';
import { relayMail } from './edge-mail.mts';
import { edgeTargetSchema, postUptime } from './edge-uptime.mts';
import { type WatchKv, watchApp } from './edge-watch.mts';

/** The cron of the Worker: every minute. */
export const STATUS_EDGE_CRONS = ['* * * * *'];
/** The Worker env keys. The deploy sets the vars, the secrets and the KV binding under these names. */
export const STATUS_EDGE_ENV = {
  appUrl: 'STATUS_APP_URL',
  targets: 'STATUS_TARGETS',
  secret: 'STATUS_EDGE_SECRET',
  botToken: 'STATUS_BOT_TOKEN',
  chatId: 'STATUS_HOME_CHAT_ID',
  kv: 'STATUS_KV',
} as const;

/** A Worker isolate has no host to read: one runner, and the 128 MiB memory limit of Workers. */
const WORKER_SIZING: Sizing = { source: 'host', cpus: 1, memoryBytes: 128 * 1024 * 1024, workers: 1, heapMb: undefined, maxInFlight: 64 };

const kvSchema = z.custom<WatchKv>((v) => typeof v === 'object' && v !== null && ['get', 'put', 'delete'].every((m) => typeof (v as Record<string, unknown>)[m] === 'function'));

const envSchema = z.object({
  STATUS_APP_URL: z.url({ protocol: /^https?$/ }).transform((u) => u.replace(/\/+$/, '')),
  STATUS_TARGETS: z.string().default('[]'),
  STATUS_EDGE_SECRET: z.string().min(16),
  STATUS_BOT_TOKEN: z.string().min(1),
  STATUS_HOME_CHAT_ID: z.string().min(1),
  STATUS_KV: kvSchema,
});

export interface StatusWorkerEnv {
  appUrl: string;
  targets: z.infer<typeof edgeTargetSchema>[];
  secret: string;
  botToken: string;
  chatId: string;
  kv: WatchKv;
}

/** Reads the Worker env. Throws `ops.status.edge.env` that names each bad key, never a value. */
export function readWorkerEnv(env: WorkerEnv): StatusWorkerEnv {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const keys = [...new Set(parsed.error.issues.map((i) => String(i.path[0] ?? '(env)')))];
    throw new LaunchwrightError('ops.status.edge.env', `The status Worker env is missing or has a bad value for: ${keys.join(', ')}. Deploy it with lw ops status edge deploy.`, { context: { keys } });
  }
  let targets: unknown;
  try {
    targets = JSON.parse(parsed.data.STATUS_TARGETS);
  } catch (cause) {
    throw new LaunchwrightError('ops.status.edge.env', 'STATUS_TARGETS of the status Worker is not JSON', { cause, context: { keys: ['STATUS_TARGETS'] } });
  }
  const list = z.array(edgeTargetSchema).safeParse(targets);
  if (!list.success) throw new LaunchwrightError('ops.status.edge.env', `STATUS_TARGETS of the status Worker is not a target list: ${list.error.message}`, { cause: list.error, context: { keys: ['STATUS_TARGETS'] } });
  const d = parsed.data;
  return { appUrl: d.STATUS_APP_URL, targets: list.data, secret: d.STATUS_EDGE_SECRET, botToken: d.STATUS_BOT_TOKEN, chatId: d.STATUS_HOME_CHAT_ID, kv: d.STATUS_KV };
}

export interface StatusWorkerDeps {
  /** Default: the runtime fetch. */
  fetch?: ProviderFetch;
  clock?: Clock;
  logger?: Logger;
}

/** One cron minute: the uptime batch and the watch run side by side. A failed part fails the run after both end. */
async function runMinute(env: StatusWorkerEnv, at: number, deps: Required<StatusWorkerDeps>): Promise<void> {
  const send = (text: string): Promise<void> => sendToChat({ fetch: deps.fetch, botToken: env.botToken, chatId: env.chatId }, text);
  const [uptime, watch] = await Promise.allSettled([
    postUptime({ fetch: deps.fetch, clock: deps.clock, appUrl: env.appUrl, secret: env.secret, targets: env.targets, at }),
    watchApp({ fetch: deps.fetch, kv: env.kv, appUrl: env.appUrl, at, send, log: deps.logger }),
  ]);
  if (uptime.status === 'fulfilled' && (uptime.value.status < 200 || uptime.value.status >= 300)) deps.logger.warn('ops.status.edge.uptime', { status: uptime.value.status });
  const failed = [uptime, watch].flatMap((r) => (r.status === 'rejected' ? [r.reason as unknown] : []));
  if (failed.length > 0) throw new LaunchwrightError('ops.status.edge.minute', `${failed.length} part(s) of the status Worker minute failed`, { cause: failed.length === 1 ? failed[0] : new AggregateError(failed) });
}

/** The status Worker app. `lw ops status edge build` bundles the default export of `edge-entry.mts`, which calls this. */
export function createStatusWorker(deps: StatusWorkerDeps = {}): EdgeApp {
  const logger = deps.logger ?? jsonLogger({ write: (line) => console.log(line), bindings: { worker: 'status' } });
  const all: Required<StatusWorkerDeps> = { fetch: deps.fetch ?? ((url, init) => fetch(url, init)), clock: deps.clock ?? systemClock, logger };
  return createEdgeApp({ origin: async () => new Response('Not Found', { status: 404 }), logger, sizing: WORKER_SIZING })
    .scheduled(async (event, env) => runMinute(readWorkerEnv(env), event.scheduledTime, all), { crons: STATUS_EDGE_CRONS })
    .email(async (message, env) => {
      const e = readWorkerEnv(env);
      const send = (text: string): Promise<void> => sendToChat({ fetch: all.fetch, botToken: e.botToken, chatId: e.chatId }, text);
      await relayMail(message, { fetch: all.fetch, clock: all.clock, appUrl: e.appUrl, secret: e.secret, send, log: logger });
    });
}
