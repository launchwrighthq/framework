// The inbound side of the status app: the signed posts of the status Worker (uptime batches and
// alert mail) and the Alertmanager webhook. Each call checks its credential first, so a refused
// request stores nothing.
import type { Db } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, type Logger, z } from '@launchwrighthq/kernel';
import { safeEqual } from '@launchwrighthq/kernel/crypto';
import { dedupeInbound } from '@launchwrighthq/queue';
import type { OpsStatusConfig } from '../config.mts';
import { alertmanagerBodySchema, alertmanagerEvents } from './alertmanager.mts';
import type { RouteResult, StatusEventSink } from './event.mts';
import { mailEvent } from './mail-event.mts';
import { SilenceWatch, WATCHDOG_SILENCE } from './silence.mts';
import type { StatusUptime, UptimeTake } from './uptime.mts';
import { type VerifiedPost, webhooksPeer, type WebhooksPeer } from './webhooks-peer.mts';
import { mailPostSchema, uptimeBatchSchema } from './wire.mts';

/** Where a secret is: the key in the secrets store and the store driver. */
export type SecretRef = { secret: string; driver?: string | undefined };

export interface InboundDeps {
  config: OpsStatusConfig;
  db: Db;
  router: StatusEventSink;
  uptime: StatusUptime;
  clock: Clock;
  log: Logger;
  /** Reads a secret value from the secrets store. */
  secret(ref: SecretRef): Promise<string>;
  /** Default: the optional peer `@launchwrighthq/webhooks`. */
  webhooks?: () => Promise<WebhooksPeer>;
}

/** A post of the Worker that was seen before: the app did nothing. */
export interface Duplicate {
  duplicate: true;
}

/** What one Alertmanager notification did. */
export interface AlertmanagerTake {
  routed: RouteResult[];
  watchdogs: number;
}

/**
 * The codes of a refused request: `ops.status.inbound.off` (the route is not configured),
 * `ops.status.inbound.auth` (a bad signature or token) and `ops.status.inbound.body` (a body that
 * is not the expected JSON).
 */
const refuse = (what: 'off' | 'auth' | 'body', message: string, cause?: unknown): LaunchwrightError =>
  new LaunchwrightError(`ops.status.inbound.${what}`, message, { ...(cause === undefined ? {} : { cause }), context: { reason: what } });

function parse<T>(schema: z.ZodType<T>, text: string, what: string): T {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (cause) {
    throw refuse('body', `the ${what} body is not JSON`, cause);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw refuse('body', `the ${what} body is not valid: ${z.prettifyError(parsed.error)}`, parsed.error);
  return parsed.data;
}

/** The inbound calls of the status app. The routes give each a raw body and the headers. */
export class StatusInbound {
  constructor(private readonly deps: InboundDeps) {}

  /** `POST /ops/status/uptime`: a signed batch of the Worker. */
  async uptime(raw: Uint8Array, headers: Headers): Promise<UptimeTake | Duplicate> {
    const text = await this.signed(raw, headers, 'uptime');
    if (text === undefined) return { duplicate: true };
    return this.deps.uptime.take(parse(uptimeBatchSchema, text, 'uptime batch'));
  }

  /** `POST /ops/status/mail`: a signed alert mail of the Worker. */
  async mail(raw: Uint8Array, headers: Headers): Promise<RouteResult | Duplicate> {
    const text = await this.signed(raw, headers, 'mail');
    if (text === undefined) return { duplicate: true };
    return this.deps.router.route(mailEvent(parse(mailPostSchema, text, 'mail')));
  }

  /** `POST /ops/status/alertmanager`: one notification with a bearer token. */
  async alertmanager(raw: Uint8Array, headers: Headers): Promise<AlertmanagerTake> {
    const am = this.deps.config.alertmanager;
    if (am === undefined) throw refuse('off', 'opsStatus.alertmanager is not set, so the status app takes no Alertmanager webhook');
    const given = /^Bearer\s+(\S+)\s*$/i.exec(headers.get('authorization') ?? '')?.[1];
    if (given === undefined || !safeEqual(given, await this.deps.secret(am.token))) throw refuse('auth', 'the Alertmanager bearer token does not match');
    const body = parse(alertmanagerBodySchema, new TextDecoder().decode(raw), 'Alertmanager');
    const { events, watchdogs } = alertmanagerEvents(body);
    if (watchdogs > 0) await this.watchdog().beat();
    const routed = events.length === 0 ? [] : await this.deps.router.routeMany(events);
    return { routed, watchdogs };
  }

  /** The watch of the `Watchdog` alert. */
  watchdog(): SilenceWatch {
    const { db, router, clock, config } = this.deps;
    return new SilenceWatch({ db, router, clock, spec: WATCHDOG_SILENCE, silentMs: config.alertmanager?.watchdogMs ?? 0 });
  }

  /**
   * Checks the `Lw-Signature` with `opsStatus.edge.secret`, then records the signed `Lw-Delivery`
   * id. Gives the body text, or undefined for a delivery seen before.
   */
  private async signed(raw: Uint8Array, headers: Headers, what: 'uptime' | 'mail'): Promise<string | undefined> {
    const edge = this.deps.config.edge;
    if (edge === undefined) throw refuse('off', 'opsStatus.edge is not set, so the status app takes no post of the status Worker');
    const peer = await (this.deps.webhooks ?? webhooksPeer)();
    let verified: VerifiedPost;
    try {
      verified = peer.verifyInbound(raw, headers, peer.lwSignature(await this.deps.secret(edge.secret)), { now: this.deps.clock.now() });
    } catch (cause) {
      if (cause instanceof LaunchwrightError && cause.code.startsWith('webhooks.inbound.')) throw refuse('auth', `the ${what} post of the status Worker failed its signature check`, cause);
      throw cause;
    }
    const key = verified.dedupeKey;
    if (key === undefined) throw refuse('auth', `the ${what} post of the status Worker has no signed Lw-Delivery id`);
    if (!(await dedupeInbound(this.deps.db, `ops.status.${what}`, key))) {
      this.deps.log.info('ops.status.inbound.duplicate', { what, delivery: key });
      return undefined;
    }
    return verified.text();
  }
}
