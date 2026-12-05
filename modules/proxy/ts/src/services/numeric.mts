import { z } from '@launchwrighthq/kernel';

const NUMBER_TEXT = /^\s*-?\d+(\.\d+)?\s*$/;
const FLAG_TEXT: Record<string, boolean> = { true: true, false: false, '1': true, '0': false };

/** A number field that also takes a numeric string, because an env key gives a string. */
export function numeric<T extends z.ZodType>(schema: T) {
  return z.preprocess((v) => (typeof v === 'string' && NUMBER_TEXT.test(v) ? Number(v) : v), schema);
}

/** A boolean field that also takes `true`, `false`, `1` or `0` as text, because an env key gives a string. */
export function flag<T extends z.ZodType>(schema: T) {
  return z.preprocess((v) => (typeof v === 'string' && Object.hasOwn(FLAG_TEXT, v.trim().toLowerCase()) ? FLAG_TEXT[v.trim().toLowerCase()] : v), schema);
}
