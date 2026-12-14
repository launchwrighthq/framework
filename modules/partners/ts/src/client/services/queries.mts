// One typed query per app route of `partners`, on `fetch` with a base URL and no UI framework. Each
// call sends the cookies, repeats the CSRF cookie of `http` on a write, and checks the answer.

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
}

const PREFIX = '/v1/partners';
type Obj = Record<string, unknown>;

function cookieCsrf(): string | undefined {
  const doc = (globalThis as { document?: { cookie?: string } }).document;
  return /(?:^|;\s*)__Host-lw_csrf=([^;]+)/.exec(doc?.cookie ?? '')?.[1];
}

function bad(field: string, want: string): never {
  throw new PartnersClientError(0, 'partners.client.answer', `Answer field "${field}" is not ${want}`);
}

const text = (o: Obj, k: string): string => (typeof o[k] === 'string' ? (o[k] as string) : bad(k, 'a string'));
const textOrNull = (o: Obj, k: string): string | null => (o[k] === null ? null : text(o, k));
const role = (o: Obj): 'owner' | 'member' => (o.role === 'owner' || o.role === 'member' ? o.role : bad('role', 'owner or member'));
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
  const call = async <T,>(method: string, path: string, parse: (v: unknown) => T): Promise<T> => {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (method !== 'GET') {
      const csrf = (opts.csrf ?? cookieCsrf)();
      if (csrf !== undefined) headers['x-csrf-token'] = csrf;
    }
    const send = opts.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
    const url = `${opts.baseUrl ?? ''}${PREFIX}${path}`;
    let res: Response;
    try {
      res = await send(url, { method, headers, credentials: 'include' });
    } catch (cause) {
      throw new PartnersClientError(0, 'partners.client.network', `${method} ${url} failed before a response`, { cause });
    }
    if (!res.ok) throw await refusal(res, url);
    return parse(await res.json());
  };
  return {
    me: () => call('GET', '/me', parsePartnerMe),
    consoleLink: () => call('POST', '/console-link', parseConsoleLink),
  };
}
