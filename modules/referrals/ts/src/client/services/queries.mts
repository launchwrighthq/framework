// One typed query per app route of `referrals`, on `fetch` with a base URL and no UI framework.
// Each call sends the cookies, repeats the CSRF cookie of `http` on a write, and parses the answer.
import {
  parseCapture,
  parseClaimRewards,
  parseInvite,
  parseInviteCounters,
  parsePerson,
  parseRates,
  parseReferralsPage,
  parseRewards,
  parseTree,
  ReferralsClientError,
} from './parse.mts';
import type {
  CaptureAnswer,
  ClaimRewardsAnswer,
  InviteAnswer,
  InviteCountersAnswer,
  PersonAnswer,
  ReferralRates,
  ReferralsPage,
  ReferralTree,
  RewardsAnswer,
} from './types.mts';

/** The fetch that the client calls. The global fetch by default. */
export type ReferralsFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface ReferralsClientOptions {
  /** The origin of the API, for example `https://api.example.com`. Default: the page origin. */
  baseUrl?: string;
  fetch?: ReferralsFetch;
  /** The CSRF token of a write. Default: the `__Host-lw_csrf` cookie of the page. */
  csrf?: () => string | undefined;
}

/** A referral of an arrival, as `POST /v1/referrals/capture` takes it: `kind` names the capture adapter. */
export interface ArrivalInput {
  kind: string;
  [field: string]: string;
}

export interface ReferralsClient {
  invite(): Promise<InviteAnswer>;
  inviteOpened(): Promise<InviteCountersAnswer>;
  inviteShared(): Promise<InviteCountersAnswer>;
  /** The people of one level (default 1), or of every level for `all`. */
  referrals(query?: { depth?: number | 'all'; cursor?: string }): Promise<ReferralsPage>;
  /** The levels, and with `people` the people in columns. */
  tree(query?: { people?: boolean }): Promise<ReferralTree>;
  /** The rates in force. A guest can read them. */
  rates(): Promise<ReferralRates>;
  person(id: string, query?: { cursor?: string }): Promise<PersonAnswer>;
  rewards(query?: { cursor?: string }): Promise<RewardsAnswer>;
  /** `key` is a retry key, such as a UUID: a second call with the same key answers the first claim. */
  claimRewards(key: string): Promise<ClaimRewardsAnswer>;
  capture(arrival: ArrivalInput): Promise<CaptureAnswer>;
}

const PREFIX = '/v1/referrals';

function cookieCsrf(): string | undefined {
  const doc = (globalThis as { document?: { cookie?: string } }).document;
  return /(?:^|;\s*)__Host-lw_csrf=([^;]+)/.exec(doc?.cookie ?? '')?.[1];
}

function query(params: Record<string, string | number | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) q.set(k, String(v));
  const s = q.toString();
  return s === '' ? '' : `?${s}`;
}

/** The error of a refused call: the code and message of the `error` body, else the status. */
async function refusal(res: Response, url: string): Promise<ReferralsClientError> {
  const text = await res.text();
  let error: { code?: unknown; message?: unknown } | undefined;
  try {
    error = (JSON.parse(text) as { error?: { code?: unknown; message?: unknown } }).error;
  } catch (cause) {
    return new ReferralsClientError(res.status, 'referrals.client.http', `${url} answered ${res.status} with no JSON body`, { cause });
  }
  return new ReferralsClientError(res.status, typeof error?.code === 'string' ? error.code : 'referrals.client.http', typeof error?.message === 'string' ? error.message : `${url} answered ${res.status}`);
}

/** A client of the app routes of `referrals`. */
export function createReferralsClient(opts: ReferralsClientOptions = {}): ReferralsClient {
  const base = `${(opts.baseUrl ?? '').replace(/\/+$/, '')}${PREFIX}`;
  const send: ReferralsFetch = opts.fetch ?? ((url, init) => globalThis.fetch(url, init));
  const csrf = opts.csrf ?? cookieCsrf;

  async function call<T>(method: 'GET' | 'POST', path: string, parse: (v: unknown) => T, body?: unknown): Promise<T> {
    const url = `${base}${path}`;
    const headers: Record<string, string> = { accept: 'application/json' };
    if (method === 'POST') {
      headers['content-type'] = 'application/json';
      const token = csrf();
      if (token !== undefined) headers['x-csrf-token'] = token;
    }
    let res: Response;
    try {
      res = await send(url, { method, headers, credentials: 'include', ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}) });
    } catch (cause) {
      throw new ReferralsClientError(0, 'referrals.client.network', `${method} ${url} failed before a response`, { cause });
    }
    if (!res.ok) throw await refusal(res, url);
    return parse(await res.json());
  }

  return {
    invite: () => call('GET', '/invite', parseInvite),
    inviteOpened: () => call('POST', '/invite/opened', parseInviteCounters),
    inviteShared: () => call('POST', '/invite/shared', parseInviteCounters),
    referrals: (q = {}) => call('GET', query({ depth: q.depth, cursor: q.cursor }), parseReferralsPage),
    tree: (q = {}) => call('GET', `/tree${query({ people: q.people === true ? 1 : undefined })}`, parseTree),
    rates: () => call('GET', '/rates', parseRates),
    person: (id, q = {}) => call('GET', `/people/${encodeURIComponent(id)}${query({ cursor: q.cursor })}`, parsePerson),
    rewards: (q = {}) => call('GET', `/rewards${query({ cursor: q.cursor })}`, parseRewards),
    claimRewards: (key) => call('POST', '/rewards/claim', parseClaimRewards, { key }),
    capture: (arrival) => call('POST', '/capture', parseCapture, arrival),
  };
}
