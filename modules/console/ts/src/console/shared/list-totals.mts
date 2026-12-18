// The row counts of a console list per value of one filter, for the stat strip over the list. Each
// count is the `total` of a page of one row, so the server counts and no row leaves it.
import { useCallback } from 'react';
import type { Query } from '../../react/services/client.mts';
import { useConsole } from '../../react/services/context.tsx';
import { type Poll, usePoll } from '../../react/services/data.mts';

/** The count of every value of `values`, keyed by the value. The empty value counts the whole list. */
export function useListTotals(path: string, key: string, values: readonly string[], intervalMs: number | null = null, query: Query = {}): Poll<Record<string, number>> {
  const { client } = useConsole();
  const signature = JSON.stringify([path, key, values, query]);
  const load = useCallback(
    async (signal: AbortSignal) => {
      const pages = await Promise.all(
        values.map((value) => client.get<{ total?: number | null }>(path, { ...query, ...(value === '' ? {} : { [key]: value }), page: 1, pageSize: 1 }, signal)),
      );
      return Object.fromEntries(values.map((value, i) => [value, pages[i]?.total ?? 0]));
    },
    // The signature holds every input of the read.
    [client, signature],
  );
  return usePoll(load, intervalMs, { key: signature, skip: values.length === 0 });
}
