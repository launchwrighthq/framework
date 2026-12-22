/** @jsxImportSource solid-js */
import ChevronsUpDown from 'lucide-solid/icons/chevrons-up-down';
import Search from 'lucide-solid/icons/search';
import X from 'lucide-solid/icons/x';
import { type Accessor, createEffect, createMemo, createUniqueId, For, onCleanup, Show, type JSX } from 'solid-js';
import { ComboboxMachine, type ComboboxState } from '../../services/machines/combobox.mts';
import { applyKey } from '../../services/machines/machine.mts';
import type { OptionPage, OptionSearch } from '../../services/machines/option-source.mts';
import { placePanel } from '../../services/placement.mts';
import { keepFocus } from '../../services/select-dom.mts';
import { cx, useKitClass, useKitText } from './context.tsx';
import { bindKitMachine } from './machine.mts';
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
  class?: string;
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

/** The machine with its state and its options as signals. */
interface Pick {
  m: ComboboxMachine<SearchOption>;
  state: Accessor<ComboboxState<SearchOption>>;
  shown: Accessor<SearchOption[]>;
}

interface ChipsProps {
  pick: Pick;
  id: string;
  values: readonly string[];
  max: number;
  disabled: boolean;
  onRemove: (value: string) => void;
}

function Chips(props: ChipsProps): JSX.Element {
  const k = useKitClass('combobox');
  const words = useKitText();
  const labelOf = (value: string): string => {
    props.pick.state();
    return props.pick.m.optionOf(value)?.label ?? value;
  };
  const folded = (): readonly string[] => props.values.slice(props.max);
  return (
    <span id={props.id} class={k('chips')}>
      <For each={props.values.slice(0, props.max)}>
        {(value) => (
          <span class={k('chip')}>
            <span class={k('chip-label')}>{labelOf(value)}</span>
            <button type="button" class={k('remove')} aria-label={words.remove(labelOf(value))} disabled={props.disabled} onClick={() => props.onRemove(value)}>
              <X aria-hidden="true" />
            </button>
          </span>
        )}
      </For>
      <Show when={folded().length > 0}>
        <span class={cx(k('chip'), k('fold'))} title={folded().map(labelOf).join(', ')}>
          {`+${folded().length}`}
        </span>
      </Show>
    </span>
  );
}

function SearchRow(props: { p: PickFieldProps; pick: Pick; listId: string; ref: (el: HTMLInputElement) => void }): JSX.Element {
  const k = useKitClass('combobox');
  const words = useKitText();
  const { m, state, shown } = props.pick;
  const hint = (): string => props.p.searchPlaceholder ?? words.search;
  return (
    <div class={k('search')}>
      <Search aria-hidden="true" />
      <input
        ref={props.ref}
        type="text"
        role="combobox"
        class={k('search-field')}
        aria-label={hint()}
        placeholder={hint()}
        aria-expanded="true"
        aria-controls={props.listId}
        aria-autocomplete="list"
        aria-activedescendant={shown()[state().active] ? optionId(props.listId, state().active) : undefined}
        autocomplete="off"
        value={state().query}
        onInput={(event) => m.type(event.currentTarget.value)}
        onKeyDown={(event) => applyKey(event, m.key(event.key))}
      />
      <Show when={state().searching}>
        <span class={k('spinner')} aria-hidden="true" />
      </Show>
    </div>
  );
}

/** What stands under the options: the loading row, a failed read or an empty result. */
function ListNote(props: { p: PickFieldProps; pick: Pick }): JSX.Element {
  const k = useKitClass('combobox');
  const words = useKitText();
  const { state, shown } = props.pick;
  const none = (): boolean => shown().length === 0 && !state().searching && !state().failed;
  const empty = (): string => {
    const { emptyText } = props.p;
    return typeof emptyText === 'function' ? emptyText(state().query) : (emptyText ?? words.noMatch);
  };
  return (
    <div role="status">
      <Show when={state().more}>
        <div class={k('more')}>
          <span class={k('spinner')} aria-hidden="true" />
          {words.loadingMore}
        </div>
      </Show>
      <Show when={state().failed}>
        <div class={k('empty')}>{words.loadFailed}</div>
      </Show>
      <Show when={none()}>
        <div class={k('empty')}>{empty()}</div>
      </Show>
    </div>
  );
}

function Foot(props: { count: number; onClear: () => void }): JSX.Element {
  const k = useKitClass('combobox');
  const words = useKitText();
  return (
    <div class={k('foot')}>
      <span>{words.selected(props.count)}</span>
      <button type="button" class={k('foot-clear')} onClick={() => props.onClear()}>
        {words.clear}
      </button>
    </div>
  );
}

const sameItems = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((item, i) => item === b[i]);

/** The machine and the elements of the field. The open panel takes the focus, and a close gives it back. */
function createPick(p: PickFieldProps) {
  const at: { control?: HTMLDivElement; panel?: HTMLDivElement; field?: HTMLInputElement; search?: HTMLInputElement } = {};
  const m = new ComboboxMachine<SearchOption>(
    () => ({ options: p.options, values: p.values, multiple: p.multiple, onChange: (value) => p.onPick(value), search: p.search, onEndReached: p.onEndReached }),
    () => {
      if (at.panel?.contains(document.activeElement)) at.field?.focus();
    },
  );
  const state = bindKitMachine(m);
  const open = (): boolean => state().open;
  const shown = createMemo<SearchOption[]>(() => (open() ? m.shown() : []), [], { equals: sameItems });
  const isOpen = createMemo(open);
  createEffect(() => {
    if (!isOpen() || !at.control || !at.panel) return;
    onCleanup(placePanel(at.control, at.panel, { matchWidth: true }));
    at.search?.focus();
  });
  onCleanup(() => m.dispose());
  // On a change of the choice a chip or a clear button can go away with the focus on it.
  const refocus = (): void => (m.state().open ? at.search : at.field)?.focus();
  const pick: Pick = { m, state, shown };
  return { at, pick, open, refocus };
}

interface ClosedInputProps {
  p: PickFieldProps;
  pick: Pick;
  id: string;
  listId: string;
  /** The field shows chips, so it names them and shows no placeholder. */
  chips: boolean;
  ref: (el: HTMLInputElement) => void;
}

/** The input of the closed field. It shows the label of the one choice, and a letter opens the list. */
function ClosedInput(props: ClosedInputProps): JSX.Element {
  const k = useKitClass('combobox');
  const { m, state, shown } = props.pick;
  const one = (): string => {
    state();
    const first = props.p.values[0];
    return props.p.multiple || first === undefined ? '' : (m.optionOf(first)?.label ?? first);
  };
  return (
    <input
      ref={props.ref}
      id={props.id}
      type="text"
      class={k('field')}
      role="combobox"
      aria-expanded={state().open ? 'true' : 'false'}
      aria-controls={props.listId}
      aria-autocomplete="list"
      aria-activedescendant={shown()[state().active] ? optionId(props.listId, state().active) : undefined}
      aria-describedby={props.chips ? `${props.id}-chips` : undefined}
      autocomplete="off"
      disabled={props.p.disabled}
      placeholder={props.chips ? undefined : props.p.placeholder}
      value={one()}
      onInput={(event) => {
        m.type(event.currentTarget.value);
        // The text belongs to the search field: this field keeps the label of the choice.
        event.currentTarget.value = one();
      }}
      onKeyDown={(event) => applyKey(event, m.fieldKey(event))}
    />
  );
}

/** The closed field and the panel of a searchable list, for one value or for several as chips. */
export function PickField(p: PickFieldProps): JSX.Element {
  const k = useKitClass('combobox');
  const list = useKitClass('option-list');
  const words = useKitText();
  const fieldId = p.id ?? createUniqueId();
  const listId = `${fieldId}-list`;
  const { at, pick, open, refocus } = createPick(p);
  const { m, state, shown } = pick;
  const chips = (): boolean => Boolean(p.multiple) && p.values.length > 0;
  const clear = (): void => {
    p.onClear?.();
    refocus();
  };
  return (
    <div
      class={cx(k('root'), p.class)}
      onFocusOut={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) m.close();
      }}
    >
      <label class={k('label', p.labelHidden && 'hidden')} for={fieldId} onMouseDown={keepFocus}>
        {p.label}
      </label>
      <div
        ref={(el) => (at.control = el)}
        class={k('control', open() && 'open', p.disabled && 'disabled')}
        onMouseDown={keepFocus}
        onClick={(event) => {
          if (!p.disabled && !event.target.closest('button')) m.toggle();
        }}
      >
        <Show when={chips()}>
          <Chips
            pick={pick}
            id={`${fieldId}-chips`}
            values={p.values}
            max={p.maxChips ?? 2}
            disabled={p.disabled ?? false}
            onRemove={(value) => {
              p.onPick(value);
              refocus();
            }}
          />
        </Show>
        <ClosedInput p={p} pick={pick} id={fieldId} listId={listId} chips={chips()} ref={(el) => (at.field = el)} />
        <Show when={p.values.length > 1 && !p.disabled}>
          <button type="button" class={k('clear')} aria-label={words.clear} onClick={clear}>
            <X aria-hidden="true" />
          </button>
        </Show>
        <ChevronsUpDown class={k('chevron')} aria-hidden="true" />
      </div>
      <div ref={(el) => (at.panel = el)} class={list('panel')} hidden={!open()} onMouseDown={keepFocus}>
        <Show when={open()}>
          <SearchRow p={p} pick={pick} listId={listId} ref={(el) => (at.search = el)} />
        </Show>
        <OptionList
          id={listId}
          label={p.label}
          options={shown()}
          active={state().active}
          picked={(value) => p.values.includes(value)}
          multiple={p.multiple ?? false}
          boxes={p.boxes ?? false}
          class={cx(k('list'), p.listClass)}
          optionClass={(on) => cx(k('option', on && 'active'), p.optionClass?.())}
          onChoose={(index) => m.choose(shown()[index])}
          onHover={(index) => m.hover(index)}
          onEnd={open() && p.onEndReached ? () => m.endReached() : undefined}
        />
        <Show when={open()}>
          <ListNote p={p} pick={pick} />
          <Show when={chips()}>
            <Foot count={p.values.length} onClear={clear} />
          </Show>
        </Show>
      </div>
    </div>
  );
}
