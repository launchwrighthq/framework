import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { BASES, type CostLine } from '../drivers/cost/contract.mts';

/** The run-time shape of a cost line. report() checks every line with it. */
export const costLineSchema = z.object({
  supplier: z.string().min(1),
  item: z.string().min(1),
  amount: z.object({ minor: z.number().int(), currency: z.string().regex(/^[A-Z]{3}$/) }),
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  basis: z.enum(BASES),
});

/**
 * Checks one line from a source. A line without a valid basis throws `ops.cost.basis`, any other
 * bad field throws `ops.cost.line`. Both name the source, the supplier and the item. A line for
 * another month than the one asked for throws `ops.cost.line` too.
 */
export function checkLine(source: string, month: string, value: unknown): CostLine {
  const parsed = costLineSchema.safeParse(value);
  const raw = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const where = { source, supplier: String(raw.supplier ?? '?'), item: String(raw.item ?? '?') };
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.map(String).join('.') || '(line)';
    if (field === 'basis') {
      throw new LaunchwrightError(
        'ops.cost.basis',
        `cost source "${source}" sent a line without a valid basis (${where.supplier} ${where.item}); use one of ${BASES.join(', ')}`,
        { cause: parsed.error, context: where },
      );
    }
    throw new LaunchwrightError('ops.cost.line', `cost source "${source}" sent a bad line (${where.supplier} ${where.item}): field ${field}`, {
      cause: parsed.error,
      context: { ...where, field },
    });
  }
  if (parsed.data.period !== month) {
    throw new LaunchwrightError('ops.cost.line', `cost source "${source}" sent a line for ${parsed.data.period}, not ${month}`, {
      context: { ...where, field: 'period' },
    });
  }
  return parsed.data;
}

/** Adds the lines that share supplier, item, basis and currency. Lines with a zero amount drop out. */
export function mergeLines(lines: CostLine[]): CostLine[] {
  const merged = new Map<string, CostLine>();
  for (const l of lines) {
    const key = JSON.stringify([l.supplier, l.item, l.basis, l.amount.currency]);
    const prev = merged.get(key);
    merged.set(key, prev ? { ...prev, amount: { ...prev.amount, minor: prev.amount.minor + l.amount.minor } } : l);
  }
  return [...merged.values()].filter((l) => l.amount.minor !== 0);
}
