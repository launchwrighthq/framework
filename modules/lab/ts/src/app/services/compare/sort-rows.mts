function compare(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === undefined || a === null) return 1;
  if (b === undefined || b === null) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), 'en', { numeric: true });
}

/** The rows sorted by one column. An empty cell sorts last in both directions. */
export function sortRows<R extends Record<string, unknown>>(rows: readonly R[], key: string, desc: boolean): R[] {
  return [...rows].sort((x, y) => {
    const a = x[key];
    const b = y[key];
    if (a === undefined || a === null || b === undefined || b === null) return compare(a, b);
    return desc ? compare(b, a) : compare(a, b);
  });
}
