/** @jsxImportSource react */
// The frame of the two search console cards: an engine switch of the configured engines, a range
// of the configured ranges among 7d, 30d and all, and the server-paged grid. A card hides when the server has no search console
// endpoint or no configured engine.
import { type GridPage, type GridQuery, isMissingEndpoint, useConsole, useSearchParams } from '@launchwrighthq/console/react';
import { ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useCallback, useContext, useState } from 'react';
import { keyLabel } from './labels.mts';
import { CardRangeSelect } from './parts.tsx';
import { AudienceScopeContext, type CardRange, useCardRange } from './scope.mts';

export const SEO_RANGES: readonly CardRange[] = ['7d', '30d', 'all'];

/**
 * A read that waits until the options of the page answer: the grid keeps its placeholder, and the
 * new grid key that `ready` brings aborts it.
 */
function untilAborted<T>(signal: AbortSignal): Promise<T> {
  return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
}

export interface SeoGrid<V, R> {
  /** The last answer, for the engines, the totals and the labels. */
  view: V | undefined;
  /** The server answers that the card has no data source: the card is absent. */
  absent: boolean;
  source: (query: GridQuery, signal: AbortSignal) => Promise<GridPage<R>>;
  /** Changes on each engine, range or tenant, so the grid reads again from page 1 with its old rows dimmed. */
  gridKey: string;
  /** The engine switch and the range select of the card head. */
  actions: ReactNode;
}

/**
 * The read of one search console card. `prefix` is the URL key prefix of its grid; `rowsOf` maps an
 * answer to the rows of the grid page that `query` asked for.
 */
export function useSeoGrid<V extends { engines: string[]; total: number }, R>(card: string, path: string, prefix: string, rowsOf: (view: V, query: GridQuery) => R[]): SeoGrid<V, R> {
  const { client } = useConsole();
  const { tenant, ready } = useContext(AudienceScopeContext);
  const [params, setParams] = useSearchParams();
  const [engine, setEngine] = useState('');
  const { range, setRange, ranges } = useCardRange(SEO_RANGES);
  const [view, setView] = useState<V | undefined>(undefined);
  const [missing, setMissing] = useState(false);
  const source = useCallback(
    async (query: GridQuery, signal: AbortSignal): Promise<GridPage<R>> => {
      if (!ready) return untilAborted(signal);
      const q = { range, engine: engine === '' ? undefined : engine, page: query.page, pageSize: query.pageSize, tenant: tenant ?? undefined };
      try {
        const answer = await client.get<V>(path, q, signal);
        setView(answer);
        return { rows: rowsOf(answer, query), total: answer.total };
      } catch (err) {
        if (isMissingEndpoint(err)) setMissing(true);
        throw err;
      }
    },
    [client, path, range, engine, tenant, rowsOf, ready],
  );
  // A new engine or range starts on page 1 of the grid.
  const firstPage = (): void => {
    const next = new URLSearchParams(params);
    next.delete(`${prefix}page`);
    setParams(next);
  };
  const engines = view?.engines ?? [];
  const actions = (
    <>
      {engines.length > 1 ? (
        <ToggleGroup
          label={`${card} engine`}
          items={[{ value: '', label: 'All engines' }, ...engines.map((e) => ({ value: e, label: keyLabel(e) }))]}
          value={engine}
          onChange={(v) => {
            setEngine(v);
            firstPage();
          }}
        />
      ) : null}
      <CardRangeSelect
        card={card}
        value={range}
        ranges={ranges}
        onChange={(r) => {
          setRange(r);
          firstPage();
        }}
      />
    </>
  );
  return { view, absent: missing || (view !== undefined && engines.length === 0), source, gridKey: `${engine}|${range}|${tenant ?? ''}|${ready ? 'ready' : 'pending'}`, actions };
}
