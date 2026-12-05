export type VariantMetrics = Record<string, Record<string, number | null>>;

/** The metric names of every variant, in the order they first appear. */
export function metricNames(variants: readonly string[], metrics: VariantMetrics): string[] {
  const names = new Set<string>();
  for (const v of variants) for (const name of Object.keys(metrics[v] ?? {})) names.add(name);
  return [...names];
}
