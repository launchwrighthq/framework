// The state machine of the searchable select (WAI-ARIA combobox pattern with a list box).
import { filterOptions } from '../kit-rules.mts';
import { type KeyOutcome, KitMachine } from './machine.mts';

export interface ComboboxOption {
  value: string;
  label: string;
  disabled?: boolean;
  keywords?: readonly string[];
}

export interface ComboboxProps<O extends ComboboxOption> {
  options: readonly O[];
  onChange: (value: string) => void;
}

export interface ComboboxState {
  open: boolean;
  query: string;
  /** The index of the active option in `shown()`. */
  active: number;
}

/**
 * Typing filters the options, the arrow keys move the active option and skip a disabled one,
 * Enter chooses it, and Escape closes the list. A close clears the query.
 */
export class ComboboxMachine<O extends ComboboxOption> extends KitMachine<ComboboxState> {
  constructor(private readonly props: () => ComboboxProps<O>) {
    super({ open: false, query: '', active: 0 });
  }

  /** The options that match the query, in their order. */
  shown(): O[] {
    return filterOptions(this.props().options, this.state().query);
  }

  openList(): void {
    this.set({ open: true, active: this.enabled()[0] ?? 0 });
  }

  close(): void {
    this.set({ open: false, query: '' });
  }

  /** The click on the field. */
  toggle(): void {
    if (this.state().open) this.close();
    else this.openList();
  }

  /** The text of the field changed: the list opens on the first enabled match. */
  type(text: string): void {
    const first = filterOptions(this.props().options, text).findIndex((o) => !o.disabled);
    this.set({ query: text, open: true, active: Math.max(0, first) });
  }

  choose(option: O | undefined): void {
    if (option === undefined || option.disabled) return;
    this.props().onChange(option.value);
    this.close();
  }

  key(key: string): KeyOutcome {
    const { open, active } = this.state();
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (open) this.step(key === 'ArrowDown' ? 1 : -1);
      else this.openList();
      return 'handled';
    }
    if (key === 'Enter' && open) {
      this.choose(this.shown()[active]);
      return 'handled';
    }
    if (key === 'Escape' && open) {
      this.close();
      return 'consumed';
    }
    return 'ignored';
  }

  private enabled(): number[] {
    return this.shown().flatMap((o, i) => (o.disabled ? [] : [i]));
  }

  private step(by: 1 | -1): void {
    const list = this.enabled();
    if (list.length === 0) return;
    const at = list.indexOf(this.state().active);
    const next = at < 0 ? 0 : (at + by + list.length) % list.length;
    this.set({ active: list[next] as number });
  }
}
