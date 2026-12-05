import type { Driver } from '@launchwrighthq/kernel';
import type { Money } from '../../services/money.mts';
import type { Period } from '../../services/period.mts';

/** The version of the cost source interface. A breaking change bumps it. */
export const COST_SPEC_VERSION = '1';

/** Cost sources have no optional abilities yet. */
export const COST_CAPABILITIES = [] as const;

/**
 * How a number was reached. Every cost line states one.
 * - `billed`: the supplier's own charge for the period.
 * - `metered`: measured usage at the supplier's published rate.
 * - `spread`: a charge for a longer period, divided evenly over its days.
 * - `plan`: a fixed monthly price, over the part of the month the item stood.
 */
export const BASES = ['billed', 'metered', 'spread', 'plan'] as const;
export type Basis = (typeof BASES)[number];

/**
 * One number of the cost report. `period` is the `YYYY-MM` month the source was asked for.
 * `basis` is required: a line without it does not type-check, and report() rejects it at run time.
 */
export interface CostLine {
  supplier: string;
  item: string;
  amount: Money;
  period: string;
  basis: Basis;
}

/**
 * The cost of one supplier for a month. lines() returns one line per item. It
 * rejects with LaunchwrightError when it cannot price the month: `ops.cost.auth`,
 * `ops.cost.billing`, `ops.cost.unavailable`, `ops.cost.http`, `ops.cost.read`, or
 * `ops.cost.price` (an item with no known price). It never returns a partial list in silence.
 */
export interface CostSource extends Driver {
  lines(period: Period): Promise<CostLine[]>;
}
