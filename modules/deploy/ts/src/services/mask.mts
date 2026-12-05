// Masks operator values in the text that a deploy run prints.

/** The text that replaces a masked value. */
export const MASK = '***';

/** Values shorter than this stay: a mask of `1` or `on` would hide every such word and protect nothing. */
const MIN_MASKED = 4;

/** The parts of `values` to mask, longest first: each value, and each line of a value with several lines. */
function parts(values: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const v of values) {
    if (v.length >= MIN_MASKED) out.add(v);
    if (!v.includes('\n')) continue;
    for (const line of v.split('\n').map((l) => l.trim())) if (line.length >= MIN_MASKED) out.add(line);
  }
  return [...out].sort((a, b) => b.length - a.length);
}

export type Masker = (text: string) => string;

/** A function that replaces each of `values` in a text with `***`. */
export function masker(values: Iterable<string>): Masker {
  const list = parts(values);
  return (text) => {
    let out = text;
    for (const p of list) if (out.includes(p)) out = out.replaceAll(p, MASK);
    return out;
  };
}

/** A copy of a JSON value with every string masked. */
export function maskDeep<T>(value: T, mask: Masker): T {
  if (typeof value === 'string') return mask(value) as T;
  if (Array.isArray(value)) return value.map((v) => maskDeep(v, mask)) as T;
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskDeep(v, mask)])) as T;
  return value;
}
