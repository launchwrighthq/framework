// The revenue figures of the payments page, from the newest page of payments: the net amount per
// currency of the last 30 days against the 30 days before, and per driver. A full page can end
// inside a window; that window then has no figure, so the page never shows a part as the whole.

/** Telegram Stars: a code that `Intl` does not know, whose minor unit is the whole star. */
const WHOLE_UNITS = new Set(['XTR']);

/** An amount in minor units (cents, whole stars) as money of its currency, for example "$19.99". */
export function formatMinor(minor: number, currency: string): string {
  const format = new Intl.NumberFormat('en-US', { style: 'currency', currency, ...(WHOLE_UNITS.has(currency) ? { maximumFractionDigits: 0, minimumFractionDigits: 0 } : {}) });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(minor / 10 ** digits);
}

/** The fields of a payment that the figures read. Amounts are minor units of the currency, as decimal texts. */
export interface PaymentFigureRow {
  driver: string;
  state: string;
  amount: string;
  refunded: string;
  currency: string;
  createdAt: string;
}

export const DAY_MS = 86_400_000;
/** The states whose amount the tenant keeps, less the refunded part. */
const KEPT = new Set(['succeeded', 'partially_refunded', 'refunded']);

export interface Window {
  /** The start of the window in milliseconds. */
  from: number;
  /** The end of the window in milliseconds, out of the window. */
  to: number;
}

/** The last `days` days before `now`, and the same span before them. */
export function windows(now: number, days: number): { current: Window; prior: Window } {
  const span = days * DAY_MS;
  return { current: { from: now - span, to: now }, prior: { from: now - 2 * span, to: now - span } };
}

/** The net amount of a payment: its amount less the refunded part, or 0 for a state the tenant does not keep. */
export function netOf(row: PaymentFigureRow): number {
  if (!KEPT.has(row.state)) return 0;
  return (Number(row.amount) || 0) - (Number(row.refunded) || 0);
}

/**
 * Whether a page of the newest payments covers a window: a page that holds every payment does, and
 * a page with more payments after it covers the windows that start after its oldest row.
 */
export function covers(page: { rows: readonly PaymentFigureRow[]; total: number }, window: Window): boolean {
  if (page.total <= page.rows.length) return true;
  const oldest = Math.min(...page.rows.map((r) => Date.parse(r.createdAt)));
  return oldest <= window.from;
}

/** The net sum per key of `keyOf` over the rows of a window, largest first. */
export function netBy(rows: readonly PaymentFigureRow[], window: Window, keyOf: (row: PaymentFigureRow) => string): Array<{ key: string; value: number }> {
  const sums = new Map<string, number>();
  for (const row of rows) {
    const at = Date.parse(row.createdAt);
    if (at < window.from || at >= window.to) continue;
    const net = netOf(row);
    if (net !== 0) sums.set(keyOf(row), (sums.get(keyOf(row)) ?? 0) + net);
  }
  return [...sums.entries()].map(([key, value]) => ({ key, value })).sort((a, b) => b.value - a.value || (a.key < b.key ? -1 : 1));
}
