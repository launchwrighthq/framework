// Planted browser source of the error-types guard: a plain throw that the guard skips.
export function useDemo(value: unknown): unknown {
  if (value === null) throw new Error('useDemo runs outside its provider');
  return value;
}
