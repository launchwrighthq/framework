// The state machine of the menu button (WAI-ARIA menu button pattern).
import { rovingIndex } from '../keys.mts';
import { type KeyOutcome, KitMachine } from './machine.mts';

export interface MenuMachineItem {
  onSelect: () => void;
  disabled?: boolean;
}

export interface MenuState {
  open: boolean;
  /** The index of the focused item, or -1 while closed. */
  active: number;
}

/**
 * Enter, Space and ArrowDown on the trigger open the menu on the first item, ArrowUp on the last.
 * In the menu the arrow keys, Home and End move and skip a disabled item, Enter and Space choose,
 * Escape closes and gives the focus back to the trigger, and Tab closes.
 */
export class MenuMachine extends KitMachine<MenuState> {
  constructor(
    private readonly items: () => readonly MenuMachineItem[],
    private readonly focusTrigger: () => void,
  ) {
    super({ open: false, active: -1 });
  }

  openAt(key: 'Home' | 'End'): void {
    const items = this.items();
    this.set({ active: rovingIndex(key, -1, items.length, (i) => items[i]?.disabled === true) ?? -1, open: true });
  }

  close(refocus: boolean): void {
    this.set({ open: false, active: -1 });
    if (refocus) this.focusTrigger();
  }

  /** The click on the trigger. */
  toggle(): void {
    if (this.state().open) this.close(false);
    else this.openAt('Home');
  }

  choose(index: number): void {
    const item = this.items()[index];
    if (item === undefined || item.disabled) return;
    this.close(true);
    item.onSelect();
  }

  triggerKey(key: string): KeyOutcome {
    if (key === 'ArrowDown' || key === 'Enter' || key === ' ') this.openAt('Home');
    else if (key === 'ArrowUp') this.openAt('End');
    else return 'ignored';
    return 'handled';
  }

  listKey(key: string): KeyOutcome {
    if (key === 'Escape') {
      this.close(true);
      return 'handled';
    }
    if (key === 'Tab') {
      this.close(false);
      return 'ignored';
    }
    if (key === 'Enter' || key === ' ') {
      this.choose(this.state().active);
      return 'handled';
    }
    const items = this.items();
    const next = rovingIndex(key, this.state().active, items.length, (i) => items[i]?.disabled === true, 'vertical');
    if (next === null) return 'ignored';
    this.set({ active: next });
    return 'handled';
  }
}
