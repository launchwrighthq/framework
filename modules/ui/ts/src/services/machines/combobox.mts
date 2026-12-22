// The state machine of the searchable select and the multi-select (WAI-ARIA combobox pattern with a list box).
import { filterOptions } from '../kit-rules.mts';
import { enabledRows, type OptionRow } from '../option-rows.mts';
import type { KeyPress } from './listbox.mts';
import { type KeyOutcome, KitMachine } from './machine.mts';
import { OptionSource, type OptionSourceProps, type OptionSourceState, SEARCH_PAUSE_MS } from './option-source.mts';

export interface ComboboxOption extends OptionRow {
  keywords?: readonly string[];
}

export interface ComboboxProps<O extends ComboboxOption> extends OptionSourceProps<O> {
  options: readonly O[];
  /** Gets the option of a choice. With `multiple` it is the option to add or to remove. */
  onChange: (value: string) => void;
  /** The chosen values. The list opens on the first of them. */
  values?: readonly string[] | undefined;
  /** A choice keeps the list open. */
  multiple?: boolean | undefined;
}

export interface ComboboxState<O = ComboboxOption> extends OptionSourceState<O> {
  open: boolean;
  query: string;
  /** The index of the active option in `shown()`. */
  active: number;
}

/**
 * Typing filters the options, the arrow keys move the active option and skip a disabled one,
 * Enter chooses it, and Escape closes the list. A close clears the query. With `search` the caller
 * answers the query, and nothing is filtered here.
 */
export class ComboboxMachine<O extends ComboboxOption> extends KitMachine<ComboboxState<O>> {
  private readonly source: OptionSource<O>;
  /** Every option an answer gave, so a chosen value keeps its label after the next search. */
  private readonly known = new Map<string, O>();

  /** `focusField` runs before each close, while the search field with the focus is still there. */
  constructor(
    private readonly props: () => ComboboxProps<O>,
    private readonly focusField: () => void = () => undefined,
  ) {
    super({ open: false, query: '', active: 0, found: null, searching: false, more: false, failed: false });
    this.source = new OptionSource<O>(props, (patch) => this.answer(patch));
  }

  /** The options that match the query, in their order. */
  shown(): O[] {
    const { query, found } = this.state();
    if (found !== null) return [...found];
    return this.props().search === undefined ? filterOptions(this.props().options, query) : [...this.props().options];
  }

  /** The option of a chosen value, also when the last answer does not hold it. */
  optionOf(value: string): O | undefined {
    return this.props().options.find((o) => o.value === value) ?? this.known.get(value);
  }

  openList(): void {
    if (this.state().open) return;
    const { values = [] } = this.props();
    const chosen = this.shown().findIndex((o) => !o.disabled && values.includes(o.value));
    this.set({ open: true, active: chosen >= 0 ? chosen : this.first() });
    this.source.ask('');
  }

  close(): void {
    if (!this.state().open) return;
    this.focusField();
    this.source.stop();
    this.set({ open: false, query: '', found: null, searching: false, more: false, failed: false });
  }

  /** The click on the field. */
  toggle(): void {
    if (this.state().open) this.close();
    else this.openList();
  }

  /** The text of the field changed: the list opens on the first enabled match. */
  type(text: string): void {
    this.set({ query: text, open: true });
    this.source.ask(text, SEARCH_PAUSE_MS);
    this.set({ active: this.first() });
  }

  hover(index: number): void {
    if (index !== this.state().active && !this.shown()[index]?.disabled) this.set({ active: index });
  }

  choose(option: O | undefined): void {
    if (option === undefined || option.disabled) return;
    this.known.set(option.value, option);
    this.props().onChange(option.value);
    if (!this.props().multiple) this.close();
  }

  /** The end of the list shows. */
  endReached(): void {
    const { open, query, searching, more } = this.state();
    if (open && !searching && !more) this.source.next(query, this.shown());
  }

  /** Aborts the read that runs. The view calls it when it goes away. */
  dispose(): void {
    this.source.stop();
  }

  key(key: string): KeyOutcome {
    const { open, active, query } = this.state();
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (open) this.step(key === 'ArrowDown' ? 1 : -1);
      else this.openList();
      return 'handled';
    }
    if (!open) return 'ignored';
    if (key === 'Enter') {
      this.choose(this.shown()[active]);
      return 'handled';
    }
    if (key === 'Escape') {
      this.close();
      return 'consumed';
    }
    const last = this.props().multiple ? this.props().values?.at(-1) : undefined;
    if (key === 'Backspace' && query === '' && last !== undefined) {
      this.props().onChange(last);
      return 'handled';
    }
    return 'ignored';
  }

  /**
   * A key on the closed field. A letter opens the list and stays unhandled, so the browser writes
   * it into the search field, which has the focus by then.
   */
  fieldKey(press: KeyPress): KeyOutcome {
    const { key, altKey, ctrlKey, metaKey } = press;
    if (this.state().open || altKey || ctrlKey || metaKey) return this.key(key);
    if (key === ' ' || key === 'Backspace' || key === 'Delete') {
      this.openList();
      return 'handled';
    }
    if (key.length === 1) {
      this.openList();
      return 'ignored';
    }
    return this.key(key);
  }

  private answer(patch: Partial<OptionSourceState<O>>): void {
    const fresh = this.state().searching && patch.searching === false;
    for (const option of patch.found ?? []) this.known.set(option.value, option);
    this.set(patch as Partial<ComboboxState<O>>);
    if (fresh) this.set({ active: this.first() });
  }

  private first(): number {
    return enabledRows(this.shown())[0] ?? 0;
  }

  private step(by: 1 | -1): void {
    const list = enabledRows(this.shown());
    if (list.length === 0) return;
    const at = list.indexOf(this.state().active);
    const next = at < 0 ? 0 : (at + by + list.length) % list.length;
    this.set({ active: list[next] as number });
  }
}
