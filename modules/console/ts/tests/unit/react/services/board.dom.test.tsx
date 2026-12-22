// The dashboard board in jsdom, on four columns: the keyboard and the pointer, the drawer, the Undo
// toast, the widgets of an entity, a read-only board, and what each change saves.
import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, type DashboardLayout, defineWidget, type WidgetDef, type WidgetInput, type WidgetProps } from '../../../../src/react/index.mts';
import { MAX_WIDGETS, WidgetBoard, type WidgetBoardProps } from '../../../../src/react/services/board.tsx';
import { ROW_PX, ROWS_PER_TILE } from '../../../../src/react/services/board-layout.mts';
import { SAVE_DELAY_MS, UNDO_MS } from '../../../../src/react/services/board-state.mts';
import { fakeApi, type FakeCall, meOf, preferenceStore, type Route, Toasts, WithConsole } from '../../../support/dom.tsx';

const LAYOUT = 'dashboard.layout';
const TILE = ROW_PX * ROWS_PER_TILE;
const proto = HTMLElement.prototype;
const offsetParent = Object.getOwnPropertyDescriptor(proto, 'offsetParent') as PropertyDescriptor;

/** Lets each answered read reach the page. The timers of the test stay where they are. */
const settle = (): Promise<void> =>
  act(async () => {
    for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  });
const pass = async (ms: number): Promise<void> => {
  await act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  await settle();
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  // The grid library drags only inside an offset parent, and jsdom has none.
  Object.defineProperty(proto, 'offsetParent', {
    configurable: true,
    get(this: HTMLElement) {
      return this.parentElement;
    },
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Object.defineProperty(proto, 'offsetParent', offsetParent);
});

const widget = (id: string, over: Partial<WidgetInput> = {}): WidgetDef =>
  defineWidget({ id, title: id.toUpperCase(), h: 2, component: ({ entity }: WidgetProps) => <p>{entity === undefined ? `body of ${id}` : `shows ${entity}`}</p>, ...over });
const A = widget('a', { group: 'Traffic', hint: 'Visitors of today' });
const B = widget('b', { group: 'Traffic', span: 2 });
const C = widget('c');

const clients = ['north', 'south'];
function Picker({ value, onChange }: { value: string | null; onChange: (value: string) => void }): ReactNode {
  return clients.map((name) => (
    <button key={name} type="button" aria-pressed={value === name} onClick={() => onChange(name)}>
      {name}
    </button>
  ));
}
const CLIENT = widget('client', { entity: { Picker, Label: ({ entity }) => <em>{`for ${entity}`}</em> } });

interface Mounted {
  calls: FakeCall[];
  /** Each layout that the board saved. */
  puts: () => DashboardLayout[];
}

async function mount(widgets: readonly WidgetDef[], opts: { saved?: unknown; route?: Route; board?: Partial<WidgetBoardProps>; store?: Map<string, unknown> } = {}): Promise<Mounted> {
  const store = opts.store ?? new Map<string, unknown>(opts.saved === undefined ? [] : [[LAYOUT, opts.saved]]);
  const api = fakeApi([...(opts.route === undefined ? [] : [opts.route]), preferenceStore(store)]);
  render(
    <WithConsole me={meOf(['console.enter'])} client={api.client} history={createMemoryHistory('/')}>
      <WidgetBoard widgets={widgets} {...opts.board} />
      <Toasts />
    </WithConsole>,
  );
  await settle();
  return { calls: api.calls, puts: () => api.calls.filter((c) => c.method === 'PUT').map((c) => (c.body as { value: DashboardLayout }).value) };
}

const cells = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-widget]')].map((el) => `${el.dataset.widget} ${el.dataset.cell}`).sort();
const button = (name: string): HTMLElement => screen.getByRole('button', { name });
const click = (name: string): void => void fireEvent.click(button(name));
const keys = (el: HTMLElement, ...names: string[]): void => {
  for (const key of names) fireEvent.keyDown(el, { key });
};
const spoken = (): string | null | undefined => document.querySelector('[aria-live="polite"].lw-console-sr-only')?.textContent;
const placed = (value: DashboardLayout | undefined): string[] | undefined => value?.items?.map((i) => `${i.id} ${i.x},${i.y} ${i.w}x${i.h}`).sort();

async function edit(...args: Parameters<typeof mount>): Promise<Mounted> {
  const mounted = await mount(...args);
  click('Edit layout');
  return mounted;
}

describe('WidgetBoard by keyboard', () => {
  it('moves a widget with Enter, an arrow and Enter, and tells each step to a screen reader', async () => {
    const { puts } = await edit([A, B]);
    const grip = button('Move A');
    keys(grip, 'Enter');
    expect(grip.getAttribute('aria-pressed')).toBe('true');
    expect(spoken()).toBe('A is lifted. The arrow keys move it, Enter drops it and Escape puts it back.');
    keys(grip, 'ArrowDown');
    expect(spoken()).toBe('A: column 1, row 1.');
    keys(grip, 'ArrowRight');
    expect(spoken()).toBe('A: column 2, row 1.');
    expect(cells()).toEqual(['a 1,0 1x2', 'b 1,2 2x2']);
    keys(grip, 'Enter');
    expect(spoken()).toBe('A is dropped.');
    await pass(SAVE_DELAY_MS);
    expect(puts().map(placed)).toEqual([['a 1,0 1x2', 'b 1,2 2x2']]);
  });

  it('sizes a widget from its corner and never under one column and two tiles', async () => {
    const { puts } = await edit([A, B]);
    const corner = button('Resize A');
    keys(corner, ' ', 'ArrowUp', 'ArrowLeft');
    expect(spoken()).toBe('A: 1 \u00d7 2 tiles.');
    keys(corner, 'ArrowDown', 'ArrowRight');
    expect(spoken()).toBe('A: 2 \u00d7 3 tiles.');
    keys(corner, ' ');
    await pass(SAVE_DELAY_MS);
    expect(puts().map(placed)).toEqual([['a 0,0 2x3', 'b 1,3 2x2']]);
  });

  it('puts the widget back on Escape and saves nothing', async () => {
    const { puts } = await edit([A, B]);
    keys(button('Move A'), 'Enter', 'ArrowRight', 'Escape');
    expect(cells()).toEqual(['a 0,0 1x2', 'b 1,0 2x2']);
    expect(spoken()).toBe('A is back at its place.');
    await pass(SAVE_DELAY_MS);
    expect(puts()).toEqual([]);
  });

  it('puts the widget back when the focus goes to another control', async () => {
    await edit([A, B]);
    keys(button('Move A'), 'Enter', 'ArrowRight');
    fireEvent.blur(button('Move A'), { relatedTarget: button('Move B') });
    expect(cells()).toEqual(['a 0,0 1x2', 'b 1,0 2x2']);
    expect(spoken()).toBe('A is back at its place.');
  });
});

describe('WidgetBoard by pointer', () => {
  const press = (el: HTMLElement): void => void fireEvent.mouseDown(el, { button: 0, clientX: 10, clientY: 10 });
  const move = (x: number, y: number): void => void fireEvent.mouseMove(document, { clientX: 10 + x, clientY: 10 + y });

  it('moves a widget by its grip, with the tiles behind it, and saves on the release', async () => {
    const { puts } = await edit([A, B]);
    press(button('Move A'));
    move(5, 5);
    move(330, 5);
    expect(document.querySelector('[data-widget="a"]')?.getAttribute('data-held')).toBe('move');
    expect(document.querySelectorAll('.lw-console-board-tiles [data-tile="taken"]')).toHaveLength(2);
    fireEvent.mouseUp(document, { clientX: 340, clientY: 15 });
    expect(document.querySelector('.lw-console-board-tiles')).toBeNull();
    await pass(SAVE_DELAY_MS);
    expect(puts().map(placed)).toEqual([['a 1,0 1x2', 'b 1,2 2x2']]);
  });

  it('sizes a widget by its corner to whole tiles', async () => {
    const { puts } = await edit([A, B]);
    press(button('Resize A'));
    move(5, 5);
    move(0, TILE);
    fireEvent.mouseUp(document, { clientX: 10, clientY: 10 + TILE });
    await pass(SAVE_DELAY_MS);
    expect(puts().map(placed)).toEqual([['a 0,0 1x3', 'b 1,0 2x2']]);
  });

  it('puts the widget back on Escape during a drag', async () => {
    const { puts } = await edit([A, B]);
    press(button('Move A'));
    move(5, 5);
    move(330, 5);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(cells()).toEqual(['a 0,0 1x2', 'b 1,0 2x2']);
    await pass(SAVE_DELAY_MS);
    expect(puts()).toEqual([]);
  });
});

describe('WidgetBoard saves', () => {
  it('sends several changes as one save 500 ms after the last one', async () => {
    const { puts } = await edit([A, B]);
    const grip = button('Move A');
    keys(grip, 'Enter', 'ArrowRight', 'Enter');
    await pass(SAVE_DELAY_MS - 1);
    keys(grip, 'Enter', 'ArrowRight', 'Enter');
    await pass(SAVE_DELAY_MS - 1);
    expect(puts()).toEqual([]);
    await pass(1);
    expect(puts().map(placed)).toEqual([['a 2,0 1x2', 'b 1,2 2x2']]);
  });

  it('sends a change that waits when the page closes', async () => {
    const { puts } = await edit([A, B]);
    keys(button('Move A'), 'Enter', 'ArrowRight', 'Enter');
    cleanup();
    await settle();
    expect(puts().map(placed)).toEqual([['a 1,0 1x2', 'b 1,2 2x2']]);
  });

  it('keeps the board on screen after a failed save, and Retry sends it again', async () => {
    let refuse = true;
    const { puts } = await edit([A, B], { route: (c) => (c.method === 'PUT' && refuse ? { status: 500, body: { error: { code: 'db.down', message: 'down' } } } : undefined) });
    keys(button('Move A'), 'Enter', 'ArrowRight', 'Enter');
    await pass(SAVE_DELAY_MS);
    expect(screen.getByRole('alert').textContent).toContain('The layout is not saved.');
    expect(cells()).toEqual(['a 1,0 1x2', 'b 1,2 2x2']);
    refuse = false;
    click('Retry');
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(puts()).toHaveLength(2);
  });

  it('draws the default board with no edit mode after a failed read, until Retry reads the layout', async () => {
    let refuse = true;
    const saved: DashboardLayout = { items: [{ id: 'b', x: 0, y: 0, w: 4, h: 3 }], removed: ['a'] };
    await mount([A, B], { saved, route: () => (refuse ? { status: 500, body: { error: { code: 'db.down', message: 'down' } } } : undefined) });
    expect(screen.getByRole('alert').textContent).toContain('Your layout did not load.');
    expect(cells()).toEqual(['a 0,0 1x2', 'b 1,0 2x2']);
    expect(button('Edit layout')).toHaveProperty('disabled', true);
    refuse = false;
    click('Retry');
    await settle();
    expect(cells()).toEqual(['b 0,0 4x3']);
    expect(button('Edit layout')).toHaveProperty('disabled', false);
  });

  it('draws a layout of the ordered form and saves it with places', async () => {
    const { puts } = await edit([A, B, C], { saved: { order: ['c', 'gone', 'a', 'b'], hidden: ['a'], widgets: {} } });
    expect(cells()).toEqual(['b 1,0 2x2', 'c 0,0 1x2']);
    keys(button('Resize C'), 'Enter', 'ArrowDown', 'Enter');
    await pass(SAVE_DELAY_MS);
    expect(puts()[0]?.items?.map((i) => i.id).sort()).toEqual(['b', 'c', 'gone']);
    expect(puts()[0]?.removed).toEqual(['a']);
  });

  it('keeps a custom range of a widget through a reload', async () => {
    const custom = '2026-12-01T00:00:00.000Z/2026-12-08T00:00:00.000Z';
    const ranged = widget('ranged', { ranges: ['7d', '30d'], component: ({ range }: WidgetProps) => <p data-range={range}>{range}</p> });
    const store = new Map<string, unknown>([[LAYOUT, { widgets: { ranged: { range: custom } } }]]);
    const range = (): string | null | undefined => document.querySelector('[data-range]')?.getAttribute('data-range');
    await edit([ranged], { store });
    expect(range()).toBe(custom);
    keys(button('Resize RANGED'), 'Enter', 'ArrowRight', 'Enter');
    await pass(SAVE_DELAY_MS);
    cleanup();
    await mount([ranged], { store });
    expect(range()).toBe(custom);
    expect(cells()).toEqual(['ranged 0,0 2x2']);
  });
});

describe('WidgetBoard Remove and Undo', () => {
  const remove = (title: string): void => {
    click(`${title}: menu`);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
  };

  it('removes a widget from its menu, and Undo puts it back where it was', async () => {
    const { puts } = await edit([A, B]);
    remove('A');
    expect(cells()).toEqual(['b 1,0 2x2']);
    expect(screen.getByText('A is removed')).toBeTruthy();
    await pass(SAVE_DELAY_MS);
    expect(puts().at(-1)?.removed).toEqual(['a']);
    click('Undo');
    expect(cells()).toEqual(['a 0,0 1x2', 'b 1,0 2x2']);
    await pass(SAVE_DELAY_MS);
    expect(puts()).toHaveLength(2);
  });

  it('offers Undo for 10 seconds', async () => {
    await edit([A, B]);
    remove('A');
    await pass(UNDO_MS - 1);
    expect(UNDO_MS).toBe(10_000);
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeNull();
    await pass(1000);
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('keeps a later change when Undo puts a widget back', async () => {
    await edit([A, B]);
    remove('A');
    keys(button('Resize B'), 'Enter', 'ArrowDown', 'Enter');
    click('Undo');
    expect(cells()).toEqual(['a 0,0 1x2', 'b 1,0 2x3']);
  });

  it('gives back the board and the ranges when Undo follows a reset', async () => {
    await edit([A, B], { saved: { items: [{ id: 'b', x: 0, y: 0, w: 4, h: 3 }], removed: ['a'] } });
    click('Add a widget');
    click('Reset');
    expect(cells()).toEqual(['a 0,0 1x2', 'b 1,0 2x2']);
    expect(button('Reset')).toHaveProperty('disabled', true);
    click('Undo');
    expect(cells()).toEqual(['b 0,0 4x3']);
  });
});

describe('WidgetDrawer', () => {
  const openDrawer = (): HTMLElement => {
    click('Add a widget');
    return screen.getByRole('dialog', { name: 'Add a widget' });
  };
  const HIDDEN = widget('extra', { hidden: true, span: 2 });

  it('lists each widget under its group and adds one below the others', async () => {
    const { puts } = await edit([A, B, HIDDEN]);
    const drawer = openDrawer();
    expect(within(drawer).getAllByRole('region').map((el) => el.getAttribute('aria-label'))).toEqual(['Traffic', 'Other']);
    expect(document.querySelector('[data-option="a"]')?.textContent).toContain('Added');
    click('Add EXTRA');
    expect(cells()).toEqual(['a 0,0 1x2', 'b 1,0 2x2', 'extra 0,2 2x2']);
    await pass(SAVE_DELAY_MS);
    expect(puts()).toHaveLength(1);
  });

  it('finds a widget by its title or hint, and says when none has the text', async () => {
    await edit([A, B, HIDDEN]);
    const drawer = openDrawer();
    const search = within(drawer).getByRole('textbox', { name: 'Search widgets' });
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: 'visitors' } });
    expect([...drawer.querySelectorAll<HTMLElement>('[data-option]')].map((el) => el.dataset.option)).toEqual(['a']);
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(within(drawer).getByText('No widget has this name')).toBeTruthy();
    click('Clear the search');
    expect(drawer.querySelectorAll('[data-option]')).toHaveLength(3);
  });

  it('closes on Escape and gives the focus back to its button', async () => {
    await edit([A]);
    button('Add a widget').focus();
    fireEvent.keyDown(openDrawer(), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button('Add a widget'));
  });

  it.each([
    ['a pointer that moved over the board', [900, 1000]],
    ['one move over the board', [1000]],
  ])('puts a dragged row on the board at the place of the drop, after %s', async (_name, path) => {
    const { puts } = await edit([A, B, HIDDEN]);
    openDrawer();
    const row = document.querySelector('[data-option="extra"]') as HTMLElement;
    const dataTransfer = { setData: () => undefined, setDragImage: () => undefined, effectAllowed: '' };
    fireEvent.dragStart(row, { dataTransfer });
    const grid = document.querySelector('.react-grid-layout') as HTMLElement;
    for (const clientX of path) {
      const over = createEvent.dragOver(grid);
      Object.defineProperties(over, { clientX: { value: clientX }, clientY: { value: 20 } });
      fireEvent(grid, over);
    }
    fireEvent.drop(grid);
    fireEvent.dragEnd(row);
    await pass(SAVE_DELAY_MS);
    expect(cells()).toEqual(['a 0,0 1x2', 'b 1,2 2x2', 'extra 2,0 2x2']);
    expect(puts()).toHaveLength(1);
  });

  it('refuses a widget past 24 on the board and says why', async () => {
    const many = Array.from({ length: MAX_WIDGETS + 1 }, (_, n) => widget(`w${n}`));
    await edit(many);
    expect(cells()).toHaveLength(MAX_WIDGETS);
    const drawer = openDrawer();
    expect(within(drawer).getByText('The board holds 24 widgets. Remove one first.')).toBeTruthy();
    expect(button('Add W24')).toHaveProperty('disabled', true);
    click('Remove W0');
    expect(button('Add W24')).toHaveProperty('disabled', false);
  });
});

describe('WidgetBoard with a widget of an entity', () => {
  it('asks for the entity, shows it in the body and the head, and holds one widget per entity', async () => {
    const { puts } = await edit([A, CLIENT]);
    expect(cells()).toEqual(['a 0,0 1x2']);
    click('Add a widget');
    click('Add CLIENT');
    const dialog = screen.getByRole('dialog', { name: 'CLIENT' });
    const add = within(dialog).getByRole('button', { name: 'Add' });
    expect(add).toHaveProperty('disabled', true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'north' }));
    fireEvent.click(add);
    expect(cells()).toEqual(['a 0,0 1x2', 'client#north 0,2 1x2']);
    expect(screen.getByText('shows north')).toBeTruthy();
    expect(screen.getByText('for north')).toBeTruthy();

    click('Add CLIENT');
    const again = screen.getByRole('dialog', { name: 'CLIENT' });
    fireEvent.click(within(again).getByRole('button', { name: 'north' }));
    expect(within(again).getByRole('alert').textContent).toBe('The board has this widget already.');
    expect(within(again).getByRole('button', { name: 'Add' })).toHaveProperty('disabled', true);
    fireEvent.click(within(again).getByRole('button', { name: 'south' }));
    fireEvent.click(within(again).getByRole('button', { name: 'Add' }));
    await pass(SAVE_DELAY_MS);
    expect(puts().at(-1)?.items?.map((i) => i.entity)).toEqual([undefined, 'north', 'south']);
  });
});

describe('WidgetBoard read only', () => {
  it('draws the given layout with no edit control, reads no preference and saves nothing', async () => {
    const layout: DashboardLayout = { items: [{ id: 'b', x: 1, y: 0, w: 3, h: 3 }], removed: ['a'] };
    const { calls } = await mount([A, B], { board: { readOnly: true, layout, owner: 'Ann' } });
    expect(cells()).toEqual(['b 1,0 3x3']);
    expect(screen.getByText('Read only')).toBeTruthy();
    expect(screen.getByText('The board of Ann')).toBeTruthy();
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('keeps a new range on the page only', async () => {
    const ranged = widget('ranged', { ranges: ['7d', '30d'], customRange: false, component: ({ range }: WidgetProps) => <p>{`range ${range}`}</p> });
    const { calls } = await mount([ranged], { board: { readOnly: true } });
    fireEvent.change(screen.getByRole('combobox', { name: 'RANGED: Range' }), { target: { value: '30d' } });
    expect(screen.getByText('range 30d')).toBeTruthy();
    await pass(SAVE_DELAY_MS);
    expect(calls).toEqual([]);
  });
});

describe('WidgetBoard with bleed and fit', () => {
  it('draws a body to the edges of its frame for a bleed widget', async () => {
    await mount([widget('map', { bleed: true }), A]);
    expect(screen.getByRole('region', { name: 'MAP' }).dataset.bleed).toBe('true');
    expect(screen.getByRole('region', { name: 'A' }).dataset.bleed).toBeUndefined();
  });

  it('gives a fit widget the height of its content, and the widget below starts under it', async () => {
    vi.spyOn(proto, 'offsetHeight', 'get').mockReturnValue(2 * TILE + ROW_PX);
    vi.spyOn(proto, 'clientHeight', 'get').mockReturnValue(2 * TILE + ROW_PX);
    await mount([widget('list', { fit: true, span: 4 }), A]);
    // 200 px of content, 20 px of padding and the 16 px gap take 30 rows of 8 px: two and a half tiles.
    expect(cells()).toEqual(['a 0,3 1x2', 'list 0,0 4x3']);
    expect(document.querySelector<HTMLElement>('[data-widget="list"]')?.style.height).toBe('240px');
  });
});
