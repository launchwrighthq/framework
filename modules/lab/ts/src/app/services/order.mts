import type { ExperimentSummary } from './types.mts';

const STATUS_ORDER: Record<string, number> = { open: 0, picked: 1, shipped: 2, dropped: 3 };

/** A folder with no commit counts as changed now, so it sorts before every dated change. */
function changeKey(e: ExperimentSummary): number {
  return e.lastChange === null ? Number.POSITIVE_INFINITY : Date.parse(e.lastChange);
}

/** Open experiments first, then picked, shipped and dropped. In each group, the newest change first. */
export function orderExperiments(list: readonly ExperimentSummary[]): ExperimentSummary[] {
  return [...list].sort((a, b) => {
    const byStatus = (STATUS_ORDER[a.status ?? ''] ?? 4) - (STATUS_ORDER[b.status ?? ''] ?? 4);
    if (byStatus !== 0) return byStatus;
    const ka = changeKey(a);
    const kb = changeKey(b);
    return ka === kb ? 0 : kb > ka ? 1 : -1;
  });
}

export interface RoundRow {
  experiment: ExperimentSummary;
  /** 0 for the newest round, 1 for the round it follows, and so on. */
  depth: number;
}

/**
 * The rows of the list: each experiment that no other one follows, in `orderExperiments` order,
 * with its earlier rounds under it. A round that the list does not hold ends the chain.
 */
export function nestRounds(list: readonly ExperimentSummary[]): RoundRow[] {
  const bySlug = new Map(list.map((e) => [e.slug, e]));
  const followed = new Set(list.map((e) => e.follows).filter((slug): slug is string => slug !== undefined && bySlug.has(slug)));
  const placed = new Set<string>();
  const rows: RoundRow[] = [];
  const place = (e: ExperimentSummary, depth: number): void => {
    if (placed.has(e.slug)) return;
    placed.add(e.slug);
    rows.push({ experiment: e, depth });
    const earlier = e.follows ? bySlug.get(e.follows) : undefined;
    if (earlier) place(earlier, depth + 1);
  };
  for (const e of orderExperiments(list)) if (!followed.has(e.slug)) place(e, 0);
  for (const e of orderExperiments(list)) place(e, 0);
  return rows;
}
