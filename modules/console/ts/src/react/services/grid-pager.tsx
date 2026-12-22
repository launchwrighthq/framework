// The footer of a DataGrid: the row range, the rows-per-page select and the pager. The page size
// choice is saved per operator and grid as preference `grid.<id>.page-size`.
import { Button, pageWindow, Select } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { GridState } from './grid-state.mts';
import type { Translate } from './i18n.mts';
import { Icon } from './icons.tsx';
import { type PreferenceState, usePreference } from './preferences.mts';
import './css/grid.css';

/** The page sizes a grid offers when it names none. */
export const PAGE_SIZES: readonly number[] = [10, 25, 50, 100];

/** The preference key of the page size of grid `id`. */
export const pageSizeKey = (id: string): string => `grid.${id}.page-size`;

const isPageSize = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0;

/** The saved page size of grid `id`. */
export function usePageSizePreference(id: string): PreferenceState<number> {
  return usePreference<number>(pageSizeKey(id), isPageSize);
}

/** A step button of the pager: a chevron with the step name as its label. */
function PagerStep({ label, icon, disabled, onClick, text }: { label: string; icon: 'chevron-left' | 'chevron-right'; disabled: boolean; onClick: () => void; text?: boolean }): ReactNode {
  return (
    <Button variant="ghost" size="sm" className="lw-console-pager-step" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      {icon === 'chevron-right' ? null : <Icon name={icon} size={16} />}
      {text ? <span>{label}</span> : null}
      {icon === 'chevron-right' ? <Icon name={icon} size={16} /> : null}
    </Button>
  );
}

/** The rows the page shows, as "1 to 25 of 240", or without the total when the source gives none. */
function rangeText(t: Translate, state: GridState, count: number, total: number | null): string | null {
  if (count === 0) return null;
  const from = (state.page - 1) * state.pageSize + 1;
  const to = from + count - 1;
  return total === null ? t('console.grid.rangeOpen', { from, to }) : t('console.grid.range', { from, to, total });
}

/** Previous, the page window and next, for offset paging. */
function PageSteps({ state, pages, hasNext, to, t }: { state: GridState; pages: number | null; hasNext: boolean; to: (page: number) => void; t: Translate }): ReactNode {
  return (
    <span className="lw-console-pager-steps">
      <PagerStep label={t('console.grid.previous')} icon="chevron-left" disabled={state.page <= 1} onClick={() => to(state.page - 1)} />
      {pages === null ? (
        <span className="lw-console-pager-text">{t('console.grid.pageOpen', { page: state.page })}</span>
      ) : (
        pageWindow(state.page, pages).map((entry, i) =>
          entry === 'gap' ? (
            <span key={`gap-${i}`} className="lw-pager__gap" aria-hidden="true">
              …
            </span>
          ) : (
            <button
              key={entry}
              type="button"
              className={entry === state.page ? 'lw-pager__item lw-pager__item--current' : 'lw-pager__item'}
              aria-label={t('console.grid.pageOpen', { page: entry })}
              aria-current={entry === state.page ? 'page' : undefined}
              onClick={() => to(entry)}
            >
              {entry}
            </button>
          ),
        )
      )}
      <PagerStep label={t('console.grid.next')} icon="chevron-right" disabled={!hasNext} onClick={() => to(state.page + 1)} />
    </span>
  );
}

export interface GridPagerProps {
  label: string;
  cursor: boolean;
  state: GridState;
  go: (next: GridState) => void;
  t: Translate;
  pages: number | null;
  hasNext: boolean;
  nextCursor: string | null;
  count: number;
  total: number | null;
  /** The sizes of the rows-per-page select. Fewer than two: no select. */
  pageSizes: readonly number[];
  onPageSize: (size: number) => void;
  /** The bulk bar, at the start of the footer. */
  bulk: ReactNode;
}

/** The footer: the bulk bar, the rows-per-page select, the row range, then first and next for cursor paging, or the page steps. */
export function GridPager(props: GridPagerProps): ReactNode {
  const { state, go, t, cursor } = props;
  const range = cursor ? null : rangeText(t, state, props.count, props.total);
  const single = !cursor && props.pages === 1;
  const sizes = props.pageSizes.length > 1 && props.count > 0;
  if (single && range === null && !sizes && !props.bulk) return null;
  return (
    <nav className="lw-console-pager" aria-label={props.label}>
      {props.bulk}
      {sizes ? (
        <Select
          className="lw-console-page-size"
          label={t('console.grid.pageSize')}
          options={props.pageSizes.map((size) => ({ value: String(size), label: String(size) }))}
          value={String(state.pageSize)}
          onChange={(e) => props.onPageSize(Number(e.target.value))}
        />
      ) : null}
      <span className="lw-console-pager-range">{range}</span>
      {cursor ? (
        <span className="lw-console-pager-steps">
          <PagerStep label={t('console.grid.first')} icon="chevron-left" text disabled={state.cursor === null} onClick={() => go({ ...state, cursor: null })} />
          <PagerStep label={t('console.grid.next')} icon="chevron-right" text disabled={!props.hasNext} onClick={() => go({ ...state, cursor: props.nextCursor })} />
        </span>
      ) : single ? null : (
        <PageSteps state={state} pages={props.pages} hasNext={props.hasNext} to={(page) => go({ ...state, page })} t={t} />
      )}
    </nav>
  );
}
