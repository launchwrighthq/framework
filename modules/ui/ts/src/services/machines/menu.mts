// The state machine of the menu button and its sub-menus (WAI-ARIA menu button pattern).
import { rovingIndex } from '../keys.mts';
import type { MenuEntryOf, MenuRowOf } from '../menu-entries.mts';
import { type KeyOutcome, KitMachine } from './machine.mts';

/** The place of a row: its index at each open level, from the first menu to the row's own. */
export type MenuPath = readonly number[];

export interface MenuState {
  open: boolean;
  /**
   * The focused index of each open level. A last index of -1 is a level with no focus in it: a
   * sub-menu that the pointer opened, or a menu with no row to focus.
   */
  path: MenuPath;
  /** The pointer moved the focus, so the focus must not scroll the list under it. */
  pointer: boolean;
}

/** The part of a keyboard event that the menu reads. */
export interface MenuKey {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

/** How a row was chosen. */
export type MenuChoice = 'click' | 'Enter' | ' ';

/** The pointer rest that opens a sub-menu, and the time to cross other rows on the way into one, in ms. */
export const MENU_HOVER_MS = 120;
/** The pause that starts a new type-ahead word, in ms. */
export const MENU_TYPE_MS = 500;

/** The timers of the menu, for a test that moves them by hand. */
export interface MenuClock {
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
}

const SYSTEM_CLOCK: MenuClock = {
  now: Date.now,
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export const menuPathKey = (path: MenuPath): string => path.join('.');

/** The key of the row that holds the focus. Empty when no row does. */
export function menuFocusKey({ path }: MenuState): string {
  return menuPathKey(path.at(-1) === -1 ? path.slice(0, -1) : path);
}

/** True when the sub-menu of the row at `key` is open. */
export function menuExpanded({ path }: MenuState, key: string): boolean {
  return menuPathKey(path).startsWith(`${key}.`);
}

function isRow(entry: MenuEntryOf<unknown> | undefined): entry is MenuRowOf<unknown> {
  return entry !== undefined && entry.kind !== 'separator' && entry.kind !== 'group';
}

const isSkipped = (entry: MenuEntryOf<unknown> | undefined): boolean => !isRow(entry) || entry.disabled === true;

const lastOf = (path: MenuPath): number => path.at(-1) ?? -1;

/** The first or the last row of `entries` that takes the focus, or -1. */
function edgeOf(entries: ReadonlyArray<MenuEntryOf<unknown>>, key: 'Home' | 'End'): number {
  return rovingIndex(key, -1, entries.length, (i) => isSkipped(entries[i])) ?? -1;
}

/**
 * Enter, Space and ArrowDown on the trigger open the menu on the first row, ArrowUp on the last.
 * In the menu the arrow keys, Home, End and typed letters move and skip a disabled row, Enter and
 * Space choose, ArrowRight and ArrowLeft open and close a sub-menu, Escape closes one level, and
 * Tab closes the menu.
 */
export class MenuMachine extends KitMachine<MenuState> {
  private pending: { key: string; timer: unknown } | null = null;
  private typed = { text: '', at: 0 };

  constructor(
    private readonly items: () => ReadonlyArray<MenuEntryOf<unknown>>,
    private readonly focusTrigger: () => void,
    private readonly textOf: (path: MenuPath) => string = () => '',
    private readonly clock: MenuClock = SYSTEM_CLOCK,
  ) {
    super({ open: false, path: [], pointer: false });
  }

  openAt(key: 'Home' | 'End'): void {
    this.hold();
    this.typed = { text: '', at: 0 };
    this.set({ path: [edgeOf(this.items(), key)], open: true, pointer: false });
  }

  close(refocus: boolean): void {
    this.hold();
    this.set({ open: false, path: [], pointer: false });
    if (refocus) this.focusTrigger();
  }

  /** The click on the trigger. */
  toggle(): void {
    if (this.state().open) this.close(false);
    else this.openAt('Home');
  }

  choose(path: MenuPath, by: MenuChoice): void {
    const entry = this.entriesAt(path)[lastOf(path)];
    if (!isRow(entry) || entry.disabled) return;
    if (entry.unavailable) {
      this.move(path);
      return;
    }
    if (entry.kind === 'sub') {
      if (by !== 'click') this.move([...path, edgeOf(entry.items, 'Home')]);
      else if (!menuExpanded(this.state(), menuPathKey(path))) this.move([...path, -1]);
      return;
    }
    const stays = (entry.kind === 'check' && by !== 'Enter') || (entry.kind === 'radio' && by === ' ');
    if (stays) this.move(path);
    else this.close(true);
    if (entry.kind === 'check') entry.onChange(!entry.checked);
    else entry.onSelect();
  }

  /** The pointer is over the row at `path`. A rest opens its sub-menu. */
  hover(path: MenuPath): void {
    const entry = this.entriesAt(path)[lastOf(path)];
    if (!this.state().open || !isRow(entry) || entry.disabled) return;
    const key = menuPathKey(path);
    if (menuExpanded(this.state(), key)) {
      this.hold();
      return;
    }
    const opens = entry.kind === 'sub' && !entry.unavailable;
    if (this.state().path.length > path.length) {
      // The pointer may cross this row on its way into the open sub-menu.
      this.later(key, () => this.set({ path: opens ? [...path, -1] : path, pointer: true }));
      return;
    }
    if (menuFocusKey(this.state()) !== key) {
      this.hold();
      this.set({ path, pointer: true });
    }
    if (opens) this.later(key, () => this.set({ path: [...path, -1], pointer: true }));
  }

  /** The row at `path` took the focus. A screen reader and a press focus a row with no key. */
  focusAt(path: MenuPath | null): void {
    if (path === null || !this.state().open || menuFocusKey(this.state()) === menuPathKey(path)) return;
    if (!isSkipped(this.entriesAt(path)[lastOf(path)])) this.move(path);
  }

  /** Cancels what the pointer rest would do: the pointer left the list or came into a sub-menu. */
  readonly hold = (): void => {
    if (this.pending !== null) this.clock.clearTimer(this.pending.timer);
    this.pending = null;
  };

  triggerKey(key: string): KeyOutcome {
    if (key === 'Escape' && this.state().open) {
      this.close(true);
      return 'consumed';
    }
    if (key === 'ArrowDown' || key === 'Enter' || key === ' ') this.openAt('Home');
    else if (key === 'ArrowUp') this.openAt('End');
    else return 'ignored';
    return 'handled';
  }

  listKey(event: MenuKey): KeyOutcome {
    const { key } = event;
    if (key === 'Escape') {
      if (!this.closeSub()) this.close(true);
      return 'consumed';
    }
    if (key === 'Tab') {
      this.close(false);
      return 'ignored';
    }
    const path = this.focused();
    if (this.typeAhead(event, path)) return 'handled';
    if (key === 'Enter' || key === ' ') {
      this.choose(path, key);
      return 'handled';
    }
    if (key === 'ArrowLeft') return this.closeSub() ? 'handled' : 'ignored';
    if (key === 'ArrowRight') {
      if (this.entriesAt(path)[lastOf(path)]?.kind !== 'sub') return 'ignored';
      this.choose(path, 'Enter');
      return 'handled';
    }
    const entries = this.entriesAt(path);
    const next = rovingIndex(key, lastOf(path), entries.length, (i) => isSkipped(entries[i]), 'vertical');
    if (next === null) return 'ignored';
    this.move([...path.slice(0, -1), next]);
    return 'handled';
  }

  /** Closes the deepest sub-menu. False when none is open. */
  private closeSub(): boolean {
    const { path } = this.state();
    if (path.length < 2) return false;
    this.move(path.slice(0, -1));
    return true;
  }

  /** Moves to the next row whose label starts with the typed letters. True when the key was a letter. */
  private typeAhead({ key, ctrlKey, metaKey, altKey }: MenuKey, path: MenuPath): boolean {
    if (Array.from(key).length !== 1 || ctrlKey || metaKey || altKey) return false;
    const now = this.clock.now();
    const before = now - this.typed.at < MENU_TYPE_MS ? this.typed.text : '';
    if (key === ' ' && before === '') return false;
    const text = before + key.toLowerCase();
    this.typed = { text, at: now };
    // One letter again and again steps through the rows that start with it.
    const word = new Set(text).size === 1 ? text.slice(0, 1) : text;
    const entries = this.entriesAt(path);
    const from = Math.max(lastOf(path) + (word.length === 1 ? 1 : 0), 0);
    for (let n = 0; n < entries.length; n += 1) {
      const index = (from + n) % entries.length;
      const at = [...path.slice(0, -1), index];
      if (isSkipped(entries[index]) || !this.textOf(at).trim().toLowerCase().startsWith(word)) continue;
      this.move(at);
      break;
    }
    return true;
  }

  /** The path of the level that takes the keys. */
  private focused(): MenuPath {
    const { path } = this.state();
    return path.length > 1 && lastOf(path) === -1 ? path.slice(0, -1) : path;
  }

  /** The entries of the level that holds the last index of `path`. */
  private entriesAt(path: MenuPath): ReadonlyArray<MenuEntryOf<unknown>> {
    let entries = this.items();
    for (const index of path.slice(0, -1)) {
      const entry = entries[index];
      entries = entry?.kind === 'sub' ? entry.items : [];
    }
    return entries;
  }

  private move(path: MenuPath): void {
    this.hold();
    this.set({ path, pointer: false });
  }

  /** Runs `run` after the pointer rest. A second call for the same row keeps the first timer. */
  private later(key: string, run: () => void): void {
    if (this.pending?.key === key) return;
    this.hold();
    const timer = this.clock.setTimer(() => {
      this.pending = null;
      run();
    }, MENU_HOVER_MS);
    this.pending = { key, timer };
  }
}
