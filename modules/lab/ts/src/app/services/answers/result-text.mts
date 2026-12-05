import { formatNumber, formatShare } from '../format.mts';
import type { VariantResult } from '../types.mts';

function interval(r: VariantResult): string {
  return r.low !== undefined && r.high !== undefined ? ` (${formatShare(r.low)} to ${formatShare(r.high)})` : '';
}

/** The result of one variant in one line: a count, a win rate, a share or a mean, as the kind gives. */
export function resultText(r: VariantResult | undefined): string {
  if (!r) return 'no answers';
  if (r.winRate !== undefined) return `win rate ${formatShare(r.winRate)}${interval(r)}`;
  if (r.share !== undefined) return `share ${formatShare(r.share)}${interval(r)}`;
  if (r.mean !== undefined) return `mean ${formatNumber(r.mean)}${r.count !== undefined ? `, ${r.count} answers` : ''}`;
  return `${r.count ?? 0} chose it`;
}
