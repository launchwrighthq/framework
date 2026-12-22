// The toolbar of a DataGrid: the search box, one control per filter, the bulk bar, the project
// controls and the column menu. A typed value reaches the URL `SEARCH_DEBOUNCE_MS` after the last
// key press. Below 1024 px the search box and the filters fold into a "Filters" popover.
import { Button, Input, Popover, Select, VIEWPORT_FROM } from '@launchwrighthq/ui/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { GridFilter } from './data-grid.tsx';
import { FilterChips } from './filter-chips.tsx';
import { SEARCH_KEY } from './grid-static.mts';
import { type GridState, withFilter } from './grid-state.mts';
import type { Translate } from './i18n.mts';
import { Icon } from './icons.tsx';
import './css/grid.css';

/** The wait after the last key press before a search or text filter value reaches the URL, in milliseconds. */
export const SEARCH_DEBOUNCE_MS = 300;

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

interface DebouncedInputProps {
  label: string;
  placeholder: string;
  value: string;
  className: string;
  onCommit: (value: string) => void;
}

/** A search field that commits its value once typing stops. An unmount commits a pending value. */
function DebouncedInput({ label, placeholder, value, className, onCommit }: DebouncedInputProps): ReactNode {
  const [text, setText] = useState(value);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; value: string } | null>(null);
  const commit = useRef(onCommit);
  commit.current = onCommit;
  useEffect(() => {
    if (pending.current === null) setText(value);
  }, [value]);
  useEffect(
    () => () => {
      const left = pending.current;
      if (left === null) return;
      clearTimeout(left.timer);
      commit.current(left.value);
    },
    [],
  );
  return (
    <Input
      className={className}
      label={label}
      placeholder={placeholder}
      type="search"
      value={text}
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        if (pending.current !== null) clearTimeout(pending.current.timer);
        pending.current = {
          value: next,
          timer: setTimeout(() => {
            pending.current = null;
            commit.current(next);
          }, SEARCH_DEBOUNCE_MS),
        };
      }}
    />
  );
}

export interface GridToolbarProps {
  filters: readonly GridFilter[];
  /** The noun of the search box, for example `users`. Absent: no search box. */
  search: string | undefined;
  state: GridState;
  go: (next: GridState) => void;
  t: Translate;
  bulk: ReactNode;
  tools: ReactNode;
  menu: { id: string; open: boolean; toggle: () => void; body: ReactNode };
}

/** The search box and one compact control per filter. A change goes back to page 1. */
function FilterControls({ filters, search, state, go, t }: Pick<GridToolbarProps, 'filters' | 'search' | 'state' | 'go' | 't'>): ReactNode {
  const commit = (key: string, value: string): void => {
    if ((state.filters[key] ?? '') !== value) go(withFilter(state, key, value));
  };
  return (
    <>
      {search === undefined ? null : (
        <DebouncedInput
          className="lw-console-filter lw-console-filter-search lw-console-grid-search"
          label={t('console.grid.search', { noun: search })}
          placeholder={t('console.grid.search', { noun: search })}
          value={state.filters[SEARCH_KEY] ?? ''}
          onCommit={(value) => commit(SEARCH_KEY, value.trim())}
        />
      )}
      {filters.map((f) =>
        f.type === 'chips' ? (
          <FilterChips key={f.key} className="lw-console-filter" label={f.label} options={f.options ?? []} value={state.filters[f.key] ?? ''} onChange={(value) => commit(f.key, value)} />
        ) : f.type === 'select' ? (
          <Select key={f.key} className="lw-console-filter" label={f.label} options={f.options ?? []} value={state.filters[f.key] ?? ''} onChange={(e) => commit(f.key, e.target.value)} />
        ) : (
          <DebouncedInput
            key={f.key}
            className="lw-console-filter lw-console-filter-search"
            label={f.label}
            placeholder={f.label}
            value={state.filters[f.key] ?? ''}
            onCommit={(value) => commit(f.key, value)}
          />
        ),
      )}
    </>
  );
}

/** The "Filters" popover of a narrow screen. Its dot shows while a filter or the search is set. */
function FiltersFold(props: Pick<GridToolbarProps, 'filters' | 'search' | 'state' | 'go' | 't'>): ReactNode {
  const { t, state } = props;
  const set = Object.keys(state.filters).length > 0;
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

/** The toolbar of the grid. */
export function GridToolbar(props: GridToolbarProps): ReactNode {
  const { t, menu } = props;
  const narrow = useNarrow();
  const controls = props.filters.length > 0 || props.search !== undefined;
  return (
    <div className="lw-console-grid-toolbar">
      {!controls ? null : narrow ? <FiltersFold {...props} /> : <FilterControls {...props} />}
      {props.bulk}
      <div className="lw-console-grid-tools">
        {props.tools}
        <div className="lw-console-grid-menu">
          <Button variant="secondary" size="sm" aria-expanded={menu.open} aria-controls={menu.id} onClick={menu.toggle}>
            <Icon name="columns-3" size={16} />
            {t('console.grid.columns')}
          </Button>
          {menu.body}
        </div>
      </div>
    </div>
  );
}
