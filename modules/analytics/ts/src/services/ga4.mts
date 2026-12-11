// The server transport of GA4 (token `GA4`): checks, consent, the tags of the surface, the
// session join and the delivery of each Measurement Protocol request.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { ConsentState } from '../browser/services/consent.mts';
import type { Ga4DriverResult, Ga4Request, Ga4ValidationMessage } from '../drivers/ga4/contract.mts';
import { type Ga4Config, type Ga4Surface, GA4_DEFAULT_TAG, GA4_SURFACES, type Ga4Tag, ga4Tags } from '../ga4/config.mts';
import { checkGa4Params, type Ga4Event, type Ga4Registry, ga4Registry } from '../ga4/services/catalogue.mts';
import { CLIENT_ID_COOKIE, consentOf, cookieClientId, type CookieSource, gaClientId, requestCookie, type StreamSession, streamCookieName } from './ga4-cookies.mts';
import type { Ga4DriverManager } from './ga4-drivers.mts';
import { adConsent, type CheckedEvent, type TagBody, tagBodies, tagSession, userPropertiesOf } from './ga4-request.mts';
import { explicitVia, resolveVia } from './ga4-routing.mts';
import type { MpBody } from './ga4-wire.mts';

/** GA4 refuses an event older than 72 hours. */
export const GA4_MAX_AGE_MS = 72 * 3_600_000;

/** One event of a send. `at` absent: now. */
export interface Ga4SendEvent {
  name: string | Ga4Event;
  params?: Record<string, unknown>;
  at?: Date;
}

/**
 * What a send knows about the visitor. `origin: 'collect'` marks a send of the collect route for
 * the browser: each event must then route to the server (`via`).
 */
export interface Ga4SendContext {
  request?: CookieSource;
  clientId?: string;
  /** The opaque app user id that the browser sets with `setAnalyticsUser`. It goes raw. */
  userId?: string;
  userProperties?: Record<string, string | number | boolean>;
  surface?: Ga4Surface;
  /** Default: cookie `lw_consent` of the request, else `analytics.ga4.consentDefault`. */
  consent?: ConsentState;
  ip?: string;
  /** Default: the `user-agent` header of the request. */
  userAgent?: string;
  /** The session when no `_ga_<stream>` cookie has one: the cache session of server mode. */
  session?: StreamSession;
  /** The caller's transaction. With the queue, the send job goes in it. */
  tx?: Db;
  origin?: 'server' | 'collect';
}

/** The outcome of one request. */
export interface Ga4TagResult extends Ga4DriverResult {
  tag: string;
}

/** Why a send sent nothing: analytics is not granted, or no ga4 tag with an API secret takes the events. */
export type Ga4SkipReason = 'consent' | 'no_tag';

/** The outcome of a send. `skipped`: nothing went out, for that reason. */
export interface Ga4SendResult {
  ok: boolean;
  retry: boolean;
  status: number | null;
  skipped?: Ga4SkipReason;
  /** True when the queue job `analytics.ga4.send` carries the requests. */
  queued: boolean;
  results: Ga4TagResult[];
}

/** The payload of job `analytics.ga4.send`: the tag name and the body. The job reads the secret from config. */
export interface Ga4JobPayload {
  tag: string;
  body: MpBody;
}

export interface Ga4ServiceDeps {
  config: Ga4Config;
  drivers: Ga4DriverManager;
  now: () => number;
  /** Ask the validation endpoint before each send (`analytics.ga4.validate`). */
  validate: boolean;
  registry?: Ga4Registry;
  /** Queues one request (job `analytics.ga4.send`). Absent: the service sends at once. */
  dispatch?: (payload: Ga4JobPayload, tx: Db | undefined) => Promise<unknown>;
  /** Counts a skipped send (`analytics_ga4_skipped_total`). */
  onSkip?: (reason: Ga4SkipReason) => void;
}

/** Who asks for a check: a server send, the collect route for the page, or the validate command. */
type CheckOrigin = 'server' | 'collect' | 'validate';

function fail(code: string, message: string, context: Record<string, unknown>): LaunchwrightError {
  return new LaunchwrightError(code, message, { context });
}

/** The GA4 server transport. `send` sends one or more events of one visitor. */
export class Ga4Service {
  constructor(private readonly deps: Ga4ServiceDeps) {}

  get config(): Ga4Config {
    return this.deps.config;
  }

  /** The ga4 drivers. Tests read the `fake` driver here. */
  get drivers(): Ga4DriverManager {
    return this.deps.drivers;
  }

  /**
   * Runs the checks of `send` and sends nothing: the mode, each event, and with an analytics grant
   * the surface. Throws what `send` throws, so a caller can refuse a request before it writes state.
   */
  check(events: Ga4SendEvent | readonly Ga4SendEvent[], context: Ga4SendContext = {}): void {
    this.checkMode();
    this.checkAll(events, context.origin ?? 'server');
    if (this.consentOf(context).analytics === 'granted') this.targets(context);
  }

  async send(events: Ga4SendEvent | readonly Ga4SendEvent[], context: Ga4SendContext = {}): Promise<Ga4SendResult> {
    this.checkMode();
    const checked = this.checkAll(events, context.origin ?? 'server');
    const consent = this.consentOf(context);
    if (consent.analytics !== 'granted') return this.skip('consent');
    const bodies = tagBodies(this.targets(context), checked, this.visitor(context, consent), (t) => tagSession(t, context.request, context.session));
    if (bodies.length === 0) return this.skip('no_tag');
    if (this.deps.validate) await this.validateBodies(bodies);
    const dispatch = this.deps.dispatch;
    if (dispatch !== undefined) {
      for (const b of bodies) await dispatch({ tag: b.tag.name, body: b.body }, context.tx);
      return { ok: true, retry: false, status: null, queued: bodies.length > 0, results: [] };
    }
    const results = await Promise.all(bodies.map(async (b) => ({ tag: b.tag.name, ...(await this.deps.drivers.driver().send(this.request(b))) })));
    const failed = results.find((r) => !r.ok);
    return { ok: failed === undefined, retry: results.some((r) => !r.ok && r.retry), status: failed?.status ?? results.at(-1)?.status ?? null, queued: false, results };
  }

  /** Sends the body of one queued request to its tag. Throws `analytics.ga4.tag` when the config no longer has a sending tag of that name. */
  async deliver(payload: Ga4JobPayload): Promise<Ga4DriverResult> {
    const tag = this.sendingTags().find((t) => t.name === payload.tag);
    if (tag === undefined) throw fail('analytics.ga4.tag', `analytics.ga4 has no ga4 tag "${payload.tag}" with an apiSecret`, { tag: payload.tag });
    return this.deps.drivers.driver().send(this.request({ tag, body: payload.body }));
  }

  /**
   * Sends one event to the validation endpoint of every ga4 tag with an API secret, and gives the
   * messages of each tag. It sends nothing to the collect endpoint and ignores consent.
   */
  async validateEvent(event: Ga4SendEvent, context: Ga4SendContext = {}): Promise<Array<{ tag: string; messages: Ga4ValidationMessage[] }>> {
    const checked = this.checkAll(event, 'validate');
    const clientId = context.clientId ?? '1234567890.1234567890';
    const visitor = this.visitor({ ...context, clientId }, { analytics: 'granted', ads: 'granted' });
    const bodies = tagBodies(this.sendingTags(), checked, visitor, () => undefined);
    return Promise.all(bodies.map(async (b) => ({ tag: b.tag.name, messages: await this.deps.drivers.driver().validate(this.request(b)) })));
  }

  /** The ga4 tags with an API secret. The tag `default` takes the `apiSecret` of the driver config. */
  sendingTags(): Ga4Tag[] {
    const fallback = this.deps.drivers.defaultSecret();
    return ga4Tags(this.deps.config)
      .filter((t) => t.kind === 'ga4')
      .map((t) => (t.apiSecret === undefined && t.name === GA4_DEFAULT_TAG && fallback !== undefined ? { ...t, apiSecret: fallback } : t))
      .filter((t) => t.apiSecret !== undefined);
  }

  private checkMode(): void {
    const mode = this.deps.config.mode;
    if (mode === 'client') throw fail('analytics.ga4.via', 'analytics.ga4.mode is "client": the server sends no GA4 event. Set mode "hybrid" or "server".', { mode });
  }

  private consentOf(context: Ga4SendContext): ConsentState {
    const fallback = this.deps.config.consentDefault;
    return context.consent ?? consentOf(context.request) ?? { analytics: fallback, ads: fallback };
  }

  private skip(reason: Ga4SkipReason): Ga4SendResult {
    this.deps.onSkip?.(reason);
    return { ok: true, retry: false, status: null, skipped: reason, queued: false, results: [] };
  }

  private request(b: TagBody): Ga4Request {
    return { measurementId: b.tag.measurementId, apiSecret: b.tag.apiSecret as string, body: b.body };
  }

  private checkAll(events: Ga4SendEvent | readonly Ga4SendEvent[], origin: CheckOrigin): CheckedEvent[] {
    const list: readonly Ga4SendEvent[] = Array.isArray(events) ? events : [events as Ga4SendEvent];
    if (list.length === 0) throw fail('analytics.ga4.invalid', 'GA4 events: a send needs one event or more', { field: 'events' });
    return list.map((e) => this.checkEvent(e, origin));
  }

  private checkEvent(e: Ga4SendEvent, origin: CheckOrigin): CheckedEvent {
    const cfg = this.deps.config;
    const registry = this.deps.registry ?? ga4Registry;
    const name = typeof e.name === 'string' ? e.name : e.name.name;
    const def = typeof e.name === 'string' ? registry.get(name) : e.name;
    // An event with no `via` goes to the default transport of the mode: in `hybrid` mode the page
    // tag sends it, so a server send of it would count it twice.
    const via = origin === 'validate' ? explicitVia(cfg, name, def) : resolveVia(cfg, name, def);
    if (via === 'client' && origin !== 'validate') {
      throw fail('analytics.ga4.via', `GA4 event "${name}" has via "client": the page tag sends it, so the server does not. One event has one transport.`, { name, field: 'via' });
    }
    const params = checkGa4Params(def ?? name, e.params ?? {}, { strict: cfg.strict, registry });
    const now = this.deps.now();
    const atMs = e.at === undefined ? now : e.at.getTime();
    if (!Number.isFinite(atMs)) throw fail('analytics.ga4.invalid', `GA4 at: event "${name}" has an invalid date`, { name, field: 'at' });
    if (now - atMs > GA4_MAX_AGE_MS) {
      throw fail('analytics.ga4.too_old', `GA4 event "${name}" is ${Math.floor((now - atMs) / 3_600_000)} hours old; GA4 takes 72 hours at most`, { name, field: 'at' });
    }
    return { name, params, atMs };
  }

  private visitor(context: Ga4SendContext, consent: ConsentState) {
    return {
      clientId: this.clientIdOf(context),
      userId: context.userId,
      userProperties: userPropertiesOf(context.userProperties),
      consent: adConsent(consent),
      ip: context.ip,
      userAgent: context.userAgent ?? context.request?.headers.get('user-agent') ?? undefined,
    };
  }

  /** `context.clientId`, else the `_ga` cookie, else `lw_cid`. A made-up id would count a second user. */
  private clientIdOf(context: Ga4SendContext): string {
    const fromCookie = gaClientId(requestCookie(context.request, '_ga'));
    const id = context.clientId ?? fromCookie ?? cookieClientId(requestCookie(context.request, CLIENT_ID_COOKIE));
    if (id === undefined || id === '') {
      throw fail('analytics.ga4.client_id', 'GA4 needs a client id: pass context.clientId, or a request with the _ga or lw_cid cookie.', { field: 'client_id' });
    }
    return id;
  }

  /** The sending tags of the surface of the send. */
  private targets(context: Ga4SendContext): Ga4Tag[] {
    const tags = this.sendingTags();
    const surface = context.surface ?? this.surfaceOf(context.request);
    if (surface !== undefined) return tags.filter((t) => t.surfaces.includes(surface));
    const everywhere = ga4Tags(this.deps.config).every((t) => GA4_SURFACES.every((s) => t.surfaces.includes(s)));
    if (everywhere) return tags;
    throw fail('analytics.ga4.surface', 'GA4 cannot tell the surface of this send: pass context.surface ("web" or "mini"), or a request with the _ga_<stream> cookie of one surface.', { field: 'surface' });
  }

  /** The surface that the `_ga_<stream>` cookies of the request name, or undefined when they name none or both. */
  private surfaceOf(request: CookieSource | undefined): Ga4Surface | undefined {
    const tags = ga4Tags(this.deps.config).filter((t) => t.kind === 'ga4');
    const seen = tags.filter((t) => requestCookie(request, streamCookieName(t.measurementId)) !== undefined);
    if (seen.length === 0) return undefined;
    const common = GA4_SURFACES.filter((s) => seen.every((t) => t.surfaces.includes(s)));
    if (common.length === 1) return common[0];
    const names = (s: Ga4Surface) => tags.filter((t) => t.surfaces.includes(s)).map((t) => t.name).join(',');
    return common.length === 2 && names('web') === names('mini') ? 'web' : undefined;
  }

  private async validateBodies(bodies: readonly TagBody[]): Promise<void> {
    for (const b of bodies) {
      const messages = await this.deps.drivers.driver().validate(this.request(b));
      if (messages.length === 0) continue;
      const text = messages.map((m) => `${m.fieldPath}: ${m.description} (${m.validationCode})`).join('; ');
      throw fail('analytics.ga4.invalid', `GA4 validation of tag "${b.tag.name}": ${text}`, { tag: b.tag.name, field: messages[0]?.fieldPath ?? '', messages });
    }
  }
}
