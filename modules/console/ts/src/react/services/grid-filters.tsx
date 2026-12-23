// The filters of the grid toolbar: the search box, one control per filter, the draft of the apply
// mode and the row of the active filters. A typed value reaches the URL `SEARCH_DEBOUNCE_MS` after
// the last key press.
import { Button, Input, Select } from '@launchwrighthq/ui/react';
import X from 'lucide-react/icons/x';
import { type CSSProperties, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FilterChips } from './filter-chips.tsx';
import { GridDateFilter } from './grid-date-filter.tsx';
import { BooleanFilter, type FilterPanelProps, MultiFilter, NumberRangeFilter } from './grid-filter-panels.tsx';
import { type ActiveFilter, changedFilters, clearFilter, type FilterPatch, type FilterValues, type FilterWords, filterWord, patched, rangeKeysOf } from './grid-filter-values.mts';
import { SEARCH_KEY } from './grid-static.mts';
import { type GridState, withFilters } from './grid-state.mts';
import type { GridFilter } from './grid-types.mts';
import type { Translate } from './i18n.mts';
import './css/grid.css';

/** The wait after the last key press before a search or text filter value reaches the URL, in milliseconds. */
export const SEARCH_DEBOUNCE_MS = 300;

/** The filters as the controls show them, and the calls that change them. */
export interface FilterDraft {
  /** The applied values with the changes that wait. */
  values: FilterValues;
  /** The count of the filters that wait for `apply`. Always 0 in the `change` mode. */
  changed: number;
  /** Changes some filters. In the `apply` mode the change waits. */
  edit(patch: FilterPatch): void;
  apply(): void;
  /** Drops the changes that wait. */
  reset(): void;
  /** Takes applied filters away at once, with the changes that wait on the same keys. */
  remove(patch: FilterPatch): void;
}

/** The draft of the filters of a grid. */
export function useFilterDraft(filters: readonly GridFilter[], state: GridState, go: (next: GridState) => void, { waits }: { waits: boolean }): FilterDraft {
  const [draft, setDraft] = useState<FilterPatch>({});
  const values = patched(state.filters, draft);
  const write = (patch: FilterPatch): void => {
    if (Object.entries(patch).some(([key, value]) => (state.filters[key] ?? '') !== value)) go(withFilters(state, patch));
  };
  return {
    values,
    changed: changedFilters(filters, state.filters, values),
    edit: (patch) => (waits ? setDraft((was) => ({ ...was, ...patch })) : write(patch)),
    apply() {
      write(draft);
      setDraft({});
    },
    reset: () => setDraft({}),
    remove(patch) {
      setDraft((was) => Object.fromEntries(Object.entries(was).filter(([key]) => !(key in patch))));
      write(patch);
    },
  };
}

interface DebouncedInputProps {
  label: string;
  value: string;
  className: string;
  /** The wait after the last key, in milliseconds. */
  wait: number;
  onCommit: (value: string) => void;
}

/** A search field that commits its value once typing stops. An unmount commits a pending value. */
function DebouncedInput({ label, value, className, wait, onCommit }: DebouncedInputProps): ReactNode {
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
  const read = (next: string): void => {
    setText(next);
    if (pending.current !== null) clearTimeout(pending.current.timer);
    pending.current = null;
    if (wait === 0) {
      commit.current(next);
      return;
    }
    const timer = setTimeout(() => {
      pending.current = null;
      commit.current(next);
    }, wait);
    pending.current = { value: next, timer };
  };
  return <Input className={className} label={label} placeholder={label} type="search" value={text} onChange={(event) => read(event.target.value)} />;
}

/** The width of the name of a select filter on screen, for the space before the value. */
function useNameWidth(look: string): { box: RefObject<HTMLSpanElement | null>; width: number } {
  const box = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const name = box.current?.querySelector<HTMLElement>('.lw-select__label');
    if (!name) return undefined;
    const read = (): void => setWidth(name.offsetWidth);
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(name);
    return () => observer.disconnect();
  }, [look]);
  return { box, width };
}

/**
 * A select with the name of the filter inside its box. With no value it shows the name, or the
 * empty choice when the filter brings one, because that choice may be more than "Any".
 */
function SelectFilter({ filter, values, t, onChange }: Omit<FilterPanelProps, 'word'>): ReactNode {
  const value = values[filter.key] ?? '';
  const options = filter.options ?? [];
  const ownEmpty = options.some((option) => option.value === '');
  const look = value !== '' ? 'set' : ownEmpty ? 'empty' : 'name';
  const { box, width } = useNameWidth(look);
  const style = { '--lw-console-filter-name-width': `${width}px` } as CSSProperties;
  return (
    <span ref={box} className="lw-console-filter lw-console-filter-select" data-look={look} style={style}>
      <Select
        label={filter.label}
        options={options}
        {...(ownEmpty ? {} : { anyLabel: t('console.grid.any') })}
        value={value}
        onChange={(event) => onChange({ [filter.key]: event.target.value })}
      />
    </span>
  );
}

export interface FilterControlsProps {
  filters: readonly GridFilter[];
  /** The noun of the search box, for example `users`. Absent: no search box. */
  search: string | undefined;
  slot: ReactNode;
  state: GridState;
  go: (next: GridState) => void;
  draft: FilterDraft;
  /** True when the filters wait for "Apply". */
  waits: boolean;
  words: FilterWords;
}

function FilterControl({ filter, draft, waits, words }: Pick<FilterControlsProps, 'draft' | 'waits' | 'words'> & { filter: GridFilter }): ReactNode {
  const { t } = words;
  const value = draft.values[filter.key] ?? '';
  const panel: FilterPanelProps = { filter, word: filterWord(filter, draft.values, words), values: draft.values, t, onChange: draft.edit };
  switch (filter.type) {
    case 'chips':
      return <FilterChips className="lw-console-filter" label={filter.label} options={filter.options ?? []} value={value} onChange={(next) => draft.edit({ [filter.key]: next })} />;
    case 'select':
      return <SelectFilter {...panel} />;
    case 'multi':
      return <MultiFilter {...panel} />;
    case 'boolean':
      return <BooleanFilter {...panel} />;
    case 'number-range':
      return <NumberRangeFilter {...panel} />;
    case 'date-range': {
      const { from, to } = rangeKeysOf(filter.key);
      return <GridDateFilter filter={filter} from={draft.values[from]} to={draft.values[to]} t={t} onChange={draft.edit} />;
    }
    default:
      return (
        <DebouncedInput
          className="lw-console-filter lw-console-filter-search"
          label={filter.label}
          value={value}
          wait={waits ? 0 : SEARCH_DEBOUNCE_MS}
          onCommit={(next) => draft.edit({ [filter.key]: next })}
        />
      );
  }
}

/** The search box, one compact control per filter, and the control of the page. */
export function FilterControls(props: FilterControlsProps): ReactNode {
  const { filters, search, state, go, words, slot } = props;
  const searchLabel = search === undefined ? null : words.t('console.grid.search', { noun: search });
  return (
    <>
      {searchLabel === null ? null : (
        <DebouncedInput
          className="lw-console-filter lw-console-filter-search lw-console-grid-search"
          label={searchLabel}
          value={state.filters[SEARCH_KEY] ?? ''}
          wait={SEARCH_DEBOUNCE_MS}
          onCommit={(value) => {
            if ((state.filters[SEARCH_KEY] ?? '') !== value.trim()) go(withFilters(state, { [SEARCH_KEY]: value.trim() }));
          }}
        />
      )}
      {filters.map((filter) => (
        <FilterControl key={filter.key} filter={filter} {...props} />
      ))}
      {slot}
    </>
  );
}

/** The buttons of the apply mode: "Reset" while a change waits, and "Apply" with the count of the changed filters. */
export function ApplyButtons({ draft, t }: { draft: FilterDraft; t: Translate }): ReactNode {
  const { changed } = draft;
  return (
    <div className="lw-console-filter-apply">
      {changed === 0 ? null : (
        <Button variant="ghost" size="sm" onClick={draft.reset}>
          {t('console.grid.resetFilters')}
        </Button>
      )}
      <Button variant={changed === 0 ? 'outline' : 'primary'} size="sm" disabled={changed === 0} onClick={draft.apply}>
        {t('console.grid.applyFilters')}
        {changed === 0 ? null : <span className="lw-console-filter-changed">{changed}</span>}
      </Button>
    </div>
  );
}

export interface ActiveFiltersProps {
  filters: readonly GridFilter[];
  active: readonly ActiveFilter[];
  onRemove: (patch: FilterPatch) => void;
  t: Translate;
}

/** One chip per set filter with a remove button, then "Clear all". It draws nothing with no filter set. */
export function ActiveFilters({ filters, active, onRemove, t }: ActiveFiltersProps): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  /** The place of the chip that a press removed. The focus goes to the chip that takes the place. */
  const removed = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (removed.current === null) return;
    const buttons = root.current?.querySelectorAll<HTMLElement>('.lw-console-active-remove') ?? [];
    buttons[Math.min(removed.current, buttons.length - 1)]?.focus();
    removed.current = null;
  }, [active.length]);
  if (active.length === 0) return null;
  return (
    <div ref={root} className="lw-console-active-filters" role="group" aria-label={t('console.grid.activeFilters')}>
      {active.map((filter, i) => (
        <span key={filter.id} className="lw-console-active-filter" data-filter={filter.id}>
          <span className="lw-console-active-text">
            {`${filter.label}: `}
            <span className="lw-console-active-value">{filter.value}</span>
          </span>
          <button
            type="button"
            className="lw-console-active-remove"
            aria-label={t('console.grid.removeFilter', { filter: `${filter.label}: ${filter.value}` })}
            onClick={() => {
              removed.current = i;
              onRemove(filter.remove);
            }}
          >
            <X aria-hidden="true" />
          </button>
        </span>
      ))}
      <button type="button" className="lw-console-active-clear" onClick={() => onRemove(Object.assign({}, ...filters.map(clearFilter)) as FilterPatch)}>
        {t('console.grid.clearAll')}
      </button>
    </div>
  );
}
