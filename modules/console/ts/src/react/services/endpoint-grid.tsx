// A DataGrid over one console endpoint. The grid state becomes the query: `page`, `pageSize`,
// `sort` (`-key` for descending), `cursor`, the search box as `q` and each filter. A missing
// endpoint shows the pending notice of its module.
import { type ReactNode, useState } from 'react';
import type { Query } from './client.mts';
import { useConsole } from './context.tsx';
import { DataGrid, type DataGridSourceProps, type GridPage, type GridQuery } from './data-grid.tsx';
import { isMissingEndpoint, PendingModule } from './pending.tsx';

/** The query of a grid state, as the console endpoints read it. */
export function gridQuery(q: GridQuery): Query {
  return {
    page: q.page,
    pageSize: q.pageSize,
    ...(q.sort ? { sort: `${q.sort.dir === 'desc' ? '-' : ''}${q.sort.key}` } : {}),
    ...(q.cursor ? { cursor: q.cursor } : {}),
    ...q.filters,
  };
}

export interface EndpointGridProps<R> extends Omit<DataGridSourceProps<R>, 'source' | 'rows'> {
  /** The module that gives the endpoint, for the pending notice. */
  module: string;
  /** The path under `/v1/console`, for example `/users`. */
  path: string;
  /** Turns the answer into a page. Default: the answer is `{ rows, total?, nextCursor? }`. */
  read?: (answer: unknown) => GridPage<R>;
  /** More query keys. A change of `path` or `query` reads again. */
  query?: Query;
}

export function EndpointGrid<R>({ module, path, read, query, ...grid }: EndpointGridProps<R>): ReactNode {
  const { client } = useConsole();
  const [missing, setMissing] = useState<string | null>(null);
  if (missing === path) return <PendingModule module={module} path={`/v1/console${path}`} />;
  const source = async (q: GridQuery, signal: AbortSignal): Promise<GridPage<R>> => {
    try {
      const answer = await client.get<unknown>(path, { ...gridQuery(q), ...query }, signal);
      return read ? read(answer) : (answer as GridPage<R>);
    } catch (err) {
      if (isMissingEndpoint(err)) setMissing(path);
      throw err;
    }
  };
  return <DataGrid {...grid} source={source} refreshKey={JSON.stringify([path, query ?? null, grid.refreshKey ?? null])} />;
}
