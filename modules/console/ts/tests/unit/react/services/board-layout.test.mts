// The grid of the board: how a move, a resize, a narrow board and a measured height change it.
import { describe, expect, it } from 'vitest';
import {
  appendItem,
  boardCols,
  boardLayout,
  commitLayout,
  dragLayout,
  fitRows,
  insertItem,
  resizeCell,
  ROWS_PER_TILE,
  stepCell,
  tileStep,
  withFit,
} from '../../../../src/react/services/board-layout.mts';
import type { BoardItem } from '../../../../src/react/index.mts';

/** One item from `id x,y wxh`. */
const at = (text: string): BoardItem => {
  const [, id = '', x, y, w, h] = /^(\S+) (\d+),(\d+) (\d+)x(\d+)$/.exec(text) ?? [];
  return { id, x: Number(x), y: Number(y), w: Number(w), h: Number(h) };
};
const board = (...texts: string[]): BoardItem[] => texts.map(at);
const texts = (items: readonly BoardItem[]): string[] => items.map((i) => `${i.id} ${i.x},${i.y} ${i.w}x${i.h}${i.sized ? ' sized' : ''}`).sort();
const tiles = (cells: ReadonlyArray<{ i: string; x: number; y: number; w: number; h: number }>): string[] =>
  cells.map((c) => `${c.i} ${c.x},${c.y / ROWS_PER_TILE} ${c.w}x${c.h / ROWS_PER_TILE}`).sort();

const FOUR = board('a 0,0 1x2', 'b 1,0 1x2', 'c 2,0 2x4', 'd 0,2 2x2');

describe('boardCols', () => {
  it.each([
    [1200, 4],
    [900, 4],
    [899, 2],
    [600, 2],
    [599, 1],
  ])('draws a board of %i px on %i columns', (px, cols) => {
    expect(boardCols(px)).toBe(cols);
  });
});

describe('boardLayout', () => {
  it('draws two columns in reading order, and a wide widget over both', () => {
    expect(tiles(boardLayout(FOUR, 2))).toEqual(['a 0,0 1x2', 'b 1,0 1x2', 'c 0,2 2x4', 'd 0,6 2x2']);
  });

  it('draws one column with each widget at its own height', () => {
    expect(tiles(boardLayout(FOUR, 1))).toEqual(['a 0,0 1x2', 'b 0,2 1x2', 'c 0,4 1x4', 'd 0,8 1x2']);
  });

  it('draws a measured widget at its content and the next one under it', () => {
    const cells = boardLayout(board('a 0,0 4x3', 'b 0,3 4x4'), 4, new Map([['a', 21]]));
    expect(cells.map((c) => [c.i, c.y, c.h])).toEqual([
      ['a', 0, 21],
      ['b', 21, 48],
    ]);
  });
});

describe('dragLayout', () => {
  it('puts the widget under the pointer below the moved one', () => {
    const start = boardLayout(FOUR, 4);
    expect(tiles(dragLayout(start, 'a', 2, 0, 4))).toEqual(['a 2,0 1x2', 'b 1,0 1x2', 'c 2,2 2x4', 'd 0,2 2x2']);
  });

  it('lets a widget that the moved one came down onto rise above it', () => {
    const start = boardLayout(board('a 0,0 4x2', 'b 0,2 4x2'), 4);
    expect(tiles(dragLayout(start, 'a', 0, 2 * ROWS_PER_TILE, 4))).toEqual(['a 0,2 4x2', 'b 0,0 4x2']);
  });
});

describe('dragLayout past a widget below', () => {
  const start = boardLayout(board('a 0,0 4x4', 'b 0,4 4x2', 'c 0,6 4x2'), 4);

  it('keeps the order until the moving widget passes the middle of the next one', () => {
    expect(tiles(dragLayout(start, 'a', 0, ROWS_PER_TILE, 4))).toEqual(['a 0,0 4x4', 'b 0,4 4x2', 'c 0,6 4x2']);
    expect(tiles(dragLayout(start, 'a', 0, ROWS_PER_TILE + 1, 4))).toEqual(['a 0,2 4x4', 'b 0,0 4x2', 'c 0,6 4x2']);
  });

  it('puts a widget that moves up above the one it lands on, and leaves the next one below', () => {
    expect(tiles(dragLayout(start, 'b', 0, 0, 4))).toEqual(['a 0,2 4x4', 'b 0,0 4x2', 'c 0,6 4x2']);
  });
});

describe('stepCell', () => {
  it.each([
    ['a tall widget over a short one', board('a 0,0 4x4', 'b 0,4 4x2', 'c 0,6 4x2'), ['a 0,2 4x4', 'b 0,0 4x2', 'c 0,6 4x2']],
    ['a short widget over a tall one', board('a 0,0 4x2', 'b 0,2 4x6', 'c 0,8 4x2'), ['a 0,6 4x2', 'b 0,0 4x6', 'c 0,8 4x2']],
  ])('passes one widget on an arrow down: %s', (_name, items, after) => {
    expect(tiles(stepCell(boardLayout(items, 4), 'a', 'down', 4))).toEqual(after);
  });

  it('moves one column on an arrow right and stops at the edge', () => {
    const start = boardLayout(board('a 0,0 3x2'), 4);
    const once = stepCell(start, 'a', 'right', 4);
    expect(tiles(once)).toEqual(['a 1,0 3x2']);
    expect(tiles(stepCell(once, 'a', 'right', 4))).toEqual(['a 1,0 3x2']);
  });

  it('changes places with the widget above on an arrow up', () => {
    const start = boardLayout(board('a 0,0 4x2', 'b 0,2 4x3'), 4);
    expect(tiles(stepCell(start, 'b', 'up', 4))).toEqual(['a 0,3 4x2', 'b 0,0 4x3']);
  });
});

describe('resizeCell', () => {
  it('holds the width inside the board and the height at two tiles at least', () => {
    const start = boardLayout(board('a 2,0 1x3'), 4);
    expect(tiles(resizeCell(start, 'a', { w: 4, h: 0 }, 4))).toEqual(['a 2,0 2x2']);
  });

  it('pushes the widget below down', () => {
    const start = boardLayout(board('a 0,0 1x2', 'b 0,2 1x2'), 4);
    expect(tiles(resizeCell(start, 'a', { w: 1, h: 4 * ROWS_PER_TILE }, 4))).toEqual(['a 0,0 1x4', 'b 0,4 1x2']);
  });

  it('steps from a content height to the next whole tile', () => {
    expect([tileStep(21, 'down'), tileStep(21, 'up'), tileStep(24, 'down')]).toEqual([24, 12, 36]);
  });
});

describe('commitLayout', () => {
  it('keeps the four saved columns when a narrow board changes a height', () => {
    const drawn = boardLayout(FOUR, 1);
    const next = commitLayout(FOUR, resizeCell(drawn, 'a', { w: 1, h: 3 * ROWS_PER_TILE }, 1), 1);
    expect(texts(next)).toEqual(['a 0,0 1x3', 'b 1,0 1x2', 'c 2,0 2x4', 'd 0,3 2x2']);
  });

  it('packs the four columns again when a narrow board changes the order', () => {
    const next = commitLayout(FOUR, stepCell(boardLayout(FOUR, 1), 'c', 'up', 1), 1);
    expect(texts(next)).toEqual(['a 0,0 1x2', 'b 3,0 1x2', 'c 1,0 2x4', 'd 0,4 2x2']);
  });

  it('marks a widget that follows its content as sized only above its content', () => {
    const items = board('a 0,0 4x2');
    const fitted = new Map([['a', 21]]);
    const drawn = boardLayout(items, 4, fitted);
    expect(texts(commitLayout(items, resizeCell(drawn, 'a', { w: 4, h: 36 }, 4, 21), 4, fitted))).toEqual(['a 0,0 4x3 sized']);
    expect(texts(commitLayout(items, resizeCell(drawn, 'a', { w: 2, h: 21 }, 4, 21), 4, fitted))).toEqual(['a 0,0 2x2']);
  });
});

describe('the items', () => {
  it('appends a widget below every other one', () => {
    expect(texts(appendItem(FOUR, { id: 'e' }, { w: 2, h: 3 }))).toContain('e 0,4 2x3');
  });

  it('puts a widget back at its place and moves the ones that took it below', () => {
    const [a, ...rest] = FOUR as [BoardItem, ...BoardItem[]];
    const moved = rest.map((item) => (item.id === 'd' ? { ...item, y: 0, w: 1 } : item));
    expect(texts(insertItem(moved, a))).toEqual(['a 0,0 1x2', 'b 1,0 1x2', 'c 2,0 2x4', 'd 0,2 1x2']);
  });

  it('counts the rows of a content height with the gap below the frame', () => {
    expect([fitRows(150), fitRows(152), fitRows(153)]).toEqual([21, 21, 22]);
  });

  it('saves a content height in whole tiles, and never a height that the operator set', () => {
    const items = [...board('a 0,0 1x2'), { ...at('b 1,0 1x5'), sized: true as const }];
    const fitted = new Map([
      ['a', 40],
      ['b', 40],
    ]);
    expect(texts(withFit(items, fitted))).toEqual(['a 0,0 1x4', 'b 1,0 1x5 sized']);
  });
});
