// The toolbar of a DataGrid: the filters, the project controls and the column menu, with the row of
// the active filters under it. Below 1024 px the search box and the filters fold into a "Filters" popover.
import { Popover, VIEWPORT_FROM } from '@launchwrighthq/ui/react';
import { type ReactNode, useEffect, useState } from 'react';
import { useFilterWords } from './grid-date-filter.tsx';
import { activeFilters } from './grid-filter-values.mts';
import { ActiveFilters, ApplyButtons, FilterControls, type FilterControlsProps, useFilterDraft } from './grid-filters.tsx';
import type { GridState } from './grid-state.mts';
import type { GridFilter } from './grid-types.mts';
import type { Translate } from './i18n.mts';
import { Icon } from './icons.tsx';
import './css/grid.css';

export { SEARCH_DEBOUNCE_MS } from './grid-filters.tsx';

const NARROW_QUERY = `(max-width: ${VIEWPORT_FROM.desktop - 0.02}px)`;

/** True below 1024 px. A window without `matchMedia` counts as wide. */
export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(NARROW_QUERY);
    const read = (): void => setNarrow(query.matches);
    read();
    query.addEventListener('change', read);
    return () => query.removeEventListener('change', read);
  }, []);
  return narrow;
}

export interface GridToolbarProps {
  filters: readonly GridFilter[];
  /** The noun of the search box, for example `users`. Absent: no search box. */
  search: string | undefined;
  /** The control of the page after the filters. */
  slot: ReactNode;
  mode: 'change' | 'apply';
  state: GridState;
  go: (next: GridState) => void;
  t: Translate;
  tools: ReactNode;
  /** The content of the column menu. */
  menu: ReactNode;
}

/** The "Filters" popover of a narrow screen. Its dot shows while a filter or the search is set. */
function FiltersFold(props: FilterControlsProps): ReactNode {
  const { t } = props.words;
  const set = Object.keys(props.state.filters).length > 0;
  return (
    <Popover
      className="lw-console-filter-fold"
      triggerClassName="lw-console-filter-fold-trigger"
      title={t('console.grid.filters')}
      label={
        <>
          <span>{t('console.grid.filters')}</span>
          {set ? <span className="lw-console-filter-dot" role="img" aria-label={t('console.grid.filtersSet')} /> : null}
        </>
      }
    >
      <div className="lw-console-filter-fold-body">
        <FilterControls {...props} />
      </div>
    </Popover>
  );
}

/** The toolbar of the grid, and the active filters while one is set. */
export function GridToolbar({ filters, search, slot, mode, state, go, t, tools, menu }: GridToolbarProps): ReactNode {
  const narrow = useNarrow();
  const words = useFilterWords(t);
  const waits = mode === 'apply';
  const draft = useFilterDraft(filters, state, go, { waits });
  const controls: FilterControlsProps = { filters, search, slot, state, go, draft, waits, words };
  const any = filters.length > 0 || search !== undefined || Boolean(slot);
  return (
    <>
      <div className="lw-console-grid-toolbar">
        {!any ? null : narrow ? <FiltersFold {...controls} /> : <FilterControls {...controls} />}
        <div className="lw-console-grid-tools">
          {tools}
          {waits ? <ApplyButtons draft={draft} t={t} /> : null}
          <Popover
            className="lw-console-grid-menu"
            triggerClassName="lw-console-grid-menu-trigger"
            align="end"
            title={t('console.grid.columns')}
            label={
              <>
                <Icon name="columns-3" size={16} />
                {t('console.grid.columns')}
              </>
            }
          >
            {menu}
          </Popover>
        </div>
      </div>
      <ActiveFilters filters={filters} active={activeFilters(filters, state.filters, words)} onRemove={draft.remove} t={t} />
    </>
  );
}
