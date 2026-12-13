// The scope of the Audience page: the tenant of the brand select, and the read of one card, which
// sends that tenant with every request.
import { type ConsoleRange, type Query, useConsole, usePoll } from '@launchwrighthq/console/react';
import { createContext, useCallback, useContext, useMemo } from 'react';

/** The ranges of a card, and the range each card starts on. */
export const CARD_RANGES = ['today', 'yesterday', '7d', '30d', 'all'] as const satisfies readonly ConsoleRange[];
export type CardRange = (typeof CARD_RANGES)[number];
export const DEFAULT_RANGE: CardRange = '30d';

export interface AudienceScope {
  /** The tenant of the brand select, or null for every tenant the operator may read. */
  tenant: string | null;
}

export const AudienceScopeContext = createContext<AudienceScope>({ tenant: null });

export interface AudienceRead<T> {
  /** The answer to the query shown, never the answer to the one before. */
  data: T | undefined;
  error: Error | null;
  loading: boolean;
  refresh(): void;
}

/**
 * One card's read of `path` (under `/v1/console`) with `query` and the tenant of the page. A new
 * query reads again, and `data` stays undefined until the answer to that query is in.
 */
export function useAudienceRead<T>(path: string, query: Query = {}): AudienceRead<T> {
  const { client } = useConsole();
  const { tenant } = useContext(AudienceScopeContext);
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...query, tenant })) if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  const question = `${path}?${params.toString()}`;
  const load = useCallback(
    (signal: AbortSignal) => client.get<T>(path, Object.fromEntries(new URLSearchParams(question.slice(path.length + 1))), signal).then((value) => ({ question, value })),
    [client, path, question],
  );
  const poll = usePoll(load, null, { key: question, cacheKey: `audience:${question}` });
  const answered = poll.data?.question === question;
  return useMemo(
    () => ({
      data: answered ? poll.data?.value : undefined,
      error: poll.error,
      loading: poll.loading || (!answered && poll.error === null),
      refresh: poll.refresh,
    }),
    [answered, poll.data, poll.error, poll.loading, poll.refresh],
  );
}
