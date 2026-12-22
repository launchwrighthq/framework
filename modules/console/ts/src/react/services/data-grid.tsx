// DataGrid: the one table of the console. With `source` it pages on the server; with `rows` it
// holds the rows and pages on the client. Page, page size, sort, cursor, search and filters live
// in the URL; the column order, the hidden columns, the widths and the page size are saved per
// operator. `plain` hides the toolbar and the pager for a short table and keeps its state local.
import { Button, EmptyState } from '@launchwrighthq/ui/react';
import { type ReactNode, useContext, useMemo, useState } from 'react';
import { BulkBar } from './bulk-bar.tsx';
import { ConsoleContext } from './context.tsx';
import { ColumnMenu } from './grid-column-menu.tsx';
import { type ColumnLayoutState, fixedColumnLayout, useColumnLayout } from './grid-columns.tsx';
import { type GridData, useGridData, useGridOptions } from './grid-data.mts';
import { useFillHeight, useHeldHeight } from './grid-height.mts';
import { GridPager, PAGE_SIZES, usePageSizePreference } from './grid-pager.tsx';
import { useRowSelection } from './grid-selection.tsx';
import { type GridState, readGridState, writeGridState } from './grid-state.mts';
import { type GridParts, GridTable } from './grid-table.tsx';
import { GridToolbar } from './grid-toolbar.tsx';
import type { DataGridProps } from './grid-types.mts';
import { english, type Translate } from './i18n.mts';
import { type ConsoleIconName, Icon } from './icons.tsx';
import { LoadFailure } from './load-failure.tsx';
import type { PreferenceState } from './preferences.mts';
import { useSearchParams } from './router.tsx';
import './css/grid.css';

export type { DataGridCommonProps, DataGridProps, DataGridRowsProps, DataGridSourceProps, GridColumn, GridFilter, GridFilterType, GridPage, GridQuery, GridTotalRow } from './grid-types.mts';

interface GridViewProps<R> {
  props: DataGridProps<R>;
  layout: ColumnLayoutState<R>;
  params: URLSearchParams;
  setParams: (next: URLSearchParams) => void;
  /** The saved page size, or null for a plain grid. */
  size: PreferenceState<number> | null;
}

interface GridEmptyProps {
  text: string | undefined;
  icon: ConsoleIconName | undefined;
  description: string | undefined;
  action: ReactNode;
  filtered: boolean;
  t: Translate;
  clear: () => void;
}

/** The empty state: a filtered grid offers to clear its filters, an unfiltered one shows its next step. */
function GridEmpty({ text, icon, description, action, filtered, t, clear }: GridEmptyProps): ReactNode {
  return (
    <EmptyState
      className="lw-console-empty"
      icon={icon === undefined ? undefined : <Icon name={icon} size={24} />}
      title={filtered ? t('console.grid.filteredEmpty') : (text ?? t('console.grid.empty'))}
      description={filtered ? undefined : description}
      actions={
        filtered ? (
          <Button variant="secondary" size="sm" onClick={clear}>
            {t('console.grid.clearFilters')}
          </Button>
        ) : (
          action
        )
      }
    />
  );
}

/** The rows with the progress bar of a refetch, or the empty state. A refetch holds the height of what it replaces. */
function GridRows<R>({ data, ...parts }: GridParts<R> & { data: GridData<R> }): ReactNode {
  const { props, state, go, t } = parts;
  const held = useHeldHeight(data.refetching);
  return (
    <div ref={held.ref} className="lw-console-grid-body" style={held.minHeight === undefined ? undefined : { minHeight: held.minHeight }}>
      {data.refetching ? <div className="lw-console-grid-progress" role="progressbar" aria-label={t('console.grid.loading')} /> : null}
      <GridTable {...parts} data={data} />
      {!data.loading && !data.firstLoad && data.rows.length === 0 && !data.error ? (
        <GridEmpty
          text={props.emptyText}
          icon={props.emptyIcon}
          description={props.emptyDescription}
          action={props.emptyAction}
          filtered={Object.keys(state.filters).length > 0}
          t={t}
          clear={() => go({ ...state, filters: {}, page: 1, cursor: null })}
        />
      ) : null}
    </div>
  );
}

function GridView<R>({ props, layout, params, setParams, size }: GridViewProps<R>): ReactNode {
  const ctx = useContext(ConsoleContext);
  const t: Translate = ctx?.t ?? english;
  const pageSizes = props.pageSizes ?? PAGE_SIZES;
  const opts = useGridOptions(props, pageSizes, size?.value ?? null);
  const state = readGridState(params, opts);
  const data = useGridData(props, state, { wait: size !== null && !size.ready && !params.has(`${props.prefix ?? ''}size`) });
  const fill = useFillHeight(props.fill === true);
  const actions = (props.bulkActions ?? []).filter((a) => ctx === null || ctx.can(a.permission ?? null));
  const rowSelection = useRowSelection(props.rowKey, JSON.stringify([state.filters, state.sort, state.pageSize]));
  const selection = actions.length > 0 ? rowSelection : null;
  const go = (next: GridState): void => setParams(writeGridState(params, next, opts));
  const parts: GridParts<R> = { props, state, go, t, layout, selection };
  const pages = data.total === null ? null : Math.max(1, Math.ceil(data.total / state.pageSize));
  const cursor = (props.paging ?? 'offset') === 'cursor';
  const hasNext = cursor ? data.nextCursor !== null : pages !== null ? state.page < pages : data.rows.length === state.pageSize;
  const bulk = selection !== null && selection.count > 0 && ctx !== null ? <BulkBar actions={actions} selection={selection} ctx={ctx} onDone={data.refresh} /> : null;
  const plain = props.plain === true;
  return (
    <div
      ref={fill.ref}
      className="lw-console-grid"
      data-plain={plain ? 'true' : undefined}
      data-density={props.density === 'compact' ? 'compact' : undefined}
      data-fill={fill.height === null ? undefined : 'true'}
      style={fill.height === null ? undefined : { height: fill.height }}
    >
      {plain ? null : (
        <GridToolbar
          filters={props.filters ?? []}
          search={props.search}
          slot={props.filterSlot}
          mode={props.filterMode ?? 'change'}
          state={state}
          go={go}
          t={t}
          tools={props.toolbar}
          menu={<ColumnMenu layout={layout} t={t} />}
        />
      )}
      {data.error ? <LoadFailure error={data.error} onRetry={data.refresh} t={t} className="lw-console-grid-error" {...(data.rows.length > 0 ? { staleAt: data.readAt } : {})} /> : null}
      <GridRows {...parts} data={data} />
      {plain || data.firstLoad ? null : (
        <GridPager
          label={props.label}
          cursor={cursor}
          state={state}
          go={go}
          t={t}
          pages={pages}
          hasNext={hasNext}
          nextCursor={data.nextCursor}
          count={data.rows.length}
          total={data.total}
          pageSizes={pageSizes}
          onPageSize={(pageSize) => {
            size?.save(pageSize);
            go({ ...state, pageSize, page: 1, cursor: null });
          }}
          bulk={bulk}
        />
      )}
    </div>
  );
}

/** A grid with a saved layout and page size, and its state in the URL. */
function SavedGrid<R>({ props }: { props: DataGridProps<R> }): ReactNode {
  const layout = useColumnLayout(props.id, props.columns);
  const size = usePageSizePreference(props.id);
  const [params, setParams] = useSearchParams();
  return <GridView props={props} layout={layout} params={params} setParams={setParams} size={size} />;
}

/** A plain grid: its sort stays in the component, and it saves nothing. */
function PlainGrid<R>({ props }: { props: DataGridProps<R> }): ReactNode {
  const layout = useMemo(() => fixedColumnLayout(props.columns), [props.columns]);
  const [params, setParams] = useState(() => new URLSearchParams());
  return <GridView props={props} layout={layout} params={params} setParams={setParams} size={null} />;
}

export function DataGrid<R>(props: DataGridProps<R>): ReactNode {
  return props.plain ? <PlainGrid props={props} /> : <SavedGrid props={props} />;
}
