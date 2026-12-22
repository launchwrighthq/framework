/** @jsxImportSource react */
import ChevronsUpDown from 'lucide-react/icons/chevrons-up-down';
import Search from 'lucide-react/icons/search';
import X from 'lucide-react/icons/x';
import { type FocusEvent, type ReactNode, type RefObject, useEffect, useId, useLayoutEffect, useRef } from 'react';
import { ComboboxMachine } from '../../services/machines/combobox.mts';
import { applyKey } from '../../services/machines/machine.mts';
import type { OptionPage, OptionSearch } from '../../services/machines/option-source.mts';
import { placePanel } from '../../services/placement.mts';
import { keepFocus } from '../../services/select-dom.mts';
import { cx, useKitClass, useKitText } from './context.tsx';
import { useKitMachine } from './machine.mts';
import { optionId, OptionList, type SelectOption } from './option-list.tsx';
import '../../services/kit-css/select.css';
import '../../services/kit-css/searchable-select.css';

export interface SearchOption extends SelectOption {
  /** More words that find the option, for example a code. */
  keywords?: readonly string[];
}

/** The props that `SearchableSelect` and `MultiSelect` share. */
export interface PickFieldBase {
  label: string;
  /** Keeps the label for a screen reader only, such as in a toolbar. */
  labelHidden?: boolean;
  /** What the closed field shows with nothing chosen. */
  placeholder?: string;
  /** The placeholder and the name of the search field in the list. */
  searchPlaceholder?: string;
  /** The text of an empty result. A function gets the typed text. */
  emptyText?: string | ((query: string) => string);
  id?: string;
  disabled?: boolean;
  className?: string;
}

export interface PickFieldProps extends PickFieldBase {
  options: readonly SearchOption[];
  values: readonly string[];
  /** Gets the option of a choice. With `multiple` it is the option to add or to remove. */
  onPick: (value: string) => void;
  onClear?: () => void;
  multiple?: boolean;
  boxes?: boolean;
  /** How many chips the closed field shows. The others fold into one "+N" chip. */
  maxChips?: number;
  search?: OptionSearch<SearchOption> | undefined;
  onEndReached?: OptionPage<SearchOption> | undefined;
  /** The classes of the owner for the list and its options. */
  listClass?: string;
  optionClass?: () => string;
}

type Machine = ComboboxMachine<SearchOption>;
type InputRef = RefObject<HTMLInputElement | null>;

interface ChipsProps {
  m: Machine;
  id: string;
  values: readonly string[];
  max: number;
  disabled: boolean;
  onRemove: (value: string) => void;
}

function Chips({ m, id, values, max, disabled, onRemove }: ChipsProps): ReactNode {
  const k = useKitClass('combobox');
  const words = useKitText();
  const labelOf = (value: string): string => m.optionOf(value)?.label ?? value;
  const folded = values.slice(max);
  return (
    <span id={id} className={k('chips')}>
      {values.slice(0, max).map((value) => (
        <span key={value} className={k('chip')}>
          <span className={k('chip-label')}>{labelOf(value)}</span>
          <button type="button" className={k('remove')} aria-label={words.remove(labelOf(value))} disabled={disabled} onClick={() => onRemove(value)}>
            <X aria-hidden="true" />
          </button>
        </span>
      ))}
      {folded.length === 0 ? null : (
        <span className={cx(k('chip'), k('fold'))} title={folded.map(labelOf).join(', ')}>
          {`+${folded.length}`}
        </span>
      )}
    </span>
  );
}

function SearchRow({ p, m, listId, field }: { p: PickFieldProps; m: Machine; listId: string; field: InputRef }): ReactNode {
  const k = useKitClass('combobox');
  const words = useKitText();
  const { query, active, searching } = m.state();
  const hint = p.searchPlaceholder ?? words.search;
  return (
    <div className={k('search')}>
      <Search aria-hidden="true" />
      <input
        ref={field}
        type="text"
        role="combobox"
        className={k('search-field')}
        aria-label={hint}
        placeholder={hint}
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={m.shown()[active] ? optionId(listId, active) : undefined}
        autoComplete="off"
        value={query}
        onChange={(event) => m.type(event.target.value)}
        onKeyDown={(event) => applyKey(event, m.key(event.key))}
      />
      {searching ? <span className={k('spinner')} aria-hidden="true" /> : null}
    </div>
  );
}

/** What stands under the options: the loading row, a failed read or an empty result. */
function ListNote({ p, m }: { p: PickFieldProps; m: Machine }): ReactNode {
  const k = useKitClass('combobox');
  const words = useKitText();
  const { query, searching, more, failed } = m.state();
  const none = m.shown().length === 0 && !searching && !failed;
  const empty = typeof p.emptyText === 'function' ? p.emptyText(query) : (p.emptyText ?? words.noMatch);
  return (
    <div role="status">
      {more ? (
        <div className={k('more')}>
          <span className={k('spinner')} aria-hidden="true" />
          {words.loadingMore}
        </div>
      ) : null}
      {failed ? <div className={k('empty')}>{words.loadFailed}</div> : null}
      {none ? <div className={k('empty')}>{empty}</div> : null}
    </div>
  );
}

function Foot({ count, onClear }: { count: number; onClear: () => void }): ReactNode {
  const k = useKitClass('combobox');
  const words = useKitText();
  return (
    <div className={k('foot')}>
      <span>{words.selected(count)}</span>
      <button type="button" className={k('foot-clear')} onClick={onClear}>
        {words.clear}
      </button>
    </div>
  );
}

/** The machine and the elements of the field. The open panel takes the focus, and a close gives it back. */
function usePick(p: PickFieldProps) {
  const control = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const { options, values, multiple, onPick, search: read, onEndReached } = p;
  const m = useKitMachine(
    { options, values, multiple, onChange: onPick, search: read, onEndReached },
    (latest) =>
      new ComboboxMachine<SearchOption>(latest, () => {
        if (panel.current?.contains(document.activeElement)) field.current?.focus();
      }),
  );
  const { open } = m.state();
  useLayoutEffect(() => {
    if (!open || !control.current || !panel.current) return undefined;
    const stop = placePanel(control.current, panel.current, { matchWidth: true });
    search.current?.focus();
    return stop;
  }, [open]);
  useEffect(() => () => m.dispose(), [m]);
  // On a change of the choice a chip or a clear button can go away with the focus on it.
  const refocus = (): void => (open ? search : field).current?.focus();
  return { m, control, panel, field, search, refocus };
}

/** The closed field and the panel of a searchable list, for one value or for several as chips. */
export function PickField(p: PickFieldProps): ReactNode {
  const k = useKitClass('combobox');
  const list = useKitClass('option-list');
  const words = useKitText();
  const auto = useId();
  const fieldId = p.id ?? auto;
  const listId = `${fieldId}-list`;
  const { values, multiple = false, disabled = false } = p;
  const { m, control, panel, field, search, refocus } = usePick(p);
  const { open, active } = m.state();
  const shown = open ? m.shown() : [];
  const first = values[0];
  const one = multiple || first === undefined ? '' : (m.optionOf(first)?.label ?? first);
  const chips = multiple && values.length > 0;
  const clear = (): void => {
    p.onClear?.();
    refocus();
  };
  return (
    <div
      className={cx(k('root'), p.className)}
      onBlur={(event: FocusEvent<HTMLElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget)) m.close();
      }}
    >
      <label className={k('label', p.labelHidden && 'hidden')} htmlFor={fieldId} onMouseDown={keepFocus}>
        {p.label}
      </label>
      <div
        ref={control}
        className={k('control', open && 'open', disabled && 'disabled')}
        onMouseDown={keepFocus}
        onClick={(event) => {
          if (!disabled && !(event.target as Element).closest('button')) m.toggle();
        }}
      >
        {chips ? (
          <Chips
            m={m}
            id={`${fieldId}-chips`}
            values={values}
            max={p.maxChips ?? 2}
            disabled={disabled}
            onRemove={(value) => {
              p.onPick(value);
              refocus();
            }}
          />
        ) : null}
        <input
          ref={field}
          id={fieldId}
          type="text"
          className={k('field')}
          role="combobox"
          aria-expanded={open ? 'true' : 'false'}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={shown[active] ? optionId(listId, active) : undefined}
          aria-describedby={chips ? `${fieldId}-chips` : undefined}
          autoComplete="off"
          disabled={disabled}
          placeholder={chips ? undefined : p.placeholder}
          value={one}
          onChange={(event) => m.type(event.target.value)}
          onKeyDown={(event) => applyKey(event, m.fieldKey(event))}
        />
        {values.length > 1 && !disabled ? (
          <button type="button" className={k('clear')} aria-label={words.clear} onClick={clear}>
            <X aria-hidden="true" />
          </button>
        ) : null}
        <ChevronsUpDown className={k('chevron')} aria-hidden="true" />
      </div>
      <div ref={panel} className={list('panel')} hidden={!open} onMouseDown={keepFocus}>
        {open ? <SearchRow p={p} m={m} listId={listId} field={search} /> : null}
        <OptionList
          id={listId}
          label={p.label}
          options={shown}
          active={active}
          picked={(value) => values.includes(value)}
          multiple={multiple}
          boxes={p.boxes ?? false}
          className={cx(k('list'), p.listClass)}
          optionClass={(on) => cx(k('option', on && 'active'), p.optionClass?.())}
          onChoose={(index) => m.choose(shown[index])}
          onHover={(index) => m.hover(index)}
          onEnd={open && p.onEndReached ? () => m.endReached() : undefined}
        />
        {open ? <ListNote p={p} m={m} /> : null}
        {open && chips ? <Foot count={values.length} onClear={clear} /> : null}
      </div>
    </div>
  );
}
