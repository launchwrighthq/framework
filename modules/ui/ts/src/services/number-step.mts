// The step rules of a number field: one step up or down from the typed text, inside the limits.

export interface StepLimits {
  min?: number | undefined;
  max?: number | undefined;
  /** Default 1. */
  step?: number | undefined;
}

/** The steps that Page Up and Page Down take at once. */
export const PAGE_STEPS = 10;

/** The steps of each key of a number field. */
const KEY_STEPS: Readonly<Record<string, number>> = { ArrowUp: 1, ArrowDown: -1, PageUp: PAGE_STEPS, PageDown: -PAGE_STEPS };

/** The most digits after the point that `toFixed` takes. */
const MAX_DECIMALS = 100;

/** The typed number, or undefined for an empty or half-typed text. */
function numberOf(text: string): number | undefined {
  const value = text.trim() === '' ? Number.NaN : Number(text);
  return Number.isFinite(value) ? value : undefined;
}

/** The digits after the point, so 0.1 + 0.2 gives 0.3. */
function decimalsOf(value: number): number {
  const [digits = '', exponent = '0'] = String(value).split('e');
  return Math.min(MAX_DECIMALS, Math.max(0, (digits.split('.')[1] ?? '').length - Number(exponent)));
}

/** The text after `steps` steps from `text`. An empty or half-typed text counts as 0. */
export function stepNumber(text: string, steps: number, { min, max, step = 1 }: StepLimits): string {
  const from = numberOf(text) ?? 0;
  const next = Number((from + steps * step).toFixed(Math.max(decimalsOf(from), decimalsOf(step))));
  return String(Math.max(min ?? -Infinity, Math.min(max ?? Infinity, next)));
}

/** True when a step in `direction` changes the value inside the limits. */
export function canStep(text: string, direction: 1 | -1, { min, max }: StepLimits): boolean {
  const value = numberOf(text);
  if (value === undefined) return true;
  return direction === 1 ? max === undefined || value < max : min === undefined || value > min;
}

/** The text after `key` in a number field, or undefined for a key that steps nothing. */
export function stepOfKey(key: string, text: string, limits: StepLimits): string | undefined {
  const steps = KEY_STEPS[key];
  if (steps === undefined) return undefined;
  return canStep(text, steps > 0 ? 1 : -1, limits) ? stepNumber(text, steps, limits) : text;
}

/** The on-screen keyboard of the field. The digit pad of a phone has no minus sign. */
export function numberInputMode({ min, step = 1 }: StepLimits): 'numeric' | 'decimal' | undefined {
  if (min === undefined || min < 0) return undefined;
  return Number.isInteger(step) && Number.isInteger(min) ? 'numeric' : 'decimal';
}
