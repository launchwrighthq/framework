// The column widths of a DataGrid, in whole pixels. Pure functions, so each width rule has a unit
// test. The grid measures the header labels and the width of its scroll box, then calls them.
import type { CellKind } from './cell-format.mts';

/** The narrowest width of a column of each kind, unless the column sets `minWidth`. */
export const KIND_MIN_WIDTH: Readonly<Record<CellKind, number>> = {
  text: 160,
  link: 160,
  copy: 160,
  json: 160,
  id: 120,
  status: 120,
  tag: 120,
  date: 128,
  datetime: 176,
  relative: 128,
  number: 96,
  percent: 96,
  money: 96,
  boolean: 96,
};

/** The widest width of a text or link column that sets no `width`. */
export const TEXT_MAX_WIDTH = 480;
/** The left and right padding of a header cell together, until the grid reads the computed style. */
export const HEADER_PADDING = 32;
/** The width of the sort mark after a sortable header label. */
export const SORT_MARK_WIDTH = 16;
/** The width of the info icon of a header with a hint. */
export const HINT_MARK_WIDTH = 20;
/** The end column of the row menu. */
export const ACTIONS_WIDTH = 48;
/** The check box column of a grid with bulk actions. */
export const SELECT_WIDTH = 44;

const CAPPED: ReadonlySet<CellKind> = new Set(['text', 'link']);

export interface WidthSpec {
  kind?: CellKind;
  /** A width the column or the operator set. The header still holds its minimum. */
  width?: number;
  minWidth?: number;
  /** Takes all the free width, so the other unsized columns stay at their minimum. */
  grow?: boolean;
  /** The width of the header label with its marks, or of the total of the column when that is wider. */
  header: number;
  /** The measured left and right padding of the header cell together. Default: `HEADER_PADDING`. */
  padding?: number;
}

/** The width of a header label before the grid can measure it: 7.5 px per character at 13 px. */
export function headerEstimate(label: string): number {
  return Math.ceil(label.length * 7.5);
}

/** The narrowest width of a column: its kind minimum, and never less than its header. */
export function minWidthOf(spec: WidthSpec): number {
  return Math.max(spec.minWidth ?? KIND_MIN_WIDTH[spec.kind ?? 'text'], headerMinOf(spec));
}

function headerMinOf(spec: WidthSpec): number {
  return Math.ceil(spec.header + (spec.padding ?? HEADER_PADDING));
}

function maxWidthOf(spec: WidthSpec): number {
  return spec.grow !== true && CAPPED.has(spec.kind ?? 'text') ? TEXT_MAX_WIDTH : Number.POSITIVE_INFINITY;
}

/** Gives `budget` pixels to `pool` in equal whole shares; the first columns take the remainder. */
function share(out: number[], pool: readonly number[], budget: number): void {
  const each = Math.floor(budget / pool.length);
  let rest = budget - each * pool.length;
  for (const i of pool) {
    out[i] = each + (rest > 0 ? 1 : 0);
    if (rest > 0) rest -= 1;
  }
}

/**
 * Sets the unsized columns of `pool` to one equal width that fills `budget`. A column whose
 * minimum is above the share keeps its minimum, and one whose maximum is below it stops there.
 */
function fillEqually(out: number[], specs: readonly WidthSpec[], pool: number[], budget: number): void {
  let left = budget;
  let open = [...pool];
  for (let changed = true; changed && open.length > 0; ) {
    changed = false;
    const target = left / open.length;
    for (const i of open) {
      const spec = specs[i] as WidthSpec;
      const bound = minWidthOf(spec) >= target ? minWidthOf(spec) : maxWidthOf(spec) <= target ? maxWidthOf(spec) : null;
      if (bound === null) continue;
      out[i] = bound;
      left -= bound;
      open = open.filter((j) => j !== i);
      changed = true;
      break;
    }
  }
  if (open.length > 0) share(out, open, Math.max(0, Math.floor(left)));
}

/**
 * The width of each column for a scroll box of `available` pixels, of which `reserved` go to the
 * check box and row menu columns. A sized column keeps its width. The unsized columns share the
 * free width equally, or a `grow` column takes all of it. When the minimums do not fit, the table
 * is wider than the box and scrolls. `available` 0 (not measured yet) gives the minimums.
 */
export function columnWidths(specs: readonly WidthSpec[], available: number, reserved = 0): { widths: number[]; total: number } {
  const out = specs.map((s) => (s.width === undefined ? minWidthOf(s) : Math.max(Math.round(s.width), headerMinOf(s))));
  const flex = specs.flatMap((s, i) => (s.width === undefined ? [i] : []));
  const used = reserved + out.reduce((a, b) => a + b, 0);
  const free = Math.floor(available - used);
  if (free > 0 && flex.length > 0) {
    const growers = flex.filter((i) => specs[i]?.grow === true);
    const pool = growers.length > 0 ? growers : flex;
    fillEqually(
      out,
      specs,
      pool,
      pool.reduce((sum, i) => sum + (out[i] as number), 0) + free,
    );
  }
  return { widths: out, total: reserved + out.reduce((a, b) => a + b, 0) };
}
