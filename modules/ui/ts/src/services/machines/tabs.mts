// The state machine of the tabs (WAI-ARIA tabs pattern with automatic activation).
import { type Orientation, rovingIndex } from '../keys.mts';
import { KitMachine } from './machine.mts';

export interface TabsMachineItem {
  id: string;
  disabled?: boolean;
}

export interface TabsMachineProps {
  items: readonly TabsMachineItem[];
  /** The selected tab when the parent owns it. */
  value?: string | undefined;
  defaultValue?: string | undefined;
  onChange?: ((id: string) => void) | undefined;
  /** A vertical list also takes ArrowUp and ArrowDown. Default `horizontal`. */
  orientation?: Orientation | undefined;
}

/** The arrow keys, Home and End select the next enabled tab. The parent value wins over the own one. */
export class TabsMachine extends KitMachine<{ own: string }> {
  constructor(private readonly props: () => TabsMachineProps) {
    const p = props();
    super({ own: p.defaultValue ?? p.items.find((item) => !item.disabled)?.id ?? '' });
  }

  selected(): string {
    return this.props().value ?? this.state().own;
  }

  select(id: string): void {
    this.set({ own: id });
    this.props().onChange?.(id);
  }

  /** Selects the tab that `key` moves to. Gives its index for the focus, or null for another key. */
  key(key: string): number | null {
    const { items, orientation } = this.props();
    const off = (i: number): boolean => items[i]?.disabled === true;
    const current = items.findIndex((item) => item.id === this.selected());
    // A vertical list turns to a row on a narrow screen, so the sideways arrows work in both.
    const across = rovingIndex(key, current, items.length, off);
    const next = across ?? (orientation === 'vertical' ? rovingIndex(key, current, items.length, off, 'vertical') : null);
    const item = next === null ? undefined : items[next];
    if (next === null || item === undefined) return null;
    this.select(item.id);
    return next;
  }
}
