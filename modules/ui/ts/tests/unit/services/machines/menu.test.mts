import { beforeEach, describe, expect, it } from 'vitest';
import { MENU_HOVER_MS, MENU_TYPE_MS, type MenuClock, MenuMachine, type MenuPath } from '../../../../src/services/machines/menu.mts';
import type { MenuEntryOf } from '../../../../src/services/menu-entries.mts';

const item = (label: string, more: Partial<MenuEntryOf<string>> = {}): MenuEntryOf<string> => ({ id: label, label, onSelect: () => undefined, ...more }) as MenuEntryOf<string>;

const ITEMS: Array<MenuEntryOf<string>> = [
  item('Save'),
  item('Send now', { disabled: true }),
  { kind: 'separator' },
  { kind: 'sub', id: 'share', label: 'Share', items: [item('Mail'), item('Link')] },
  item('Send later'),
];

const LABELS: Record<string, string> = { 0: 'Save', 1: 'Send now', 3: 'Share', '3.0': 'Mail', '3.1': 'Link', 4: 'Send later' };

let time: number;
let timers: Array<{ at: number; fn: () => void }>;
let m: MenuMachine;

/** Moves the clock and runs the timers that end on the way. */
function advance(ms: number): void {
  time += ms;
  const due = timers.filter((timer) => timer.at <= time);
  timers = timers.filter((timer) => timer.at > time);
  for (const timer of due) timer.fn();
}

beforeEach(() => {
  time = 10_000;
  timers = [];
  const clock: MenuClock = {
    now: () => time,
    setTimer: (fn, ms) => {
      const timer = { at: time + ms, fn };
      timers.push(timer);
      return timer;
    },
    clearTimer: (handle) => void (timers = timers.filter((timer) => timer !== handle)),
  };
  m = new MenuMachine(() => ITEMS, () => undefined, (path) => LABELS[path.join('.')] ?? '', clock);
  m.openAt('Home');
});

const path = (): MenuPath => m.state().path;
const type = (text: string): void => {
  for (const key of text) m.listKey({ key });
};

describe('MenuMachine type-ahead', () => {
  it('steps through the rows of one repeated letter and skips a disabled row', () => {
    type('s');
    expect(path()).toEqual([3]);
    type('s');
    expect(path()).toEqual([4]);
    type('s');
    expect(path()).toEqual([0]);
  });

  it('joins letters and a space into a word, and starts a new word after a pause', () => {
    type('send l');
    expect(path()).toEqual([4]);
    advance(MENU_TYPE_MS);
    type('sh');
    expect(path()).toEqual([3]);
  });

  it('stays on its row when no label matches', () => {
    type('x');
    expect(path()).toEqual([0]);
  });
});

describe('MenuMachine pointer', () => {
  it('opens a sub-menu after the rest and not before it', () => {
    m.hover([3]);
    advance(MENU_HOVER_MS - 1);
    expect(path()).toEqual([3]);
    m.hover([3]);
    advance(1);
    expect(path()).toEqual([3, -1]);
  });

  it('keeps an open sub-menu while the pointer crosses another row into it', () => {
    m.hover([3]);
    advance(MENU_HOVER_MS);
    m.hover([4]);
    advance(MENU_HOVER_MS - 1);
    m.hold();
    advance(MENU_HOVER_MS);
    expect(path()).toEqual([3, -1]);
    m.hover([4]);
    advance(MENU_HOVER_MS);
    expect(path()).toEqual([4]);
  });

  it('opens nothing after a close during the rest', () => {
    m.hover([3]);
    m.close(false);
    advance(MENU_HOVER_MS);
    expect(m.state()).toMatchObject({ open: false, path: [] });
  });
});

describe('MenuMachine levels', () => {
  it('closes a sub-menu that the pointer opened with one Escape and the menu with the next', () => {
    m.hover([3]);
    advance(MENU_HOVER_MS);
    expect(m.listKey({ key: 'Escape' })).toBe('consumed');
    expect(path()).toEqual([3]);
    expect(m.listKey({ key: 'Escape' })).toBe('consumed');
    expect(m.state().open).toBe(false);
  });

  it('takes the keys at a row that got the focus without a key', () => {
    m.focusAt([3]);
    m.listKey({ key: 'ArrowRight' });
    expect(path()).toEqual([3, 0]);
  });

  it('keeps its row when a disabled row or no row gets the focus', () => {
    m.focusAt([1]);
    m.focusAt(null);
    expect(path()).toEqual([0]);
  });

  it('ignores ArrowRight on a row without a sub-menu and ArrowLeft in the first level', () => {
    expect([m.listKey({ key: 'ArrowRight' }), m.listKey({ key: 'ArrowLeft' })]).toEqual(['ignored', 'ignored']);
  });
});
