// The Cloudflare Worker handlers of the edge app besides `fetch`: the cron trigger (`scheduled`)
// and the Email Routing handler (`email`). The app keeps them in a `Symbol.for` slot, so the build
// reads them from a bundle copy of the app module too.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { entries, type WorkersHandler } from '@launchwrighthq/http';
import type { Hono } from 'hono';

/** The `Symbol.for` key of the slot on the app that holds the handlers. */
export const WORKER_HANDLERS_KEY = 'launchwright.edge.workerHandlers';

/** The Worker env: the vars, the secrets and the bindings of the script. */
export type WorkerEnv = Record<string, unknown>;

/** The part of the Workers `ExecutionContext` that a handler may use. */
export interface WorkerContext {
  waitUntil(promise: Promise<unknown>): void;
}

/** The cron event of one run: the cron expression and the planned time in ms. */
export interface ScheduledEvent {
  readonly cron: string;
  readonly scheduledTime: number;
}

/** The mail that Email Routing gives the Worker. `raw` is the full message as received. */
export interface EmailMessage {
  readonly from: string;
  readonly to: string;
  readonly headers: Headers;
  readonly raw: ReadableStream<Uint8Array>;
  readonly rawSize: number;
  /** Refuses the mail with a permanent SMTP error. The sending server keeps it and reports it. */
  setReject(reason: string): void;
}

export type ScheduledHandler = (event: ScheduledEvent, env: WorkerEnv, ctx: WorkerContext) => Promise<void>;
export type EmailHandler = (message: EmailMessage, env: WorkerEnv, ctx: WorkerContext) => Promise<void>;

export interface WorkerHandlers {
  scheduled?: { handler: ScheduledHandler; crons: string[] };
  email?: EmailHandler;
}

/** What the deploy reads from the app: the cron expressions, and whether the app takes mail. */
export interface WorkerTriggers {
  crons: string[];
  email: boolean;
}

/** The edge app: a Hono app with the Worker handlers besides `fetch`. Each setter returns the app. */
export type EdgeApp = Hono & {
  /** The cron trigger. `crons` are 5-field cron expressions in UTC, for example `* * * * *`. */
  scheduled(handler: ScheduledHandler, opts: { crons: string[] }): EdgeApp;
  /** The Email Routing handler. It gets the raw message. */
  email(handler: EmailHandler): EdgeApp;
};

/** The default export of a Worker with the cron and Email Routing handlers. */
export interface WorkerModule extends WorkersHandler {
  scheduled?(event: ScheduledEvent, env?: WorkerEnv, ctx?: WorkerContext): Promise<void>;
  email?(message: EmailMessage, env?: WorkerEnv, ctx?: WorkerContext): Promise<void>;
}

const CRON = /^\S+( \S+){4}$/;
const noContext: WorkerContext = { waitUntil: () => undefined };
const slot = Symbol.for(WORKER_HANDLERS_KEY);

/** The handlers of `app`. An app without the slot has none. */
export function workerHandlers(app: unknown): WorkerHandlers {
  if (typeof app !== 'object' && typeof app !== 'function') return {};
  return ((app as Record<symbol, WorkerHandlers | undefined>)[slot] ?? {}) as WorkerHandlers;
}

/** The cron expressions of `app` and whether it has an email handler. */
export function workerTriggers(app: unknown): WorkerTriggers {
  const h = workerHandlers(app);
  return { crons: [...(h.scheduled?.crons ?? [])], email: h.email !== undefined };
}

function checkCrons(crons: readonly string[]): string[] {
  if (crons.length === 0) throw new LaunchwrightError('edge.app.cron', 'scheduled() needs at least one cron expression in crons');
  for (const cron of crons) {
    if (!CRON.test(cron.trim())) throw new LaunchwrightError('edge.app.cron', `"${cron}" is not a 5-field cron expression`, { context: { cron } });
  }
  return crons.map((c) => c.trim());
}

/** Adds the `scheduled` and `email` setters to a Hono app. Each one may run once. */
export function withWorkerHandlers(hono: Hono): EdgeApp {
  const handlers: WorkerHandlers = {};
  const app = hono as EdgeApp;
  Object.defineProperty(app, slot, { value: handlers, enumerable: false });
  app.scheduled = (handler, opts) => {
    if (handlers.scheduled !== undefined) throw new LaunchwrightError('edge.app.scheduled', 'scheduled() runs once per edge app');
    handlers.scheduled = { handler, crons: checkCrons(opts.crons) };
    return app;
  };
  app.email = (handler) => {
    if (handlers.email !== undefined) throw new LaunchwrightError('edge.app.email', 'email() runs once per edge app');
    handlers.email = handler;
    return app;
  };
  return app;
}

/** The default export of a Worker: `fetch` of `entries.workers`, and `scheduled` and `email` when the app has them. */
export function workersEntry(app: Hono): WorkerModule {
  const h = workerHandlers(app);
  const out: WorkerModule = { ...entries.workers(app) };
  const scheduled = h.scheduled;
  if (scheduled !== undefined) out.scheduled = (event, env = {}, ctx = noContext) => scheduled.handler(event, env, ctx);
  const email = h.email;
  if (email !== undefined) out.email = (message, env = {}, ctx = noContext) => email(message, env, ctx);
  return out;
}


/** Throws `edge.build.handlers` when `app` has a Worker handler that `target` cannot run. */
export function refuseWorkerHandlers(app: unknown, target: string): void {
  const t = workerTriggers(app);
  const parts = [...(t.crons.length > 0 ? ['scheduled'] : []), ...(t.email ? ['email'] : [])];
  if (parts.length === 0) return;
  throw new LaunchwrightError('edge.build.handlers', `The ${target} target has no ${parts.join(' or ')} handler. Only the workers target (Cloudflare) runs them; build for workers or remove them.`, {
    context: { target, parts },
  });
}
