// The scope of the Audience page: the tenant of the brand select, the ranges that config
// `audience.ranges` offers, and the read of one card, which sends that tenant with every request.
import { type ConsoleRange, isMissingEndpoint, type Query, useConsole, usePoll } from '@launchwrighthq/console/react';
import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { AudienceOptionsView } from './wire.mts';

/** The ranges of a card, and the range each card starts on. */
export const CARD_RANGES = ['today', 'yesterday', '7d', '30d', 'all'] as const satisfies readonly ConsoleRange[];
export type CardRange = (typeof CARD_RANGES)[number];
export const DEFAULT_RANGE: CardRange = '30d';

export interface AudienceScope {
  /** The tenant of the brand select, or null for every tenant the operator may read. */
  tenant: string | null;
  /** The ranges of config `audience.ranges`: a card offers no other, since the server refuses it. */
  ranges: readonly CardRange[];
  /** The range each card starts on. */
  defaultRange: CardRange;
  /** The options have answered. Until then a card draws its head and its placeholder, and reads nothing. */
  ready: boolean;
}

export const AudienceScopeContext = createContext<AudienceScope>({ tenant: null, ranges: CARD_RANGES, defaultRange: DEFAULT_RANGE, ready: true });

export interface CardRangeState {
  range: CardRange;
  setRange: (range: CardRange) => void;
  /** The ranges the card offers. */
  ranges: readonly CardRange[];
}

/**
 * The range of one card: the configured ranges that `offered` also names, starting on the page
 * default, or on the first of them when the card does not offer the default. The start follows
 * the options when they answer after the card mounts; a range the operator picked stays.
 */
export function useCardRange(offered: readonly CardRange[] = CARD_RANGES): CardRangeState {
  const scope = useContext(AudienceScopeContext);
  const ranges = useMemo(() => scope.ranges.filter((r) => offered.includes(r)), [scope.ranges, offered]);
  const [picked, setRange] = useState<CardRange | null>(null);
  const start = ranges.includes(scope.defaultRange) ? scope.defaultRange : (ranges[0] ?? scope.defaultRange);
  const range = picked !== null && ranges.includes(picked) ? picked : start;
  return { range, setRange, ranges };
}

export type RangeOptions = Pick<AudienceScope, 'ranges' | 'defaultRange'>;

/** The ranges of the page until the options answer: the default only, so no card offers a range the config may leave out. */
export const PENDING_OPTIONS: RangeOptions = { ranges: [DEFAULT_RANGE], defaultRange: DEFAULT_RANGE };

/** Every range, for a server that predates `GET /audience/options`: it answers 404. */
const EVERY_RANGE: RangeOptions = { ranges: CARD_RANGES, defaultRange: DEFAULT_RANGE };

/** The read of `GET /v1/console/audience/options`: the ranges of config `audience.ranges`. */
export function useAudienceOptions(): AudienceRead<RangeOptions> {
  const { client } = useConsole();
  const load = useCallback((signal: AbortSignal) => client.get<AudienceOptionsView>('/audience/options', undefined, signal), [client]);
  const poll = usePoll(load, null, { cacheKey: 'audience.options' });
  return useMemo(() => {
    const missing = poll.error !== null && isMissingEndpoint(poll.error);
    const data = missing ? EVERY_RANGE : poll.data;
    const error = missing ? null : poll.error;
    return { data, error, loading: data === undefined && error === null, refreshing: false, refresh: poll.refresh };
  }, [poll.data, poll.error, poll.refresh]);
}

export interface AudienceRead<T> {
  /** The answer on screen: the answer to the query shown, or the answer to the query before while the new read runs. */
  data: T | undefined;
  error: Error | null;
  /** True while a read runs, or until the answer to the query shown is in. */
  loading: boolean;
  /** A read runs while `data` holds an earlier answer: the card dims it under its progress bar. */
  refreshing: boolean;
  refresh(): void;
}

/**
 * One card's read of `path` (under `/v1/console`) with `query` and the tenant of the page. A new
 * query reads again, and `data` keeps the answer before until the answer to that query is in.
 */
export function useAudienceRead<T>(path: string, query: Query = {}): AudienceRead<T> {
  const { client } = useConsole();
  const { tenant, ready } = useContext(AudienceScopeContext);
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...query, tenant })) if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  const question = `${path}?${params.toString()}`;
  const load = useCallback(
    (signal: AbortSignal) => client.get<T>(path, Object.fromEntries(new URLSearchParams(question.slice(path.length + 1))), signal).then((value) => ({ question, value })),
    [client, path, question],
  );
  const poll = usePoll(load, null, { key: question, cacheKey: `audience:${question}`, skip: !ready });
  const answered = poll.data?.question === question;
  return useMemo(() => {
    const data = poll.data?.value;
    const loading = !ready || poll.loading || (!answered && poll.error === null);
    return { data, error: poll.error, loading, refreshing: loading && data !== undefined, refresh: poll.refresh };
  }, [ready, answered, poll.data, poll.error, poll.loading, poll.refresh]);
}
