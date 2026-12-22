// The state machine of the select: a native select that opens an own list box (WAI-ARIA select-only combobox).
import { fold } from '../kit-rules.mts';
import { enabledRows, type OptionRow } from '../option-rows.mts';
import { type KeyOutcome, KitMachine } from './machine.mts';

export interface ListboxProps {
  rows: readonly OptionRow[];
  /** The current value of the control. */
  read: () => string;
  pick: (value: string) => void;
}

export interface ListboxState {
  open: boolean;
  /** The index of the active row. */
  active: number;
  /** The value when the list opened. */
  chosen: string | null;
}

/** The parts of a keyboard event that the machine reads. */
export interface KeyPress {
  key: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
}

/** After this pause a letter starts a new type-ahead word, in ms. */
const TYPE_PAUSE_MS = 700;
/** The rows that Page Up and Page Down move. */
const PAGE_ROWS = 10;
const OPEN_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Enter', ' ', 'F4']);

/**
 * Closed: the arrow keys, Enter and Space open the list on the chosen row, Home and End open it on
 * the first and the last row, and a letter picks the next row that starts with it. Open: the arrow
 * keys, Home, End, Page Up, Page Down and letters move and skip a disabled row, Enter, Space and
 * Tab pick, and Escape closes without a pick.
 */
export class ListboxMachine extends KitMachine<ListboxState> {
  private word = '';
  private typedAt = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly props: () => ListboxProps,
    private readonly now: () => number = Date.now,
  ) {
    super({ open: false, active: 0, chosen: null });
  }

  openList(at?: number): void {
    this.set({ open: true, chosen: this.props().read(), active: at ?? this.chosenRow() });
  }

  close(): void {
    if (!this.state().open) return;
    this.word = '';
    this.set({ open: false });
  }

  toggle(): void {
    if (this.state().open) this.close();
    else this.openList();
  }

  hover(index: number): void {
    if (index !== this.state().active && !this.props().rows[index]?.disabled) this.set({ active: index });
  }

  choose(index: number): void {
    const row = this.props().rows[index];
    if (row === undefined || row.disabled) return;
    this.close();
    this.props().pick(row.value);
  }

  press(press: KeyPress): KeyOutcome {
    if (press.ctrlKey || press.metaKey) return 'ignored';
    return this.state().open ? this.openKey(press) : this.closedKey(press);
  }

  private closedKey({ key, altKey }: KeyPress): KeyOutcome {
    const rows = enabledRows(this.props().rows);
    if (key === ' ' && this.typing()) return this.pickTyped(key);
    if (OPEN_KEYS.has(key)) this.openList();
    else if (key === 'Home') this.openList(rows[0]);
    else if (key === 'End') this.openList(rows.at(-1));
    else return key.length === 1 && !altKey ? this.pickTyped(key) : 'ignored';
    return 'handled';
  }

  private openKey({ key, altKey }: KeyPress): KeyOutcome {
    const { active } = this.state();
    if (key === 'Escape') {
      this.close();
      return 'consumed';
    }
    if (key === 'Tab') {
      this.choose(active);
      return 'ignored';
    }
    if (key === 'Enter' || (key === ' ' && !this.typing()) || (altKey && key === 'ArrowUp')) {
      this.choose(active);
      this.close();
      return 'handled';
    }
    const moved = this.moved(key);
    const next = moved === undefined && key.length === 1 && !altKey ? this.typed(key, active) : moved;
    if (next === undefined) return 'ignored';
    if (next !== null) this.set({ active: next });
    return 'handled';
  }

  /** The row that a movement key goes to. The ends do not wrap, as in a native select. */
  private moved(key: string): number | undefined {
    const rows = enabledRows(this.props().rows);
    const steps: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: PAGE_ROWS, PageUp: -PAGE_ROWS, Home: -rows.length, End: rows.length };
    const step = steps[key];
    if (step === undefined) return undefined;
    const at = Math.max(0, rows.indexOf(this.state().active));
    return rows[Math.min(Math.max(at + step, 0), rows.length - 1)];
  }

  private valueRow(): number {
    const { rows, read } = this.props();
    const value = read();
    return rows.findIndex((row) => row.value === value);
  }

  private chosenRow(): number {
    const at = this.valueRow();
    return at >= 0 ? at : (enabledRows(this.props().rows)[0] ?? 0);
  }

  private typing(): boolean {
    return this.word !== '' && this.now() - this.typedAt < TYPE_PAUSE_MS;
  }

  private pickTyped(key: string): KeyOutcome {
    const at = this.typed(key, this.valueRow());
    const row = at === null ? undefined : this.props().rows[at];
    if (row !== undefined) this.props().pick(row.value);
    return 'handled';
  }

  /** The next row that starts with the typed word, or null. One letter again and again goes from match to match. */
  private typed(key: string, current: number): number | null {
    const letter = fold(key);
    this.word = this.typing() ? this.word + letter : letter;
    this.typedAt = this.now();
    const { rows } = this.props();
    const repeated = [...this.word].every((c) => c === letter);
    const word = repeated ? letter : this.word;
    const from = repeated ? current + 1 : Math.max(current, 0);
    for (let step = 0; step < rows.length; step += 1) {
      const index = (from + step) % rows.length;
      const row = rows[index];
      if (row !== undefined && !row.disabled && fold(row.label).startsWith(word)) return index;
    }
    return null;
  }
}
