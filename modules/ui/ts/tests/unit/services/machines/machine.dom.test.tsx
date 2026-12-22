// One key script drives a kit machine alone, then the Solid and the React control that binds it.
// Each kit must render the state that the machine gives after each key.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ComboboxMachine } from '../../../../src/services/machines/combobox.mts';
import { MenuMachine } from '../../../../src/services/machines/menu.mts';
import { CASE_DATA, log } from '../../../support/cases.mts';
import { kits, press, type } from '../../../support/kits.mts';

let container: HTMLElement;
let unmount: (() => void) | undefined;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  log.length = 0;
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
  container.remove();
});

function $(selector: string): HTMLElement {
  const el = container.querySelector<HTMLElement>(selector);
  if (el === null) throw new Error(`no element ${selector} in ${container.innerHTML}`);
  return el;
}

/** The trigger key first: the menu opens there, and every later key goes to the list. */
const MENU_KEYS = ['ArrowDown', 'ArrowDown', 'End', 'ArrowUp', 'Escape', 'ArrowUp', 'Enter'];

interface MenuView {
  open: boolean;
  active: number;
}

function menuByMachine(): { states: MenuView[]; chosen: string[] } {
  const chosen: string[] = [];
  const items = CASE_DATA.menu.map((item) => ({ ...item, onSelect: () => chosen.push(item.id) }));
  const m = new MenuMachine(
    () => items,
    () => undefined,
  );
  const states = MENU_KEYS.map((key) => {
    if (m.state().open) m.listKey({ key });
    else m.triggerKey(key);
    return { open: m.state().open, active: m.state().path[0] ?? -1 };
  });
  return { states, chosen };
}

/** The menu state that the DOM shows: the expanded trigger and the focused item. */
function menuOnScreen(): MenuView {
  const open = $('.lw-menu__trigger').getAttribute('aria-expanded') === 'true';
  const items = Array.from(container.querySelectorAll('[role="menuitem"]'));
  return { open, active: open ? items.indexOf(document.activeElement as Element) : -1 };
}

const COMBO_KEYS = ['ArrowDown', 'ArrowDown', 'ArrowUp', 'Escape', 'ArrowDown', 'Enter'];

interface ComboView {
  open: boolean;
  active: string | undefined;
  value: string | null;
}

function comboByMachine(query: string): ComboView[] {
  let value: string | null = 'zrh';
  const m = new ComboboxMachine(() => ({ options: CASE_DATA.cities, onChange: (v: string) => (value = v) }));
  m.type(query);
  const view = (): ComboView => ({ open: m.state().open, active: m.state().open ? m.shown()[m.state().active]?.label : undefined, value });
  return [
    view(),
    ...COMBO_KEYS.map((key) => {
      m.key(key);
      return view();
    }),
  ];
}

function comboOnScreen(): ComboView {
  const box = $('[role="combobox"]');
  const id = box.getAttribute('aria-activedescendant');
  return {
    open: box.getAttribute('aria-expanded') === 'true',
    active: id === null ? undefined : (document.getElementById(id)?.textContent ?? undefined),
    value: $('#chosen').textContent,
  };
}

describe.each(kits)('%s kit renders a kit machine', (_kit, mount) => {
  it('shows the menu state of the MenuMachine after each key', async () => {
    const expected = menuByMachine();
    unmount = await mount('menu', container);
    $('.lw-menu__trigger').focus();
    const seen: MenuView[] = [];
    for (const key of MENU_KEYS) {
      await press(key);
      seen.push(menuOnScreen());
    }
    expect(seen).toEqual(expected.states);
    expect(log).toEqual(expected.chosen);
  });

  it('shows the list state of the ComboboxMachine after each key', async () => {
    const expected = comboByMachine('b');
    unmount = await mount('searchHarness', container);
    const box = $('[role="combobox"]') as HTMLInputElement;
    box.focus();
    await type(box, 'b');
    const seen = [comboOnScreen()];
    for (const key of COMBO_KEYS) {
      await press(key);
      seen.push(comboOnScreen());
    }
    expect(seen).toEqual(expected);
  });
});
