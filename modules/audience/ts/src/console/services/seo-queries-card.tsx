/** @jsxImportSource react */
// The SEO keywords card: the search queries of the configured engines with clicks, impressions,
// CTR and position, and the line of the clicks that the engines keep anonymized.
import { DataGrid, type GridColumn } from '@launchwrighthq/console/react';
import { Card } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { countText } from './labels.mts';
import { useSeoGrid } from './seo-grid.tsx';
import type { SeoQueriesView } from './wire.mts';

type QueryRow = SeoQueriesView['rows'][number];

const COLUMNS: GridColumn<QueryRow>[] = [
  { key: 'query', label: 'Query', grow: true },
  { key: 'clicks', label: 'Clicks', kind: 'number' },
  { key: 'impressions', label: 'Impressions', kind: 'number' },
  { key: 'ctr', label: 'CTR', kind: 'percent' },
  { key: 'position', label: 'Position', kind: 'number', cell: { digits: 1 } },
];

const queryRows = (view: SeoQueriesView): QueryRow[] => view.rows;

export function SeoQueriesCard(): ReactNode {
  const seo = useSeoGrid<SeoQueriesView, QueryRow>('SEO keywords', '/audience/seo/queries', 'kw-', queryRows);
  if (seo.absent) return null;
  const view = seo.view;
  return (
    <Card title="SEO keywords" hint="Search queries from the search console of each engine. Position is the mean weighted by impressions." actions={seo.actions}>
      <div className="lw-audience-card-body">
        <DataGrid<QueryRow>
          refreshKey={seo.gridKey}
          id="audience-seo-queries"
          label="SEO keywords"
          prefix="kw-"
          columns={COLUMNS}
          rowKey={(r) => r.query}
          source={seo.source}
          defaultPageSize={10}
          emptyText="No queries in this range."
        />
        {view === undefined ? null : <p className="lw-audience-note">{`${countText(view.rowClicks)} of ${countText(view.totalClicks)} clicks`}</p>}
      </div>
    </Card>
  );
}
