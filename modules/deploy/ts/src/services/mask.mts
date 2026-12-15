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

/** A masker that takes more values during a run: after `add`, it masks those values too. */
export interface GrowingMasker extends Masker {
  add(values: Iterable<string>): void;
}

/** A masker of `values` whose list grows with `add`. */
export function growingMasker(values: Iterable<string>): GrowingMasker {
  const all = new Set(values);
  let mask = masker(all);
  const fn = ((text: string) => mask(text)) as GrowingMasker;
  fn.add = (more) => {
    const before = all.size;
    for (const v of more) all.add(v);
    if (all.size !== before) mask = masker(all);
  };
  return fn;
}

/** A copy of a JSON value with every string masked. */
export function maskDeep<T>(value: T, mask: Masker): T {
  if (typeof value === 'string') return mask(value) as T;
  if (Array.isArray(value)) return value.map((v) => maskDeep(v, mask)) as T;
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskDeep(v, mask)])) as T;
  return value;
}
