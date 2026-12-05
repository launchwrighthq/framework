const NUMBER = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });

/** A metric value: grouped digits, two decimals at most, and a dash for no value. */
export function formatNumber(value: number | null | undefined): string {
  return value === null || value === undefined || Number.isNaN(value) ? '-' : NUMBER.format(value);
}

/** USD with two decimals, or four below one cent, so a price per call still shows. */
export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined) return '-';
  const digits = value !== 0 && Math.abs(value) < 0.01 ? 4 : 2;
  return `$${value.toFixed(digits)}`;
}

/** A metric value by its name: USD for a name with `usd` in it, else a number. */
export function formatMetric(name: string, value: number | null | undefined): string {
  return /usd/i.test(name) ? formatUsd(value) : formatNumber(value);
}

/** A share from 0 to 1 with two decimals, as in "0.64". */
export function formatShare(value: number | undefined): string {
  return value === undefined ? '-' : value.toFixed(2);
}

/** A metric name for a column head: `passRate` and `pass_rate` give "Pass rate". */
export function metricLabel(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Any JSON value as one line of text for a table cell. */
export function formatCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return formatNumber(value);
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}
