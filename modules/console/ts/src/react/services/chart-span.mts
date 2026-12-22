// The empty slots of a chart: with a span, the time axis carries every hour or day of the range,
// and a slot with no row draws as 0 under each series. Slots are UTC, as the server counts them.
import type { ChartRow } from './chart-geometry.mts';
import type { Span } from './ranges.mts';

/** The range a chart answers, in milliseconds, and the width of one slot. `from` null: from the first row. */
export interface ChartSpan extends Span {
  unit: 'hour' | 'day';
}

const HOUR = 3600_000;
const DAY = 24 * HOUR;

/** The slot key of `ms`: `YYYY-MM-DD` for a day, `YYYY-MM-DDTHH:00Z` for an hour. */
export function slotKey(ms: number, unit: ChartSpan['unit']): string {
  const iso = new Date(ms).toISOString();
  return unit === 'hour' ? `${iso.slice(0, 13)}:00Z` : iso.slice(0, 10);
}

function slotOf(at: string | number, unit: ChartSpan['unit']): string | null {
  const ms = typeof at === 'number' ? at : Date.parse(at);
  return Number.isFinite(ms) ? slotKey(ms, unit) : null;
}

/**
 * One row per slot of `span`, oldest first. A row whose `at` falls in a slot keeps its place; a
 * slot with no row gets `{ at: <slot key>, <key>: 0 }`. A row outside the span stretches it.
 */
export function fillSpan(rows: readonly ChartRow[], keys: readonly string[], span: ChartSpan): ChartRow[] {
  const step = span.unit === 'hour' ? HOUR : DAY;
  const bySlot = new Map<string, ChartRow>();
  const seen: number[] = [];
  for (const row of rows) {
    const slot = slotOf(row.at, span.unit);
    if (slot === null) return [...rows];
    bySlot.set(slot, row);
    seen.push(Date.parse(slot.length === 10 ? `${slot}T00:00:00Z` : slot));
  }
  const first = Math.min(...seen, span.from ?? Number.POSITIVE_INFINITY);
  if (!Number.isFinite(first)) return [...rows];
  const last = Math.max(...seen, span.to - 1);
  const zero = Object.fromEntries(keys.map((key) => [key, 0]));
  const out: ChartRow[] = [];
  for (let at = Math.floor(first / step) * step; at <= last; at += step) {
    const slot = slotKey(at, span.unit);
    out.push(bySlot.get(slot) ?? { at: slot, ...zero });
  }
  return out;
}
