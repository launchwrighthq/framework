import { describe, expect, it } from 'vitest';
import { heldRow } from '../../../../src/react/services/grid-column-drag.mts';
import { FILL_FROM_WIDTH, FILL_GAP, FILL_MIN, fillHeight } from '../../../../src/react/services/grid-height.mts';

describe('fillHeight', () => {
  it('takes the viewport under the grid, less the gap', () => {
    expect(fillHeight(200, 1440, 900)).toBe(900 - 200 - FILL_GAP);
  });

  it('keeps the least height when the grid starts low on the page', () => {
    expect(fillHeight(800, 1440, 900)).toBe(FILL_MIN);
  });

  it('leaves the page scroll to a phone', () => {
    expect(fillHeight(200, FILL_FROM_WIDTH - 1, 900)).toBeNull();
  });
});

describe('heldRow', () => {
  it('moves to the next place after half a row and keeps the rest as the offset', () => {
    expect(heldRow(1, 15, 32, 5)).toEqual({ from: 1, to: 1, offset: 15 });
    expect(heldRow(1, 40, 32, 5)).toEqual({ from: 1, to: 2, offset: 8 });
  });

  it('stays inside the list', () => {
    expect(heldRow(1, -500, 32, 5).to).toBe(0);
    expect(heldRow(1, 500, 32, 5).to).toBe(4);
  });
});
