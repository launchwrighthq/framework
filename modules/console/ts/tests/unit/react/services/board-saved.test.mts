// The saved layout of the board: the conversion of the ordered form, the widgets that the operator
// may not see, and what a change writes.
import { describe, expect, it } from 'vitest';
import { type BoardItem, type DashboardLayout, defineWidget, isDashboardLayout, type WidgetDef, type WidgetInput } from '../../../../src/react/index.mts';
import { readBoard, savedBoard, savedChoice, type SavedLayout, savedReset } from '../../../../src/react/services/board-saved.mts';

const widget = (id: string, over: Partial<WidgetInput> = {}): WidgetDef => defineWidget({ id, title: id, h: 2, component: () => null, ...over });
const registry = (...widgets: WidgetDef[]): Map<string, WidgetDef> => new Map(widgets.map((w) => [w.id, w]));
const texts = (items: readonly BoardItem[]): string[] => items.map((i) => `${i.entity === undefined ? i.id : `${i.id}#${i.entity}`} ${i.x},${i.y} ${i.w}x${i.h}`);

const CLIENT = widget('client', { entity: { Picker: () => null } });
const WIDGETS = registry(widget('one'), widget('two', { span: 2 }), widget('three', { span: 3 }), widget('extra', { hidden: true }), CLIENT);

describe('readBoard with nothing saved', () => {
  it('flows the default widgets left to right and leaves out a hidden and an entity widget', () => {
    const view = readBoard(null, WIDGETS);
    expect(texts(view.items)).toEqual(['one 0,0 1x2', 'two 1,0 2x2', 'three 0,2 3x2']);
    expect(view.isDefault).toBe(true);
  });

  it('stops the default board at 24 widgets', () => {
    const many = registry(...Array.from({ length: 30 }, (_, n) => widget(`w${n}`)));
    expect(readBoard(null, many).items).toHaveLength(24);
  });

  it('stays the default board when only a choice is saved', () => {
    const view = readBoard({ widgets: { one: { range: '7d' } } }, WIDGETS);
    expect([view.isDefault, view.choices]).toEqual([true, { one: { range: '7d' } }]);
  });
});

describe('readBoard with an ordered layout', () => {
  const saved = (over: Partial<{ order: string[]; hidden: string[] }>): SavedLayout => ({ order: ['three', 'one', 'two'], hidden: [], ...over });

  it('turns the order into rows and each span into a width', () => {
    expect(texts(readBoard(saved({}), WIDGETS).items)).toEqual(['three 0,0 3x2', 'one 3,0 1x2', 'two 0,2 2x2']);
  });

  it('keeps a hidden widget off the board, also after the next save', () => {
    const view = readBoard(saved({ hidden: ['one'] }), WIDGETS);
    expect(texts(view.items)).toEqual(['three 0,0 3x2', 'two 0,2 2x2']);
    const next = savedBoard(view, view.items, WIDGETS);
    expect(next.removed).toEqual(['one']);
    expect(texts(readBoard(next, WIDGETS).items)).toEqual(texts(view.items));
  });

  it('shows a widget that the order does not name, after the others', () => {
    expect(texts(readBoard(saved({ order: ['three', 'two'] }), WIDGETS).items)).toEqual(['three 0,0 3x2', 'two 0,2 2x2', 'one 0,4 1x2']);
  });

  it('shows a widget that is hidden by default when the order names it', () => {
    expect(texts(readBoard(saved({ order: ['extra'] }), WIDGETS).items)[0]).toBe('extra 0,0 1x2');
  });

  it('keeps a widget of a module that is off, and gives it back with the module', () => {
    const view = readBoard(saved({ order: ['one', 'gone', 'two', 'three'] }), WIDGETS);
    expect(texts(view.items)).toEqual(['one 0,0 1x2', 'two 1,0 2x2', 'three 0,2 3x2']);
    const next = savedBoard(view, view.items, WIDGETS);
    const back = registry(...WIDGETS.values(), widget('gone'));
    expect(readBoard(next, back).items.map((i) => i.id).sort()).toEqual(['gone', 'one', 'three', 'two']);
  });

  it('keeps each range and filter', () => {
    const widgets = { one: { range: '7d' as const, filters: { kind: 'a' } } };
    const view = readBoard({ order: ['one'], hidden: [], widgets }, WIDGETS);
    expect(savedBoard(view, view.items, WIDGETS).widgets).toEqual(widgets);
  });

  it('shows more than 24 widgets when the old board had them', () => {
    const many = registry(...Array.from({ length: 30 }, (_, n) => widget(`w${n}`)));
    expect(readBoard({ order: [...many.keys()], hidden: [] }, many).items).toHaveLength(30);
  });

  it('shows the default board when every widget was hidden, as the old board did', () => {
    const view = readBoard({ order: ['one', 'two', 'three'], hidden: ['one', 'two', 'three'] }, WIDGETS);
    expect(view.items.map((i) => i.id)).toEqual(['one', 'two', 'three']);
  });
});

describe('readBoard with places', () => {
  const items: BoardItem[] = [
    { id: 'two', x: 0, y: 0, w: 4, h: 3 },
    { id: 'client', entity: 'c-1', x: 0, y: 3, w: 1, h: 2 },
    { id: 'client', entity: 'c-2', x: 1, y: 3, w: 1, h: 2 },
  ];

  it('holds one entity widget per entity', () => {
    const view = readBoard({ items, removed: ['one', 'three'] }, WIDGETS);
    expect(texts(view.items)).toEqual(['two 0,0 4x3', 'client#c-1 0,3 1x2', 'client#c-2 1,3 1x2']);
  });

  it('adds a widget of a later release below the others', () => {
    expect(texts(readBoard({ items, removed: ['three'] }, WIDGETS).items).at(-1)).toBe('one 0,5 1x2');
  });

  it('holds a bad place inside the board, draws a widget once and leaves out what is no widget', () => {
    const bad = [{ id: 'one', x: 9, y: -4, w: 9, h: 90 }, { id: 'one', x: 0, y: 0, w: 1, h: 2 }, null, { x: 1 }, { id: 'two' }] as unknown as BoardItem[];
    expect(texts(readBoard({ items: bad, removed: ['three'] }, WIDGETS).items)).toEqual(['one 0,0 4x24', 'two 0,24 2x2']);
  });

  it('keeps the place of a widget whose leaf the operator lost', () => {
    const lost = registry(...[...WIDGETS.values()].filter((w) => w.id !== 'two'));
    const view = readBoard({ items, removed: ['one', 'three'] }, lost);
    expect(texts(view.items)).toEqual(['client#c-1 0,0 1x2', 'client#c-2 1,0 1x2']);
    expect(savedBoard(view, view.items, lost).items).toContainEqual(items[0]);
  });
});

describe('what a change saves', () => {
  it('counts a default widget that is not on the board as removed', () => {
    const view = readBoard(null, WIDGETS);
    expect(
      savedBoard(
        view,
        view.items.filter((i) => i.id !== 'two'),
        WIDGETS,
      ).removed,
    ).toEqual(['two']);
  });

  it('keeps the default board on a new range', () => {
    expect(savedChoice(readBoard(null, WIDGETS), 'one', { range: '7d' }, WIDGETS)).toEqual({ widgets: { one: { range: '7d' } } });
  });

  it('drops the choice of an entity widget that left the board, and a reset keeps the other choices', () => {
    const saved: DashboardLayout = {
      items: [{ id: 'client', entity: 'c-1', x: 0, y: 0, w: 1, h: 2 }],
      removed: ['one', 'two', 'three'],
      widgets: { one: { range: 'all' }, 'client#c-1': { range: '7d' } },
    };
    const view = readBoard(saved, WIDGETS);
    expect(savedBoard(view, [], WIDGETS).widgets).toEqual({ one: { range: 'all' } });
    expect(savedReset(view)).toEqual({ widgets: { one: { range: 'all' } } });
    expect(savedReset(readBoard({ items: [] }, WIDGETS))).toBeNull();
  });
});

describe('isDashboardLayout', () => {
  it.each([
    [{ order: [], hidden: [] }, true],
    [{ items: [] }, true],
    [{ widgets: {} }, true],
    [{}, false],
    [null, false],
    [[], false],
    [{ items: {} }, false],
    [{ items: [], removed: [1] }, false],
    [{ items: [], widgets: [] }, false],
  ])('tells for %j if it is a layout: %s', (value, valid) => {
    expect(isDashboardLayout(value)).toBe(valid);
  });
});
