// A fetch fake for the referrals client: it answers each `METHOD path` from a table and records
// each call. Sample answers of every route, in the wire shapes of the server.
import type { ClaimRewardsAnswer, InviteAnswer, PersonAnswer, ReferralPerson, ReferralRates, ReferralsPage, ReferralTree, RewardLine, RewardsAnswer, RewardTotal } from '../../src/client/index.mts';
import type { ReferralsFetch } from '../../src/client/index.mts';

export interface FetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

export interface FakeFetch {
  fetch: ReferralsFetch;
  calls: FetchCall[];
}

/** A fetch that answers `routes[METHOD path-with-query]` with status 200, or `{ status, body }`. A missing route answers 404. */
export function fakeFetch(routes: Record<string, unknown | { status: number; body: unknown }>): FakeFetch {
  const calls: FetchCall[] = [];
  const fetch: ReferralsFetch = async (url, init) => {
    const u = new URL(url);
    const method = init.method ?? 'GET';
    calls.push({ url, method, headers: { ...(init.headers as Record<string, string>) }, body: init.body === undefined ? undefined : JSON.parse(String(init.body)) });
    const found = routes[`${method} ${u.pathname}${u.search}`];
    if (found === undefined) return Response.json({ error: { code: 'http.not_found', message: 'Not found' } }, { status: 404 });
    const answer = typeof found === 'object' && found !== null && 'status' in found ? (found as { status: number; body: unknown }) : { status: 200, body: found };
    return Response.json(answer.body, { status: answer.status });
  };
  return { fetch, calls };
}

export const PERSON: ReferralPerson = { id: '00000000-0000-4000-8000-000000000001', parentId: null, depth: 1, pending: false, name: 'Ada', photoUrl: 'https://cdn.example.com/ada.jpg', joinedAt: '2026-12-01T10:00:00.000Z', earned: { money: 70 }, valueMinor: 70 };

export const LINE: RewardLine = {
  id: '00000000-0000-4000-8000-0000000000a1',
  kind: 'money',
  amount: 70,
  valueMinor: 70,
  currency: 'USD',
  baseAmount: 700,
  depth: 1,
  sourceKind: 'payment',
  personId: PERSON.id,
  name: PERSON.name,
  createdAt: '2026-12-02T10:00:00.000Z',
  cancelled: false,
  held: false,
};

export const TOTAL: RewardTotal = { kind: 'coins', unit: 'coin', scale: 3, earned: 2500, claimed: 0, cancelled: 0, held: 0, toClaim: 2500, display: '2.5 coins', claimable: true, payable: 2000 };

export const INVITE: InviteAnswer = { token: 'r_abcDEF1234', share: { web: 'https://app.example.com/?ref=r_abcDEF1234', telegram: null, bot: null }, offer: null, joined: 1, waiting: 2, opened: 3, shared: 4 };
export const PAGE_ONE: ReferralsPage = { depth: 1, people: [PERSON], total: 21, currency: 'USD', cursor: 'c1' };
export const PAGE_TWO: ReferralsPage = { depth: 1, people: [{ ...PERSON, id: '00000000-0000-4000-8000-000000000002' }], total: 21, currency: 'USD', cursor: null };
export const TREE: ReferralTree = { levels: [{ depth: 1, rate: 1000, people: 1, pending: 0, earned: { money: 70 } }] };
export const TREE_PEOPLE: ReferralTree = { ...TREE, people: { ids: [PERSON.id], parent: [-1], depth: [1], pending: [false], name: ['Ada'], valueMinor: [70], currency: 'USD', truncated: false } };
export const RATES: ReferralRates = { rates: [1000, 500] };
export const PERSON_ANSWER: PersonAnswer = { person: PERSON, history: [LINE], currency: 'USD', cursor: null };
export const REWARDS: RewardsAnswer = { totals: [TOTAL], valueMinor: 70, currency: 'USD', history: [LINE], cursor: null };
export const CLAIMED: ClaimRewardsAnswer = { created: true, paid: { coins: 2000 }, totals: [{ ...TOTAL, claimed: 2000, toClaim: 500, payable: 0, display: '0.5 coins' }] };
