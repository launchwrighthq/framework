import { LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { BASES, type Basis, type CostLine } from '../drivers/cost/contract.mts';
import { checkLine } from './lines.mts';
import type { CostManager } from './managers.mts';
import { type Money, sumByCurrency } from './money.mts';
import { monthOf, type Period, periodOf } from './period.mts';

/** A source the report could not price. Its supplier is in no total, and the report says so. */
export interface Unpriced {
  source: string;
  code: string;
  reason: string;
}

/** The cost of one month. Totals add up each currency on its own; the report never converts. */
export interface CostReport {
  period: Period;
  lines: CostLine[];
  totals: Money[];
  byBasis: Array<{ basis: Basis; totals: Money[] }>;
  bySupplier: Array<{ supplier: string; totals: Money[] }>;
  unpriced: Unpriced[];
}

/** Error codes of a source that could not price the month. Any other error is a defect and fails the report. */
const UNPRICED = new Set(['auth', 'billing', 'unavailable', 'http', 'read', 'price'].map((c) => `ops.cost.${c}`));

/**
 * The cost report. report(month) asks every source under `ops.cost.drivers` for the month at
 * once and aggregates the lines. A source that cannot price the month goes to `unpriced`, so the
 * total is never short in silence. A line without a valid basis throws `ops.cost.basis`.
 */
export class CostReporter {
  constructor(
    private readonly sources: CostManager,
    private readonly now: () => Date = systemClock.date,
  ) {}

  async report(month: string = monthOf(this.now())): Promise<CostReport> {
    const period = periodOf(month, this.now());
    const names = this.sources.configured();
    const settled = await Promise.allSettled(names.map((n) => this.sources.driver(n).lines(period)));
    const lines: CostLine[] = [];
    const unpriced: Unpriced[] = [];
    for (const [i, s] of settled.entries()) {
      const source = names[i] as string;
      if (s.status === 'rejected') {
        if (s.reason instanceof LaunchwrightError && UNPRICED.has(s.reason.code)) {
          unpriced.push({ source, code: s.reason.code, reason: s.reason.message });
          continue;
        }
        throw new LaunchwrightError('ops.cost.source', `cost source "${source}" failed`, { cause: s.reason, context: { source } });
      }
      for (const value of s.value as unknown[]) lines.push(checkLine(source, period.month, value));
    }
    lines.sort((a, b) => a.supplier.localeCompare(b.supplier) || a.item.localeCompare(b.item) || a.basis.localeCompare(b.basis));
    const suppliers = [...new Set(lines.map((l) => l.supplier))];
    return {
      period,
      lines,
      totals: sumByCurrency(lines.map((l) => l.amount)),
      byBasis: BASES.flatMap((basis) => {
        const of = lines.filter((l) => l.basis === basis);
        return of.length ? [{ basis, totals: sumByCurrency(of.map((l) => l.amount)) }] : [];
      }),
      bySupplier: suppliers.map((supplier) => ({ supplier, totals: sumByCurrency(lines.filter((l) => l.supplier === supplier).map((l) => l.amount)) })),
      unpriced,
    };
  }
}
