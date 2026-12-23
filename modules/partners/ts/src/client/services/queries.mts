// One typed query per app route of `partners`, on `fetch` with a base URL and no UI framework. Each
// call sends the cookies, repeats the CSRF cookie of `http` on a write, and checks the answer.
import {
  LandingAnswerError,
  type LandingHold,
  type LandingOffer,
  type LandingPageAnswer,
  type LandingStepAnswer,
  type LandingStepKind,
  parseClaimedHold,
  parseLandingOffer,
  parseLandingPage,
  parseLandingStep,
} from './landing-page.mts';

/** A refusal of the server (`status` and its error code) or an answer of the wrong shape (`status` 0). */
export class PartnersClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'PartnersClientError';
  }
}

/** `GET /v1/partners/me`: whether the app shows its own "Partner dashboard" row. */
export interface PartnerMeAnswer {
  partnerConsole: boolean;
  role: 'owner' | 'member' | null;
  slug: string | null;
  name: string | null;
}

/** `POST /v1/partners/console-link`: a one-time link to the partner console. */
export interface ConsoleLinkAnswer {
  /** Null when the server has no partner console host. */
  url: string | null;
  expiresAt: string;
  slug: string;
  role: 'owner' | 'member';
}

/** One event that the browser fires on one pixel. The event id is the fact id, so the vendor matches the server event. */
export interface PendingPixelEvent {
  eventId: string;
  /** The Meta or TikTok event. */
  name?: string;
  /** Google: the Ads conversion `AW-<id>/<label>`. */
  sendTo?: string;
  /** Google: the GA4 event. */
  gaEvent?: string;
  value?: number;
  currency?: string;
  contentIds?: string[];
}

/** One pixel of the partner of the user. */
export interface PendingPixel {
  integrationId: string;
  type: 'meta' | 'tiktok' | 'google';
  /** Meta: `pixelId`. TikTok: `pixelCode`. Google: `tagId` and `measurementId`. */
  ids: Record<string, string | null>;
  /** The page call to fire once per page load, or null. */
  pageview: string | null;
  events: PendingPixelEvent[];
}

/** `GET /v1/partners/pixels`: the server gives each event once. */
export interface PendingPixelsAnswer {
  pixels: PendingPixel[];
}

/** `GET /v1/partners/prompt`: the goal prompt that the app shows now, or null. */
export interface GoalPromptAnswer {
  prompt: {
    ask: 'pwa' | 'email' | 'telegram';
    perDay: number;
    rank: number;
    linkId: string;
    gate: { counter: string; label: string; value: number; atLeast: number } | null;
  } | null;
}

export type PartnersFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface PartnersClientOptions {
  /** The origin of the API, for example `https://api.example.com`. Default: the page origin. */
  baseUrl?: string;
  fetch?: PartnersFetch;
  /** The CSRF token of a write. Default: the `__Host-lw_csrf` cookie of the page. */
  csrf?: () => string | undefined;
}

export interface PartnersClient {
  me(): Promise<PartnerMeAnswer>;
  /** A user of no active partner gets `PartnersClientError` with status 404. */
  consoleLink(): Promise<ConsoleLinkAnswer>;
  /** The browser pixels of the user, with the events that no earlier call gave. */
  pendingPixels(): Promise<PendingPixelsAnswer>;
  /** The goal prompt that is due for the user. */
  prompt(): Promise<GoalPromptAnswer>;
  /** The page of a landing slug. `click` and `lang` come from the address of the page. */
  landingPage(slug: string, opts?: { query?: string; click?: string; lang?: string }): Promise<LandingPageAnswer>;
  /** The page of a preview token of the console. */
  landingPreview(token: string, opts?: { lang?: string }): Promise<LandingPageAnswer>;
  /** One step of the page funnel. A step that the visitor sent before answers `recorded: false`. */
  landingStep(slug: string, step: { kind: LandingStepKind; landingId: string; variant: string; click?: string; language?: string }): Promise<LandingStepAnswer>;
  /** Holds the offer of the page for the visitor: the first call starts its deadline. */
  holdLandingOffer(slug: string): Promise<{ offer: LandingOffer }>;
  /** Claims a hold of the visitor. An ended offer gives `PartnersClientError` with status 410. */
  claimLandingOffer(hold: string): Promise<{ hold: LandingHold }>;
}

const PREFIX = '/v1/partners';
const LANDING = '/v1/landing';
type Obj = Record<string, unknown>;

/** The CSRF token of the page: the `__Host-lw_csrf` cookie. */
export function cookieCsrf(): string | undefined {
  const doc = (globalThis as { document?: { cookie?: string } }).document;
  return /(?:^|;\s*)__Host-lw_csrf=([^;]+)/.exec(doc?.cookie ?? '')?.[1];
}

function bad(field: string, want: string): never {
  throw new PartnersClientError(0, 'partners.client.answer', `Answer field "${field}" is not ${want}`);
}

const text = (o: Obj, k: string): string => (typeof o[k] === 'string' ? (o[k] as string) : bad(k, 'a string'));
const textOrNull = (o: Obj, k: string): string | null => (o[k] === null ? null : text(o, k));
const role = (o: Obj): 'owner' | 'member' => (o.role === 'owner' || o.role === 'member' ? o.role : bad('role', 'owner or member'));
const num = (o: Obj, k: string): number => (typeof o[k] === 'number' && Number.isFinite(o[k]) ? (o[k] as number) : bad(k, 'a number'));
const list = (o: Obj, k: string): unknown[] => (Array.isArray(o[k]) ? (o[k] as unknown[]) : bad(k, 'a list'));
const object = (v: unknown): Obj => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : bad('(root)', 'an object'));

export function parsePartnerMe(v: unknown): PartnerMeAnswer {
  const o = object(v);
  if (typeof o.partnerConsole !== 'boolean') bad('partnerConsole', 'a boolean');
  return { partnerConsole: o.partnerConsole, role: o.role === null ? null : role(o), slug: textOrNull(o, 'slug'), name: textOrNull(o, 'name') };
}

export function parseConsoleLink(v: unknown): ConsoleLinkAnswer {
  const o = object(v);
  return { url: textOrNull(o, 'url'), expiresAt: text(o, 'expiresAt'), slug: text(o, 'slug'), role: role(o) };
}

const PIXEL_TYPES = ['meta', 'tiktok', 'google'] as const;
const ASKS = ['pwa', 'email', 'telegram'] as const;

/** The optional fields of an event: absent stays absent, a present field of the wrong type is refused. */
function pixelEvent(v: unknown): PendingPixelEvent {
  const o = object(v);
  const out: PendingPixelEvent = { eventId: text(o, 'eventId') };
  for (const k of ['name', 'sendTo', 'gaEvent', 'currency'] as const) if (o[k] !== undefined) out[k] = text(o, k);
  if (o.value !== undefined) out.value = num(o, 'value');
  if (o.contentIds !== undefined) out.contentIds = list(o, 'contentIds').map((id) => (typeof id === 'string' ? id : bad('contentIds', 'a list of strings')));
  return out;
}

function pendingPixel(v: unknown): PendingPixel {
  const o = object(v);
  const type = PIXEL_TYPES.find((t) => t === o.type) ?? bad('type', 'meta, tiktok or google');
  const ids = object(o.ids);
  for (const [k, id] of Object.entries(ids)) if (id !== null && typeof id !== 'string') bad(`ids.${k}`, 'a string or null');
  return { integrationId: text(o, 'integrationId'), type, ids: ids as Record<string, string | null>, pageview: textOrNull(o, 'pageview'), events: list(o, 'events').map(pixelEvent) };
}

export function parsePendingPixels(v: unknown): PendingPixelsAnswer {
  return { pixels: list(object(v), 'pixels').map(pendingPixel) };
}

export function parseGoalPrompt(v: unknown): GoalPromptAnswer {
  const root = object(v);
  if (root.prompt === null) return { prompt: null };
  const o = object(root.prompt);
  const ask = ASKS.find((a) => a === o.ask) ?? bad('ask', 'pwa, email or telegram');
  const gate = o.gate === null ? null : object(o.gate);
  return {
    prompt: {
      ask,
      perDay: num(o, 'perDay'),
      rank: num(o, 'rank'),
      linkId: text(o, 'linkId'),
      gate: gate === null ? null : { counter: text(gate, 'counter'), label: text(gate, 'label'), value: num(gate, 'value'), atLeast: num(gate, 'atLeast') },
    },
  };
}

/** The error of a refused call: the code and message of the `error` body, else the status. */
async function refusal(res: Response, url: string): Promise<PartnersClientError> {
  const raw = await res.text();
  let error: { code?: unknown; message?: unknown } | undefined;
  try {
    error = (JSON.parse(raw) as { error?: { code?: unknown; message?: unknown } }).error;
  } catch (cause) {
    return new PartnersClientError(res.status, 'partners.client.http', `${url} answered ${res.status} with no JSON body`, { cause });
  }
  return new PartnersClientError(res.status, typeof error?.code === 'string' ? error.code : 'partners.client.http', typeof error?.message === 'string' ? error.message : `${url} answered ${res.status}`);
}

export function createPartnersClient(opts: PartnersClientOptions = {}): PartnersClient {
  const call = async <T,>(method: string, path: string, parse: (v: unknown) => T, body?: unknown): Promise<T> => {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (method !== 'GET') {
      const csrf = (opts.csrf ?? cookieCsrf)();
      if (csrf !== undefined) headers['x-csrf-token'] = csrf;
    }
    if (body !== undefined) headers['content-type'] = 'application/json';
    const send: PartnersFetch = opts.fetch ?? ((url, init) => fetch(url, init));
    const url = `${opts.baseUrl ?? ''}${path}`;
    let res: Response;
    try {
      res = await send(url, { method, headers, credentials: 'include', ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    } catch (cause) {
      throw new PartnersClientError(0, 'partners.client.network', `${method} ${url} failed before a response`, { cause });
    }
    if (!res.ok) throw await refusal(res, url);
    const json: unknown = await res.json();
    try {
      return parse(json);
    } catch (cause) {
      if (cause instanceof LandingAnswerError) throw new PartnersClientError(0, 'partners.client.answer', cause.message, { cause });
      throw cause;
    }
  };
  const query = (q: Record<string, string | undefined>): string => {
    const params = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => e[1] !== undefined)).toString();
    return params === '' ? '' : `?${params}`;
  };
  const slugPath = (slug: string): string => `${LANDING}/${encodeURIComponent(slug)}`;
  return {
    me: () => call('GET', `${PREFIX}/me`, parsePartnerMe),
    consoleLink: () => call('POST', `${PREFIX}/console-link`, parseConsoleLink),
    pendingPixels: () => call('GET', `${PREFIX}/pixels`, parsePendingPixels),
    prompt: () => call('GET', `${PREFIX}/prompt`, parseGoalPrompt),
    landingPage: (slug, o = {}) => call('GET', `${slugPath(slug)}${query({ query: o.query, click: o.click, lang: o.lang })}`, parseLandingPage),
    landingPreview: (token, o = {}) => call('GET', `${LANDING}/preview${query({ t: token, lang: o.lang })}`, parseLandingPage),
    landingStep: (slug, step) => call('POST', `${slugPath(slug)}/event`, parseLandingStep, step),
    holdLandingOffer: (slug) => call('POST', `${slugPath(slug)}/offer/hold`, parseLandingOffer, {}),
    claimLandingOffer: (hold) => call('POST', `${LANDING}/offer/claim`, parseClaimedHold, { hold }),
  };
}
