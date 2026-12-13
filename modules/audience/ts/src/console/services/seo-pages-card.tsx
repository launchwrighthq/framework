/** @jsxImportSource react */
// The Pages by SEO card: the pages of the configured engines ranked by clicks. With
// `audience.pageEntity` the server groups pages by entity, and the card takes the entity noun as
// its title ("Series by SEO") and links each row to the product page of the entity.
import { DataGrid, type GridColumn, type GridQuery, Link } from '@launchwrighthq/console/react';
import { Card } from '@launchwrighthq/ui/react';
import { type ReactNode, useMemo } from 'react';
import { useSeoGrid } from './seo-grid.tsx';
import type { SeoPagesView } from './wire.mts';

type PageRow = SeoPagesView['rows'][number] & { rank: number };

/** The title of a row, as a console link, an outside link or plain text. */
function PageCell({ row }: { row: PageRow }): ReactNode {
  const text = row.title ?? row.key;
  if (row.href === null) return text;
  if (row.href.startsWith('/')) return <Link to={row.href}>{text}</Link>;
  return (
    <a href={row.href} target="_blank" rel="noreferrer">
      {text}
    </a>
  );
}

function columnsOf(noun: string): GridColumn<PageRow>[] {
  return [
    { key: 'rank', label: '#', kind: 'number', width: 56 },
    { key: 'title', label: noun, grow: true, render: (r) => <PageCell row={r} /> },
    { key: 'clicks', label: 'Clicks', kind: 'number' },
    { key: 'impressions', label: 'Impressions', kind: 'number' },
    { key: 'position', label: 'Position', kind: 'number', cell: { digits: 1 } },
  ];
}

/** The rows of an answer with their rank over every page of the grid. */
export function pageRows(view: SeoPagesView, query: GridQuery): PageRow[] {
  const first = (query.page - 1) * query.pageSize;
  return view.rows.map((r, i) => ({ ...r, rank: first + i + 1 }));
}

export function SeoPagesCard(): ReactNode {
  const seo = useSeoGrid<SeoPagesView, PageRow>('Pages by SEO', '/audience/seo/pages', 'pg-', pageRows);
  const noun = seo.view?.label ?? 'Page';
  const columns = useMemo(() => columnsOf(noun), [noun]);
  if (seo.absent) return null;
  const title = seo.view?.label ? `${seo.view.label} by SEO` : 'Pages by SEO';
  return (
    <Card title={title} hint="Pages from the search console of each engine, ranked by clicks." actions={seo.actions}>
      <DataGrid<PageRow>
        refreshKey={seo.gridKey}
        id="audience-seo-pages"
        label={title}
        prefix="pg-"
        columns={columns}
        rowKey={(r) => r.key}
        source={seo.source}
        defaultPageSize={10}
        emptyText="No pages in this range."
      />
    </Card>
  );
}
