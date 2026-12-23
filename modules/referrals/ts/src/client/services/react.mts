// @launchwrighthq/referrals/client/react: React hooks over the queries of `createReferralsClient`.
// Hooks only, no component: the app draws its own screens.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReferralsClient } from './queries.mts';
import type { ClaimRewardsAnswer, InviteAnswer, ReferralPerson, ReferralRates, ReferralTree, RewardLine, RewardsAnswer } from './types.mts';

/** The state of one query. `data` keeps the last answer while a reload runs. */
export interface QueryState<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  reload(): void;
}

/** Runs `load` on mount and on each change of `key`; an answer that comes after a newer call or the unmount is dropped. */
function useQuery<T>(load: () => Promise<T>, key: string): QueryState<T> {
  const [state, setState] = useState<{ data: T | undefined; error: unknown; loading: boolean }>({ data: undefined, error: undefined, loading: true });
  const [round, setRound] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    loadRef.current().then(
      (data) => live && setState({ data, error: undefined, loading: false }),
      (error: unknown) => live && setState((s) => ({ data: s.data, error, loading: false })),
    );
    return () => {
      live = false;
    };
  }, [key, round]);
  const reload = useCallback(() => setRound((r) => r + 1), []);
  return { ...state, reload };
}

/** The link, share URLs and counters of the user (`GET /v1/referrals/invite`). */
export function useInvite(client: ReferralsClient): QueryState<InviteAnswer> {
  return useQuery(() => client.invite(), 'invite');
}

/** The levels of the network of the user, and with `people` every person in columns (`GET /v1/referrals/tree`). */
export function useReferralTree(client: ReferralsClient, opts: { people?: boolean } = {}): QueryState<ReferralTree> {
  const people = opts.people === true;
  return useQuery(() => client.tree({ people }), `tree:${people}`);
}

/** The rates of the levels in basis points, level 1 first (`GET /v1/referrals/rates`). It needs no session. */
export function useReferralRates(client: ReferralsClient): QueryState<ReferralRates> {
  return useQuery(() => client.rates(), 'rates');
}

/** A list that loads page after page. `more` is true while the server has a next page. */
export interface PagedState<T> {
  items: T[];
  total: number | undefined;
  error: unknown;
  loading: boolean;
  more: boolean;
  loadMore(): void;
  reload(): void;
}

/** Pages of `load`, which takes the cursor of the previous answer; a new `key` starts over. */
function usePaged<T>(load: (cursor: string | undefined) => Promise<{ items: T[]; total?: number; cursor: string | null }>, key: string): PagedState<T> {
  const [state, setState] = useState<{ items: T[]; total: number | undefined; error: unknown; loading: boolean; cursor: string | null }>({ items: [], total: undefined, error: undefined, loading: true, cursor: null });
  // One request: the list it belongs to, the cursor it asks for, and a count that a reload moves.
  const [request, setRequest] = useState<{ key: string; after: string | undefined; round: number }>({ key, after: undefined, round: 0 });
  if (request.key !== key) setRequest({ key, after: undefined, round: request.round + 1 });
  const loadRef = useRef(load);
  loadRef.current = load;
  const stateRef = useRef(state);
  stateRef.current = state;
  useEffect(() => {
    let live = true;
    const { after } = request;
    setState((s) => ({ ...s, loading: true }));
    loadRef.current(after).then(
      (page) => live && setState((s) => ({ items: after === undefined ? page.items : [...s.items, ...page.items], total: page.total ?? s.total, error: undefined, loading: false, cursor: page.cursor })),
      (error: unknown) => live && setState((s) => ({ ...s, error, loading: false })),
    );
    return () => {
      live = false;
    };
  }, [request]);
  const loadMore = useCallback(() => {
    const { loading, cursor } = stateRef.current;
    if (loading || cursor === null) return;
    setRequest((r) => ({ ...r, after: cursor }));
  }, []);
  const reload = useCallback(() => setRequest((r) => ({ key: r.key, after: undefined, round: r.round + 1 })), []);
  return { items: state.items, total: state.total, error: state.error, loading: state.loading, more: state.cursor !== null, loadMore, reload };
}

/** The people at `depth` (default 1) or at every level (`all`), page after page, with the currency of their values (`GET /v1/referrals`). */
export function useReferrals(client: ReferralsClient, opts: { depth?: number | 'all' } = {}): PagedState<ReferralPerson> & { currency: string | undefined } {
  const depth = opts.depth ?? 1;
  const [currency, setCurrency] = useState<string | undefined>(undefined);
  const paged = usePaged(async (cursor) => {
    const page = await client.referrals({ depth, ...(cursor === undefined ? {} : { cursor }) });
    setCurrency(page.currency);
    return { items: page.people, total: page.total, cursor: page.cursor };
  }, `referrals:${depth}`);
  return { ...paged, currency };
}

/** One person by the id of `ReferralPerson` with the currency of its value, and the reward lines from that person page after page (`GET /v1/referrals/people/:id`). */
export function useReferralPerson(client: ReferralsClient, id: string): PagedState<RewardLine> & { person: ReferralPerson | undefined; currency: string | undefined } {
  const [loaded, setLoaded] = useState<{ id: string; person: ReferralPerson; currency: string } | undefined>(undefined);
  const paged = usePaged(async (cursor) => {
    const answer = await client.person(id, cursor === undefined ? {} : { cursor });
    setLoaded({ id, person: answer.person, currency: answer.currency });
    return { items: answer.history, cursor: answer.cursor };
  }, `person:${id}`);
  // The state of the pages keeps the last person until the next one answers.
  const shown = loaded?.id === id ? loaded : undefined;
  return { ...paged, items: shown === undefined ? [] : paged.items, person: shown?.person, currency: shown?.currency };
}

/** The totals and the value of every live reward with its currency, from the last page, and the reward lines page after page (`GET /v1/referrals/rewards`). */
export function useRewards(client: ReferralsClient): PagedState<RewardLine> & { [K in 'totals' | 'valueMinor' | 'currency']: RewardsAnswer[K] | undefined } {
  const [last, setLast] = useState<RewardsAnswer | undefined>(undefined);
  const paged = usePaged(async (cursor) => {
    const answer = await client.rewards(cursor === undefined ? {} : { cursor });
    setLast(answer);
    return { items: answer.history, cursor: answer.cursor };
  }, 'rewards');
  return { ...paged, totals: last?.totals, valueMinor: last?.valueMinor, currency: last?.currency };
}

/** The state of a reward claim. */
export interface ClaimState {
  result: ClaimRewardsAnswer | undefined;
  error: unknown;
  pending: boolean;
  /**
   * Claims the totals. A failure rejects and stays in `error`; a retry after it sends the same
   * key, so the server pays once. A call while one runs gives undefined and sends nothing.
   */
  claim(): Promise<ClaimRewardsAnswer | undefined>;
}

/** `POST /v1/referrals/rewards/claim` with one retry key per claim. `newKey` makes the key; default `crypto.randomUUID`. */
export function useClaimRewards(client: ReferralsClient, opts: { newKey?: () => string } = {}): ClaimState {
  const [state, setState] = useState<{ result: ClaimRewardsAnswer | undefined; error: unknown; pending: boolean }>({ result: undefined, error: undefined, pending: false });
  const key = useRef<string | null>(null);
  const busy = useRef(false);
  const newKey = opts.newKey ?? (() => globalThis.crypto.randomUUID());
  const newKeyRef = useRef(newKey);
  newKeyRef.current = newKey;
  const claim = useCallback(async () => {
    if (busy.current) return undefined;
    busy.current = true;
    key.current ??= newKeyRef.current();
    setState((s) => ({ ...s, pending: true }));
    try {
      const result = await client.claimRewards(key.current);
      key.current = null;
      setState({ result, error: undefined, pending: false });
      return result;
    } catch (error) {
      setState((s) => ({ ...s, error, pending: false }));
      throw error;
    } finally {
      busy.current = false;
    }
  }, [client]);
  return { ...state, claim };
}
