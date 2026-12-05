import type { Basis } from '../drivers/cost/contract.mts';
import { formatMoney, type Money } from './money.mts';
import { midnight } from './period.mts';
import type { StatusResult } from './monitor.mts';
import type { CostReport } from './report.mts';

/** What each basis means. The text report prints it under the table. */
export const BASIS_MEANING: Readonly<Record<Basis, string>> = {
  billed: "the supplier's own charge",
  metered: "measured usage at the supplier's published rate",
  spread: 'a longer charge divided evenly over its days',
  plan: 'a fixed monthly price over the days the item stood',
};

const totalText = (t: Money[]): string => (t.length ? t.map(formatMoney).join(' + ') : '0');

function table(rows: string[][], right: number[]): string[] {
  const widths = rows[0]?.map((_, c) => Math.max(...rows.map((r) => r[c]?.length ?? 0))) ?? [];
  return rows.map((r) => r.map((cell, c) => (right.includes(c) ? cell.padStart(widths[c] ?? 0) : cell.padEnd(widths[c] ?? 0))).join('  ').trimEnd());
}

/** The cost report as text lines: one row per line with its basis, the totals, then what is not priced. */
export function renderCostText(r: CostReport): string[] {
  const last = new Date(midnight(r.period.end).getTime() - 86_400_000).toISOString().slice(0, 10);
  const out = [`Cost of ${r.period.month}, UTC days ${r.period.start} to ${last}`, ''];
  if (r.lines.length === 0) {
    out.push('no cost lines');
  } else {
    out.push(...table([['supplier', 'item', 'basis', 'amount'], ...r.lines.map((l) => [l.supplier, l.item, l.basis, formatMoney(l.amount)])], [3]));
    out.push('');
    for (const s of r.bySupplier) out.push(`${s.supplier}: ${totalText(s.totals)}`);
    out.push(`total: ${totalText(r.totals)}`);
    out.push(`by basis: ${r.byBasis.map((b) => `${b.basis} ${totalText(b.totals)}`).join('; ')}`);
    out.push('', 'basis:');
    for (const b of r.byBasis) out.push(`  ${b.basis}: ${BASIS_MEANING[b.basis]}`);
  }
  if (r.unpriced.length > 0) {
    out.push('', 'not priced, so in no total:');
    for (const u of r.unpriced) out.push(`  ${u.source}: ${u.reason} (${u.code})`);
  }
  return out;
}

const moneyJson = (m: Money) => ({ minor: m.minor, currency: m.currency, text: formatMoney(m) });

/** The cost report as JSON. Every line carries its basis. Amounts carry minor units and text. */
export function renderCostJson(r: CostReport): string {
  return JSON.stringify(
    {
      period: r.period,
      lines: r.lines.map((l) => ({ supplier: l.supplier, item: l.item, basis: l.basis, period: l.period, amount: moneyJson(l.amount) })),
      totals: r.totals.map(moneyJson),
      byBasis: r.byBasis.map((b) => ({ basis: b.basis, totals: b.totals.map(moneyJson) })),
      bySupplier: r.bySupplier.map((s) => ({ supplier: s.supplier, totals: s.totals.map(moneyJson) })),
      unpriced: r.unpriced,
    },
    null,
    2,
  );
}

/** The status results as text lines: one row per supplier. */
export function renderStatusText(results: StatusResult[]): string[] {
  if (results.length === 0) return ['no status probes configured under ops.status.drivers'];
  const rows = results.map((s) => [
    s.supplier,
    s.ok ? 'ok' : s.error ? 'error' : 'attention',
    s.balance ? formatMoney(s.balance) : s.quota ? `${s.quota.used}/${s.quota.limit} ${s.quota.unit}` : '-',
    s.detail + (s.alertError ? ` [alert not delivered: ${s.alertError}]` : ''),
  ]);
  return table([['supplier', 'state', 'balance', 'detail'], ...rows], []);
}

/** The status results as JSON. */
export function renderStatusJson(results: StatusResult[]): string {
  return JSON.stringify(
    results.map((s) => ({ ...s, ...(s.balance ? { balance: moneyJson(s.balance) } : {}) })),
    null,
    2,
  );
}
